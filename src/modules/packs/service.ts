import type {
  ClientPackStatus,
  GiftCardStatus,
  GiftCardType,
  Prisma,
  Role,
} from "@prisma/client";
import { recordAuditLog } from "@/core/audit/service";
import { assertRoleAllowed } from "@/core/auth/guards";
import { prisma } from "@/core/db/prisma";
import { AppError, ForbiddenError, ValidationError } from "@/core/errors";
import {
  addBillingPaymentToPackSaleInTx,
  createBillingSaleForPackOrVoucherInTx,
} from "@/core/modules/contracts";
import { getWhatsAppProvider } from "@/core/notifications/whatsapp";
import {
  generateGiftCardCode,
  normalizeGiftCardCode,
} from "@/modules/packs/code";
import {
  cancelClientPackSchema,
  consumePackSessionSchema,
  issueGiftCardSchema,
  packTemplateSchema,
  payClientPackBalanceSchema,
  reversePackConsumptionSchema,
  sellClientPackSchema,
  updatePackTemplateSchema,
  voidGiftCardSchema,
} from "@/modules/packs/schemas";
import {
  parseDateKeyToUtcMidnight,
  utcDateToDateKey,
} from "@/shared/lib/date";
import {
  allocateCents,
  bigintCentsToSafeNumber,
  formatCents,
  numberCentsToBigInt,
} from "@/shared/lib/money";

// ============================================================================
// RBAC HELPERS (ANTI-FUGA)
// ============================================================================

export function assertPacksAccess(actorRole: Role): void {
  if (actorRole === "PROFESSIONAL") {
    throw new ForbiddenError(
      "El rol PROFESSIONAL no tiene acceso al módulo de Packs y Gift Cards."
    );
  }
  assertRoleAllowed(actorRole, ["OWNER", "RECEPTIONIST"]);
}

export function assertPacksOwnerOnly(actorRole: Role): void {
  if (actorRole !== "OWNER") {
    throw new ForbiddenError(
      "Esta operación de Packs / Gift Cards es exclusiva del rol OWNER."
    );
  }
}

function parseOptionalExpiry(
  raw: string | Date | null | undefined
): Date | null {
  if (!raw) return null;
  if (raw instanceof Date) return raw;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const d = parseDateKeyToUtcMidnight(raw);
    d.setUTCHours(23, 59, 59, 999);
    return d;
  }
  return new Date(raw);
}

function addDays(base: Date, days: number): Date {
  return new Date(base.getTime() + days * 24 * 60 * 60_000);
}

export function computeEffectivePackStatus(
  pack: {
    status: ClientPackStatus;
    usedSessions: number;
    totalSessions: number;
    expiresAt: Date | null;
  },
  now = new Date()
): ClientPackStatus {
  if (pack.status === "CANCELLED") return "CANCELLED";
  if (pack.usedSessions >= pack.totalSessions) return "COMPLETED";
  if (pack.expiresAt && pack.expiresAt.getTime() < now.getTime()) {
    return "EXPIRED";
  }
  return pack.status;
}

export function computeEffectiveGiftCardStatus(
  card: {
    status: GiftCardStatus;
    remainingAmountCents: bigint;
    expiresAt: Date | null;
  },
  now = new Date()
): GiftCardStatus {
  if (card.status === "VOIDED") return "VOIDED";
  if (card.remainingAmountCents <= 0n) return "REDEEMED";
  if (card.expiresAt && card.expiresAt.getTime() < now.getTime()) {
    return "EXPIRED";
  }
  return card.status;
}

// ============================================================================
// PLANTILLAS DE PACKS (OWNER ONLY MUTATIONS)
// ============================================================================

export async function listPackTemplates(params: {
  tenantId: string;
  actorRole: Role;
  onlyActive?: boolean;
}) {
  assertPacksAccess(params.actorRole);

  const rows = await prisma.packTemplate.findMany({
    where: {
      tenantId: params.tenantId,
      ...(params.onlyActive ? { isActive: true } : {}),
    },
    include: {
      service: { select: { id: true, name: true, category: true, priceCents: true } },
    },
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
  });

  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    serviceId: t.serviceId,
    serviceName: t.service.name,
    serviceCategory: t.service.category,
    serviceListPriceCents: bigintCentsToSafeNumber(t.service.priceCents),
    totalSessions: t.totalSessions,
    priceCents: bigintCentsToSafeNumber(t.priceCents),
    perSessionPreviewCents: bigintCentsToSafeNumber(
      allocateCents(t.priceCents, t.totalSessions)[0]!
    ),
    validityDays: t.validityDays,
    isActive: t.isActive,
  }));
}

