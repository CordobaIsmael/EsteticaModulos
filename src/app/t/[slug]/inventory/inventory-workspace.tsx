"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { InventoryItemKind, Role } from "@prisma/client";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownCircle,
  Boxes,
  CheckCircle2,
  History,
  Link2,
  PackageOpen,
  Plus,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import {
  adjustStockAction,
  createInventoryItemAction,
  deleteServiceConsumableAction,
  openCabinBulkUnitAction,
  recordRestockAction,
  updateInventoryItemAction,
  upsertServiceConsumableAction,
} from "@/app/t/[slug]/inventory/actions";
import type { getInventoryWorkspaceData } from "@/modules/inventory/service";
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
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";

type InventoryData = Awaited<ReturnType<typeof getInventoryWorkspaceData>>;
type InventoryTab = "resale" | "cabin" | "movements";

const MOVEMENT_LABELS: Record<string, string> = {
  PURCHASE_IN: "Reposición (+)",
  SALE_OUT: "Venta en Caja (-)",
  SALE_VOID_IN: "Reintegro anulación (+)",
  CABIN_OPEN_OUT: "Pase a cabina (-)",
  SESSION_CONSUMABLE_OUT: "Consumo sesión (-)",
  MANUAL_ADJUSTMENT: "Ajuste físico",
};

function majorToCents(raw: string): number {
  const n = Number(raw.trim().replace(",", "."));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100);
}

