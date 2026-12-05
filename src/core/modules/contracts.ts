import type { PaymentMethodCode, Prisma } from "@prisma/client";
import { getEnabledModulesForTenant } from "@/core/modules/guards";
import { isModuleEffectivelyEnabled } from "@/core/modules/registry";

/**
 * Contrato desacoplado entre AGENDA y CLINICAL_RECORDS (Fase 1B).
 * Permite mostrar alertas clínicas, revalidación de salud y estado de consentimientos
 * en tarjetas de turno sin acoplamiento directo entre módulos.
 */
export interface ClinicalAlertBadge {
  code: string;
  label: string;
  severity: "warning" | "critical";
}

export interface ClientClinicalAlertSummary {
  criticalFlagsCount: number;
  activeFlagLabels: string[];
  needsHealthReview: boolean;
  missingConsent: boolean;
  badges: ClinicalAlertBadge[];
}

export interface ClinicalAlertQueryInput {
  clientIds: readonly string[];
  /** Clientas que tienen al menos un turno con un servicio que exige consentimiento */
  clientRequiresConsentIds?: ReadonlySet<string>;
  now?: Date;
}

export interface ClinicalAlertBadgeProvider {
  getAlertSummariesByClientIds(
    tenantId: string,
    input: ClinicalAlertQueryInput
  ): Promise<Map<string, ClientClinicalAlertSummary>>;
}

let registeredClinicalAlertProvider: ClinicalAlertBadgeProvider | null = null;

export function registerClinicalAlertProvider(
  provider: ClinicalAlertBadgeProvider | null
): void {
  registeredClinicalAlertProvider = provider;
}

export async function getClinicalAlertSummariesForClients(
  tenantId: string,
  input: ClinicalAlertQueryInput
): Promise<Map<string, ClientClinicalAlertSummary>> {
  if (!registeredClinicalAlertProvider || input.clientIds.length === 0) {
    return new Map();
  }

  const { rawEnabled } = await getEnabledModulesForTenant(tenantId);
  if (!isModuleEffectivelyEnabled("CLINICAL_RECORDS", rawEnabled)) {
    return new Map();
  }

  return registeredClinicalAlertProvider.getAlertSummariesByClientIds(
    tenantId,
    input
  );
}

export async function getClinicalAlertBadgesForClients(
  tenantId: string,
  clientIds: readonly string[],
  options?: {
    clientRequiresConsentIds?: ReadonlySet<string>;
    now?: Date;
  }
): Promise<Map<string, ClinicalAlertBadge[]>> {
  const summaries = await getClinicalAlertSummariesForClients(tenantId, {
    clientIds,
    clientRequiresConsentIds: options?.clientRequiresConsentIds,
    now: options?.now,
  });

  const result = new Map<string, ClinicalAlertBadge[]>();
  for (const [clientId, summary] of summaries.entries()) {
    if (summary.badges.length > 0) {
      result.set(clientId, summary.badges);
    }
  }
  return result;
}

// ============================================================================
// CONTRATO DESACOPLADO AGENDA -> BILLING (Fase 1C)
// ============================================================================

export interface BillingDepositConfirmedEvent {
  tenantId: string;
  appointmentId: string;
  paidDepositCents: bigint;
  paymentMethod: PaymentMethodCode;
  reference?: string | null;
  actorUserId: string;
  paidAt?: Date;
}

export interface BillingDepositConvertedToCreditEvent {
  tenantId: string;
  appointmentId: string;
  clientId: string;
  paidDepositCents: bigint;
  reason: string;
  actorUserId: string;
}

export interface BillingAgendaHookProvider {
  onDepositConfirmed(
    event: BillingDepositConfirmedEvent,
    tx: Prisma.TransactionClient
  ): Promise<void>;
  onDepositConvertedToCredit(
    event: BillingDepositConvertedToCreditEvent,
    tx: Prisma.TransactionClient
  ): Promise<void>;
}

let registeredBillingAgendaHookProvider: BillingAgendaHookProvider | null = null;

export function registerBillingAgendaHookProvider(
  provider: BillingAgendaHookProvider | null
): void {
  registeredBillingAgendaHookProvider = provider;
}

async function isBillingEnabledInTx(
  tenantId: string,
  tx: Prisma.TransactionClient
): Promise<boolean> {
  const rows = await tx.tenantModule.findMany({
    where: { tenantId, enabled: true },
    select: { moduleKey: true },
  });
  const enabledSet = new Set(rows.map((r) => r.moduleKey));
  return isModuleEffectivelyEnabled("BILLING", enabledSet);
}

