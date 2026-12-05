import type {
  AppointmentStatus,
  Prisma,
  RetentionCampaignType,
  Role,
} from "@prisma/client";
import { recordAuditLog } from "@/core/audit/service";
import { assertRoleAllowed } from "@/core/auth/guards";
import { prisma } from "@/core/db/prisma";
import { AppError, ForbiddenError } from "@/core/errors";
import { getWhatsAppProvider } from "@/core/notifications/whatsapp";
import {
  daysUntilNextBirthday,
  diffDaysBetweenDateKeys,
  renderRetentionTemplate,
} from "@/modules/retention/helpers";
import {
  logRetentionWhatsAppSchema,
  updateRetentionPolicySchema,
} from "@/modules/retention/schemas";
import { getTenantDateKey, utcDateToDateKey } from "@/shared/lib/date";

const ACTIVE_FUTURE_STATUSES: AppointmentStatus[] = [
  "PENDING_DEPOSIT",
  "CONFIRMED",
  "ARRIVED",
  "IN_PROGRESS",
];

const RECENT_CONTACT_DAYS = 7;

// ============================================================================
// RBAC HELPERS (ANTI-FUGA)
// ============================================================================

export function assertRetentionAccess(actorRole: Role): void {
  if (actorRole === "PROFESSIONAL") {
    throw new ForbiddenError(
      "El rol PROFESSIONAL no tiene acceso al módulo de Retención y Seguimiento."
    );
  }
  assertRoleAllowed(actorRole, ["OWNER", "RECEPTIONIST"]);
}

export function assertRetentionOwnerOnly(actorRole: Role): void {
  if (actorRole !== "OWNER") {
    throw new ForbiddenError(
      "La edición de reglas y plantillas de Retención es exclusiva del rol OWNER."
    );
  }
}

// ============================================================================
// POLÍTICA Y PLANTILLAS DEL TENANT
// ============================================================================

export async function getOrCreateRetentionPolicy(
  tenantId: string,
  tx: Prisma.TransactionClient | typeof prisma = prisma
) {
  try {
    return await tx.tenantRetentionPolicy.upsert({
      where: { tenantId },
      create: { tenantId },
      update: {},
    });
  } catch {
    return tx.tenantRetentionPolicy.findUniqueOrThrow({
      where: { tenantId },
    });
  }
}

export async function updateRetentionPolicy(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertRetentionOwnerOnly(params.actorRole);
  const data = updateRetentionPolicySchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    const policy = await tx.tenantRetentionPolicy.upsert({
      where: { tenantId: params.tenantId },
      create: { tenantId: params.tenantId, ...data },
      update: data,
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "RETENTION_POLICY_UPDATED",
        entity: "TenantRetentionPolicy",
        entityId: policy.id,
        metadata: {
          inactiveWarningDays: policy.inactiveWarningDays,
          inactiveCriticalDays: policy.inactiveCriticalDays,
          touchupLeadDays: policy.touchupLeadDays,
          birthdayLookaheadDays: policy.birthdayLookaheadDays,
        },
      },
      tx
    );

    return policy;
  });
}

// ============================================================================
// LOS 3 RADARES INTELIGENTES
// ============================================================================

function computeContactInfo(
  lastContact: Date | null,
  now: Date
): {
  lastContactedAtIso: string | null;
  daysSinceLastContact: number | null;
  contactedRecently: boolean;
} {
  if (!lastContact) {
    return {
      lastContactedAtIso: null,
      daysSinceLastContact: null,
      contactedRecently: false,
    };
  }
  const days = Math.max(
    0,
    Math.floor((now.getTime() - lastContact.getTime()) / (24 * 60 * 60_000))
  );
  return {
    lastContactedAtIso: lastContact.toISOString(),
    daysSinceLastContact: days,
    contactedRecently: days < RECENT_CONTACT_DAYS,
  };
}

export interface InactiveClientRadarItem {
  clientId: string;
  clientName: string;
  phone: string;
  lastVisitDateKey: string;
  daysSinceLastVisit: number;
  lastServiceName: string;
  severity: "WARNING" | "CRITICAL";
  lastContactedAtIso: string | null;
  daysSinceLastContact: number | null;
  contactedRecently: boolean;
}

