import type {
  CommissionRuleScope,
  CommissionSettlementStatus,
  CommissionSourceType,
  ModuleKey,
  PaymentMethodCode,
  Prisma,
  Role,
} from "@prisma/client";
import { recordAuditLog } from "@/core/audit/service";
import { prisma } from "@/core/db/prisma";
import { AppError, ForbiddenError, ValidationError } from "@/core/errors";
import { isModuleEffectivelyEnabled } from "@/core/modules/registry";
import {
  COMMISSION_SOURCE_LABELS,
  computeCommissionableBaseForSaleItem,
  formatBpsPercent,
  resolveCommissionForItem,
} from "@/modules/commissions/calculator";
import {
  createCommissionRuleSchema,
  createSettlementSchema,
  markSettlementPaidSchema,
  previewCommissionsQuerySchema,
  updateCommissionPolicySchema,
  updateCommissionRuleSchema,
  voidSettlementSchema,
} from "@/modules/commissions/schemas";
import {
  addDaysToDateKey,
  formatDateInTenantTz,
  formatDateTimeInTenantTz,
  tenantDateTimeToUtc,
} from "@/shared/lib/date";
import { bigintCentsToSafeNumber, numberCentsToBigInt } from "@/shared/lib/money";

// ============================================================================
// RBAC (ANTI-FUGA: EXCLUSIVO OWNER / SUPER_ADMIN EN MODO SOPORTE)
// ============================================================================

export function assertCommissionsAccess(actorRole: Role): void {
  if (actorRole !== "OWNER") {
    throw new ForbiddenError(
      "El módulo de Comisiones y Liquidaciones es exclusivo del rol OWNER."
    );
  }
}

// ============================================================================
// HELPERS INTERNOS
// ============================================================================

async function isModuleEnabledInTx(
  tenantId: string,
  moduleKey: ModuleKey,
  tx: Prisma.TransactionClient | typeof prisma
): Promise<boolean> {
  const rows = await tx.tenantModule.findMany({
    where: { tenantId, enabled: true },
    select: { moduleKey: true },
  });
  const enabledSet = new Set<ModuleKey>(rows.map((r) => r.moduleKey));
  return isModuleEffectivelyEnabled(moduleKey, enabledSet);
}

function buildPeriodBoundsUtc(
  fromDate: string,
  toDate: string,
  timezone: string
): { periodStart: Date; periodEnd: Date } {
  const periodStart = tenantDateTimeToUtc(fromDate, "00:00", timezone);
  const nextDayStart = tenantDateTimeToUtc(
    addDaysToDateKey(toDate, 1),
    "00:00",
    timezone
  );
  // Fin inclusivo al último milisegundo del día `toDate` en el timezone del tenant
  const periodEnd = new Date(nextDayStart.getTime() - 1);
  return { periodStart, periodEnd };
}

function makeSourceKey(sourceType: CommissionSourceType, sourceId: string): string {
  return `${sourceType}:${sourceId}`;
}

// ============================================================================
// POLÍTICA Y REGLAS DE COMISIONES
// ============================================================================

export async function getOrCreateCommissionPolicy(
  tenantId: string,
  tx: Prisma.TransactionClient | typeof prisma = prisma
) {
  try {
    return await tx.tenantCommissionPolicy.upsert({
      where: { tenantId },
      create: { tenantId },
      update: {},
    });
  } catch {
    return tx.tenantCommissionPolicy.findUniqueOrThrow({
      where: { tenantId },
    });
  }
}

export async function updateCommissionPolicy(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertCommissionsAccess(params.actorRole);
  const data = updateCommissionPolicySchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    const policy = await tx.tenantCommissionPolicy.upsert({
      where: { tenantId: params.tenantId },
      create: { tenantId: params.tenantId, ...data },
      update: data,
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "COMMISSION_POLICY_UPDATED",
        entity: "TenantCommissionPolicy",
        entityId: policy.id,
        metadata: {
          defaultServiceBps: policy.defaultServiceBps,
          defaultEquipmentServiceBps: policy.defaultEquipmentServiceBps,
          defaultProductSaleBps: policy.defaultProductSaleBps,
          packSaleCommissionEnabled: policy.packSaleCommissionEnabled,
          defaultPackSaleBps: policy.defaultPackSaleBps,
          deductCashDiscountFromBase: policy.deductCashDiscountFromBase,
        },
      },
      tx
    );

    return policy;
  });
}

