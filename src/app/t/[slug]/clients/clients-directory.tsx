"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  FileHeart,
  Mail,
  Phone,
  Search,
  UserPlus,
} from "lucide-react";
import { saveClientAction } from "@/app/t/[slug]/clients/actions";
import type { ClientDirectoryItem } from "@/modules/clients/service";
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

export function ClientsDirectory({
  tenantSlug,
  clients,
  hasClinicalRecords,
}: {
  tenantSlug: string;
  clients: ClientDirectoryItem[];
  hasClinicalRecords: boolean;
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          Directorio de Clientas
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Acceso exclusivo para recepción y administración (protección anti-fuga activa).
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
              filtered.map((client) => (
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
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
