import { notFound, redirect } from "next/navigation";
import { TenantShell } from "@/app/t/[slug]/tenant-shell";
import {
  ForbiddenError,
  TenantInactiveError,
  TenantNotFoundError,
  UnauthorizedError,
} from "@/core/errors";
import { getNavigationModulesForTenant } from "@/core/modules/guards";
import {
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

  const [modules, accessibleTenants] = await Promise.all([
    getNavigationModulesForTenant(access.tenant.id),
    getUserAccessibleTenants(access.user.id),
  ]);

  return (
    <TenantShell
      tenant={access.tenant}
      user={access.user}
      role={access.role}
      isSupportMode={access.isSupportMode}
      modules={modules}
      accessibleTenants={accessibleTenants}
    >
      {children}
    </TenantShell>
  );
}