export async function createCommissionRule(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertCommissionsAccess(params.actorRole);
  const data = createCommissionRuleSchema.parse(params.input);

  if (data.professionalId) {
    const prof = await prisma.professional.findFirst({
      where: { id: data.professionalId, tenantId: params.tenantId },
      select: { id: true },
    });
    if (!prof) {
      throw new ValidationError("La profesional seleccionada no pertenece a esta estética.");
    }
  }

  if (data.serviceId) {
    const svc = await prisma.service.findFirst({
      where: { id: data.serviceId, tenantId: params.tenantId },
      select: { id: true },
    });
    if (!svc) {
      throw new ValidationError("El servicio seleccionado no pertenece a esta estética.");
    }
  }

  return prisma.$transaction(async (tx) => {
    const rule = await tx.commissionRule.create({
      data: {
        tenantId: params.tenantId,
        professionalId: data.professionalId,
        serviceId: data.serviceId,
        scope: data.scope,
        rateBps: data.rateBps,
        fixedAmountCents:
          data.fixedAmountCents !== null
            ? numberCentsToBigInt(data.fixedAmountCents)
            : null,
        isActive: data.isActive,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "COMMISSION_RULE_CREATED",
        entity: "CommissionRule",
        entityId: rule.id,
        metadata: {
          scope: rule.scope,
          professionalId: rule.professionalId,
          serviceId: rule.serviceId,
          rateBps: rule.rateBps,
          fixedAmountCents: rule.fixedAmountCents?.toString() ?? null,
        },
      },
      tx
    );

    return rule;
  });
}

export async function updateCommissionRule(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertCommissionsAccess(params.actorRole);
  const data = updateCommissionRuleSchema.parse(params.input);

  const existing = await prisma.commissionRule.findFirst({
    where: { id: data.id, tenantId: params.tenantId },
  });
  if (!existing) {
    throw new AppError("Regla de comisión no encontrada.", 404, "NOT_FOUND");
  }

  const nextScope: CommissionRuleScope = data.scope ?? existing.scope;
  const nextServiceId =
    data.serviceId !== undefined ? data.serviceId : existing.serviceId;
  if (
    (nextScope === "PRODUCT_SALE" || nextScope === "PACK_SALE") &&
    nextServiceId !== null
  ) {
    throw new ValidationError(
      "Las reglas de venta de producto o venta de pack no pueden restringirse a un servicio."
    );
  }

  if (data.professionalId) {
    const prof = await prisma.professional.findFirst({
      where: { id: data.professionalId, tenantId: params.tenantId },
      select: { id: true },
    });
    if (!prof) {
      throw new ValidationError("La profesional seleccionada no pertenece a esta estética.");
    }
  }
  if (data.serviceId) {
    const svc = await prisma.service.findFirst({
      where: { id: data.serviceId, tenantId: params.tenantId },
      select: { id: true },
    });
    if (!svc) {
      throw new ValidationError("El servicio seleccionado no pertenece a esta estética.");
    }
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.commissionRule.update({
      where: { id: existing.id },
      data: {
        ...(data.professionalId !== undefined
          ? { professionalId: data.professionalId }
          : {}),
        ...(data.serviceId !== undefined ? { serviceId: data.serviceId } : {}),
        ...(data.scope !== undefined ? { scope: data.scope } : {}),
        ...(data.rateBps !== undefined ? { rateBps: data.rateBps } : {}),
        ...(data.fixedAmountCents !== undefined
          ? {
              fixedAmountCents:
                data.fixedAmountCents !== null
                  ? numberCentsToBigInt(data.fixedAmountCents)
                  : null,
            }
          : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "COMMISSION_RULE_UPDATED",
        entity: "CommissionRule",
        entityId: updated.id,
        metadata: {
          scope: updated.scope,
          rateBps: updated.rateBps,
          isActive: updated.isActive,
        },
      },
      tx
    );

    return updated;
  });
}

export async function deleteCommissionRule(params: {
  tenantId: string;
  ruleId: string;
  actorUserId: string;
  actorRole: Role;
}) {
  assertCommissionsAccess(params.actorRole);
  const existing = await prisma.commissionRule.findFirst({
    where: { id: params.ruleId, tenantId: params.tenantId },
  });
  if (!existing) {
    throw new AppError("Regla de comisión no encontrada.", 404, "NOT_FOUND");
  }

  await prisma.$transaction(async (tx) => {
    await tx.commissionRule.delete({ where: { id: existing.id } });
    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "COMMISSION_RULE_DELETED",
        entity: "CommissionRule",
        entityId: existing.id,
        metadata: { scope: existing.scope, rateBps: existing.rateBps },
      },
      tx
    );
  });
}

// ============================================================================
// MOTOR DE PREVISUALIZACIÓN Y CÁLCULO DE ÍTEMS DEVENGADOS
// ============================================================================

export interface PreviewCommissionLineDTO {
  sourceType: CommissionSourceType;
  sourceId: string;
  professionalId: string;
  professionalName: string;
  occurredAtIso: string;
  description: string;
  clientName: string | null;
  usesEquipment: boolean;
  baseAmountCents: number;
  appliedRateBps: number;
  appliedFixedCents: number | null;
  ruleSummary: string;
  commissionCents: number;
}

export interface PreviewProfessionalSummaryDTO {
  professionalId: string;
  professionalName: string;
  colorHex: string;
  itemsCount: number;
  singleServiceCount: number;
  packSessionCount: number;
  packSaleCount: number;
  productSaleCount: number;
  grossBaseCents: number;
  commissionSubtotalCents: number;
  items: PreviewCommissionLineDTO[];
}

export interface UnbilledCompletedItemDTO {
  appointmentItemId: string;
  appointmentId: string;
  occurredAtIso: string;
  professionalId: string;
  professionalName: string;
  clientName: string;
  serviceName: string;
  listPriceCents: number;
}

export interface CommissionPreviewResultDTO {
  fromDate: string;
  toDate: string;
  periodStartIso: string;
  periodEndIso: string;
  hasPacksModule: boolean;
  professionals: PreviewProfessionalSummaryDTO[];
  totalGrossBaseCents: number;
  totalCommissionCents: number;
  totalItemsCount: number;
  unbilledCompletedItems: UnbilledCompletedItemDTO[];
}

interface InternalComputedItem {
  sourceType: CommissionSourceType;
  sourceId: string;
  professionalId: string;
  professionalName: string;
  professionalColorHex: string;
  occurredAt: Date;
  description: string;
  clientName: string | null;
  usesEquipment: boolean;
  baseAmountCents: bigint;
  appliedRateBps: number;
  appliedFixedCents: bigint | null;
  ruleSummary: string;
  commissionCents: bigint;
}

