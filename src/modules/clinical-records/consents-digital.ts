import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Role } from "@prisma/client";
import { recordAuditLog } from "@/core/audit/service";
import { assertRoleAllowed } from "@/core/auth/guards";
import { prisma } from "@/core/db/prisma";
import { AppError, ForbiddenError, ValidationError } from "@/core/errors";
import { getWhatsAppProvider } from "@/core/notifications/whatsapp";
import { getStorageProvider } from "@/core/storage";
import {
  assertCanAccessClientClinical,
  type ClinicalActor,
} from "@/modules/clinical-records/access";
import {
  consentTemplateSchema,
  createConsentRequestSchema,
  submitPublicConsentSchema,
  updateConsentTemplateSchema,
} from "@/modules/clinical-records/schemas";
import {
  addMonthsToDate,
  extractActiveCriticalFlags,
  getOrCreateClinicalPolicy,
} from "@/modules/clinical-records/service";

const PNG_MAGIC_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024; // 2 MB

export function generateConsentToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashConsentToken(rawToken: string): string {
  return createHash("sha256").update(rawToken.trim()).digest("hex");
}

export function parseAndValidateSignaturePng(dataUrl: string): Buffer {
  const prefix = "data:image/png;base64,";
  if (!dataUrl.startsWith(prefix)) {
    throw new ValidationError(
      "La firma debe enviarse como imagen PNG válida."
    );
  }
  const b64 = dataUrl.slice(prefix.length).trim();
  const buf = Buffer.from(b64, "base64");

  if (buf.length < 67) {
    throw new ValidationError("La firma está vacía o es inválida.");
  }
  if (buf.length > MAX_SIGNATURE_BYTES) {
    throw new ValidationError("La imagen de firma supera el tamaño máximo (2 MB).");
  }
  if (!buf.subarray(0, 8).equals(PNG_MAGIC_BYTES)) {
    throw new ValidationError("El archivo de firma no corresponde a un PNG válido.");
  }
  return buf;
}

export function computeDigitalConsentSha256(params: {
  tenantId: string;
  clientId: string;
  consentTemplateId: string;
  templateVersion: number;
  signedTextSnapshot: string;
  signerFullName: string;
  signerDocumentId: string | null;
  signedAtIso: string;
  signaturePngBytes: Buffer;
}): string {
  const sigHash = createHash("sha256")
    .update(params.signaturePngBytes)
    .digest("hex");

  const canonical = JSON.stringify({
    tenantId: params.tenantId,
    clientId: params.clientId,
    consentTemplateId: params.consentTemplateId,
    templateVersion: params.templateVersion,
    signedTextSnapshot: params.signedTextSnapshot,
    signerFullName: params.signerFullName,
    signerDocumentId: params.signerDocumentId,
    signedAtIso: params.signedAtIso,
    signatureSha256: sigHash,
  });

  return createHash("sha256").update(canonical).digest("hex");
}

// ============================================================================
// PLANTILLAS DE CONSENTIMIENTO (OWNER ONLY MUTATIONS)
// ============================================================================

export async function listConsentTemplates(params: {
  tenantId: string;
  onlyActive?: boolean;
}) {
  const rows = await prisma.consentTemplate.findMany({
    where: {
      tenantId: params.tenantId,
      ...(params.onlyActive ? { isActive: true } : {}),
    },
    orderBy: [{ isActive: "desc" }, { treatmentCategory: "asc" }, { title: "asc" }],
  });

  return rows.map((t) => ({
    id: t.id,
    treatmentCategory: t.treatmentCategory,
    title: t.title,
    version: t.version,
    bodyText: t.bodyText,
    validityMonths: t.validityMonths,
    isActive: t.isActive,
    updatedAtIso: t.updatedAt.toISOString(),
  }));
}

export async function createConsentTemplate(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  if (params.actorRole !== "OWNER") {
    throw new ForbiddenError(
      "Solo el rol OWNER puede crear o editar plantillas de consentimiento."
    );
  }
  const data = consentTemplateSchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    const created = await tx.consentTemplate.create({
      data: {
        tenantId: params.tenantId,
        treatmentCategory: data.treatmentCategory,
        title: data.title,
        version: 1,
        bodyText: data.bodyText,
        validityMonths: data.validityMonths,
        isActive: data.isActive,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "CONSENT_TEMPLATE_CREATED",
        entity: "ConsentTemplate",
        entityId: created.id,
        metadata: {
          title: created.title,
          treatmentCategory: created.treatmentCategory,
          version: created.version,
        },
      },
      tx
    );

    return created;
  });
}