export async function notifyBillingDepositConfirmed(
  event: BillingDepositConfirmedEvent,
  tx: Prisma.TransactionClient
): Promise<void> {
  if (!registeredBillingAgendaHookProvider) return;
  if (!(await isBillingEnabledInTx(event.tenantId, tx))) return;
  await registeredBillingAgendaHookProvider.onDepositConfirmed(event, tx);
}

export async function notifyBillingDepositConvertedToCredit(
  event: BillingDepositConvertedToCreditEvent,
  tx: Prisma.TransactionClient
): Promise<void> {
  if (!registeredBillingAgendaHookProvider) return;
  if (!(await isBillingEnabledInTx(event.tenantId, tx))) return;
  await registeredBillingAgendaHookProvider.onDepositConvertedToCredit(
    event,
    tx
  );
}

// ============================================================================
// CONTRATOS DESACOPLADOS PACKS <-> BILLING y PACKS <-> AGENDA (Fase 2)
// ============================================================================

async function isModuleEnabledInTx(
  tenantId: string,
  moduleKey: "PACKS" | "BILLING" | "INVENTORY",
  tx: Prisma.TransactionClient
): Promise<boolean> {
  const rows = await tx.tenantModule.findMany({
    where: { tenantId, enabled: true },
    select: { moduleKey: true },
  });
  const enabledSet = new Set(rows.map((r) => r.moduleKey));
  return isModuleEffectivelyEnabled(moduleKey, enabledSet);
}

export interface PackCoverageInfo {
  consumptionId: string;
  clientPackId: string;
  packName: string;
  sessionNumber: number;
  totalSessions: number;
  allocatedValueCents: bigint;
}

export interface PacksBillingHookProvider {
  getActivePackCoverageForAppointmentItems(
    tenantId: string,
    appointmentItemIds: readonly string[],
    tx?: Prisma.TransactionClient
  ): Promise<Map<string, PackCoverageInfo>>;

  consumePackForAppointmentItemInTx(
    params: {
      tenantId: string;
      clientId: string;
      clientPackId: string;
      appointmentItemId: string;
      serviceId: string;
      performedByProfessionalId?: string | null;
      actorUserId: string;
      now: Date;
    },
    tx: Prisma.TransactionClient
  ): Promise<PackCoverageInfo>;

  redeemGiftCardInTx(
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
  ): Promise<{ giftCardId: string; code: string; remainingAmountCents: bigint }>;

  reverseGiftCardRedemptionsForSaleInTx(
    params: {
      tenantId: string;
      saleId: string;
      actorUserId: string;
      reason: string;
    },
    tx: Prisma.TransactionClient
  ): Promise<void>;

  syncPackPaidCentsForSaleInTx(
    params: {
      tenantId: string;
      saleId: string;
      deltaAppliedCents: bigint;
      isVoided?: boolean;
    },
    tx: Prisma.TransactionClient
  ): Promise<void>;
}

let registeredPacksBillingHookProvider: PacksBillingHookProvider | null = null;

export function registerPacksBillingHookProvider(
  provider: PacksBillingHookProvider | null
): void {
  registeredPacksBillingHookProvider = provider;
}

export async function getActivePackCoverageForAppointmentItems(
  tenantId: string,
  appointmentItemIds: readonly string[],
  tx?: Prisma.TransactionClient
): Promise<Map<string, PackCoverageInfo>> {
  if (!registeredPacksBillingHookProvider || appointmentItemIds.length === 0) {
    return new Map();
  }
  const enabled = tx
    ? await isModuleEnabledInTx(tenantId, "PACKS", tx)
    : isModuleEffectivelyEnabled(
        "PACKS",
        (await getEnabledModulesForTenant(tenantId)).rawEnabled
      );
  if (!enabled) return new Map();

  return registeredPacksBillingHookProvider.getActivePackCoverageForAppointmentItems(
    tenantId,
    appointmentItemIds,
    tx
  );
}

export async function consumePackForAppointmentItemInTx(
  params: {
    tenantId: string;
    clientId: string;
    clientPackId: string;
    appointmentItemId: string;
    serviceId: string;
    performedByProfessionalId?: string | null;
    actorUserId: string;
    now: Date;
  },
  tx: Prisma.TransactionClient
): Promise<PackCoverageInfo | null> {
  if (!registeredPacksBillingHookProvider) return null;
  if (!(await isModuleEnabledInTx(params.tenantId, "PACKS", tx))) return null;
  return registeredPacksBillingHookProvider.consumePackForAppointmentItemInTx(
    params,
    tx
  );
}

export async function redeemGiftCardForSalePaymentInTx(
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
): Promise<{ giftCardId: string; code: string; remainingAmountCents: bigint } | null> {
  if (!registeredPacksBillingHookProvider) return null;
  if (!(await isModuleEnabledInTx(params.tenantId, "PACKS", tx))) return null;
  return registeredPacksBillingHookProvider.redeemGiftCardInTx(params, tx);
}