export async function createPackTemplate(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertPacksOwnerOnly(params.actorRole);
  const data = packTemplateSchema.parse(params.input);

  const service = await prisma.service.findFirst({
    where: { id: data.serviceId, tenantId: params.tenantId, isActive: true },
    select: { id: true, name: true },
  });
  if (!service) {
    throw new ValidationError("El servicio seleccionado no pertenece a esta estética.");
  }

  return prisma.$transaction(async (tx) => {
    const created = await tx.packTemplate.create({
      data: {
        tenantId: params.tenantId,
        name: data.name,
        serviceId: service.id,
        totalSessions: data.totalSessions,
        priceCents: numberCentsToBigInt(data.priceCents),
        validityDays: data.validityDays,
        isActive: data.isActive,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "PACK_TEMPLATE_CREATED",
        entity: "PackTemplate",
        entityId: created.id,
        metadata: {
          name: created.name,
          serviceId: created.serviceId,
          totalSessions: created.totalSessions,
          priceCents: data.priceCents,
        },
      },
      tx
    );

    return created;
  });
}

export async function updatePackTemplate(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertPacksOwnerOnly(params.actorRole);
  const data = updatePackTemplateSchema.parse(params.input);

  const existing = await prisma.packTemplate.findFirst({
    where: { id: data.id, tenantId: params.tenantId },
  });
  if (!existing) {
    throw new AppError("Plantilla de pack no encontrada.", 404, "NOT_FOUND");
  }

  if (data.serviceId) {
    const service = await prisma.service.findFirst({
      where: { id: data.serviceId, tenantId: params.tenantId },
      select: { id: true },
    });
    if (!service) {
      throw new ValidationError("El servicio seleccionado no pertenece a esta estética.");
    }
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.packTemplate.update({
      where: { id: existing.id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.serviceId !== undefined ? { serviceId: data.serviceId } : {}),
        ...(data.totalSessions !== undefined
          ? { totalSessions: data.totalSessions }
          : {}),
        ...(data.priceCents !== undefined
          ? { priceCents: numberCentsToBigInt(data.priceCents) }
          : {}),
        ...(data.validityDays !== undefined
          ? { validityDays: data.validityDays }
          : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "PACK_TEMPLATE_UPDATED",
        entity: "PackTemplate",
        entityId: updated.id,
        metadata: {
          name: updated.name,
          isActive: updated.isActive,
        },
      },
      tx
    );

    return updated;
  });
}

// ============================================================================
// VENTA Y PAGO DE PACKS DE CLIENTAS
// ============================================================================

export async function sellClientPack(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
  now?: Date;
}) {
  assertPacksAccess(params.actorRole);
  const data = sellClientPackSchema.parse(params.input);
  const now = params.now ?? new Date();

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${params.tenantId}))`;

    const client = await tx.client.findFirst({
      where: { id: data.clientId, tenantId: params.tenantId, isActive: true },
      select: { id: true, firstName: true, lastName: true },
    });
    if (!client) {
      throw new ValidationError("La clienta seleccionada no pertenece a esta estética.");
    }

    let template = null;
    if (data.packTemplateId) {
      template = await tx.packTemplate.findFirst({
        where: { id: data.packTemplateId, tenantId: params.tenantId },
      });
      if (!template) {
        throw new ValidationError("La plantilla de pack seleccionada no existe.");
      }
    }

    const serviceId = data.serviceId ?? template?.serviceId;
    if (!serviceId) {
      throw new ValidationError("Indicá un servicio o una plantilla de pack.");
    }

    const service = await tx.service.findFirst({
      where: { id: serviceId, tenantId: params.tenantId },
      select: { id: true, name: true },
    });
    if (!service) {
      throw new ValidationError("El servicio no pertenece a esta estética.");
    }

    const packName = data.name ?? template?.name ?? `Pack ${service.name}`;
    const totalSessions = data.totalSessions ?? template?.totalSessions;
    if (!totalSessions || totalSessions < 1) {
      throw new ValidationError("La cantidad de sesiones del pack debe ser mayor a 0.");
    }

    const listPriceCents = template
      ? template.priceCents
      : data.agreedTotalCents !== undefined
        ? numberCentsToBigInt(data.agreedTotalCents)
        : 0n;

    const agreedTotalCents =
      data.agreedTotalCents !== undefined
        ? numberCentsToBigInt(data.agreedTotalCents)
        : template
          ? template.priceCents
          : 0n;

    if (agreedTotalCents <= 0n) {
      throw new ValidationError("El precio total acordado del pack debe ser mayor a 0.");
    }

    if (data.soldByProfessionalId) {
      const prof = await tx.professional.findFirst({
        where: { id: data.soldByProfessionalId, tenantId: params.tenantId },
        select: { id: true },
      });
      if (!prof) {
        throw new ValidationError("La profesional vendedora no pertenece a esta estética.");
      }
    }

    let expiresAt = parseOptionalExpiry(data.expiresAt);
    if (!expiresAt) {
      const validityDays =
        data.validityDays !== undefined
          ? data.validityDays
          : template?.validityDays ?? null;
      if (validityDays && validityDays > 0) {
        expiresAt = addDays(now, validityDays);
      }
    }

    // Integración desacoplada con BILLING si está activo
    const billingSale = await createBillingSaleForPackOrVoucherInTx(
      {
        tenantId: params.tenantId,
        clientId: client.id,
        itemType: "PACK",
        serviceId: service.id,
        professionalId: data.soldByProfessionalId,
        description: `${packName} (${totalSessions} sesiones)`,
        listPriceCents: listPriceCents > agreedTotalCents ? listPriceCents : agreedTotalCents,
        agreedTotalCents,
        payments: data.payments,
        notes: data.notes,
        actorUserId: params.actorUserId,
        paidAt: now,
      },
      tx
    );

    let paidCents = 0n;
    if (billingSale) {
      paidCents = billingSale.totalPaidAppliedCents;
    } else if (data.payments.length > 0) {
      paidCents = data.payments.reduce(
        (acc, p) => acc + numberCentsToBigInt(p.appliedToDebtCents),
        0n
      );
      if (paidCents > agreedTotalCents) {
        throw new ValidationError("El monto pagado supera el total acordado del pack.");
      }
    } else if (data.manualPaidCents !== undefined) {
      paidCents = numberCentsToBigInt(data.manualPaidCents);
      if (paidCents > agreedTotalCents) {
        throw new ValidationError("El monto pagado supera el total acordado del pack.");
      }
    }

    const clientPack = await tx.clientPack.create({
      data: {
        tenantId: params.tenantId,
        clientId: client.id,
        packTemplateId: template?.id ?? null,
        serviceId: service.id,
        name: packName,
        totalSessions,
        usedSessions: 0,
        agreedTotalCents,
        paidCents,
        soldByProfessionalId: data.soldByProfessionalId,
        saleId: billingSale?.saleId ?? null,
        purchasedAt: now,
        expiresAt,
        status: "ACTIVE",
        notes: data.notes,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "CLIENT_PACK_SOLD",
        entity: "ClientPack",
        entityId: clientPack.id,
        metadata: {
          clientId: client.id,
          name: packName,
          totalSessions,
          agreedTotalCents: bigintCentsToSafeNumber(agreedTotalCents),
          paidCents: bigintCentsToSafeNumber(paidCents),
          saleId: billingSale?.saleId ?? null,
        },
      },
      tx
    );

    return {
      clientPack,
      saleId: billingSale?.saleId ?? null,
    };
  });
}

export async function payClientPackBalance(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
  now?: Date;
}) {
  assertPacksAccess(params.actorRole);
  const data = payClientPackBalanceSchema.parse(params.input);
  const now = params.now ?? new Date();

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${params.tenantId}))`;

    const pack = await tx.clientPack.findFirst({
      where: { id: data.clientPackId, tenantId: params.tenantId },
    });
    if (!pack) {
      throw new AppError("Pack no encontrado.", 404, "NOT_FOUND");
    }
    if (pack.status === "CANCELLED") {
      throw new ValidationError("No se puede cobrar saldo de un pack cancelado.");
    }

    const pendingCents = pack.agreedTotalCents - pack.paidCents;
    if (pendingCents <= 0n) {
      throw new ValidationError("Este pack ya se encuentra pagado en su totalidad.");
    }

    let addedPaidCents = 0n;
    let saleId = pack.saleId;

    if (data.payments.length > 0) {
      const requestedSum = data.payments.reduce(
        (acc, p) => acc + numberCentsToBigInt(p.appliedToDebtCents),
        0n
      );
      if (requestedSum > pendingCents) {
        throw new ValidationError(
          "El pago supera el saldo pendiente del pack."
        );
      }

      if (saleId) {
        const res = await addBillingPaymentToPackSaleInTx(
          {
            tenantId: params.tenantId,
            saleId,
            payments: data.payments,
            actorUserId: params.actorUserId,
            paidAt: now,
          },
          tx
        );
        addedPaidCents = res ? res.addedAppliedCents : requestedSum;
      } else {
        const res = await createBillingSaleForPackOrVoucherInTx(
          {
            tenantId: params.tenantId,
            clientId: pack.clientId,
            itemType: "PACK",
            serviceId: pack.serviceId,
            professionalId: pack.soldByProfessionalId,
            description: `Saldo pack: ${pack.name}`,
            listPriceCents: pendingCents,
            agreedTotalCents: pendingCents,
            payments: data.payments,
            notes: `Cobro de saldo del pack ${pack.id}`,
            actorUserId: params.actorUserId,
            paidAt: now,
          },
          tx
        );
        if (res) {
          saleId = res.saleId;
          addedPaidCents = res.totalPaidAppliedCents;
        } else {
          addedPaidCents = requestedSum;
        }
      }
    } else if (data.manualPaidCents !== undefined) {
      const manual = numberCentsToBigInt(data.manualPaidCents);
      if (manual > pendingCents) {
        throw new ValidationError("El monto ingresado supera el saldo pendiente.");
      }
      addedPaidCents = manual;
    } else {
      throw new ValidationError("Ingresá al menos un pago para registrar.");
    }

    const updated = await tx.clientPack.update({
      where: { id: pack.id },
      data: {
        paidCents: pack.paidCents + addedPaidCents,
        saleId,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "CLIENT_PACK_PAYMENT_RECORDED",
        entity: "ClientPack",
        entityId: updated.id,
        metadata: {
          addedPaidCents: bigintCentsToSafeNumber(addedPaidCents),
          newPaidCents: bigintCentsToSafeNumber(updated.paidCents),
          saleId,
        },
      },
      tx
    );

    return updated;
  });
}

