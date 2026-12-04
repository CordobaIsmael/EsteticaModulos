"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { PaymentMethodCode, Role } from "@prisma/client";
import {
  AlertCircle,
  CheckCircle2,
  CreditCard,
  Gift,
  MessageCircle,
  Package,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  buildGiftCardWhatsAppAction,
  cancelClientPackAction,
  consumePackSessionAction,
  createPackTemplateAction,
  issueGiftCardAction,
  lookupGiftCardAction,
  payClientPackBalanceAction,
  reversePackConsumptionAction,
  sellClientPackAction,
  updatePackTemplateAction,
  voidGiftCardAction,
} from "@/app/t/[slug]/packs/actions";
import type { getPacksWorkspaceData } from "@/modules/packs/service";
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
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";

type PacksData = Awaited<ReturnType<typeof getPacksWorkspaceData>>;
type PacksTab = "client_packs" | "gift_cards" | "templates";
type PackFilter = "ALL" | "ACTIVE" | "EXPIRING" | "PENDING_BALANCE" | "COMPLETED";

const PACK_STATUS_BADGE: Record<
  string,
  { label: string; variant: "default" | "secondary" | "destructive" | "outline" | "warning" }
> = {
  ACTIVE: { label: "Activo", variant: "default" },
  COMPLETED: { label: "Completado", variant: "secondary" },
  EXPIRED: { label: "Vencido", variant: "warning" },
  CANCELLED: { label: "Cancelado", variant: "destructive" },
};

const GIFT_STATUS_BADGE: Record<
  string,
  { label: string; variant: "default" | "secondary" | "destructive" | "outline" | "warning" }
> = {
  ACTIVE: { label: "Activa", variant: "default" },
  REDEEMED: { label: "Canjeada", variant: "secondary" },
  EXPIRED: { label: "Vencida", variant: "warning" },
  VOIDED: { label: "Anulada", variant: "destructive" },
};

const FALLBACK_METHODS: Array<{
  code: PaymentMethodCode;
  label: string;
  defaultAdjustmentBps: number;
}> = [
  { code: "CASH", label: "Efectivo", defaultAdjustmentBps: -1000 },
  { code: "TRANSFER", label: "Transferencia", defaultAdjustmentBps: 0 },
  { code: "MERCADO_PAGO_QR", label: "Mercado Pago QR", defaultAdjustmentBps: 0 },
  { code: "DEBIT", label: "Débito", defaultAdjustmentBps: 0 },
  { code: "CREDIT", label: "Crédito", defaultAdjustmentBps: 1500 },
];

function majorToCents(raw: string): number {
  const clean = raw.trim().replace(",", ".");
  const num = Number(clean);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100);
}