export async function getInactiveClientsRadar(params: {
  tenantId: string;
  actorRole: Role;
  timezone: string;
  minDays?: number;
  now?: Date;
}): Promise<InactiveClientRadarItem[]> {
  assertRetentionAccess(params.actorRole);
  const now = params.now ?? new Date();
  const todayKey = getTenantDateKey(now, params.timezone);
  const policy = await getOrCreateRetentionPolicy(params.tenantId);
  const thresholdDays = params.minDays ?? policy.inactiveWarningDays;

  const [completedItems, futureAppts, contactLogs] = await Promise.all([
    prisma.appointmentItem.findMany({
      where: {
        tenantId: params.tenantId,
        itemStatus: { not: "CANCELLED" },
        OR: [
          { itemStatus: "COMPLETED" },
          { appointment: { status: "COMPLETED" } },
        ],
        appointment: {
          tenantId: params.tenantId,
          client: { isActive: true },
        },
      },
      select: {
        startAt: true,
        service: { select: { name: true } },
        appointment: {
          select: {
            client: {
              select: { id: true, firstName: true, lastName: true, phone: true },
            },
          },
        },
      },
      orderBy: { startAt: "desc" },
    }),
    prisma.appointment.findMany({
      where: {
        tenantId: params.tenantId,
        status: { in: ACTIVE_FUTURE_STATUSES },
        startsAt: { gte: now },
      },
      select: { clientId: true },
    }),
    prisma.retentionContactLog.findMany({
      where: {
        tenantId: params.tenantId,
        campaignType: "INACTIVE",
      },
      orderBy: { contactedAt: "desc" },
      select: { clientId: true, contactedAt: true },
    }),
  ]);

  const clientsWithFutureVisit = new Set(futureAppts.map((a) => a.clientId));

  const lastContactByClient = new Map<string, Date>();
  for (const log of contactLogs) {
    if (!lastContactByClient.has(log.clientId)) {
      lastContactByClient.set(log.clientId, log.contactedAt);
    }
  }

  // Tomar la última sesión completada por clienta
  const latestByClient = new Map<
    string,
    {
      clientName: string;
      phone: string;
      startAt: Date;
      serviceName: string;
    }
  >();

  for (const item of completedItems) {
    const c = item.appointment.client;
    if (clientsWithFutureVisit.has(c.id)) continue;
    if (!latestByClient.has(c.id)) {
      latestByClient.set(c.id, {
        clientName: `${c.firstName} ${c.lastName}`,
        phone: c.phone,
        startAt: item.startAt,
        serviceName: item.service.name,
      });
    }
  }

  const results: InactiveClientRadarItem[] = [];
  for (const [clientId, info] of latestByClient.entries()) {
    const lastDateKey = getTenantDateKey(info.startAt, params.timezone);
    const daysSince = diffDaysBetweenDateKeys(lastDateKey, todayKey);
    if (daysSince < thresholdDays) continue;

    const contact = computeContactInfo(
      lastContactByClient.get(clientId) ?? null,
      now
    );

    results.push({
      clientId,
      clientName: info.clientName,
      phone: info.phone,
      lastVisitDateKey: lastDateKey,
      daysSinceLastVisit: daysSince,
      lastServiceName: info.serviceName,
      severity:
        daysSince >= policy.inactiveCriticalDays ? "CRITICAL" : "WARNING",
      ...contact,
    });
  }

  return results.sort((a, b) => b.daysSinceLastVisit - a.daysSinceLastVisit);
}

export interface TouchupClientRadarItem {
  clientId: string;
  clientName: string;
  phone: string;
  serviceId: string;
  serviceName: string;
  lastSessionDateKey: string;
  daysSinceSession: number;
  recommendedReturnDays: number;
  status: "DUE_SOON" | "OVERDUE";
  daysOverdue: number;
  daysUntilRecommended: number;
  lastContactedAtIso: string | null;
  daysSinceLastContact: number | null;
  contactedRecently: boolean;
}

