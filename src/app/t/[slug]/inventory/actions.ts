"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { AppError } from "@/core/errors";
import { requireModule } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import { ensureInventoryProvidersRegistered } from "@/modules/inventory/provider";
import {
  adjustStock,
  createInventoryItem,
  deleteServiceConsumable,
  openCabinBulkUnit,
  recordRestock,
  updateInventoryItem,
  upsertServiceConsumable,
} from "@/modules/inventory/service";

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
  return "No se pudo completar la operación de inventario.";
}

async function guardInventory(slug: string, ownerOnly = false) {
  ensureInventoryProvidersRegistered();
  const access = await requireTenantAccess(slug, {
    roles: ownerOnly ? ["OWNER"] : ["OWNER", "RECEPTIONIST"],
  });
  await requireModule(access.tenant.id, "INVENTORY");
  return access;
}

function revalidateInventory(slug: string) {
  revalidatePath(`/t/${slug}/inventory`);
  revalidatePath(`/t/${slug}/billing`);
}

export async function createInventoryItemAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ id: string }>> {
  try {
    const access = await guardInventory(slug, true);
    const created = await createInventoryItem({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidateInventory(slug);
    return {
      ok: true,
      message: "Ítem agregado al inventario.",
      data: { id: created.id },
    };
  } catch (error) {
    return { ok: false, error: formatError(error) };
  }
}

export async function updateInventoryItemAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ id: string }>> {
  try {
    const access = await guardInventory(slug, true);
    const updated = await updateInventoryItem({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidateInventory(slug);
    return {
      ok: true,
      message: "Ítem actualizado.",
      data: { id: updated.id },
    };
  } catch (error) {
    return { ok: false, error: formatError(error) };
  }
}

export async function upsertServiceConsumableAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ id: string }>> {
  try {
    const access = await guardInventory(slug, true);
    const link = await upsertServiceConsumable({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidateInventory(slug);
    return {
      ok: true,
      message: "Consumible vinculado al servicio.",
      data: { id: link.id },
    };
  } catch (error) {
    return { ok: false, error: formatError(error) };
  }
}

export async function deleteServiceConsumableAction(
  slug: string,
  consumableId: string
): Promise<ActionResult<null>> {
  try {
    const access = await guardInventory(slug, true);
    await deleteServiceConsumable({
      tenantId: access.tenant.id,
      consumableId,
      actorUserId: access.user.id,
      actorRole: access.role,
    });
    revalidateInventory(slug);
    return { ok: true, message: "Vínculo eliminado.", data: null };
  } catch (error) {
    return { ok: false, error: formatError(error) };
  }
}

export async function recordRestockAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ stockAfter: number }>> {
  try {
    const access = await guardInventory(slug);
    const res = await recordRestock({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidateInventory(slug);
    return {
      ok: true,
      message: `Reposición registrada. Stock actual: ${res.item.currentStock}.`,
      data: { stockAfter: res.item.currentStock },
    };
  } catch (error) {
    return { ok: false, error: formatError(error) };
  }
}

export async function openCabinBulkUnitAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ stockAfter: number }>> {
  try {
    const access = await guardInventory(slug);
    const res = await openCabinBulkUnit({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidateInventory(slug);
    return {
      ok: true,
      message: `Envase pasado a uso en cabina. Quedan ${res.item.currentStock} en depósito.`,
      data: { stockAfter: res.item.currentStock },
    };
  } catch (error) {
    return { ok: false, error: formatError(error) };
  }
}

export async function adjustStockAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ stockAfter: number }>> {
  try {
    const access = await guardInventory(slug, true);
    const res = await adjustStock({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidateInventory(slug);
    return {
      ok: true,
      message: `Ajuste físico registrado (stock actual: ${res.item.currentStock}).`,
      data: { stockAfter: res.item.currentStock },
    };
  } catch (error) {
    return { ok: false, error: formatError(error) };
  }
}
