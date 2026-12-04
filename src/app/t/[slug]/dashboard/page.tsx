import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, CheckCircle2, Clock, Coins, Layers } from "lucide-react";
import { getNavigationModulesForTenant } from "@/core/modules/guards";
import { MODULE_KEYS } from "@/core/modules/registry";
import { requireTenantAccess } from "@/core/tenant/context";
import { formatDateTimeInTenantTz } from "@/shared/lib/date";
import { Badge } from "@/shared/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";
import { ModuleIcon } from "@/shared/ui/module-icon";

export const metadata: Metadata = {
  title: "Inicio",
};

export default async function TenantDashboardPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await requireTenantAccess(slug);
  if (access.role === "PROFESSIONAL") {
    redirect(`/t/${slug}/mi-agenda`);
  }
  const enabledModules = await getNavigationModulesForTenant(
    access.tenant.id,
    access.role
  );
  const nowFormatted = formatDateTimeInTenantTz(
    new Date(),
    access.tenant.timezone
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-primary">
            Espacio de trabajo · Fase 0
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            {access.tenant.name}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Base multi-tenant y modular lista para conectar los módulos de
            negocio a partir de Fase 1.
          </p>
        </div>

        <Badge variant="outline" className="w-fit font-mono text-xs">
          /t/{access.tenant.slug}
        </Badge>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="flex items-center gap-3.5 p-5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
              <Layers className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Módulos activos</p>
              <p className="text-lg font-semibold text-foreground">
                {enabledModules.length} de {MODULE_KEYS.length}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center gap-3.5 p-5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
              <Clock className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">
                Hora local ({access.tenant.timezone})
              </p>
              <p className="truncate font-mono text-sm font-semibold text-foreground">
                {nowFormatted}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center gap-3.5 p-5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
              <Coins className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Moneda base</p>
              <p className="text-lg font-semibold text-foreground">
                {access.tenant.currency}
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Módulos habilitados para esta estética</CardTitle>
          <CardDescription>
            Solo los módulos encendidos y con dependencias satisfechas aparecen
            en tu menú lateral y aceptan acceso a sus rutas.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {enabledModules.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No hay módulos activos configurados para esta estética.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {enabledModules.map((mod) => (
                <Link
                  key={mod.key}
                  href={`/t/${access.tenant.slug}/${mod.routeSlug}`}
                  className="group flex flex-col justify-between rounded-xl border border-border bg-background p-4 transition-colors hover:border-primary/40 hover:bg-card"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent text-accent-foreground">
                        <ModuleIcon name={mod.icon} className="h-4 w-4" />
                      </div>
                      <CheckCircle2 className="h-4 w-4 text-primary" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-foreground">
                        {mod.name}
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        {mod.description}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 flex items-center gap-1 text-xs font-medium text-primary">
                    <span>Abrir espacio del módulo</span>
                    <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </div>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
