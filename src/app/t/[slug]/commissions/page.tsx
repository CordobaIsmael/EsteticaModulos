import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Lock, ShieldAlert } from "lucide-react";
import { CommissionsWorkspace } from "@/app/t/[slug]/commissions/commissions-workspace";
import { ForbiddenError, ModuleDisabledError } from "@/core/errors";
import { requireModule } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import { getCommissionsWorkspaceData } from "@/modules/commissions/service";
import { getTenantDateKey } from "@/shared/lib/date";
import { Button } from "@/shared/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";

export const metadata: Metadata = {
  title: "Comisiones y Liquidaciones",
};

const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export default async function CommissionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    from?: string;
    to?: string;
    professionalId?: string;
  }>;
}) {
  const { slug } = await params;
  const sp = await searchParams;

  let access;
  try {
    access = await requireTenantAccess(slug, { roles: ["OWNER"] });
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return (
        <Card className="mx-auto max-w-xl border-red-200">
          <CardHeader>
            <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-red-50 text-red-700">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <CardTitle>Acceso restringido (403)</CardTitle>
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

  try {
    await requireModule(access.tenant.id, "COMMISSIONS");
  } catch (error) {
    if (error instanceof ModuleDisabledError) {
      return (
        <Card className="mx-auto max-w-xl border-amber-200">
          <CardHeader>
            <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-amber-50 text-amber-800">
              <Lock className="h-5 w-5" />
            </div>
            <CardTitle>Módulo Comisiones no habilitado</CardTitle>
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
  const defaultFrom = `${todayKey.slice(0, 7)}-01`;
  const rawFrom = sp.from && DATE_KEY_REGEX.test(sp.from) ? sp.from : defaultFrom;
  const rawTo = sp.to && DATE_KEY_REGEX.test(sp.to) ? sp.to : todayKey;
  const fromDate = rawFrom <= rawTo ? rawFrom : rawTo;
  const toDate = rawFrom <= rawTo ? rawTo : rawFrom;
  const professionalId = sp.professionalId?.trim() || null;

  const data = await getCommissionsWorkspaceData({
    tenantId: access.tenant.id,
    timezone: access.tenant.timezone,
    actorRole: access.role,
    fromDate,
    toDate,
    professionalId,
  });

  return (
    <CommissionsWorkspace
      tenantSlug={access.tenant.slug}
      currency={access.tenant.currency}
      timezone={access.tenant.timezone}
      todayKey={todayKey}
      fromDate={fromDate}
      toDate={toDate}
      selectedProfessionalId={professionalId}
      data={data}
    />
  );
}
