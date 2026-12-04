import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CheckCircle2, Lock } from "lucide-react";
import { ModuleDisabledError } from "@/core/errors";
import { requireModule } from "@/core/modules/guards";
import { getModuleByRouteSlug } from "@/core/modules/registry";
import { requireTenantAccess } from "@/core/tenant/context";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";
import { ModuleIcon } from "@/shared/ui/module-icon";

export default async function TenantModuleGatePage({
  params,
}: {
  params: Promise<{ slug: string; moduleSlug: string }>;
}) {
  const { slug, moduleSlug } = await params;
  const moduleDef = getModuleByRouteSlug(moduleSlug);

  if (!moduleDef) {
    notFound();
  }

  const access = await requireTenantAccess(slug);

  let disabledError: ModuleDisabledError | null = null;
  try {
    await requireModule(access.tenant.id, moduleDef.key);
  } catch (error) {
    if (error instanceof ModuleDisabledError) {
      disabledError = error;
    } else {
      throw error;
    }
  }

  if (disabledError) {
    return (
      <div className="mx-auto max-w-xl py-8">
        <Card className="border-amber-200">
          <CardHeader>
            <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-amber-50 text-amber-800">
              <Lock className="h-5 w-5" />
            </div>
            <CardTitle>Módulo no habilitado</CardTitle>
            <CardDescription>{disabledError.message}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline" size="sm">
              <Link href={`/t/${access.tenant.slug}/dashboard`}>
                <ArrowLeft className="h-4 w-4" />
                Volver al inicio
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Button asChild variant="ghost" size="sm" className="-ml-2.5">
        <Link href={`/t/${access.tenant.slug}/dashboard`}>
          <ArrowLeft className="h-4 w-4" />
          Volver al inicio
        </Link>
      </Button>

      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                <ModuleIcon name={moduleDef.icon} className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-xl">{moduleDef.name}</CardTitle>
                <p className="font-mono text-xs text-muted-foreground">
                  {moduleDef.key} · /t/{access.tenant.slug}/{moduleDef.routeSlug}
                </p>
              </div>
            </div>
            <Badge variant="accent" className="gap-1">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Habilitado
            </Badge>
          </div>
          <CardDescription className="pt-2">
            {moduleDef.description}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <p>
            La guarda <code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-xs text-foreground">requireModule(tenantId, &quot;{moduleDef.key}&quot;)</code>{" "}
            verificó el acceso activo y todas sus dependencias transitivas para{" "}
            <strong className="text-foreground">{access.tenant.name}</strong>.
          </p>
          <p>
            Las pantallas y lógica de negocio de este módulo se conectarán en
            las próximas fases sobre esta misma ruta.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