// ============================================================================
// CONSUMO DE SESIONES CON PRORRATEO EXACTO + REVERSIÓN SEGURA
// ============================================================================

export async function consumePackSessionInTx(
  params: {
    tenantId: string;
    clientPackId: string;
    appointmentItemId: string | null;
    performedByProfessionalId: string | null;
    actorUserId: string;
    consumedAt: Date;
    expectedClientId?: string;
    expectedServiceId?: string;
  },
  tx: Prisma.TransactionClient
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${params.tenantId}:pack:${params.clientPackId}`}))`;

  const pack = await tx.clientPack.findFirst({
    where: { id: params.clientPackId, tenantId: params.tenantId },
  });
  if (!pack) {
    throw new AppError("Pack de la clienta no encontrado.", 404, "NOT_FOUND");
  }

  if (params.expectedClientId && pack.clientId !== params.expectedClientId) {
    throw new ValidationError("El pack no pertenece a la clienta indicada.");
  }

  if (params.expectedServiceId && pack.serviceId !== params.expectedServiceId) {
    throw new ValidationError(
      "El servicio del turno no coincide con el servicio cubierto por este pack."
    );
  }

  if (pack.status === "CANCELLED") {
    throw new ValidationError("Este pack fue cancelado y no admite consumos.");
  }

  if (pack.status === "EXPIRED") {
    throw new ValidationError("Este pack está vencido y no admite consumos.");
  }

  if (pack.expiresAt && pack.expiresAt.getTime() < params.consumedAt.getTime()) {
    await tx.clientPack.update({
      where: { id: pack.id },
      data: { status: "EXPIRED" },
    });
    throw new ValidationError("Este pack se encuentra vencido.");
  }

  if (pack.status === "COMPLETED" || pack.usedSessions >= pack.totalSessions) {
    throw new ValidationError("Este pack ya agotó todas sus sesiones.");
  }

  let resolvedProfId = params.performedByProfessionalId;
  if (params.appointmentItemId) {
    const existingForTurn = await tx.packSessionConsumption.findFirst({
      where: {
        tenantId: params.tenantId,
        appointmentItemId: params.appointmentItemId,
        reversedAt: null,
      },
      select: { id: true },
    });
    if (existingForTurn) {
      throw new AppError(
        "Este turno ya tiene una sesión de pack descontada.",
        409,
        "PACK_SESSION_ALREADY_CONSUMED"
      );
    }

    const item = await tx.appointmentItem.findFirst({
      where: {
        id: params.appointmentItemId,
        tenantId: params.tenantId,
        appointment: { tenantId: params.tenantId, clientId: pack.clientId },
      },
      select: { id: true, serviceId: true, professionalId: true },
    });
    if (!item) {
      throw new ValidationError(
        "El turno vinculado no pertenece a esta clienta o estética."
      );
    }
    if (item.serviceId !== pack.serviceId) {
      throw new ValidationError(
        "El servicio del turno no coincide con el servicio del pack."
      );
    }
    if (!resolvedProfId) {
      resolvedProfId = item.professionalId;
    }
  } else if (resolvedProfId) {
    const prof = await tx.professional.findFirst({
      where: { id: resolvedProfId, tenantId: params.tenantId },
      select: { id: true },
    });
    if (!prof) {
      throw new ValidationError("La profesional no pertenece a esta estética.");
    }
  }

  // Calcular número de sesión libre (1..totalSessions) usando prorrateo exacto allocateCents
  const activeConsumptions = await tx.packSessionConsumption.findMany({
    where: {
      tenantId: params.tenantId,
      clientPackId: pack.id,
      reversedAt: null,
    },
    select: { sessionNumber: true },
  });
  const usedNumbers = new Set(activeConsumptions.map((c) => c.sessionNumber));

  let sessionNumber = 1;
  while (usedNumbers.has(sessionNumber) && sessionNumber <= pack.totalSessions) {
    sessionNumber += 1;
  }
  if (sessionNumber > pack.totalSessions) {
    throw new ValidationError("Este pack ya agotó todas sus sesiones.");
  }

  const shares = allocateCents(pack.agreedTotalCents, pack.totalSessions);
  const allocatedValueCents = shares[sessionNumber - 1]!;

  const consumption = await tx.packSessionConsumption.create({
    data: {
      tenantId: params.tenantId,
      clientPackId: pack.id,
      sessionNumber,
      appointmentItemId: params.appointmentItemId,
      performedByProfessionalId: resolvedProfId,
      allocatedValueCents,
      consumedAt: params.consumedAt,
      recordedByUserId: params.actorUserId,
    },
  });

  const nextUsed = pack.usedSessions + 1;
  const nextStatus: ClientPackStatus =
    nextUsed >= pack.totalSessions ? "COMPLETED" : "ACTIVE";

  const updatedPack = await tx.clientPack.update({
    where: { id: pack.id },
    data: {
      usedSessions: nextUsed,
      status: nextStatus,
    },
  });

  await recordAuditLog(
    {
      tenantId: params.tenantId,
      userId: params.actorUserId,
      action: "PACK_SESSION_CONSUMED",
      entity: "PackSessionConsumption",
      entityId: consumption.id,
      metadata: {
        clientPackId: pack.id,
        sessionNumber,
        totalSessions: pack.totalSessions,
        appointmentItemId: params.appointmentItemId,
        allocatedValueCents: bigintCentsToSafeNumber(allocatedValueCents),
      },
    },
    tx
  );

  return {
    consumption,
    pack: updatedPack,
  };
}

