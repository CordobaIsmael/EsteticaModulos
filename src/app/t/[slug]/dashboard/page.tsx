import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  Cake,
  Calendar,
  CheckCircle2,
  Clock,
  FileHeart,
  Package,
  Percent,
  Plus,
  Receipt,
  Repeat,
} from "lucide-react";
import { getNavigationModulesForTenant } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import { getExecutiveDashboardData } from "@/modules/dashboard/service";
import { formatDateTimeInTenantTz } from "@/shared/lib/date";
import { formatCents } from "@/shared/lib/money";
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

export const metadata: Metadata = {
  title: "Panel Ejecutivo",
};

export default async function TenantDashboardPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await requireTenantAccess(slug);
  if (access.role === "PROFESSIONAL") {
    redirect(`/t/${slug}/mi-agenda`);
  }

  const [enabledModules, dashboard] = await Promise.all([
    getNavigationModulesForTenant(access.tenant.id, access.role),
    getExecutiveDashboardData({
      tenantId: access.tenant.id,
      timezone: access.tenant.timezone,
      actorRole: access.role,
    }),
  ]);

  const nowFormatted = formatDateTimeInTenantTz(
    new Date(),
    access.tenant.timezone
  );
  const currency = access.tenant.currency;
  const hasAnyWidget = Boolean(
    dashboard.agenda ||
      dashboard.billing ||
      dashboard.inventory ||
      dashboard.retention ||
      dashboard.packs ||
      dashboard.clinical ||
      dashboard.commissions
  );

  return (
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-primary">
            Panel Ejecutivo · {access.role === "OWNER" ? "Dirección" : "Recepción"}
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            {access.tenant.name}
          </h1>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            <Clock className="h-3.5 w-3.5" />
            <span>
              {nowFormatted} ({access.tenant.timezone}) · {currency}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {dashboard.agenda ? (
            <Button asChild size="sm" variant="outline">
              <Link href={`/t/${slug}/agenda`}>
                <Calendar className="h-4 w-4" />
                Ir a Agenda
              </Link>
            </Button>
          ) : null}
          {dashboard.billing ? (
            <Button asChild size="sm">
              <Link href={`/t/${slug}/billing`}>
                <Plus className="h-4 w-4" />
                Nuevo cobro
              </Link>
            </Button>
          ) : null}
        </div>
      </div>

      {/* Alerta prioritaria de señas vencidas */}
      {dashboard.agenda && dashboard.agenda.expiredDepositsCount > 0 ? (
        <div className="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-5 w-5 shrink-0 text-red-600" />
            <div>
              <p className="font-semibold">
                Tenés {dashboard.agenda.expiredDepositsCount} turno(s) con seña
                vencida por liberar
              </p>
              <p className="text-xs text-red-800">
                Revisalos en Agenda para confirmar el pago o liberar el horario
                para la lista de espera.
              </p>
            </div>
          </div>
          <Button asChild size="sm" variant="destructive">
            <Link href={`/t/${slug}/agenda`}>Revisar en Agenda</Link>
          </Button>
        </div>
      ) : null}

      {/* Alerta prioritaria de cumpleaños HOY */}
      {dashboard.retention && dashboard.retention.birthdaysTodayCount > 0 ? (
        <div className="flex flex-col gap-2 rounded-xl border border-primary/30 bg-accent/60 px-4 py-3 text-sm text-foreground sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <Cake className="h-5 w-5 shrink-0 text-primary" />
            <p>
              <strong>¡Cumpleaños hoy!</strong>{" "}
              {dashboard.retention.birthdaysTodayNames.join(", ")} — saludala
              por WhatsApp en 1 clic.
            </p>
          </div>
          <Button asChild size="sm" variant="outline">
            <Link href={`/t/${slug}/retention`}>Ir a Retención</Link>
          </Button>
        </div>
      ) : null}

      {/* Grilla de KPIs modulares */}
      {hasAnyWidget ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {/* 1) AGENDA HOY */}
          {dashboard.agenda ? (
            <Card className="flex flex-col justify-between">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Calendar className="h-4 w-4 text-primary" />
                    Agenda hoy
                  </CardTitle>
                  <Badge variant="outline" className="font-mono text-[11px]">
                    {dashboard.agenda.todayDateKey}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-baseline justify-between">
                  <p className="text-3xl font-bold text-foreground">
                    {dashboard.agenda.totalToday}
                  </p>
                  <span className="text-xs text-muted-foreground">
                    visita(s) programada(s)
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-lg bg-muted/50 px-2.5 py-1.5">
                    <span className="text-muted-foreground">Confirmadas</span>
                    <p className="font-semibold text-foreground">
                      {dashboard.agenda.confirmedCount +
                        dashboard.agenda.completedCount}
                    </p>
                  </div>
                  <div className="rounded-lg bg-muted/50 px-2.5 py-1.5">
                    <span className="text-muted-foreground">Seña pendiente</span>
                    <p className="font-semibold text-amber-700">
                      {dashboard.agenda.pendingDepositCount}
                    </p>
                  </div>
                </div>
                <div className="flex items-center justify-between border-t border-border pt-2.5 text-xs">
                  <span className="text-muted-foreground">
                    Lista de espera:{" "}
                    <strong className="text-foreground">
                      {dashboard.agenda.waitlistCount}
                    </strong>
                  </span>
                  <Link
                    href={`/t/${slug}/agenda`}
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    Ver agenda <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </CardContent>
            </Card>
          ) : null}

          {/* 2) CAJA DEL DÍA */}
          {dashboard.billing ? (
            <Card className="flex flex-col justify-between">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Receipt className="h-4 w-4 text-primary" />
                    Caja del día
                  </CardTitle>
                  <Badge
                    variant="outline"
                    className={
                      dashboard.billing.isOpen
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : "border-slate-300 bg-slate-100 text-slate-700"
                    }
                  >
                    {dashboard.billing.isOpen ? "Abierta" : "Cerrada"}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div>
                  <p className="text-xs text-muted-foreground">
                    Ingresado real hoy ({dashboard.billing.todayPaymentsCount}{" "}
                    pago/s)
                  </p>
                  <p className="mt-0.5 text-2xl font-bold text-foreground">
                    {formatCents(
                      dashboard.billing.todayRealCollectedCents,
                      currency
                    )}
                  </p>
                </div>
                <div className="flex items-center justify-between rounded-lg bg-muted/50 px-2.5 py-1.5 text-xs">
                  <span className="text-muted-foreground">Gastos de hoy</span>
                  <span className="font-mono font-semibold text-foreground">
                    {formatCents(dashboard.billing.todayExpensesCents, currency)}
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-border pt-2.5 text-xs">
                  <Link
                    href={`/t/${slug}/billing`}
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    Ir a Caja / Nuevo cobro{" "}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </CardContent>
            </Card>
          ) : null}

          {/* 3) ALERTAS DE STOCK */}
          {dashboard.inventory ? (
            <Card className="flex flex-col justify-between">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Boxes className="h-4 w-4 text-primary" />
                    Alertas de Stock
                  </CardTitle>
                  <Badge
                    variant="outline"
                    className={
                      dashboard.inventory.totalAlerts > 0
                        ? "border-amber-300 bg-amber-50 text-amber-800"
                        : "border-emerald-200 bg-emerald-50 text-emerald-800"
                    }
                  >
                    {dashboard.inventory.totalAlerts} alerta(s)
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-lg bg-muted/50 px-2.5 py-1.5">
                    <span className="text-muted-foreground">Reventa</span>
                    <p className="mt-0.5 font-semibold">
                      <span className="text-red-700">
                        {dashboard.inventory.resaleOutOfStock} sin
                      </span>{" "}
                      ·{" "}
                      <span className="text-amber-700">
                        {dashboard.inventory.resaleLowStock} bajo
                      </span>
                    </p>
                  </div>
                  <div className="rounded-lg bg-muted/50 px-2.5 py-1.5">
                    <span className="text-muted-foreground">Cabina</span>
                    <p className="mt-0.5 font-semibold">
                      <span className="text-red-700">
                        {dashboard.inventory.cabinOutOfStock} sin
                      </span>{" "}
                      ·{" "}
                      <span className="text-amber-700">
                        {dashboard.inventory.cabinLowStock} bajo
                      </span>
                    </p>
                  </div>
                </div>
                {dashboard.inventory.topAlerts.length > 0 ? (
                  <ul className="space-y-1 text-xs">
                    {dashboard.inventory.topAlerts.slice(0, 3).map((a) => (
                      <li
                        key={a.id}
                        className="flex items-center justify-between gap-2"
                      >
                        <span className="truncate text-foreground">
                          {a.name}
                        </span>
                        <span
                          className={
                            a.severity === "OUT_OF_STOCK"
                              ? "shrink-0 font-mono font-semibold text-red-700"
                              : "shrink-0 font-mono font-semibold text-amber-700"
                          }
                        >
                          {a.currentStock}/{a.minStock}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Todo el stock está por encima del mínimo configurado.
                  </p>
                )}
                <div className="flex justify-end border-t border-border pt-2.5 text-xs">
                  <Link
                    href={`/t/${slug}/inventory`}
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    Ver inventario <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </CardContent>
            </Card>
          ) : null}

          {/* 4) FIDELIZACIÓN / RETENTION */}
          {dashboard.retention ? (
            <Card className="flex flex-col justify-between">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Repeat className="h-4 w-4 text-primary" />
                  Fidelización
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="rounded-lg bg-muted/50 px-2 py-2">
                    <p className="text-lg font-bold text-primary">
                      {dashboard.retention.birthdaysThisWeekCount}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Cumples sem.
                    </p>
                  </div>
                  <div className="rounded-lg bg-muted/50 px-2 py-2">
                    <p className="text-lg font-bold text-foreground">
                      {dashboard.retention.touchupsPendingCount}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Retoques
                    </p>
                  </div>
                  <div className="rounded-lg bg-muted/50 px-2 py-2">
                    <p className="text-lg font-bold text-amber-700">
                      {dashboard.retention.inactiveClientsCount}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Inactivas
                    </p>
                  </div>
                </div>
                <div className="flex justify-end border-t border-border pt-2.5 text-xs">
                  <Link
                    href={`/t/${slug}/retention`}
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    Abrir radares WhatsApp{" "}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </CardContent>
            </Card>
          ) : null}

          {/* 5) PACKS Y CONSENTIMIENTOS */}
          {dashboard.packs || dashboard.clinical ? (
            <Card className="flex flex-col justify-between">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  {dashboard.packs ? (
                    <Package className="h-4 w-4 text-primary" />
                  ) : (
                    <FileHeart className="h-4 w-4 text-primary" />
                  )}
                  {dashboard.packs && dashboard.clinical
                    ? "Packs y Consentimientos"
                    : dashboard.packs
                      ? "Packs activos"
                      : "Consentimientos hoy"}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5 text-xs">
                {dashboard.packs ? (
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg bg-muted/50 px-2.5 py-1.5">
                      <span className="text-muted-foreground">
                        Vencen en 15d
                      </span>
                      <p className="font-semibold text-amber-700">
                        {dashboard.packs.expiringSoonCount} pack(s)
                      </p>
                    </div>
                    <div className="rounded-lg bg-muted/50 px-2.5 py-1.5">
                      <span className="text-muted-foreground">
                        Saldo pendiente
                      </span>
                      <p className="font-semibold text-foreground">
                        {dashboard.packs.withBalanceDueCount} (
                        {formatCents(
                          dashboard.packs.totalBalanceDueCents,
                          currency
                        )}
                        )
                      </p>
                    </div>
                  </div>
                ) : null}

                {dashboard.clinical ? (
                  <div className="flex items-center justify-between rounded-lg bg-muted/50 px-2.5 py-1.5">
                    <span className="text-muted-foreground">
                      Turnos hoy sin consentimiento vigente
                    </span>
                    <span
                      className={
                        dashboard.clinical.todayMissingConsentCount > 0
                          ? "font-semibold text-red-700"
                          : "font-semibold text-emerald-700"
                      }
                    >
                      {dashboard.clinical.todayMissingConsentCount}
                    </span>
                  </div>
                ) : null}

                <div className="flex items-center justify-between border-t border-border pt-2.5">
                  {dashboard.packs ? (
                    <Link
                      href={`/t/${slug}/packs`}
                      className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                    >
                      Ver Packs <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  ) : (
                    <span />
                  )}
                  {dashboard.clinical ? (
                    <Link
                      href={`/t/${slug}/clinical-records`}
                      className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                    >
                      Historia Clínica <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          ) : null}

          {/* 6) COMISIONES DEL MES (SOLO OWNER) */}
          {dashboard.commissions ? (
            <Card className="flex flex-col justify-between">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Percent className="h-4 w-4 text-primary" />
                    Comisiones del mes
                  </CardTitle>
                  <Badge variant="outline" className="text-[10px]">
                    Solo Dueña
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div>
                  <p className="text-xs text-muted-foreground">
                    Devengado pendiente de liquidar (
                    {dashboard.commissions.monthStartDateKey} →{" "}
                    {dashboard.commissions.todayDateKey})
                  </p>
                  <p className="mt-0.5 text-2xl font-bold text-primary">
                    {formatCents(
                      dashboard.commissions.monthPendingCommissionCents,
                      currency
                    )}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {dashboard.commissions.monthPendingItemsCount} ítem(s)
                    listos para liquidar
                    {dashboard.commissions.unbilledCompletedCount > 0
                      ? ` · ${dashboard.commissions.unbilledCompletedCount} completado(s) sin facturar`
                      : ""}
                  </p>
                </div>
                <div className="flex justify-end border-t border-border pt-2.5 text-xs">
                  <Link
                    href={`/t/${slug}/commissions`}
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    Liquidar comisiones <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : null}

      {/* Grilla de accesos rápidos a módulos habilitados */}
      <Card>
        <CardHeader>
          <CardTitle>Accesos rápidos por módulo</CardTitle>
          <CardDescription>
            Módulos activos para {access.tenant.name} disponibles para tu rol.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {enabledModules.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No hay módulos activos configurados para esta estética.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {enabledModules.map((mod) => (
                <Link
                  key={mod.key}
                  href={`/t/${access.tenant.slug}/${mod.routeSlug}`}
                  className="group flex flex-col justify-between rounded-xl border border-border bg-background p-4 transition-colors hover:border-primary/40 hover:bg-card"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent text-accent-foreground">
                        <ModuleIcon name={mod.icon} className="h-4 w-4" />
                      </div>
                      <CheckCircle2 className="h-4 w-4 text-primary" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-foreground">
                        {mod.name}
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        {mod.description}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 flex items-center gap-1 text-xs font-medium text-primary">
                    <span>Abrir módulo</span>
                    <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </div>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