async function computeEligibleItemsInTx(
  params: {
    tenantId: string;
    fromDate: string;
    toDate: string;
    timezone: string;
    professionalId: string | null;
  },
  tx: Prisma.TransactionClient | typeof prisma
): Promise<{
  periodStart: Date;
  periodEnd: Date;
  hasPacksModule: boolean;
  items: InternalComputedItem[];
  unbilledCompletedItems: UnbilledCompletedItemDTO[];
}> {
  const { periodStart, periodEnd } = buildPeriodBoundsUtc(
    params.fromDate,
    params.toDate,
    params.timezone
  );

  const [policy, rules, hasPacksModule, settledItems] = await Promise.all([
    getOrCreateCommissionPolicy(params.tenantId, tx),
    tx.commissionRule.findMany({
      where: { tenantId: params.tenantId, isActive: true },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    }),
    isModuleEnabledInTx(params.tenantId, "PACKS", tx),
    tx.commissionSettlementItem.findMany({
      where: {
        tenantId: params.tenantId,
        settlement: { status: { not: "VOIDED" } },
      },
      select: { sourceType: true, sourceId: true },
    }),
  ]);

  const settledKeys = new Set(
    settledItems.map((it) => makeSourceKey(it.sourceType, it.sourceId))
  );

  const computedItems: InternalComputedItem[] = [];
  const unbilledCompletedItems: UnbilledCompletedItemDTO[] = [];

  // --------------------------------------------------------------------------
  // 1) PACK_SESSION (solo si PACKS está habilitado en el tenant)
  // --------------------------------------------------------------------------
  const packCoveredAppointmentItemIds = new Set<string>();

  if (hasPacksModule) {
    const [consumptionsInPeriod, allPackCoveredLinks] = await Promise.all([
      tx.packSessionConsumption.findMany({
        where: {
          tenantId: params.tenantId,
          reversedAt: null,
          performedByProfessionalId: params.professionalId
            ? params.professionalId
            : { not: null },
          consumedAt: { gte: periodStart, lte: periodEnd },
          clientPack: {
            tenantId: params.tenantId,
            status: { not: "CANCELLED" },
          },
        },
        include: {
          performedByProfessional: {
            select: { id: true, name: true, colorHex: true },
          },
          clientPack: {
            include: {
              client: { select: { firstName: true, lastName: true } },
              service: {
                select: {
                  id: true,
                  name: true,
                  equipments: { select: { equipmentId: true } },
                },
              },
            },
          },
          appointmentItem: {
            select: {
              id: true,
              itemStatus: true,
              equipments: { select: { equipmentId: true } },
            },
          },
        },
        orderBy: { consumedAt: "asc" },
      }),
      tx.packSessionConsumption.findMany({
        where: {
          tenantId: params.tenantId,
          reversedAt: null,
          appointmentItemId: { not: null },
        },
        select: { appointmentItemId: true },
      }),
    ]);

    for (const link of allPackCoveredLinks) {
      if (link.appointmentItemId) {
        packCoveredAppointmentItemIds.add(link.appointmentItemId);
      }
    }

    for (const c of consumptionsInPeriod) {
      if (!c.performedByProfessional) continue;
      if (c.appointmentItem && c.appointmentItem.itemStatus === "CANCELLED") {
        continue;
      }
      if (settledKeys.has(makeSourceKey("PACK_SESSION", c.id))) continue;

      const usesEquipment =
        (c.appointmentItem?.equipments.length ?? 0) > 0 ||
        c.clientPack.service.equipments.length > 0;

      const baseAmountCents = c.allocatedValueCents;
      const resolved = resolveCommissionForItem(
        {
          sourceType: "PACK_SESSION",
          professionalId: c.performedByProfessional.id,
          serviceId: c.clientPack.serviceId,
          usesEquipment,
          baseAmountCents,
        },
        rules,
        policy
      );

      computedItems.push({
        sourceType: "PACK_SESSION",
        sourceId: c.id,
        professionalId: c.performedByProfessional.id,
        professionalName: c.performedByProfessional.name,
        professionalColorHex: c.performedByProfessional.colorHex,
        occurredAt: c.consumedAt,
        description: `${c.clientPack.service.name} · Pack (${c.sessionNumber}/${c.clientPack.totalSessions})`,
        clientName: `${c.clientPack.client.firstName} ${c.clientPack.client.lastName}`,
        usesEquipment,
        baseAmountCents,
        appliedRateBps: resolved.appliedRateBps,
        appliedFixedCents: resolved.appliedFixedCents,
        ruleSummary: resolved.ruleSummary,
        commissionCents: resolved.commissionCents,
      });
    }
  }

  // --------------------------------------------------------------------------
  // 2) SINGLE_SERVICE (AppointmentItem COMPLETED no cubierto por pack + Sale válida)
  // --------------------------------------------------------------------------
  const completedApptItems = await tx.appointmentItem.findMany({
    where: {
      tenantId: params.tenantId,
      itemStatus: "COMPLETED",
      startAt: { gte: periodStart, lte: periodEnd },
      ...(params.professionalId
        ? { professionalId: params.professionalId }
        : {}),
    },
    include: {
      professional: { select: { id: true, name: true, colorHex: true } },
      service: {
        select: {
          id: true,
          name: true,
          equipments: { select: { equipmentId: true } },
        },
      },
      equipments: { select: { equipmentId: true } },
      appointment: {
        select: {
          id: true,
          client: { select: { firstName: true, lastName: true } },
        },
      },
      saleItems: {
        where: {
          tenantId: params.tenantId,
          itemType: "SERVICE",
          sale: {
            tenantId: params.tenantId,
            voidedAt: null,
            status: { in: ["PAID", "PARTIALLY_PAID"] },
          },
        },
        include: {
          sale: {
            select: {
              id: true,
              netSubtotalCents: true,
              payments: {
                where: { voidedAt: null },
                select: {
                  paymentMethod: true,
                  adjustmentCents: true,
                  voidedAt: true,
                },
              },
            },
          },
        },
      },
    },
    orderBy: { startAt: "asc" },
  });

  for (const item of completedApptItems) {
    // Excluir si está cubierto por un consumo activo de pack
    if (packCoveredAppointmentItemIds.has(item.id)) continue;
    // Excluir si ya fue liquidado en una liquidación activa
    if (settledKeys.has(makeSourceKey("SINGLE_SERVICE", item.id))) continue;

    const clientName = `${item.appointment.client.firstName} ${item.appointment.client.lastName}`;
    const validSaleItem = item.saleItems[0];

    if (!validSaleItem) {
      unbilledCompletedItems.push({
        appointmentItemId: item.id,
        appointmentId: item.appointment.id,
        occurredAtIso: item.startAt.toISOString(),
        professionalId: item.professional.id,
        professionalName: item.professional.name,
        clientName,
        serviceName: item.service.name,
        listPriceCents: bigintCentsToSafeNumber(item.listPriceCents),
      });
      continue;
    }

    const usesEquipment =
      item.equipments.length > 0 || item.service.equipments.length > 0;

    const baseAmountCents = computeCommissionableBaseForSaleItem({
      itemNetTotalCents: validSaleItem.netTotalCents,
      saleNetSubtotalCents: validSaleItem.sale.netSubtotalCents,
      salePayments: validSaleItem.sale.payments,
      deductCashDiscountFromBase: policy.deductCashDiscountFromBase,
    });

    const resolved = resolveCommissionForItem(
      {
        sourceType: "SINGLE_SERVICE",
        professionalId: item.professional.id,
        serviceId: item.serviceId,
        usesEquipment,
        baseAmountCents,
      },
      rules,
      policy
    );

    computedItems.push({
      sourceType: "SINGLE_SERVICE",
      sourceId: item.id,
      professionalId: item.professional.id,
      professionalName: item.professional.name,
      professionalColorHex: item.professional.colorHex,
      occurredAt: item.startAt,
      description: item.service.name,
      clientName,
      usesEquipment,
      baseAmountCents,
      appliedRateBps: resolved.appliedRateBps,
      appliedFixedCents: resolved.appliedFixedCents,
      ruleSummary: resolved.ruleSummary,
      commissionCents: resolved.commissionCents,
    });
  }

  // --------------------------------------------------------------------------
  // 3) PACK_SALE (solo si PACKS activo + packSaleCommissionEnabled === true)
  // --------------------------------------------------------------------------
  if (hasPacksModule && policy.packSaleCommissionEnabled) {
    const soldPacks = await tx.clientPack.findMany({
      where: {
        tenantId: params.tenantId,
        status: { not: "CANCELLED" },
        soldByProfessionalId: params.professionalId
          ? params.professionalId
          : { not: null },
        purchasedAt: { gte: periodStart, lte: periodEnd },
      },
      include: {
        client: { select: { firstName: true, lastName: true } },
        soldByProfessional: { select: { id: true, name: true, colorHex: true } },
        sale: { select: { status: true, voidedAt: true } },
      },
      orderBy: { purchasedAt: "asc" },
    });

    for (const pack of soldPacks) {
      if (!pack.soldByProfessional) continue;
      if (pack.sale && (pack.sale.voidedAt !== null || pack.sale.status === "VOIDED")) {
        continue;
      }
      if (settledKeys.has(makeSourceKey("PACK_SALE", pack.id))) continue;

      const baseAmountCents = pack.agreedTotalCents;
      const resolved = resolveCommissionForItem(
        {
          sourceType: "PACK_SALE",
          professionalId: pack.soldByProfessional.id,
          serviceId: null,
          usesEquipment: false,
          baseAmountCents,
        },
        rules,
        policy
      );

      computedItems.push({
        sourceType: "PACK_SALE",
        sourceId: pack.id,
        professionalId: pack.soldByProfessional.id,
        professionalName: pack.soldByProfessional.name,
        professionalColorHex: pack.soldByProfessional.colorHex,
        occurredAt: pack.purchasedAt,
        description: `Venta ${pack.name}`,
        clientName: `${pack.client.firstName} ${pack.client.lastName}`,
        usesEquipment: false,
        baseAmountCents,
        appliedRateBps: resolved.appliedRateBps,
        appliedFixedCents: resolved.appliedFixedCents,
        ruleSummary: resolved.ruleSummary,
        commissionCents: resolved.commissionCents,
      });
    }
  }

  // --------------------------------------------------------------------------
  // 4) PRODUCT_SALE (SaleItem PRODUCT en venta PAID / PARTIALLY_PAID no anulada)
  // --------------------------------------------------------------------------
  const productSaleItems = await tx.saleItem.findMany({
    where: {
      tenantId: params.tenantId,
      itemType: "PRODUCT",
      professionalId: params.professionalId
        ? params.professionalId
        : { not: null },
      sale: {
        tenantId: params.tenantId,
        voidedAt: null,
        status: { in: ["PAID", "PARTIALLY_PAID"] },
        createdAt: { gte: periodStart, lte: periodEnd },
      },
    },
    include: {
      professional: { select: { id: true, name: true, colorHex: true } },
      sale: {
        select: {
          createdAt: true,
          client: { select: { firstName: true, lastName: true } },
        },
      },
    },
    orderBy: { sale: { createdAt: "asc" } },
  });

  for (const si of productSaleItems) {
    if (!si.professional) continue;
    if (settledKeys.has(makeSourceKey("PRODUCT_SALE", si.id))) continue;

    const baseAmountCents = si.netTotalCents;
    const resolved = resolveCommissionForItem(
      {
        sourceType: "PRODUCT_SALE",
        professionalId: si.professional.id,
        serviceId: null,
        usesEquipment: false,
        baseAmountCents,
        quantity: si.quantity,
      },
      rules,
      policy
    );

    computedItems.push({
      sourceType: "PRODUCT_SALE",
      sourceId: si.id,
      professionalId: si.professional.id,
      professionalName: si.professional.name,
      professionalColorHex: si.professional.colorHex,
      occurredAt: si.sale.createdAt,
      description:
        si.quantity > 1 ? `${si.description} (x${si.quantity})` : si.description,
      clientName: si.sale.client
        ? `${si.sale.client.firstName} ${si.sale.client.lastName}`
        : null,
      usesEquipment: false,
      baseAmountCents,
      appliedRateBps: resolved.appliedRateBps,
      appliedFixedCents: resolved.appliedFixedCents,
      ruleSummary: resolved.ruleSummary,
      commissionCents: resolved.commissionCents,
    });
  }

  computedItems.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());

  return {
    periodStart,
    periodEnd,
    hasPacksModule,
    items: computedItems,
    unbilledCompletedItems,
  };
}

