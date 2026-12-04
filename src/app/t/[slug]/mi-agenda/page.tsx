import type { Metadata } from "next";
import { Lock } from "lucide-react";
import { CabinAgendaView } from "@/app/t/[slug]/mi-agenda/cabin-agenda";
import { ModuleDisabledError } from "@/core/errors";
import { getEnabledModulesForTenant, requireModule } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import { getMyCabinAgenda } from "@/modules/agenda/service";
import { ensureClinicalAlertProviderRegistered } from "@/modules/clinical-records/provider";
import { ensurePacksProvidersRegistered } from "@/modules/packs/provider";
import {
  addDaysToDateKey,
  getTenantDateKey,
  tenantDateTimeToUtc,
} from "@/shared/lib/date";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";

export const metadata: Metadata = {
  title: "Mi Agenda (Cabina)",
};

export default async function MyAgendaPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ date?: string }>;
}) {
  ensureClinicalAlertProviderRegistered();
  ensurePacksProvidersRegistered();

  const { slug } = await params;
  const sp = await searchParams;

  const access = await requireTenantAccess(slug);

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
        </Card>
      );
    }
    throw error;
  }

  const todayKey = getTenantDateKey(new Date(), access.tenant.timezone);
  const dateKey =
    sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : todayKey;

  const rangeStartUtc = tenantDateTimeToUtc(
    dateKey,
    "00:00",
    access.tenant.timezone
  );
  const rangeEndUtc = tenantDateTimeToUtc(
    addDaysToDateKey(dateKey, 1),
    "00:00",
    access.tenant.timezone
  );

  const [cabinData, enabledModules] = await Promise.all([
    getMyCabinAgenda({
      tenantId: access.tenant.id,
      timezone: access.tenant.timezone,
      userId: access.user.id,
      rangeStartUtc,
      rangeEndUtc,
    }),
    getEnabledModulesForTenant(access.tenant.id),
  ]);

  return (
    <CabinAgendaView
      tenantSlug={access.tenant.slug}
      dateKey={dateKey}
      professionalName={cabinData.professional?.name ?? null}
      items={cabinData.items}
      hasClinicalRecords={enabledModules.effectiveEnabled.has(
        "CLINICAL_RECORDS"
      )}
    />
  );
}
