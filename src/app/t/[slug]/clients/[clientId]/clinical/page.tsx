import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Lock, ShieldAlert } from "lucide-react";
import { ClinicalDossierWorkspace } from "@/app/t/[slug]/clients/[clientId]/clinical/clinical-dossier";
import {
  AppError,
  ForbiddenError,
  ModuleDisabledError,
} from "@/core/errors";
import { requireModule } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import {
  getClientClinicalDossier,
  getLastSessionRecordForService,
} from "@/modules/clinical-records/service";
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
  title: "Ficha Clínica",
};

export default async function ClientClinicalPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; clientId: string }>;
  searchParams: Promise<{ appointmentItemId?: string; serviceId?: string }>;
}) {
  const { slug, clientId } = await params;
  const sp = await searchParams;
  const access = await requireTenantAccess(slug);

  try {
    await requireModule(access.tenant.id, "CLINICAL_RECORDS");
  } catch (error) {
    if (error instanceof ModuleDisabledError) {
      return (
        <Card className="mx-auto max-w-xl border-amber-200">
          <CardHeader>
            <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-amber-50 text-amber-800">
              <Lock className="h-5 w-5" />
            </div>
            <CardTitle>Módulo Historia Clínica no habilitado</CardTitle>
            <CardDescription>{error.message}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline" size="sm">
              <Link
                href={
                  access.role === "PROFESSIONAL"
                    ? `/t/${slug}/mi-agenda`
                    : `/t/${slug}/dashboard`
                }
              >
                <ArrowLeft className="h-4 w-4" />
                Volver
              </Link>
            </Button>
          </CardContent>
        </Card>
      );
    }
    throw error;
  }

  const auth = {
    userId: access.user.id,
    role: access.role,
    isSuperAdmin: access.user.isSuperAdmin,
  };

  let dossier;
  try {
    dossier = await getClientClinicalDossier({
      tenantId: access.tenant.id,
      tenantSlug: access.tenant.slug,
      clientId,
      auth,
    });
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
              <Link href={`/t/${slug}/mi-agenda`}>
                <ArrowLeft className="h-4 w-4" />
                Volver a Mi Agenda
              </Link>
            </Button>
          </CardContent>
        </Card>
      );
    }
    if (error instanceof AppError && error.statusCode === 404) {
      notFound();
    }
    throw error;
  }

  const resolvedServiceId = sp.serviceId ?? dossier.services[0]?.id ?? null;
  const initialPreviousSession = resolvedServiceId
    ? await getLastSessionRecordForService({
        tenantId: access.tenant.id,
        clientId,
        serviceId: resolvedServiceId,
        auth,
      })
    : null;

  const todayDateKey = getTenantDateKey(new Date(), access.tenant.timezone);

  return (
    <ClinicalDossierWorkspace
      tenantSlug={access.tenant.slug}
      timezone={access.tenant.timezone}
      role={access.role}
      todayDateKey={todayDateKey}
      dossier={dossier}
      initialAppointmentItemId={sp.appointmentItemId ?? null}
      initialServiceId={resolvedServiceId}
      initialPreviousSession={initialPreviousSession}
    />
  );
}