export async function getTouchupClientsRadar(params: {
  tenantId: string;
  actorRole: Role;
  timezone: string;
  now?: Date;
}): Promise<TouchupClientRadarItem[]> {
  assertRetentionAccess(params.actorRole);
  const now = params.now ?? new Date();
  const todayKey = getTenantDateKey(now, params.timezone);
  const policy = await getOrCreateRetentionPolicy(params.tenantId);

  const [completedItems, futureItems, contactLogs] = await Promise.all([
    prisma.appointmentItem.findMany({
      where: {
        tenantId: params.tenantId,
        itemStatus: { not: "CANCELLED" },
        OR: [
          { itemStatus: "COMPLETED" },
          { appointment: { status: "COMPLETED" } },
        ],
        service: {
          isActive: true,
          recommendedReturnDays: { not: null },
        },
        appointment: {
          tenantId: params.tenantId,
          client: { isActive: true },
        },
      },
      select: {
        startAt: true,
        serviceId: true,
        service: { select: { name: true, recommendedReturnDays: true } },
        appointment: {
          select: {
            client: {
              select: { id: true, firstName: true, lastName: true, phone: true },
            },
          },
        },
      },
      orderBy: { startAt: "desc" },
    }),
    prisma.appointmentItem.findMany({
      where: {
        tenantId: params.tenantId,
        itemStatus: { not: "CANCELLED" },
        startAt: { gte: now },
        appointment: {
          tenantId: params.tenantId,
          status: { in: ACTIVE_FUTURE_STATUSES },
        },
      },
      select: {
        serviceId: true,
        appointment: { select: { clientId: true } },
      },
    }),
    prisma.retentionContactLog.findMany({
      where: {
        tenantId: params.tenantId,
        campaignType: "TOUCHUP",
      },
      orderBy: { contactedAt: "desc" },
      select: { clientId: true, serviceId: true, contactedAt: true },
    }),
  ]);

  const futureClientServiceKeys = new Set(
    futureItems.map((fi) => `${fi.appointment.clientId}:${fi.serviceId}`)
  );

  const lastContactByKey = new Map<string, Date>();
  for (const log of contactLogs) {
    const key = `${log.clientId}:${log.serviceId ?? ""}`;
    if (!lastContactByKey.has(key)) {
      lastContactByKey.set(key, log.contactedAt);
    }
  }

  const latestByPair = new Map<
    string,
    {
      clientId: string;
      clientName: string;
      phone: string;
      serviceId: string;
      serviceName: string;
      recommendedReturnDays: number;
      startAt: Date;
    }
  >();

  for (const item of completedItems) {
    const recDays = item.service.recommendedReturnDays;
    if (!recDays || recDays <= 0) continue;
    const c = item.appointment.client;
    const pairKey = `${c.id}:${item.serviceId}`;
    if (futureClientServiceKeys.has(pairKey)) continue;
    if (!latestByPair.has(pairKey)) {
      latestByPair.set(pairKey, {
        clientId: c.id,
        clientName: `${c.firstName} ${c.lastName}`,
        phone: c.phone,
        serviceId: item.serviceId,
        serviceName: item.service.name,
        recommendedReturnDays: recDays,
        startAt: item.startAt,
      });
    }
  }

  const results: TouchupClientRadarItem[] = [];
  for (const [pairKey, info] of latestByPair.entries()) {
    const lastDateKey = getTenantDateKey(info.startAt, params.timezone);
    const daysSince = diffDaysBetweenDateKeys(lastDateKey, todayKey);
    const triggerAt = info.recommendedReturnDays - policy.touchupLeadDays;
    if (daysSince < triggerAt) continue;

    const isOverdue = daysSince > info.recommendedReturnDays;
    const contact = computeContactInfo(
      lastContactByKey.get(pairKey) ?? null,
      now
    );

    results.push({
      clientId: info.clientId,
      clientName: info.clientName,
      phone: info.phone,
      serviceId: info.serviceId,
      serviceName: info.serviceName,
      lastSessionDateKey: lastDateKey,
      daysSinceSession: daysSince,
      recommendedReturnDays: info.recommendedReturnDays,
      status: isOverdue ? "OVERDUE" : "DUE_SOON",
      daysOverdue: Math.max(0, daysSince - info.recommendedReturnDays),
      daysUntilRecommended: Math.max(0, info.recommendedReturnDays - daysSince),
      ...contact,
    });
  }

  return results.sort((a, b) => {
    if (a.status !== b.status) return a.status === "OVERDUE" ? -1 : 1;
    return b.daysOverdue - a.daysOverdue || a.daysUntilRecommended - b.daysUntilRecommended;
  });
}

