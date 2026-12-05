import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, Lock } from "lucide-react";
import { RetentionWorkspace } from "@/app/t/[slug]/retention/retention-workspace";
import { ForbiddenError, ModuleDisabledError } from "@/core/errors";
import { requireModule } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import { getRetentionWorkspaceData } from "@/modules/retention/service";
import { Button } from "@/shared/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";

export const metadata: Metadata = {
  title: "Retención y Seguimiento",
};

export default async function RetentionPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ days?: string }>;
}) {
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
    await requireModule(access.tenant.id, "RETENTION");
  } catch (error) {
    if (error instanceof ModuleDisabledError) {
      return (
        <Card className="mx-auto max-w-xl border-amber-200">
          <CardHeader>
            <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-amber-50 text-amber-800">
              <Lock className="h-5 w-5" />
            </div>
            <CardTitle>Módulo Retención no habilitado</CardTitle>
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

  const parsedDays = sp.days ? Number(sp.days) : undefined;
  const minInactiveDays =
    parsedDays && Number.isInteger(parsedDays) && parsedDays >= 7 && parsedDays <= 365
      ? parsedDays
      : undefined;

  const data = await getRetentionWorkspaceData({
    tenantId: access.tenant.id,
    timezone: access.tenant.timezone,
    actorRole: access.role,
    minInactiveDays,
  });

  return (
    <RetentionWorkspace
      tenantSlug={access.tenant.slug}
      timezone={access.tenant.timezone}
      actorRole={access.role}
      activeMinDays={minInactiveDays ?? data.policy.inactiveWarningDays}
      data={data}
    />
  );
}
