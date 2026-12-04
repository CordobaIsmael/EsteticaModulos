"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeft,
  Building2,
  CalendarCheck2,
  ChevronDown,
  LayoutDashboard,
  LogOut,
  Menu,
  ShieldAlert,
} from "lucide-react";
import { logoutAction } from "@/app/actions/auth";
import type { ModuleDefinition } from "@/core/modules/registry";
import { cn } from "@/shared/lib/utils";
import type {
  AccessibleTenantItem,
  AuthenticatedUser,
  Role,
  TenantSummary,
} from "@/shared/types";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { ModuleIcon } from "@/shared/ui/module-icon";
import { Separator } from "@/shared/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/shared/ui/sheet";

const ROLE_LABELS: Record<Role, string> = {
  OWNER: "Dueño/a",
  RECEPTIONIST: "Recepción",
  PROFESSIONAL: "Profesional",
};

interface TenantShellProps {
  tenant: TenantSummary;
  user: AuthenticatedUser;
  role: Role;
  isSupportMode: boolean;
  modules: ModuleDefinition[];
  showMyAgendaLink: boolean;
  accessibleTenants: AccessibleTenantItem[];
  children: React.ReactNode;
}

function SidebarContent({
  tenant,
  user,
  role,
  modules,
  showMyAgendaLink,
  accessibleTenants,
  pathname,
  onNavigate,
}: {
  tenant: TenantSummary;
  user: AuthenticatedUser;
  role: Role;
  modules: ModuleDefinition[];
  showMyAgendaLink: boolean;
  accessibleTenants: AccessibleTenantItem[];
  pathname: string;
  onNavigate?: () => void;
}) {
  const router = useRouter();
  const dashboardHref = `/t/${tenant.slug}/dashboard`;
  const myAgendaHref = `/t/${tenant.slug}/mi-agenda`;
  const isDashboardActive = pathname === dashboardHref;
  const isMyAgendaActive =
    pathname === myAgendaHref || pathname.startsWith(`${myAgendaHref}/`);
  const isProfessionalOnly = role === "PROFESSIONAL";

  return (
    <div className="flex h-full flex-col">
      <div className="p-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Building2 className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-foreground">
              {tenant.name}
            </p>
            <p className="truncate font-mono text-[11px] text-muted-foreground">
              {isProfessionalOnly
                ? "Espacio Cabina"
                : `${tenant.currency} · /t/${tenant.slug}`}
            </p>
          </div>
        </div>

        {accessibleTenants.length > 1 ? (
          <div className="mt-3">
            <label htmlFor="tenant-switcher" className="sr-only">
              Cambiar estética
            </label>
            <div className="relative">
              <select
                id="tenant-switcher"
                value={tenant.slug}
                onChange={(e) => {
                  const targetSlug = e.target.value;
                  const target = accessibleTenants.find(
                    (t) => t.slug === targetSlug
                  );
                  if (target && target.slug !== tenant.slug) {
                    onNavigate?.();
                    const landing =
                      target.role === "PROFESSIONAL"
                        ? "mi-agenda"
                        : "dashboard";
                    router.push(`/t/${target.slug}/${landing}`);
                  }
                }}
                className="h-9 w-full appearance-none rounded-md border border-input bg-background pl-3 pr-8 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {accessibleTenants.map((item) => (
                  <option key={item.id} value={item.slug}>
                    {item.name} ({ROLE_LABELS[item.role]})
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            </div>
          </div>
        ) : null}
      </div>

      <Separator />

      <nav
        aria-label="Navegación principal"
        className="flex-1 space-y-1 overflow-y-auto p-3"
      >
        {!isProfessionalOnly ? (
          <Link
            href={dashboardHref}
            onClick={onNavigate}
            className={cn(
              "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
              isDashboardActive
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:bg-secondary hover:text-foreground"
            )}
          >
            <LayoutDashboard className="h-4 w-4 shrink-0" />
            <span>Inicio</span>
          </Link>
        ) : null}

        {showMyAgendaLink ? (
          <Link
            href={myAgendaHref}
            onClick={onNavigate}
            className={cn(
              "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
              isMyAgendaActive
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:bg-secondary hover:text-foreground"
            )}
          >
            <CalendarCheck2 className="h-4 w-4 shrink-0" />
            <span>Mi Agenda (Cabina)</span>
          </Link>
        ) : null}

        {!isProfessionalOnly && modules.length > 0 ? (
          <div className="pt-3">
            <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Módulos activos
            </p>
            <div className="space-y-0.5">
              {modules.map((mod) => {
                const href = `/t/${tenant.slug}/${mod.routeSlug}`;
                const active =
                  pathname === href || pathname.startsWith(`${href}/`);

                return (
                  <Link
                    key={mod.key}
                    href={href}
                    onClick={onNavigate}
                    className={cn(
                      "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                      active
                        ? "bg-accent text-accent-foreground"
                        : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                    )}
                  >
                    <ModuleIcon name={mod.icon} className="h-4 w-4 shrink-0" />
                    <span className="truncate">{mod.shortName}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        ) : null}
      </nav>

      <Separator />

      <div className="space-y-3 p-4">
        <div className="space-y-0.5">
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-xs font-semibold text-foreground">
              {user.name}
            </p>
            <Badge variant="outline" className="text-[10px]">
              {ROLE_LABELS[role]}
            </Badge>
          </div>
          <p className="truncate text-xs text-muted-foreground">{user.email}</p>
        </div>

        <div className="flex items-center gap-2">
          {user.isSuperAdmin ? (
            <Button asChild variant="secondary" size="sm" className="flex-1">
              <Link href="/admin" onClick={onNavigate}>
                Panel Admin
              </Link>
            </Button>
          ) : null}

          <form
            action={logoutAction}
            className={user.isSuperAdmin ? "" : "w-full"}
          >
            <Button
              type="submit"
              variant="outline"
              size="sm"
              className={user.isSuperAdmin ? "" : "w-full"}
            >
              <LogOut className="h-3.5 w-3.5" />
              Salir
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}

export function TenantShell({
  tenant,
  user,
  role,
  isSupportMode,
  modules,
  showMyAgendaLink,
  accessibleTenants,
  children,
}: TenantShellProps) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {isSupportMode ? (
        <div
          role="status"
          data-testid="support-mode-banner"
          className="sticky top-0 z-40 border-b border-amber-300 bg-amber-50 px-4 py-2 text-amber-950"
        >
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
            <div className="flex items-center gap-2 font-medium">
              <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" />
              <span>
                <strong>Modo Soporte (SUPER_ADMIN):</strong> estás operando en{" "}
                <span className="underline">{tenant.name}</span> con permisos de
                OWNER. Todas tus acciones quedan auditadas.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Link
                href={`/admin/tenants/${tenant.id}`}
                className="inline-flex items-center gap-1 rounded-md border border-amber-400/70 bg-white/80 px-2.5 py-1 text-xs font-medium text-amber-950 hover:bg-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Volver a /admin
              </Link>
            </div>
          </div>
        </div>
      ) : null}

      <div className="flex flex-1">
        <aside className="hidden w-64 shrink-0 border-r border-border bg-card lg:block">
          <div className="sticky top-0 h-screen overflow-y-auto">
            <SidebarContent
              tenant={tenant}
              user={user}
              role={role}
              modules={modules}
              showMyAgendaLink={showMyAgendaLink}
              accessibleTenants={accessibleTenants}
              pathname={pathname}
            />
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-card/95 px-4 backdrop-blur-xs lg:hidden">
            <div className="flex items-center gap-2.5">
              <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
                <SheetTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-9 w-9"
                    aria-label="Abrir menú de navegación"
                  >
                    <Menu className="h-4 w-4" />
                  </Button>
                </SheetTrigger>
                <SheetContent>
                  <SheetTitle className="sr-only">
                    Menú de {tenant.name}
                  </SheetTitle>
                  <SidebarContent
                    tenant={tenant}
                    user={user}
                    role={role}
                    modules={modules}
                    showMyAgendaLink={showMyAgendaLink}
                    accessibleTenants={accessibleTenants}
                    pathname={pathname}
                    onNavigate={() => setMobileOpen(false)}
                  />
                </SheetContent>
              </Sheet>

              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">
                  {tenant.name}
                </p>
              </div>
            </div>

            <Badge variant="accent" className="text-[11px]">
              {ROLE_LABELS[role]}
            </Badge>
          </header>

          <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