export interface BirthdayClientRadarItem {
  clientId: string;
  clientName: string;
  phone: string;
  birthDateKey: string;
  upcomingDateKey: string;
  daysUntil: number;
  isToday: boolean;
  turningAge: number;
  lastContactedAtIso: string | null;
  daysSinceLastContact: number | null;
  contactedRecently: boolean;
}

export async function getBirthdayClientsRadar(params: {
  tenantId: string;
  actorRole: Role;
  timezone: string;
  now?: Date;
}): Promise<BirthdayClientRadarItem[]> {
  assertRetentionAccess(params.actorRole);
  const now = params.now ?? new Date();
  const todayKey = getTenantDateKey(now, params.timezone);
  const policy = await getOrCreateRetentionPolicy(params.tenantId);

  const [clients, contactLogs] = await Promise.all([
    prisma.client.findMany({
      where: {
        tenantId: params.tenantId,
        isActive: true,
        birthDate: { not: null },
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        phone: true,
        birthDate: true,
      },
    }),
    prisma.retentionContactLog.findMany({
      where: {
        tenantId: params.tenantId,
        campaignType: "BIRTHDAY",
      },
      orderBy: { contactedAt: "desc" },
      select: { clientId: true, contactedAt: true },
    }),
  ]);

  const lastContactByClient = new Map<string, Date>();
  for (const log of contactLogs) {
    if (!lastContactByClient.has(log.clientId)) {
      lastContactByClient.set(log.clientId, log.contactedAt);
    }
  }

  const results: BirthdayClientRadarItem[] = [];
  for (const c of clients) {
    if (!c.birthDate) continue;
    const birthDateKey = utcDateToDateKey(c.birthDate);
    const calc = daysUntilNextBirthday(birthDateKey, todayKey);
    if (calc.daysUntil > policy.birthdayLookaheadDays) continue;

    const contact = computeContactInfo(
      lastContactByClient.get(c.id) ?? null,
      now
    );

    results.push({
      clientId: c.id,
      clientName: `${c.firstName} ${c.lastName}`,
      phone: c.phone,
      birthDateKey,
      upcomingDateKey: calc.upcomingDateKey,
      daysUntil: calc.daysUntil,
      isToday: calc.isToday,
      turningAge: calc.turningAge,
      ...contact,
    });
  }

  return results.sort((a, b) => {
    if (a.isToday !== b.isToday) return a.isToday ? -1 : 1;
    if (a.daysUntil !== b.daysUntil) return a.daysUntil - b.daysUntil;
    return a.clientName.localeCompare(b.clientName);
  });
}

// ============================================================================
// WHATSAPP 1-CLIC + LOG ANTI-DUPLICADO
// ============================================================================

