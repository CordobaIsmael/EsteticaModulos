import { isModuleEffectivelyEnabled } from "@/core/modules/registry";
import { getEnabledModulesForTenant } from "@/core/modules/guards";

/**
 * Contrato desacoplado entre Agenda y el futuro módulo CLINICAL_RECORDS (Fase 1B).
 * Permite mostrar badges de alertas clínicas en tarjetas de turno sin acoplamiento
 * directo entre módulos.
 */
export interface ClinicalAlertBadge {
  code: string;
  label: string;
  severity: "warning" | "critical";
}

export interface ClinicalAlertBadgeProvider {
  getAlertsByClientIds(
    tenantId: string,
    clientIds: readonly string[]
  ): Promise<Map<string, ClinicalAlertBadge[]>>;
}

let registeredClinicalAlertProvider: ClinicalAlertBadgeProvider | null = null;

export function registerClinicalAlertProvider(
  provider: ClinicalAlertBadgeProvider | null
): void {
  registeredClinicalAlertProvider = provider;
}

export async function getClinicalAlertBadgesForClients(
  tenantId: string,
  clientIds: readonly string[]
): Promise<Map<string, ClinicalAlertBadge[]>> {
  if (!registeredClinicalAlertProvider || clientIds.length === 0) {
    return new Map();
  }

  const { rawEnabled } = await getEnabledModulesForTenant(tenantId);
  if (!isModuleEffectivelyEnabled("CLINICAL_RECORDS", rawEnabled)) {
    return new Map();
  }

  return registeredClinicalAlertProvider.getAlertsByClientIds(
    tenantId,
    clientIds
  );
}
