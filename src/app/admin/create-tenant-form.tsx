"use client";

import { useActionState } from "react";
import { AlertCircle, CheckCircle2, Loader2, Plus } from "lucide-react";
import { createTenantAction } from "@/app/admin/actions";
import type { ModuleDefinition } from "@/core/modules/registry";
import type { ActionResult } from "@/shared/types";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";

const INITIAL_STATE: ActionResult<{ tenantId: string; slug: string }> = {
  ok: false,
};

const DEFAULT_CHECKED = new Set(["CATALOG", "CLIENTS", "AGENDA"]);

export function CreateTenantForm({
  modules,
}: {
  modules: ModuleDefinition[];
}) {
  const [state, formAction, isPending] = useActionState(
    createTenantAction,
    INITIAL_STATE
  );

  return (
    <form action={formAction} className="space-y-4">
      {state.error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{state.error}</span>
        </div>
      ) : null}

      {state.ok && state.message ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{state.message}</span>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="tenant-name">Nombre de la estética</Label>
          <Input
            id="tenant-name"
            name="name"
            placeholder="Ej. Centro Lumina"
            required
            disabled={isPending}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="tenant-slug">Slug URL (opcional)</Label>
          <Input
            id="tenant-slug"
            name="slug"
            placeholder="centro-lumina"
            disabled={isPending}
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="tenant-timezone">Zona horaria (IANA)</Label>
          <Input
            id="tenant-timezone"
            name="timezone"
            defaultValue="America/Argentina/Buenos_Aires"
            required
            disabled={isPending}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="tenant-currency">Moneda (ISO)</Label>
          <Input
            id="tenant-currency"
            name="currency"
            defaultValue="ARS"
            maxLength={3}
            required
            disabled={isPending}
          />
        </div>
      </div>

      <div className="border-t border-border pt-4">
        <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Usuario Dueño (OWNER)
        </p>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="owner-name">Nombre completo</Label>
            <Input
              id="owner-name"
              name="ownerName"
              placeholder="María Pérez"
              required
              disabled={isPending}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="owner-email">Email</Label>
            <Input
              id="owner-email"
              name="ownerEmail"
              type="email"
              placeholder="maria@lumina.com"
              required
              disabled={isPending}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="owner-password">Contraseña inicial</Label>
            <Input
              id="owner-password"
              name="ownerPassword"
              type="password"
              placeholder="Mín. 8 caracteres (si es nuevo)"
              disabled={isPending}
            />
          </div>
        </div>
      </div>

      <div className="border-t border-border pt-4">
        <p className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Módulos iniciales (las dependencias se incluyen automáticamente)
        </p>
        <div className="grid gap-2 sm:grid-cols-3">
          {modules.map((mod) => (
            <label
              key={mod.key}
              className="flex cursor-pointer items-center gap-2 rounded-md border border-border bg-background px-3 py-2 text-xs font-medium hover:bg-secondary/60"
            >
              <input
                type="checkbox"
                name="initialModules"
                value={mod.key}
                defaultChecked={DEFAULT_CHECKED.has(mod.key)}
                disabled={isPending}
                className="h-3.5 w-3.5 accent-primary"
              />
              <span>{mod.shortName}</span>
            </label>
          ))}
        </div>
      </div>

      <Button type="submit" disabled={isPending}>
        {isPending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Creando estética...
          </>
        ) : (
          <>
            <Plus className="h-4 w-4" />
            Crear estética y asignar dueño
          </>
        )}
      </Button>
    </form>
  );
}
