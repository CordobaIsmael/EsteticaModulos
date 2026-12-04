import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, Building2, LogOut, Shield } from "lucide-react";
import { logoutAction } from "@/app/actions/auth";
import { getCurrentSession } from "@/core/auth/session";
import { getUserAccessibleTenants } from "@/core/tenant/context";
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
  title: "Seleccionar estética",
};

const ROLE_LABELS = {
  OWNER: "Dueño/a",
  RECEPTIONIST: "Recepción",
  PROFESSIONAL: "Profesional",
} as const;

export default async function SelectTenantPage() {
  const session = await getCurrentSession();
  if (!session) {
    redirect("/login");
  }

  const tenants = await getUserAccessibleTenants(session.user.id);

  if (tenants.length === 0 && !session.user.isSuperAdmin) {
    redirect("/no-access");
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col justify-center px-4 py-10">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Elegí tu estética
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Hola, {session.user.name}. Seleccioná el espacio de trabajo al que querés ingresar.
          </p>
        </div>

        <form action={logoutAction}>
          <Button type="submit" variant="outline" size="sm">
            <LogOut className="h-4 w-4" />
            Salir
          </Button>
        </form>
      </div>

      <div className="space-y-3">
        {tenants.map((tenant) => (
          <Link
            key={tenant.id}
            href={`/t/${tenant.slug}/${tenant.role === "PROFESSIONAL" ? "mi-agenda" : "dashboard"}`}
            className="block transition-transform hover:-translate-y-0.5"
          >
            <Card className="hover:border-primary/40">
              <CardContent className="flex items-center justify-between gap-4 p-5">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
                    <Building2 className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">
                        {tenant.name}
                      </span>
                      <Badge variant="accent">{ROLE_LABELS[tenant.role]}</Badge>
                    </div>
                    <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                      /t/{tenant.slug} · {tenant.currency} · {tenant.timezone}
                    </p>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              </CardContent>
            </Card>
          </Link>
        ))}

        {session.user.isSuperAdmin ? (
          <Card className="border-primary/25 bg-accent/40">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-primary" />
                <CardTitle className="text-sm">Panel Super Admin</CardTitle>
              </div>
              <CardDescription>
                Creá nuevas estéticas, asigná dueños o configurá módulos habilitados.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild size="sm">
                <Link href="/admin">
                  Ir a /admin
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
            </CardContent>
          </Card>
        ) : null}
      </div>
    </main>
  );
}
