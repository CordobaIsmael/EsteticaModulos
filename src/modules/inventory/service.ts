import type { InventoryItemKind, Prisma, Role } from "@prisma/client";
import { recordAuditLog } from "@/core/audit/service";
import { assertRoleAllowed } from "@/core/auth/guards";
import { prisma } from "@/core/db/prisma";
import { AppError, ForbiddenError, ValidationError } from "@/core/errors";
import type { InventorySaleLineInput } from "@/core/modules/contracts";
import {
  adjustStockSchema,
  createInventoryItemSchema,
  openCabinBulkSchema,
  recordRestockSchema,
  serviceConsumableSchema,
  updateInventoryItemSchema,
} from "@/modules/inventory/schemas";
import { bigintCentsToSafeNumber, numberCentsToBigInt } from "@/shared/lib/money";

// ============================================================================
// RBAC HELPERS (ANTI-FUGA)
// ============================================================================

export function assertInventoryAccess(actorRole: Role): void {
  if (actorRole === "PROFESSIONAL") {
    throw new ForbiddenError(
      "El rol PROFESSIONAL no tiene acceso al módulo de Stock e Insumos."
    );
  }
  assertRoleAllowed(actorRole, ["OWNER", "RECEPTIONIST"]);
}

export function assertInventoryOwnerOnly(actorRole: Role): void {
  if (actorRole !== "OWNER") {
    throw new ForbiddenError(
      "Esta operación de Stock e Insumos es exclusiva del rol OWNER."
    );
  }
}

export type StockAlertSeverity = "OUT_OF_STOCK" | "LOW_STOCK" | "OK";

export function computeStockAlertSeverity(
  currentStock: number,
  minStock: number
): StockAlertSeverity {
  if (currentStock <= 0) return "OUT_OF_STOCK";
  if (currentStock <= minStock) return "LOW_STOCK";
  return "OK";
}

// ============================================================================
// CRUD DE ÍTEMS Y CONSUMIBLES (EXCLUSIVO OWNER)
// ============================================================================

export async function createInventoryItem(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertInventoryOwnerOnly(params.actorRole);
  const data = createInventoryItemSchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    const item = await tx.inventoryItem.create({
      data: {
        tenantId: params.tenantId,
        name: data.name,
        sku: data.sku,
        brand: data.brand,
        category: data.category,
        kind: data.kind,
        unitLabel: data.unitLabel,
        currentStock: data.currentStock,
        minStock: data.minStock,
        costCents:
          data.costCents !== undefined && data.costCents !== null
            ? numberCentsToBigInt(data.costCents)
            : null,
        salePriceCents:
          data.salePriceCents !== undefined && data.salePriceCents !== null
            ? numberCentsToBigInt(data.salePriceCents)
            : null,
        isActive: data.isActive,
      },
    });

    if (data.currentStock > 0) {
      await tx.stockMovement.create({
        data: {
          tenantId: params.tenantId,
          inventoryItemId: item.id,
          type: "PURCHASE_IN",
          quantityDelta: data.currentStock,
          stockAfter: data.currentStock,
          unitCostCents: item.costCents,
          referenceType: "MANUAL",
          notes: "Stock inicial al dar de alta el ítem",
          createdByUserId: params.actorUserId,
        },
      });
    }

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "INVENTORY_ITEM_CREATED",
        entity: "InventoryItem",
        entityId: item.id,
        metadata: {
          name: item.name,
          kind: item.kind,
          currentStock: item.currentStock,
          minStock: item.minStock,
        },
      },
      tx
    );

    return item;
  });
}