export function PacksWorkspace(props: {
  tenantSlug: string;
  currency: string;
  actorRole: Role;
  hasBilling: boolean;
  initialData: PacksData;
}) {
  const { tenantSlug, currency, actorRole, hasBilling, initialData } = props;
  const isOwner = actorRole === "OWNER";
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [tab, setTab] = useState<PacksTab>("client_packs");
  const [packFilter, setPackFilter] = useState<PackFilter>("ALL");
  const [feedback, setFeedback] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  const paymentMethodOptions =
    initialData.paymentMethods.length > 0
      ? initialData.paymentMethods.filter(
          (m) => m.code !== "VOUCHER"
        )
      : FALLBACK_METHODS;

  // --- Sell Pack Form ---
  const [showSellPack, setShowSellPack] = useState(false);
  const [sellClientId, setSellClientId] = useState(
    initialData.clients[0]?.id ?? ""
  );
  const [sellTemplateId, setSellTemplateId] = useState(
    initialData.templates.find((t) => t.isActive)?.id ?? ""
  );
  const [sellCustomServiceId, setSellCustomServiceId] = useState(
    initialData.services[0]?.id ?? ""
  );
  const [sellName, setSellName] = useState("");
  const [sellSessions, setSellSessions] = useState("6");
  const [sellTotalMajor, setSellTotalMajor] = useState("");
  const [sellValidityDays, setSellValidityDays] = useState("180");
  const [sellSellerProfId, setSellSellerProfId] = useState("");
  const [sellPaidMajor, setSellPaidMajor] = useState("");
  const [sellPaymentMethod, setSellPaymentMethod] =
    useState<PaymentMethodCode>("TRANSFER");
  const [sellNotes, setSellNotes] = useState("");

  // --- Pay Balance inline ---
  const [payingPackId, setPayingPackId] = useState<string | null>(null);
  const [payBalanceMajor, setPayBalanceMajor] = useState("");
  const [payBalanceMethod, setPayBalanceMethod] =
    useState<PaymentMethodCode>("CASH");

  // --- Consume Session inline ---
  const [consumingPackId, setConsumingPackId] = useState<string | null>(null);
  const [consumeProfId, setConsumeProfId] = useState(
    initialData.professionals[0]?.id ?? ""
  );

  // --- Issue Gift Card ---
  const [showIssueGift, setShowIssueGift] = useState(false);
  const [giftType, setGiftType] = useState<"MONETARY_AMOUNT" | "SPECIFIC_SERVICE">(
    "MONETARY_AMOUNT"
  );
  const [giftServiceId, setGiftServiceId] = useState(
    initialData.services[0]?.id ?? ""
  );
  const [giftAmountMajor, setGiftAmountMajor] = useState("25000");
  const [giftPurchaserName, setGiftPurchaserName] = useState("");
  const [giftRecipientName, setGiftRecipientName] = useState("");
  const [giftRecipientPhone, setGiftRecipientPhone] = useState("");
  const [giftMessage, setGiftMessage] = useState("");
  const [giftExpiresDate, setGiftExpiresDate] = useState("");
  const [giftPayMethod, setGiftPayMethod] =
    useState<PaymentMethodCode>("TRANSFER");

  // --- Lookup Gift Card ---
  const [lookupCode, setLookupCode] = useState("");
  const [lookupResult, setLookupResult] = useState<
    Awaited<ReturnType<typeof lookupGiftCardAction>> | null
  >(null);

  // --- New Pack Template (OWNER) ---
  const [tplName, setTplName] = useState("");
  const [tplServiceId, setTplServiceId] = useState(
    initialData.services[0]?.id ?? ""
  );
  const [tplSessions, setTplSessions] = useState("6");
  const [tplPriceMajor, setTplPriceMajor] = useState("120000");
  const [tplValidityDays, setTplValidityDays] = useState("180");

  const selectedTemplate = initialData.templates.find(
    (t) => t.id === sellTemplateId
  );

  const filteredPacks = initialData.clientPacks.filter((p) => {
    if (packFilter === "ACTIVE") return p.status === "ACTIVE";
    if (packFilter === "COMPLETED") return p.status === "COMPLETED";
    if (packFilter === "PENDING_BALANCE") return p.pendingPaymentCents > 0;
    if (packFilter === "EXPIRING") {
      return (
        p.status === "ACTIVE" &&
        p.daysToExpiry !== null &&
        p.daysToExpiry >= 0 &&
        p.daysToExpiry <= 30
      );
    }
    return true;
  });

  function notify(type: "ok" | "error", text: string) {
    setFeedback({ type, text });
  }

  function handleSellPack(e: React.FormEvent) {
    e.preventDefault();
    const agreedCents =
      sellTotalMajor.trim().length > 0
        ? majorToCents(sellTotalMajor)
        : selectedTemplate?.priceCents ?? 0;
    const paidCents =
      sellPaidMajor.trim().length > 0
        ? majorToCents(sellPaidMajor)
        : agreedCents;

    startTransition(async () => {
      const res = await sellClientPackAction(tenantSlug, {
        clientId: sellClientId,
        packTemplateId: sellTemplateId || null,
        serviceId: sellTemplateId ? undefined : sellCustomServiceId,
        name: sellName.trim() || undefined,
        totalSessions: sellTemplateId
          ? undefined
          : Number(sellSessions) || undefined,
        agreedTotalCents: agreedCents,
        validityDays: sellValidityDays.trim()
          ? Number(sellValidityDays)
          : null,
        soldByProfessionalId: sellSellerProfId || null,
        notes: sellNotes.trim() || null,
        payments:
          paidCents > 0
            ? [
                {
                  paymentMethod: sellPaymentMethod,
                  appliedToDebtCents: paidCents,
                },
              ]
            : [],
        manualPaidCents: !hasBilling ? paidCents : undefined,
      });

      if (!res.ok) {
        notify("error", res.error);
        return;
      }

      notify(
        "ok",
        res.data.saleId
          ? "Pack vendido y cobro registrado en Caja correctamente."
          : "Pack registrado correctamente."
      );
      setShowSellPack(false);
      setSellName("");
      setSellTotalMajor("");
      setSellPaidMajor("");
      setSellNotes("");
      router.refresh();
    });
  }

  function handlePayBalance(clientPackId: string) {
    const cents = majorToCents(payBalanceMajor);
    if (cents <= 0) {
      notify("error", "Ingresá un monto mayor a 0.");
      return;
    }

    startTransition(async () => {
      const res = await payClientPackBalanceAction(tenantSlug, {
        clientPackId,
        payments: [
          {
            paymentMethod: payBalanceMethod,
            appliedToDebtCents: cents,
          },
        ],
        manualPaidCents: !hasBilling ? cents : undefined,
      });
      if (!res.ok) {
        notify("error", res.error);
        return;
      }
      notify("ok", "Pago de saldo registrado correctamente.");
      setPayingPackId(null);
      setPayBalanceMajor("");
      router.refresh();
    });
  }

  function handleConsumeSession(clientPackId: string) {
    startTransition(async () => {
      const res = await consumePackSessionAction(tenantSlug, {
        clientPackId,
        performedByProfessionalId: consumeProfId || null,
      });
      if (!res.ok) {
        notify("error", res.error);
        return;
      }
      notify(
        "ok",
        `Sesión #${res.data.sessionNumber} descontada con prorrateo exacto.`
      );
      setConsumingPackId(null);
      router.refresh();
    });
  }

  function handleReverseConsumption(consumptionId: string) {
    const reason = window.prompt(
      "Motivo de reversión de sesión (obligatorio para auditoría):"
    );
    if (!reason || reason.trim().length < 3) return;

    startTransition(async () => {
      const res = await reversePackConsumptionAction(tenantSlug, {
        consumptionId,
        reason: reason.trim(),
      });
      if (!res.ok) {
        notify("error", res.error);
        return;
      }
      notify("ok", "Sesión revertida y devuelta al pack.");
      router.refresh();
    });
  }

  function handleCancelPack(clientPackId: string) {
    const reason = window.prompt(
      "Motivo de cancelación del pack (auditoría):"
    );
    if (!reason || reason.trim().length < 3) return;

    startTransition(async () => {
      const res = await cancelClientPackAction(tenantSlug, {
        clientPackId,
        reason: reason.trim(),
      });
      if (!res.ok) {
        notify("error", res.error);
        return;
      }
      notify("ok", "Pack cancelado.");
      router.refresh();
    });
  }

  function handleIssueGiftCard(e: React.FormEvent) {
    e.preventDefault();
    const svc = initialData.services.find((s) => s.id === giftServiceId);
    const amountCents =
      giftType === "SPECIFIC_SERVICE" && !giftAmountMajor.trim() && svc
        ? svc.priceCents
        : majorToCents(giftAmountMajor);

    startTransition(async () => {
      const res = await issueGiftCardAction(tenantSlug, {
        type: giftType,
        serviceId: giftType === "SPECIFIC_SERVICE" ? giftServiceId : null,
        initialAmountCents: amountCents,
        purchaserName: giftPurchaserName,
        recipientName: giftRecipientName,
        recipientPhone: giftRecipientPhone || null,
        message: giftMessage || null,
        expiresAt: giftExpiresDate || null,
        payments:
          amountCents > 0
            ? [
                {
                  paymentMethod: giftPayMethod,
                  appliedToDebtCents: amountCents,
                },
              ]
            : [],
      });

      if (!res.ok) {
        notify("error", res.error);
        return;
      }

      notify("ok", `Gift Card emitida con código ${res.data.code}.`);
      setShowIssueGift(false);
      setGiftPurchaserName("");
      setGiftRecipientName("");
      setGiftRecipientPhone("");
      setGiftMessage("");
      router.refresh();
    });
  }

  function handleGiftWhatsApp(giftCardId: string) {
    startTransition(async () => {
      const res = await buildGiftCardWhatsAppAction(tenantSlug, giftCardId);
      if (!res.ok) {
        notify("error", res.error);
        return;
      }
      window.open(res.data.url, "_blank", "noopener,noreferrer");
    });
  }

  function handleVoidGiftCard(giftCardId: string) {
    const reason = window.prompt(
      "Motivo de anulación de la Gift Card (auditoría):"
    );
    if (!reason || reason.trim().length < 3) return;

    startTransition(async () => {
      const res = await voidGiftCardAction(tenantSlug, {
        giftCardId,
        reason: reason.trim(),
      });
      if (!res.ok) {
        notify("error", res.error);
        return;
      }
      notify("ok", "Gift Card anulada correctamente.");
      router.refresh();
    });
  }

  function handleLookupGiftCard(e: React.FormEvent) {
    e.preventDefault();
    if (!lookupCode.trim()) return;
    startTransition(async () => {
      const res = await lookupGiftCardAction(tenantSlug, lookupCode);
      setLookupResult(res);
    });
  }

  function handleCreateTemplate(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await createPackTemplateAction(tenantSlug, {
        name: tplName,
        serviceId: tplServiceId,
        totalSessions: Number(tplSessions),
        priceCents: majorToCents(tplPriceMajor),
        validityDays: tplValidityDays.trim() ? Number(tplValidityDays) : null,
      });
      if (!res.ok) {
        notify("error", res.error);
        return;
      }
      notify("ok", "Plantilla de pack creada.");
      setTplName("");
      router.refresh();
    });
  }

  function handleToggleTemplate(id: string, isActive: boolean) {
    startTransition(async () => {
      const res = await updatePackTemplateAction(tenantSlug, {
        id,
        isActive: !isActive,
      });
      if (!res.ok) {
        notify("error", res.error);
        return;
      }
      notify("ok", "Plantilla actualizada.");
      router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            Packs de Sesiones y Gift Cards
          </h1>
          <p className="text-sm text-muted-foreground">
            Paquetes con prorrateo exacto centavo a centavo, vencimientos y
            vouchers integrados con Caja y Agenda.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            onClick={() => {
              setTab("client_packs");
              setShowSellPack((v) => !v);
            }}
          >
            <Plus className="mr-1.5 h-4 w-4" />
            Vender Pack
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setTab("gift_cards");
              setShowIssueGift((v) => !v);
            }}
          >
            <Gift className="mr-1.5 h-4 w-4" />
            Emitir Gift Card
          </Button>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback ? (
        <div
          className={
            feedback.type === "ok"
              ? "flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900"
              : "flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
          }
        >
          {feedback.type === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      ) : null}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b pb-2">
        <Button
          size="sm"
          variant={tab === "client_packs" ? "default" : "ghost"}
          onClick={() => setTab("client_packs")}
        >
          <Package className="mr-1.5 h-4 w-4" />
          Packs de Clientas ({initialData.clientPacks.length})
        </Button>
        <Button
          size="sm"
          variant={tab === "gift_cards" ? "default" : "ghost"}
          onClick={() => setTab("gift_cards")}
        >
          <Gift className="mr-1.5 h-4 w-4" />
          Gift Cards / Vouchers ({initialData.giftCards.length})
        </Button>
        {isOwner ? (
          <Button
            size="sm"
            variant={tab === "templates" ? "default" : "ghost"}
            onClick={() => setTab("templates")}
          >
            <Sparkles className="mr-1.5 h-4 w-4" />
            Plantillas de Packs ({initialData.templates.length})
          </Button>
        ) : null}
      </div>

      {/* ====================================================================
          TAB 1: PACKS DE CLIENTAS
         ==================================================================== */}
      {tab === "client_packs" ? (
        <div className="space-y-4">
          {showSellPack ? (
            <Card className="border-primary/40">
              <CardHeader>
                <CardTitle className="text-base">
                  Vender nuevo Pack a Clienta
                </CardTitle>
                <CardDescription>
                  {hasBilling
                    ? "El cobro (total o entrega parcial) se registra automáticamente en la Caja del día."
                    : "Módulo Caja desactivado: se registra el pack y el monto pagado manualmente."}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={handleSellPack}
                  className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
                >
                  <div className="space-y-1.5">
                    <Label>Clienta *</Label>
                    <select
                      className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={sellClientId}
                      onChange={(e) => setSellClientId(e.target.value)}
                      required
                    >
                      {initialData.clients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.fullName}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label>Plantilla de Pack</Label>
                    <select
                      className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={sellTemplateId}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSellTemplateId(val);
                        const found = initialData.templates.find(
                          (t) => t.id === val
                        );
                        if (found) {
                          setSellTotalMajor((found.priceCents / 100).toString());
                          setSellPaidMajor((found.priceCents / 100).toString());
                          setSellValidityDays(
                            found.validityDays ? String(found.validityDays) : ""
                          );
                        }
                      }}
                    >
                      <option value="">Personalizado (sin plantilla)</option>
                      {initialData.templates
                        .filter((t) => t.isActive)
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} · {t.totalSessions} ses. (
                            {formatCents(t.priceCents, currency)})
                          </option>
                        ))}
                    </select>
                  </div>

                  {!sellTemplateId ? (
                    <>
                      <div className="space-y-1.5">
                        <Label>Servicio *</Label>
                        <select
                          className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                          value={sellCustomServiceId}
                          onChange={(e) => setSellCustomServiceId(e.target.value)}
                        >
                          {initialData.services.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1.5">
                        <Label>Nombre del Pack</Label>
                        <Input
                          value={sellName}
                          onChange={(e) => setSellName(e.target.value)}
                          placeholder="Ej. Pack 6 sesiones Facial"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Cantidad de sesiones *</Label>
                        <Input
                          type="number"
                          min={1}
                          value={sellSessions}
                          onChange={(e) => setSellSessions(e.target.value)}
                        />
                      </div>
                    </>
                  ) : null}

                  <div className="space-y-1.5">
                    <Label>Precio total acordado ({currency}) *</Label>
                    <Input
                      type="number"
                      step="0.01"
                      placeholder={
                        selectedTemplate
                          ? String(selectedTemplate.priceCents / 100)
                          : "120000"
                      }
                      value={sellTotalMajor}
                      onChange={(e) => setSellTotalMajor(e.target.value)}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label>Entrega / Pago hoy ({currency})</Label>
                    <Input
                      type="number"
                      step="0.01"
                      placeholder="Igual al total (o pago parcial)"
                      value={sellPaidMajor}
                      onChange={(e) => setSellPaidMajor(e.target.value)}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label>Medio de pago</Label>
                    <select
                      className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={sellPaymentMethod}
                      onChange={(e) =>
                        setSellPaymentMethod(e.target.value as PaymentMethodCode)
                      }
                    >
                      {paymentMethodOptions.map((m) => (
                        <option key={m.code} value={m.code}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label>Vigencia (días, vacío = sin vencer)</Label>
                    <Input
                      type="number"
                      min={1}
                      value={sellValidityDays}
                      onChange={(e) => setSellValidityDays(e.target.value)}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label>Vendido por (opcional)</Label>
                    <select
                      className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={sellSellerProfId}
                      onChange={(e) => setSellSellerProfId(e.target.value)}
                    >
                      <option value="">Recepción / Sin asignar</option>
                      {initialData.professionals.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label>Notas</Label>
                    <Input
                      value={sellNotes}
                      onChange={(e) => setSellNotes(e.target.value)}
                      placeholder="Ej. Promo pago en 2 entregas"
                    />
                  </div>

                  <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-3">
                    <Button type="submit" disabled={isPending}>
                      Confirmar venta de Pack
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setShowSellPack(false)}
                    >
                      Cancelar
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          ) : null}

          {/* Filtros */}
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["ALL", "Todos"],
                ["ACTIVE", "Activos"],
                ["EXPIRING", "Por vencer (≤30 días)"],
                ["PENDING_BALANCE", "Con saldo pendiente"],
                ["COMPLETED", "Completados"],
              ] as const
            ).map(([key, label]) => (
              <Button
                key={key}
                size="sm"
                variant={packFilter === key ? "secondary" : "outline"}
                onClick={() => setPackFilter(key)}
              >
                {label}
              </Button>
            ))}
          </div>

          {/* Listado */}
          {filteredPacks.length === 0 ? (
            <Card>
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                No hay packs para el filtro seleccionado.
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {filteredPacks.map((pack) => {
                const badge = PACK_STATUS_BADGE[pack.status] ?? {
                  label: pack.status,
                  variant: "outline" as const,
                };
                return (
                  <Card key={pack.id}>
                    <CardHeader className="pb-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <CardTitle className="text-base">{pack.name}</CardTitle>
                          <CardDescription>
                            {pack.clientName} · {pack.serviceName}
                          </CardDescription>
                        </div>
                        <Badge variant={badge.variant}>{badge.label}</Badge>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-3 text-sm">
                      <div className="grid grid-cols-3 gap-2 rounded-lg bg-muted/40 p-2.5 text-center text-xs">
                        <div>
                          <p className="text-muted-foreground">Sesiones</p>
                          <p className="font-semibold text-foreground">
                            {pack.usedSessions} / {pack.totalSessions} (quedan{" "}
                            {pack.remainingSessions})
                          </p>
                        </div>
                        <div>
                          <p className="text-muted-foreground">Pagado / Total</p>
                          <p className="font-semibold text-foreground">
                            {formatCents(pack.paidCents, currency)} /{" "}
                            {formatCents(pack.agreedTotalCents, currency)}
                          </p>
                        </div>
                        <div>
                          <p className="text-muted-foreground">Vencimiento</p>
                          <p className="font-semibold text-foreground">
                            {pack.expiresDateKey ?? "Sin vencimiento"}
                          </p>
                        </div>
                      </div>

                      {pack.pendingPaymentCents > 0 ? (
                        <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">
                          Saldo pendiente:{" "}
                          <strong>
                            {formatCents(pack.pendingPaymentCents, currency)}
                          </strong>
                        </div>
                      ) : null}

                      {/* Acciones rápidas */}
                      <div className="flex flex-wrap gap-2">
                        {pack.status === "ACTIVE" ? (
                          <Button
                            size="sm"
                            variant="default"
                            disabled={isPending}
                            onClick={() =>
                              setConsumingPackId(
                                consumingPackId === pack.id ? null : pack.id
                              )
                            }
                          >
                            Consumir sesión
                          </Button>
                        ) : null}

                        {pack.pendingPaymentCents > 0 &&
                        pack.status !== "CANCELLED" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={isPending}
                            onClick={() => {
                              setPayingPackId(
                                payingPackId === pack.id ? null : pack.id
                              );
                              setPayBalanceMajor(
                                (pack.pendingPaymentCents / 100).toString()
                              );
                            }}
                          >
                            <CreditCard className="mr-1.5 h-3.5 w-3.5" />
                            Cobrar saldo
                          </Button>
                        ) : null}

                        {isOwner && pack.status === "ACTIVE" ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-destructive"
                            disabled={isPending}
                            onClick={() => handleCancelPack(pack.id)}
                          >
                            <Trash2 className="mr-1 h-3.5 w-3.5" />
                            Cancelar pack
                          </Button>
                        ) : null}
                      </div>

                      {/* Inline Consume */}
                      {consumingPackId === pack.id ? (
                        <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-background p-3">
                          <div className="min-w-[180px] flex-1 space-y-1">
                            <Label className="text-xs">
                              Profesional que ejecuta
                            </Label>
                            <select
                              className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                              value={consumeProfId}
                              onChange={(e) => setConsumeProfId(e.target.value)}
                            >
                              <option value="">Sin asignar</option>
                              {initialData.professionals.map((pr) => (
                                <option key={pr.id} value={pr.id}>
                                  {pr.name}
                                </option>
                              ))}
                            </select>
                          </div>
                          <Button
                            size="sm"
                            disabled={isPending}
                            onClick={() => handleConsumeSession(pack.id)}
                          >
                            Confirmar consumo
                          </Button>
                        </div>
                      ) : null}

                      {/* Inline Pay Balance */}
                      {payingPackId === pack.id ? (
                        <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-background p-3">
                          <div className="w-32 space-y-1">
                            <Label className="text-xs">Monto ({currency})</Label>
                            <Input
                              type="number"
                              step="0.01"
                              className="h-8 text-xs"
                              value={payBalanceMajor}
                              onChange={(e) => setPayBalanceMajor(e.target.value)}
                            />
                          </div>
                          <div className="min-w-[140px] flex-1 space-y-1">
                            <Label className="text-xs">Medio</Label>
                            <select
                              className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                              value={payBalanceMethod}
                              onChange={(e) =>
                                setPayBalanceMethod(
                                  e.target.value as PaymentMethodCode
                                )
                              }
                            >
                              {paymentMethodOptions.map((m) => (
                                <option key={m.code} value={m.code}>
                                  {m.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <Button
                            size="sm"
                            disabled={isPending}
                            onClick={() => handlePayBalance(pack.id)}
                          >
                            Registrar pago
                          </Button>
                        </div>
                      ) : null}

                      {/* Historial de consumos */}
                      {pack.consumptions.length > 0 ? (
                        <div className="space-y-1.5 border-t pt-2.5">
                          <p className="text-xs font-medium text-muted-foreground">
                            Consumos registrados (prorrateo real)
                          </p>
                          {pack.consumptions.map((c) => (
                            <div
                              key={c.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-xs"
                            >
                              <div>
                                <span className="font-medium">
                                  Sesión #{c.sessionNumber}
                                </span>
                                {" · "}
                                <span className="font-mono">
                                  {formatCents(c.allocatedValueCents, currency)}
                                </span>
                                {c.performedByProfessionalName ? (
                                  <span className="text-muted-foreground">
                                    {" "}
                                    · {c.performedByProfessionalName}
                                  </span>
                                ) : null}
                                {c.reversedAtIso ? (
                                  <Badge
                                    variant="outline"
                                    className="ml-2 text-[10px]"
                                  >
                                    Revertida
                                  </Badge>
                                ) : null}
                              </div>

                              {isOwner && !c.reversedAtIso ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-6 px-2 text-[11px] text-amber-700"
                                  disabled={isPending}
                                  onClick={() => handleReverseConsumption(c.id)}
                                >
                                  <RotateCcw className="mr-1 h-3 w-3" />
                                  Revertir
                                </Button>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      {/* ====================================================================
          TAB 2: GIFT CARDS / VOUCHERS
         ==================================================================== */}
      {tab === "gift_cards" ? (
        <div className="space-y-4">
          {showIssueGift ? (
            <Card className="border-primary/40">
              <CardHeader>
                <CardTitle className="text-base">
                  Emitir nueva Gift Card / Voucher
                </CardTitle>
                <CardDescription>
                  Se genera un código legible único (sin 0/O/1/I) listo para
                  enviar por WhatsApp y canjear en Caja con medio VOUCHER.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={handleIssueGiftCard}
                  className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
                >
                  <div className="space-y-1.5">
                    <Label>Tipo *</Label>
                    <select
                      className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={giftType}
                      onChange={(e) =>
                        setGiftType(
                          e.target.value as
                            | "MONETARY_AMOUNT"
                            | "SPECIFIC_SERVICE"
                        )
                      }
                    >
                      <option value="MONETARY_AMOUNT">Monto libre</option>
                      <option value="SPECIFIC_SERVICE">
                        Servicio específico
                      </option>
                    </select>
                  </div>

                  {giftType === "SPECIFIC_SERVICE" ? (
                    <div className="space-y-1.5">
                      <Label>Servicio *</Label>
                      <select
                        className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                        value={giftServiceId}
                        onChange={(e) => {
                          setGiftServiceId(e.target.value);
                          const svc = initialData.services.find(
                            (s) => s.id === e.target.value
                          );
                          if (svc) {
                            setGiftAmountMajor((svc.priceCents / 100).toString());
                          }
                        }}
                      >
                        {initialData.services.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({formatCents(s.priceCents, currency)})
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}

                  <div className="space-y-1.5">
                    <Label>Importe ({currency}) *</Label>
                    <Input
                      type="number"
                      step="0.01"
                      required
                      value={giftAmountMajor}
                      onChange={(e) => setGiftAmountMajor(e.target.value)}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label>Comprador/a *</Label>
                    <Input
                      required
                      placeholder="Nombre de quien regala"
                      value={giftPurchaserName}
                      onChange={(e) => setGiftPurchaserName(e.target.value)}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label>Destinataria *</Label>
                    <Input
                      required
                      placeholder="Nombre de quien recibe"
                      value={giftRecipientName}
                      onChange={(e) => setGiftRecipientName(e.target.value)}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label>WhatsApp destinataria</Label>
                    <Input
                      placeholder="Ej. 1155551234"
                      value={giftRecipientPhone}
                      onChange={(e) => setGiftRecipientPhone(e.target.value)}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label>Medio de cobro</Label>
                    <select
                      className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={giftPayMethod}
                      onChange={(e) =>
                        setGiftPayMethod(e.target.value as PaymentMethodCode)
                      }
                    >
                      {paymentMethodOptions.map((m) => (
                        <option key={m.code} value={m.code}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label>Vencimiento (opcional)</Label>
                    <Input
                      type="date"
                      value={giftExpiresDate}
                      onChange={(e) => setGiftExpiresDate(e.target.value)}
                    />
                  </div>

                  <div className="space-y-1.5 sm:col-span-2">
                    <Label>Dedicatoria (opcional)</Label>
                    <Input
                      placeholder="¡Feliz cumpleaños! Que lo disfrutes"
                      value={giftMessage}
                      onChange={(e) => setGiftMessage(e.target.value)}
                    />
                  </div>

                  <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-3">
                    <Button type="submit" disabled={isPending}>
                      Emitir Gift Card
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setShowIssueGift(false)}
                    >
                      Cancelar
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          ) : null}

          {/* Consulta rápida por código */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Consultar Voucher por código</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <form onSubmit={handleLookupGiftCard} className="flex gap-2">
                <Input
                  placeholder="Ej. GIFT-DEMO-2026"
                  value={lookupCode}
                  onChange={(e) => setLookupCode(e.target.value)}
                  className="max-w-xs font-mono uppercase"
                />
                <Button type="submit" size="sm" variant="secondary" disabled={isPending}>
                  <Search className="mr-1.5 h-4 w-4" />
                  Consultar
                </Button>
              </form>
              {lookupResult ? (
                lookupResult.ok && lookupResult.data ? (
                  <div className="rounded-lg border bg-muted/30 p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold">
                        {lookupResult.data.code}
                      </span>
                      <Badge>
                        Saldo:{" "}
                        {formatCents(
                          lookupResult.data.remainingAmountCents,
                          currency
                        )}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Para: {lookupResult.data.recipientName} · Estado:{" "}
                      {lookupResult.data.status}
                      {lookupResult.data.serviceName
                        ? ` · Servicio: ${lookupResult.data.serviceName}`
                        : ""}
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    No se encontró ninguna Gift Card con ese código.
                  </p>
                )
              ) : null}
            </CardContent>
          </Card>

          {/* Listado de Gift Cards */}
          <div className="grid gap-4 lg:grid-cols-2">
            {initialData.giftCards.map((g) => {
              const badge = GIFT_STATUS_BADGE[g.status] ?? {
                label: g.status,
                variant: "outline" as const,
              };
              return (
                <Card key={g.id}>
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <CardTitle className="font-mono text-base">
                          {g.code}
                        </CardTitle>
                        <CardDescription>
                          Para {g.recipientName} (de {g.purchaserName})
                          {g.serviceName ? ` · ${g.serviceName}` : ""}
                        </CardDescription>
                      </div>
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2 text-xs">
                      <span>
                        Saldo disponible:{" "}
                        <strong className="text-foreground">
                          {formatCents(g.remainingAmountCents, currency)}
                        </strong>{" "}
                        / {formatCents(g.initialAmountCents, currency)}
                      </span>
                      <span className="text-muted-foreground">
                        {g.expiresDateKey
                          ? `Vence ${g.expiresDateKey}`
                          : "Sin vencimiento"}
                      </span>
                    </div>

                    {g.message ? (
                      <p className="text-xs italic text-muted-foreground">
                        &ldquo;{g.message}&rdquo;
                      </p>
                    ) : null}

                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-emerald-700"
                        disabled={isPending}
                        onClick={() => handleGiftWhatsApp(g.id)}
                      >
                        <MessageCircle className="mr-1.5 h-3.5 w-3.5" />
                        Enviar por WhatsApp
                      </Button>
                      {isOwner &&
                      g.status === "ACTIVE" &&
                      g.redemptions.filter((r) => !r.reversedAtIso).length === 0 ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive"
                          disabled={isPending}
                          onClick={() => handleVoidGiftCard(g.id)}
                        >
                          Anular
                        </Button>
                      ) : null}
                    </div>

                    {g.redemptions.length > 0 ? (
                      <div className="space-y-1 border-t pt-2 text-xs">
                        <p className="font-medium text-muted-foreground">
                          Historial de canjes
                        </p>
                        {g.redemptions.map((r) => (
                          <div
                            key={r.id}
                            className="flex items-center justify-between rounded border px-2 py-1"
                          >
                            <span>
                              {formatCents(r.amountCents, currency)}
                              {r.redeemedByClientName
                                ? ` · ${r.redeemedByClientName}`
                                : ""}
                            </span>
                            {r.reversedAtIso ? (
                              <Badge variant="outline" className="text-[10px]">
                                Revertido
                              </Badge>
                            ) : (
                              <span className="text-muted-foreground">
                                por {r.recordedByName}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* ====================================================================
          TAB 3: PLANTILLAS DE PACKS (SOLO OWNER)
         ==================================================================== */}
      {tab === "templates" && isOwner ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="text-base">Nueva Plantilla de Pack</CardTitle>
              <CardDescription>
                Definí combos de sesiones reutilizables para recepción.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreateTemplate} className="space-y-3">
                <div className="space-y-1">
                  <Label>Nombre *</Label>
                  <Input
                    required
                    placeholder="Ej. Pack 6 sesiones Depilación Láser"
                    value={tplName}
                    onChange={(e) => setTplName(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Servicio *</Label>
                  <select
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                    value={tplServiceId}
                    onChange={(e) => setTplServiceId(e.target.value)}
                  >
                    {initialData.services.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>Sesiones *</Label>
                    <Input
                      type="number"
                      min={2}
                      required
                      value={tplSessions}
                      onChange={(e) => setTplSessions(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Vigencia (días)</Label>
                    <Input
                      type="number"
                      min={1}
                      placeholder="180"
                      value={tplValidityDays}
                      onChange={(e) => setTplValidityDays(e.target.value)}
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>Precio total ({currency}) *</Label>
                  <Input
                    type="number"
                    step="0.01"
                    required
                    value={tplPriceMajor}
                    onChange={(e) => setTplPriceMajor(e.target.value)}
                  />
                </div>
                <Button type="submit" className="w-full" disabled={isPending}>
                  Crear plantilla
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card className="lg:col-span-3">
            <CardHeader>
              <CardTitle className="text-base">Plantillas configuradas</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {initialData.templates.map((t) => (
                <div
                  key={t.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
                >
                  <div>
                    <p className="font-semibold">{t.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {t.serviceName} · {t.totalSessions} sesiones ·{" "}
                      {formatCents(t.priceCents, currency)} (≈{" "}
                      {formatCents(t.perSessionPreviewCents, currency)}/ses.)
                      {t.validityDays ? ` · Vence a los ${t.validityDays} días` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={t.isActive ? "default" : "outline"}>
                      {t.isActive ? "Activa" : "Inactiva"}
                    </Badge>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isPending}
                      onClick={() => handleToggleTemplate(t.id, t.isActive)}
                    >
                      {t.isActive ? "Desactivar" : "Activar"}
                    </Button>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
