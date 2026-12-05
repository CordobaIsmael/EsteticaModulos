"use server";

import { randomUUID } from "node:crypto";
import type { WaitlistStatus } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError } from "@/core/errors";
import { requireModule } from "@/core/modules/guards";
import { getStorageProvider } from "@/core/storage";
import { validateProofFile } from "@/core/storage/validation";
import { requireTenantAccess } from "@/core/tenant/context";
import {
  cancelAppointment,
  confirmDeposit,
  convertDepositToCredit,
  createAppointment,
  createWaitlistEntry,
  markArrived,
  markNoShow,
  rescheduleAppointment,
  sendAppointmentWhatsAppReminder,
  updateAgendaPolicy,
  updateWaitlistStatus,
  type WaitlistMatchDTO,
} from "@/modules/agenda/service";
import { ensureBillingAgendaHookRegistered } from "@/modules/billing/provider";
import { ensureInventoryProvidersRegistered } from "@/modules/inventory/provider";
import { ensurePacksProvidersRegistered } from "@/modules/packs/provider";
import { tenantDateTimeToUtc } from "@/shared/lib/date";
import { bigintCentsToSafeNumber, parseMajorToCents } from "@/shared/lib/money";
import type { ActionResult } from "@/shared/types";

ensureBillingAgendaHookRegistered();
ensurePacksProvidersRegistered();
ensureInventoryProvidersRegistered();

