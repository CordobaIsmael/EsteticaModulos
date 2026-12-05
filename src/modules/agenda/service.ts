import type {
  AppointmentStatus,
  Prisma,
  Role,
  WaitlistStatus,
  WaitlistTimeSlot,
} from "@prisma/client";
import { recordAuditLog } from "@/core/audit/service";
import { assertRoleAllowed } from "@/core/auth/guards";
import { prisma } from "@/core/db/prisma";
import { AppError, ForbiddenError, ValidationError } from "@/core/errors";
import {
  getClinicalAlertBadgesForClients,
  getPackBadgesForAppointmentItems,
  notifyBillingDepositConfirmed,
  notifyBillingDepositConvertedToCredit,
  notifyInventoryAppointmentItemCompletedInTx,
  notifyPacksAppointmentCancelledInTime,
  type ClinicalAlertBadge,
  type PackAgendaBadge,
} from "@/core/modules/contracts";
import { getWhatsAppProvider } from "@/core/notifications/whatsapp";
import { getStorageProvider } from "@/core/storage";
import {
  assertNoExternalResourceConflicts,
  assertNoInternalVisitOverlap,
  addMinutes,
  type CandidateBlock,
  type ExistingActiveBlock,
} from "@/modules/agenda/conflicts";
import {
  agendaPolicySchema,
  cancelAppointmentSchema,
  confirmDepositSchema,
  convertDepositToCreditSchema,
  createAppointmentSchema,
  rescheduleAppointmentSchema,
  updateItemStatusSchema,
  waitlistEntrySchema,
} from "@/modules/agenda/schemas";
import {
  isIntervalContainedInWindows,
  resolveEquipmentDayWindows,
  resolveProfessionalDayWindows,
} from "@/modules/catalog/availability";
import { calculateServiceDepositCents } from "@/modules/catalog/service";
import {
  formatDateInTenantTz,
  formatTimeInTenantTz,
  getDayOfWeekForDateKey,
  getTenantDateKey,
  getTenantMinutesOfDay,
  parseDateKeyToUtcMidnight,
  utcDateToDateKey,
} from "@/shared/lib/date";
import {
  bigintCentsToSafeNumber,
  formatCents,
  numberCentsToBigInt,
} from "@/shared/lib/money";

const INACTIVE_APPOINTMENT_STATUSES: AppointmentStatus[] = [
  "CANCELLED_IN_TIME",
  "CANCELLED_LATE",
  "NO_SHOW",
];

const DEFAULT_WHATSAPP_TEMPLATE =
  "Hola {{clienta}}! Te recordamos tu turno el {{fecha}} a las {{hora}} para: {{servicios}}. {{sena}} {{politica}}";

export function assertReceptionOrOwnerRole(role: Role): void {
  if (role === "PROFESSIONAL") {
    throw new ForbiddenError(
      "El rol PROFESSIONAL no tiene permisos administrativos sobre la agenda global."
    );
  }
}

export async function getOrCreateAgendaPolicy(
  tenantId: string,
  tx: Prisma.TransactionClient | typeof prisma = prisma
) {
  return tx.tenantAgendaPolicy.upsert({
    where: { tenantId },
    create: {
      tenantId,
      depositHoldHours: 24,
      cancelWindowHours: 24,
      maxReschedulesWithDeposit: 1,
      rescheduleValidityDays: 30,
      hideClientContactForProfessionals: true,
      whatsappReminderTemplate: DEFAULT_WHATSAPP_TEMPLATE,
    },
    update: {},
  });
}

export async function updateAgendaPolicy(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertReceptionOrOwnerRole(params.actorRole);
  const data = agendaPolicySchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    const policy = await tx.tenantAgendaPolicy.upsert({
      where: { tenantId: params.tenantId },
      create: {
        tenantId: params.tenantId,
        ...data,
      },
      update: data,
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "AGENDA_POLICY_UPDATED",
        entity: "TenantAgendaPolicy",
        entityId: policy.id,
      },
      tx
    );

    return policy;
  });
}

interface PreparedBlock {
  sortOrder: number;
  serviceId: string;
  serviceName: string;
  professionalId: string;
  professionalName: string;
  roomId: string | null;
  roomName: string | null;
  equipmentIds: string[];
  equipmentNamesById: Map<string, string>;
  startAt: Date;
  endAt: Date;
  bufferAfterMin: number;
  listPriceCents: bigint;
  suggestedDepositCents: bigint;
}

