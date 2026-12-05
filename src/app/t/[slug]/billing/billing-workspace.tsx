"use client";

import { useState, useTransition } from "react";
import type {
  ExpenseCategory,
  PaymentMethodCode,
  Role,
  SaleItemType,
} from "@prisma/client";
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  History,
  Lock,
  Plus,
  Receipt,
  Settings,
  ShoppingBag,
  Trash2,
  Unlock,
  Wallet,
} from "lucide-react";
import {
  closeCashRegisterAction,
  createExpenseAction,
  createSaleAction,
  openCashRegisterAction,
  updatePaymentMethodConfigAction,
  voidExpenseAction,
  voidSaleAction,
} from "@/app/t/[slug]/billing/actions";
import {
  EXPENSE_CATEGORY_LABELS,
  isRealCashflowMethod,
  PAYMENT_METHOD_LABELS,
} from "@/modules/billing/constants";
import type {
  CashRegisterSummaryDTO,
  getBillingWorkspaceData,
} from "@/modules/billing/service";
import { formatDateTimeInTenantTz } from "@/shared/lib/date";
import { formatCents } from "@/shared/lib/money";
import { cn } from "@/shared/lib/utils";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";

type BillingData = Awaited<ReturnType<typeof getBillingWorkspaceData>>;
type BillingTab = "cash" | "pos" | "expenses" | "history";

interface ExtraItemDraft {
  itemType: SaleItemType;
  productId?: string | null;
  professionalId?: string | null;
  description: string;
  quantity: number;
  unitListPriceMajor: string;
}

interface PaymentLineDraft {
  paymentMethod: PaymentMethodCode;
  appliedToDebtMajor: string;
  adjustmentBps: number;
  reference: string;
}

function parseMajorPreviewCents(raw: string): number {
  const n = Number(raw.replace(",", "."));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100);
}

function previewCollectedCents(
  appliedCents: number,
  method: PaymentMethodCode,
  bps: number
): number {
  if (!isRealCashflowMethod(method)) return 0;
  const adj = Math.round((appliedCents * bps) / 10000);
  return Math.max(0, appliedCents + adj);
}