export async function updateConsentTemplate(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  if (params.actorRole !== "OWNER") {
    throw new ForbiddenError(
      "Solo el rol OWNER puede editar plantillas de consentimiento."
    );
  }
  const data = updateConsentTemplateSchema.parse(params.input);

  const existing = await prisma.consentTemplate.findFirst({
    where: { id: data.id, tenantId: params.tenantId },
  });
  if (!existing) {
    throw new AppError("Plantilla de consentimiento no encontrada.", 404, "NOT_FOUND");
  }

  const contentChanged =
    (data.bodyText !== undefined && data.bodyText !== existing.bodyText) ||
    (data.title !== undefined && data.title !== existing.title);

  const nextVersion = contentChanged ? existing.version + 1 : existing.version;

  return prisma.$transaction(async (tx) => {
    const updated = await tx.consentTemplate.update({
      where: { id: existing.id },
      data: {
        ...(data.treatmentCategory !== undefined
          ? { treatmentCategory: data.treatmentCategory }
          : {}),
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.bodyText !== undefined ? { bodyText: data.bodyText } : {}),
        ...(data.validityMonths !== undefined
          ? { validityMonths: data.validityMonths }
          : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        version: nextVersion,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "CONSENT_TEMPLATE_UPDATED",
        entity: "ConsentTemplate",
        entityId: updated.id,
        metadata: {
          title: updated.title,
          version: updated.version,
          isActive: updated.isActive,
        },
      },
      tx
    );

    return updated;
  });
}

// ============================================================================
// SOLICITUD DE CONSENTIMIENTO DIGITAL (LINK ÚNICO WHATSAPP / TABLET)
// ============================================================================

export async function createConsentRequest(params: {
  tenantId: string;
  auth: ClinicalActor;
  input: unknown;
  baseUrl?: string | null;
  now?: Date;
}) {
  const data = createConsentRequestSchema.parse(params.input);
  await assertCanAccessClientClinical(
    params.auth,
    params.tenantId,
    data.clientId
  );
  const now = params.now ?? new Date();

  const [tenant, template, client, agendaPolicy] = await Promise.all([
    prisma.tenant.findUniqueOrThrow({
      where: { id: params.tenantId },
      select: { name: true },
    }),
    prisma.consentTemplate.findFirst({
      where: {
        id: data.consentTemplateId,
        tenantId: params.tenantId,
        isActive: true,
      },
    }),
    prisma.client.findFirstOrThrow({
      where: { id: data.clientId, tenantId: params.tenantId },
      select: { id: true, firstName: true, lastName: true, phone: true },
    }),
    prisma.tenantAgendaPolicy.findUnique({
      where: { tenantId: params.tenantId },
      select: { hideClientContactForProfessionals: true },
    }),
  ]);

  if (!template) {
    throw new ValidationError(
      "La plantilla de consentimiento no existe o está inactiva."
    );
  }

  if (data.appointmentId) {
    const appt = await prisma.appointment.findFirst({
      where: {
        id: data.appointmentId,
        tenantId: params.tenantId,
        clientId: data.clientId,
      },
      select: { id: true },
    });
    if (!appt) {
      throw new ValidationError(
        "La visita vinculada no corresponde a esta clienta."
      );
    }
  }

  const rawToken = generateConsentToken();
  const tokenHash = hashConsentToken(rawToken);
  const expiresAt = new Date(
    now.getTime() + data.expiresInHours * 60 * 60_000
  );

  const request = await prisma.$transaction(async (tx) => {
    const created = await tx.consentRequest.create({
      data: {
        tenantId: params.tenantId,
        clientId: data.clientId,
        consentTemplateId: template.id,
        appointmentId: data.appointmentId,
        tokenHash,
        status: "PENDING",
        expiresAt,
        createdByUserId: params.auth.userId,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.auth.userId,
        action: "CONSENT_REQUEST_CREATED",
        entity: "ConsentRequest",
        entityId: created.id,
        metadata: {
          clientId: data.clientId,
          consentTemplateId: template.id,
          templateVersion: template.version,
          expiresAt: expiresAt.toISOString(),
        },
      },
      tx
    );

    return created;
  });

  const publicPath = `/consent/${rawToken}`;
  const fullUrl = params.baseUrl
    ? `${params.baseUrl.replace(/\/+$/, "")}${publicPath}`
    : publicPath;

  const hideContact =
    params.auth.role === "PROFESSIONAL" &&
    !params.auth.isSuperAdmin &&
    (agendaPolicy?.hideClientContactForProfessionals ?? true);

  let whatsappUrl: string | null = null;
  if (!hideContact && client.phone) {
    const message = `¡Hola ${client.firstName}! Antes de tu turno en *${tenant.name}*, por favor completá tu ficha de salud y firmá el consentimiento (*${template.title}*) desde este link seguro (de un solo uso):\n${fullUrl}`;
    try {
      whatsappUrl = getWhatsAppProvider().buildMessage({
        phone: client.phone,
        message,
      }).url;
    } catch {
      whatsappUrl = null;
    }
  }

  return {
    requestId: request.id,
    token: rawToken,
    publicPath,
    fullUrl,
    whatsappUrl,
    expiresAtIso: expiresAt.toISOString(),
    templateTitle: template.title,
  };
}

export async function revokeConsentRequest(params: {
  tenantId: string;
  requestId: string;
  actorUserId: string;
  actorRole: Role;
}) {
  assertRoleAllowed(params.actorRole, ["OWNER", "RECEPTIONIST"]);

  return prisma.$transaction(async (tx) => {
    const existing = await tx.consentRequest.findFirst({
      where: { id: params.requestId, tenantId: params.tenantId },
    });
    if (!existing) {
      throw new AppError("Solicitud no encontrada.", 404, "NOT_FOUND");
    }
    if (existing.status !== "PENDING") {
      throw new ValidationError("Solo se pueden revocar solicitudes pendientes.");
    }

    const updated = await tx.consentRequest.update({
      where: { id: existing.id },
      data: { status: "REVOKED" },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "CONSENT_REQUEST_REVOKED",
        entity: "ConsentRequest",
        entityId: updated.id,
        metadata: { clientId: existing.clientId },
      },
      tx
    );

    return updated;
  });
}

// ============================================================================
// FLUJO PÚBLICO SIN LOGIN (/consent/[token]) — MÍNIMA EXPOSICIÓN DE DATOS
// ============================================================================

export type PublicConsentViewResult =
  | {
      state: "READY";
      tenantName: string;
      clientFirstName: string;
      templateTitle: string;
      treatmentCategory: string;
      templateVersion: number;
      bodyText: string;
      expiresAtIso: string;
    }
  | {
      state: "INVALID" | "COMPLETED" | "EXPIRED" | "REVOKED";
    };

export async function getPublicConsentRequestByToken(
  rawToken: string,
  now = new Date()
): Promise<PublicConsentViewResult> {
  if (!rawToken || rawToken.trim().length < 16) {
    return { state: "INVALID" };
  }

  const tokenHash = hashConsentToken(rawToken);
  const req = await prisma.consentRequest.findUnique({
    where: { tokenHash },
    include: {
      tenant: { select: { name: true, isActive: true } },
      client: { select: { firstName: true } },
      consentTemplate: {
        select: {
          title: true,
          treatmentCategory: true,
          version: true,
          bodyText: true,
        },
      },
    },
  });

  if (!req || !req.tenant.isActive) {
    return { state: "INVALID" };
  }

  if (req.status === "COMPLETED") return { state: "COMPLETED" };
  if (req.status === "REVOKED") return { state: "REVOKED" };
  if (req.status === "EXPIRED" || req.expiresAt.getTime() < now.getTime()) {
    return { state: "EXPIRED" };
  }

  return {
    state: "READY",
    tenantName: req.tenant.name,
    clientFirstName: req.client.firstName,
    templateTitle: req.consentTemplate.title,
    treatmentCategory: req.consentTemplate.treatmentCategory,
    templateVersion: req.consentTemplate.version,
    bodyText: req.consentTemplate.bodyText,
    expiresAtIso: req.expiresAt.toISOString(),
  };
}

export async function submitPublicConsentSignature(params: {
  rawToken: string;
  input: unknown;
  signerIp?: string | null;
  signerUserAgent?: string | null;
  now?: Date;
}) {
  if (!params.rawToken || params.rawToken.trim().length < 16) {
    throw new AppError("El enlace de consentimiento es inválido.", 404, "INVALID_TOKEN");
  }

  const data = submitPublicConsentSchema.parse(params.input);
  const signaturePngBytes = parseAndValidateSignaturePng(data.signatureDataUrl);
  const now = params.now ?? new Date();
  const tokenHash = hashConsentToken(params.rawToken);

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tokenHash}))`;

    const req = await tx.consentRequest.findUnique({
      where: { tokenHash },
      include: {
        consentTemplate: true,
        tenant: { select: { id: true, isActive: true } },
      },
    });

    if (!req || !req.tenant.isActive) {
      throw new AppError(
        "El enlace de consentimiento no es válido.",
        404,
        "INVALID_TOKEN"
      );
    }

    if (req.status === "COMPLETED") {
      throw new AppError(
        "Este consentimiento ya fue firmado anteriormente.",
        409,
        "CONSENT_ALREADY_COMPLETED"
      );
    }

    if (req.status === "REVOKED") {
      throw new AppError(
        "Este enlace de consentimiento fue revocado por la estética.",
        410,
        "CONSENT_REVOKED"
      );
    }

    if (req.status === "EXPIRED" || req.expiresAt.getTime() < now.getTime()) {
      await tx.consentRequest.update({
        where: { id: req.id },
        data: { status: "EXPIRED" },
      });
      throw new AppError(
        "Este enlace de consentimiento ha expirado. Solicitá uno nuevo en recepción.",
        410,
        "CONSENT_EXPIRED"
      );
    }

    const policy = await getOrCreateClinicalPolicy(req.tenantId, tx);
    const validityMonths =
      req.consentTemplate.validityMonths ?? policy.defaultConsentValidityMonths;
    const expiresAt = addMonthsToDate(now, validityMonths);

    const signedTextSnapshot = req.consentTemplate.bodyText;
    const contentSha256 = computeDigitalConsentSha256({
      tenantId: req.tenantId,
      clientId: req.clientId,
      consentTemplateId: req.consentTemplateId,
      templateVersion: req.consentTemplate.version,
      signedTextSnapshot,
      signerFullName: data.signerFullName,
      signerDocumentId: data.signerDocumentId,
      signedAtIso: now.toISOString(),
      signaturePngBytes,
    });

    const signatureStorageKey = `tenants/${req.tenantId}/clinical/${req.clientId}/consents/${randomUUID()}.png`;
    await getStorageProvider().upload({
      key: signatureStorageKey,
      body: signaturePngBytes,
      contentType: "image/png",
    });

    const consent = await tx.clientConsent.create({
      data: {
        tenantId: req.tenantId,
        clientId: req.clientId,
        treatmentCategory: req.consentTemplate.treatmentCategory,
        title: req.consentTemplate.title,
        signedAt: now,
        expiresAt,
        storageKey: null,
        mimeType: "image/png",
        notes: null,
        isRevoked: false,
        uploadedByUserId: req.createdByUserId,
        source: "DIGITAL_SIGNATURE",
        consentTemplateId: req.consentTemplateId,
        templateVersion: req.consentTemplate.version,
        signedTextSnapshot,
        signatureStorageKey,
        signerFullName: data.signerFullName,
        signerDocumentId: data.signerDocumentId,
        signerIp: params.signerIp ?? null,
        signerUserAgent: params.signerUserAgent
          ? params.signerUserAgent.slice(0, 500)
          : null,
        contentSha256,
        consentRequestId: req.id,
      },
    });

    // Actualizar las 6 alertas críticas y lastHealthReviewAt preservando datos estéticos previos
    const profileFlags = {
      pregnancyOrLactation: data.pregnancyOrLactation,
      pregnancyOrLactationDetail: data.pregnancyOrLactation
        ? data.pregnancyOrLactationDetail
        : null,
      knownAllergies: data.knownAllergies,
      knownAllergiesDetail: data.knownAllergies
        ? data.knownAllergiesDetail
        : null,
      riskMedication: data.riskMedication,
      riskMedicationDetail: data.riskMedication
        ? data.riskMedicationDetail
        : null,
      criticalMedicalHistory: data.criticalMedicalHistory,
      criticalMedicalHistoryDetail: data.criticalMedicalHistory
        ? data.criticalMedicalHistoryDetail
        : null,
      activeSkinConditions: data.activeSkinConditions,
      activeSkinConditionsDetail: data.activeSkinConditions
        ? data.activeSkinConditionsDetail
        : null,
      recentProceduresOrSun: data.recentProceduresOrSun,
      recentProceduresOrSunDetail: data.recentProceduresOrSun
        ? data.recentProceduresOrSunDetail
        : null,
    };

    const profile = await tx.clientClinicalProfile.upsert({
      where: {
        tenantId_clientId: {
          tenantId: req.tenantId,
          clientId: req.clientId,
        },
      },
      create: {
        tenantId: req.tenantId,
        clientId: req.clientId,
        ...profileFlags,
        lastHealthReviewAt: now,
        lastHealthReviewByUserId: req.createdByUserId,
      },
      update: {
        ...profileFlags,
        lastHealthReviewAt: now,
        lastHealthReviewByUserId: req.createdByUserId,
      },
    });

    await tx.consentRequest.update({
      where: { id: req.id },
      data: {
        status: "COMPLETED",
        completedAt: now,
      },
    });

    await recordAuditLog(
      {
        tenantId: req.tenantId,
        userId: req.createdByUserId,
        action: "DIGITAL_CONSENT_SIGNED",
        entity: "ClientConsent",
        entityId: consent.id,
        metadata: {
          clientId: req.clientId,
          consentRequestId: req.id,
          consentTemplateId: req.consentTemplateId,
          templateVersion: req.consentTemplate.version,
          contentSha256,
          signerFullName: data.signerFullName,
          signerIp: params.signerIp ?? null,
          criticalFlagsCount: extractActiveCriticalFlags(profile).length,
        },
      },
      tx
    );

    return {
      consentId: consent.id,
      signedAtIso: now.toISOString(),
      expiresAtIso: expiresAt.toISOString(),
      contentSha256,
    };
  });
}