async function validateAndPrepareVisitBlocks(params: {
  tx: Prisma.TransactionClient;
  tenantId: string;
  timezone: string;
  rawItems: Array<{
    serviceId: string;
    professionalId: string;
    roomId: string | null;
    startAt: Date;
    endAt?: Date;
    equipmentIds?: string[];
  }>;
  excludeAppointmentId?: string;
}): Promise<PreparedBlock[]> {
  const { tx, tenantId, timezone, rawItems, excludeAppointmentId } = params;

  const serviceIds = Array.from(new Set(rawItems.map((i) => i.serviceId)));
  const professionalIds = Array.from(
    new Set(rawItems.map((i) => i.professionalId))
  );
  const roomIds = Array.from(
    new Set(rawItems.map((i) => i.roomId).filter((id): id is string => !!id))
  );

  const [services, professionals, rooms] = await Promise.all([
    tx.service.findMany({
      where: { tenantId, id: { in: serviceIds }, isActive: true },
      include: {
        professionals: { select: { professionalId: true } },
        rooms: { select: { roomId: true } },
        equipments: { select: { equipmentId: true } },
      },
    }),
    tx.professional.findMany({
      where: { tenantId, id: { in: professionalIds }, isActive: true },
      include: {
        schedules: true,
        dateOverrides: true,
      },
    }),
    roomIds.length > 0
      ? tx.room.findMany({
          where: { tenantId, id: { in: roomIds }, isActive: true },
        })
      : Promise.resolve([]),
  ]);

  const serviceMap = new Map(services.map((s) => [s.id, s]));
  const profMap = new Map(professionals.map((p) => [p.id, p]));
  const roomMap = new Map(rooms.map((r) => [r.id, r]));

  // Recolectar todos los equipos requeridos + opcionales
  const allEquipIdSet = new Set<string>();
  for (const item of rawItems) {
    const svc = serviceMap.get(item.serviceId);
    if (!svc) {
      throw new ValidationError(
        "Uno de los servicios seleccionados no existe o no pertenece a esta estética."
      );
    }
    for (const eq of svc.equipments) {
      allEquipIdSet.add(eq.equipmentId);
    }
    for (const eqId of item.equipmentIds ?? []) {
      allEquipIdSet.add(eqId);
    }
  }

  const allEquipIds = Array.from(allEquipIdSet);
  const equipments =
    allEquipIds.length > 0
      ? await tx.equipment.findMany({
          where: { tenantId, id: { in: allEquipIds }, isActive: true },
          include: { dateOverrides: true },
        })
      : [];
  const equipMap = new Map(equipments.map((e) => [e.id, e]));

  const prepared: PreparedBlock[] = [];

  for (let idx = 0; idx < rawItems.length; idx++) {
    const raw = rawItems[idx]!;
    const svc = serviceMap.get(raw.serviceId)!;
    const prof = profMap.get(raw.professionalId);

    if (!prof) {
      throw new ValidationError(
        "La profesional seleccionada no existe, está inactiva o no pertenece a esta estética."
      );
    }

    // Compatibilidad ServiceProfessional (si está poblada)
    if (
      svc.professionals.length > 0 &&
      !svc.professionals.some((sp) => sp.professionalId === prof.id)
    ) {
      throw new ValidationError(
        `La profesional ${prof.name} no está habilitada para realizar "${svc.name}".`
      );
    }

    // Compatibilidad ServiceRoom (aprobado: poblado -> obligatorio de esa lista; vacío -> cualquiera activa o null)
    let resolvedRoomName: string | null = null;
    if (svc.rooms.length > 0) {
      if (!raw.roomId) {
        throw new ValidationError(
          `El servicio "${svc.name}" requiere asignar una cabina compatible.`
        );
      }
      if (!svc.rooms.some((sr) => sr.roomId === raw.roomId)) {
        throw new ValidationError(
          `La cabina seleccionada no es compatible con "${svc.name}".`
        );
      }
    }

    if (raw.roomId) {
      const room = roomMap.get(raw.roomId);
      if (!room) {
        throw new ValidationError(
          "La cabina seleccionada no existe, está inactiva o no pertenece a esta estética."
        );
      }
      resolvedRoomName = room.name;
    }

    // Compatibilidad ServiceEquipment: siempre incluir equipos obligatorios del servicio
    const requiredEquipIds = svc.equipments.map((e) => e.equipmentId);
    const blockEquipIds = Array.from(
      new Set([...requiredEquipIds, ...(raw.equipmentIds ?? [])])
    );

    const equipmentNamesById = new Map<string, string>();
    for (const eqId of blockEquipIds) {
      const eq = equipMap.get(eqId);
      if (!eq) {
        throw new ValidationError(
          "Uno de los equipos requeridos no existe, está inactivo o no pertenece a esta estética."
        );
      }
      equipmentNamesById.set(eq.id, eq.name);
    }

    const startAt = raw.startAt;
    const endAt = raw.endAt ?? addMinutes(startAt, svc.durationMin);

    if (endAt.getTime() <= startAt.getTime()) {
      throw new ValidationError(
        `El horario de "${svc.name}" es inválido: la hora de fin debe ser posterior al inicio.`
      );
    }

    // Validar que el bloque esté dentro de un mismo día calendario del tenant
    const startDateKey = getTenantDateKey(startAt, timezone);
    const endDateKey = getTenantDateKey(
      new Date(endAt.getTime() - 1),
      timezone
    );
    if (startDateKey !== endDateKey) {
      throw new ValidationError(
        `El servicio "${svc.name}" no puede cruzar la medianoche en el horario de la estética.`
      );
    }

    const startMin = getTenantMinutesOfDay(startAt, timezone);
    const rawEndMin = getTenantMinutesOfDay(endAt, timezone);
    const endMin =
      rawEndMin === 0 && endAt.getTime() > startAt.getTime()
        ? 24 * 60
        : rawEndMin;
    const dayOfWeek = getDayOfWeekForDateKey(startDateKey);

    // 1. Disponibilidad de Profesional en esa fecha
    const profOverridesForDate = prof.dateOverrides.filter(
      (ov) => utcDateToDateKey(ov.date) === startDateKey
    );
    const profWindows = resolveProfessionalDayWindows({
      type: prof.type,
      dayOfWeek,
      weeklySchedules: prof.schedules,
      dateOverrides: profOverridesForDate,
    });

    if (!isIntervalContainedInWindows(startMin, endMin, profWindows)) {
      const reasonHint =
        prof.type === "EXTERNAL"
          ? " (profesional externa sin jornada habilitada en esa fecha/horario)"
          : " (fuera de su horario laboral o bloqueada por excepción)";
      throw new ValidationError(
        `La profesional ${prof.name} no está disponible el ${formatDateInTenantTz(startAt, timezone)} de ${formatTimeInTenantTz(startAt, timezone)} a ${formatTimeInTenantTz(endAt, timezone)}${reasonHint}.`
      );
    }

    // 2. Disponibilidad de cada Equipo en esa fecha
    for (const eqId of blockEquipIds) {
      const eq = equipMap.get(eqId)!;
      const eqOverridesForDate = eq.dateOverrides.filter(
        (ov) => utcDateToDateKey(ov.date) === startDateKey
      );
      const eqWindows = resolveEquipmentDayWindows({
        ownershipType: eq.ownershipType,
        dateOverrides: eqOverridesForDate,
      });

      if (!isIntervalContainedInWindows(startMin, endMin, eqWindows)) {
        const hint =
          eq.ownershipType === "RENTED_EVENT"
            ? " (equipo alquilado sin jornada habilitada en esa fecha/horario)"
            : " (equipo no disponible o en mantenimiento)";
        throw new ValidationError(
          `El equipo ${eq.name} no está disponible el ${formatDateInTenantTz(startAt, timezone)} de ${formatTimeInTenantTz(startAt, timezone)} a ${formatTimeInTenantTz(endAt, timezone)}${hint}.`
        );
      }
    }

    prepared.push({
      sortOrder: idx,
      serviceId: svc.id,
      serviceName: svc.name,
      professionalId: prof.id,
      professionalName: prof.name,
      roomId: raw.roomId,
      roomName: resolvedRoomName,
      equipmentIds: blockEquipIds,
      equipmentNamesById,
      startAt,
      endAt,
      bufferAfterMin: svc.bufferAfterMin,
      listPriceCents: svc.priceCents,
      suggestedDepositCents: calculateServiceDepositCents(svc),
    });
  }

  // 3. Validar no solapamiento interno de la visita encadenada
  const candidates: CandidateBlock[] = prepared.map((p) => ({
    sortOrder: p.sortOrder,
    serviceName: p.serviceName,
    professionalId: p.professionalId,
    professionalName: p.professionalName,
    roomId: p.roomId,
    roomName: p.roomName,
    equipmentIds: p.equipmentIds,
    equipmentNamesById: p.equipmentNamesById,
    startAt: p.startAt,
    endAt: p.endAt,
    bufferAfterMin: p.bufferAfterMin,
  }));

  assertNoInternalVisitOverlap(candidates, timezone);

  // 4. Consultar bloques activos potencialmente superpuestos en el mismo tenant
  const minStart = new Date(
    Math.min(...prepared.map((p) => p.startAt.getTime())) - 4 * 60 * 60_000
  );
  const maxEnd = new Date(
    Math.max(
      ...prepared.map((p) =>
        addMinutes(p.endAt, p.bufferAfterMin).getTime()
      )
    ) +
      4 * 60 * 60_000
  );

  const existingRows = await tx.appointmentItem.findMany({
    where: {
      tenantId,
      itemStatus: { not: "CANCELLED" },
      ...(excludeAppointmentId
        ? { appointmentId: { not: excludeAppointmentId } }
        : {}),
      appointment: {
        status: { notIn: INACTIVE_APPOINTMENT_STATUSES },
      },
      startAt: { lt: maxEnd },
      endAt: { gt: minStart },
    },
    include: {
      professional: { select: { name: true } },
      room: { select: { name: true } },
      equipments: {
        include: {
          equipment: { select: { id: true, name: true } },
        },
      },
    },
  });

  const existingBlocks: ExistingActiveBlock[] = existingRows.map((row) => ({
    id: row.id,
    appointmentId: row.appointmentId,
    professionalId: row.professionalId,
    professionalName: row.professional.name,
    roomId: row.roomId,
    roomName: row.room?.name ?? null,
    equipmentIds: row.equipments.map((e) => e.equipmentId),
    equipmentNamesById: new Map(
      row.equipments.map((e) => [e.equipment.id, e.equipment.name])
    ),
    startAt: row.startAt,
    endAt: row.endAt,
    bufferAfterMin: row.bufferAfterMin,
  }));

  assertNoExternalResourceConflicts({
    candidates,
    existingBlocks,
    timezone,
  });

  // Ordenar por startAt para persistir sortOrder coherente
  prepared.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  prepared.forEach((p, i) => {
    p.sortOrder = i;
  });

  return prepared;
}