export async function reverseGiftCardRedemptionsForSaleInTx(
  params: {
    tenantId: string;
    saleId: string;
    actorUserId: string;
    reason: string;
  },
  tx: Prisma.TransactionClient
): Promise<void> {
  if (!registeredPacksBillingHookProvider) return;
  if (!(await isModuleEnabledInTx(params.tenantId, "PACKS", tx))) return;
  await registeredPacksBillingHookProvider.reverseGiftCardRedemptionsForSaleInTx(
    params,
    tx
  );
}

export async function syncPackPaidCentsForSaleInTx(
  params: {
    tenantId: string;
    saleId: string;
    deltaAppliedCents: bigint;
    isVoided?: boolean;
  },
  tx: Prisma.TransactionClient
): Promise<void> {
  if (!registeredPacksBillingHookProvider) return;
  if (!(await isModuleEnabledInTx(params.tenantId, "PACKS", tx))) return;
  await registeredPacksBillingHookProvider.syncPackPaidCentsForSaleInTx(
    params,
    tx
  );
}

export interface PackAgendaBadge {
  consumptionId: string;
  clientPackId: string;
  label: string;
  sessionNumber: number;
  totalSessions: number;
}

export interface PacksAgendaHookProvider {
  getPackBadgesByAppointmentItemIds(
    tenantId: string,
    appointmentItemIds: readonly string[]
  ): Promise<Map<string, PackAgendaBadge>>;

  reversePackConsumptionsOnCancelInTimeInTx(
    params: {
      tenantId: string;
      appointmentItemIds: readonly string[];
      actorUserId: string;
      reason: string;
    },
    tx: Prisma.TransactionClient
  ): Promise<void>;
}

let registeredPacksAgendaHookProvider: PacksAgendaHookProvider | null = null;

export function registerPacksAgendaHookProvider(
  provider: PacksAgendaHookProvider | null
): void {
  registeredPacksAgendaHookProvider = provider;
}

export async function getPackBadgesForAppointmentItems(
  tenantId: string,
  appointmentItemIds: readonly string[]
): Promise<Map<string, PackAgendaBadge>> {
  if (!registeredPacksAgendaHookProvider || appointmentItemIds.length === 0) {
    return new Map();
  }
  const { rawEnabled } = await getEnabledModulesForTenant(tenantId);
  if (!isModuleEffectivelyEnabled("PACKS", rawEnabled)) {
    return new Map();
  }
  return registeredPacksAgendaHookProvider.getPackBadgesByAppointmentItemIds(
    tenantId,
    appointmentItemIds
  );
}

export async function notifyPacksAppointmentCancelledInTime(
  params: {
    tenantId: string;
    appointmentItemIds: readonly string[];
    actorUserId: string;
    reason: string;
  },
  tx: Prisma.TransactionClient
): Promise<void> {
  if (
    !registeredPacksAgendaHookProvider ||
    params.appointmentItemIds.length === 0
  ) {
    return;
  }
  if (!(await isModuleEnabledInTx(params.tenantId, "PACKS", tx))) return;
  await registeredPacksAgendaHookProvider.reversePackConsumptionsOnCancelInTimeInTx(
    params,
    tx
  );
}

export interface PackBillingPaymentInput {
  paymentMethod: PaymentMethodCode;
  appliedToDebtCents: number;
  adjustmentBps?: number;
  reference?: string | null;
}

export interface BillingPacksBridgeProvider {
  createPackOrVoucherSaleInTx(
    params: {
      tenantId: string;
      clientId: string | null;
      itemType: "PACK" | "VOUCHER";
      serviceId: string | null;
      professionalId: string | null;
      description: string;
      listPriceCents: bigint;
      agreedTotalCents: bigint;
      payments: PackBillingPaymentInput[];
      notes: string | null;
      actorUserId: string;
      paidAt: Date;
    },
    tx: Prisma.TransactionClient
  ): Promise<{
    saleId: string;
    totalPaidAppliedCents: bigint;
    totalCollectedCents: bigint;
  }>;

  addPaymentToPackSaleInTx(
    params: {
      tenantId: string;
      saleId: string;
      payments: PackBillingPaymentInput[];
      actorUserId: string;
      paidAt: Date;
    },
    tx: Prisma.TransactionClient
  ): Promise<{
    addedAppliedCents: bigint;
    addedCollectedCents: bigint;
  }>;
}

let registeredBillingPacksBridgeProvider: BillingPacksBridgeProvider | null =
  null;

export function registerBillingPacksBridgeProvider(
  provider: BillingPacksBridgeProvider | null
): void {
  registeredBillingPacksBridgeProvider = provider;
}

