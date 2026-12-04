"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import type { Role } from "@prisma/client";
import {
  AlertCircle,
  CheckCircle2,
  FileHeart,
  Mail,
  Package,
  Phone,
  Search,
  UserPlus,
  Wallet,
  X,
} from "lucide-react";
import {
  getClientWalletHistoryAction,
  manualWalletAdjustmentAction,
} from "@/app/t/[slug]/billing/actions";
import { saveClientAction } from "@/app/t/[slug]/clients/actions";
import type { ClientDirectoryItem } from "@/modules/clients/service";
import type { ClientPackSummaryDTO } from "@/modules/packs/service";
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

type WalletHistoryData = NonNullable<
  Awaited<ReturnType<typeof getClientWalletHistoryAction>>["data"]
>;

export function ClientsDirectory({
  tenantSlug,
  currency,
  timezone,
  role,
  clients,
  hasClinicalRecords,
  hasBilling,
  hasPacks = false,
  walletBalances,
  activePacksByClient = {},
}: {
  tenantSlug: string;
  currency: string;
  timezone: string;
  role: Role;
  clients: ClientDirectoryItem[];
  hasClinicalRecords: boolean;
  hasBilling: boolean;
  hasPacks?: boolean;
  walletBalances: Record<string, number>;
  activePacksByClient?: Record<string, ClientPackSummaryDTO[]>;
}) {
  const [search, setSearch] = useState("");
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  const [editId, setEditId] = useState<string | undefined>(undefined);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [notes, setNotes] = useState("");

  // Wallet modal state
  const [walletClient, setWalletClient] = useState<ClientDirectoryItem | null>(
    null
  );
  const [walletHistory, setWalletHistory] = useState<WalletHistoryData | null>(
    null
  );
  const [adjDirection, setAdjDirection] = useState<"CREDIT" | "DEBIT">(
    "CREDIT"
  );
  const [adjAmountMajor, setAdjAmountMajor] = useState("");
  const [adjReason, setAdjReason] = useState("");

  const q = search.trim().toLowerCase();
  const filtered = q
    ? clients.filter(
        (c) =>
          c.fullName.toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q) ||
          (c.email?.toLowerCase().includes(q) ?? false)
      )
    : clients;

  function loadForEdit(client: ClientDirectoryItem) {
    setEditId(client.id);
    setFirstName(client.firstName);
    setLastName(client.lastName);
    setPhone(client.phone);
    setEmail(client.email ?? "");
    setBirthDate(client.birthDate ?? "");
    setNotes(client.notes ?? "");
    setFeedback(null);
  }

  function resetForm() {
    setEditId(undefined);
    setFirstName("");
    setLastName("");
    setPhone("");
    setEmail("");
    setBirthDate("");
    setNotes("");
  }

  function openWalletModal(client: ClientDirectoryItem) {
    setWalletClient(client);
    setWalletHistory(null);
    setAdjAmountMajor("");
    setAdjReason("");
    startTransition(async () => {
      const res = await getClientWalletHistoryAction(tenantSlug, client.id);
      if (res.ok && res.data) {
        setWalletHistory(res.data);
      }
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          Directorio de Clientas
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Acceso exclusivo para recepción y administración (protección anti-fuga
          activa).
        </p>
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

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>
              {editId ? "Editar clienta" : "Nueva clienta"}
            </CardTitle>
            <CardDescription>
              Alta rápida con teléfono para recordatorios de WhatsApp.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="cli-first">Nombre</Label>
                <Input
                  id="cli-first"
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  placeholder="Camila"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cli-last">Apellido</Label>
                <Input
                  id="cli-last"
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  placeholder="Gómez"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="cli-phone">Teléfono (WhatsApp)</Label>
              <Input
                id="cli-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+54 9 11 5555-1234"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="cli-email">Email (opcional)</Label>
                <Input
                  id="cli-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="camila@mail.com"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cli-birth">Nacimiento</Label>
                <Input
                  id="cli-birth"
                  type="date"
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="cli-notes">Notas generales</Label>
              <textarea
                id="cli-notes"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Preferencias de horario, cómo nos conoció..."
                className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <Button
                type="button"
                className="flex-1"
                disabled={isPending}
                onClick={() => {
                  startTransition(async () => {
                    const res = await saveClientAction(tenantSlug, {
                      id: editId,
                      firstName,
                      lastName,
                      phone,
                      email: email || null,
                      birthDate: birthDate || null,
                      notes: notes || null,
                      isActive: true,
                    });
                    if (res.ok) {
                      setFeedback({
                        type: "ok",
                        text: res.message ?? "Guardada.",
                      });
                      resetForm();
                    } else {
                      setFeedback({
                        type: "error",
                        text: res.error ?? "Error al guardar.",
                      });
                    }
                  });
                }}
              >
                <UserPlus className="h-4 w-4" />
                {editId ? "Guardar cambios" : "Registrar clienta"}
              </Button>
              {editId ? (
                <Button type="button" variant="outline" onClick={resetForm}>
                  Cancelar
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>

        <div className="space-y-4 lg:col-span-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por nombre, apellido o teléfono..."
              className="pl-9"
            />
          </div>

          <div className="space-y-2.5">
            {filtered.length === 0 ? (
              <Card>
                <CardContent className="p-6 text-center text-sm text-muted-foreground">
                  No se encontraron clientas con ese criterio.
                </CardContent>
              </Card>
            ) : (
              filtered.map((client) => {
                const balanceCents = walletBalances[client.id] ?? 0;
                const clientPacks = hasPacks
                  ? activePacksByClient[client.id] ?? []
                  : [];
                return (
                  <Card key={client.id}>
                    <CardContent className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-foreground">
                            {client.fullName}
                          </span>
                          <Badge variant="outline">
                            {client.appointmentsCount} visita(s)
                          </Badge>
                          {hasBilling && balanceCents > 0 ? (
                            <Badge variant="accent" className="gap-1 font-mono">
                              <Wallet className="h-3 w-3" />
                              Saldo: {formatCents(balanceCents, currency)}
                            </Badge>
                          ) : null}
                          {clientPacks.map((pk) => (
                            <Badge
                              key={pk.id}
                              variant="secondary"
                              className="gap-1"
                              title={`Pack activo · Vence: ${pk.expiresDateKey ?? "Sin vencimiento"}`}
                            >
                              <Package className="h-3 w-3 text-primary" />
                              {pk.name}: {pk.remainingSessions}/{pk.totalSessions}{" "}
                              disp.
                            </Badge>
                          ))}
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1 font-mono">
                            <Phone className="h-3.5 w-3.5 text-primary" />
                            {client.phone}
                          </span>
                          {client.email ? (
                            <span className="inline-flex items-center gap-1">
                              <Mail className="h-3.5 w-3.5" />
                              {client.email}
                            </span>
                          ) : null}
                        </div>
                        {client.notes ? (
                          <p className="text-xs text-muted-foreground">
                            {client.notes}
                          </p>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {hasBilling ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => openWalletModal(client)}
                          >
                            <Wallet className="h-3.5 w-3.5 text-primary" />
                            Saldo
                          </Button>
                        ) : null}
                        {hasClinicalRecords ? (
                          <Button asChild variant="secondary" size="sm">
                            <Link
                              href={`/t/${tenantSlug}/clients/${client.id}/clinical`}
                            >
                              <FileHeart className="h-3.5 w-3.5 text-primary" />
                              Ficha clínica
                            </Link>
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => loadForEdit(client)}
                        >
                          Editar
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Modal de Saldo a Favor / Billetera */}
      {walletClient ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-border bg-card p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-foreground">
                  Saldo a favor · {walletClient.fullName}
                </h2>
                <p className="font-mono text-sm font-bold text-primary">
                  Disponible:{" "}
                  {formatCents(
                    walletHistory?.balanceCents ??
                      walletBalances[walletClient.id] ??
                      0,
                    currency
                  )}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setWalletClient(null)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            {role === "OWNER" ? (
              <div className="mb-4 space-y-2 rounded-lg border border-border bg-background p-3 text-xs">
                <p className="font-semibold text-foreground">
                  Ajuste manual (solo OWNER)
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={adjDirection}
                    onChange={(e) =>
                      setAdjDirection(e.target.value as "CREDIT" | "DEBIT")
                    }
                    className="h-8 rounded-md border border-input bg-card px-2 text-xs"
                  >
                    <option value="CREDIT">Acreditar (+)</option>
                    <option value="DEBIT">Debitar (−)</option>
                  </select>
                  <Input
                    value={adjAmountMajor}
                    onChange={(e) => setAdjAmountMajor(e.target.value)}
                    placeholder={`Monto (${currency})`}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="flex gap-2">
                  <Input
                    value={adjReason}
                    onChange={(e) => setAdjReason(e.target.value)}
                    placeholder="Motivo obligatorio (AuditLog)..."
                    className="h-8 flex-1 text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    disabled={isPending}
                    onClick={() => {
                      startTransition(async () => {
                        const res = await manualWalletAdjustmentAction(
                          tenantSlug,
                          {
                            clientId: walletClient.id,
                            direction: adjDirection,
                            amountMajor: adjAmountMajor,
                            reason: adjReason,
                          }
                        );
                        if (res.ok) {
                          setAdjAmountMajor("");
                          setAdjReason("");
                          const refreshed = await getClientWalletHistoryAction(
                            tenantSlug,
                            walletClient.id
                          );
                          if (refreshed.ok && refreshed.data) {
                            setWalletHistory(refreshed.data);
                          }
                        } else {
                          setFeedback({
                            type: "error",
                            text: res.error ?? "Error.",
                          });
                        }
                      });
                    }}
                  >
                    Aplicar
                  </Button>
                </div>
              </div>
            ) : null}

            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Movimientos de billetera
              </p>
              {!walletHistory ? (
                <p className="text-xs text-muted-foreground">Cargando...</p>
              ) : walletHistory.transactions.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  Sin movimientos de saldo a favor.
                </p>
              ) : (
                walletHistory.transactions.map((tx) => (
                  <div
                    key={tx.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2 text-xs"
                  >
                    <div>
                      <p className="font-medium text-foreground">{tx.reason}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">
                        {tx.type} ·{" "}
                        {formatDateTimeInTenantTz(tx.createdAtIso, timezone)}
                      </p>
                    </div>
                    <div className="text-right font-mono">
                      <span
                        className={cn(
                          "font-semibold",
                          tx.amountCents >= 0
                            ? "text-emerald-700"
                            : "text-red-700"
                        )}
                      >
                        {tx.amountCents >= 0 ? "+" : ""}
                        {formatCents(tx.amountCents, currency)}
                      </span>
                      <p className="text-[10px] text-muted-foreground">
                        Saldo: {formatCents(tx.balanceAfterCents, currency)}
                      </p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