function computeDepositExpiresAt(
  now: Date,
  startsAt: Date,
  depositHoldHours: number
): Date {
  const holdDeadline = new Date(
    now.getTime() + depositHoldHours * 60 * 60_000
  );
  return holdDeadline.getTime() < startsAt.getTime() ? holdDeadline : startsAt;
}

export async function createAppointment(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
  now?: Date;
}) {
  assertReceptionOrOwnerRole(params.actorRole);
  const parsed = createAppointmentSchema.parse(params.input);
  const now = params.now ?? new Date();

  return prisma.$transaction(async (tx) => {
    // Lock transaccional por tenant para evitar race conditions en reservas concurrentes
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${params.tenantId}))`;

    const tenant = await tx.tenant.findUnique({
      where: { id: params.tenantId },
      select: { id: true, timezone: true, currency: true, isActive: true },
    });
    if (!tenant || !tenant.isActive) {
      throw new AppError("Estética inactiva o inexistente.", 403, "FORBIDDEN");
    }

    const client = await tx.client.findFirst({
      where: {
        id: parsed.clientId,
        tenantId: params.tenantId,
        isActive: true,
      },
      select: { id: true, firstName: true, lastName: true },
    });
    if (!client) {
      throw new ValidationError(
        "La clienta seleccionada no existe o no pertenece a esta estética."
      );
    }

    const policy = await getOrCreateAgendaPolicy(params.tenantId, tx);

    const prepared = await validateAndPrepareVisitBlocks({
      tx,
      tenantId: params.tenantId,
      timezone: tenant.timezone,
      rawItems: parsed.items,
    });

    const startsAt = prepared[0]!.startAt;
    const endsAt = new Date(
      Math.max(...prepared.map((p) => p.endAt.getTime()))
    );

    const suggestedDepositCents = prepared.reduce(
      (acc, p) => acc + p.suggestedDepositCents,
      0n
    );
    const expectedDepositCents =
      parsed.expectedDepositCents !== undefined
        ? numberCentsToBigInt(parsed.expectedDepositCents)
        : suggestedDepositCents;

    const requiresDeposit = expectedDepositCents > 0n;

    const appointment = await tx.appointment.create({
      data: {
        tenantId: params.tenantId,
        clientId: client.id,
        startsAt,
        endsAt,
        status: requiresDeposit ? "PENDING_DEPOSIT" : "CONFIRMED",
        expectedDepositCents,
        paidDepositCents: 0n,
        depositStatus: requiresDeposit ? "PENDING" : "NOT_REQUIRED",
        depositExpiresAt: requiresDeposit
          ? computeDepositExpiresAt(now, startsAt, policy.depositHoldHours)
          : null,
        notes: parsed.notes,
      },
    });

    for (const block of prepared) {
      const createdItem = await tx.appointmentItem.create({
        data: {
          tenantId: params.tenantId,
          appointmentId: appointment.id,
          sortOrder: block.sortOrder,
          serviceId: block.serviceId,
          professionalId: block.professionalId,
          roomId: block.roomId,
          startAt: block.startAt,
          endAt: block.endAt,
          bufferAfterMin: block.bufferAfterMin,
          itemStatus: "PENDING",
          listPriceCents: block.listPriceCents,
        },
      });

      if (block.equipmentIds.length > 0) {
        await tx.appointmentItemEquipment.createMany({
          data: block.equipmentIds.map((equipmentId) => ({
            tenantId: params.tenantId,
            appointmentItemId: createdItem.id,
            equipmentId,
          })),
        });
      }
    }

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "APPOINTMENT_CREATED",
        entity: "Appointment",
        entityId: appointment.id,
        metadata: {
          clientId: client.id,
          itemsCount: prepared.length,
          expectedDepositCents: bigintCentsToSafeNumber(expectedDepositCents),
          startsAt: startsAt.toISOString(),
        },
      },
      tx
    );

    return tx.appointment.findUniqueOrThrow({
      where: { id: appointment.id },
      include: {
        items: {
          orderBy: { sortOrder: "asc" },
          include: { equipments: true },
        },
      },
    });
  });
}

export async function confirmDeposit(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
  paidAt?: Date;
}) {
  assertReceptionOrOwnerRole(params.actorRole);
  const parsed = confirmDepositSchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    const appt = await tx.appointment.findFirst({
      where: { id: parsed.appointmentId, tenantId: params.tenantId },
    });
    if (!appt) {
      throw new AppError("Visita no encontrada.", 404, "NOT_FOUND");
    }
    if (INACTIVE_APPOINTMENT_STATUSES.includes(appt.status)) {
      throw new ValidationError(
        "No se puede confirmar seña de una visita cancelada o ausente."
      );
    }

    if (
      parsed.proofKey &&
      !parsed.proofKey.startsWith(`tenants/${params.tenantId}/`)
    ) {
      throw new ForbiddenError(
        "La clave del comprobante no corresponde a esta estética."
      );
    }

    const paidDepositCents = numberCentsToBigInt(parsed.paidDepositCents);

    const updated = await tx.appointment.update({
      where: { id: appt.id },
      data: {
        paidDepositCents,
        depositStatus: "PAID",
        depositPaymentMethod: parsed.paymentMethod,
        depositReference: parsed.reference,
        depositProofKey: parsed.proofKey ?? appt.depositProofKey,
        status: appt.status === "PENDING_DEPOSIT" ? "CONFIRMED" : appt.status,
      },
    });

    await notifyBillingDepositConfirmed(
      {
        tenantId: params.tenantId,
        appointmentId: updated.id,
        paidDepositCents,
        paymentMethod: parsed.paymentMethod,
        reference: parsed.reference,
        actorUserId: params.actorUserId,
        paidAt: params.paidAt,
      },
      tx
    );

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "APPOINTMENT_DEPOSIT_CONFIRMED",
        entity: "Appointment",
        entityId: updated.id,
        metadata: {
          paidDepositCents: parsed.paidDepositCents,
          paymentMethod: parsed.paymentMethod,
          reference: parsed.reference,
          hasProof: Boolean(updated.depositProofKey),
        },
      },
      tx
    );

    return updated;
  });
}

export async function rescheduleAppointment(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
  now?: Date;
}) {
  assertReceptionOrOwnerRole(params.actorRole);
  const parsed = rescheduleAppointmentSchema.parse(params.input);
  const now = params.now ?? new Date();

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${params.tenantId}))`;

    const tenant = await tx.tenant.findUnique({
      where: { id: params.tenantId },
      select: { id: true, timezone: true, isActive: true },
    });
    if (!tenant || !tenant.isActive) {
      throw new AppError("Estética inactiva.", 403, "FORBIDDEN");
    }

    const appt = await tx.appointment.findFirst({
      where: { id: parsed.appointmentId, tenantId: params.tenantId },
    });
    if (!appt) {
      throw new AppError("Visita no encontrada.", 404, "NOT_FOUND");
    }
    if (
      INACTIVE_APPOINTMENT_STATUSES.includes(appt.status) ||
      appt.status === "COMPLETED"
    ) {
      throw new ValidationError(
        "No se puede reprogramar una visita finalizada, cancelada o ausente."
      );
    }

    const policy = await getOrCreateAgendaPolicy(params.tenantId, tx);

    const prepared = await validateAndPrepareVisitBlocks({
      tx,
      tenantId: params.tenantId,
      timezone: tenant.timezone,
      rawItems: parsed.items,
      excludeAppointmentId: appt.id,
    });

    const newStartsAt = prepared[0]!.startAt;
    const newEndsAt = new Date(
      Math.max(...prepared.map((p) => p.endAt.getTime()))
    );

    const hasPaidDeposit =
      appt.depositStatus === "PAID" || appt.depositStatus === "TRANSFERRED";

    let nextDepositStatus = appt.depositStatus;
    let nextRescheduleCount = appt.rescheduleCount;
    let nextOriginalStartsAt = appt.originalStartsAt;
    let nextDepositExpiresAt = appt.depositExpiresAt;

    if (hasPaidDeposit) {
      const cancelCutoff = new Date(
        appt.startsAt.getTime() - policy.cancelWindowHours * 60 * 60_000
      );
      if (now.getTime() > cancelCutoff.getTime()) {
        throw new ValidationError(
          `No se puede reprogramar conservando la seña con menos de ${policy.cancelWindowHours} h de anticipación.`
        );
      }

      if (appt.rescheduleCount >= policy.maxReschedulesWithDeposit) {
        throw new ValidationError(
          `Esta visita ya alcanzó el límite de reprogramaciones con seña (${policy.maxReschedulesWithDeposit}).`
        );
      }

      const anchorDate = appt.originalStartsAt ?? appt.startsAt;
      const maxValidDate = new Date(
        anchorDate.getTime() + policy.rescheduleValidityDays * 24 * 60 * 60_000
      );
      if (newStartsAt.getTime() > maxValidDate.getTime()) {
        throw new ValidationError(
          `La nueva fecha supera la vigencia de la seña (${policy.rescheduleValidityDays} días desde la fecha original).`
        );
      }

      nextDepositStatus = "TRANSFERRED";
      nextRescheduleCount = appt.rescheduleCount + 1;
      nextOriginalStartsAt = anchorDate;
    } else if (appt.depositStatus === "PENDING") {
      nextDepositExpiresAt = computeDepositExpiresAt(
        now,
        newStartsAt,
        policy.depositHoldHours
      );
    }

    await tx.appointmentItem.deleteMany({
      where: { tenantId: params.tenantId, appointmentId: appt.id },
    });

    for (const block of prepared) {
      const createdItem = await tx.appointmentItem.create({
        data: {
          tenantId: params.tenantId,
          appointmentId: appt.id,
          sortOrder: block.sortOrder,
          serviceId: block.serviceId,
          professionalId: block.professionalId,
          roomId: block.roomId,
          startAt: block.startAt,
          endAt: block.endAt,
          bufferAfterMin: block.bufferAfterMin,
          itemStatus: "PENDING",
          listPriceCents: block.listPriceCents,
        },
      });

      if (block.equipmentIds.length > 0) {
        await tx.appointmentItemEquipment.createMany({
          data: block.equipmentIds.map((equipmentId) => ({
            tenantId: params.tenantId,
            appointmentItemId: createdItem.id,
            equipmentId,
          })),
        });
      }
    }

    const updated = await tx.appointment.update({
      where: { id: appt.id },
      data: {
        startsAt: newStartsAt,
        endsAt: newEndsAt,
        depositStatus: nextDepositStatus,
        rescheduleCount: nextRescheduleCount,
        originalStartsAt: nextOriginalStartsAt,
        depositExpiresAt: nextDepositExpiresAt,
        notes: parsed.notes !== undefined ? parsed.notes : appt.notes,
      },
      include: {
        items: {
          orderBy: { sortOrder: "asc" },
          include: { equipments: true },
        },
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "APPOINTMENT_RESCHEDULED",
        entity: "Appointment",
        entityId: updated.id,
        metadata: {
          previousStartsAt: appt.startsAt.toISOString(),
          newStartsAt: newStartsAt.toISOString(),
          depositStatus: nextDepositStatus,
          rescheduleCount: nextRescheduleCount,
        },
      },
      tx
    );

    return updated;
  });
}