export async function previewCommissions(params: {
  tenantId: string;
  timezone: string;
  actorRole: Role;
  input: unknown;
}): Promise<CommissionPreviewResultDTO> {
  assertCommissionsAccess(params.actorRole);
  const query = previewCommissionsQuerySchema.parse(params.input);

  const computed = await computeEligibleItemsInTx(
    {
      tenantId: params.tenantId,
      fromDate: query.fromDate,
      toDate: query.toDate,
      timezone: params.timezone,
      professionalId: query.professionalId ?? null,
    },
    prisma
  );

  const byProfessional = new Map<
    string,
    {
      professionalId: string;
      professionalName: string;
      colorHex: string;
      singleServiceCount: number;
      packSessionCount: number;
      packSaleCount: number;
      productSaleCount: number;
      grossBaseCents: bigint;
      commissionSubtotalCents: bigint;
      items: PreviewCommissionLineDTO[];
    }
  >();

  let totalGrossBaseCents = 0n;
  let totalCommissionCents = 0n;

  for (const item of computed.items) {
    totalGrossBaseCents += item.baseAmountCents;
    totalCommissionCents += item.commissionCents;

    let bucket = byProfessional.get(item.professionalId);
    if (!bucket) {
      bucket = {
        professionalId: item.professionalId,
        professionalName: item.professionalName,
        colorHex: item.professionalColorHex,
        singleServiceCount: 0,
        packSessionCount: 0,
        packSaleCount: 0,
        productSaleCount: 0,
        grossBaseCents: 0n,
        commissionSubtotalCents: 0n,
        items: [],
      };
      byProfessional.set(item.professionalId, bucket);
    }

    if (item.sourceType === "SINGLE_SERVICE") bucket.singleServiceCount++;
    else if (item.sourceType === "PACK_SESSION") bucket.packSessionCount++;
    else if (item.sourceType === "PACK_SALE") bucket.packSaleCount++;
    else if (item.sourceType === "PRODUCT_SALE") bucket.productSaleCount++;

    bucket.grossBaseCents += item.baseAmountCents;
    bucket.commissionSubtotalCents += item.commissionCents;
    bucket.items.push({
      sourceType: item.sourceType,
      sourceId: item.sourceId,
      professionalId: item.professionalId,
      professionalName: item.professionalName,
      occurredAtIso: item.occurredAt.toISOString(),
      description: item.description,
      clientName: item.clientName,
      usesEquipment: item.usesEquipment,
      baseAmountCents: bigintCentsToSafeNumber(item.baseAmountCents),
      appliedRateBps: item.appliedRateBps,
      appliedFixedCents:
        item.appliedFixedCents !== null
          ? bigintCentsToSafeNumber(item.appliedFixedCents)
          : null,
      ruleSummary: item.ruleSummary,
      commissionCents: bigintCentsToSafeNumber(item.commissionCents),
    });
  }

  const professionals: PreviewProfessionalSummaryDTO[] = Array.from(
    byProfessional.values()
  )
    .map((b) => ({
      professionalId: b.professionalId,
      professionalName: b.professionalName,
      colorHex: b.colorHex,
      itemsCount: b.items.length,
      singleServiceCount: b.singleServiceCount,
      packSessionCount: b.packSessionCount,
      packSaleCount: b.packSaleCount,
      productSaleCount: b.productSaleCount,
      grossBaseCents: bigintCentsToSafeNumber(b.grossBaseCents),
      commissionSubtotalCents: bigintCentsToSafeNumber(b.commissionSubtotalCents),
      items: b.items,
    }))
    .sort((a, b) => b.commissionSubtotalCents - a.commissionSubtotalCents);

  return {
    fromDate: query.fromDate,
    toDate: query.toDate,
    periodStartIso: computed.periodStart.toISOString(),
    periodEndIso: computed.periodEnd.toISOString(),
    hasPacksModule: computed.hasPacksModule,
    professionals,
    totalGrossBaseCents: bigintCentsToSafeNumber(totalGrossBaseCents),
    totalCommissionCents: bigintCentsToSafeNumber(totalCommissionCents),
    totalItemsCount: computed.items.length,
    unbilledCompletedItems: computed.unbilledCompletedItems,
  };
}

