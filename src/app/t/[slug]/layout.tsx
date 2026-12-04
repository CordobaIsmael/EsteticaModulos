import { notFound, redirect } from "next/navigation";
import { TenantShell } from "@/app/t/[slug]/tenant-shell";
import {
  ForbiddenError,
  TenantInactiveError,
  TenantNotFoundError,
  UnauthorizedError,
} from "@/core/errors";
import {
  getEnabledModulesForTenant,
  getNavigationModulesForTenant,
} from "@/core/modules/guards";
import {
  getLinkedProfessionalForUser,
  getUserAccessibleTenants,
  requireTenantAccess,
} from "@/core/tenant/context";

export default async function TenantLayout({
  params,
  children,
}: {
  params: Promise<{ slug: string }>;
  children: React.ReactNode;
}) {
  const { slug } = await params;

  let access;
  try {
    access = await requireTenantAccess(slug, {
      recordSupportAudit: true,
      auditPath: `/t/${slug}`,
    });
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      redirect("/login");
    }
    if (error instanceof TenantNotFoundError) {
      notFound();
    }
    if (
      error instanceof ForbiddenError ||
      error instanceof TenantInactiveError
    ) {
      redirect("/select-tenant");
    }
    throw error;
  }

  const [modules, enabledStatus, linkedProf, accessibleTenants] =
    await Promise.all([
      getNavigationModulesForTenant(access.tenant.id, access.role),
      getEnabledModulesForTenant(access.tenant.id),
      getLinkedProfessionalForUser(access.tenant.id, access.user.id),
      getUserAccessibleTenants(access.user.id),
    ]);

  const agendaActive = enabledStatus.effectiveEnabled.has("AGENDA");
  const showMyAgendaLink =
    agendaActive && (access.role === "PROFESSIONAL" || Boolean(linkedProf));

  // Para PROFESSIONAL ocultamos módulos pendientes de Fase 1B+ del sidebar para dejar
  // exclusivamente su espacio de cabina limpio.
  const visibleModules =
    access.role === "PROFESSIONAL" ? [] : modules;

  return (
    <TenantShell
      tenant={access.tenant}
      user={access.user}
      role={access.role}
      isSupportMode={access.isSupportMode}
      modules={visibleModules}
      showMyAgendaLink={showMyAgendaLink}
      accessibleTenants={accessibleTenants}
    >
      {children}
    </TenantShell>
  );
}
