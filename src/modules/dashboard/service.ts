import type { ModuleKey, Role } from "@prisma/client";
import { prisma } from "@/core/db/prisma";
import { getClinicalAlertBadgesForClients } from "@/core/modules/contracts";
import { getEnabledModulesForTenant } from "@/core/modules/guards";
import { MODULE_REGISTRY } from "@/core/modules/registry";
import { isRealCashflowMethod } from "@/modules/billing/constants";
import { ensureClinicalAlertProviderRegistered } from "@/modules/clinical-records/provider";
import { previewCommissions } from "@/modules/commissions/service";
import { getInventoryAlerts } from "@/modules/inventory/service";
import {
  getBirthdayClientsRadar,
  getInactiveClientsRadar,
  getOrCreateRetentionPolicy,
  getTouchupClientsRadar,
} from "@/modules/retention/service";
import {
  addDaysToDateKey,
  getTenantDateKey,
  tenantDateTimeToUtc,
} from "@/shared/lib/date";
import { bigintCentsToSafeNumber } from "@/shared/lib/money";

export interface DashboardAgendaWidget {
  todayDateKey: string;
  totalToday: number;
  confirmedCount: number;
  pendingDepositCount: number;
  completedCount: number;
  expiredDepositsCount: number;
  waitlistCount: number;
}

export interface DashboardBillingWidget {
  isOpen: boolean;
  openedAtIso: string | null;
  todayRealCollectedCents: number;
  todayExpensesCents: number;
  todayPaymentsCount: number;
}

export interface DashboardInventoryWidget {
  resaleOutOfStock: number;
  resaleLowStock: number;
  cabinOutOfStock: number;
  cabinLowStock: number;
  totalAlerts: number;
  topAlerts: Array<{
    id: string;
    name: string;
    kind: "RESALE" | "CABIN_BULK" | "CABIN_UNIT";
    currentStock: number;
    minStock: number;
    severity: "OUT_OF_STOCK" | "LOW_STOCK";
  }>;
}

export interface DashboardRetentionWidget {
  birthdaysThisWeekCount: number;
  birthdaysTodayCount: number;
  birthdaysTodayNames: string[];
  touchupsPendingCount: number;
  inactiveClientsCount: number;
}

export interface DashboardPacksWidget {
  expiringSoonCount: number;
  withBalanceDueCount: number;
  totalBalanceDueCents: number;
}

export interface DashboardClinicalWidget {
  todayMissingConsentCount: number;
  todayCriticalFlagsCount: number;
}

export interface DashboardCommissionsWidget {
  monthStartDateKey: string;
  todayDateKey: string;
  monthPendingCommissionCents: number;
  monthPendingItemsCount: number;
  unbilledCompletedCount: number;
}

export interface ExecutiveDashboardData {
  todayDateKey: string;
  enabledModuleKeys: ModuleKey[];
  agenda: DashboardAgendaWidget | null;
  billing: DashboardBillingWidget | null;
  inventory: DashboardInventoryWidget | null;
  retention: DashboardRetentionWidget | null;
  packs: DashboardPacksWidget | null;
  clinical: DashboardClinicalWidget | null;
  commissions: DashboardCommissionsWidget | null;
}

