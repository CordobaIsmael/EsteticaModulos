"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type {
  CommissionRuleScope,
  CommissionSettlementStatus,
  CommissionSourceType,
} from "@prisma/client";
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  Calculator,
  CheckCircle2,
  Cpu,
  Download,
  FileSpreadsheet,
  History,
  Plus,
  Settings,
  Trash2,
  Wallet,
} from "lucide-react";
import {
  approveSettlementAction,
  createCommissionRuleAction,
  createSettlementAction,
  deleteCommissionRuleAction,
  markSettlementPaidAction,
  updateCommissionPolicyAction,
  updateCommissionRuleAction,
  voidSettlementAction,
} from "@/app/t/[slug]/commissions/actions";
import {
  COMMISSION_SCOPE_LABELS,
  COMMISSION_SOURCE_LABELS,
  formatBpsPercent,
} from "@/modules/commissions/calculator";
import type { getCommissionsWorkspaceData } from "@/modules/commissions/service";
import {
  addDaysToDateKey,
  formatDateInTenantTz,
  formatDateTimeInTenantTz,
  getWeekDateKeys,
} from "@/shared/lib/date";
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

type CommissionsData = Awaited<ReturnType<typeof getCommissionsWorkspaceData>>;
type TabKey = "preview" | "history" | "rules";

const STATUS_META: Record<
  CommissionSettlementStatus,
  { label: string; className: string }
