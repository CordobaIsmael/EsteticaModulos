"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError } from "@/core/errors";
import { requireModule } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import {
  addEquipmentDateOverride,
  addProfessionalDateOverride,
  deleteEquipmentDateOverride,
  deleteProfessionalDateOverride,
  replaceProfessionalSchedules,
  saveEquipment,
  saveProfessional,
  saveRoom,
  saveService,
} from "@/modules/catalog/service";
import { parseMajorToCents, bigintCentsToSafeNumber } from "@/shared/lib/money";
import type { ActionResult } from "@/shared/types";

function toErrorMessage(error: unknown): string {
  if (error instanceof z.ZodError) {
    return error.issues[0]?.message ?? "Datos inválidos.";
  }
  if (error instanceof AppError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "No se pudo completar la operación.";
}

async function guardCatalog(slug: string) {
  const access = await requireTenantAccess(slug, {
    roles: ["OWNER", "RECEPTIONIST"],
  });
  await requireModule(access.tenant.id, "CATALOG");
  return access;
}

export async function saveProfessionalAction(
  slug: string,
  payload: {
    id?: string;
    userId?: string | null;
    name: string;
    phone?: string | null;
    colorHex: string;
    type: "STAFF" | "EXTERNAL";
    isActive: boolean;
  }
): Promise<ActionResult> {
  try {
    const access = await guardCatalog(slug);
    await saveProfessional({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      input: payload,
    });
    revalidatePath(`/t/${slug}/catalog`);
    revalidatePath(`/t/${slug}/agenda`);
    return { ok: true, message: "Profesional guardada." };
  } catch (error) {
    return { ok: false, error: toErrorMessage(error) };
  }
}

export async function saveProfessionalSchedulesAction(
  slug: string,
  payload: {
    professionalId: string;
    slots: Array<{ dayOfWeek: number; startTime: string; endTime: string }>;
  }
): Promise<ActionResult> {
  try {
    const access = await guardCatalog(slug);
    await replaceProfessionalSchedules({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      input: payload,
    });
    revalidatePath(`/t/${slug}/catalog`);
    revalidatePath(`/t/${slug}/agenda`);
    return { ok: true, message: "Horario semanal actualizado." };
  } catch (error) {
    return { ok: false, error: toErrorMessage(error) };
  }
}

export async function addProfessionalOverrideAction(
  slug: string,
  payload: {
    professionalId: string;
    date: string;
    isAvailable: boolean;
    startTime?: string | null;
    endTime?: string | null;
    reason?: string | null;
  }
): Promise<ActionResult> {
  try {
    const access = await guardCatalog(slug);
    await addProfessionalDateOverride({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      input: payload,
    });
    revalidatePath(`/t/${slug}/catalog`);
    revalidatePath(`/t/${slug}/agenda`);
    return { ok: true, message: "Excepción / jornada agregada." };
  } catch (error) {
    return { ok: false, error: toErrorMessage(error) };
  }
}

export async function deleteProfessionalOverrideAction(
  slug: string,
  overrideId: string
): Promise<ActionResult> {
  try {
    const access = await guardCatalog(slug);
    await deleteProfessionalDateOverride({
      tenantId: access.tenant.id,
      overrideId,
    });
    revalidatePath(`/t/${slug}/catalog`);
    revalidatePath(`/t/${slug}/agenda`);
    return { ok: true, message: "Excepción eliminada." };
  } catch (error) {
    return { ok: false, error: toErrorMessage(error) };
  }
}

export async function saveRoomAction(
  slug: string,
  payload: {
    id?: string;
    name: string;
    category: string;
    isActive: boolean;
  }
): Promise<ActionResult> {
  try {
    const access = await guardCatalog(slug);
    await saveRoom({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      input: payload,
    });
    revalidatePath(`/t/${slug}/catalog`);
    revalidatePath(`/t/${slug}/agenda`);
    return { ok: true, message: "Cabina guardada." };
  } catch (error) {
    return { ok: false, error: toErrorMessage(error) };
  }
}

export async function saveEquipmentAction(
  slug: string,
  payload: {
    id?: string;
    name: string;
    ownershipType: "OWNED" | "RENTED_EVENT";
    isActive: boolean;
  }
): Promise<ActionResult> {
  try {
    const access = await guardCatalog(slug);
    await saveEquipment({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      input: payload,
    });
    revalidatePath(`/t/${slug}/catalog`);
    revalidatePath(`/t/${slug}/agenda`);
    return { ok: true, message: "Equipo guardado." };
  } catch (error) {
    return { ok: false, error: toErrorMessage(error) };
  }
}

export async function addEquipmentOverrideAction(
  slug: string,
  payload: {
    equipmentId: string;
    date: string;
    isAvailable: boolean;
    startTime?: string | null;
    endTime?: string | null;
    reason?: string | null;
  }
): Promise<ActionResult> {
  try {
    const access = await guardCatalog(slug);
    await addEquipmentDateOverride({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      input: payload,
    });
    revalidatePath(`/t/${slug}/catalog`);
    revalidatePath(`/t/${slug}/agenda`);
    return { ok: true, message: "Jornada / mantenimiento de equipo agregado." };
  } catch (error) {
    return { ok: false, error: toErrorMessage(error) };
  }
}

export async function deleteEquipmentOverrideAction(
  slug: string,
  overrideId: string
): Promise<ActionResult> {
  try {
    const access = await guardCatalog(slug);
    await deleteEquipmentDateOverride({
      tenantId: access.tenant.id,
      overrideId,
    });
    revalidatePath(`/t/${slug}/catalog`);
    revalidatePath(`/t/${slug}/agenda`);
    return { ok: true, message: "Excepción eliminada." };
  } catch (error) {
    return { ok: false, error: toErrorMessage(error) };
  }
}

export async function saveServiceAction(
  slug: string,
  payload: {
    id?: string;
    name: string;
    category: string;
    durationMin: number;
    bufferAfterMin: number;
    priceMajor: string;
    depositType: "NONE" | "FIXED" | "PERCENTAGE";
    depositFixedMajor?: string;
    depositPercent?: number | null;
    recommendedReturnDays?: number | null;
    requiresConsent: boolean;
    isActive: boolean;
    professionalIds: string[];
    roomIds: string[];
    equipmentIds: string[];
  }
): Promise<ActionResult> {
  try {
    const access = await guardCatalog(slug);
    const priceCents = bigintCentsToSafeNumber(
      parseMajorToCents(payload.priceMajor)
    );
    const depositFixedCents =
      payload.depositType === "FIXED" && payload.depositFixedMajor
        ? bigintCentsToSafeNumber(parseMajorToCents(payload.depositFixedMajor))
        : null;

    await saveService({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      input: {
        id: payload.id,
        name: payload.name,
        category: payload.category,
        durationMin: payload.durationMin,
        bufferAfterMin: payload.bufferAfterMin,
        priceCents,
        depositType: payload.depositType,
        depositFixedCents,
        depositPercent:
          payload.depositType === "PERCENTAGE"
            ? (payload.depositPercent ?? null)
            : null,
        recommendedReturnDays: payload.recommendedReturnDays ?? null,
        requiresConsent: payload.requiresConsent,
        isActive: payload.isActive,
        professionalIds: payload.professionalIds,
        roomIds: payload.roomIds,
        equipmentIds: payload.equipmentIds,
      },
    });

    revalidatePath(`/t/${slug}/catalog`);
    revalidatePath(`/t/${slug}/agenda`);
    return { ok: true, message: "Servicio guardado." };
  } catch (error) {
    return { ok: false, error: toErrorMessage(error) };
  }
}