export async function getExecutiveDashboardData(params: {
  tenantId: string;
  timezone: string;
  actorRole: Role;
  now?: Date;
}): Promise<ExecutiveDashboardData> {
  const now = params.now ?? new Date();
  const todayDateKey = getTenantDateKey(now, params.timezone);
  const dayStartUtc = tenantDateTimeToUtc(todayDateKey, "00:00", params.timezone);
  const dayEndUtc = tenantDateTimeToUtc(
    addDaysToDateKey(todayDateKey, 1),
    "00:00",
    params.timezone
  );

  const { effectiveEnabled } = await getEnabledModulesForTenant(params.tenantId);
  const effectiveSet = new Set<ModuleKey>(effectiveEnabled);

  const canView = (key: ModuleKey): boolean =>
    effectiveSet.has(key) &&
    MODULE_REGISTRY[key].allowedRoles.includes(params.actorRole);

  const showAgenda = canView("AGENDA");
  const showBilling = canView("BILLING");
  const showInventory = canView("INVENTORY");
  const showRetention = canView("RETENTION");
  const showPacks = canView("PACKS");
  const showClinical = canView("CLINICAL_RECORDS") && showAgenda;
  const showCommissions = canView("COMMISSIONS") && params.actorRole === "OWNER";

  const monthStartDateKey = `${todayDateKey.slice(0, 7)}-01`;

  const [agendaRes, billingRes, inventoryRes, retentionRes, packsRes, clinicalRes, commissionsRes] =
    await Promise.all([
      // 1) AGENDA
      showAgenda
        ? (async (): Promise<DashboardAgendaWidget> => {
            const [todayAppts, expiredDepositsCount, waitlistCount] =
              await Promise.all([
                prisma.appointment.findMany({
                  where: {
                    tenantId: params.tenantId,
                    startsAt: { gte: dayStartUtc, lt: dayEndUtc },
                    status: {
                      notIn: ["CANCELLED_IN_TIME", "CANCELLED_LATE", "NO_SHOW"],
                    },
                  },
                  select: { status: true },
                }),
                prisma.appointment.count({
                  where: {
                    tenantId: params.tenantId,
                    status: "PENDING_DEPOSIT",
                    depositStatus: "PENDING",
                    depositExpiresAt: { lt: now },
                  },
                }),
                prisma.waitlistEntry.count({
                  where: {
                    tenantId: params.tenantId,
                    status: "WAITING",
                  },
                }),
              ]);

            let confirmedCount = 0;
            let pendingDepositCount = 0;
            let completedCount = 0;
            for (const a of todayAppts) {
              if (a.status === "PENDING_DEPOSIT") pendingDepositCount++;
              else if (a.status === "COMPLETED") completedCount++;
              else confirmedCount++;
            }

            return {
              todayDateKey,
              totalToday: todayAppts.length,
              confirmedCount,
              pendingDepositCount,
              completedCount,
              expiredDepositsCount,
              waitlistCount,
            };
          })()
        : Promise.resolve(null),

      // 2) BILLING
      showBilling
        ? (async (): Promise<DashboardBillingWidget> => {
            const [openSession, todayPayments, todayExpenses] =
              await Promise.all([
                prisma.cashRegisterSession.findFirst({
                  where: { tenantId: params.tenantId, status: "OPEN" },
                  select: { id: true, openedAt: true },
                }),
                prisma.payment.findMany({
                  where: {
                    tenantId: params.tenantId,
                    voidedAt: null,
                    paidAt: { gte: dayStartUtc, lt: dayEndUtc },
                  },
                  select: { paymentMethod: true, collectedAmountCents: true },
                }),
                prisma.expense.findMany({
                  where: {
                    tenantId: params.tenantId,
                    voidedAt: null,
                    spentAt: { gte: dayStartUtc, lt: dayEndUtc },
                  },
                  select: { amountCents: true },
                }),
              ]);

            let collectedCents = 0n;
            let realPaymentsCount = 0;
            for (const p of todayPayments) {
              if (isRealCashflowMethod(p.paymentMethod)) {
                collectedCents += p.collectedAmountCents;
                realPaymentsCount++;
              }
            }

            let expensesCents = 0n;
            for (const e of todayExpenses) {
              expensesCents += e.amountCents;
            }

            return {
              isOpen: Boolean(openSession),
              openedAtIso: openSession?.openedAt.toISOString() ?? null,
              todayRealCollectedCents: bigintCentsToSafeNumber(collectedCents),
              todayExpensesCents: bigintCentsToSafeNumber(expensesCents),
              todayPaymentsCount: realPaymentsCount,
            };
          })()
        : Promise.resolve(null),

      // 3) INVENTORY
      showInventory
        ? (async (): Promise<DashboardInventoryWidget> => {
            const alerts = await getInventoryAlerts({
              tenantId: params.tenantId,
              actorRole: params.actorRole,
            });
            const resaleOutOfStock = alerts.resaleAlerts.filter(
              (a) => a.severity === "OUT_OF_STOCK"
            ).length;
            const resaleLowStock = alerts.resaleAlerts.filter(
              (a) => a.severity === "LOW_STOCK"
            ).length;
            const cabinOutOfStock = alerts.cabinAlerts.filter(
              (a) => a.severity === "OUT_OF_STOCK"
            ).length;
            const cabinLowStock = alerts.cabinAlerts.filter(
              (a) => a.severity === "LOW_STOCK"
            ).length;

            const combined = [...alerts.resaleAlerts, ...alerts.cabinAlerts]
              .filter(
                (a): a is typeof a & { severity: "OUT_OF_STOCK" | "LOW_STOCK" } =>
                  a.severity === "OUT_OF_STOCK" || a.severity === "LOW_STOCK"
              )
              .sort((a, b) => {
                if (a.severity !== b.severity) {
                  return a.severity === "OUT_OF_STOCK" ? -1 : 1;
                }
                return a.currentStock - b.currentStock;
              })
              .slice(0, 4)
              .map((a) => ({
                id: a.id,
                name: a.name,
                kind: a.kind,
                currentStock: a.currentStock,
                minStock: a.minStock,
                severity: a.severity,
              }));

            return {
              resaleOutOfStock,
              resaleLowStock,
              cabinOutOfStock,
              cabinLowStock,
              totalAlerts: alerts.outOfStockCount + alerts.lowStockCount,
              topAlerts: combined,
            };
          })()
        : Promise.resolve(null),

      // 4) RETENTION
      showRetention
        ? (async (): Promise<DashboardRetentionWidget> => {
            await getOrCreateRetentionPolicy(params.tenantId);
            const [birthdays, touchups, inactive] = await Promise.all([
              getBirthdayClientsRadar({
                tenantId: params.tenantId,
                actorRole: params.actorRole,
                timezone: params.timezone,
                now,
              }),
              getTouchupClientsRadar({
                tenantId: params.tenantId,
                actorRole: params.actorRole,
                timezone: params.timezone,
                now,
              }),
              getInactiveClientsRadar({
                tenantId: params.tenantId,
                actorRole: params.actorRole,
                timezone: params.timezone,
                now,
              }),
            ]);

            const todayBirthdays = birthdays.filter((b) => b.isToday);
            return {
              birthdaysThisWeekCount: birthdays.length,
              birthdaysTodayCount: todayBirthdays.length,
              birthdaysTodayNames: todayBirthdays.map((b) => b.clientName),
              touchupsPendingCount: touchups.length,
              inactiveClientsCount: inactive.length,
            };
          })()
        : Promise.resolve(null),

      // 5) PACKS
      showPacks
        ? (async (): Promise<DashboardPacksWidget> => {
            const in15Days = new Date(now.getTime() + 15 * 24 * 60 * 60_000);
            const activePacks = await prisma.clientPack.findMany({
              where: {
                tenantId: params.tenantId,
                status: "ACTIVE",
              },
              select: {
                expiresAt: true,
                agreedTotalCents: true,
                paidCents: true,
                totalSessions: true,
                usedSessions: true,
              },
            });

            let expiringSoonCount = 0;
            let withBalanceDueCount = 0;
            let totalBalanceDueCents = 0n;

            for (const pack of activePacks) {
              const remainingSessions = pack.totalSessions - pack.usedSessions;
              if (
                remainingSessions > 0 &&
                pack.expiresAt &&
                pack.expiresAt >= now &&
                pack.expiresAt <= in15Days
              ) {
                expiringSoonCount++;
              }
              if (pack.paidCents < pack.agreedTotalCents) {
                withBalanceDueCount++;
                totalBalanceDueCents += pack.agreedTotalCents - pack.paidCents;
              }
            }

            return {
              expiringSoonCount,
              withBalanceDueCount,
              totalBalanceDueCents: bigintCentsToSafeNumber(totalBalanceDueCents),
            };
          })()
        : Promise.resolve(null),

      // 6) CLINICAL_RECORDS (consentimientos faltantes y alertas críticas en turnos de hoy)
      showClinical
        ? (async (): Promise<DashboardClinicalWidget> => {
            ensureClinicalAlertProviderRegistered();
            const todayAppts = await prisma.appointment.findMany({
              where: {
                tenantId: params.tenantId,
                startsAt: { gte: dayStartUtc, lt: dayEndUtc },
                status: {
                  notIn: ["CANCELLED_IN_TIME", "CANCELLED_LATE", "NO_SHOW"],
                },
              },
              select: {
                clientId: true,
                items: {
                  where: { itemStatus: { not: "CANCELLED" } },
                  select: { service: { select: { requiresConsent: true } } },
                },
              },
            });

            if (todayAppts.length === 0) {
              return { todayMissingConsentCount: 0, todayCriticalFlagsCount: 0 };
            }

            const clientIds = Array.from(
              new Set(todayAppts.map((a) => a.clientId))
            );
            const requiresConsentClientIds = new Set(
              todayAppts
                .filter((a) => a.items.some((i) => i.service.requiresConsent))
                .map((a) => a.clientId)
            );

            const badgesByClient = await getClinicalAlertBadgesForClients(
              params.tenantId,
              clientIds,
              {
                clientRequiresConsentIds: requiresConsentClientIds,
                now,
              }
            );

            let todayMissingConsentCount = 0;
            let todayCriticalFlagsCount = 0;
            for (const appt of todayAppts) {
              const badges = badgesByClient.get(appt.clientId) ?? [];
              if (
                badges.some(
                  (b) =>
                    b.code === "CONSENT_MISSING" || b.code === "CONSENT_EXPIRED"
                )
              ) {
                todayMissingConsentCount++;
              }
              if (badges.some((b) => b.code === "CRITICAL_FLAGS")) {
                todayCriticalFlagsCount++;
              }
            }

            return { todayMissingConsentCount, todayCriticalFlagsCount };
          })()
        : Promise.resolve(null),

      // 7) COMMISSIONS (solo OWNER)
      showCommissions
        ? (async (): Promise<DashboardCommissionsWidget> => {
            const preview = await previewCommissions({
              tenantId: params.tenantId,
              timezone: params.timezone,
              actorRole: params.actorRole,
              input: {
                fromDate: monthStartDateKey,
                toDate: todayDateKey,
                professionalId: null,
              },
            });
            return {
              monthStartDateKey,
              todayDateKey,
              monthPendingCommissionCents: preview.totalCommissionCents,
              monthPendingItemsCount: preview.totalItemsCount,
              unbilledCompletedCount: preview.unbilledCompletedItems.length,
            };
          })()
        : Promise.resolve(null),
    ]);

  return {
    todayDateKey,
    enabledModuleKeys: Array.from(effectiveEnabled),
    agenda: agendaRes,
    billing: billingRes,
    inventory: inventoryRes,
    retention: retentionRes,
    packs: packsRes,
    clinical: clinicalRes,
    commissions: commissionsRes,
  };
}