export async function createBillingSaleForPackOrVoucherInTx(
  params: {
    tenantId: string;
    clientId: string | null;
    itemType: "PACK" | "VOUCHER";
    serviceId: string | null;
    professionalId: string | null;
    description: string;
    listPriceCents: bigint;
    agreedTotalCents: bigint;
    payments: PackBillingPaymentInput[];
    notes: string | null;
    actorUserId: string;
    paidAt: Date;
  },
  tx: Prisma.TransactionClient
): Promise<{
  saleId: string;
  totalPaidAppliedCents: bigint;
  totalCollectedCents: bigint;
} | null> {
  if (!registeredBillingPacksBridgeProvider) return null;
  if (!(await isModuleEnabledInTx(params.tenantId, "BILLING", tx))) return null;
  return registeredBillingPacksBridgeProvider.createPackOrVoucherSaleInTx(
    params,
    tx
  );
}

export async function addBillingPaymentToPackSaleInTx(
  params: {
    tenantId: string;
    saleId: string;
    payments: PackBillingPaymentInput[];
    actorUserId: string;
    paidAt: Date;
  },
  tx: Prisma.TransactionClient
): Promise<{
  addedAppliedCents: bigint;
  addedCollectedCents: bigint;
} | null> {
  if (!registeredBillingPacksBridgeProvider) return null;
  if (!(await isModuleEnabledInTx(params.tenantId, "BILLING", tx))) return null;
  return registeredBillingPacksBridgeProvider.addPaymentToPackSaleInTx(
    params,
    tx
  );
}

// ============================================================================
// CONTRATOS DESACOPLADOS INVENTORY <-> BILLING e INVENTORY <-> AGENDA (Fase 3A)
// ============================================================================

export interface InventorySaleLineInput {
  productId: string;
  quantity: number;
  description: string;
}

export interface InventoryBillingHookProvider {
  deductResaleItemsForSaleInTx(
    params: {
      tenantId: string;
      saleId: string;
      lines: readonly InventorySaleLineInput[];
      actorUserId: string;
    },
    tx: Prisma.TransactionClient
  ): Promise<void>;

  restoreResaleItemsForVoidedSaleInTx(
    params: {
      tenantId: string;
      saleId: string;
      actorUserId: string;
      reason: string;
    },
    tx: Prisma.TransactionClient
  ): Promise<void>;
}

let registeredInventoryBillingHookProvider: InventoryBillingHookProvider | null =
  null;

export function registerInventoryBillingHookProvider(
  provider: InventoryBillingHookProvider | null
): void {
  registeredInventoryBillingHookProvider = provider;
}

export async function deductInventoryForSaleInTx(
  params: {
    tenantId: string;
    saleId: string;
    lines: readonly InventorySaleLineInput[];
    actorUserId: string;
  },
  tx: Prisma.TransactionClient
): Promise<void> {
  if (!registeredInventoryBillingHookProvider || params.lines.length === 0) {
    return;
  }
  if (!(await isModuleEnabledInTx(params.tenantId, "INVENTORY", tx))) return;
  await registeredInventoryBillingHookProvider.deductResaleItemsForSaleInTx(
    params,
    tx
  );
}

export async function restoreInventoryForVoidedSaleInTx(
  params: {
    tenantId: string;
    saleId: string;
    actorUserId: string;
    reason: string;
  },
  tx: Prisma.TransactionClient
): Promise<void> {
  if (!registeredInventoryBillingHookProvider) return;
  if (!(await isModuleEnabledInTx(params.tenantId, "INVENTORY", tx))) return;
  await registeredInventoryBillingHookProvider.restoreResaleItemsForVoidedSaleInTx(
    params,
    tx
  );
}

export interface InventoryAgendaHookProvider {
  consumeUnitItemsForCompletedAppointmentItemInTx(
    params: {
      tenantId: string;
      appointmentItemId: string;
      serviceId: string;
      actorUserId: string;
    },
    tx: Prisma.TransactionClient
  ): Promise<void>;
}

let registeredInventoryAgendaHookProvider: InventoryAgendaHookProvider | null =
  null;

export function registerInventoryAgendaHookProvider(
  provider: InventoryAgendaHookProvider | null
): void {
  registeredInventoryAgendaHookProvider = provider;
}

export async function notifyInventoryAppointmentItemCompletedInTx(
  params: {
    tenantId: string;
    appointmentItemId: string;
    serviceId: string;
    actorUserId: string;
  },
  tx: Prisma.TransactionClient
): Promise<void> {
  if (!registeredInventoryAgendaHookProvider) return;
  if (!(await isModuleEnabledInTx(params.tenantId, "INVENTORY", tx))) return;
  await registeredInventoryAgendaHookProvider.consumeUnitItemsForCompletedAppointmentItemInTx(
    params,
    tx
  );
}