function matchesTimeSlot(
  startMinutes: number,
  slot: WaitlistTimeSlot
): boolean {
  if (slot === "ANY") return true;
  if (slot === "MORNING") return startMinutes < 13 * 60;
  if (slot === "AFTERNOON") return startMinutes >= 13 * 60 && startMinutes < 18 * 60;
  return startMinutes >= 18 * 60;
}

export interface WaitlistMatchDTO {
  id: string;
  clientId: string;
  clientName: string;
  clientPhone: string;
  serviceId: string;
  serviceName: string;
  preferredProfessionalName: string | null;
  preferredDateFrom: string;
  preferredDateTo: string;
  preferredTimeSlot: WaitlistTimeSlot;
  notes: string | null;
}

async function findMatchingWaitlistForItems(params: {
  tx: Prisma.TransactionClient;
  tenantId: string;
  timezone: string;
  items: Array<{
    serviceId: string;
    professionalId: string;
    startAt: Date;
  }>;
}): Promise<WaitlistMatchDTO[]> {
  if (params.items.length === 0) return [];

  const serviceIds = Array.from(new Set(params.items.map((i) => i.serviceId)));
  const candidates = await params.tx.waitlistEntry.findMany({
    where: {
      tenantId: params.tenantId,
      status: "WAITING",
      serviceId: { in: serviceIds },
    },
    include: {
      client: { select: { id: true, firstName: true, lastName: true, phone: true } },
      service: { select: { id: true, name: true } },
      preferredProfessional: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  const matched = new Map<string, WaitlistMatchDTO>();

  for (const item of params.items) {
    const freedDateKey = getTenantDateKey(item.startAt, params.timezone);
    const freedMinutes = getTenantMinutesOfDay(item.startAt, params.timezone);

    for (const entry of candidates) {
      if (entry.serviceId !== item.serviceId) continue;

      const fromKey = utcDateToDateKey(entry.preferredDateFrom);
      const toKey = utcDateToDateKey(entry.preferredDateTo);
      if (freedDateKey < fromKey || freedDateKey > toKey) continue;

      if (
        entry.preferredProfessionalId &&
        entry.preferredProfessionalId !== item.professionalId
      ) {
        continue;
      }

      if (!matchesTimeSlot(freedMinutes, entry.preferredTimeSlot)) continue;

      if (!matched.has(entry.id)) {
        matched.set(entry.id, {
          id: entry.id,
          clientId: entry.client.id,
          clientName: `${entry.client.firstName} ${entry.client.lastName}`,
          clientPhone: entry.client.phone,
          serviceId: entry.service.id,
          serviceName: entry.service.name,
          preferredProfessionalName: entry.preferredProfessional?.name ?? null,
          preferredDateFrom: fromKey,
          preferredDateTo: toKey,
          preferredTimeSlot: entry.preferredTimeSlot,
          notes: entry.notes,
        });
      }
    }
  }

  return Array.from(matched.values());
}

export async function cancelAppointment(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
  now?: Date;
}) {
  assertReceptionOrOwnerRole(params.actorRole);
  const parsed = cancelAppointmentSchema.parse(params.input);
  const now = params.now ?? new Date();

  return prisma.$transaction(async (tx) => {
    const tenant = await tx.tenant.findUnique({
      where: { id: params.tenantId },
      select: { timezone: true },
    });
    const timezone = tenant?.timezone ?? "America/Argentina/Buenos_Aires";

    const appt = await tx.appointment.findFirst({
      where: { id: parsed.appointmentId, tenantId: params.tenantId },
      include: { items: true },
    });
    if (!appt) {
      throw new AppError("Visita no encontrada.", 404, "NOT_FOUND");
    }

    const policy = await getOrCreateAgendaPolicy(params.tenantId, tx);
    const cancelCutoff = new Date(
      appt.startsAt.getTime() - policy.cancelWindowHours * 60 * 60_000
    );
    const isLate = now.getTime() > cancelCutoff.getTime();
    const hasPaidDeposit =
      appt.depositStatus === "PAID" || appt.depositStatus === "TRANSFERRED";

    const nextStatus: AppointmentStatus = isLate
      ? "CANCELLED_LATE"
      : "CANCELLED_IN_TIME";
    const nextDepositStatus =
      isLate && hasPaidDeposit ? "FORFEITED" : appt.depositStatus;

    await tx.appointmentItem.updateMany({
      where: { tenantId: params.tenantId, appointmentId: appt.id },
      data: { itemStatus: "CANCELLED" },
    });

    const updated = await tx.appointment.update({
      where: { id: appt.id },
      data: {
        status: nextStatus,
        depositStatus: nextDepositStatus,
      },
    });

    if (!isLate) {
      await notifyPacksAppointmentCancelledInTime(
        {
          tenantId: params.tenantId,
          appointmentItemIds: appt.items.map((it) => it.id),
          actorUserId: params.actorUserId,
          reason: parsed.reason ?? "Cancelación en tiempo",
        },
        tx
      );
    }

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: isLate
          ? "APPOINTMENT_CANCELLED_LATE"
          : "APPOINTMENT_CANCELLED_IN_TIME",
        entity: "Appointment",
        entityId: updated.id,
        metadata: {
          reason: parsed.reason,
          depositStatus: nextDepositStatus,
        },
      },
      tx
    );

    const waitlistMatches = await findMatchingWaitlistForItems({
      tx,
      tenantId: params.tenantId,
      timezone,
      items: appt.items,
    });

    return { appointment: updated, waitlistMatches };
  });
}