// ============================================================================
// LIQUIDACIONES (CREATE / APPROVE / MARK PAID + EXPENSE / VOID / CSV)
// ============================================================================

export async function createSettlement(params: {
  tenantId: string;
  timezone: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertCommissionsAccess(params.actorRole);
  const data = createSettlementSchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${params.tenantId}:commissions`}))`;

    const professional = await tx.professional.findFirst({
      where: { id: data.professionalId, tenantId: params.tenantId },
      select: { id: true, name: true },
    });
    if (!professional) {
      throw new ValidationError("La profesional seleccionada no pertenece a esta estética.");
    }

    const computed = await computeEligibleItemsInTx(
      {
        tenantId: params.tenantId,
        fromDate: data.fromDate,
        toDate: data.toDate,
        timezone: params.timezone,
        professionalId: professional.id,
      },
      tx
    );

    if (computed.items.length === 0) {
      throw new ValidationError(
        `No hay ítems comisionables pendientes para ${professional.name} en el período ${data.fromDate} a ${data.toDate}.`
      );
    }

    // Verificación transaccional estricta anti-doble-liquidación
    const existingDuplicates = await tx.commissionSettlementItem.findFirst({
      where: {
        tenantId: params.tenantId,
        settlement: { status: { not: "VOIDED" } },
        OR: computed.items.map((it) => ({
          sourceType: it.sourceType,
          sourceId: it.sourceId,
        })),
      },
      select: { id: true, sourceType: true, sourceId: true },
    });
    if (existingDuplicates) {
      throw new AppError(
        "Uno o más ítems del período ya fueron liquidados en una liquidación activa.",
        409,
        "CONFLICT"
      );
    }

    let grossBaseCents = 0n;
    let commissionSubtotalCents = 0n;
    for (const it of computed.items) {
      grossBaseCents += it.baseAmountCents;
      commissionSubtotalCents += it.commissionCents;
    }

    const manualAdjustmentCents = numberCentsToBigInt(data.manualAdjustmentCents);
    const totalPayableCents = commissionSubtotalCents + manualAdjustmentCents;
    if (totalPayableCents < 0n) {
      throw new ValidationError(
        "El total a pagar no puede ser negativo luego de aplicar el ajuste manual."
      );
    }

    const now = new Date();
    const settlement = await tx.commissionSettlement.create({
      data: {
        tenantId: params.tenantId,
        professionalId: professional.id,
        periodStart: computed.periodStart,
        periodEnd: computed.periodEnd,
        status: data.initialStatus,
        grossBaseCents,
        commissionSubtotalCents,
        manualAdjustmentCents,
        adjustmentNotes: data.adjustmentNotes,
        totalPayableCents,
        approvedAt: data.initialStatus === "APPROVED" ? now : null,
        approvedByUserId:
          data.initialStatus === "APPROVED" ? params.actorUserId : null,
        createdByUserId: params.actorUserId,
        items: {
          create: computed.items.map((it) => ({
            tenantId: params.tenantId,
            sourceType: it.sourceType,
            sourceId: it.sourceId,
            occurredAt: it.occurredAt,
            description: it.description,
            clientName: it.clientName,
            usesEquipment: it.usesEquipment,
            baseAmountCents: it.baseAmountCents,
            appliedRateBps: it.appliedRateBps,
            appliedFixedCents: it.appliedFixedCents,
            ruleSummary: it.ruleSummary,
            commissionCents: it.commissionCents,
          })),
        },
      },
      include: {
        items: true,
        professional: { select: { id: true, name: true } },
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "COMMISSION_SETTLEMENT_CREATED",
        entity: "CommissionSettlement",
        entityId: settlement.id,
        metadata: {
          professionalId: professional.id,
          professionalName: professional.name,
          fromDate: data.fromDate,
          toDate: data.toDate,
          itemsCount: settlement.items.length,
          status: settlement.status,
          totalPayableCents: settlement.totalPayableCents.toString(),
        },
      },
      tx
    );

    return settlement;
  });
}