export async function consumePackSession(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertPacksAccess(params.actorRole);
  const data = consumePackSessionSchema.parse(params.input);

  return prisma.$transaction((tx) =>
    consumePackSessionInTx(
      {
        tenantId: params.tenantId,
        clientPackId: data.clientPackId,
        appointmentItemId: data.appointmentItemId,
        performedByProfessionalId: data.performedByProfessionalId,
        actorUserId: params.actorUserId,
        consumedAt: data.consumedAt,
      },
      tx
    )
  );
}

export async function reversePackSessionConsumptionInTx(
  params: {
    tenantId: string;
    consumptionId: string;
    actorUserId: string;
    reason: string;
    now?: Date;
  },
  tx: Prisma.TransactionClient
) {
  const now = params.now ?? new Date();

  const consumption = await tx.packSessionConsumption.findFirst({
    where: { id: params.consumptionId, tenantId: params.tenantId },
    include: { clientPack: true },
  });
  if (!consumption) {
    throw new AppError("Consumo de pack no encontrado.", 404, "NOT_FOUND");
  }
  if (consumption.reversedAt) {
    throw new ValidationError("Este consumo ya fue revertido.");
  }

  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${params.tenantId}:pack:${consumption.clientPackId}`}))`;

  const previousAppointmentItemId = consumption.appointmentItemId;

  const updatedConsumption = await tx.packSessionConsumption.update({
    where: { id: consumption.id },
    data: {
      appointmentItemId: null,
      reversedAt: now,
      reversedByUserId: params.actorUserId,
      reverseReason: params.reason,
    },
  });

  const nextUsed = Math.max(0, consumption.clientPack.usedSessions - 1);
  let nextStatus: ClientPackStatus = consumption.clientPack.status;
  if (consumption.clientPack.status !== "CANCELLED") {
    const isExpired =
      consumption.clientPack.expiresAt !== null &&
      consumption.clientPack.expiresAt.getTime() < now.getTime();
    nextStatus = isExpired ? "EXPIRED" : "ACTIVE";
  }

  const updatedPack = await tx.clientPack.update({
    where: { id: consumption.clientPackId },
    data: {
      usedSessions: nextUsed,
      status: nextStatus,
    },
  });

  await recordAuditLog(
    {
      tenantId: params.tenantId,
      userId: params.actorUserId,
      action: "PACK_SESSION_REVERSED",
      entity: "PackSessionConsumption",
      entityId: consumption.id,
      metadata: {
        clientPackId: consumption.clientPackId,
        sessionNumber: consumption.sessionNumber,
        previousAppointmentItemId,
        reason: params.reason,
      },
    },
    tx
  );

  return { consumption: updatedConsumption, pack: updatedPack };
}

export async function reversePackSessionConsumption(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
  now?: Date;
}) {
  assertPacksOwnerOnly(params.actorRole);
  const data = reversePackConsumptionSchema.parse(params.input);

  return prisma.$transaction((tx) =>
    reversePackSessionConsumptionInTx(
      {
        tenantId: params.tenantId,
        consumptionId: data.consumptionId,
        actorUserId: params.actorUserId,
        reason: data.reason,
        now: params.now,
      },
      tx
    )
  );
}