export async function markNoShow(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertReceptionOrOwnerRole(params.actorRole);
  const parsed = cancelAppointmentSchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    const tenant = await tx.tenant.findUnique({
      where: { id: params.tenantId },
      select: { timezone: true },
    });
    const timezone = tenant?.timezone ?? "America/Argentina/Buenos_Aires";

    const appt = await tx.appointment.findFirst({
      where: { id: parsed.appointmentId, tenantId: params.tenantId },
      include: { items: true },
    });
    if (!appt) {
      throw new AppError("Visita no encontrada.", 404, "NOT_FOUND");
    }

    const hasPaidDeposit =
      appt.depositStatus === "PAID" || appt.depositStatus === "TRANSFERRED";
    const nextDepositStatus = hasPaidDeposit ? "FORFEITED" : appt.depositStatus;

    await tx.appointmentItem.updateMany({
      where: { tenantId: params.tenantId, appointmentId: appt.id },
      data: { itemStatus: "CANCELLED" },
    });

    const updated = await tx.appointment.update({
      where: { id: appt.id },
      data: {
        status: "NO_SHOW",
        depositStatus: nextDepositStatus,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "APPOINTMENT_NO_SHOW",
        entity: "Appointment",
        entityId: updated.id,
        metadata: {
          reason: parsed.reason,
          depositStatus: nextDepositStatus,
        },
      },
      tx
    );

    const waitlistMatches = await findMatchingWaitlistForItems({
      tx,
      tenantId: params.tenantId,
      timezone,
      items: appt.items,
    });

    return { appointment: updated, waitlistMatches };
  });
}

export async function markArrived(params: {
  tenantId: string;
  appointmentId: string;
  actorUserId: string;
  actorRole: Role;
}) {
  assertReceptionOrOwnerRole(params.actorRole);

  return prisma.$transaction(async (tx) => {
    const appt = await tx.appointment.findFirst({
      where: { id: params.appointmentId, tenantId: params.tenantId },
    });
    if (!appt) {
      throw new AppError("Visita no encontrada.", 404, "NOT_FOUND");
    }
    if (INACTIVE_APPOINTMENT_STATUSES.includes(appt.status)) {
      throw new ValidationError(
        "No se puede marcar llegada en una visita cancelada o ausente."
      );
    }

    const updated = await tx.appointment.update({
      where: { id: appt.id },
      data: { status: "ARRIVED" },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "APPOINTMENT_ARRIVED",
        entity: "Appointment",
        entityId: updated.id,
      },
      tx
    );

    return updated;
  });
}

/**
 * Excepción exclusiva de OWNER (o SUPER_ADMIN en Modo Soporte cuyo rol efectivo es OWNER).
 */
export async function convertDepositToCredit(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertRoleAllowed(params.actorRole, ["OWNER"]);
  const parsed = convertDepositToCreditSchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    const appt = await tx.appointment.findFirst({
      where: { id: parsed.appointmentId, tenantId: params.tenantId },
    });
    if (!appt) {
      throw new AppError("Visita no encontrada.", 404, "NOT_FOUND");
    }

    if (appt.paidDepositCents <= 0n) {
      throw new ValidationError(
        "Esta visita no posee una seña pagada para convertir a saldo a favor."
      );
    }

    if (
      appt.depositStatus !== "PAID" &&
      appt.depositStatus !== "TRANSFERRED" &&
      appt.depositStatus !== "FORFEITED"
    ) {
      throw new ValidationError(
        `No se puede convertir la seña en estado ${appt.depositStatus}.`
      );
    }

    const updated = await tx.appointment.update({
      where: { id: appt.id },
      data: {
        depositStatus: "CONVERTED_TO_CREDIT",
      },
    });

    await notifyBillingDepositConvertedToCredit(
      {
        tenantId: params.tenantId,
        appointmentId: updated.id,
        clientId: appt.clientId,
        paidDepositCents: appt.paidDepositCents,
        reason: parsed.reason,
        actorUserId: params.actorUserId,
      },
      tx
    );

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "APPOINTMENT_DEPOSIT_CONVERTED_TO_CREDIT",
        entity: "Appointment",
        entityId: updated.id,
        metadata: {
          reason: parsed.reason,
          paidDepositCents: bigintCentsToSafeNumber(appt.paidDepositCents),
          previousDepositStatus: appt.depositStatus,
        },
      },
      tx
    );

    return updated;
  });
}