> = {
  DRAFT: {
    label: "Borrador",
    className: "border-slate-300 bg-slate-100 text-slate-800",
  },
  APPROVED: {
    label: "Aprobada",
    className: "border-blue-200 bg-blue-50 text-blue-800",
  },
  PAID: {
    label: "Pagada",
    className: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
  VOIDED: {
    label: "Anulada",
    className: "border-red-200 bg-red-50 text-red-700",
  },
};

const SOURCE_BADGE_STYLES: Record<CommissionSourceType, string> = {
  SINGLE_SERVICE: "border-teal-200 bg-teal-50 text-teal-800",
  PACK_SESSION: "border-indigo-200 bg-indigo-50 text-indigo-800",
  PACK_SALE: "border-violet-200 bg-violet-50 text-violet-800",
  PRODUCT_SALE: "border-amber-200 bg-amber-50 text-amber-800",
};

const PAYMENT_METHOD_OPTIONS = [
  { value: "TRANSFER", label: "Transferencia / Alias" },
  { value: "CASH", label: "Efectivo (descuenta del cajón si caja abierta)" },
  { value: "MERCADO_PAGO_QR", label: "Mercado Pago" },
  { value: "DEBIT", label: "Débito" },
  { value: "CREDIT", label: "Crédito" },
] as const;

function percentStrToBps(raw: string): number {
  const n = Number(raw.trim().replace(",", "."));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(10000, Math.round(n * 100));
}

function bpsToPercentInput(bps: number): string {
  return (bps / 100).toString();
}

function majorSignedToCents(raw: string): number {
  const trimmed = raw.trim().replace(",", ".");
  if (!trimmed) return 0;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function CommissionsWorkspace(props: {
  tenantSlug: string;
  currency: string;
  timezone: string;
  todayKey: string;
  fromDate: string;
  toDate: string;
  selectedProfessionalId: string | null;
  data: CommissionsData;
}) {
  const {
    tenantSlug,
    currency,
    timezone,
    todayKey,
    fromDate,
    toDate,
    selectedProfessionalId,
    data,
  } = props;

  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [activeTab, setActiveTab] = useState<TabKey>("preview");
  const [feedback, setFeedback] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  // Range controls
  const [filterFrom, setFilterFrom] = useState(fromDate);
  const [filterTo, setFilterTo] = useState(toDate);
  const [filterProfId, setFilterProfId] = useState(selectedProfessionalId ?? "");

  // Settlement creation inline drawer (per professional)
  const [settlingProfId, setSettlingProfId] = useState<string | null>(null);
  const [manualAdjMajor, setManualAdjMajor] = useState("0");
  const [manualAdjNotes, setManualAdjNotes] = useState("");
  const [initialStatus, setInitialStatus] = useState<"DRAFT" | "APPROVED">(
    "APPROVED"
  );

  // History actions
  const [expandedSettlementId, setExpandedSettlementId] = useState<
    string | null
  >(null);
  const [payingSettlementId, setPayingSettlementId] = useState<string | null>(
    null
  );
  const [payMethod, setPayMethod] = useState<
    "CASH" | "TRANSFER" | "MERCADO_PAGO_QR" | "DEBIT" | "CREDIT"
  >("TRANSFER");
  const [recordAsExpense, setRecordAsExpense] = useState(true);
  const [voidingSettlementId, setVoidingSettlementId] = useState<string | null>(
    null
  );
  const [voidReason, setVoidReason] = useState("");

  // Policy form
  const [defaultServicePct, setDefaultServicePct] = useState(
    bpsToPercentInput(data.policy.defaultServiceBps)
  );
  const [defaultEquipPct, setDefaultEquipPct] = useState(
    bpsToPercentInput(data.policy.defaultEquipmentServiceBps)
  );
  const [defaultProdPct, setDefaultProdPct] = useState(
    bpsToPercentInput(data.policy.defaultProductSaleBps)
  );
  const [packSaleEnabled, setPackSaleEnabled] = useState(
    data.policy.packSaleCommissionEnabled
  );
  const [defaultPackSalePct, setDefaultPackSalePct] = useState(
    bpsToPercentInput(data.policy.defaultPackSaleBps)
  );
  const [deductCashDisc, setDeductCashDisc] = useState(
    data.policy.deductCashDiscountFromBase
  );

  // New Rule form
  const [ruleProfId, setRuleProfId] = useState("");
  const [ruleServiceId, setRuleServiceId] = useState("");
  const [ruleScope, setRuleScope] = useState<CommissionRuleScope>("SERVICE");
  const [ruleMode, setRuleMode] = useState<"PERCENT" | "FIXED">("PERCENT");
  const [rulePct, setRulePct] = useState("25");
  const [ruleFixedMajor, setRuleFixedMajor] = useState("");

  function notify(res: { ok: boolean; message?: string; error?: string }) {
    setFeedback(
      res.ok
        ? { type: "ok", text: res.message ?? "Operación completada." }
        : { type: "error", text: res.error ?? "No se pudo completar." }
    );
    if (res.ok) {
      router.refresh();
    }
  }

  function applyRange(nextFrom: string, nextTo: string, nextProf = filterProfId) {
    setFilterFrom(nextFrom);
    setFilterTo(nextTo);
    const qs = new URLSearchParams();
    qs.set("from", nextFrom);
    qs.set("to", nextTo);
    if (nextProf) qs.set("professionalId", nextProf);
    router.push(`/t/${tenantSlug}/commissions?${qs.toString()}`);
  }

  function applyPreset(preset: "this_week" | "last_week" | "this_month") {
    if (preset === "this_week") {
      const week = getWeekDateKeys(todayKey);
      applyRange(week[0]!, week[6]!);
      return;
    }
    if (preset === "last_week") {
      const week = getWeekDateKeys(addDaysToDateKey(todayKey, -7));
      applyRange(week[0]!, week[6]!);
      return;
    }
    const monthStart = `${todayKey.slice(0, 7)}-01`;
    applyRange(monthStart, todayKey);
  }

  const allPreviewItems = data.preview.professionals.flatMap((p) => p.items);
  const nonVoidedPaidTotal = data.settlements
    .filter((s) => s.status === "PAID")
    .reduce((acc, s) => acc + s.totalPayableCents, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-primary">
            Módulo Comisiones · Exclusivo Dueña
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Comisiones y Liquidaciones
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Cálculo exacto sobre sesiones ejecutadas, packs prorrateados,
            aparatología y ventas de reventa — sin duplicaciones.
          </p>
        </div>

        <Badge variant="outline" className="w-fit font-mono text-xs">
          {fromDate} → {toDate}
        </Badge>
      </div>

      {/* KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">
              Pendiente de liquidar (período)
            </p>
            <p className="mt-1 text-xl font-bold text-primary">
              {formatCents(data.preview.totalCommissionCents, currency)}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {data.preview.totalItemsCount} ítem(s) en{" "}
              {data.preview.professionals.length} profesional(es)
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">
              Base comisionable del período
            </p>
            <p className="mt-1 text-xl font-bold text-foreground">
              {formatCents(data.preview.totalGrossBaseCents, currency)}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Sin recargos financieros de tarjeta
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">
              Liquidaciones pagadas (hist.)
            </p>
            <p className="mt-1 text-xl font-bold text-emerald-700">
              {formatCents(nonVoidedPaidTotal, currency)}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {data.settlements.filter((s) => s.status === "PAID").length}{" "}
              pagada(s) · {data.settlements.length} registradas
            </p>
          </CardContent>
        </Card>

        <Card
          className={
            data.preview.unbilledCompletedItems.length > 0
              ? "border-amber-300 bg-amber-50/40"
              : undefined
          }
        >
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">
              Completados sin facturar
            </p>
            <p
              className={cn(
                "mt-1 text-xl font-bold",
                data.preview.unbilledCompletedItems.length > 0
                  ? "text-amber-700"
                  : "text-foreground"
              )}
            >
              {data.preview.unbilledCompletedItems.length}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Turnos cerrados aún sin venta/pack
            </p>
          </CardContent>
        </Card>
      </div>

      {feedback ? (
        <div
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

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-border pb-3">
        {(
          [
            {
              key: "preview" as const,
              label: "Previsualizar y Liquidar",
              icon: <Calculator className="h-4 w-4" />,
            },
            {
              key: "history" as const,
              label: `Historial (${data.settlements.length})`,
              icon: <History className="h-4 w-4" />,
            },
            {
              key: "rules" as const,
              label: `Políticas y Reglas (${data.rules.length})`,
              icon: <Settings className="h-4 w-4" />,
            },
          ] as const
        ).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => {
              setActiveTab(t.key);
              setFeedback(null);
            }}
            className={cn(
              "inline-flex cursor-pointer items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors",
              activeTab === t.key
                ? "bg-primary text-primary-foreground"
                : "bg-card text-muted-foreground hover:bg-secondary hover:text-foreground"
            )}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {/* ==================================================================== */}
      {/* TAB 1: PREVISUALIZAR Y LIQUIDAR                                      */}
      {/* ==================================================================== */}
      {activeTab === "preview" ? (
        <div className="space-y-6">
          {/* Selector de rango y profesional */}
          <Card>
            <CardContent className="space-y-4 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  Rango rápido:
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => applyPreset("this_week")}
                >
                  Esta semana
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => applyPreset("last_week")}
                >
                  Semana pasada
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => applyPreset("this_month")}
                >
                  Este mes
                </Button>
              </div>

              <div className="grid gap-3 sm:grid-cols-4 sm:items-end">
                <div className="space-y-1">
                  <Label>Desde</Label>
                  <Input
                    type="date"
                    value={filterFrom}
                    onChange={(e) => setFilterFrom(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Hasta</Label>
                  <Input
                    type="date"
                    value={filterTo}
                    onChange={(e) => setFilterTo(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Profesional</Label>
                  <select
                    value={filterProfId}
                    onChange={(e) => setFilterProfId(e.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm"
                  >
                    <option value="">Todas las profesionales</option>
                    {data.professionals.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <Button
                  type="button"
                  onClick={() => applyRange(filterFrom, filterTo, filterProfId)}
                >
                  Calcular período
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Advertencia de turnos completados sin facturar */}
          {data.preview.unbilledCompletedItems.length > 0 ? (
            <Card className="border-amber-300 bg-amber-50/60">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm text-amber-900">
                  <AlertTriangle className="h-4 w-4 text-amber-700" />
                  Turnos completados sin facturar (
                  {data.preview.unbilledCompletedItems.length})
                </CardTitle>
                <CardDescription className="text-xs text-amber-800">
                  Estos bloques están en estado Completado pero aún no tienen un
                  cobro registrado en Caja ni consumo de Pack, por lo que no se
                  incluyen todavía en la liquidación.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {data.preview.unbilledCompletedItems.map((u) => (
                  <div
                    key={u.appointmentItemId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-medium text-foreground">
                        {u.professionalName}
                      </span>{" "}
                      · {u.serviceName} ({u.clientName}) ·{" "}
                      <span className="font-mono text-muted-foreground">
                        {formatDateTimeInTenantTz(u.occurredAtIso, timezone)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-medium">
                        {formatCents(u.listPriceCents, currency)}
                      </span>
                      <Button asChild size="sm" variant="outline">
                        <Link
                          href={`/t/${tenantSlug}/billing?appointmentId=${u.appointmentId}`}
                        >
                          Cobrar en Caja
                        </Link>
                      </Button>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}

          {/* Tarjetas resumen por profesional */}
          {data.preview.professionals.length === 0 ? (
            <Card>
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                No hay ítems comisionables pendientes de liquidar en el rango{" "}
                <span className="font-mono">
                  {fromDate} → {toDate}
                </span>
                .
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {data.preview.professionals.map((prof) => {
                const isSettling = settlingProfId === prof.professionalId;
                const previewAdjCents = isSettling
                  ? majorSignedToCents(manualAdjMajor)
                  : 0;
                const previewFinalPayable =
                  prof.commissionSubtotalCents + previewAdjCents;

                return (
                  <Card key={prof.professionalId}>
                    <CardHeader className="pb-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="h-3 w-3 rounded-full"
                            style={{ backgroundColor: prof.colorHex }}
                          />
                          <div>
                            <CardTitle className="text-base">
                              {prof.professionalName}
                            </CardTitle>
                            <CardDescription className="text-xs">
                              {prof.itemsCount} ítem(s) · Base{" "}
                              {formatCents(prof.grossBaseCents, currency)}
                            </CardDescription>
                          </div>
                        </div>

                        <div className="text-right">
                          <p className="text-xs text-muted-foreground">
                            Comisión
                          </p>
                          <p className="text-lg font-bold text-primary">
                            {formatCents(
                              prof.commissionSubtotalCents,
                              currency
                            )}
                          </p>
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <div className="flex flex-wrap gap-1.5">
                        {prof.singleServiceCount > 0 ? (
                          <Badge
                            variant="outline"
                            className={SOURCE_BADGE_STYLES.SINGLE_SERVICE}
                          >
                            {prof.singleServiceCount} sesión suelta
                          </Badge>
                        ) : null}
                        {prof.packSessionCount > 0 ? (
                          <Badge
                            variant="outline"
                            className={SOURCE_BADGE_STYLES.PACK_SESSION}
                          >
                            {prof.packSessionCount} sesión pack
                          </Badge>
                        ) : null}
                        {prof.packSaleCount > 0 ? (
                          <Badge
                            variant="outline"
                            className={SOURCE_BADGE_STYLES.PACK_SALE}
                          >
                            {prof.packSaleCount} venta pack
                          </Badge>
                        ) : null}
                        {prof.productSaleCount > 0 ? (
                          <Badge
                            variant="outline"
                            className={SOURCE_BADGE_STYLES.PRODUCT_SALE}
                          >
                            {prof.productSaleCount} producto
                          </Badge>
                        ) : null}
                      </div>

                      {!isSettling ? (
                        <Button
                          type="button"
                          size="sm"
                          className="w-full"
                          onClick={() => {
                            setSettlingProfId(prof.professionalId);
                            setManualAdjMajor("0");
                            setManualAdjNotes("");
                            setInitialStatus("APPROVED");
                          }}
                        >
                          <FileSpreadsheet className="h-4 w-4" />
                          Generar liquidación
                        </Button>
                      ) : (
                        <div className="space-y-3 rounded-lg border border-primary/30 bg-accent/30 p-3">
                          <p className="text-xs font-semibold text-foreground">
                            Confirmar liquidación ({fromDate} a {toDate})
                          </p>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <div className="space-y-1">
                              <Label className="text-xs">
                                Ajuste manual (+ bono / - adelanto)
                              </Label>
                              <Input
                                value={manualAdjMajor}
                                onChange={(e) =>
                                  setManualAdjMajor(e.target.value)
                                }
                                placeholder="0"
                              />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs">Estado inicial</Label>
                              <select
                                value={initialStatus}
                                onChange={(e) =>
                                  setInitialStatus(
                                    e.target.value as "DRAFT" | "APPROVED"
                                  )
                                }
                                className="h-9 w-full rounded-md border border-input bg-card px-2 text-xs"
                              >
                                <option value="APPROVED">Aprobada</option>
                                <option value="DRAFT">Borrador</option>
                              </select>
                            </div>
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">
                              Motivo del ajuste (opcional)
                            </Label>
                            <Input
                              value={manualAdjNotes}
                              onChange={(e) =>
                                setManualAdjNotes(e.target.value)
                              }
                              placeholder="Ej. Bono puntualidad o adelanto..."
                            />
                          </div>
                          <div className="flex items-center justify-between rounded-md bg-card px-3 py-2 text-xs">
                            <span className="font-medium">Total a pagar:</span>
                            <span className="font-mono text-sm font-bold text-primary">
                              {formatCents(previewFinalPayable, currency)}
                            </span>
                          </div>
                          <div className="flex gap-2">
                            <Button
                              type="button"
                              size="sm"
                              disabled={isPending || previewFinalPayable < 0}
                              onClick={() => {
                                startTransition(async () => {
                                  const res = await createSettlementAction(
                                    tenantSlug,
                                    {
                                      professionalId: prof.professionalId,
                                      fromDate,
                                      toDate,
                                      initialStatus,
                                      manualAdjustmentCents: previewAdjCents,
                                      adjustmentNotes:
                                        manualAdjNotes.trim() || null,
                                    }
                                  );
                                  notify(res);
                                  if (res.ok) {
                                    setSettlingProfId(null);
                                    setActiveTab("history");
                                  }
                                });
                              }}
                            >
                              Confirmar y congelar
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setSettlingProfId(null)}
                            >
                              Cancelar
                            </Button>
                          </div>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}

          {/* Tabla detallada de ítems devengados */}
          {allPreviewItems.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Detalle de ítems devengados ({allPreviewItems.length})
                </CardTitle>
                <CardDescription>
                  Cada fila muestra la regla exacta aplicada según la
                  precedencia configurada.
                </CardDescription>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Fecha</th>
                      <th className="py-2 pr-3 font-medium">Profesional</th>
                      <th className="py-2 pr-3 font-medium">Tipo</th>
                      <th className="py-2 pr-3 font-medium">Detalle</th>
                      <th className="py-2 pr-3 font-medium">Regla aplicada</th>
                      <th className="py-2 pr-3 text-right font-medium">Base</th>
                      <th className="py-2 text-right font-medium">Comisión</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {allPreviewItems.map((it) => (
                      <tr
                        key={`${it.sourceType}:${it.sourceId}`}
                        className="hover:bg-muted/30"
                      >
                        <td className="whitespace-nowrap py-2.5 pr-3 font-mono text-muted-foreground">
                          {formatDateTimeInTenantTz(it.occurredAtIso, timezone)}
                        </td>
                        <td className="py-2.5 pr-3 font-medium text-foreground">
                          {it.professionalName}
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="flex flex-wrap items-center gap-1">
                            <Badge
                              variant="outline"
                              className={cn(
                                "text-[10px]",
                                SOURCE_BADGE_STYLES[it.sourceType]
                              )}
                            >
                              {COMMISSION_SOURCE_LABELS[it.sourceType]}
                            </Badge>
                            {it.usesEquipment ? (
                              <Badge
                                variant="outline"
                                className="border-cyan-200 bg-cyan-50 text-[10px] text-cyan-800"
                              >
                                <Cpu className="mr-0.5 h-3 w-3" />
                                Aparatología
                              </Badge>
                            ) : null}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3">
                          <p className="font-medium text-foreground">
                            {it.description}
                          </p>
                          {it.clientName ? (
                            <p className="text-[11px] text-muted-foreground">
                              {it.clientName}
                            </p>
                          ) : null}
                        </td>
                        <td className="py-2.5 pr-3 text-muted-foreground">
                          {it.ruleSummary}
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3 text-right font-mono">
                          {formatCents(it.baseAmountCents, currency)}
                        </td>
                        <td className="whitespace-nowrap py-2.5 text-right font-mono font-semibold text-primary">
                          {formatCents(it.commissionCents, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : null}

      {/* ==================================================================== */}
      {/* TAB 2: HISTORIAL DE LIQUIDACIONES                                    */}
      {/* ==================================================================== */}
      {activeTab === "history" ? (
        <div className="space-y-4">
          {data.settlements.length === 0 ? (
            <Card>
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                Todavía no generaste ninguna liquidación de comisiones.
              </CardContent>
            </Card>
          ) : (
            data.settlements.map((s) => {
              const statusMeta = STATUS_META[s.status];
              const isExpanded = expandedSettlementId === s.id;
              const isPaying = payingSettlementId === s.id;
              const isVoiding = voidingSettlementId === s.id;

              return (
                <Card key={s.id}>
                  <CardContent className="space-y-3 p-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-semibold text-foreground">
                            {s.professionalName}
                          </h3>
                          <Badge
                            variant="outline"
                            className={statusMeta.className}
                          >
                            {statusMeta.label}
                          </Badge>
                          {s.expenseId ? (
                            <Badge variant="outline" className="text-[10px]">
                              Egreso en Caja
                            </Badge>
                          ) : null}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Período:{" "}
                          <span className="font-mono">
                            {formatDateInTenantTz(s.periodStartIso, timezone)} →{" "}
                            {formatDateInTenantTz(s.periodEndIso, timezone)}
                          </span>{" "}
                          · {s.items.length} ítem(s) · Base{" "}
                          {formatCents(s.grossBaseCents, currency)}
                        </p>
                        {s.manualAdjustmentCents !== 0 ? (
                          <p className="text-xs text-muted-foreground">
                            Ajuste manual:{" "}
                            <span className="font-mono font-medium">
                              {s.manualAdjustmentCents > 0 ? "+" : ""}
                              {formatCents(s.manualAdjustmentCents, currency)}
                            </span>
                            {s.adjustmentNotes ? ` (${s.adjustmentNotes})` : ""}
                          </p>
                        ) : null}
                        {s.voidReason ? (
                          <p className="text-xs text-red-700">
                            Motivo anulación: {s.voidReason}
                          </p>
                        ) : null}
                      </div>

                      <div className="flex flex-col items-start gap-2 sm:items-end">
                        <p className="font-mono text-lg font-bold text-primary">
                          {formatCents(s.totalPayableCents, currency)}
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setExpandedSettlementId(isExpanded ? null : s.id)
                            }
                          >
                            {isExpanded ? "Ocultar detalle" : "Ver detalle"}
                          </Button>

                          <Button asChild size="sm" variant="outline">
                            <a
                              href={`/api/t/${tenantSlug}/commissions/settlements/${s.id}/csv`}
                            >
                              <Download className="h-3.5 w-3.5" />
                              CSV
                            </a>
                          </Button>

                          {s.status === "DRAFT" ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={isPending}
                              onClick={() => {
                                startTransition(async () => {
                                  const res = await approveSettlementAction(
                                    tenantSlug,
                                    s.id
                                  );
                                  notify(res);
                                });
                              }}
                            >
                              Aprobar
                            </Button>
                          ) : null}

                          {s.status === "DRAFT" || s.status === "APPROVED" ? (
                            <Button
                              type="button"
                              size="sm"
                              disabled={isPending}
                              onClick={() => {
                                setPayingSettlementId(isPaying ? null : s.id);
                                setVoidingSettlementId(null);
                              }}
                            >
                              <Wallet className="h-3.5 w-3.5" />
                              Marcar Pagada
                            </Button>
                          ) : null}

                          {s.status !== "VOIDED" ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="text-red-700 hover:bg-red-50"
                              disabled={isPending}
                              onClick={() => {
                                setVoidingSettlementId(isVoiding ? null : s.id);
                                setPayingSettlementId(null);
                                setVoidReason("");
                              }}
                            >
                              <Ban className="h-3.5 w-3.5" />
                              Anular
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    {/* Panel Marcar Pagada */}
                    {isPaying ? (
                      <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3">
                        <p className="text-xs font-semibold text-emerald-900">
                          Registrar pago de{" "}
                          {formatCents(s.totalPayableCents, currency)} a{" "}
                          {s.professionalName}
                        </p>
                        <div className="grid gap-3 sm:grid-cols-2 sm:items-center">
                          <div className="space-y-1">
                            <Label className="text-xs">Medio de pago</Label>
                            <select
                              value={payMethod}
                              onChange={(e) =>
                                setPayMethod(
                                  e.target.value as typeof payMethod
                                )
                              }
                              className="h-9 w-full rounded-md border border-input bg-card px-2 text-xs"
                            >
                              {PAYMENT_METHOD_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <label className="flex cursor-pointer items-center gap-2 pt-4 text-xs text-foreground">
                            <input
                              type="checkbox"
                              checked={recordAsExpense}
                              onChange={(e) =>
                                setRecordAsExpense(e.target.checked)
                              }
                              className="h-4 w-4 rounded border-input"
                            />
                            Registrar automáticamente como egreso en Caja
                          </label>
                        </div>
                        <div className="flex gap-2">
                          <Button
                            type="button"
                            size="sm"
                            disabled={isPending}
                            onClick={() => {
                              startTransition(async () => {
                                const res = await markSettlementPaidAction(
                                  tenantSlug,
                                  {
                                    settlementId: s.id,
                                    paymentMethod: payMethod,
                                    recordAsExpense,
                                  }
                                );
                                notify(res);
                                if (res.ok) setPayingSettlementId(null);
                              });
                            }}
                          >
                            Confirmar pago
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setPayingSettlementId(null)}
                          >
                            Cancelar
                          </Button>
                        </div>
                      </div>
                    ) : null}

                    {/* Panel Anular */}
                    {isVoiding ? (
                      <div className="space-y-2.5 rounded-lg border border-red-200 bg-red-50/50 p-3">
                        <p className="text-xs font-semibold text-red-900">
                          Anular liquidación (libera los ítems y anula el egreso
                          en Caja si corresponde)
                        </p>
                        <Input
                          value={voidReason}
                          onChange={(e) => setVoidReason(e.target.value)}
                          placeholder="Motivo obligatorio de anulación..."
                        />
                        <div className="flex gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            disabled={isPending || voidReason.trim().length < 3}
                            onClick={() => {
                              startTransition(async () => {
                                const res = await voidSettlementAction(
                                  tenantSlug,
                                  {
                                    settlementId: s.id,
                                    reason: voidReason,
                                  }
                                );
                                notify(res);
                                if (res.ok) setVoidingSettlementId(null);
                              });
                            }}
                          >
                            Confirmar anulación
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setVoidingSettlementId(null)}
                          >
                            Cancelar
                          </Button>
                        </div>
                      </div>
                    ) : null}

                    {/* Detalle congelado */}
                    {isExpanded ? (
                      <div className="overflow-x-auto border-t border-border pt-3">
                        <table className="w-full min-w-[680px] text-left text-xs">
                          <thead>
                            <tr className="border-b border-border text-muted-foreground">
                              <th className="py-1.5 pr-3">Fecha</th>
                              <th className="py-1.5 pr-3">Tipo</th>
                              <th className="py-1.5 pr-3">Descripción</th>
                              <th className="py-1.5 pr-3">Regla</th>
                              <th className="py-1.5 pr-3 text-right">Base</th>
                              <th className="py-1.5 text-right">Comisión</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {s.items.map((it) => (
                              <tr key={it.id}>
                                <td className="whitespace-nowrap py-2 pr-3 font-mono text-muted-foreground">
                                  {formatDateTimeInTenantTz(
                                    it.occurredAtIso,
                                    timezone
                                  )}
                                </td>
                                <td className="py-2 pr-3">
                                  <Badge
                                    variant="outline"
                                    className={cn(
                                      "text-[10px]",
                                      SOURCE_BADGE_STYLES[it.sourceType]
                                    )}
                                  >
                                    {COMMISSION_SOURCE_LABELS[it.sourceType]}
                                  </Badge>
                                </td>
                                <td className="py-2 pr-3">
                                  {it.description}
                                  {it.clientName ? ` · ${it.clientName}` : ""}
                                </td>
                                <td className="py-2 pr-3 text-muted-foreground">
                                  {it.ruleSummary}
                                </td>
                                <td className="whitespace-nowrap py-2 pr-3 text-right font-mono">
                                  {formatCents(it.baseAmountCents, currency)}
                                </td>
                                <td className="whitespace-nowrap py-2 text-right font-mono font-semibold">
                                  {formatCents(it.commissionCents, currency)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      ) : null}

      {/* ==================================================================== */}
      {/* TAB 3: POLÍTICAS Y REGLAS                                            */}
      {/* ==================================================================== */}
      {activeTab === "rules" ? (
        <div className="grid gap-6 lg:grid-cols-5">
          {/* Política general */}
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="text-base">
                Política por defecto de la estética
              </CardTitle>
              <CardDescription>
                Se aplica cuando no existe una regla más específica por
                profesional o servicio.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label className="text-xs">Servicio estándar (%)</Label>
                  <Input
                    value={defaultServicePct}
                    onChange={(e) => setDefaultServicePct(e.target.value)}
                    placeholder="30"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Con aparatología (%)</Label>
                  <Input
                    value={defaultEquipPct}
                    onChange={(e) => setDefaultEquipPct(e.target.value)}
                    placeholder="20"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Venta productos (%)</Label>
                  <Input
                    value={defaultProdPct}
                    onChange={(e) => setDefaultProdPct(e.target.value)}
                    placeholder="10"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Venta de pack (%)</Label>
                  <Input
                    value={defaultPackSalePct}
                    onChange={(e) => setDefaultPackSalePct(e.target.value)}
                    placeholder="5"
                    disabled={!packSaleEnabled}
                  />
                </div>
              </div>

              <div className="space-y-2.5 border-t border-border pt-3 text-xs">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={packSaleEnabled}
                    onChange={(e) => setPackSaleEnabled(e.target.checked)}
                    className="h-4 w-4 rounded border-input"
                  />
                  <span>
                    Comisionar venta de packs a la profesional vendedora
                  </span>
                </label>

                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={deductCashDisc}
                    onChange={(e) => setDeductCashDisc(e.target.checked)}
                    className="h-4 w-4 rounded border-input"
                  />
                  <span>
                    Descontar proporcionalmente el descuento en efectivo de la
                    base (los recargos de crédito nunca suman)
                  </span>
                </label>
              </div>

              <Button
                type="button"
                disabled={isPending}
                onClick={() => {
                  startTransition(async () => {
                    const res = await updateCommissionPolicyAction(tenantSlug, {
                      defaultServiceBps: percentStrToBps(defaultServicePct),
                      defaultEquipmentServiceBps:
                        percentStrToBps(defaultEquipPct),
                      defaultProductSaleBps: percentStrToBps(defaultProdPct),
                      packSaleCommissionEnabled: packSaleEnabled,
                      defaultPackSaleBps: percentStrToBps(defaultPackSalePct),
                      deductCashDiscountFromBase: deductCashDisc,
                    });
                    notify(res);
                  });
                }}
              >
                Guardar política
              </Button>
            </CardContent>
          </Card>

          {/* Reglas específicas */}
          <div className="space-y-4 lg:col-span-3">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Nueva regla específica
                </CardTitle>
                <CardDescription>
                  Precedencia: Profesional+Servicio → Profesional+Tipo →
                  Global+Servicio → Global+Tipo → Política default.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label className="text-xs">Alcance</Label>
                    <select
                      value={ruleScope}
                      onChange={(e) => {
                        const next = e.target.value as CommissionRuleScope;
                        setRuleScope(next);
                        if (next === "PRODUCT_SALE" || next === "PACK_SALE") {
                          setRuleServiceId("");
                        }
                      }}
                      className="h-9 w-full rounded-md border border-input bg-card px-2 text-xs"
                    >
                      {(
                        Object.entries(COMMISSION_SCOPE_LABELS) as Array<
                          [CommissionRuleScope, string]
                        >
                      ).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Profesional (opcional)</Label>
                    <select
                      value={ruleProfId}
                      onChange={(e) => setRuleProfId(e.target.value)}
                      className="h-9 w-full rounded-md border border-input bg-card px-2 text-xs"
                    >
                      <option value="">Todas (regla global)</option>
                      {data.professionals.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {ruleScope === "SERVICE" ||
                  ruleScope === "SERVICE_WITH_EQUIPMENT" ? (
                    <div className="space-y-1">
                      <Label className="text-xs">Servicio (opcional)</Label>
                      <select
                        value={ruleServiceId}
                        onChange={(e) => setRuleServiceId(e.target.value)}
                        className="h-9 w-full rounded-md border border-input bg-card px-2 text-xs"
                      >
                        <option value="">Cualquier servicio del alcance</option>
                        {data.services.map((svc) => (
                          <option key={svc.id} value={svc.id}>
                            {svc.name}
                            {svc.usesEquipment ? " (Aparatología)" : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}

                  <div className="space-y-1">
                    <Label className="text-xs">Modalidad</Label>
                    <div className="flex gap-2">
                      <select
                        value={ruleMode}
                        onChange={(e) =>
                          setRuleMode(e.target.value as "PERCENT" | "FIXED")
                        }
                        className="h-9 rounded-md border border-input bg-card px-2 text-xs"
                      >
                        <option value="PERCENT">% Porcentaje</option>
                        <option value="FIXED">$ Monto fijo</option>
                      </select>
                      {ruleMode === "PERCENT" ? (
                        <Input
                          value={rulePct}
                          onChange={(e) => setRulePct(e.target.value)}
                          placeholder="25"
                        />
                      ) : (
                        <Input
                          value={ruleFixedMajor}
                          onChange={(e) => setRuleFixedMajor(e.target.value)}
                          placeholder="5000"
                        />
                      )}
                    </div>
                  </div>
                </div>

                <Button
                  type="button"
                  size="sm"
                  disabled={isPending}
                  onClick={() => {
                    startTransition(async () => {
                      const res = await createCommissionRuleAction(tenantSlug, {
                        professionalId: ruleProfId || null,
                        serviceId:
                          ruleScope === "SERVICE" ||
                          ruleScope === "SERVICE_WITH_EQUIPMENT"
                            ? ruleServiceId || null
                            : null,
                        scope: ruleScope,
                        rateBps:
                          ruleMode === "PERCENT" ? percentStrToBps(rulePct) : 0,
                        fixedAmountCents:
                          ruleMode === "FIXED"
                            ? Math.max(0, majorSignedToCents(ruleFixedMajor))
                            : null,
                        isActive: true,
                      });
                      notify(res);
                      if (res.ok) {
                        setRuleProfId("");
                        setRuleServiceId("");
                        setRuleFixedMajor("");
                      }
                    });
                  }}
                >
                  <Plus className="h-4 w-4" />
                  Agregar regla
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Reglas configuradas ({data.rules.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {data.rules.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Sin reglas específicas. Se aplica la política por defecto.
                  </p>
                ) : (
                  data.rules.map((r) => (
                    <div
                      key={r.id}
                      className={cn(
                        "flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-xs",
                        r.isActive
                          ? "border-border bg-card"
                          : "border-border/60 bg-muted/40 opacity-70"
                      )}
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="outline" className="text-[10px]">
                            {COMMISSION_SCOPE_LABELS[r.scope]}
                          </Badge>
                          <span className="font-semibold text-foreground">
                            {r.professionalName ?? "Todas las profesionales"}
                          </span>
                          {r.serviceName ? (
                            <span className="text-muted-foreground">
                              · {r.serviceName}
                            </span>
                          ) : null}
                        </div>
                        <p className="font-mono text-primary">
                          {r.fixedAmountCents !== null
                            ? `Monto fijo: ${formatCents(r.fixedAmountCents, currency)}`
                            : `Tasa: ${formatBpsPercent(r.rateBps)}`}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isPending}
                          onClick={() => {
                            startTransition(async () => {
                              const res = await updateCommissionRuleAction(
                                tenantSlug,
                                { id: r.id, isActive: !r.isActive }
                              );
                              notify(res);
                            });
                          }}
                        >
                          {r.isActive ? "Pausar" : "Activar"}
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          className="h-8 w-8 text-red-700"
                          disabled={isPending}
                          onClick={() => {
                            startTransition(async () => {
                              const res = await deleteCommissionRuleAction(
                                tenantSlug,
                                r.id
                              );
                              notify(res);
                            });
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      ) : null}
    </div>
  );
}