export async function updateInventoryItem(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertInventoryOwnerOnly(params.actorRole);
  const data = updateInventoryItemSchema.parse(params.input);

  const existing = await prisma.inventoryItem.findFirst({
    where: { id: data.id, tenantId: params.tenantId },
  });
  if (!existing) {
    throw new AppError("Ítem de inventario no encontrado.", 404, "NOT_FOUND");
  }

  const nextKind: InventoryItemKind = data.kind ?? existing.kind;
  const nextSalePriceCents =
    data.salePriceCents !== undefined
      ? data.salePriceCents !== null
        ? numberCentsToBigInt(data.salePriceCents)
        : null
      : existing.salePriceCents;

  if (
    nextKind === "RESALE" &&
    (nextSalePriceCents === null || nextSalePriceCents <= 0n)
  ) {
    throw new ValidationError(
      "Los productos de reventa (RESALE) deben tener un precio de venta mayor a 0."
    );
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.inventoryItem.update({
      where: { id: existing.id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.sku !== undefined ? { sku: data.sku } : {}),
        ...(data.brand !== undefined ? { brand: data.brand } : {}),
        ...(data.category !== undefined ? { category: data.category } : {}),
        ...(data.kind !== undefined ? { kind: data.kind } : {}),
        ...(data.unitLabel !== undefined ? { unitLabel: data.unitLabel } : {}),
        ...(data.minStock !== undefined ? { minStock: data.minStock } : {}),
        ...(data.costCents !== undefined
          ? {
              costCents:
                data.costCents !== null
                  ? numberCentsToBigInt(data.costCents)
                  : null,
            }
          : {}),
        ...(data.salePriceCents !== undefined
          ? { salePriceCents: nextSalePriceCents }
          : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "INVENTORY_ITEM_UPDATED",
        entity: "InventoryItem",
        entityId: updated.id,
        metadata: {
          name: updated.name,
          kind: updated.kind,
          isActive: updated.isActive,
        },
      },
      tx
    );

    return updated;
  });
}

export async function upsertServiceConsumable(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertInventoryOwnerOnly(params.actorRole);
  const data = serviceConsumableSchema.parse(params.input);

  const [service, item] = await Promise.all([
    prisma.service.findFirst({
      where: { id: data.serviceId, tenantId: params.tenantId },
      select: { id: true, name: true },
    }),
    prisma.inventoryItem.findFirst({
      where: { id: data.inventoryItemId, tenantId: params.tenantId },
      select: { id: true, name: true, kind: true },
    }),
  ]);

  if (!service) {
    throw new ValidationError("El servicio seleccionado no pertenece a esta estética.");
  }
  if (!item) {
    throw new ValidationError("El insumo seleccionado no pertenece a esta estética.");
  }
  if (item.kind !== "CABIN_UNIT") {
    throw new ValidationError(
      "Solo los insumos unitarios caros (CABIN_UNIT) pueden vincularse para descuento automático por sesión."
    );
  }

  return prisma.$transaction(async (tx) => {
    const link = await tx.serviceConsumable.upsert({
      where: {
        tenantId_serviceId_inventoryItemId: {
          tenantId: params.tenantId,
          serviceId: service.id,
          inventoryItemId: item.id,
        },
      },
      create: {
        tenantId: params.tenantId,
        serviceId: service.id,
        inventoryItemId: item.id,
        quantityPerSession: data.quantityPerSession,
      },
      update: {
        quantityPerSession: data.quantityPerSession,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "SERVICE_CONSUMABLE_LINKED",
        entity: "ServiceConsumable",
        entityId: link.id,
        metadata: {
          serviceId: service.id,
          inventoryItemId: item.id,
          quantityPerSession: data.quantityPerSession,
        },
      },
      tx
    );

    return link;
  });
}

export async function deleteServiceConsumable(params: {
  tenantId: string;
  consumableId: string;
  actorUserId: string;
  actorRole: Role;
}) {
  assertInventoryOwnerOnly(params.actorRole);

  return prisma.$transaction(async (tx) => {
    const existing = await tx.serviceConsumable.findFirst({
      where: { id: params.consumableId, tenantId: params.tenantId },
    });
    if (!existing) {
      throw new AppError("Vínculo de consumible no encontrado.", 404, "NOT_FOUND");
    }

    await tx.serviceConsumable.delete({ where: { id: existing.id } });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "SERVICE_CONSUMABLE_UNLINKED",
        entity: "ServiceConsumable",
        entityId: existing.id,
        metadata: {
          serviceId: existing.serviceId,
          inventoryItemId: existing.inventoryItemId,
        },
      },
      tx
    );
  });
}

// ============================================================================
// MOVIMIENTOS DE STOCK: REPOSICIÓN, PASE A CABINA (-1), AJUSTE FÍSICO
// ============================================================================

