"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { AppError } from "@/core/errors";
import { requireModule } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import {
  logAndBuildRetentionWhatsApp,
  updateRetentionPolicy,
} from "@/modules/retention/service";

export type ActionResult<T = null> =
  | { ok: true; message?: string; data: T }
  | { ok: false; error: string };

function formatError(error: unknown): string {
  if (error instanceof ZodError) {
    return error.issues[0]?.message ?? "Revisá los campos del formulario.";
  }
  if (error instanceof AppError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "No se pudo completar la operación de retención.";
}

async function guardRetention(slug: string, ownerOnly = false) {
  const access = await requireTenantAccess(slug, {
    roles: ownerOnly ? ["OWNER"] : ["OWNER", "RECEPTIONIST"],
  });
  await requireModule(access.tenant.id, "RETENTION");
  return access;
}

export async function logRetentionWhatsAppAction(
  slug: string,
  input: unknown
): Promise<
  ActionResult<{
    logId: string;
    url: string;
    message: string;
    recentContactWarning: string | null;
  }>
> {
  try {
    const access = await guardRetention(slug);
    const res = await logAndBuildRetentionWhatsApp({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidatePath(`/t/${slug}/retention`);
    return {
      ok: true,
      message: res.recentContactWarning
        ? `Contacto registrado. Aviso: ${res.recentContactWarning}`
        : "Contacto registrado y enlace de WhatsApp listo.",
      data: res,
    };
  } catch (error) {
    return { ok: false, error: formatError(error) };
  }
}

export async function updateRetentionPolicyAction(
  slug: string,
  input: unknown
): Promise<ActionResult<null>> {
  try {
    const access = await guardRetention(slug, true);
    await updateRetentionPolicy({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidatePath(`/t/${slug}/retention`);
    return {
      ok: true,
      message: "Reglas y plantillas de retención actualizadas.",
      data: null,
    };
  } catch (error) {
    return { ok: false, error: formatError(error) };
  }
}