export async function approveSettlement(params: {
  tenantId: string;
  settlementId: string;
  actorUserId: string;
  actorRole: Role;
}) {
  assertCommissionsAccess(params.actorRole);

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${params.tenantId}:commissions`}))`;

    const settlement = await tx.commissionSettlement.findFirst({
      where: { id: params.settlementId, tenantId: params.tenantId },
    });
    if (!settlement) {
      throw new AppError("Liquidación no encontrada.", 404, "NOT_FOUND");
    }
    if (settlement.status !== "DRAFT") {
      throw new ValidationError(
        "Solo se pueden aprobar liquidaciones en estado Borrador."
      );
    }

    const updated = await tx.commissionSettlement.update({
      where: { id: settlement.id },
      data: {
        status: "APPROVED",
        approvedAt: new Date(),
        approvedByUserId: params.actorUserId,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "COMMISSION_SETTLEMENT_APPROVED",
        entity: "CommissionSettlement",
        entityId: updated.id,
        metadata: {
          totalPayableCents: updated.totalPayableCents.toString(),
        },
      },
      tx
    );

    return updated;
  });
}

export async function markSettlementPaid(params: {
  tenantId: string;
  timezone: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertCommissionsAccess(params.actorRole);
  const data = markSettlementPaidSchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${params.tenantId}:commissions`}))`;

    const settlement = await tx.commissionSettlement.findFirst({
      where: { id: data.settlementId, tenantId: params.tenantId },
      include: { professional: { select: { name: true } } },
    });
    if (!settlement) {
      throw new AppError("Liquidación no encontrada.", 404, "NOT_FOUND");
    }
    if (settlement.status === "PAID") {
      throw new ValidationError("Esta liquidación ya fue marcada como pagada.");
    }
    if (settlement.status === "VOIDED") {
      throw new ValidationError("No se puede pagar una liquidación anulada.");
    }

    const now = new Date();
    let expenseId: string | null = null;

    if (data.recordAsExpense && settlement.totalPayableCents > 0n) {
      const openSession = await tx.cashRegisterSession.findFirst({
        where: { tenantId: params.tenantId, status: "OPEN" },
        select: { id: true },
      });

      const fromLabel = formatDateInTenantTz(
        settlement.periodStart,
        params.timezone
      );
      const toLabel = formatDateInTenantTz(
        settlement.periodEnd,
        params.timezone
      );

      const expense = await tx.expense.create({
        data: {
          tenantId: params.tenantId,
          cashRegisterSessionId: openSession?.id ?? null,
          category: "OTHER",
          description: `Liquidación comisiones ${settlement.professional.name} (${fromLabel} a ${toLabel})`,
          amountCents: settlement.totalPayableCents,
          paymentMethod: data.paymentMethod,
          spentAt: now,
          createdByUserId: params.actorUserId,
        },
      });
      expenseId = expense.id;

      await recordAuditLog(
        {
          tenantId: params.tenantId,
          userId: params.actorUserId,
          action: "EXPENSE_CREATED",
          entity: "Expense",
          entityId: expense.id,
          metadata: {
            source: "COMMISSION_SETTLEMENT",
            settlementId: settlement.id,
            amountCents: expense.amountCents.toString(),
            paymentMethod: expense.paymentMethod,
          },
        },
        tx
      );
    }

    const updated = await tx.commissionSettlement.update({
      where: { id: settlement.id },
      data: {
        status: "PAID",
        approvedAt: settlement.approvedAt ?? now,
        approvedByUserId: settlement.approvedByUserId ?? params.actorUserId,
        paidAt: now,
        paidByUserId: params.actorUserId,
        paymentMethod: data.paymentMethod,
        expenseId,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "COMMISSION_SETTLEMENT_PAID",
        entity: "CommissionSettlement",
        entityId: updated.id,
        metadata: {
          paymentMethod: data.paymentMethod,
          recordAsExpense: data.recordAsExpense,
          expenseId,
          totalPayableCents: updated.totalPayableCents.toString(),
        },
      },
      tx
    );

    return updated;
  });
}