export async function cancelClientPack(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertPacksOwnerOnly(params.actorRole);
  const data = cancelClientPackSchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    const pack = await tx.clientPack.findFirst({
      where: { id: data.clientPackId, tenantId: params.tenantId },
    });
    if (!pack) {
      throw new AppError("Pack no encontrado.", 404, "NOT_FOUND");
    }
    if (pack.status === "CANCELLED") {
      throw new ValidationError("Este pack ya está cancelado.");
    }

    const updated = await tx.clientPack.update({
      where: { id: pack.id },
      data: {
        status: "CANCELLED",
        notes: pack.notes
          ? `${pack.notes}\n[Cancelado]: ${data.reason}`
          : `[Cancelado]: ${data.reason}`,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "CLIENT_PACK_CANCELLED",
        entity: "ClientPack",
        entityId: updated.id,
        metadata: { reason: data.reason },
      },
      tx
    );

    return updated;
  });
}

// ============================================================================
// GIFT CARDS / VOUCHERS
// ============================================================================

async function generateUniqueGiftCardCodeInTx(
  tenantId: string,
  tx: Prisma.TransactionClient,
  preferredCode?: string | null
): Promise<string> {
  if (preferredCode) {
    const normalized = normalizeGiftCardCode(preferredCode);
    const conflict = await tx.giftCard.findUnique({
      where: { tenantId_code: { tenantId, code: normalized } },
      select: { id: true },
    });
    if (conflict) {
      throw new AppError(
        `El código de Gift Card "${normalized}" ya existe.`,
        409,
        "DUPLICATE_GIFT_CARD_CODE"
      );
    }
    return normalized;
  }

  for (let attempt = 0; attempt < 10; attempt++) {
    const code = generateGiftCardCode();
    const conflict = await tx.giftCard.findUnique({
      where: { tenantId_code: { tenantId, code } },
      select: { id: true },
    });
    if (!conflict) return code;
  }

  throw new Error("No se pudo generar un código único de Gift Card.");
}