export async function logAndBuildRetentionWhatsApp(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
  now?: Date;
}) {
  assertRetentionAccess(params.actorRole);
  const data = logRetentionWhatsAppSchema.parse(params.input);
  const now = params.now ?? new Date();

  const [tenant, policy, client, service, recentLog] = await Promise.all([
    prisma.tenant.findUniqueOrThrow({
      where: { id: params.tenantId },
      select: { name: true },
    }),
    getOrCreateRetentionPolicy(params.tenantId),
    prisma.client.findFirst({
      where: { id: data.clientId, tenantId: params.tenantId },
      select: { id: true, firstName: true, lastName: true, phone: true },
    }),
    data.serviceId
      ? prisma.service.findFirst({
          where: { id: data.serviceId, tenantId: params.tenantId },
          select: { id: true, name: true, recommendedReturnDays: true },
        })
      : Promise.resolve(null),
    prisma.retentionContactLog.findFirst({
      where: {
        tenantId: params.tenantId,
        clientId: data.clientId,
        campaignType: data.campaignType,
        ...(data.serviceId ? { serviceId: data.serviceId } : {}),
        contactedAt: {
          gte: new Date(now.getTime() - RECENT_CONTACT_DAYS * 24 * 60 * 60_000),
        },
      },
      orderBy: { contactedAt: "desc" },
      select: { contactedAt: true },
    }),
  ]);

  if (!client) {
    throw new AppError("Clienta no encontrada en esta estética.", 404, "NOT_FOUND");
  }

  let template = policy.whatsappInactiveTemplate;
  if (data.campaignType === "TOUCHUP") {
    template = policy.whatsappTouchupTemplate;
  } else if (data.campaignType === "BIRTHDAY") {
    template = policy.whatsappBirthdayTemplate;
  }

  const renderedMessage = renderRetentionTemplate(template, {
    clienta: client.firstName,
    estetica: tenant.name,
    dias_sin_venir: data.daysSince ?? policy.inactiveWarningDays,
    ultimo_servicio: data.lastServiceName ?? service?.name ?? "tu último tratamiento",
    servicio: service?.name ?? data.lastServiceName ?? "tu tratamiento",
    dias_desde_sesion: data.daysSince ?? 0,
    dias_recomendados:
      data.recommendedReturnDays ?? service?.recommendedReturnDays ?? 30,
  });

  const dispatch = getWhatsAppProvider().buildMessage({
    phone: client.phone,
    message: renderedMessage,
  });

  const log = await prisma.$transaction(async (tx) => {
    const created = await tx.retentionContactLog.create({
      data: {
        tenantId: params.tenantId,
        clientId: client.id,
        campaignType: data.campaignType as RetentionCampaignType,
        serviceId: service?.id ?? null,
        channel: "WHATSAPP_LINK",
        messagePreview: dispatch.message.slice(0, 500),
        contactedByUserId: params.actorUserId,
        contactedAt: now,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "RETENTION_WHATSAPP_LOGGED",
        entity: "RetentionContactLog",
        entityId: created.id,
        metadata: {
          clientId: client.id,
          campaignType: data.campaignType,
          serviceId: service?.id ?? null,
        },
      },
      tx
    );

    return created;
  });

  return {
    logId: log.id,
    url: dispatch.url,
    message: dispatch.message,
    recentContactWarning: recentLog
      ? `Ya fue contactada por esta campaña el ${recentLog.contactedAt.toISOString().slice(0, 10)}.`
      : null,
  };
}

export async function getRetentionWorkspaceData(params: {
  tenantId: string;
  timezone: string;
  actorRole: Role;
  minInactiveDays?: number;
  now?: Date;
}) {
  assertRetentionAccess(params.actorRole);
  const now = params.now ?? new Date();

  const [policy, inactive, touchups, birthdays, recentLogs] = await Promise.all([
    getOrCreateRetentionPolicy(params.tenantId),
    getInactiveClientsRadar({
      tenantId: params.tenantId,
      actorRole: params.actorRole,
      timezone: params.timezone,
      minDays: params.minInactiveDays,
      now,
    }),
    getTouchupClientsRadar({
      tenantId: params.tenantId,
      actorRole: params.actorRole,
      timezone: params.timezone,
      now,
    }),
    getBirthdayClientsRadar({
      tenantId: params.tenantId,
      actorRole: params.actorRole,
      timezone: params.timezone,
      now,
    }),
    prisma.retentionContactLog.findMany({
      where: { tenantId: params.tenantId },
      include: {
        client: { select: { firstName: true, lastName: true } },
        service: { select: { name: true } },
        contactedByUser: { select: { name: true } },
      },
      orderBy: { contactedAt: "desc" },
      take: 40,
    }),
  ]);

  return {
    policy: {
      inactiveWarningDays: policy.inactiveWarningDays,
      inactiveCriticalDays: policy.inactiveCriticalDays,
      touchupLeadDays: policy.touchupLeadDays,
      birthdayLookaheadDays: policy.birthdayLookaheadDays,
      whatsappInactiveTemplate: policy.whatsappInactiveTemplate,
      whatsappTouchupTemplate: policy.whatsappTouchupTemplate,
      whatsappBirthdayTemplate: policy.whatsappBirthdayTemplate,
    },
    inactive,
    touchups,
    birthdays,
    recentLogs: recentLogs.map((l) => ({
      id: l.id,
      clientName: `${l.client.firstName} ${l.client.lastName}`,
      campaignType: l.campaignType,
      serviceName: l.service?.name ?? null,
      messagePreview: l.messagePreview,
      contactedByName: l.contactedByUser.name,
      contactedAtIso: l.contactedAt.toISOString(),
    })),
  };
}