export async function voidSettlement(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertCommissionsAccess(params.actorRole);
  const data = voidSettlementSchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${params.tenantId}:commissions`}))`;

    const settlement = await tx.commissionSettlement.findFirst({
      where: { id: data.settlementId, tenantId: params.tenantId },
      include: { expense: { select: { id: true, voidedAt: true } } },
    });
    if (!settlement) {
      throw new AppError("Liquidación no encontrada.", 404, "NOT_FOUND");
    }
    if (settlement.status === "VOIDED") {
      throw new ValidationError("La liquidación ya se encuentra anulada.");
    }

    const now = new Date();
    if (settlement.expense && !settlement.expense.voidedAt) {
      await tx.expense.update({
        where: { id: settlement.expense.id },
        data: {
          voidedAt: now,
          voidedByUserId: params.actorUserId,
          voidReason: `Anulación liquidación comisiones: ${data.reason}`,
        },
      });

      await recordAuditLog(
        {
          tenantId: params.tenantId,
          userId: params.actorUserId,
          action: "EXPENSE_VOIDED",
          entity: "Expense",
          entityId: settlement.expense.id,
          metadata: {
            source: "COMMISSION_SETTLEMENT_VOID",
            settlementId: settlement.id,
            reason: data.reason,
          },
        },
        tx
      );
    }

    const updated = await tx.commissionSettlement.update({
      where: { id: settlement.id },
      data: {
        status: "VOIDED",
        voidedAt: now,
        voidedByUserId: params.actorUserId,
        voidReason: data.reason,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "COMMISSION_SETTLEMENT_VOIDED",
        entity: "CommissionSettlement",
        entityId: updated.id,
        metadata: {
          reason: data.reason,
          voidedExpenseId: settlement.expense?.id ?? null,
        },
      },
      tx
    );

    return updated;
  });
}

// ============================================================================
// EXPORTACIÓN CSV (SOLO OWNER)
// ============================================================================

