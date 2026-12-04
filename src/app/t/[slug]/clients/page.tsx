import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, Lock } from "lucide-react";
import { ClientsDirectory } from "@/app/t/[slug]/clients/clients-directory";
import { ForbiddenError, ModuleDisabledError } from "@/core/errors";
import { getEnabledModulesForTenant, requireModule } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import { getClientWalletBalancesMap } from "@/modules/billing/service";
import { listClients } from "@/modules/clients/service";
import {
  getActiveClientPacksMap,
  type ClientPackSummaryDTO,
} from "@/modules/packs/service";
import { Button } from "@/shared/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";

export const metadata: Metadata = {
  title: "Clientes",
};

export default async function ClientsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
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
    await requireModule(access.tenant.id, "CLIENTS");
  } catch (error) {
    if (error instanceof ModuleDisabledError) {
      return (
        <Card className="mx-auto max-w-xl border-amber-200">
          <CardHeader>
            <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-amber-50 text-amber-800">
              <Lock className="h-5 w-5" />
            </div>
            <CardTitle>Módulo Clientes no habilitado</CardTitle>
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

  const [clients, enabledModules] = await Promise.all([
    listClients({
      tenantId: access.tenant.id,
      actorRole: access.role,
    }),
    getEnabledModulesForTenant(access.tenant.id),
  ]);

  const hasBilling = enabledModules.effectiveEnabled.has("BILLING");
  const hasPacks = enabledModules.effectiveEnabled.has("PACKS");
  const walletBalances: Record<string, number> = {};
  const activePacksByClient: Record<string, ClientPackSummaryDTO[]> = {};

  if (clients.length > 0) {
    const clientIds = clients.map((c) => c.id);
    const [walletMap, packsMap] = await Promise.all([
      hasBilling
        ? getClientWalletBalancesMap(access.tenant.id, clientIds)
        : Promise.resolve(new Map<string, number>()),
      hasPacks
        ? getActiveClientPacksMap(access.tenant.id, clientIds)
        : Promise.resolve(new Map<string, ClientPackSummaryDTO[]>()),
    ]);
    for (const [k, v] of walletMap.entries()) {
      walletBalances[k] = v;
    }
    for (const [k, v] of packsMap.entries()) {
      activePacksByClient[k] = v;
    }
  }

  return (
    <ClientsDirectory
      tenantSlug={access.tenant.slug}
      currency={access.tenant.currency}
      timezone={access.tenant.timezone}
      role={access.role}
      clients={clients}
      hasClinicalRecords={enabledModules.effectiveEnabled.has(
        "CLINICAL_RECORDS"
      )}
      hasBilling={hasBilling}
      hasPacks={hasPacks}
      walletBalances={walletBalances}
      activePacksByClient={activePacksByClient}
    />
  );
}
