"use server";

import type { ModuleKey } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSuperAdmin } from "@/core/auth/guards";
import { AppError } from "@/core/errors";
import { setTenantModuleEnabled } from "@/core/modules/guards";
import { MODULE_KEYS } from "@/core/modules/registry";
import {
  assignTenantOwner,
  createTenantWithOwner,
  toggleTenantActive,
} from "@/core/tenant/admin-service";
import type { ActionResult } from "@/shared/types";

function formatActionError(error: unknown): string {
  if (error instanceof z.ZodError) {
    return error.issues[0]?.message ?? "Datos inválidos.";
  }
  if (error instanceof AppError) {
    return error.message;
  }
  return "Ocurrió un error inesperado al procesar la operación.";
}

export async function createTenantAction(
  _prevState: ActionResult<{ tenantId: string; slug: string }>,
  formData: FormData
): Promise<ActionResult<{ tenantId: string; slug: string }>> {
  try {
    const admin = await requireSuperAdmin();
    const rawModules = formData.getAll("initialModules").map(String);
    const validModules = rawModules.filter((m): m is ModuleKey =>
      (MODULE_KEYS as readonly string[]).includes(m)
    );

    const { tenant } = await createTenantWithOwner({
      actorUserId: admin.id,
      input: {
        name: String(formData.get("name") ?? ""),
        slug: String(formData.get("slug") ?? ""),
        timezone: String(
          formData.get("timezone") ?? "America/Argentina/Buenos_Aires"
        ),
        currency: String(formData.get("currency") ?? "ARS"),
        ownerName: String(formData.get("ownerName") ?? ""),
        ownerEmail: String(formData.get("ownerEmail") ?? ""),
        ownerPassword: String(formData.get("ownerPassword") ?? ""),
        initialModules:
          validModules.length > 0
            ? validModules
            : ["CATALOG", "CLIENTS", "AGENDA"],
      },
    });

    revalidatePath("/admin");

    return {
      ok: true,
      message: `Estética "${tenant.name}" creada con éxito (/t/${tenant.slug}).`,
      data: { tenantId: tenant.id, slug: tenant.slug },
    };
  } catch (error) {
    return { ok: false, error: formatActionError(error) };
  }
}

export async function toggleTenantActiveAction(input: {
  tenantId: string;
  isActive: boolean;
}): Promise<ActionResult> {
  try {
    const admin = await requireSuperAdmin();
    const updated = await toggleTenantActive({
      tenantId: input.tenantId,
      isActive: input.isActive,
      actorUserId: admin.id,
    });

    revalidatePath("/admin");
    revalidatePath(`/admin/tenants/${updated.id}`);
    revalidatePath(`/t/${updated.slug}`, "layout");

    return {
      ok: true,
      message: input.isActive
        ? "Estética activada."
        : "Estética desactivada.",
    };
  } catch (error) {
    return { ok: false, error: formatActionError(error) };
  }
}

export async function toggleTenantModuleAction(input: {
  tenantId: string;
  tenantSlug: string;
  moduleKey: ModuleKey;
  enabled: boolean;
}): Promise<ActionResult<{ moduleKey: ModuleKey; enabled: boolean }>> {
  try {
    const admin = await requireSuperAdmin();
    const result = await setTenantModuleEnabled({
      tenantId: input.tenantId,
      moduleKey: input.moduleKey,
      enabled: input.enabled,
      actorUserId: admin.id,
    });

    revalidatePath("/admin");
    revalidatePath(`/admin/tenants/${input.tenantId}`);
    revalidatePath(`/t/${input.tenantSlug}`, "layout");

    return {
      ok: true,
      data: result,
      message: input.enabled
        ? `Módulo ${input.moduleKey} habilitado.`
        : `Módulo ${input.moduleKey} deshabilitado.`,
    };
  } catch (error) {
    return { ok: false, error: formatActionError(error) };
  }
}

export async function assignOwnerAction(
  _prevState: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  try {
    const admin = await requireSuperAdmin();
    const tenantId = String(formData.get("tenantId") ?? "");

    await assignTenantOwner({
      actorUserId: admin.id,
      input: {
        tenantId,
        name: String(formData.get("name") ?? ""),
        email: String(formData.get("email") ?? ""),
        password: String(formData.get("password") ?? ""),
      },
    });

    revalidatePath("/admin");
    revalidatePath(`/admin/tenants/${tenantId}`);

    return {
      ok: true,
      message: "Dueño asignado correctamente a la estética.",
    };
  } catch (error) {
    return { ok: false, error: formatActionError(error) };
  }
}
