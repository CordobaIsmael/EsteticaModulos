import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, FileHeart, Lock } from "lucide-react";
import { ConsentTemplatesManager } from "@/app/t/[slug]/clinical-records/consent-templates-manager";
import { ModuleDisabledError } from "@/core/errors";
import { requireModule } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import { listClients } from "@/modules/clients/service";
import { listConsentTemplates } from "@/modules/clinical-records/consents-digital";
import { Button } from "@/shared/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";

export const metadata: Metadata = {
  title: "Historia Clínica",
};

export default async function ClinicalRecordsIndexPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await requireTenantAccess(slug);

  if (access.role === "PROFESSIONAL") {
    redirect(`/t/${slug}/mi-agenda`);
  }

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
        </Card>
      );
    }
    throw error;
  }

  const [clients, templates] = await Promise.all([
    listClients({
      tenantId: access.tenant.id,
      actorRole: access.role,
    }),
    access.role === "OWNER"
      ? listConsentTemplates({ tenantId: access.tenant.id })
      : Promise.resolve([]),
  ]);

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Historias Clínicas
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Seleccioná una clienta para abrir su ficha clínica, alertas de
            salud, evoluciones, fotos privadas y consentimientos.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {clients.map((client) => (
            <Card key={client.id} className="hover:border-primary/40">
              <CardContent className="flex items-center justify-between gap-3 p-4">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
                    <FileHeart className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-foreground">
                      {client.fullName}
                    </p>
                    <p className="truncate font-mono text-xs text-muted-foreground">
                      {client.phone}
                    </p>
                  </div>
                </div>
                <Button asChild size="sm" variant="outline">
                  <Link href={`/t/${slug}/clients/${client.id}/clinical`}>
                    Abrir
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      {access.role === "OWNER" ? (
        <div className="border-t border-border pt-6">
          <ConsentTemplatesManager
            tenantSlug={access.tenant.slug}
            templates={templates}
          />
        </div>
      ) : null}
    </div>
  );
}