export async function updateAppointmentItemStatus(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  const parsed = updateItemStatusSchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    const item = await tx.appointmentItem.findFirst({
      where: { id: parsed.appointmentItemId, tenantId: params.tenantId },
      include: {
        appointment: {
          include: {
            items: { select: { id: true, itemStatus: true } },
          },
        },
      },
    });

    if (!item) {
      throw new AppError("Bloque de turno no encontrado.", 404, "NOT_FOUND");
    }

    if (params.actorRole === "PROFESSIONAL") {
      const linkedProf = await tx.professional.findFirst({
        where: {
          tenantId: params.tenantId,
          userId: params.actorUserId,
          isActive: true,
        },
        select: { id: true },
      });

      if (!linkedProf || item.professionalId !== linkedProf.id) {
        throw new ForbiddenError(
          "Solo podés actualizar bloques de turno asignados a tu perfil."
        );
      }

      if (
        parsed.nextStatus !== "IN_PROGRESS" &&
        parsed.nextStatus !== "COMPLETED"
      ) {
        throw new ForbiddenError(
          "Desde cabina solo podés pasar tus bloques a En cabina o Finalizado."
        );
      }
    }

    if (INACTIVE_APPOINTMENT_STATUSES.includes(item.appointment.status)) {
      throw new ValidationError(
        "No se puede modificar un bloque de una visita cancelada o ausente."
      );
    }

    const updatedItem = await tx.appointmentItem.update({
      where: { id: item.id },
      data: { itemStatus: parsed.nextStatus },
    });

    if (parsed.nextStatus === "COMPLETED") {
      await notifyInventoryAppointmentItemCompletedInTx(
        {
          tenantId: params.tenantId,
          appointmentItemId: item.id,
          serviceId: item.serviceId,
          actorUserId: params.actorUserId,
        },
        tx
      );
    }

    // Sincronizar estado global de la visita
    const allStatuses = item.appointment.items.map((it) =>
      it.id === item.id ? parsed.nextStatus : it.itemStatus
    );
    const nonCancelled = allStatuses.filter((s) => s !== "CANCELLED");

    let nextAppointmentStatus: AppointmentStatus = item.appointment.status;
    if (
      nonCancelled.length > 0 &&
      nonCancelled.every((s) => s === "COMPLETED")
    ) {
      nextAppointmentStatus = "COMPLETED";
    } else if (
      nonCancelled.some((s) => s === "IN_PROGRESS" || s === "COMPLETED")
    ) {
      nextAppointmentStatus = "IN_PROGRESS";
    }

    if (nextAppointmentStatus !== item.appointment.status) {
      await tx.appointment.update({
        where: { id: item.appointmentId },
        data: { status: nextAppointmentStatus },
      });
    }

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "APPOINTMENT_ITEM_STATUS_UPDATED",
        entity: "AppointmentItem",
        entityId: updatedItem.id,
        metadata: {
          appointmentId: item.appointmentId,
          previousStatus: item.itemStatus,
          nextStatus: parsed.nextStatus,
          syncedAppointmentStatus: nextAppointmentStatus,
        },
      },
      tx
    );

    return {
      item: updatedItem,
      appointmentStatus: nextAppointmentStatus,
    };
  });
}

export async function sendAppointmentWhatsAppReminder(params: {
  tenantId: string;
  appointmentId: string;
  actorUserId: string;
  actorRole: Role;
}) {
  assertReceptionOrOwnerRole(params.actorRole);

  const [tenant, policy, appt] = await Promise.all([
    prisma.tenant.findUniqueOrThrow({
      where: { id: params.tenantId },
      select: { timezone: true, currency: true },
    }),
    getOrCreateAgendaPolicy(params.tenantId),
    prisma.appointment.findFirst({
      where: { id: params.appointmentId, tenantId: params.tenantId },
      include: {
        client: true,
        items: {
          orderBy: { sortOrder: "asc" },
          include: { service: { select: { name: true } } },
        },
      },
    }),
  ]);

  if (!appt) {
    throw new AppError("Visita no encontrada.", 404, "NOT_FOUND");
  }

  const servicesSummary = appt.items.map((i) => i.service.name).join(" + ");
  let senaText = "No requiere seña.";
  if (appt.depositStatus === "PAID" || appt.depositStatus === "TRANSFERRED") {
    senaText = `Seña registrada: ${formatCents(appt.paidDepositCents, tenant.currency)}.`;
  } else if (appt.expectedDepositCents > 0n) {
    senaText = `Seña requerida: ${formatCents(appt.expectedDepositCents, tenant.currency)}.`;
  }

  const politicaText = `Cambios/cancelaciones con al menos ${policy.cancelWindowHours}h de anticipación.`;

  const dispatch = getWhatsAppProvider().buildReminder({
    phone: appt.client.phone,
    template: policy.whatsappReminderTemplate,
    variables: {
      clienta: appt.client.firstName,
      fecha: formatDateInTenantTz(appt.startsAt, tenant.timezone),
      hora: formatTimeInTenantTz(appt.startsAt, tenant.timezone),
      servicios: servicesSummary,
      sena: senaText,
      politica: politicaText,
    },
  });

  await prisma.$transaction(async (tx) => {
    await tx.appointment.update({
      where: { id: appt.id },
      data: { reminderSentAt: new Date() },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "WHATSAPP_REMINDER_PREPARED",
        entity: "Appointment",
        entityId: appt.id,
        metadata: { channel: dispatch.channel },
      },
      tx
    );
  });

  return dispatch;
}

// ============================================================================
// LECTURAS DE AGENDA (RECEPCIÓN vs CABINA ANTI-FUGA)
// ============================================================================

export interface ReceptionAppointmentItemDTO {
  id: string;
  appointmentId: string;
  sortOrder: number;
  totalItemsInVisit: number;
  otherServiceNames: string[];
  serviceId: string;
  serviceName: string;
  professionalId: string;
  professionalName: string;
  professionalColor: string;
  roomId: string | null;
  roomName: string | null;
  equipmentIds: string[];
  equipmentNames: string[];
  startAtIso: string;
  endAtIso: string;
  dateKey: string;
  startLabel: string;
  endLabel: string;
  bufferAfterMin: number;
  itemStatus: string;
  listPriceCents: number;
  packBadge: PackAgendaBadge | null;
}

export interface ReceptionAppointmentDTO {
  id: string;
  startsAtIso: string;
  endsAtIso: string;
  dateKey: string;
  startLabel: string;
  endLabel: string;
  status: AppointmentStatus;
  expectedDepositCents: number;
  paidDepositCents: number;
  depositStatus: string;
  depositExpiresAtIso: string | null;
  isDepositExpired: boolean;
  depositPaymentMethod: string | null;
  depositReference: string | null;
  depositProofUrl: string | null;
  rescheduleCount: number;
  reminderSentAtIso: string | null;
  notes: string | null;
  client: {
    id: string;
    firstName: string;
    lastName: string;
    fullName: string;
    phone: string;
    email: string | null;
    clinicalAlerts: ClinicalAlertBadge[];
  };
  items: ReceptionAppointmentItemDTO[];
}