export function InventoryWorkspace(props: {
  tenantSlug: string;
  currency: string;
  timezone: string;
  actorRole: Role;
  data: InventoryData;
}) {
  const { tenantSlug, currency, timezone, actorRole, data } = props;
  const isOwner = actorRole === "OWNER";
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [tab, setTab] = useState<InventoryTab>("resale");
  const [feedback, setFeedback] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  // New Item form (OWNER)
  const [showNewForm, setShowNewForm] = useState(false);
  const [newName, setNewName] = useState("");
  const [newBrand, setNewBrand] = useState("");
  const [newCategory, setNewCategory] = useState("Skincare");
  const [newSku, setNewSku] = useState("");
  const [newKind, setNewKind] = useState<InventoryItemKind>("RESALE");
  const [newUnitLabel, setNewUnitLabel] = useState("Unidad");
  const [newStock, setNewStock] = useState("5");
  const [newMinStock, setNewMinStock] = useState("2");
  const [newCostMajor, setNewCostMajor] = useState("");
  const [newPriceMajor, setNewPriceMajor] = useState("");

  // Inline restock
  const [restockItemId, setRestockItemId] = useState<string | null>(null);
  const [restockQty, setRestockQty] = useState("5");
  const [restockCostMajor, setRestockCostMajor] = useState("");
  const [restockNotes, setRestockNotes] = useState("");

  // Inline manual adjustment (OWNER)
  const [adjustItemId, setAdjustItemId] = useState<string | null>(null);
  const [adjustDelta, setAdjustDelta] = useState("-1");
  const [adjustReason, setAdjustReason] = useState("");

  // ServiceConsumable link (OWNER)
  const [linkServiceId, setLinkServiceId] = useState(
    data.services[0]?.id ?? ""
  );
  const cabinUnitItems = data.items.filter(
    (i) => i.kind === "CABIN_UNIT" && i.isActive
  );
  const [linkItemId, setLinkItemId] = useState(cabinUnitItems[0]?.id ?? "");
  const [linkQty, setLinkQty] = useState("1");

  const resaleItems = data.items.filter((i) => i.kind === "RESALE");
  const cabinBulkItems = data.items.filter((i) => i.kind === "CABIN_BULK");
  const cabinUnitAll = data.items.filter((i) => i.kind === "CABIN_UNIT");

  function notify(res: { ok: boolean; message?: string; error?: string }) {
    setFeedback(
      res.ok
        ? { type: "ok", text: res.message ?? "Operación registrada." }
        : { type: "error", text: res.error ?? "Ocurrió un error." }
    );
  }

  function handleCreateItem(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await createInventoryItemAction(tenantSlug, {
        name: newName,
        brand: newBrand || null,
        category: newCategory || null,
        sku: newSku || null,
        kind: newKind,
        unitLabel: newUnitLabel || "Unidad",
        currentStock: Number(newStock) || 0,
        minStock: Number(newMinStock) || 0,
        costCents: newCostMajor.trim() ? majorToCents(newCostMajor) : null,
        salePriceCents: newPriceMajor.trim()
          ? majorToCents(newPriceMajor)
          : null,
      });
      notify(res);
      if (res.ok) {
        setShowNewForm(false);
        setNewName("");
        setNewBrand("");
        setNewSku("");
        setNewCostMajor("");
        setNewPriceMajor("");
        router.refresh();
      }
    });
  }

  function handleRestock(inventoryItemId: string) {
    startTransition(async () => {
      const res = await recordRestockAction(tenantSlug, {
        inventoryItemId,
        quantity: Number(restockQty) || 0,
        unitCostCents:
          isOwner && restockCostMajor.trim()
            ? majorToCents(restockCostMajor)
            : undefined,
        notes: restockNotes || null,
      });
      notify(res);
      if (res.ok) {
        setRestockItemId(null);
        setRestockCostMajor("");
        setRestockNotes("");
        router.refresh();
      }
    });
  }

  function handleOpenCabinBulk(inventoryItemId: string) {
    startTransition(async () => {
      const res = await openCabinBulkUnitAction(tenantSlug, {
        inventoryItemId,
        quantity: 1,
      });
      notify(res);
      if (res.ok) router.refresh();
    });
  }

  function handleAdjust(inventoryItemId: string) {
    startTransition(async () => {
      const res = await adjustStockAction(tenantSlug, {
        inventoryItemId,
        quantityDelta: Number(adjustDelta),
        reason: adjustReason,
      });
      notify(res);
      if (res.ok) {
        setAdjustItemId(null);
        setAdjustReason("");
        router.refresh();
      }
    });
  }

  function handleLinkConsumable(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await upsertServiceConsumableAction(tenantSlug, {
        serviceId: linkServiceId,
        inventoryItemId: linkItemId,
        quantityPerSession: Number(linkQty) || 1,
      });
      notify(res);
      if (res.ok) router.refresh();
    });
  }

  function handleToggleActive(id: string, isActive: boolean) {
    startTransition(async () => {
      const res = await updateInventoryItemAction(tenantSlug, {
        id,
        isActive: !isActive,
      });
      notify(res);
      if (res.ok) router.refresh();
    });
  }

  function renderSeverityBadge(severity: string, stock: number, min: number) {
    if (severity === "OUT_OF_STOCK") {
      return (
        <Badge variant="destructive" className="text-[11px]">
          Sin stock ({stock} / mín. {min})
        </Badge>
      );
    }
    if (severity === "LOW_STOCK") {
      return (
        <Badge variant="warning" className="text-[11px]">
          Stock bajo ({stock} / mín. {min})
        </Badge>
      );
    }
    return (
      <Badge variant="accent" className="text-[11px]">
        Stock OK ({stock})
      </Badge>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Stock e Insumos</h1>
          <p className="text-sm text-muted-foreground">
            Control real en 3 categorías: Reventa (1-a-1 en Caja), Insumos
            generales por envase cerrado y Consumibles unitarios por servicio.
          </p>
        </div>

        {isOwner ? (
          <Button size="sm" onClick={() => setShowNewForm((v) => !v)}>
            <Plus className="mr-1.5 h-4 w-4" />
            Nuevo producto / insumo
          </Button>
        ) : null}
      </div>

      {/* KPIs de Alertas */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card className={data.alerts.outOfStockCount > 0 ? "border-destructive/50" : ""}>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Sin stock (≤ 0)</p>
            <p className="mt-1 text-2xl font-bold text-destructive">
              {data.alerts.outOfStockCount}
            </p>
          </CardContent>
        </Card>
        <Card className={data.alerts.lowStockCount > 0 ? "border-amber-400" : ""}>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Stock bajo (≤ mínimo)</p>
            <p className="mt-1 text-2xl font-bold text-amber-700">
              {data.alerts.lowStockCount}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Alertas Reventa</p>
            <p className="mt-1 text-2xl font-bold text-foreground">
              {data.alerts.resaleAlerts.length}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Alertas Cabina</p>
            <p className="mt-1 text-2xl font-bold text-foreground">
              {data.alerts.cabinAlerts.length}
            </p>
          </CardContent>
        </Card>
      </div>

      {data.alerts.resaleAlerts.length > 0 || data.alerts.cabinAlerts.length > 0 ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50/70 p-3 text-xs text-amber-950">
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="h-4 w-4 text-amber-700" />
            Ítems para reponer:
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {[...data.alerts.resaleAlerts, ...data.alerts.cabinAlerts].map(
              (a) => (
                <Badge
                  key={a.id}
                  variant={
                    a.severity === "OUT_OF_STOCK" ? "destructive" : "warning"
                  }
                  className="text-[10px]"
                >
                  {a.name}: {a.currentStock} {a.unitLabel} (mín. {a.minStock})
                </Badge>
              )
            )}
          </div>
        </div>
      ) : null}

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

      {/* Alta de ítem (OWNER) */}
      {isOwner && showNewForm ? (
        <Card className="border-primary/40">
          <CardHeader>
            <CardTitle className="text-base">
              Alta de Producto / Insumo (solo OWNER)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={handleCreateItem}
              className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
            >
              <div className="space-y-1">
                <Label>Categoría de stock *</Label>
                <select
                  value={newKind}
                  onChange={(e) =>
                    setNewKind(e.target.value as InventoryItemKind)
                  }
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm"
                >
                  <option value="RESALE">Reventa al público (RESALE)</option>
                  <option value="CABIN_BULK">
                    Insumo general envase cerrado (CABIN_BULK)
                  </option>
                  <option value="CABIN_UNIT">
                    Consumible unitario caro (CABIN_UNIT)
                  </option>
                </select>
              </div>
              <div className="space-y-1">
                <Label>Nombre *</Label>
                <Input
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Ej. Serum Vitamina C"
                />
              </div>
              <div className="space-y-1">
                <Label>Marca</Label>
                <Input
                  value={newBrand}
                  onChange={(e) => setNewBrand(e.target.value)}
                  placeholder="Opcional"
                />
              </div>
              <div className="space-y-1">
                <Label>Rubro / Categoría</Label>
                <Input
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  placeholder="Skincare / Descartables"
                />
              </div>
              <div className="space-y-1">
                <Label>Unidad</Label>
                <Input
                  value={newUnitLabel}
                  onChange={(e) => setNewUnitLabel(e.target.value)}
                  placeholder="Frasco / Envase 1L / Cartucho"
                />
              </div>
              <div className="space-y-1">
                <Label>Stock inicial</Label>
                <Input
                  type="number"
                  min={0}
                  value={newStock}
                  onChange={(e) => setNewStock(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>Stock mínimo (alerta)</Label>
                <Input
                  type="number"
                  min={0}
                  value={newMinStock}
                  onChange={(e) => setNewMinStock(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>SKU (opcional)</Label>
                <Input
                  value={newSku}
                  onChange={(e) => setNewSku(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>Costo reposición ({currency})</Label>
                <Input
                  type="number"
                  step="0.01"
                  value={newCostMajor}
                  onChange={(e) => setNewCostMajor(e.target.value)}
                  placeholder="Solo OWNER"
                />
              </div>
              {newKind === "RESALE" ? (
                <div className="space-y-1">
                  <Label>Precio venta ({currency}) *</Label>
                  <Input
                    type="number"
                    step="0.01"
                    required
                    value={newPriceMajor}
                    onChange={(e) => setNewPriceMajor(e.target.value)}
                    placeholder="28000"
                  />
                </div>
              ) : null}
              <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-4">
                <Button type="submit" disabled={isPending}>
                  Guardar ítem
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setShowNewForm(false)}
                >
                  Cancelar
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b pb-2">
        <Button
          size="sm"
          variant={tab === "resale" ? "default" : "ghost"}
          onClick={() => setTab("resale")}
        >
          <ShoppingBag className="mr-1.5 h-4 w-4" />
          Reventa al Público ({resaleItems.length})
        </Button>
        <Button
          size="sm"
          variant={tab === "cabin" ? "default" : "ghost"}
          onClick={() => setTab("cabin")}
        >
          <Boxes className="mr-1.5 h-4 w-4" />
          Insumos de Cabina ({cabinBulkItems.length + cabinUnitAll.length})
        </Button>
        <Button
          size="sm"
          variant={tab === "movements" ? "default" : "ghost"}
          onClick={() => setTab("movements")}
        >
          <History className="mr-1.5 h-4 w-4" />
          Movimientos / Kardex ({data.movements.length})
        </Button>
      </div>

      {/* ====================================================================
          TAB 1: REVENTA AL PÚBLICO (RESALE)
         ==================================================================== */}
      {tab === "resale" ? (
        <div className="grid gap-4 md:grid-cols-2">
          {resaleItems.map((item) => (
            <Card key={item.id} className={!item.isActive ? "opacity-60" : ""}>
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">{item.name}</CardTitle>
                    <CardDescription>
                      {[item.brand, item.category, item.unitLabel]
                        .filter(Boolean)
                        .join(" · ")}
                    </CardDescription>
                  </div>
                  {renderSeverityBadge(
                    item.severity,
                    item.currentStock,
                    item.minStock
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2">
                  <span>
                    Precio público:{" "}
                    <strong className="font-mono text-sm text-foreground">
                      {item.salePriceCents !== null
                        ? formatCents(item.salePriceCents, currency)
                        : "-"}
                    </strong>
                  </span>
                  {isOwner && item.costCents !== null ? (
                    <span className="text-muted-foreground">
                      Costo:{" "}
                      <strong className="font-mono">
                        {formatCents(item.costCents, currency)}
                      </strong>
                    </span>
                  ) : null}
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isPending}
                    onClick={() =>
                      setRestockItemId(
                        restockItemId === item.id ? null : item.id
                      )
                    }
                  >
                    <ArrowDownCircle className="mr-1 h-3.5 w-3.5 text-emerald-700" />
                    Reponer (+)
                  </Button>
                  {isOwner ? (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isPending}
                        onClick={() =>
                          setAdjustItemId(
                            adjustItemId === item.id ? null : item.id
                          )
                        }
                      >
                        <SlidersHorizontal className="mr-1 h-3.5 w-3.5" />
                        Ajuste físico
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={isPending}
                        onClick={() => handleToggleActive(item.id, item.isActive)}
                      >
                        {item.isActive ? "Desactivar" : "Reactivar"}
                      </Button>
                    </>
                  ) : null}
                </div>

                {restockItemId === item.id ? (
                  <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-background p-2.5">
                    <div className="w-24 space-y-1">
                      <Label className="text-[11px]">Cantidad</Label>
                      <Input
                        type="number"
                        min={1}
                        className="h-8 text-xs"
                        value={restockQty}
                        onChange={(e) => setRestockQty(e.target.value)}
                      />
                    </div>
                    {isOwner ? (
                      <div className="w-28 space-y-1">
                        <Label className="text-[11px]">Costo unit.</Label>
                        <Input
                          type="number"
                          step="0.01"
                          className="h-8 text-xs"
                          placeholder="Opcional"
                          value={restockCostMajor}
                          onChange={(e) => setRestockCostMajor(e.target.value)}
                        />
                      </div>
                    ) : null}
                    <div className="min-w-[140px] flex-1 space-y-1">
                      <Label className="text-[11px]">Nota</Label>
                      <Input
                        className="h-8 text-xs"
                        placeholder="Factura / proveedor"
                        value={restockNotes}
                        onChange={(e) => setRestockNotes(e.target.value)}
                      />
                    </div>
                    <Button
                      size="sm"
                      disabled={isPending}
                      onClick={() => handleRestock(item.id)}
                    >
                      Sumar
                    </Button>
                  </div>
                ) : null}

                {isOwner && adjustItemId === item.id ? (
                  <div className="flex flex-wrap items-end gap-2 rounded-lg border border-amber-300 bg-background p-2.5">
                    <div className="w-24 space-y-1">
                      <Label className="text-[11px]">Delta (+/-)</Label>
                      <Input
                        type="number"
                        className="h-8 text-xs"
                        value={adjustDelta}
                        onChange={(e) => setAdjustDelta(e.target.value)}
                      />
                    </div>
                    <div className="min-w-[160px] flex-1 space-y-1">
                      <Label className="text-[11px]">Motivo (AuditLog) *</Label>
                      <Input
                        className="h-8 text-xs"
                        placeholder="Ej. Conteo físico mensual / rotura"
                        value={adjustReason}
                        onChange={(e) => setAdjustReason(e.target.value)}
                      />
                    </div>
                    <Button
                      size="sm"
                      disabled={isPending}
                      onClick={() => handleAdjust(item.id)}
                    >
                      Aplicar
                    </Button>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </div>
      ) : null}

      {/* ====================================================================
          TAB 2: INSUMOS DE CABINA (CABIN_BULK + CABIN_UNIT)
         ==================================================================== */}
      {tab === "cabin" ? (
        <div className="space-y-6">
          {/* Insumos Generales CABIN_BULK */}
          <div className="space-y-3">
            <div>
              <h2 className="text-base font-semibold">
                Insumos Generales en Depósito (envase cerrado · cero fricción)
              </h2>
              <p className="text-xs text-muted-foreground">
                Descontá 1 envase o caja cerrada únicamente cuando pasa a uso en
                cabina.
              </p>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              {cabinBulkItems.map((item) => (
                <Card key={item.id}>
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <CardTitle className="text-base">{item.name}</CardTitle>
                        <CardDescription>
                          {item.unitLabel}
                          {item.category ? ` · ${item.category}` : ""}
                        </CardDescription>
                      </div>
                      {renderSeverityBadge(
                        item.severity,
                        item.currentStock,
                        item.minStock
                      )}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="default"
                        disabled={isPending || item.currentStock <= 0}
                        onClick={() => handleOpenCabinBulk(item.id)}
                      >
                        <PackageOpen className="mr-1.5 h-3.5 w-3.5" />
                        Pasar a cabina (-1)
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isPending}
                        onClick={() =>
                          setRestockItemId(
                            restockItemId === item.id ? null : item.id
                          )
                        }
                      >
                        Reponer (+)
                      </Button>
                      {isOwner ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={isPending}
                          onClick={() =>
                            setAdjustItemId(
                              adjustItemId === item.id ? null : item.id
                            )
                          }
                        >
                          Ajuste
                        </Button>
                      ) : null}
                    </div>

                    {restockItemId === item.id ? (
                      <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-background p-2.5">
                        <div className="w-24 space-y-1">
                          <Label className="text-[11px]">Cantidad</Label>
                          <Input
                            type="number"
                            min={1}
                            className="h-8 text-xs"
                            value={restockQty}
                            onChange={(e) => setRestockQty(e.target.value)}
                          />
                        </div>
                        <div className="min-w-[140px] flex-1 space-y-1">
                          <Label className="text-[11px]">Nota</Label>
                          <Input
                            className="h-8 text-xs"
                            value={restockNotes}
                            onChange={(e) => setRestockNotes(e.target.value)}
                          />
                        </div>
                        <Button
                          size="sm"
                          disabled={isPending}
                          onClick={() => handleRestock(item.id)}
                        >
                          Sumar
                        </Button>
                      </div>
                    ) : null}

                    {isOwner && adjustItemId === item.id ? (
                      <div className="flex flex-wrap items-end gap-2 rounded-lg border border-amber-300 bg-background p-2.5">
                        <div className="w-24 space-y-1">
                          <Label className="text-[11px]">Delta (+/-)</Label>
                          <Input
                            type="number"
                            className="h-8 text-xs"
                            value={adjustDelta}
                            onChange={(e) => setAdjustDelta(e.target.value)}
                          />
                        </div>
                        <div className="min-w-[140px] flex-1 space-y-1">
                          <Label className="text-[11px]">Motivo *</Label>
                          <Input
                            className="h-8 text-xs"
                            value={adjustReason}
                            onChange={(e) => setAdjustReason(e.target.value)}
                          />
                        </div>
                        <Button
                          size="sm"
                          disabled={isPending}
                          onClick={() => handleAdjust(item.id)}
                        >
                          Aplicar
                        </Button>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>

          {/* Consumibles Unitarios Caros CABIN_UNIT */}
          <div className="space-y-3 border-t pt-5">
            <div>
              <h2 className="text-base font-semibold">
                Consumibles Unitarios por Servicio (descuento automático al
                completar turno)
              </h2>
              <p className="text-xs text-muted-foreground">
                Cartuchos descartables, ampollas o viales que se descuentan
                automáticamente cuando una sesión pasa a Finalizado.
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {cabinUnitAll.map((item) => (
                <Card key={item.id}>
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <CardTitle className="text-base">{item.name}</CardTitle>
                        <CardDescription>{item.unitLabel}</CardDescription>
                      </div>
                      {renderSeverityBadge(
                        item.severity,
                        item.currentStock,
                        item.minStock
                      )}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    {item.linkedServices.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {item.linkedServices.map((ls) => (
                          <Badge
                            key={ls.consumableId}
                            variant="secondary"
                            className="gap-1 text-[11px]"
                          >
                            <Link2 className="h-3 w-3" />
                            {ls.serviceName} ({ls.quantityPerSession}/sesión)
                            {isOwner ? (
                              <button
                                type="button"
                                className="ml-1 text-destructive hover:underline"
                                onClick={() => {
                                  startTransition(async () => {
                                    const res =
                                      await deleteServiceConsumableAction(
                                        tenantSlug,
                                        ls.consumableId
                                      );
                                    notify(res);
                                    if (res.ok) router.refresh();
                                  });
                                }}
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            ) : null}
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <p className="text-muted-foreground">
                        Sin servicios vinculados todavía.
                      </p>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isPending}
                        onClick={() =>
                          setRestockItemId(
                            restockItemId === item.id ? null : item.id
                          )
                        }
                      >
                        Reponer (+)
                      </Button>
                      {isOwner ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={isPending}
                          onClick={() =>
                            setAdjustItemId(
                              adjustItemId === item.id ? null : item.id
                            )
                          }
                        >
                          Ajuste físico
                        </Button>
                      ) : null}
                    </div>

                    {restockItemId === item.id ? (
                      <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-background p-2.5">
                        <div className="w-24 space-y-1">
                          <Label className="text-[11px]">Cantidad</Label>
                          <Input
                            type="number"
                            min={1}
                            className="h-8 text-xs"
                            value={restockQty}
                            onChange={(e) => setRestockQty(e.target.value)}
                          />
                        </div>
                        <Button
                          size="sm"
                          disabled={isPending}
                          onClick={() => handleRestock(item.id)}
                        >
                          Sumar
                        </Button>
                      </div>
                    ) : null}

                    {isOwner && adjustItemId === item.id ? (
                      <div className="flex flex-wrap items-end gap-2 rounded-lg border border-amber-300 bg-background p-2.5">
                        <div className="w-24 space-y-1">
                          <Label className="text-[11px]">Delta (+/-)</Label>
                          <Input
                            type="number"
                            className="h-8 text-xs"
                            value={adjustDelta}
                            onChange={(e) => setAdjustDelta(e.target.value)}
                          />
                        </div>
                        <div className="min-w-[140px] flex-1 space-y-1">
                          <Label className="text-[11px]">Motivo *</Label>
                          <Input
                            className="h-8 text-xs"
                            value={adjustReason}
                            onChange={(e) => setAdjustReason(e.target.value)}
                          />
                        </div>
                        <Button
                          size="sm"
                          disabled={isPending}
                          onClick={() => handleAdjust(item.id)}
                        >
                          Aplicar
                        </Button>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              ))}
            </div>

            {isOwner && cabinUnitItems.length > 0 ? (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">
                    Vincular consumible unitario a servicio (solo OWNER)
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <form
                    onSubmit={handleLinkConsumable}
                    className="flex flex-wrap items-end gap-3"
                  >
                    <div className="min-w-[180px] flex-1 space-y-1">
                      <Label className="text-xs">Servicio</Label>
                      <select
                        value={linkServiceId}
                        onChange={(e) => setLinkServiceId(e.target.value)}
                        className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm"
                      >
                        {data.services.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="min-w-[180px] flex-1 space-y-1">
                      <Label className="text-xs">Consumible CABIN_UNIT</Label>
                      <select
                        value={linkItemId}
                        onChange={(e) => setLinkItemId(e.target.value)}
                        className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm"
                      >
                        {cabinUnitItems.map((i) => (
                          <option key={i.id} value={i.id}>
                            {i.name} ({i.unitLabel})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="w-28 space-y-1">
                      <Label className="text-xs">Cant./sesión</Label>
                      <Input
                        type="number"
                        min={1}
                        value={linkQty}
                        onChange={(e) => setLinkQty(e.target.value)}
                      />
                    </div>
                    <Button type="submit" size="sm" disabled={isPending}>
                      Vincular
                    </Button>
                  </form>
                </CardContent>
              </Card>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* ====================================================================
          TAB 3: MOVIMIENTOS / KARDEX
         ==================================================================== */}
      {tab === "movements" ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Historial de Movimientos (Kardex Inmutable)
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {data.movements.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Todavía no hay movimientos registrados.
              </p>
            ) : (
              data.movements.map((m) => (
                <div
                  key={m.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">
                        {m.itemName}
                      </span>
                      <Badge variant="outline" className="text-[10px]">
                        {MOVEMENT_LABELS[m.type] ?? m.type}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-muted-foreground">
                      {formatDateTimeInTenantTz(m.createdAtIso, timezone)} · por{" "}
                      {m.createdByName}
                      {m.notes ? ` · ${m.notes}` : ""}
                    </p>
                  </div>
                  <div className="text-right font-mono">
                    <span
                      className={
                        m.quantityDelta > 0
                          ? "font-bold text-emerald-700"
                          : "font-bold text-destructive"
                      }
                    >
                      {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                    </span>
                    <span className="ml-2 text-muted-foreground">
                      → Stock: <strong>{m.stockAfter}</strong>
                    </span>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
