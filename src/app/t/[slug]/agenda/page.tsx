import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, Lock } from "lucide-react";
import { AgendaWorkspace } from "@/app/t/[slug]/agenda/agenda-workspace";
import { ForbiddenError, ModuleDisabledError } from "@/core/errors";
import { getEnabledModulesForTenant, requireModule } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import {
  getOrCreateAgendaPolicy,
  getReceptionAgenda,
  listWaitlist,
} from "@/modules/agenda/service";
import { getCatalogOverview } from "@/modules/catalog/service";
import { listClients } from "@/modules/clients/service";
import { ensureBillingAgendaHookRegistered } from "@/modules/billing/provider";
import { listConsentTemplates } from "@/modules/clinical-records/consents-digital";
import { ensureClinicalAlertProviderRegistered } from "@/modules/clinical-records/provider";
import { ensurePacksProvidersRegistered } from "@/modules/packs/provider";
import {
  addDaysToDateKey,
  getTenantDateKey,
  getWeekDateKeys,
  tenantDateTimeToUtc,
} from "@/shared/lib/date";
import { Button } from "@/shared/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";

export const metadata: Metadata = {
  title: "Agenda",
};

export default async function AgendaPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ date?: string; range?: string; view?: string }>;
}) {
  ensureClinicalAlertProviderRegistered();
  ensureBillingAgendaHookRegistered();
  ensurePacksProvidersRegistered();

  const { slug } = await params;
  const sp = await searchParams;

  let access;
  try {
    access = await requireTenantAccess(slug, {
      roles: ["OWNER", "RECEPTIONIST"],
    });
  } catch (error) {
    if (error instanceof ForbiddenError) {
      redirect(`/t/${slug}/mi-agenda`);
    }
    throw error;
  }

  try {
    await requireModule(access.tenant.id, "AGENDA");
  } catch (error) {
    if (error instanceof ModuleDisabledError) {
      return (
        <Card className="mx-auto max-w-xl border-amber-200">
          <CardHeader>
            <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-amber-50 text-amber-800">
              <Lock className="h-5 w-5" />
            </div>
            <CardTitle>Módulo Agenda no habilitado</CardTitle>
            <CardDescription>{error.message}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline" size="sm">
              <Link href={`/t/${slug}/dashboard`}>
                <ArrowLeft className="h-4 w-4" />
                Volver al inicio
              </Link>
            </Button>
          </CardContent>
        </Card>
      );
    }
    throw error;
  }

  const todayKey = getTenantDateKey(new Date(), access.tenant.timezone);
  const dateKey =
    sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : todayKey;
  const range = sp.range === "week" ? "week" : "day";
  const resourceView =
    sp.view === "room" || sp.view === "equipment" ? sp.view : "professional";

  const weekDates = getWeekDateKeys(dateKey);
  const rangeStartKey = range === "week" ? weekDates[0]! : dateKey;
  const rangeEndExclusiveKey =
    range === "week"
      ? addDaysToDateKey(weekDates[6]!, 1)
      : addDaysToDateKey(dateKey, 1);

  const rangeStartUtc = tenantDateTimeToUtc(
    rangeStartKey,
    "00:00",
    access.tenant.timezone
  );
  const rangeEndUtc = tenantDateTimeToUtc(
    rangeEndExclusiveKey,
    "00:00",
    access.tenant.timezone
  );

  const [appointments, catalog, clients, waitlist, policy, enabledModules] =
    await Promise.all([
      getReceptionAgenda({
        tenantId: access.tenant.id,
        tenantSlug: access.tenant.slug,
        timezone: access.tenant.timezone,
        actorRole: access.role,
        rangeStartUtc,
        rangeEndUtc,
      }),
      getCatalogOverview(access.tenant.id),
      listClients({
        tenantId: access.tenant.id,
        actorRole: access.role,
      }),
      listWaitlist({
        tenantId: access.tenant.id,
        actorRole: access.role,
      }),
      getOrCreateAgendaPolicy(access.tenant.id),
      getEnabledModulesForTenant(access.tenant.id),
    ]);

  const hasClinicalRecords =
    enabledModules.effectiveEnabled.has("CLINICAL_RECORDS");
  const consentTemplates = hasClinicalRecords
    ? await listConsentTemplates({
        tenantId: access.tenant.id,
        onlyActive: true,
      })
    : [];

  return (
    <AgendaWorkspace
      tenantSlug={access.tenant.slug}
      currency={access.tenant.currency}
      role={access.role}
      dateKey={dateKey}
      weekDates={weekDates}
      range={range}
      resourceView={resourceView}
      appointments={appointments}
      catalog={catalog}
      clients={clients}
      waitlist={waitlist}
      hasClinicalRecords={hasClinicalRecords}
      hasBilling={enabledModules.effectiveEnabled.has("BILLING")}
      consentTemplates={consentTemplates.map((t) => ({
        id: t.id,
        title: t.title,
        treatmentCategory: t.treatmentCategory,
      }))}
      policy={{
        depositHoldHours: policy.depositHoldHours,
        cancelWindowHours: policy.cancelWindowHours,
        maxReschedulesWithDeposit: policy.maxReschedulesWithDeposit,
        rescheduleValidityDays: policy.rescheduleValidityDays,
        hideClientContactForProfessionals:
          policy.hideClientContactForProfessionals,
        whatsappReminderTemplate: policy.whatsappReminderTemplate,
      }}
    />
  );
}