export async function getReceptionAgenda(params: {
  tenantId: string;
  tenantSlug: string;
  timezone: string;
  actorRole: Role;
  rangeStartUtc: Date;
  rangeEndUtc: Date;
  now?: Date;
}): Promise<ReceptionAppointmentDTO[]> {
  assertReceptionOrOwnerRole(params.actorRole);
  const now = params.now ?? new Date();

  const appointments = await prisma.appointment.findMany({
    where: {
      tenantId: params.tenantId,
      startsAt: { lt: params.rangeEndUtc },
      endsAt: { gt: params.rangeStartUtc },
    },
    include: {
      client: true,
      items: {
        orderBy: { sortOrder: "asc" },
        include: {
          service: { select: { id: true, name: true, requiresConsent: true } },
          professional: { select: { id: true, name: true, colorHex: true } },
          room: { select: { id: true, name: true } },
          equipments: {
            include: { equipment: { select: { id: true, name: true } } },
          },
        },
      },
    },
    orderBy: { startsAt: "asc" },
  });

  const clientIds = Array.from(new Set(appointments.map((a) => a.clientId)));
  const clientRequiresConsentIds = new Set<string>();
  for (const appt of appointments) {
    if (appt.items.some((item) => item.service.requiresConsent)) {
      clientRequiresConsentIds.add(appt.clientId);
    }
  }
  const allItemIds = appointments.flatMap((a) => a.items.map((it) => it.id));
  const [clinicalAlertsMap, packBadgesMap] = await Promise.all([
    getClinicalAlertBadgesForClients(params.tenantId, clientIds, {
      clientRequiresConsentIds,
      now,
    }),
    getPackBadgesForAppointmentItems(params.tenantId, allItemIds),
  ]);
  const storage = getStorageProvider();

  return Promise.all(
    appointments.map(async (appt) => {
      const isDepositExpired =
        appt.status === "PENDING_DEPOSIT" &&
        appt.depositExpiresAt !== null &&
        appt.depositExpiresAt.getTime() < now.getTime();

      const depositProofUrl = appt.depositProofKey
        ? await storage.getSignedUrl(appt.depositProofKey, 900, {
            tenantSlug: params.tenantSlug,
          })
        : null;

      return {
        id: appt.id,
        startsAtIso: appt.startsAt.toISOString(),
        endsAtIso: appt.endsAt.toISOString(),
        dateKey: getTenantDateKey(appt.startsAt, params.timezone),
        startLabel: formatTimeInTenantTz(appt.startsAt, params.timezone),
        endLabel: formatTimeInTenantTz(appt.endsAt, params.timezone),
        status: appt.status,
        expectedDepositCents: bigintCentsToSafeNumber(
          appt.expectedDepositCents
        ),
        paidDepositCents: bigintCentsToSafeNumber(appt.paidDepositCents),
        depositStatus: appt.depositStatus,
        depositExpiresAtIso: appt.depositExpiresAt?.toISOString() ?? null,
        isDepositExpired,
        depositPaymentMethod: appt.depositPaymentMethod,
        depositReference: appt.depositReference,
        depositProofUrl,
        rescheduleCount: appt.rescheduleCount,
        reminderSentAtIso: appt.reminderSentAt?.toISOString() ?? null,
        notes: appt.notes,
        client: {
          id: appt.client.id,
          firstName: appt.client.firstName,
          lastName: appt.client.lastName,
          fullName: `${appt.client.firstName} ${appt.client.lastName}`,
          phone: appt.client.phone,
          email: appt.client.email,
          clinicalAlerts: clinicalAlertsMap.get(appt.client.id) ?? [],
        },
        items: appt.items.map((item) => ({
          id: item.id,
          appointmentId: appt.id,
          sortOrder: item.sortOrder,
          totalItemsInVisit: appt.items.length,
          otherServiceNames: appt.items
            .filter((other) => other.id !== item.id)
            .map((other) => other.service.name),
          serviceId: item.service.id,
          serviceName: item.service.name,
          professionalId: item.professional.id,
          professionalName: item.professional.name,
          professionalColor: item.professional.colorHex,
          roomId: item.room?.id ?? null,
          roomName: item.room?.name ?? null,
          equipmentIds: item.equipments.map((e) => e.equipment.id),
          equipmentNames: item.equipments.map((e) => e.equipment.name),
          startAtIso: item.startAt.toISOString(),
          endAtIso: item.endAt.toISOString(),
          dateKey: getTenantDateKey(item.startAt, params.timezone),
          startLabel: formatTimeInTenantTz(item.startAt, params.timezone),
          endLabel: formatTimeInTenantTz(item.endAt, params.timezone),
          bufferAfterMin: item.bufferAfterMin,
          itemStatus: item.itemStatus,
          listPriceCents: bigintCentsToSafeNumber(item.listPriceCents),
          packBadge: packBadgesMap.get(item.id) ?? null,
        })),
      };
    })
  );
}

/**
 * DTO anti-fuga para vista de cabina (PROFESSIONAL).
 * Cuando `hideClientContactForProfessionals === true`, `phone` y `email` NO existen en el objeto.
 */
export interface CabinClientDTO {
  id: string;
  firstName: string;
  lastName: string;
  fullName: string;
  clinicalAlerts: ClinicalAlertBadge[];
  phone?: string;
  email?: string | null;
}

export interface CabinTurnItemDTO {
  id: string;
  appointmentId: string;
  sortOrder: number;
  totalItemsInVisit: number;
  otherServiceNames: string[];
  serviceId: string;
  serviceName: string;
  roomName: string | null;
  equipmentNames: string[];
  startAtIso: string;
  endAtIso: string;
  startLabel: string;
  endLabel: string;
  itemStatus: string;
  appointmentStatus: AppointmentStatus;
  notes: string | null;
  /** Badge neutro sin precio cuando el bloque corresponde a una sesión de pack */
  packBadgeLabel: string | null;
  client: CabinClientDTO;
}

