import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, Lock } from "lucide-react";
import { InventoryWorkspace } from "@/app/t/[slug]/inventory/inventory-workspace";
import { ForbiddenError, ModuleDisabledError } from "@/core/errors";
import { requireModule } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import { ensureInventoryProvidersRegistered } from "@/modules/inventory/provider";
import { getInventoryWorkspaceData } from "@/modules/inventory/service";
import { Button } from "@/shared/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";

export const metadata: Metadata = {
  title: "Stock e Insumos",
};

export default async function InventoryPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  ensureInventoryProvidersRegistered();
  const { slug } = await params;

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
    await requireModule(access.tenant.id, "INVENTORY");
  } catch (error) {
    if (error instanceof ModuleDisabledError) {
      return (
        <Card className="mx-auto max-w-xl border-amber-200">
          <CardHeader>
            <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-amber-50 text-amber-800">
              <Lock className="h-5 w-5" />
            </div>
            <CardTitle>Módulo Stock e Insumos no habilitado</CardTitle>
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

  const data = await getInventoryWorkspaceData({
    tenantId: access.tenant.id,
    actorRole: access.role,
  });

  return (
    <InventoryWorkspace
      tenantSlug={access.tenant.slug}
      currency={access.tenant.currency}
      timezone={access.tenant.timezone}
      actorRole={access.role}
      data={data}
    />
  );
}