function toError(error: unknown): string {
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

async function guardReceptionAgenda(slug: string) {
  const access = await requireTenantAccess(slug, {
    roles: ["OWNER", "RECEPTIONIST"],
  });
  await requireModule(access.tenant.id, "AGENDA");
  return access;
}

export async function createAppointmentAction(
  slug: string,
  payload: {
    clientId: string;
    dateKey: string;
    expectedDepositMajor?: string;
    notes?: string | null;
    items: Array<{
      serviceId: string;
      professionalId: string;
      roomId: string | null;
      startTime: string;
      equipmentIds?: string[];
    }>;
  }
): Promise<ActionResult<{ appointmentId: string }>> {
  try {
    const access = await guardReceptionAgenda(slug);

    const expectedDepositCents =
      payload.expectedDepositMajor !== undefined &&
      payload.expectedDepositMajor.trim() !== ""
        ? bigintCentsToSafeNumber(
            parseMajorToCents(payload.expectedDepositMajor)
          )
        : undefined;

    const created = await createAppointment({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input: {
        clientId: payload.clientId,
        expectedDepositCents,
        notes: payload.notes ?? null,
        items: payload.items.map((item) => ({
          serviceId: item.serviceId,
          professionalId: item.professionalId,
          roomId: item.roomId,
          startAt: tenantDateTimeToUtc(
            payload.dateKey,
            item.startTime,
            access.tenant.timezone
          ),
          equipmentIds: item.equipmentIds,
        })),
      },
    });

    revalidatePath(`/t/${slug}/agenda`);
    revalidatePath(`/t/${slug}/mi-agenda`);
    return {
      ok: true,
      message: "Visita agendada correctamente.",
      data: { appointmentId: created.id },
    };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function confirmDepositAction(
  slug: string,
  formData: FormData
): Promise<ActionResult> {
  try {
    const access = await guardReceptionAgenda(slug);

    const appointmentId = String(formData.get("appointmentId") ?? "");
    const amountMajor = String(formData.get("paidDepositMajor") ?? "");
    const paymentMethod = String(formData.get("paymentMethod") ?? "TRANSFER");
    const reference = String(formData.get("reference") ?? "");
    const file = formData.get("proofFile");

    let proofKey: string | null = null;
    if (file instanceof File && file.size > 0) {
      const { mimeType, extension } = validateProofFile({
        contentType: file.type,
        sizeBytes: file.size,
      });
      const buffer = Buffer.from(await file.arrayBuffer());
      const key = `tenants/${access.tenant.id}/deposits/${randomUUID()}.${extension}`;
      await getStorageProvider().upload({
        key,
        body: buffer,
        contentType: mimeType,
      });
      proofKey = key;
    }

    const paidDepositCents = bigintCentsToSafeNumber(
      parseMajorToCents(amountMajor)
    );

    await confirmDeposit({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input: {
        appointmentId,
        paidDepositCents,
        paymentMethod,
        reference: reference || null,
        proofKey,
      },
    });

    revalidatePath(`/t/${slug}/agenda`);
    return { ok: true, message: "Seña confirmada y visita marcada como Confirmada." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function rescheduleAppointmentAction(
  slug: string,
  payload: {
    appointmentId: string;
    dateKey: string;
    items: Array<{
      serviceId: string;
      professionalId: string;
      roomId: string | null;
      startTime: string;
      equipmentIds?: string[];
    }>;
  }
): Promise<ActionResult> {
  try {
    const access = await guardReceptionAgenda(slug);
    await rescheduleAppointment({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input: {
        appointmentId: payload.appointmentId,
        items: payload.items.map((item) => ({
          serviceId: item.serviceId,
          professionalId: item.professionalId,
          roomId: item.roomId,
          startAt: tenantDateTimeToUtc(
            payload.dateKey,
            item.startTime,
            access.tenant.timezone
          ),
          equipmentIds: item.equipmentIds,
        })),
      },
    });

    revalidatePath(`/t/${slug}/agenda`);
    revalidatePath(`/t/${slug}/mi-agenda`);
    return { ok: true, message: "Visita reprogramada correctamente." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function markArrivedAction(
  slug: string,
  appointmentId: string
): Promise<ActionResult> {
  try {
    const access = await guardReceptionAgenda(slug);
    await markArrived({
      tenantId: access.tenant.id,
      appointmentId,
      actorUserId: access.user.id,
      actorRole: access.role,
    });
    revalidatePath(`/t/${slug}/agenda`);
    revalidatePath(`/t/${slug}/mi-agenda`);
    return { ok: true, message: "Clienta marcada como Llegó." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function cancelAppointmentAction(
  slug: string,
  appointmentId: string,
  reason?: string
): Promise<ActionResult<{ waitlistMatches: WaitlistMatchDTO[] }>> {
  try {
    const access = await guardReceptionAgenda(slug);
    const result = await cancelAppointment({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input: { appointmentId, reason: reason ?? null },
    });

    revalidatePath(`/t/${slug}/agenda`);
    revalidatePath(`/t/${slug}/mi-agenda`);
    return {
      ok: true,
      message: "Visita cancelada.",
      data: { waitlistMatches: result.waitlistMatches },
    };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function markNoShowAction(
  slug: string,
  appointmentId: string,
  reason?: string
): Promise<ActionResult<{ waitlistMatches: WaitlistMatchDTO[] }>> {
  try {
    const access = await guardReceptionAgenda(slug);
    const result = await markNoShow({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input: { appointmentId, reason: reason ?? null },
    });

    revalidatePath(`/t/${slug}/agenda`);
    revalidatePath(`/t/${slug}/mi-agenda`);
    return {
      ok: true,
      message: "Visita marcada como Ausente (No-Show).",
      data: { waitlistMatches: result.waitlistMatches },
    };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function convertDepositToCreditAction(
  slug: string,
  appointmentId: string,
  reason: string
): Promise<ActionResult> {
  try {
    const access = await requireTenantAccess(slug, { roles: ["OWNER"] });
    await requireModule(access.tenant.id, "AGENDA");

    await convertDepositToCredit({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input: { appointmentId, reason },
    });

    revalidatePath(`/t/${slug}/agenda`);
    return {
      ok: true,
      message: "Seña pasada a saldo a favor y auditada en AuditLog.",
    };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function sendWhatsAppReminderAction(
  slug: string,
  appointmentId: string
): Promise<ActionResult<{ url: string; message: string }>> {
  try {
    const access = await guardReceptionAgenda(slug);
    const dispatch = await sendAppointmentWhatsAppReminder({
      tenantId: access.tenant.id,
      appointmentId,
      actorUserId: access.user.id,
      actorRole: access.role,
    });
    revalidatePath(`/t/${slug}/agenda`);
    return {
      ok: true,
      data: { url: dispatch.url, message: dispatch.message },
      message: "Recordatorio de WhatsApp generado.",
    };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function createWaitlistEntryAction(
  slug: string,
  payload: {
    clientId: string;
    serviceId: string;
    preferredProfessionalId?: string | null;
    preferredDateFrom: string;
    preferredDateTo: string;
    preferredTimeSlot: "ANY" | "MORNING" | "AFTERNOON" | "EVENING";
    notes?: string | null;
  }
): Promise<ActionResult> {
  try {
    const access = await guardReceptionAgenda(slug);
    await createWaitlistEntry({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input: payload,
    });
    revalidatePath(`/t/${slug}/agenda`);
    return { ok: true, message: "Clienta agregada a la lista de espera." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function updateWaitlistStatusAction(
  slug: string,
  entryId: string,
  status: WaitlistStatus
): Promise<ActionResult> {
  try {
    const access = await guardReceptionAgenda(slug);
    await updateWaitlistStatus({
      tenantId: access.tenant.id,
      entryId,
      status,
      actorUserId: access.user.id,
      actorRole: access.role,
    });
    revalidatePath(`/t/${slug}/agenda`);
    return { ok: true, message: "Estado de lista de espera actualizado." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function updateAgendaPolicyAction(
  slug: string,
  payload: {
    depositHoldHours: number;
    cancelWindowHours: number;
    maxReschedulesWithDeposit: number;
    rescheduleValidityDays: number;
    hideClientContactForProfessionals: boolean;
    whatsappReminderTemplate: string;
  }
): Promise<ActionResult> {
  try {
    const access = await guardReceptionAgenda(slug);
    await updateAgendaPolicy({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input: payload,
    });
    revalidatePath(`/t/${slug}/agenda`);
    revalidatePath(`/t/${slug}/mi-agenda`);
    return { ok: true, message: "Políticas de agenda guardadas." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}
