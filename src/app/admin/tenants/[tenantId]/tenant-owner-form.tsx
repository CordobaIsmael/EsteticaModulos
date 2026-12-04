"use client";

import { useActionState, useTransition } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Power,
  UserPlus,
} from "lucide-react";
import {
  assignOwnerAction,
  toggleTenantActiveAction,
} from "@/app/admin/actions";
import type { ActionResult } from "@/shared/types";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";

const INITIAL_STATE: ActionResult = { ok: false };

export function TenantOwnerForm({ tenantId }: { tenantId: string }) {
  const [state, formAction, isPending] = useActionState(
    assignOwnerAction,
    INITIAL_STATE
  );

  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="tenantId" value={tenantId} />

      {state.error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{state.error}</span>
        </div>
      ) : null}

      {state.ok && state.message ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{state.message}</span>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="assign-owner-name">Nombre</Label>
          <Input
            id="assign-owner-name"
            name="name"
            placeholder="Nombre del dueño"
            required
            disabled={isPending}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="assign-owner-email">Email</Label>
          <Input
            id="assign-owner-email"
            name="email"
            type="email"
            placeholder="dueno@estetica.com"
            required
            disabled={isPending}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="assign-owner-password">
            Contraseña (si es nuevo)
          </Label>
          <Input
            id="assign-owner-password"
            name="password"
            type="password"
            placeholder="Opcional si ya existe"
            disabled={isPending}
          />
        </div>
      </div>

      <Button type="submit" size="sm" disabled={isPending}>
        {isPending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Asignando...
          </>
        ) : (
          <>
            <UserPlus className="h-4 w-4" />
            Asignar / activar OWNER
          </>
        )}
      </Button>
    </form>
  );
}

export function TenantStatusToggleButton({
  tenantId,
  isActive,
}: {
  tenantId: string;
  isActive: boolean;
}) {
  const [isPending, startTransition] = useTransition();

  return (
    <Button
      type="button"
      variant={isActive ? "outline" : "default"}
      size="sm"
      disabled={isPending}
      onClick={() => {
        startTransition(async () => {
          await toggleTenantActiveAction({ tenantId, isActive: !isActive });
        });
      }}
    >
      <Power className="h-4 w-4" />
      {isActive ? "Desactivar estética" : "Reactivar estética"}
    </Button>
  );
}