export function BillingWorkspace({
  tenantSlug,
  timezone,
  currency,
  role,
  data,
  initialAppointmentId,
  ownerReports,
  hasPacks = false,
  activePacksByClient = {},
  hasInventory = false,
  resaleProducts = [],
}: {
  tenantSlug: string;
  timezone: string;
  currency: string;
  role: Role;
  data: BillingData;
  initialAppointmentId?: string | null;
  ownerReports?: {
    today: CashRegisterSummaryDTO;
    week: CashRegisterSummaryDTO;
    month: CashRegisterSummaryDTO;
  } | null;
  hasPacks?: boolean;
  activePacksByClient?: Record<
    string,
    Array<{
      id: string;
      name: string;
      serviceId: string;
      remainingSessions: number;
      totalSessions: number;
    }>
  >;
  hasInventory?: boolean;
  resaleProducts?: Array<{
    id: string;
    name: string;
    brand: string | null;
    unitLabel: string;
    currentStock: number;
    minStock: number;
    salePriceCents: number;
  }>;
}) {
  const isOwner = role === "OWNER";
  const [activeTab, setActiveTab] = useState<BillingTab>(
    initialAppointmentId ? "pos" : "cash"
  );
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  // Open / Close cash register
  const [openingCashMajor, setOpeningCashMajor] = useState("20000");
  const [countedCashMajor, setCountedCashMajor] = useState(
    data.openSession
      ? (data.openSession.summary.expectedCashCents / 100).toFixed(2)
      : "0"
  );
  const [closingNotes, setClosingNotes] = useState("");

  // POS / Checkout state
  const preselectedAppt = initialAppointmentId
    ? data.pendingAppointments.find((a) => a.id === initialAppointmentId) ??
      null
    : null;

  const [posMode, setPosMode] = useState<"appointment" | "walkin">(
    preselectedAppt ? "appointment" : "appointment"
  );
  const [selectedApptId, setSelectedApptId] = useState<string>(
    preselectedAppt?.id ?? data.pendingAppointments[0]?.id ?? ""
  );
  const [packCoverages, setPackCoverages] = useState<Record<string, string>>({});
  const [walkinClientId, setWalkinClientId] = useState<string>("");
  const [extraItems, setExtraItems] = useState<ExtraItemDraft[]>([]);
  const [manualDiscountMajor, setManualDiscountMajor] = useState("");
  const [saleNotes, setSaleNotes] = useState("");

  const activeMethods = data.paymentMethods.filter((m) => m.isActive);
  const methodConfigMap = new Map(data.paymentMethods.map((m) => [m.code, m]));

  const [paymentLines, setPaymentLines] = useState<PaymentLineDraft[]>([
    {
      paymentMethod: "CASH",
      appliedToDebtMajor: "",
      adjustmentBps: methodConfigMap.get("CASH")?.defaultAdjustmentBps ?? -1000,
      reference: "",
    },
  ]);

  // Owner payment method config editor state
  const [methodEdits, setMethodEdits] = useState(
    data.paymentMethods.map((m) => ({
      code: m.code,
      label: m.label,
      percentStr: String(m.defaultAdjustmentBps / 100),
      allowManualAdjustmentOverride: m.allowManualAdjustmentOverride,
      isActive: m.isActive,
    }))
  );

  function notify(res: { ok: boolean; message?: string; error?: string }) {
    setFeedback(
      res.ok
        ? { type: "ok", text: res.message ?? "Operación completada." }
        : { type: "error", text: res.error ?? "Ocurrió un error." }
    );
  }

  // Live POS math preview
  const selectedAppt =
    posMode === "appointment"
      ? data.pendingAppointments.find((a) => a.id === selectedApptId) ?? null
      : null;

  const activeClientId = selectedAppt ? selectedAppt.clientId : walkinClientId;
  const activeClient =
    data.clients.find((c) => c.id === activeClientId) ?? null;

  const apptItemsTotalCents = selectedAppt
    ? selectedAppt.items.reduce((acc, it) => {
        const covered = Boolean(it.packCoverage || packCoverages[it.id]);
        return acc + (covered ? 0 : it.listPriceCents);
      }, 0)
    : 0;
  const extraItemsTotalCents = extraItems.reduce(
    (acc, it) =>
      acc + parseMajorPreviewCents(it.unitListPriceMajor) * it.quantity,
    0
  );
  const manualDiscCents = parseMajorPreviewCents(manualDiscountMajor);
  const netSubtotalCents = Math.max(
    0,
    apptItemsTotalCents + extraItemsTotalCents - manualDiscCents
  );
  const appliedDepositCents = selectedAppt
    ? Math.min(selectedAppt.paidDepositCents, netSubtotalCents)
    : 0;
  const balanceBeforeNewPayments = netSubtotalCents - appliedDepositCents;

  const totalPaymentsAppliedCents = paymentLines.reduce(
    (acc, line) => acc + parseMajorPreviewCents(line.appliedToDebtMajor),
    0
  );
  const totalRealCollectedPreviewCents = paymentLines.reduce((acc, line) => {
    const applied = parseMajorPreviewCents(line.appliedToDebtMajor);
    return (
      acc +
      previewCollectedCents(applied, line.paymentMethod, line.adjustmentBps)
    );
  }, 0);
  const remainingDuePreviewCents =
    balanceBeforeNewPayments - totalPaymentsAppliedCents;

  const tabs: Array<{ key: BillingTab; label: string; icon: React.ReactNode }> = [
    { key: "cash", label: "Caja del Día", icon: <Receipt className="h-4 w-4" /> },
    {
      key: "pos",
      label: "Nuevo Cobro / POS",
      icon: <ShoppingBag className="h-4 w-4" />,
    },
    {
      key: "expenses",
      label: "Gastos Chicos",
      icon: <Wallet className="h-4 w-4" />,
    },
    ...(isOwner
      ? [
          {
            key: "history" as const,
            label: "Cierres y Config.",
            icon: <Settings className="h-4 w-4" />,
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Caja y Facturación
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Cobros combinados, descuentos/recargos por medio de pago, saldo a
            favor, gastos chicos y arqueo diario.
          </p>
        </div>

        <Badge
          variant={data.openSession ? "accent" : "warning"}
          className="gap-1.5 px-3 py-1 text-xs"
        >
          {data.openSession ? (
            <>
              <Unlock className="h-3.5 w-3.5" />
              Caja ABIERTA
            </>
          ) : (
            <>
              <Lock className="h-3.5 w-3.5" />
              Caja CERRADA
            </>
          )}
        </Badge>
      </div>

      {feedback ? (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={cn(
            "flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-sm",
            feedback.type === "error"
              ? "border-red-200 bg-red-50 text-red-800"
              : "border-emerald-200 bg-emerald-50 text-emerald-900"
          )}
        >
          {feedback.type === "error" ? (
            <AlertCircle className="h-4 w-4 shrink-0" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2 border-b border-border pb-3">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => {
              setActiveTab(tab.key);
              setFeedback(null);
            }}
            className={cn(
              "inline-flex cursor-pointer items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors",
              activeTab === tab.key
                ? "bg-primary text-primary-foreground"
                : "bg-card text-muted-foreground hover:bg-secondary hover:text-foreground"
            )}
          >
            {tab.icon}
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: CAJA DEL DÍA */}
      {activeTab === "cash" ? (
        <div className="space-y-6">
          {!data.openSession ? (
            <Card className="max-w-lg">
              <CardHeader>
                <CardTitle>Abrir caja del día</CardTitle>
                <CardDescription>
                  Ingresá el cambio inicial en efectivo para registrar cobros,
                  señas y gastos en la sesión de hoy.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-1">
                  <Label>Cambio inicial en efectivo ({currency})</Label>
                  <Input
                    value={openingCashMajor}
                    onChange={(e) => setOpeningCashMajor(e.target.value)}
                    placeholder="20000"
                  />
                </div>
                <Button
                  type="button"
                  disabled={isPending}
                  onClick={() => {
                    startTransition(async () => {
                      const res = await openCashRegisterAction(
                        tenantSlug,
                        openingCashMajor
                      );
                      notify(res);
                    });
                  }}
                >
                  <Unlock className="h-4 w-4" />
                  Abrir caja
                </Button>
              </CardContent>
            </Card>
          ) : (
            <>
              {/* KPIs en vivo */}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Card>
                  <CardContent className="p-4">
                    <p className="text-xs text-muted-foreground">
                      Total ingresado real
                    </p>
                    <p className="mt-1 text-xl font-bold text-foreground">
                      {formatCents(
                        data.openSession.summary.totalRealCollectedCents,
                        currency
                      )}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {data.openSession.summary.paymentsCount} pago(s) · sin
                      duplicar señas previas
                    </p>
                  </CardContent>
                </Card>

                <Card>
                  <CardContent className="p-4">
                    <p className="text-xs text-muted-foreground">
                      Efectivo esperado en cajón
                    </p>
                    <p className="mt-1 text-xl font-bold text-primary">
                      {formatCents(
                        data.openSession.summary.expectedCashCents,
                        currency
                      )}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Inicial{" "}
                      {formatCents(data.openSession.openingCashCents, currency)}{" "}
                      +{" "}
                      {formatCents(
                        data.openSession.summary.totalCashInCents,
                        currency
                      )}{" "}
                      −{" "}
                      {formatCents(
                        data.openSession.summary.cashExpensesCents,
                        currency
                      )}
                    </p>
                  </CardContent>
                </Card>

                <Card>
                  <CardContent className="p-4">
                    <p className="text-xs text-muted-foreground">
                      Gastos chicos de la sesión
                    </p>
                    <p className="mt-1 text-xl font-bold text-foreground">
                      {formatCents(
                        data.openSession.summary.totalExpensesCents,
                        currency
                      )}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {data.openSession.summary.expensesCount} gasto(s)
                      registrados
                    </p>
                  </CardContent>
                </Card>

                <Card>
                  <CardContent className="p-4">
                    <p className="text-xs text-muted-foreground">
                      Canje Saldo a Favor
                    </p>
                    <p className="mt-1 text-xl font-bold text-foreground">
                      {formatCents(
                        data.openSession.summary.clientCreditRedeemedCents,
                        currency
                      )}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      No suma al arqueo de dinero real
                    </p>
                  </CardContent>
                </Card>
              </div>

              {/* Desgloses + Cierre guiado */}
              <div className="grid gap-6 lg:grid-cols-5">
                <Card className="lg:col-span-3">
                  <CardHeader>
                    <CardTitle className="text-base">
                      Desglose en vivo de la sesión
                    </CardTitle>
                    <CardDescription>
                      Abierta por {data.openSession.openedByName} el{" "}
                      {formatDateTimeInTenantTz(
                        data.openSession.openedAtIso,
                        timezone
                      )}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="grid gap-4 sm:grid-cols-2 text-xs">
                    <div className="space-y-2 rounded-lg border border-border bg-background p-3.5">
                      <p className="font-semibold text-foreground">
                        Por medio de pago (dinero real)
                      </p>
                      {data.realCashflowMethods.map((code) => (
                        <div
                          key={code}
                          className="flex items-center justify-between"
                        >
                          <span className="text-muted-foreground">
                            {PAYMENT_METHOD_LABELS[code]}
                          </span>
                          <span className="font-mono font-medium">
                            {formatCents(
                              data.openSession!.summary.byPaymentMethod[code],
                              currency
                            )}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="space-y-2 rounded-lg border border-border bg-background p-3.5">
                      <p className="font-semibold text-foreground">
                        Por concepto
                      </p>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Servicios</span>
                        <span className="font-mono font-medium">
                          {formatCents(
                            data.openSession.summary.byConcept.servicesCents,
                            currency
                          )}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Productos</span>
                        <span className="font-mono font-medium">
                          {formatCents(
                            data.openSession.summary.byConcept.productsCents,
                            currency
                          )}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">
                          Señas recibidas hoy
                        </span>
                        <span className="font-mono font-medium">
                          {formatCents(
                            data.openSession.summary.byConcept
                              .depositsReceivedCents,
                            currency
                          )}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Otros</span>
                        <span className="font-mono font-medium">
                          {formatCents(
                            data.openSession.summary.byConcept.otherCents +
                              data.openSession.summary.byConcept.packsCents,
                            currency
                          )}
                        </span>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card className="lg:col-span-2">
                  <CardHeader>
                    <CardTitle className="text-base">
                      Cierre de Caja y Arqueo
                    </CardTitle>
                    <CardDescription>
                      Contá el efectivo físico en cajón para calcular sobrante o
                      faltante.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="space-y-1">
                      <Label>Efectivo contado ({currency})</Label>
                      <Input
                        value={countedCashMajor}
                        onChange={(e) => setCountedCashMajor(e.target.value)}
                      />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Diferencia estimada:{" "}
                      <strong className="font-mono text-foreground">
                        {formatCents(
                          parseMajorPreviewCents(countedCashMajor) -
                            data.openSession.summary.expectedCashCents,
                          currency
                        )}
                      </strong>
                    </p>
                    <Input
                      value={closingNotes}
                      onChange={(e) => setClosingNotes(e.target.value)}
                      placeholder="Observaciones del cierre..."
                      className="text-xs"
                    />
                    <Button
                      type="button"
                      variant="destructive"
                      className="w-full"
                      disabled={isPending}
                      onClick={() => {
                        startTransition(async () => {
                          const res = await closeCashRegisterAction(
                            tenantSlug,
                            {
                              sessionId: data.openSession!.id,
                              countedCashMajor,
                              closingNotes: closingNotes || null,
                            }
                          );
                          notify(res);
                        });
                      }}
                    >
                      <Lock className="h-4 w-4" />
                      Cerrar caja del día
                    </Button>
                  </CardContent>
                </Card>
              </div>
            </>
          )}

          {/* Ventas recientes */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Movimientos / Ventas recientes
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {data.recentSales.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Todavía no hay ventas registradas.
                </p>
              ) : (
                data.recentSales.map((sale) => (
                  <div
                    key={sale.id}
                    className={cn(
                      "flex flex-col justify-between gap-2 rounded-lg border p-3.5 text-xs sm:flex-row sm:items-center",
                      sale.status === "VOIDED"
                        ? "border-red-200 bg-red-50/40 opacity-75"
                        : "border-border bg-background"
                    )}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          {sale.clientName}
                        </span>
                        <Badge
                          variant={
                            sale.status === "PAID"
                              ? "accent"
                              : sale.status === "VOIDED"
                                ? "destructive"
                                : "warning"
                          }
                        >
                          {sale.status}
                        </Badge>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {formatDateTimeInTenantTz(sale.createdAtIso, timezone)}
                        </span>
                      </div>
                      <p className="text-muted-foreground">
                        {sale.items
                          .map((i) => `${i.description} (x${i.quantity})`)
                          .join(" + ")}
                      </p>
                      <p className="font-mono text-[11px]">
                        Neto: {formatCents(sale.netSubtotalCents, currency)}
                        {sale.appliedDepositCents > 0
                          ? ` · Seña aplicada: ${formatCents(sale.appliedDepositCents, currency)}`
                          : ""}{" "}
                        · Cobrado real:{" "}
                        <strong>
                          {formatCents(sale.totalCollectedCents, currency)}
                        </strong>
                        {sale.balanceDueCents > 0
                          ? ` · Saldo: ${formatCents(sale.balanceDueCents, currency)}`
                          : ""}
                      </p>
                    </div>

                    {isOwner && sale.status !== "VOIDED" ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={isPending}
                        onClick={() => {
                          const reason = window.prompt(
                            "Motivo de anulación de venta (queda en AuditLog):"
                          );
                          if (!reason) return;
                          startTransition(async () => {
                            const res = await voidSaleAction(
                              tenantSlug,
                              sale.id,
                              reason
                            );
                            notify(res);
                          });
                        }}
                      >
                        <Ban className="h-3.5 w-3.5" />
                        Anular
                      </Button>
                    ) : null}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* TAB 2: NUEVO COBRO / POS RÁPIDO */}
      {activeTab === "pos" ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-3">
            <CardHeader>
              <CardTitle>Nuevo Cobro / POS Rápido</CardTitle>
              <CardDescription>
                Cobrá una visita encadenada (aplicando automáticamente su seña
                previa sin duplicarla en caja) o una venta libre de mostrador.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={posMode === "appointment" ? "default" : "outline"}
                  onClick={() => setPosMode("appointment")}
                >
                  Cobrar visita de Agenda ({data.pendingAppointments.length})
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={posMode === "walkin" ? "default" : "outline"}
                  onClick={() => setPosMode("walkin")}
                >
                  Venta libre mostrador
                </Button>
              </div>

              {posMode === "appointment" ? (
                <div className="space-y-2">
                  <Label>Visita pendiente de cobro</Label>
                  <select
                    value={selectedApptId}
                    onChange={(e) => {
                      setSelectedApptId(e.target.value);
                      setPackCoverages({});
                    }}
                    className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                  >
                    <option value="">Seleccioná una visita...</option>
                    {data.pendingAppointments.map((a) => (
                      <option key={a.id} value={a.id}>
                        {formatDateTimeInTenantTz(a.startsAtIso, timezone)} ·{" "}
                        {a.clientName} (
                        {a.items.map((i) => i.serviceName).join(" + ")})
                        {a.paidDepositCents > 0
                          ? ` [Seña: ${formatCents(a.paidDepositCents, currency)}]`
                          : ""}
                      </option>
                    ))}
                  </select>

                  {selectedAppt ? (
                    <div className="space-y-2 rounded-lg border border-border bg-background p-3 text-xs">
                      {selectedAppt.items.map((it) => {
                        const eligiblePacks = hasPacks
                          ? (activePacksByClient[selectedAppt.clientId] ?? []).filter(
                              (p) =>
                                p.serviceId === it.serviceId &&
                                p.remainingSessions > 0
                            )
                          : [];
                        const selectedPackId = packCoverages[it.id] ?? "";
                        const isCovered = Boolean(
                          it.packCoverage || selectedPackId
                        );

                        return (
                          <div
                            key={it.id}
                            className="space-y-1.5 border-b border-border/50 pb-2 last:border-b-0 last:pb-0"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span>
                                {it.serviceName} ({it.professionalName})
                              </span>
                              <span className="font-mono font-medium">
                                {isCovered
                                  ? formatCents(0, currency)
                                  : formatCents(it.listPriceCents, currency)}
                              </span>
                            </div>

                            {it.packCoverage ? (
                              <Badge variant="accent" className="text-[10px]">
                                Cubierto por {it.packCoverage.packName} · Sesión{" "}
                                {it.packCoverage.sessionNumber} de{" "}
                                {it.packCoverage.totalSessions} ($0 mostrador)
                              </Badge>
                            ) : eligiblePacks.length > 0 ? (
                              <select
                                value={selectedPackId}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setPackCoverages((prev) => {
                                    const next = { ...prev };
                                    if (val) next[it.id] = val;
                                    else delete next[it.id];
                                    return next;
                                  });
                                }}
                                className="h-8 w-full rounded-md border border-input bg-card px-2 text-[11px]"
                              >
                                <option value="">
                                  Cobrar precio lista (
                                  {formatCents(it.listPriceCents, currency)})
                                </option>
                                {eligiblePacks.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    Cubrir con pack: {p.name} (quedan{" "}
                                    {p.remainingSessions}/{p.totalSessions}) → $0
                                  </option>
                                ))}
                              </select>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="space-y-1">
                  <Label>Clienta (opcional en mostrador)</Label>
                  <select
                    value={walkinClientId}
                    onChange={(e) => setWalkinClientId(e.target.value)}
                    className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                  >
                    <option value="">Consumidor final / sin ficha</option>
                    {data.clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.fullName} ({c.phone})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Ítems extra (productos / servicios adicionales) */}
              <div className="space-y-2 border-t border-border pt-3">
                <div className="flex items-center justify-between">
                  <Label>Productos / ítems adicionales en el mismo ticket</Label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setExtraItems([
                        ...extraItems,
                        {
                          itemType: "PRODUCT",
                          description: "",
                          quantity: 1,
                          unitListPriceMajor: "0",
                        },
                      ])
                    }
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Sumar producto/ítem
                  </Button>
                </div>

                {extraItems.map((it, idx) => (
                  <div
                    key={idx}
                    className="space-y-2 rounded-lg border border-border bg-background p-2.5"
                  >
                    <div className="grid gap-2 sm:grid-cols-12">
                      <select
                        value={it.itemType}
                        onChange={(e) =>
                          setExtraItems((prev) =>
                            prev.map((x, i) =>
                              i === idx
                                ? {
                                    ...x,
                                    itemType: e.target.value as SaleItemType,
                                    productId:
                                      e.target.value === "PRODUCT"
                                        ? x.productId
                                        : null,
                                  }
                                : x
                            )
                          )
                        }
                        className="h-9 rounded-md border border-input bg-card px-2 text-xs sm:col-span-3"
                      >
                        <option value="PRODUCT">Producto</option>
                        <option value="SERVICE">Servicio</option>
                        <option value="OTHER">Otro</option>
                      </select>
                      <Input
                        value={it.description}
                        onChange={(e) =>
                          setExtraItems((prev) =>
                            prev.map((x, i) =>
                              i === idx
                                ? { ...x, description: e.target.value }
                                : x
                            )
                          )
                        }
                        placeholder="Ej. Crema hidratante FPS 50"
                        className="h-9 text-xs sm:col-span-5"
                      />
                      <Input
                        type="number"
                        min={1}
                        value={it.quantity}
                        onChange={(e) =>
                          setExtraItems((prev) =>
                            prev.map((x, i) =>
                              i === idx
                                ? { ...x, quantity: Number(e.target.value) }
                                : x
                            )
                          )
                        }
                        className="h-9 text-xs sm:col-span-1"
                      />
                      <Input
                        value={it.unitListPriceMajor}
                        onChange={(e) =>
                          setExtraItems((prev) =>
                            prev.map((x, i) =>
                              i === idx
                                ? { ...x, unitListPriceMajor: e.target.value }
                                : x
                            )
                          )
                        }
                        placeholder="Precio"
                        className="h-9 text-xs sm:col-span-2"
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9 sm:col-span-1"
                        onClick={() =>
                          setExtraItems(extraItems.filter((_, i) => i !== idx))
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>

                    {it.itemType === "PRODUCT" ? (
                      <div className="grid gap-2 sm:grid-cols-2">
                        {hasInventory && resaleProducts.length > 0 ? (
                          <select
                            value={it.productId ?? ""}
                            onChange={(e) => {
                              const pid = e.target.value;
                              const prod = resaleProducts.find(
                                (p) => p.id === pid
                              );
                              setExtraItems((prev) =>
                                prev.map((x, i) =>
                                  i === idx
                                    ? prod
                                      ? {
                                          ...x,
                                          productId: prod.id,
                                          description: prod.name,
                                          unitListPriceMajor: (
                                            prod.salePriceCents / 100
                                          ).toFixed(2),
                                        }
                                      : { ...x, productId: null }
                                    : x
                                )
                              );
                            }}
                            className="h-8 rounded-md border border-input bg-card px-2 text-[11px]"
                          >
                            <option value="">
                              Elegir producto de stock (descuenta 1-a-1)...
                            </option>
                            {resaleProducts.map((p) => (
                              <option
                                key={p.id}
                                value={p.id}
                                disabled={p.currentStock <= 0}
                              >
                                {p.name} · Stock: {p.currentStock} ·{" "}
                                {formatCents(p.salePriceCents, currency)}
                              </option>
                            ))}
                          </select>
                        ) : null}

                        <select
                          value={it.professionalId ?? ""}
                          onChange={(e) =>
                            setExtraItems((prev) =>
                              prev.map((x, i) =>
                                i === idx
                                  ? {
                                      ...x,
                                      professionalId: e.target.value || null,
                                    }
                                  : x
                              )
                            )
                          }
                          className="h-8 rounded-md border border-input bg-card px-2 text-[11px]"
                        >
                          <option value="">
                            Vendido por: Recepción / Sin asignar
                          </option>
                          {data.professionals.map((pr) => (
                            <option key={pr.id} value={pr.id}>
                              Vendido por: {pr.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>

              {/* Medios de pago combinados */}
              <div className="space-y-2.5 border-t border-border pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label className="flex items-center gap-1.5">
                    <CreditCard className="h-4 w-4 text-primary" />
                    Medios de pago combinados
                  </Label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setPaymentLines([
                        ...paymentLines,
                        {
                          paymentMethod: "MERCADO_PAGO_QR",
                          appliedToDebtMajor:
                            remainingDuePreviewCents > 0
                              ? (remainingDuePreviewCents / 100).toFixed(2)
                              : "",
                          adjustmentBps:
                            methodConfigMap.get("MERCADO_PAGO_QR")
                              ?.defaultAdjustmentBps ?? 0,
                          reference: "",
                        },
                      ])
                    }
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Combinar otro medio
                  </Button>
                </div>

                {activeClient && activeClient.walletBalanceCents > 0 ? (
                  <div className="rounded-lg border border-primary/30 bg-accent/50 px-3 py-2 text-xs text-accent-foreground">
                    <strong>{activeClient.fullName}</strong> tiene{" "}
                    <strong>
                      {formatCents(activeClient.walletBalanceCents, currency)}
                    </strong>{" "}
                    de Saldo a Favor disponible (elegí &ldquo;Saldo a favor&rdquo;
                    como medio de pago).
                  </div>
                ) : null}

                {paymentLines.map((line, idx) => {
                  const cfg = methodConfigMap.get(line.paymentMethod);
                  const appliedPreview = parseMajorPreviewCents(
                    line.appliedToDebtMajor
                  );
                  const collectedPreview = previewCollectedCents(
                    appliedPreview,
                    line.paymentMethod,
                    line.adjustmentBps
                  );

                  return (
                    <div
                      key={idx}
                      className="space-y-2 rounded-lg border border-border bg-background p-3"
                    >
                      <div className="grid gap-2 sm:grid-cols-12">
                        <select
                          value={line.paymentMethod}
                          onChange={(e) => {
                            const code = e.target.value as PaymentMethodCode;
                            const nextCfg = methodConfigMap.get(code);
                            setPaymentLines((prev) =>
                              prev.map((x, i) =>
                                i === idx
                                  ? {
                                      ...x,
                                      paymentMethod: code,
                                      adjustmentBps:
                                        nextCfg?.defaultAdjustmentBps ?? 0,
                                    }
                                  : x
                              )
                            );
                          }}
                          className="h-9 rounded-md border border-input bg-card px-2 text-xs sm:col-span-4"
                        >
                          {activeMethods.map((m) => (
                            <option key={m.code} value={m.code}>
                              {m.label} (
                              {m.defaultAdjustmentBps > 0 ? "+" : ""}
                              {m.defaultAdjustmentBps / 100}%)
                            </option>
                          ))}
                        </select>

                        <Input
                          value={line.appliedToDebtMajor}
                          onChange={(e) =>
                            setPaymentLines((prev) =>
                              prev.map((x, i) =>
                                i === idx
                                  ? { ...x, appliedToDebtMajor: e.target.value }
                                  : x
                              )
                            )
                          }
                          placeholder="Cubre saldo ($)"
                          className="h-9 text-xs sm:col-span-3"
                        />

                        <Input
                          type="number"
                          step="0.5"
                          value={line.adjustmentBps / 100}
                          disabled={!cfg?.allowManualAdjustmentOverride}
                          onChange={(e) =>
                            setPaymentLines((prev) =>
                              prev.map((x, i) =>
                                i === idx
                                  ? {
                                      ...x,
                                      adjustmentBps: Math.round(
                                        Number(e.target.value) * 100
                                      ),
                                    }
                                  : x
                              )
                            )
                          }
                          title="Ajuste (%)"
                          className="h-9 text-xs sm:col-span-2"
                        />

                        <Input
                          value={line.reference}
                          onChange={(e) =>
                            setPaymentLines((prev) =>
                              prev.map((x, i) =>
                                i === idx
                                  ? { ...x, reference: e.target.value }
                                  : x
                              )
                            )
                          }
                          placeholder={
                            line.paymentMethod === "VOUCHER"
                              ? "Código Gift Card (GIFT-...)"
                              : "Ref."
                          }
                          className="h-9 text-xs sm:col-span-2"
                        />

                        {paymentLines.length > 1 ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-9 w-9 sm:col-span-1"
                            onClick={() =>
                              setPaymentLines(
                                paymentLines.filter((_, i) => i !== idx)
                              )
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                      </div>

                      <p className="font-mono text-[11px] text-muted-foreground">
                        {isRealCashflowMethod(line.paymentMethod)
                          ? `Ajuste ${line.adjustmentBps / 100}% → A cobrar realmente: ${formatCents(collectedPreview, currency)}`
                          : line.paymentMethod === "VOUCHER"
                            ? `Canje Gift Card / Voucher: cubre ${formatCents(appliedPreview, currency)} sin inflar caja`
                            : `Canje no-cashflow: cubre ${formatCents(appliedPreview, currency)} sin sumar efectivo/banco`}
                      </p>
                    </div>
                  );
                })}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label>Descuento manual ({currency})</Label>
                  <Input
                    value={manualDiscountMajor}
                    onChange={(e) => setManualDiscountMajor(e.target.value)}
                    placeholder="0"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Notas del ticket</Label>
                  <Input
                    value={saleNotes}
                    onChange={(e) => setSaleNotes(e.target.value)}
                    placeholder="Opcional..."
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Resumen Ticket */}
          <Card className="h-fit lg:col-span-2">
            <CardHeader>
              <CardTitle className="text-base">Resumen del Cobro</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">
                    Subtotal servicios + extras
                  </span>
                  <span className="font-mono">
                    {formatCents(
                      apptItemsTotalCents + extraItemsTotalCents,
                      currency
                    )}
                  </span>
                </div>
                {manualDiscCents > 0 ? (
                  <div className="flex justify-between text-emerald-800">
                    <span>Descuento manual</span>
                    <span className="font-mono">
                      −{formatCents(manualDiscCents, currency)}
                    </span>
                  </div>
                ) : null}
                {appliedDepositCents > 0 ? (
                  <div className="flex justify-between text-primary">
                    <span>Seña previa aplicada</span>
                    <span className="font-mono">
                      −{formatCents(appliedDepositCents, currency)}
                    </span>
                  </div>
                ) : null}
                <div className="flex justify-between border-t border-border pt-2 text-sm font-semibold">
                  <span>Saldo a cubrir</span>
                  <span className="font-mono">
                    {formatCents(balanceBeforeNewPayments, currency)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">
                    Total real a cobrar hoy (con desc./recargos)
                  </span>
                  <span className="font-mono font-bold text-primary">
                    {formatCents(totalRealCollectedPreviewCents, currency)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Saldo restante</span>
                  <span
                    className={cn(
                      "font-mono font-semibold",
                      remainingDuePreviewCents < 0
                        ? "text-destructive"
                        : "text-foreground"
                    )}
                  >
                    {formatCents(remainingDuePreviewCents, currency)}
                  </span>
                </div>
              </div>

              <Button
                type="button"
                className="w-full"
                size="lg"
                disabled={isPending || remainingDuePreviewCents < 0}
                onClick={() => {
                  startTransition(async () => {
                    const res = await createSaleAction(tenantSlug, {
                      appointmentId:
                        posMode === "appointment" ? selectedApptId || null : null,
                      clientId:
                        posMode === "walkin" ? walkinClientId || null : null,
                      packCoverages:
                        posMode === "appointment" ? packCoverages : {},
                      items: extraItems,
                      manualDiscountMajor,
                      payments: paymentLines,
                      notes: saleNotes || null,
                    });
                    notify(res);
                    if (res.ok) {
                      setExtraItems([]);
                      setManualDiscountMajor("");
                      setSaleNotes("");
                      setPaymentLines([
                        {
                          paymentMethod: "CASH",
                          appliedToDebtMajor: "",
                          adjustmentBps:
                            methodConfigMap.get("CASH")?.defaultAdjustmentBps ??
                            -1000,
                          reference: "",
                        },
                      ]);
                    }
                  });
                }}
              >
                <CheckCircle2 className="h-4 w-4" />
                Registrar cobro
              </Button>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* TAB 3: GASTOS CHICOS */}
      {activeTab === "expenses" ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Registrar gasto chico</CardTitle>
              <CardDescription>
                Los gastos en efectivo descuentan automáticamente del arqueo
                esperado en cajón.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                action={(fd) => {
                  startTransition(async () => {
                    const res = await createExpenseAction(tenantSlug, fd);
                    notify(res);
                  });
                }}
                className="space-y-3"
              >
                <div className="space-y-1">
                  <Label>Categoría</Label>
                  <select
                    name="category"
                    defaultValue="SUPPLIES"
                    className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                  >
                    {(
                      Object.keys(EXPENSE_CATEGORY_LABELS) as ExpenseCategory[]
                    ).map((cat) => (
                      <option key={cat} value={cat}>
                        {EXPENSE_CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <Label>Descripción</Label>
                  <Input
                    name="description"
                    placeholder="Ej. Café, agua y algodones"
                    required
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>Monto ({currency})</Label>
                    <Input name="amountMajor" placeholder="4500" required />
                  </div>
                  <div className="space-y-1">
                    <Label>Medio de pago</Label>
                    <select
                      name="paymentMethod"
                      defaultValue="CASH"
                      className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                    >
                      {data.realCashflowMethods.map((code) => (
                        <option key={code} value={code}>
                          {PAYMENT_METHOD_LABELS[code]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <Label>Comprobante privado (opcional)</Label>
                  <Input
                    name="receiptFile"
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                  />
                </div>

                <Button type="submit" className="w-full" disabled={isPending}>
                  <Plus className="h-4 w-4" />
                  Registrar gasto
                </Button>
              </form>
            </CardContent>
          </Card>

          <div className="space-y-3 lg:col-span-3">
            {data.recentExpenses.length === 0 ? (
              <Card>
                <CardContent className="p-8 text-center text-sm text-muted-foreground">
                  No hay gastos registrados.
                </CardContent>
              </Card>
            ) : (
              data.recentExpenses.map((exp) => (
                <Card
                  key={exp.id}
                  className={exp.voidedAtIso ? "opacity-60" : undefined}
                >
                  <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          {exp.description}
                        </span>
                        <Badge variant="secondary">
                          {EXPENSE_CATEGORY_LABELS[exp.category]}
                        </Badge>
                        {exp.voidedAtIso ? (
                          <Badge variant="destructive">Anulado</Badge>
                        ) : null}
                      </div>
                      <p className="font-mono text-[11px] text-muted-foreground">
                        {formatDateTimeInTenantTz(exp.spentAtIso, timezone)} ·{" "}
                        {PAYMENT_METHOD_LABELS[exp.paymentMethod]} · por{" "}
                        {exp.createdByName}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-foreground">
                        −{formatCents(exp.amountCents, currency)}
                      </span>
                      {exp.receiptUrl ? (
                        <Button asChild size="sm" variant="outline">
                          <a
                            href={exp.receiptUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </Button>
                      ) : null}
                      {isOwner && !exp.voidedAtIso ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            const reason = window.prompt(
                              "Motivo de anulación del gasto:"
                            );
                            if (!reason) return;
                            startTransition(async () => {
                              const res = await voidExpenseAction(
                                tenantSlug,
                                exp.id,
                                reason
                              );
                              notify(res);
                            });
                          }}
                        >
                          <Ban className="h-3.5 w-3.5" />
                        </Button>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        </div>
      ) : null}

      {/* TAB 4: HISTORIAL, REPORTES Y CONFIGURACIÓN (SOLO OWNER) */}
      {activeTab === "history" && isOwner ? (
        <div className="space-y-6">
          {ownerReports ? (
            <div className="grid gap-4 sm:grid-cols-3">
              {(
                [
                  ["Hoy", ownerReports.today],
                  ["Últimos 7 días", ownerReports.week],
                  ["Últimos 30 días", ownerReports.month],
                ] as const
              ).map(([label, rep]) => (
                <Card key={label}>
                  <CardContent className="space-y-1 p-4 text-xs">
                    <p className="font-semibold text-muted-foreground">
                      Ingresos reales ({label})
                    </p>
                    <p className="text-xl font-bold text-foreground">
                      {formatCents(rep.totalRealCollectedCents, currency)}
                    </p>
                    <p className="text-muted-foreground">
                      Gastos: {formatCents(rep.totalExpensesCents, currency)} ·
                      Señas: {formatCents(rep.byConcept.depositsReceivedCents, currency)}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : null}

          {/* PaymentMethodConfig Editor */}
          <Card>
            <CardHeader>
              <CardTitle>
                Descuentos y recargos por medio de pago
              </CardTitle>
              <CardDescription>
                Ej. -10% para Efectivo, +15% para Tarjeta de Crédito. Saldo a
                favor y Voucher permanecen siempre en 0%.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {methodEdits.map((row, idx) => {
                const real = isRealCashflowMethod(row.code);
                return (
                  <div
                    key={row.code}
                    className="grid items-center gap-2 rounded-lg border border-border bg-background p-3 sm:grid-cols-12"
                  >
                    <span className="font-mono text-xs font-semibold sm:col-span-2">
                      {row.code}
                    </span>
                    <Input
                      value={row.label}
                      onChange={(e) =>
                        setMethodEdits((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, label: e.target.value } : x
                          )
                        )
                      }
                      className="h-8 text-xs sm:col-span-4"
                    />
                    <div className="flex items-center gap-1 sm:col-span-2">
                      <Input
                        type="number"
                        step="0.5"
                        disabled={!real}
                        value={row.percentStr}
                        onChange={(e) =>
                          setMethodEdits((prev) =>
                            prev.map((x, i) =>
                              i === idx
                                ? { ...x, percentStr: e.target.value }
                                : x
                            )
                          )
                        }
                        className="h-8 text-xs"
                      />
                      <span className="text-xs text-muted-foreground">%</span>
                    </div>
                    <label className="flex items-center gap-1.5 text-xs sm:col-span-2">
                      <input
                        type="checkbox"
                        checked={row.isActive}
                        onChange={(e) =>
                          setMethodEdits((prev) =>
                            prev.map((x, i) =>
                              i === idx
                                ? { ...x, isActive: e.target.checked }
                                : x
                            )
                          )
                        }
                      />
                      Activo
                    </label>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="sm:col-span-2"
                      disabled={isPending}
                      onClick={() => {
                        startTransition(async () => {
                          const res = await updatePaymentMethodConfigAction(
                            tenantSlug,
                            {
                              code: row.code,
                              label: row.label,
                              defaultAdjustmentBps: real
                                ? Math.round(Number(row.percentStr) * 100)
                                : 0,
                              allowManualAdjustmentOverride: real
                                ? row.allowManualAdjustmentOverride
                                : false,
                              isActive: row.isActive,
                            }
                          );
                          notify(res);
                        });
                      }}
                    >
                      Guardar
                    </Button>
                  </div>
                );
              })}
            </CardContent>
          </Card>

          {/* Cierres pasados */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <History className="h-4 w-4 text-primary" />
                Historial de cierres de caja ({data.closedSessions.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {data.closedSessions.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Aún no hay cajas cerradas.
                </p>
              ) : (
                data.closedSessions.map((s) => (
                  <div
                    key={s.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background p-3.5 text-xs"
                  >
                    <div className="space-y-0.5">
                      <p className="font-mono font-semibold text-foreground">
                        {formatDateTimeInTenantTz(s.openedAtIso, timezone)} →{" "}
                        {s.closedAtIso
                          ? formatDateTimeInTenantTz(s.closedAtIso, timezone)
                          : "-"}
                      </p>
                      <p className="text-muted-foreground">
                        Abrió: {s.openedByName} · Cerró: {s.closedByName ?? "-"}
                        {s.closingNotes ? ` · "${s.closingNotes}"` : ""}
                      </p>
                    </div>
                    <div className="text-right font-mono">
                      <p>
                        Esperado:{" "}
                        {formatCents(s.expectedCashCents ?? 0, currency)} ·
                        Contado:{" "}
                        {formatCents(s.countedCashCents ?? 0, currency)}
                      </p>
                      <Badge
                        variant={
                          (s.cashDifferenceCents ?? 0) === 0
                            ? "accent"
                            : "warning"
                        }
                      >
                        Dif.:{" "}
                        {formatCents(s.cashDifferenceCents ?? 0, currency)}
                      </Badge>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
