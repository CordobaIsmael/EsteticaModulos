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