export async function issueGiftCard(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
  now?: Date;
}) {
  assertPacksAccess(params.actorRole);
  const data = issueGiftCardSchema.parse(params.input);
  const now = params.now ?? new Date();

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${params.tenantId}))`;

    let service: { id: string; name: string; priceCents: bigint } | null = null;
    if (data.type === "SPECIFIC_SERVICE") {
      if (!data.serviceId) {
        throw new ValidationError(
          "Seleccioná el servicio para la Gift Card de servicio específico."
        );
      }
      service = await tx.service.findFirst({
        where: { id: data.serviceId, tenantId: params.tenantId },
        select: { id: true, name: true, priceCents: true },
      });
      if (!service) {
        throw new ValidationError("El servicio seleccionado no pertenece a esta estética.");
      }
    }

    const initialAmountCents =
      data.initialAmountCents !== undefined
        ? numberCentsToBigInt(data.initialAmountCents)
        : service?.priceCents ?? 0n;

    if (initialAmountCents <= 0n) {
      throw new ValidationError("El monto de la Gift Card debe ser mayor a 0.");
    }

    if (data.purchaserClientId) {
      const c = await tx.client.findFirst({
        where: { id: data.purchaserClientId, tenantId: params.tenantId },
        select: { id: true },
      });
      if (!c) {
        throw new ValidationError("La clienta compradora no pertenece a esta estética.");
      }
    }

    if (data.recipientClientId) {
      const c = await tx.client.findFirst({
        where: { id: data.recipientClientId, tenantId: params.tenantId },
        select: { id: true },
      });
      if (!c) {
        throw new ValidationError("La clienta destinataria no pertenece a esta estética.");
      }
    }

    const code = await generateUniqueGiftCardCodeInTx(
      params.tenantId,
      tx,
      data.customCode
    );
    const expiresAt = parseOptionalExpiry(data.expiresAt);

    const description =
      data.type === "SPECIFIC_SERVICE" && service
        ? `Gift Card ${code} · ${service.name} (para ${data.recipientName})`
        : `Gift Card ${code} (para ${data.recipientName})`;

    const billingSale = await createBillingSaleForPackOrVoucherInTx(
      {
        tenantId: params.tenantId,
        clientId: data.purchaserClientId,
        itemType: "VOUCHER",
        serviceId: service?.id ?? null,
        professionalId: null,
        description,
        listPriceCents: initialAmountCents,
        agreedTotalCents: initialAmountCents,
        payments: data.payments,
        notes: data.message,
        actorUserId: params.actorUserId,
        paidAt: now,
      },
      tx
    );

    const giftCard = await tx.giftCard.create({
      data: {
        tenantId: params.tenantId,
        code,
        type: data.type,
        initialAmountCents,
        remainingAmountCents: initialAmountCents,
        serviceId: service?.id ?? null,
        purchaserName: data.purchaserName,
        purchaserClientId: data.purchaserClientId,
        recipientName: data.recipientName,
        recipientPhone: data.recipientPhone,
        recipientClientId: data.recipientClientId,
        message: data.message,
        expiresAt,
        status: "ACTIVE",
        saleId: billingSale?.saleId ?? null,
        createdByUserId: params.actorUserId,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "GIFT_CARD_ISSUED",
        entity: "GiftCard",
        entityId: giftCard.id,
        metadata: {
          code,
          type: data.type,
          initialAmountCents: bigintCentsToSafeNumber(initialAmountCents),
          recipientName: data.recipientName,
          saleId: billingSale?.saleId ?? null,
        },
      },
      tx
    );

    return {
      giftCard,
      saleId: billingSale?.saleId ?? null,
    };
  });
}

export async function redeemGiftCardInTx(
  params: {
    tenantId: string;
    code: string;
    amountCents: bigint;
    saleId: string;
    redeemedByClientId: string | null;
    actorUserId: string;
    now: Date;
  },
  tx: Prisma.TransactionClient
) {
  const normalizedCode = normalizeGiftCardCode(params.code);
  if (!normalizedCode) {
    throw new ValidationError(
      "Ingresá el código de la Gift Card / Voucher para canjear."
    );
  }

  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${params.tenantId}:gift:${normalizedCode}`}))`;

  const card = await tx.giftCard.findUnique({
    where: {
      tenantId_code: { tenantId: params.tenantId, code: normalizedCode },
    },
  });
  if (!card) {
    throw new ValidationError(
      `No se encontró ninguna Gift Card con código "${normalizedCode}".`
    );
  }
  if (card.status === "VOIDED") {
    throw new ValidationError(`La Gift Card "${normalizedCode}" fue anulada.`);
  }
  if (card.status === "EXPIRED") {
    throw new ValidationError(`La Gift Card "${normalizedCode}" está vencida.`);
  }
  if (card.expiresAt && card.expiresAt.getTime() < params.now.getTime()) {
    await tx.giftCard.update({
      where: { id: card.id },
      data: { status: "EXPIRED" },
    });
    throw new ValidationError(`La Gift Card "${normalizedCode}" se encuentra vencida.`);
  }
  if (card.status === "REDEEMED" || card.remainingAmountCents <= 0n) {
    throw new ValidationError(
      `La Gift Card "${normalizedCode}" ya fue canjeada en su totalidad.`
    );
  }
  if (params.amountCents <= 0n) {
    throw new ValidationError("El monto a canjear debe ser mayor a 0.");
  }
  if (params.amountCents > card.remainingAmountCents) {
    throw new ValidationError(
      `El monto a canjear supera el saldo disponible de la Gift Card "${normalizedCode}".`
    );
  }

  const nextRemaining = card.remainingAmountCents - params.amountCents;
  const nextStatus: GiftCardStatus = nextRemaining === 0n ? "REDEEMED" : "ACTIVE";

  await tx.giftCard.update({
    where: { id: card.id },
    data: {
      remainingAmountCents: nextRemaining,
      status: nextStatus,
    },
  });

  const redemption = await tx.giftCardRedemption.create({
    data: {
      tenantId: params.tenantId,
      giftCardId: card.id,
      saleId: params.saleId,
      amountCents: params.amountCents,
      redeemedByClientId: params.redeemedByClientId,
      redeemedAt: params.now,
      recordedByUserId: params.actorUserId,
    },
  });

  await recordAuditLog(
    {
      tenantId: params.tenantId,
      userId: params.actorUserId,
      action: "GIFT_CARD_REDEEMED",
      entity: "GiftCard",
      entityId: card.id,
      metadata: {
        code: card.code,
        redemptionId: redemption.id,
        saleId: params.saleId,
        amountCents: bigintCentsToSafeNumber(params.amountCents),
        remainingAmountCents: bigintCentsToSafeNumber(nextRemaining),
      },
    },
    tx
  );

  return {
    giftCardId: card.id,
    code: card.code,
    remainingAmountCents: nextRemaining,
  };
}

export async function reverseGiftCardRedemptionsForSaleInTx(
  params: {
    tenantId: string;
    saleId: string;
    actorUserId: string;
    reason: string;
    now?: Date;
  },
  tx: Prisma.TransactionClient
) {
  const now = params.now ?? new Date();

  const redemptions = await tx.giftCardRedemption.findMany({
    where: {
      tenantId: params.tenantId,
      saleId: params.saleId,
      reversedAt: null,
    },
    include: { giftCard: true },
  });

  for (const r of redemptions) {
    await tx.giftCardRedemption.update({
      where: { id: r.id },
      data: { reversedAt: now },
    });

    const card = await tx.giftCard.findUnique({
      where: { id: r.giftCardId },
    });
    if (!card || card.status === "VOIDED") continue;

    const restoredRemaining =
      card.remainingAmountCents + r.amountCents > card.initialAmountCents
        ? card.initialAmountCents
        : card.remainingAmountCents + r.amountCents;

    const isExpired =
      card.expiresAt !== null && card.expiresAt.getTime() < now.getTime();
    const nextStatus: GiftCardStatus = isExpired
      ? "EXPIRED"
      : restoredRemaining > 0n
        ? "ACTIVE"
        : "REDEEMED";

    await tx.giftCard.update({
      where: { id: card.id },
      data: {
        remainingAmountCents: restoredRemaining,
        status: nextStatus,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "GIFT_CARD_REDEMPTION_REVERSED",
        entity: "GiftCard",
        entityId: card.id,
        metadata: {
          code: card.code,
          redemptionId: r.id,
          saleId: params.saleId,
          restoredAmountCents: bigintCentsToSafeNumber(r.amountCents),
          reason: params.reason,
        },
      },
      tx
    );
  }
}

export async function voidGiftCard(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertPacksOwnerOnly(params.actorRole);
  const data = voidGiftCardSchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    const card = await tx.giftCard.findFirst({
      where: { id: data.giftCardId, tenantId: params.tenantId },
      include: { redemptions: { where: { reversedAt: null } } },
    });
    if (!card) {
      throw new AppError("Gift Card no encontrada.", 404, "NOT_FOUND");
    }
    if (card.status === "VOIDED") {
      throw new ValidationError("Esta Gift Card ya fue anulada.");
    }
    if (card.redemptions.length > 0) {
      throw new ValidationError(
        "No se puede anular una Gift Card que ya posee canjes activos. Anulá primero la venta correspondiente."
      );
    }

    const updated = await tx.giftCard.update({
      where: { id: card.id },
      data: {
        status: "VOIDED",
        remainingAmountCents: 0n,
        voidedAt: new Date(),
        voidReason: data.reason,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "GIFT_CARD_VOIDED",
        entity: "GiftCard",
        entityId: updated.id,
        metadata: { code: card.code, reason: data.reason },
      },
      tx
    );

    return updated;
  });
}

export async function lookupGiftCardByCode(params: {
  tenantId: string;
  actorRole: Role;
  code: string;
  now?: Date;
}) {
  assertPacksAccess(params.actorRole);
  const normalized = normalizeGiftCardCode(params.code);
  if (!normalized) return null;
  const now = params.now ?? new Date();

  const card = await prisma.giftCard.findUnique({
    where: { tenantId_code: { tenantId: params.tenantId, code: normalized } },
    include: {
      service: { select: { id: true, name: true } },
      redemptions: {
        orderBy: { redeemedAt: "desc" },
        include: {
          redeemedByClient: { select: { firstName: true, lastName: true } },
          recordedByUser: { select: { name: true } },
        },
      },
    },
  });
  if (!card) return null;

  return {
    id: card.id,
    code: card.code,
    type: card.type,
    status: computeEffectiveGiftCardStatus(card, now),
    initialAmountCents: bigintCentsToSafeNumber(card.initialAmountCents),
    remainingAmountCents: bigintCentsToSafeNumber(card.remainingAmountCents),
    serviceId: card.serviceId,
    serviceName: card.service?.name ?? null,
    purchaserName: card.purchaserName,
    recipientName: card.recipientName,
    recipientPhone: card.recipientPhone,
    message: card.message,
    expiresAtIso: card.expiresAt?.toISOString() ?? null,
    expiresDateKey: card.expiresAt ? utcDateToDateKey(card.expiresAt) : null,
    createdAtIso: card.createdAt.toISOString(),
    redemptions: card.redemptions.map((r) => ({
      id: r.id,
      saleId: r.saleId,
      amountCents: bigintCentsToSafeNumber(r.amountCents),
      redeemedByClientName: r.redeemedByClient
        ? `${r.redeemedByClient.firstName} ${r.redeemedByClient.lastName}`
        : null,
      redeemedAtIso: r.redeemedAt.toISOString(),
      recordedByName: r.recordedByUser.name,
      reversedAtIso: r.reversedAt?.toISOString() ?? null,
    })),
  };
}

export async function buildGiftCardWhatsAppLink(params: {
  tenantId: string;
  actorRole: Role;
  giftCardId: string;
  overridePhone?: string | null;
}) {
  assertPacksAccess(params.actorRole);

  const [tenant, card] = await Promise.all([
    prisma.tenant.findUniqueOrThrow({
      where: { id: params.tenantId },
      select: { name: true, currency: true },
    }),
    prisma.giftCard.findFirst({
      where: { id: params.giftCardId, tenantId: params.tenantId },
      include: {
        service: { select: { name: true } },
        recipientClient: { select: { phone: true } },
      },
    }),
  ]);

  if (!card) {
    throw new AppError("Gift Card no encontrada.", 404, "NOT_FOUND");
  }

  const phone =
    params.overridePhone?.trim() ||
    card.recipientPhone ||
    card.recipientClient?.phone;
  if (!phone) {
    throw new ValidationError(
      "Esta Gift Card no tiene un teléfono de destinataria cargado."
    );
  }

  const benefitText =
    card.type === "SPECIFIC_SERVICE" && card.service
      ? `un servicio de *${card.service.name}* (valor ${formatCents(card.initialAmountCents, tenant.currency)})`
      : `un crédito de *${formatCents(card.initialAmountCents, tenant.currency)}*`;

  const expiryText = card.expiresAt
    ? `\nVálida hasta: ${utcDateToDateKey(card.expiresAt)}`
    : "";
  const dedication = card.message ? `\nMensaje: "${card.message}"` : "";

  const message = `¡Hola ${card.recipientName}! 🎁 ${card.purchaserName} te regaló una Gift Card en *${tenant.name}* por ${benefitText}.\nCódigo para canjear: *${card.code}*${dedication}${expiryText}\n¡Te esperamos!`;

  return getWhatsAppProvider().buildMessage({ phone, message });
}

// ============================================================================
// LECTURAS PARA CLIENTAS, AGENDA, CAJA Y WORKSPACE /t/[slug]/packs
// ============================================================================

export async function getActiveClientPacksMap(
  tenantId: string,
  clientIds: readonly string[],
  now = new Date()
) {
  if (clientIds.length === 0) return new Map<string, ClientPackSummaryDTO[]>();

  const rows = await prisma.clientPack.findMany({
    where: {
      tenantId,
      clientId: { in: [...clientIds] },
      status: "ACTIVE",
    },
    include: {
      service: { select: { id: true, name: true } },
    },
    orderBy: [{ expiresAt: "asc" }, { purchasedAt: "desc" }],
  });

  const map = new Map<string, ClientPackSummaryDTO[]>();
  for (const row of rows) {
    const effectiveStatus = computeEffectivePackStatus(row, now);
    if (effectiveStatus !== "ACTIVE") continue;
    const list = map.get(row.clientId) ?? [];
    list.push({
      id: row.id,
      name: row.name,
      serviceId: row.serviceId,
      serviceName: row.service.name,
      totalSessions: row.totalSessions,
      usedSessions: row.usedSessions,
      remainingSessions: Math.max(0, row.totalSessions - row.usedSessions),
      agreedTotalCents: bigintCentsToSafeNumber(row.agreedTotalCents),
      paidCents: bigintCentsToSafeNumber(row.paidCents),
      pendingPaymentCents: bigintCentsToSafeNumber(
        row.agreedTotalCents > row.paidCents
          ? row.agreedTotalCents - row.paidCents
          : 0n
      ),
      expiresDateKey: row.expiresAt ? utcDateToDateKey(row.expiresAt) : null,
      status: effectiveStatus,
    });
    map.set(row.clientId, list);
  }
  return map;
}

export interface ClientPackSummaryDTO {
  id: string;
  name: string;
  serviceId: string;
  serviceName: string;
  totalSessions: number;
  usedSessions: number;
  remainingSessions: number;
  agreedTotalCents: number;
  paidCents: number;
  pendingPaymentCents: number;
  expiresDateKey: string | null;
  status: ClientPackStatus;
}

export async function getPacksWorkspaceData(params: {
  tenantId: string;
  actorRole: Role;
  now?: Date;
}) {
  assertPacksAccess(params.actorRole);
  const now = params.now ?? new Date();

  const [templates, clientPacks, giftCards, services, clients, professionals, paymentMethods] =
    await Promise.all([
      listPackTemplates({ tenantId: params.tenantId, actorRole: params.actorRole }),
      prisma.clientPack.findMany({
        where: { tenantId: params.tenantId },
        include: {
          client: { select: { id: true, firstName: true, lastName: true, phone: true } },
          service: { select: { id: true, name: true } },
          soldByProfessional: { select: { id: true, name: true } },
          consumptions: {
            orderBy: { consumedAt: "desc" },
            include: {
              performedByProfessional: { select: { name: true } },
              recordedByUser: { select: { name: true } },
              reversedByUser: { select: { name: true } },
            },
          },
        },
        orderBy: [{ createdAt: "desc" }],
        take: 150,
      }),
      prisma.giftCard.findMany({
        where: { tenantId: params.tenantId },
        include: {
          service: { select: { id: true, name: true } },
          createdByUser: { select: { name: true } },
          redemptions: {
            orderBy: { redeemedAt: "desc" },
            include: {
              redeemedByClient: { select: { firstName: true, lastName: true } },
              recordedByUser: { select: { name: true } },
            },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 150,
      }),
      prisma.service.findMany({
        where: { tenantId: params.tenantId, isActive: true },
        select: { id: true, name: true, category: true, priceCents: true },
        orderBy: [{ category: "asc" }, { name: "asc" }],
      }),
      prisma.client.findMany({
        where: { tenantId: params.tenantId, isActive: true },
        select: { id: true, firstName: true, lastName: true, phone: true },
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      }),
      prisma.professional.findMany({
        where: { tenantId: params.tenantId, isActive: true },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      prisma.paymentMethodConfig.findMany({
        where: { tenantId: params.tenantId, isActive: true },
        orderBy: { code: "asc" },
      }),
    ]);

  return {
    templates,
    clientPacks: clientPacks.map((p) => {
      const effectiveStatus = computeEffectivePackStatus(p, now);
      const pendingCents =
        p.agreedTotalCents > p.paidCents ? p.agreedTotalCents - p.paidCents : 0n;
      const daysToExpiry = p.expiresAt
        ? Math.ceil((p.expiresAt.getTime() - now.getTime()) / (24 * 60 * 60_000))
        : null;
      return {
        id: p.id,
        clientId: p.clientId,
        clientName: `${p.client.firstName} ${p.client.lastName}`,
        clientPhone: p.client.phone,
        serviceId: p.serviceId,
        serviceName: p.service.name,
        name: p.name,
        totalSessions: p.totalSessions,
        usedSessions: p.usedSessions,
        remainingSessions: Math.max(0, p.totalSessions - p.usedSessions),
        agreedTotalCents: bigintCentsToSafeNumber(p.agreedTotalCents),
        paidCents: bigintCentsToSafeNumber(p.paidCents),
        pendingPaymentCents: bigintCentsToSafeNumber(pendingCents),
        soldByProfessionalName: p.soldByProfessional?.name ?? null,
        saleId: p.saleId,
        purchasedAtIso: p.purchasedAt.toISOString(),
        expiresAtIso: p.expiresAt?.toISOString() ?? null,
        expiresDateKey: p.expiresAt ? utcDateToDateKey(p.expiresAt) : null,
        daysToExpiry,
        status: effectiveStatus,
        notes: p.notes,
        consumptions: p.consumptions.map((c) => ({
          id: c.id,
          sessionNumber: c.sessionNumber,
          appointmentItemId: c.appointmentItemId,
          performedByProfessionalName: c.performedByProfessional?.name ?? null,
          allocatedValueCents: bigintCentsToSafeNumber(c.allocatedValueCents),
          consumedAtIso: c.consumedAt.toISOString(),
          recordedByName: c.recordedByUser.name,
          reversedAtIso: c.reversedAt?.toISOString() ?? null,
          reversedByName: c.reversedByUser?.name ?? null,
          reverseReason: c.reverseReason,
        })),
      };
    }),
    giftCards: giftCards.map((g) => ({
      id: g.id,
      code: g.code,
      type: g.type as GiftCardType,
      status: computeEffectiveGiftCardStatus(g, now),
      initialAmountCents: bigintCentsToSafeNumber(g.initialAmountCents),
      remainingAmountCents: bigintCentsToSafeNumber(g.remainingAmountCents),
      serviceId: g.serviceId,
      serviceName: g.service?.name ?? null,
      purchaserName: g.purchaserName,
      recipientName: g.recipientName,
      recipientPhone: g.recipientPhone,
      message: g.message,
      expiresAtIso: g.expiresAt?.toISOString() ?? null,
      expiresDateKey: g.expiresAt ? utcDateToDateKey(g.expiresAt) : null,
      saleId: g.saleId,
      createdByName: g.createdByUser.name,
      createdAtIso: g.createdAt.toISOString(),
      voidedAtIso: g.voidedAt?.toISOString() ?? null,
      voidReason: g.voidReason,
      redemptions: g.redemptions.map((r) => ({
        id: r.id,
        saleId: r.saleId,
        amountCents: bigintCentsToSafeNumber(r.amountCents),
        redeemedByClientName: r.redeemedByClient
          ? `${r.redeemedByClient.firstName} ${r.redeemedByClient.lastName}`
          : null,
        redeemedAtIso: r.redeemedAt.toISOString(),
        recordedByName: r.recordedByUser.name,
        reversedAtIso: r.reversedAt?.toISOString() ?? null,
      })),
    })),
    services: services.map((s) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      priceCents: bigintCentsToSafeNumber(s.priceCents),
    })),
    clients: clients.map((c) => ({
      id: c.id,
      fullName: `${c.firstName} ${c.lastName}`,
      phone: c.phone,
    })),
    professionals,
    paymentMethods: paymentMethods.map((m) => ({
      code: m.code,
      label: m.label,
      defaultAdjustmentBps: m.defaultAdjustmentBps,
    })),
  };
}