export async function getMyCabinAgenda(params: {
  tenantId: string;
  timezone: string;
  userId: string;
  rangeStartUtc: Date;
  rangeEndUtc: Date;
  now?: Date;
}): Promise<{
  professional: { id: string; name: string; colorHex: string } | null;
  hideClientContact: boolean;
  items: CabinTurnItemDTO[];
}> {
  const [policy, professional] = await Promise.all([
    getOrCreateAgendaPolicy(params.tenantId),
    prisma.professional.findFirst({
      where: {
        tenantId: params.tenantId,
        userId: params.userId,
        isActive: true,
      },
      select: { id: true, name: true, colorHex: true },
    }),
  ]);

  if (!professional) {
    return {
      professional: null,
      hideClientContact: policy.hideClientContactForProfessionals,
      items: [],
    };
  }

  const rows = await prisma.appointmentItem.findMany({
    where: {
      tenantId: params.tenantId,
      professionalId: professional.id,
      itemStatus: { not: "CANCELLED" },
      appointment: {
        status: { notIn: INACTIVE_APPOINTMENT_STATUSES },
      },
      startAt: { lt: params.rangeEndUtc },
      endAt: { gt: params.rangeStartUtc },
    },
    include: {
      service: { select: { id: true, name: true, requiresConsent: true } },
      room: { select: { name: true } },
      equipments: {
        include: { equipment: { select: { name: true } } },
      },
      appointment: {
        select: {
          id: true,
          status: true,
          notes: true,
          client: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              ...(policy.hideClientContactForProfessionals
                ? {}
                : { phone: true, email: true }),
            },
          },
          items: {
            orderBy: { sortOrder: "asc" },
            select: {
              id: true,
              service: { select: { name: true } },
            },
          },
        },
      },
    },
    orderBy: { startAt: "asc" },
  });

  const clientIds = Array.from(
    new Set(rows.map((r) => r.appointment.client.id))
  );
  const clientRequiresConsentIds = new Set<string>();
  for (const r of rows) {
    if (r.service.requiresConsent) {
      clientRequiresConsentIds.add(r.appointment.client.id);
    }
  }
  const [clinicalAlertsMap, packBadgesMap] = await Promise.all([
    getClinicalAlertBadgesForClients(params.tenantId, clientIds, {
      clientRequiresConsentIds,
      now: params.now,
    }),
    getPackBadgesForAppointmentItems(
      params.tenantId,
      rows.map((r) => r.id)
    ),
  ]);

  const items: CabinTurnItemDTO[] = rows.map((row) => {
    const rawClient = row.appointment.client as {
      id: string;
      firstName: string;
      lastName: string;
      phone?: string;
      email?: string | null;
    };

    const client: CabinClientDTO = policy.hideClientContactForProfessionals
      ? {
          id: rawClient.id,
          firstName: rawClient.firstName,
          lastName: rawClient.lastName,
          fullName: `${rawClient.firstName} ${rawClient.lastName}`,
          clinicalAlerts: clinicalAlertsMap.get(rawClient.id) ?? [],
        }
      : {
          id: rawClient.id,
          firstName: rawClient.firstName,
          lastName: rawClient.lastName,
          fullName: `${rawClient.firstName} ${rawClient.lastName}`,
          clinicalAlerts: clinicalAlertsMap.get(rawClient.id) ?? [],
          phone: rawClient.phone,
          email: rawClient.email ?? null,
        };

    return {
      id: row.id,
      appointmentId: row.appointment.id,
      sortOrder: row.sortOrder,
      totalItemsInVisit: row.appointment.items.length,
      otherServiceNames: row.appointment.items
        .filter((it) => it.id !== row.id)
        .map((it) => it.service.name),
      serviceId: row.service.id,
      serviceName: row.service.name,
      roomName: row.room?.name ?? null,
      equipmentNames: row.equipments.map((e) => e.equipment.name),
      startAtIso: row.startAt.toISOString(),
      endAtIso: row.endAt.toISOString(),
      startLabel: formatTimeInTenantTz(row.startAt, params.timezone),
      endLabel: formatTimeInTenantTz(row.endAt, params.timezone),
      itemStatus: row.itemStatus,
      appointmentStatus: row.appointment.status,
      notes: row.appointment.notes,
      packBadgeLabel: packBadgesMap.get(row.id)?.label ?? null,
      client,
    };
  });

  return {
    professional,
    hideClientContact: policy.hideClientContactForProfessionals,
    items,
  };
}

// ============================================================================
// WAITLIST (LISTA DE ESPERA)
// ============================================================================

export async function listWaitlist(params: {
  tenantId: string;
  actorRole: Role;
}) {
  assertReceptionOrOwnerRole(params.actorRole);

  const rows = await prisma.waitlistEntry.findMany({
    where: { tenantId: params.tenantId },
    include: {
      client: { select: { id: true, firstName: true, lastName: true, phone: true } },
      service: { select: { id: true, name: true } },
      preferredProfessional: { select: { id: true, name: true } },
    },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 100,
  });

  return rows.map((w) => ({
    id: w.id,
    clientId: w.client.id,
    clientName: `${w.client.firstName} ${w.client.lastName}`,
    clientPhone: w.client.phone,
    serviceId: w.service.id,
    serviceName: w.service.name,
    preferredProfessionalId: w.preferredProfessional?.id ?? null,
    preferredProfessionalName: w.preferredProfessional?.name ?? null,
    preferredDateFrom: utcDateToDateKey(w.preferredDateFrom),
    preferredDateTo: utcDateToDateKey(w.preferredDateTo),
    preferredTimeSlot: w.preferredTimeSlot,
    status: w.status,
    notes: w.notes,
  }));
}

export async function createWaitlistEntry(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertReceptionOrOwnerRole(params.actorRole);
  const data = waitlistEntrySchema.parse(params.input);

  const [client, service, prof] = await Promise.all([
    prisma.client.findFirst({
      where: { id: data.clientId, tenantId: params.tenantId, isActive: true },
      select: { id: true },
    }),
    prisma.service.findFirst({
      where: { id: data.serviceId, tenantId: params.tenantId, isActive: true },
      select: { id: true },
    }),
    data.preferredProfessionalId
      ? prisma.professional.findFirst({
          where: {
            id: data.preferredProfessionalId,
            tenantId: params.tenantId,
            isActive: true,
          },
          select: { id: true },
        })
      : Promise.resolve(null),
  ]);

  if (!client || !service) {
    throw new ValidationError(
      "Clienta o servicio inválido para esta estética."
    );
  }
  if (data.preferredProfessionalId && !prof) {
    throw new ValidationError(
      "Profesional preferida inválida para esta estética."
    );
  }

  return prisma.$transaction(async (tx) => {
    const entry = await tx.waitlistEntry.create({
      data: {
        tenantId: params.tenantId,
        clientId: client.id,
        serviceId: service.id,
        preferredProfessionalId: data.preferredProfessionalId,
        preferredDateFrom: parseDateKeyToUtcMidnight(data.preferredDateFrom),
        preferredDateTo: parseDateKeyToUtcMidnight(data.preferredDateTo),
        preferredTimeSlot: data.preferredTimeSlot,
        status: "WAITING",
        notes: data.notes,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "WAITLIST_ENTRY_CREATED",
        entity: "WaitlistEntry",
        entityId: entry.id,
      },
      tx
    );

    return entry;
  });
}

export async function updateWaitlistStatus(params: {
  tenantId: string;
  entryId: string;
  status: WaitlistStatus;
  actorUserId: string;
  actorRole: Role;
}) {
  assertReceptionOrOwnerRole(params.actorRole);

  const existing = await prisma.waitlistEntry.findFirst({
    where: { id: params.entryId, tenantId: params.tenantId },
    select: { id: true },
  });
  if (!existing) {
    throw new AppError("Registro de lista de espera no encontrado.", 404, "NOT_FOUND");
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.waitlistEntry.update({
      where: { id: existing.id },
      data: { status: params.status },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "WAITLIST_STATUS_UPDATED",
        entity: "WaitlistEntry",
        entityId: updated.id,
        metadata: { status: params.status },
      },
      tx
    );

    return updated;
  });
}