export async function recordRestock(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertInventoryAccess(params.actorRole);
  const data = recordRestockSchema.parse(params.input);

  // RECEPTIONIST no puede modificar/sobrescribir costos
  if (
    params.actorRole !== "OWNER" &&
    data.unitCostCents !== undefined &&
    data.unitCostCents !== null
  ) {
    throw new ForbiddenError(
      "Solo el rol OWNER puede cargar o modificar costos de reposición."
    );
  }

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${params.tenantId}:inv:${data.inventoryItemId}`}))`;

    const item = await tx.inventoryItem.findFirst({
      where: { id: data.inventoryItemId, tenantId: params.tenantId },
    });
    if (!item) {
      throw new AppError("Ítem de inventario no encontrado.", 404, "NOT_FOUND");
    }

    const nextStock = item.currentStock + data.quantity;
    const nextCostCents =
      params.actorRole === "OWNER" &&
      data.unitCostCents !== undefined &&
      data.unitCostCents !== null
        ? numberCentsToBigInt(data.unitCostCents)
        : item.costCents;

    const updated = await tx.inventoryItem.update({
      where: { id: item.id },
      data: {
        currentStock: nextStock,
        ...(params.actorRole === "OWNER" &&
        data.unitCostCents !== undefined &&
        data.unitCostCents !== null
          ? { costCents: nextCostCents }
          : {}),
      },
    });

    const movement = await tx.stockMovement.create({
      data: {
        tenantId: params.tenantId,
        inventoryItemId: item.id,
        type: "PURCHASE_IN",
        quantityDelta: data.quantity,
        stockAfter: nextStock,
        unitCostCents: nextCostCents,
        referenceType: "MANUAL",
        notes: data.notes ?? "Reposición de stock",
        createdByUserId: params.actorUserId,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "INVENTORY_RESTOCKED",
        entity: "InventoryItem",
        entityId: item.id,
        metadata: {
          movementId: movement.id,
          quantity: data.quantity,
          stockAfter: nextStock,
        },
      },
      tx
    );

    return { item: updated, movement };
  });
}

export async function openCabinBulkUnit(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertInventoryAccess(params.actorRole);
  const data = openCabinBulkSchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${params.tenantId}:inv:${data.inventoryItemId}`}))`;

    const item = await tx.inventoryItem.findFirst({
      where: { id: data.inventoryItemId, tenantId: params.tenantId },
    });
    if (!item) {
      throw new AppError("Insumo no encontrado.", 404, "NOT_FOUND");
    }
    if (item.kind !== "CABIN_BULK") {
      throw new ValidationError(
        "La acción 'Pasar a cabina (-1)' aplica solo a insumos generales por envase cerrado (CABIN_BULK)."
      );
    }
    if (item.currentStock < data.quantity) {
      throw new ValidationError(
        `No hay stock suficiente en depósito para "${item.name}" (disponible: ${item.currentStock} ${item.unitLabel}).`
      );
    }

    const nextStock = item.currentStock - data.quantity;
    const updated = await tx.inventoryItem.update({
      where: { id: item.id },
      data: { currentStock: nextStock },
    });

    const movement = await tx.stockMovement.create({
      data: {
        tenantId: params.tenantId,
        inventoryItemId: item.id,
        type: "CABIN_OPEN_OUT",
        quantityDelta: -data.quantity,
        stockAfter: nextStock,
        unitCostCents: item.costCents,
        referenceType: "MANUAL",
        notes: data.notes ?? "Envase abierto y pasado a uso en cabina",
        createdByUserId: params.actorUserId,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "INVENTORY_CABIN_BULK_OPENED",
        entity: "InventoryItem",
        entityId: item.id,
        metadata: {
          movementId: movement.id,
          quantity: data.quantity,
          stockAfter: nextStock,
        },
      },
      tx
    );

    return { item: updated, movement };
  });
}

