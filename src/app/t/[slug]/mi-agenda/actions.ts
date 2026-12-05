"use server";

import { revalidatePath } from "next/cache";
import { AppError } from "@/core/errors";
import { requireModule } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import { updateAppointmentItemStatus } from "@/modules/agenda/service";
import { ensureInventoryProvidersRegistered } from "@/modules/inventory/provider";
import type { ActionResult } from "@/shared/types";

export async function updateMyCabinItemStatusAction(
  slug: string,
  appointmentItemId: string,
  nextStatus: "IN_PROGRESS" | "COMPLETED"
): Promise<ActionResult> {
  try {
    ensureInventoryProvidersRegistered();
    const access = await requireTenantAccess(slug);
    await requireModule(access.tenant.id, "AGENDA");

    await updateAppointmentItemStatus({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input: { appointmentItemId, nextStatus },
    });

    revalidatePath(`/t/${slug}/mi-agenda`);
    revalidatePath(`/t/${slug}/agenda`);
    revalidatePath(`/t/${slug}/inventory`);

    return {
      ok: true,
      message:
        nextStatus === "IN_PROGRESS"
          ? "Sesión iniciada en cabina."
          : "Sesión finalizada.",
    };
  } catch (error) {
    if (error instanceof AppError) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: "No se pudo actualizar el estado del turno." };
  }
}
