import { prisma } from "@/core/db/prisma";
import {
  registerClinicalAlertProvider,
  type ClientClinicalAlertSummary,
  type ClinicalAlertBadge,
  type ClinicalAlertBadgeProvider,
  type ClinicalAlertQueryInput,
} from "@/core/modules/contracts";
import {
  computeConsentStatus,
  extractActiveCriticalFlags,
  getOrCreateClinicalPolicy,
  isHealthReviewStale,
} from "@/modules/clinical-records/service";

/**
 * Implementación batch (sin N+1) del contrato desacoplado ClinicalAlertBadgeProvider.
 */
export const clinicalAlertBadgeProvider: ClinicalAlertBadgeProvider = {
  async getAlertSummariesByClientIds(
    tenantId: string,
    input: ClinicalAlertQueryInput
  ): Promise<Map<string, ClientClinicalAlertSummary>> {
    const uniqueClientIds = Array.from(new Set(input.clientIds));
    const result = new Map<string, ClientClinicalAlertSummary>();
    if (uniqueClientIds.length === 0) return result;

    const now = input.now ?? new Date();
    const requiresConsentSet = input.clientRequiresConsentIds ?? new Set<string>();

    const [policy, profiles, consents] = await Promise.all([
      getOrCreateClinicalPolicy(tenantId),
      prisma.clientClinicalProfile.findMany({
        where: { tenantId, clientId: { in: uniqueClientIds } },
      }),
      prisma.clientConsent.findMany({
        where: {
          tenantId,
          clientId: { in: uniqueClientIds },
          isRevoked: false,
        },
        select: {
          clientId: true,
          isRevoked: true,
          expiresAt: true,
        },
      }),
    ]);

    const profileByClient = new Map(profiles.map((p) => [p.clientId, p]));
    const activeConsentClients = new Set<string>();
    for (const c of consents) {
      if (computeConsentStatus(c, now) === "ACTIVE") {
        activeConsentClients.add(c.clientId);
      }
    }

    for (const clientId of uniqueClientIds) {
      const profile = profileByClient.get(clientId) ?? null;
      const activeFlags = extractActiveCriticalFlags(profile);
      const criticalFlagsCount = activeFlags.length;
      const activeFlagLabels = activeFlags.map((f) => f.shortLabel);
      const needsHealthReview = isHealthReviewStale(
        profile?.lastHealthReviewAt ?? null,
        policy.healthReviewMaxMonths,
        now
      );
      const missingConsent =
        requiresConsentSet.has(clientId) && !activeConsentClients.has(clientId);

      const badges: ClinicalAlertBadge[] = [];
      if (criticalFlagsCount > 0) {
        badges.push({
          code: "CRITICAL_FLAGS",
          label:
            criticalFlagsCount === 1
              ? `Alerta clínica: ${activeFlagLabels[0]}`
              : `${criticalFlagsCount} alertas clínicas`,
          severity: "critical",
        });
      }
      if (needsHealthReview) {
        badges.push({
          code: "HEALTH_REVIEW_DUE",
          label: "Revalidar ficha",
          severity: "warning",
        });
      }
      if (missingConsent) {
        badges.push({
          code: "MISSING_CONSENT",
          label: "Falta consentimiento",
          severity: "warning",
        });
      }

      result.set(clientId, {
        criticalFlagsCount,
        activeFlagLabels,
        needsHealthReview,
        missingConsent,
        badges,
      });
    }

    return result;
  },
};

let initialized = false;

export function ensureClinicalAlertProviderRegistered(): void {
  if (!initialized) {
    registerClinicalAlertProvider(clinicalAlertBadgeProvider);
    initialized = true;
  }
}
