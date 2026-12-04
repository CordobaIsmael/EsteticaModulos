"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError } from "@/core/errors";
import { requireModule } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import {
  archiveSessionPhoto,
  archiveSessionRecord,
  confirmHealthReview,
  createClientConsent,
  createSessionPhoto,
  createSessionRecord,
  getLastSessionRecordForService,
  revokeClientConsent,
  updateClinicalPolicy,
  upsertClinicalProfile,
} from "@/modules/clinical-records/service";
import type { ActionResult } from "@/shared/types";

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
  return "No se pudo completar la operación clínica.";
}

async function guardClinical(slug: string) {
  const access = await requireTenantAccess(slug);
  await requireModule(access.tenant.id, "CLINICAL_RECORDS");
  return access;
}

function revalidateClinicalPaths(slug: string, clientId: string) {
  revalidatePath(`/t/${slug}/clients/${clientId}/clinical`);
  revalidatePath(`/t/${slug}/agenda`);
  revalidatePath(`/t/${slug}/mi-agenda`);
}

export async function saveClinicalProfileAction(
  slug: string,
  clientId: string,
  payload: Record<string, unknown>
): Promise<ActionResult> {
  try {
    const access = await guardClinical(slug);
    await upsertClinicalProfile({
      tenantId: access.tenant.id,
      clientId,
      auth: {
        userId: access.user.id,
        role: access.role,
        isSuperAdmin: access.user.isSuperAdmin,
      },
      input: payload,
    });
    revalidateClinicalPaths(slug, clientId);
    return {
      ok: true,
      message: "Ficha de salud y alertas actualizadas.",
    };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function confirmHealthReviewAction(
  slug: string,
  clientId: string
): Promise<ActionResult> {
  try {
    const access = await guardClinical(slug);
    await confirmHealthReview({
      tenantId: access.tenant.id,
      clientId,
      auth: {
        userId: access.user.id,
        role: access.role,
        isSuperAdmin: access.user.isSuperAdmin,
      },
    });
    revalidateClinicalPaths(slug, clientId);
    return {
      ok: true,
      message: "Revalidación de salud confirmada sin cambios hoy.",
    };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function getPreviousSessionAction(
  slug: string,
  clientId: string,
  serviceId: string
): Promise<
  ActionResult<
    Awaited<ReturnType<typeof getLastSessionRecordForService>>
  >
> {
  try {
    const access = await guardClinical(slug);
    const data = await getLastSessionRecordForService({
      tenantId: access.tenant.id,
      clientId,
      serviceId,
      auth: {
        userId: access.user.id,
        role: access.role,
        isSuperAdmin: access.user.isSuperAdmin,
      },
    });
    return { ok: true, data };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function createSessionRecordAction(
  slug: string,
  payload: {
    clientId: string;
    appointmentItemId?: string | null;
    serviceId?: string | null;
    professionalId?: string | null;
    productsUsed?: string | null;
    machineParams?: Record<string, string | number | boolean> | null;
    evolutionNotes?: string | null;
  }
): Promise<ActionResult> {
  try {
    const access = await guardClinical(slug);
    await createSessionRecord({
      tenantId: access.tenant.id,
      auth: {
        userId: access.user.id,
        role: access.role,
        isSuperAdmin: access.user.isSuperAdmin,
      },
      input: payload,
    });
    revalidateClinicalPaths(slug, payload.clientId);
    return { ok: true, message: "Evolución de sesión registrada." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function archiveSessionRecordAction(
  slug: string,
  clientId: string,
  sessionRecordId: string,
  reason: string
): Promise<ActionResult> {
  try {
    const access = await guardClinical(slug);
    await archiveSessionRecord({
      tenantId: access.tenant.id,
      sessionRecordId,
      auth: {
        userId: access.user.id,
        role: access.role,
        isSuperAdmin: access.user.isSuperAdmin,
      },
      reason,
    });
    revalidateClinicalPaths(slug, clientId);
    return { ok: true, message: "Evolución archivada (registrado en AuditLog)." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function uploadSessionPhotoAction(
  slug: string,
  formData: FormData
): Promise<ActionResult> {
  try {
    const access = await guardClinical(slug);
    const clientId = String(formData.get("clientId") ?? "");
    const sessionRecordId = String(formData.get("sessionRecordId") ?? "");
    const kind = String(formData.get("kind") ?? "BEFORE");
    const zone = String(formData.get("zone") ?? "");
    const caption = String(formData.get("caption") ?? "");
    const file = formData.get("photoFile");

    if (!(file instanceof File) || file.size <= 0) {
      return { ok: false, error: "Seleccioná o sacá una foto para subir." };
    }

    const body = Buffer.from(await file.arrayBuffer());
    await createSessionPhoto({
      tenantId: access.tenant.id,
      auth: {
        userId: access.user.id,
        role: access.role,
        isSuperAdmin: access.user.isSuperAdmin,
      },
      meta: {
        clientId,
        sessionRecordId: sessionRecordId || null,
        kind,
        zone: zone || null,
        caption: caption || null,
      },
      file: {
        body,
        contentType: file.type,
        sizeBytes: file.size,
      },
    });

    revalidateClinicalPaths(slug, clientId);
    return { ok: true, message: "Foto clínica guardada de forma privada." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function archiveSessionPhotoAction(
  slug: string,
  clientId: string,
  photoId: string,
  reason: string
): Promise<ActionResult> {
  try {
    const access = await guardClinical(slug);
    await archiveSessionPhoto({
      tenantId: access.tenant.id,
      photoId,
      auth: {
        userId: access.user.id,
        role: access.role,
        isSuperAdmin: access.user.isSuperAdmin,
      },
      reason,
    });
    revalidateClinicalPaths(slug, clientId);
    return { ok: true, message: "Foto archivada." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function createClientConsentAction(
  slug: string,
  formData: FormData
): Promise<ActionResult> {
  try {
    const access = await guardClinical(slug);
    const clientId = String(formData.get("clientId") ?? "");
    const treatmentCategory = String(
      formData.get("treatmentCategory") ?? "GENERAL"
    );
    const title = String(formData.get("title") ?? "");
    const signedAt = String(formData.get("signedAt") ?? "");
    const expiresAt = String(formData.get("expiresAt") ?? "");
    const notes = String(formData.get("notes") ?? "");
    const file = formData.get("consentFile");

    let filePayload: {
      body: Buffer;
      contentType: string;
      sizeBytes: number;
    } | null = null;

    if (file instanceof File && file.size > 0) {
      filePayload = {
        body: Buffer.from(await file.arrayBuffer()),
        contentType: file.type,
        sizeBytes: file.size,
      };
    }

    await createClientConsent({
      tenantId: access.tenant.id,
      auth: {
        userId: access.user.id,
        role: access.role,
        isSuperAdmin: access.user.isSuperAdmin,
      },
      meta: {
        clientId,
        treatmentCategory,
        title,
        signedAt,
        expiresAt: expiresAt || null,
        notes: notes || null,
      },
      file: filePayload,
    });

    revalidateClinicalPaths(slug, clientId);
    return { ok: true, message: "Consentimiento informado registrado." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function revokeClientConsentAction(
  slug: string,
  clientId: string,
  consentId: string,
  reason: string
): Promise<ActionResult> {
  try {
    const access = await guardClinical(slug);
    await revokeClientConsent({
      tenantId: access.tenant.id,
      consentId,
      auth: {
        userId: access.user.id,
        role: access.role,
        isSuperAdmin: access.user.isSuperAdmin,
      },
      reason,
    });
    revalidateClinicalPaths(slug, clientId);
    return { ok: true, message: "Consentimiento revocado y auditado." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function updateClinicalPolicyAction(
  slug: string,
  clientId: string,
  payload: {
    healthReviewMaxMonths: number;
    defaultConsentValidityMonths: number;
  }
): Promise<ActionResult> {
  try {
    const access = await guardClinical(slug);
    await updateClinicalPolicy({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input: payload,
    });
    revalidateClinicalPaths(slug, clientId);
    return { ok: true, message: "Política clínica actualizada." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function createConsentTemplateAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ id: string }>> {
  try {
    const access = await guardClinical(slug);
    const { createConsentTemplate } = await import(
      "@/modules/clinical-records/consents-digital"
    );
    const created = await createConsentTemplate({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidatePath(`/t/${slug}/clinical-records`);
    return {
      ok: true,
      message: "Plantilla de consentimiento creada.",
      data: { id: created.id },
    };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function updateConsentTemplateAction(
  slug: string,
  input: unknown
): Promise<ActionResult<{ id: string; version: number }>> {
  try {
    const access = await guardClinical(slug);
    const { updateConsentTemplate } = await import(
      "@/modules/clinical-records/consents-digital"
    );
    const updated = await updateConsentTemplate({
      tenantId: access.tenant.id,
      actorUserId: access.user.id,
      actorRole: access.role,
      input,
    });
    revalidatePath(`/t/${slug}/clinical-records`);
    return {
      ok: true,
      message: `Plantilla actualizada (versión ${updated.version}).`,
      data: { id: updated.id, version: updated.version },
    };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function createConsentRequestAction(
  slug: string,
  payload: {
    clientId: string;
    consentTemplateId: string;
    appointmentId?: string | null;
    expiresInHours?: number;
  }
): Promise<
  ActionResult<{
    requestId: string;
    publicPath: string;
    fullUrl: string;
    whatsappUrl: string | null;
    expiresAtIso: string;
    templateTitle: string;
  }>
> {
  try {
    const access = await guardClinical(slug);
    const { headers } = await import("next/headers");
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host");
    const proto = h.get("x-forwarded-proto") ?? "http";
    const baseUrl = host ? `${proto}://${host}` : null;

    const { createConsentRequest } = await import(
      "@/modules/clinical-records/consents-digital"
    );
    const res = await createConsentRequest({
      tenantId: access.tenant.id,
      auth: {
        userId: access.user.id,
        role: access.role,
        isSuperAdmin: access.user.isSuperAdmin,
      },
      input: payload,
      baseUrl,
    });

    revalidateClinicalPaths(slug, payload.clientId);
    return {
      ok: true,
      message: "Link de consentimiento digital generado (un solo uso).",
      data: {
        requestId: res.requestId,
        publicPath: res.publicPath,
        fullUrl: res.fullUrl,
        whatsappUrl: res.whatsappUrl,
        expiresAtIso: res.expiresAtIso,
        templateTitle: res.templateTitle,
      },
    };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function revokeConsentRequestAction(
  slug: string,
  clientId: string,
  requestId: string
): Promise<ActionResult> {
  try {
    const access = await guardClinical(slug);
    const { revokeConsentRequest } = await import(
      "@/modules/clinical-records/consents-digital"
    );
    await revokeConsentRequest({
      tenantId: access.tenant.id,
      requestId,
      actorUserId: access.user.id,
      actorRole: access.role,
    });
    revalidateClinicalPaths(slug, clientId);
    return { ok: true, message: "Solicitud de firma revocada." };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}