export async function adjustStock(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertInventoryOwnerOnly(params.actorRole);
  const data = adjustStockSchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${params.tenantId}:inv:${data.inventoryItemId}`}))`;

    const item = await tx.inventoryItem.findFirst({
      where: { id: data.inventoryItemId, tenantId: params.tenantId },
    });
    if (!item) {
      throw new AppError("Ítem de inventario no encontrado.", 404, "NOT_FOUND");
    }

    const nextStock = item.currentStock + data.quantityDelta;
    const updated = await tx.inventoryItem.update({
      where: { id: item.id },
      data: { currentStock: nextStock },
    });

    const movement = await tx.stockMovement.create({
      data: {
        tenantId: params.tenantId,
        inventoryItemId: item.id,
        type: "MANUAL_ADJUSTMENT",
        quantityDelta: data.quantityDelta,
        stockAfter: nextStock,
        unitCostCents: item.costCents,
        referenceType: "MANUAL",
        notes: data.reason,
        createdByUserId: params.actorUserId,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "INVENTORY_STOCK_ADJUSTED",
        entity: "InventoryItem",
        entityId: item.id,
        metadata: {
          movementId: movement.id,
          quantityDelta: data.quantityDelta,
          stockBefore: item.currentStock,
          stockAfter: nextStock,
          reason: data.reason,
        },
      },
      tx
    );

    return { item: updated, movement };
  });
}

// ============================================================================
// HOOKS TRANSACCIONALES DESACOPLADOS (BILLING & AGENDA)
// ============================================================================

export async function deductResaleItemsForSaleInTx(
  params: {
    tenantId: string;
    saleId: string;
    lines: readonly InventorySaleLineInput[];
    actorUserId: string;
  },
  tx: Prisma.TransactionClient
) {
  // Agrupar por productId por si se agregó el mismo producto en 2 renglones del ticket
  const qtyByProduct = new Map<string, number>();
  for (const line of params.lines) {
    qtyByProduct.set(
      line.productId,
      (qtyByProduct.get(line.productId) ?? 0) + line.quantity
    );
  }

  for (const [productId, quantity] of qtyByProduct.entries()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${params.tenantId}:inv:${productId}`}))`;

    const item = await tx.inventoryItem.findFirst({
      where: { id: productId, tenantId: params.tenantId },
    });
    if (!item) {
      throw new ValidationError(
        "El producto seleccionado no pertenece al stock de esta estética."
      );
    }
    if (item.kind !== "RESALE" || !item.isActive) {
      throw new ValidationError(
        `"${item.name}" no está habilitado como producto de reventa activo.`
      );
    }
    if (item.currentStock < quantity) {
      throw new ValidationError(
        `Stock insuficiente para "${item.name}" (disponible: ${item.currentStock}, solicitado: ${quantity}).`
      );
    }

    const nextStock = item.currentStock - quantity;
    await tx.inventoryItem.update({
      where: { id: item.id },
      data: { currentStock: nextStock },
    });

    await tx.stockMovement.create({
      data: {
        tenantId: params.tenantId,
        inventoryItemId: item.id,
        type: "SALE_OUT",
        quantityDelta: -quantity,
        stockAfter: nextStock,
        unitCostCents: item.costCents,
        referenceType: "SALE",
        referenceId: params.saleId,
        notes: `Venta en caja ${params.saleId}`,
        createdByUserId: params.actorUserId,
      },
    });
  }
}

export async function restoreResaleItemsForVoidedSaleInTx(
  params: {
    tenantId: string;
    saleId: string;
    actorUserId: string;
    reason: string;
  },
  tx: Prisma.TransactionClient
) {
  const alreadyRestored = await tx.stockMovement.findFirst({
    where: {
      tenantId: params.tenantId,
      type: "SALE_VOID_IN",
      referenceType: "SALE",
      referenceId: params.saleId,
    },
    select: { id: true },
  });
  if (alreadyRestored) return;

  const saleOuts = await tx.stockMovement.findMany({
    where: {
      tenantId: params.tenantId,
      type: "SALE_OUT",
      referenceType: "SALE",
      referenceId: params.saleId,
    },
  });

  for (const out of saleOuts) {
    const qtyToRestore = Math.abs(out.quantityDelta);
    if (qtyToRestore <= 0) continue;

    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${params.tenantId}:inv:${out.inventoryItemId}`}))`;

    const item = await tx.inventoryItem.findFirst({
      where: { id: out.inventoryItemId, tenantId: params.tenantId },
    });
    if (!item) continue;

    const nextStock = item.currentStock + qtyToRestore;
    await tx.inventoryItem.update({
      where: { id: item.id },
      data: { currentStock: nextStock },
    });

    await tx.stockMovement.create({
      data: {
        tenantId: params.tenantId,
        inventoryItemId: item.id,
        type: "SALE_VOID_IN",
        quantityDelta: qtyToRestore,
        stockAfter: nextStock,
        unitCostCents: item.costCents,
        referenceType: "SALE",
        referenceId: params.saleId,
        notes: `Reintegro por anulación de venta: ${params.reason}`,
        createdByUserId: params.actorUserId,
      },
    });
  }
}

