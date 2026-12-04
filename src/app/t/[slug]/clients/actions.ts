"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError } from "@/core/errors";
import { requireModule } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import { saveClient } from "@/modules/clients/service";
import type { ActionResult } from "@/shared/types";

export async function saveClientAction(
  slug: string,
  payload: {
    id?: string;
    firstName: string;
    lastName: string;
    phone: string;
    email?: string | null;
    birthDate?: string | null;
    notes?: string | null;
    isActive: boolean;
  }
): Promise<ActionResult> {
  try {
    const access = await requireTenantAccess(slug, {
      roles: ["OWNER", "RECEPTIONIST"],
    });
    await requireModule(access.tenant.id, "CLIENTS");

    await saveClient({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input: payload,
    });

    revalidatePath(`/t/${slug}/clients`);
    revalidatePath(`/t/${slug}/agenda`);

    return { ok: true, message: "Clienta guardada correctamente." };
  } catch (error) {
    if (error instanceof z.ZodError) {
      return { ok: false, error: error.issues[0]?.message ?? "Datos inválidos." };
    }
    if (error instanceof AppError) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: "No se pudo guardar la clienta." };
  }
}
