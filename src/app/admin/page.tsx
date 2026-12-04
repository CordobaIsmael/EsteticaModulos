import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Building2, Settings2 } from "lucide-react";
import { CreateTenantForm } from "@/app/admin/create-tenant-form";
import { prisma } from "@/core/db/prisma";
import { getAllModuleDefinitions } from "@/core/modules/registry";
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
  title: "Panel Super Admin",
};

export default async function AdminDashboardPage() {
  const modules = getAllModuleDefinitions();

  const tenants = await prisma.tenant.findMany({
    include: {
      memberships: {
        where: { role: "OWNER", isActive: true },
        include: {
          user: {
            select: { name: true, email: true },
          },
        },
      },
      modules: {
        where: { enabled: true },
        select: { moduleKey: true },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          Gestión de Estéticas (Tenants)
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Alta de centros de estética, asignación de dueños y activación modular.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Nueva estética</CardTitle>
          <CardDescription>
            Creá un tenant aislado, asignale su dueño (OWNER) y definí los módulos
            habilitados de entrada.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CreateTenantForm modules={modules} />
        </CardContent>
      </Card>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-foreground">
            Estéticas registradas ({tenants.length})
          </h2>
        </div>

        <div className="grid gap-4">
          {tenants.map((tenant) => (
            <Card key={tenant.id}>
              <CardContent className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Building2 className="h-4 w-4 text-primary" />
                    <span className="font-semibold text-foreground">
                      {tenant.name}
                    </span>
                    <Badge variant={tenant.isActive ? "accent" : "destructive"}>
                      {tenant.isActive ? "Activa" : "Inactiva"}
                    </Badge>
                    <Badge variant="outline">
                      {tenant.modules.length}/{modules.length} módulos
                    </Badge>
                  </div>

                  <p className="font-mono text-xs text-muted-foreground">
                    /t/{tenant.slug} · {tenant.currency} · {tenant.timezone}
                  </p>

                  <p className="text-xs text-muted-foreground">
                    Dueño(s):{" "}
                    {tenant.memberships.length > 0
                      ? tenant.memberships
                          .map((m) => `${m.user.name} (${m.user.email})`)
                          .join(", ")
                      : "Sin dueño asignado"}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/admin/tenants/${tenant.id}`}>
                      <Settings2 className="h-4 w-4" />
                      Configurar módulos
                    </Link>
                  </Button>
                  {tenant.isActive ? (
                    <Button asChild size="sm">
                      <Link href={`/t/${tenant.slug}/dashboard`}>
                        Modo soporte
                        <ArrowUpRight className="h-4 w-4" />
                      </Link>
                    </Button>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}
