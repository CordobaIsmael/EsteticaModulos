import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, Lock } from "lucide-react";
import { PacksWorkspace } from "@/app/t/[slug]/packs/packs-workspace";
import { ForbiddenError, ModuleDisabledError } from "@/core/errors";
import { getEnabledModulesForTenant, requireModule } from "@/core/modules/guards";
import { isModuleEffectivelyEnabled } from "@/core/modules/registry";
import { requireTenantAccess } from "@/core/tenant/context";
import { ensureBillingProvidersRegistered } from "@/modules/billing/provider";
import { ensurePacksProvidersRegistered } from "@/modules/packs/provider";
import { getPacksWorkspaceData } from "@/modules/packs/service";
import { Button } from "@/shared/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";

export const metadata: Metadata = {
  title: "Packs y Gift Cards",
};

export default async function PacksPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  ensureBillingProvidersRegistered();
  ensurePacksProvidersRegistered();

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
    await requireModule(access.tenant.id, "PACKS");
  } catch (error) {
    if (error instanceof ModuleDisabledError) {
      return (
        <Card className="mx-auto max-w-xl border-amber-200">
          <CardHeader>
            <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-amber-50 text-amber-800">
              <Lock className="h-5 w-5" />
            </div>
            <CardTitle>Módulo Packs y Gift Cards no habilitado</CardTitle>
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

  const [data, modules] = await Promise.all([
    getPacksWorkspaceData({
      tenantId: access.tenant.id,
      actorRole: access.role,
    }),
    getEnabledModulesForTenant(access.tenant.id),
  ]);

  const hasBilling = isModuleEffectivelyEnabled("BILLING", modules.rawEnabled);

  return (
    <PacksWorkspace
      tenantSlug={access.tenant.slug}
      currency={access.tenant.currency}
      actorRole={access.role}
      hasBilling={hasBilling}
      initialData={data}
    />
  );
}