/**
 * Descuento automático e idempotente de consumibles unitarios caros (CABIN_UNIT)
 * al pasar un AppointmentItem a COMPLETED.
 * Regla operativa: NO bloquea el cierre del turno en cabina si el stock administrativo
 * estaba en 0 — descuenta igual (pudiendo quedar <= 0) para alertar quiebre real.
 */
export async function consumeUnitItemsForCompletedAppointmentItemInTx(
  params: {
    tenantId: string;
    appointmentItemId: string;
    serviceId: string;
    actorUserId: string;
  },
  tx: Prisma.TransactionClient
) {
  const consumables = await tx.serviceConsumable.findMany({
    where: {
      tenantId: params.tenantId,
      serviceId: params.serviceId,
      inventoryItem: { isActive: true, kind: "CABIN_UNIT" },
    },
    include: {
      inventoryItem: true,
    },
  });

  if (consumables.length === 0) return;

  for (const sc of consumables) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${params.tenantId}:inv:${sc.inventoryItemId}`}))`;

    const alreadyConsumed = await tx.stockMovement.findFirst({
      where: {
        tenantId: params.tenantId,
        inventoryItemId: sc.inventoryItemId,
        type: "SESSION_CONSUMABLE_OUT",
        referenceType: "APPOINTMENT_ITEM",
        referenceId: params.appointmentItemId,
      },
      select: { id: true },
    });
    if (alreadyConsumed) continue;

    const freshItem = await tx.inventoryItem.findUniqueOrThrow({
      where: { id: sc.inventoryItemId },
    });

    const nextStock = freshItem.currentStock - sc.quantityPerSession;
    await tx.inventoryItem.update({
      where: { id: freshItem.id },
      data: { currentStock: nextStock },
    });

    await tx.stockMovement.create({
      data: {
        tenantId: params.tenantId,
        inventoryItemId: freshItem.id,
        type: "SESSION_CONSUMABLE_OUT",
        quantityDelta: -sc.quantityPerSession,
        stockAfter: nextStock,
        unitCostCents: freshItem.costCents,
        referenceType: "APPOINTMENT_ITEM",
        referenceId: params.appointmentItemId,
        notes: `Consumo automático de sesión completada (${params.appointmentItemId})`,
        createdByUserId: params.actorUserId,
      },
    });
  }
}

// ============================================================================
// LECTURAS: ALERTAS, PRODUCTOS POS Y WORKSPACE /t/[slug]/inventory
// ============================================================================

export interface ResaleProductPosDTO {
  id: string;
  name: string;
  brand: string | null;
  unitLabel: string;
  currentStock: number;
  minStock: number;
  salePriceCents: number;
}

export async function listResaleProductsForPos(
  tenantId: string
): Promise<ResaleProductPosDTO[]> {
  const rows = await prisma.inventoryItem.findMany({
    where: {
      tenantId,
      kind: "RESALE",
      isActive: true,
      salePriceCents: { not: null },
    },
    orderBy: [{ name: "asc" }],
  });

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    brand: r.brand,
    unitLabel: r.unitLabel,
    currentStock: r.currentStock,
    minStock: r.minStock,
    salePriceCents: bigintCentsToSafeNumber(r.salePriceCents ?? 0n),
  }));
}

