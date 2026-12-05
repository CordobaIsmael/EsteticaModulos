import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, Lock } from "lucide-react";
import { BillingWorkspace } from "@/app/t/[slug]/billing/billing-workspace";
import { ForbiddenError, ModuleDisabledError } from "@/core/errors";
import { getEnabledModulesForTenant, requireModule } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import { ensureBillingAgendaHookRegistered } from "@/modules/billing/provider";
import {
  getBillingRangeReport,
  getBillingWorkspaceData,
} from "@/modules/billing/service";
import { ensureInventoryProvidersRegistered } from "@/modules/inventory/provider";
import {
  listResaleProductsForPos,
  type ResaleProductPosDTO,
} from "@/modules/inventory/service";
import { ensurePacksProvidersRegistered } from "@/modules/packs/provider";
import {
  getActiveClientPacksMap,
  type ClientPackSummaryDTO,
} from "@/modules/packs/service";
import {
  addDaysToDateKey,
  getTenantDateKey,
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
  title: "Caja y Facturación",
};

export default async function BillingPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ appointmentId?: string }>;
}) {
  ensureBillingAgendaHookRegistered();
  ensurePacksProvidersRegistered();
  ensureInventoryProvidersRegistered();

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
    await requireModule(access.tenant.id, "BILLING");
  } catch (error) {
    if (error instanceof ModuleDisabledError) {
      return (
        <Card className="mx-auto max-w-xl border-amber-200">
          <CardHeader>
            <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-amber-50 text-amber-800">
              <Lock className="h-5 w-5" />
            </div>
            <CardTitle>Módulo Caja y Facturación no habilitado</CardTitle>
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

  const [data, enabledModules] = await Promise.all([
    getBillingWorkspaceData({
      tenantId: access.tenant.id,
      tenantSlug: access.tenant.slug,
      actorRole: access.role,
    }),
    getEnabledModulesForTenant(access.tenant.id),
  ]);

  const hasPacks = enabledModules.effectiveEnabled.has("PACKS");
  const hasInventory = enabledModules.effectiveEnabled.has("INVENTORY");
  const activePacksByClient: Record<string, ClientPackSummaryDTO[]> = {};
  if (hasPacks && data.pendingAppointments.length > 0) {
    const apptClientIds = Array.from(
      new Set(data.pendingAppointments.map((a) => a.clientId))
    );
    const map = await getActiveClientPacksMap(access.tenant.id, apptClientIds);
    for (const [k, v] of map.entries()) {
      activePacksByClient[k] = v;
    }
  }

  const resaleProducts: ResaleProductPosDTO[] = hasInventory
    ? await listResaleProductsForPos(access.tenant.id)
    : [];

  let ownerReports = null;
  if (access.role === "OWNER") {
    const todayKey = getTenantDateKey(new Date(), access.tenant.timezone);
    const tomorrowStart = tenantDateTimeToUtc(
      addDaysToDateKey(todayKey, 1),
      "00:00",
      access.tenant.timezone
    );
    const todayStart = tenantDateTimeToUtc(
      todayKey,
      "00:00",
      access.tenant.timezone
    );
    const weekStart = tenantDateTimeToUtc(
      addDaysToDateKey(todayKey, -6),
      "00:00",
      access.tenant.timezone
    );
    const monthStart = tenantDateTimeToUtc(
      addDaysToDateKey(todayKey, -29),
      "00:00",
      access.tenant.timezone
    );

    const [today, week, month] = await Promise.all([
      getBillingRangeReport({
        tenantId: access.tenant.id,
        actorRole: access.role,
        rangeStartUtc: todayStart,
        rangeEndUtc: tomorrowStart,
      }),
      getBillingRangeReport({
        tenantId: access.tenant.id,
        actorRole: access.role,
        rangeStartUtc: weekStart,
        rangeEndUtc: tomorrowStart,
      }),
      getBillingRangeReport({
        tenantId: access.tenant.id,
        actorRole: access.role,
        rangeStartUtc: monthStart,
        rangeEndUtc: tomorrowStart,
      }),
    ]);
    ownerReports = { today, week, month };
  }

  return (
    <BillingWorkspace
      tenantSlug={access.tenant.slug}
      timezone={access.tenant.timezone}
      currency={access.tenant.currency}
      role={access.role}
      data={data}
      initialAppointmentId={sp.appointmentId ?? null}
      ownerReports={ownerReports}
      hasPacks={hasPacks}
      activePacksByClient={activePacksByClient}
      hasInventory={hasInventory}
      resaleProducts={resaleProducts}
    />
  );
}