function csvEscape(val: string): string {
  const safe = val.replace(/\r?\n/g, " ");
  if (safe.includes(",") || safe.includes('"') || safe.includes(";")) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function centsToDecimalCsv(cents: bigint): string {
  const sign = cents < 0n ? "-" : "";
  const abs = cents < 0n ? -cents : cents;
  const whole = abs / 100n;
  const frac = String(abs % 100n).padStart(2, "0");
  return `${sign}${whole.toString()}.${frac}`;
}

export async function buildSettlementCsv(params: {
  tenantId: string;
  settlementId: string;
  timezone: string;
  currency: string;
  actorRole: Role;
}): Promise<{ filename: string; csv: string }> {
  assertCommissionsAccess(params.actorRole);

  const settlement = await prisma.commissionSettlement.findFirst({
    where: { id: params.settlementId, tenantId: params.tenantId },
    include: {
      professional: { select: { name: true } },
      items: { orderBy: { occurredAt: "asc" } },
    },
  });

  if (!settlement) {
    throw new AppError("Liquidación no encontrada.", 404, "NOT_FOUND");
  }

  const fromLabel = formatDateInTenantTz(settlement.periodStart, params.timezone);
  const toLabel = formatDateInTenantTz(settlement.periodEnd, params.timezone);

  const lines: string[] = [
    [
      "Fecha",
      "Tipo",
      "Descripcion",
      "Clienta",
      "Aparatologia",
      `Base (${params.currency})`,
      "Tasa / Fijo",
      "Regla aplicada",
      `Comision (${params.currency})`,
    ]
      .map(csvEscape)
      .join(","),
  ];

  for (const item of settlement.items) {
    const rateLabel =
      item.appliedFixedCents !== null
        ? `Fijo ${centsToDecimalCsv(item.appliedFixedCents)}`
        : formatBpsPercent(item.appliedRateBps);

    lines.push(
      [
        formatDateTimeInTenantTz(item.occurredAt, params.timezone),
        COMMISSION_SOURCE_LABELS[item.sourceType],
        item.description,
        item.clientName ?? "",
        item.usesEquipment ? "Si" : "No",
        centsToDecimalCsv(item.baseAmountCents),
        rateLabel,
        item.ruleSummary,
        centsToDecimalCsv(item.commissionCents),
      ]
        .map(csvEscape)
        .join(",")
    );
  }

  lines.push("");
  lines.push(
    [
      "Subtotal comisiones",
      "",
      "",
      "",
      "",
      centsToDecimalCsv(settlement.grossBaseCents),
      "",
      "",
      centsToDecimalCsv(settlement.commissionSubtotalCents),
    ]
      .map(csvEscape)
      .join(",")
  );
  if (settlement.manualAdjustmentCents !== 0n) {
    lines.push(
      [
        "Ajuste manual",
        "",
        settlement.adjustmentNotes ?? "",
        "",
        "",
        "",
        "",
        "",
        centsToDecimalCsv(settlement.manualAdjustmentCents),
      ]
        .map(csvEscape)
        .join(",")
    );
  }
  lines.push(
    [
      "TOTAL A PAGAR",
      settlement.professional.name,
      `${fromLabel} a ${toLabel}`,
      "",
      "",
      "",
      "",
      settlement.status,
      centsToDecimalCsv(settlement.totalPayableCents),
    ]
      .map(csvEscape)
      .join(",")
  );

  const safeProfSlug = settlement.professional.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const filename = `liquidacion-${safeProfSlug || "profesional"}-${settlement.id.slice(-6)}.csv`;

  return {
    filename,
    csv: `\uFEFF${lines.join("\n")}\n`,
  };
}

// ============================================================================
// WORKSPACE DATA PARA /t/[slug]/commissions
// ============================================================================

export interface CommissionRuleDTO {
  id: string;
  professionalId: string | null;
  professionalName: string | null;
  serviceId: string | null;
  serviceName: string | null;
  scope: CommissionRuleScope;
  rateBps: number;
  fixedAmountCents: number | null;
  isActive: boolean;
}

export interface SettlementDTO {
  id: string;
  professionalId: string;
  professionalName: string;
  periodStartIso: string;
  periodEndIso: string;
  status: CommissionSettlementStatus;
  grossBaseCents: number;
  commissionSubtotalCents: number;
  manualAdjustmentCents: number;
  adjustmentNotes: string | null;
  totalPayableCents: number;
  approvedAtIso: string | null;
  paidAtIso: string | null;
  paymentMethod: PaymentMethodCode | null;
  expenseId: string | null;
  voidedAtIso: string | null;
  voidReason: string | null;
  createdAtIso: string;
  items: Array<{
    id: string;
    sourceType: CommissionSourceType;
    occurredAtIso: string;
    description: string;
    clientName: string | null;
    usesEquipment: boolean;
    baseAmountCents: number;
    appliedRateBps: number;
    appliedFixedCents: number | null;
    ruleSummary: string;
    commissionCents: number;
  }>;
}

export async function getCommissionsWorkspaceData(params: {
  tenantId: string;
  timezone: string;
  actorRole: Role;
  fromDate: string;
  toDate: string;
  professionalId?: string | null;
}) {
  assertCommissionsAccess(params.actorRole);

  const [policy, rules, settlements, professionals, services, preview] =
    await Promise.all([
      getOrCreateCommissionPolicy(params.tenantId),
      prisma.commissionRule.findMany({
        where: { tenantId: params.tenantId },
        include: {
          professional: { select: { name: true } },
          service: { select: { name: true } },
        },
        orderBy: [{ isActive: "desc" }, { createdAt: "desc" }],
      }),
      prisma.commissionSettlement.findMany({
        where: { tenantId: params.tenantId },
        include: {
          professional: { select: { name: true } },
          items: { orderBy: { occurredAt: "asc" } },
        },
        orderBy: { createdAt: "desc" },
        take: 60,
      }),
      prisma.professional.findMany({
        where: { tenantId: params.tenantId, isActive: true },
        select: { id: true, name: true, colorHex: true },
        orderBy: { name: "asc" },
      }),
      prisma.service.findMany({
        where: { tenantId: params.tenantId, isActive: true },
        select: {
          id: true,
          name: true,
          category: true,
          equipments: { select: { equipmentId: true } },
        },
        orderBy: { name: "asc" },
      }),
      previewCommissions({
        tenantId: params.tenantId,
        timezone: params.timezone,
        actorRole: params.actorRole,
        input: {
          fromDate: params.fromDate,
          toDate: params.toDate,
          professionalId: params.professionalId ?? null,
        },
      }),
    ]);

  return {
    policy: {
      defaultServiceBps: policy.defaultServiceBps,
      defaultEquipmentServiceBps: policy.defaultEquipmentServiceBps,
      defaultProductSaleBps: policy.defaultProductSaleBps,
      packSaleCommissionEnabled: policy.packSaleCommissionEnabled,
      defaultPackSaleBps: policy.defaultPackSaleBps,
      deductCashDiscountFromBase: policy.deductCashDiscountFromBase,
    },
    rules: rules.map(
      (r): CommissionRuleDTO => ({
        id: r.id,
        professionalId: r.professionalId,
        professionalName: r.professional?.name ?? null,
        serviceId: r.serviceId,
        serviceName: r.service?.name ?? null,
        scope: r.scope,
        rateBps: r.rateBps,
        fixedAmountCents:
          r.fixedAmountCents !== null
            ? bigintCentsToSafeNumber(r.fixedAmountCents)
            : null,
        isActive: r.isActive,
      })
    ),
    settlements: settlements.map(
      (s): SettlementDTO => ({
        id: s.id,
        professionalId: s.professionalId,
        professionalName: s.professional.name,
        periodStartIso: s.periodStart.toISOString(),
        periodEndIso: s.periodEnd.toISOString(),
        status: s.status,
        grossBaseCents: bigintCentsToSafeNumber(s.grossBaseCents),
        commissionSubtotalCents: bigintCentsToSafeNumber(
          s.commissionSubtotalCents
        ),
        manualAdjustmentCents: bigintCentsToSafeNumber(s.manualAdjustmentCents),
        adjustmentNotes: s.adjustmentNotes,
        totalPayableCents: bigintCentsToSafeNumber(s.totalPayableCents),
        approvedAtIso: s.approvedAt?.toISOString() ?? null,
        paidAtIso: s.paidAt?.toISOString() ?? null,
        paymentMethod: s.paymentMethod,
        expenseId: s.expenseId,
        voidedAtIso: s.voidedAt?.toISOString() ?? null,
        voidReason: s.voidReason,
        createdAtIso: s.createdAt.toISOString(),
        items: s.items.map((it) => ({
          id: it.id,
          sourceType: it.sourceType,
          occurredAtIso: it.occurredAt.toISOString(),
          description: it.description,
          clientName: it.clientName,
          usesEquipment: it.usesEquipment,
          baseAmountCents: bigintCentsToSafeNumber(it.baseAmountCents),
          appliedRateBps: it.appliedRateBps,
          appliedFixedCents:
            it.appliedFixedCents !== null
              ? bigintCentsToSafeNumber(it.appliedFixedCents)
              : null,
          ruleSummary: it.ruleSummary,
          commissionCents: bigintCentsToSafeNumber(it.commissionCents),
        })),
      })
    ),
    professionals,
    services: services.map((s) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      usesEquipment: s.equipments.length > 0,
    })),
    preview,
  };
}
