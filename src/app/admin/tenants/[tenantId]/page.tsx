import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ModuleKey } from "@prisma/client";
import { ArrowLeft, ArrowUpRight, History } from "lucide-react";
import { ModuleToggleList } from "@/app/admin/tenants/[tenantId]/module-toggle-list";
import {
  TenantOwnerForm,
  TenantStatusToggleButton,
} from "@/app/admin/tenants/[tenantId]/tenant-owner-form";
import { prisma } from "@/core/db/prisma";
import {
  getAllModuleDefinitions,
  validateModuleDisable,
  validateModuleEnable,
} from "@/core/modules/registry";
import { formatDateTimeInTenantTz } from "@/shared/lib/date";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";

export const metadata: Metadata = {
  title: "Configurar estética",
};

export default async function AdminTenantDetailPage({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  const { tenantId } = await params;

  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    include: {
      modules: true,
      memberships: {
        include: {
          user: {
            select: { id: true, name: true, email: true, isActive: true },
          },
        },
        orderBy: { createdAt: "asc" },
      },
      auditLogs: {
        include: {
          user: { select: { name: true, email: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 12,
      },
    },
  });

  if (!tenant) {
    notFound();
  }

  const enabledSet = new Set<ModuleKey>(
    tenant.modules.filter((m) => m.enabled).map((m) => m.moduleKey)
  );

  const moduleItems = getAllModuleDefinitions().map((def) => {
    const enabled = enabledSet.has(def.key);
    const enableCheck = validateModuleEnable(def.key, enabledSet);
    const disableCheck = validateModuleDisable(def.key, enabledSet);

    return {
      ...def,
      enabled,
      missingDependencies: enableCheck.ok
        ? []
        : enableCheck.missingDependencies,
      activeDependents: disableCheck.ok ? [] : disableCheck.activeDependents,
    };
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <Button asChild variant="ghost" size="sm" className="-ml-2.5">
            <Link href="/admin">
              <ArrowLeft className="h-4 w-4" />
              Volver a estéticas
            </Link>
          </Button>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              {tenant.name}
            </h1>
            <Badge variant={tenant.isActive ? "accent" : "destructive"}>
              {tenant.isActive ? "Activa" : "Inactiva"}
            </Badge>
          </div>
          <p className="font-mono text-xs text-muted-foreground">
            /t/{tenant.slug} · {tenant.currency} · {tenant.timezone}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <TenantStatusToggleButton
            tenantId={tenant.id}
            isActive={tenant.isActive}
          />
          {tenant.isActive ? (
            <Button asChild size="sm">
              <Link href={`/t/${tenant.slug}/dashboard`}>
                Entrar en Modo Soporte
                <ArrowUpRight className="h-4 w-4" />
              </Link>
            </Button>
          ) : null}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Módulos habilitados ({enabledSet.size}/{moduleItems.length})</CardTitle>
          <CardDescription>
            El backend bloquea estrictamente activar módulos sin dependencias
            activas o apagar módulos requeridos por otros módulos encendidos.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ModuleToggleList
            tenantId={tenant.id}
            tenantSlug={tenant.slug}
            items={moduleItems}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Membresías y dueños</CardTitle>
          <CardDescription>
            Usuarios vinculados a esta estética y alta rápida de dueño (OWNER).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-2">
            {tenant.memberships.map((m) => (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3.5 py-2.5 text-sm"
              >
                <div>
                  <span className="font-medium text-foreground">
                    {m.user.name}
                  </span>
                  <span className="ml-2 text-xs text-muted-foreground">
                    {m.user.email}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="outline">{m.role}</Badge>
                  <Badge
                    variant={
                      m.isActive && m.user.isActive ? "accent" : "destructive"
                    }
                  >
                    {m.isActive && m.user.isActive ? "Activo" : "Revocado"}
                  </Badge>
                </div>
              </div>
            ))}
          </div>

          <div className="border-t border-border pt-4">
            <TenantOwnerForm tenantId={tenant.id} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-primary" />
            <CardTitle>Auditoría reciente (AuditLog)</CardTitle>
          </div>
          <CardDescription>
            Últimos 12 eventos registrados sobre esta estética.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {tenant.auditLogs.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Sin eventos registrados todavía.
            </p>
          ) : (
            <div className="space-y-2">
              {tenant.auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-background px-3 py-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary" className="font-mono text-[11px]">
                      {log.action}
                    </Badge>
                    <span className="text-muted-foreground">
                      {log.entity}
                      {log.user ? ` · por ${log.user.email}` : ""}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {formatDateTimeInTenantTz(log.createdAt, tenant.timezone)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