export async function getInventoryAlerts(params: {
  tenantId: string;
  actorRole: Role;
}) {
  assertInventoryAccess(params.actorRole);

  const items = await prisma.inventoryItem.findMany({
    where: { tenantId: params.tenantId, isActive: true },
    orderBy: [{ currentStock: "asc" }, { name: "asc" }],
  });

  const alerts = items
    .filter((i) => i.currentStock <= i.minStock)
    .map((i) => ({
      id: i.id,
      name: i.name,
      kind: i.kind,
      unitLabel: i.unitLabel,
      currentStock: i.currentStock,
      minStock: i.minStock,
      severity: computeStockAlertSeverity(i.currentStock, i.minStock),
    }));

  const resaleAlerts = alerts.filter((a) => a.kind === "RESALE");
  const cabinAlerts = alerts.filter((a) => a.kind !== "RESALE");

  return {
    resaleAlerts,
    cabinAlerts,
    outOfStockCount: alerts.filter((a) => a.severity === "OUT_OF_STOCK").length,
    lowStockCount: alerts.filter((a) => a.severity === "LOW_STOCK").length,
  };
}

export async function getInventoryWorkspaceData(params: {
  tenantId: string;
  actorRole: Role;
}) {
  assertInventoryAccess(params.actorRole);
  const isOwner = params.actorRole === "OWNER";

  const [items, consumables, movements, services, alerts] = await Promise.all([
    prisma.inventoryItem.findMany({
      where: { tenantId: params.tenantId },
      include: {
        serviceConsumables: {
          include: { service: { select: { id: true, name: true } } },
        },
      },
      orderBy: [{ isActive: "desc" }, { kind: "asc" }, { name: "asc" }],
    }),
    prisma.serviceConsumable.findMany({
      where: { tenantId: params.tenantId },
      include: {
        service: { select: { id: true, name: true } },
        inventoryItem: { select: { id: true, name: true, unitLabel: true } },
      },
      orderBy: [{ service: { name: "asc" } }],
    }),
    prisma.stockMovement.findMany({
      where: { tenantId: params.tenantId },
      include: {
        inventoryItem: { select: { id: true, name: true, kind: true, unitLabel: true } },
        createdByUser: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 120,
    }),
    prisma.service.findMany({
      where: { tenantId: params.tenantId, isActive: true },
      select: { id: true, name: true, category: true },
      orderBy: [{ category: "asc" }, { name: "asc" }],
    }),
    getInventoryAlerts({ tenantId: params.tenantId, actorRole: params.actorRole }),
  ]);

  return {
    alerts,
    items: items.map((i) => ({
      id: i.id,
      name: i.name,
      sku: i.sku,
      brand: i.brand,
      category: i.category,
      kind: i.kind,
      unitLabel: i.unitLabel,
      currentStock: i.currentStock,
      minStock: i.minStock,
      severity: computeStockAlertSeverity(i.currentStock, i.minStock),
      costCents:
        isOwner && i.costCents !== null
          ? bigintCentsToSafeNumber(i.costCents)
          : null,
      salePriceCents:
        i.salePriceCents !== null
          ? bigintCentsToSafeNumber(i.salePriceCents)
          : null,
      isActive: i.isActive,
      linkedServices: i.serviceConsumables.map((sc) => ({
        consumableId: sc.id,
        serviceId: sc.service.id,
        serviceName: sc.service.name,
        quantityPerSession: sc.quantityPerSession,
      })),
    })),
    serviceConsumables: consumables.map((sc) => ({
      id: sc.id,
      serviceId: sc.service.id,
      serviceName: sc.service.name,
      inventoryItemId: sc.inventoryItem.id,
      inventoryItemName: sc.inventoryItem.name,
      unitLabel: sc.inventoryItem.unitLabel,
      quantityPerSession: sc.quantityPerSession,
    })),
    movements: movements.map((m) => ({
      id: m.id,
      inventoryItemId: m.inventoryItem.id,
      itemName: m.inventoryItem.name,
      itemKind: m.inventoryItem.kind,
      unitLabel: m.inventoryItem.unitLabel,
      type: m.type,
      quantityDelta: m.quantityDelta,
      stockAfter: m.stockAfter,
      unitCostCents:
        isOwner && m.unitCostCents !== null
          ? bigintCentsToSafeNumber(m.unitCostCents)
          : null,
      referenceType: m.referenceType,
      referenceId: m.referenceId,
      notes: m.notes,
      createdByName: m.createdByUser.name,
      createdAtIso: m.createdAt.toISOString(),
    })),
    services,
  };
}
