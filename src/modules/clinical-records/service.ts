import { randomUUID } from "node:crypto";
import type { Prisma, Role } from "@prisma/client";
import { recordAuditLog } from "@/core/audit/service";
import { assertRoleAllowed } from "@/core/auth/guards";
import { prisma } from "@/core/db/prisma";
import { AppError, ValidationError } from "@/core/errors";
import { getStorageProvider } from "@/core/storage";
import {
  validateClinicalPhotoFile,
  validateProofFile,
} from "@/core/storage/validation";
import {
  assertCanAccessClientClinical,
  assertCanAccessSignedStorageKey,
  type ClinicalActor,
} from "@/modules/clinical-records/access";
import { CRITICAL_CLINICAL_FLAGS } from "@/modules/clinical-records/constants";
import {
  auditReasonSchema,
  clientConsentSchema,
  clinicalPolicySchema,
  clinicalProfileSchema,
  sessionPhotoMetaSchema,
  sessionRecordSchema,
} from "@/modules/clinical-records/schemas";
import { parseDateKeyToUtcMidnight, utcDateToDateKey } from "@/shared/lib/date";

export async function getOrCreateClinicalPolicy(
  tenantId: string,
  tx: Prisma.TransactionClient | typeof prisma = prisma
) {
  return tx.tenantClinicalPolicy.upsert({
    where: { tenantId },
    create: {
      tenantId,
      healthReviewMaxMonths: 3,
      defaultConsentValidityMonths: 12,
    },
    update: {},
  });
}

export async function updateClinicalPolicy(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertRoleAllowed(params.actorRole, ["OWNER", "RECEPTIONIST"]);
  const data = clinicalPolicySchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    const policy = await tx.tenantClinicalPolicy.upsert({
      where: { tenantId: params.tenantId },
      create: { tenantId: params.tenantId, ...data },
      update: data,
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "CLINICAL_POLICY_UPDATED",
        entity: "TenantClinicalPolicy",
        entityId: policy.id,
        metadata: data,
      },
      tx
    );

    return policy;
  });
}

export function addMonthsToDate(date: Date, months: number): Date {
  const copy = new Date(date.getTime());
  copy.setUTCMonth(copy.getUTCMonth() + months);
  return copy;
}

export function isHealthReviewStale(
  lastHealthReviewAt: Date | null,
  maxMonths: number,
  now = new Date()
): boolean {
  if (!lastHealthReviewAt) return true;
  const expiry = addMonthsToDate(lastHealthReviewAt, maxMonths);
  return expiry.getTime() < now.getTime();
}

export interface ActiveCriticalFlagDTO {
  key: string;
  shortLabel: string;
  label: string;
  detail: string;
}

export function extractActiveCriticalFlags(profile: {
  pregnancyOrLactation: boolean;
  pregnancyOrLactationDetail: string | null;
  knownAllergies: boolean;
  knownAllergiesDetail: string | null;
  riskMedication: boolean;
  riskMedicationDetail: string | null;
  criticalMedicalHistory: boolean;
  criticalMedicalHistoryDetail: string | null;
  activeSkinConditions: boolean;
  activeSkinConditionsDetail: string | null;
  recentProceduresOrSun: boolean;
  recentProceduresOrSunDetail: string | null;
} | null): ActiveCriticalFlagDTO[] {
  if (!profile) return [];

  const active: ActiveCriticalFlagDTO[] = [];
  for (const flag of CRITICAL_CLINICAL_FLAGS) {
    if (profile[flag.key]) {
      active.push({
        key: flag.key,
        shortLabel: flag.shortLabel,
        label: flag.label,
        detail: profile[flag.detailKey] ?? "",
      });
    }
  }
  return active;
}

export type ComputedConsentStatus = "ACTIVE" | "EXPIRED" | "REVOKED";

export function computeConsentStatus(
  consent: { isRevoked: boolean; expiresAt: Date | null },
  now = new Date()
): ComputedConsentStatus {
  if (consent.isRevoked) return "REVOKED";
  if (consent.expiresAt && consent.expiresAt.getTime() < now.getTime()) {
    return "EXPIRED";
  }
  return "ACTIVE";
}

export async function getClientClinicalDossier(params: {
  tenantId: string;
  tenantSlug: string;
  clientId: string;
  auth: ClinicalActor;
  now?: Date;
}) {
  const { tenantId, tenantSlug, clientId, auth } = params;
  const now = params.now ?? new Date();

  await assertCanAccessClientClinical(auth, tenantId, clientId);

  const [
    policy,
    agendaPolicy,
    client,
    profile,
    sessions,
    photos,
    consents,
    consentTemplates,
    consentRequests,
    services,
    professionals,
  ] = await Promise.all([
    getOrCreateClinicalPolicy(tenantId),
    prisma.tenantAgendaPolicy.findUnique({
      where: { tenantId },
      select: { hideClientContactForProfessionals: true },
    }),
    prisma.client.findFirstOrThrow({
      where: { id: clientId, tenantId },
    }),
    prisma.clientClinicalProfile.findUnique({
      where: { tenantId_clientId: { tenantId, clientId } },
      include: {
        lastHealthReviewByUser: { select: { name: true } },
      },
    }),
    prisma.sessionRecord.findMany({
      where: { tenantId, clientId, archivedAt: null },
      include: {
        service: { select: { id: true, name: true } },
        professional: { select: { id: true, name: true } },
        createdByUser: { select: { name: true } },
      },
      orderBy: { performedAt: "desc" },
      take: 100,
    }),
    prisma.sessionPhoto.findMany({
      where: { tenantId, clientId, archivedAt: null },
      include: {
        uploadedByUser: { select: { name: true } },
      },
      orderBy: { takenAt: "desc" },
      take: 100,
    }),
    prisma.clientConsent.findMany({
      where: { tenantId, clientId },
      include: {
        uploadedByUser: { select: { name: true } },
      },
      orderBy: { signedAt: "desc" },
      take: 100,
    }),
    prisma.consentTemplate.findMany({
      where: { tenantId, isActive: true },
      select: {
        id: true,
        treatmentCategory: true,
        title: true,
        version: true,
        validityMonths: true,
      },
      orderBy: [{ treatmentCategory: "asc" }, { title: "asc" }],
    }),
    prisma.consentRequest.findMany({
      where: { tenantId, clientId },
      include: {
        consentTemplate: { select: { title: true, treatmentCategory: true } },
        createdByUser: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    prisma.service.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, name: true, category: true, requiresConsent: true },
      orderBy: [{ category: "asc" }, { name: "asc" }],
    }),
    prisma.professional.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, name: true, userId: true },
      orderBy: { name: "asc" },
    }),
  ]);

  const hideContact =
    auth.role === "PROFESSIONAL" &&
    !auth.isSuperAdmin &&
    (agendaPolicy?.hideClientContactForProfessionals ?? true);

  const clientDto = hideContact
    ? {
        id: client.id,
        firstName: client.firstName,
        lastName: client.lastName,
        fullName: `${client.firstName} ${client.lastName}`,
        birthDate: client.birthDate ? utcDateToDateKey(client.birthDate) : null,
      }
    : {
        id: client.id,
        firstName: client.firstName,
        lastName: client.lastName,
        fullName: `${client.firstName} ${client.lastName}`,
        birthDate: client.birthDate ? utcDateToDateKey(client.birthDate) : null,
        phone: client.phone,
        email: client.email,
      };

  const activeCriticalFlags = extractActiveCriticalFlags(profile);
  const needsHealthReview = isHealthReviewStale(
    profile?.lastHealthReviewAt ?? null,
    policy.healthReviewMaxMonths,
    now
  );

  const storage = getStorageProvider();

  const photoDtos = await Promise.all(
    photos.map(async (p) => ({
      id: p.id,
      sessionRecordId: p.sessionRecordId,
      kind: p.kind,
      zone: p.zone,
      caption: p.caption,
      mimeType: p.mimeType,
      sizeBytes: p.sizeBytes,
      takenAtIso: p.takenAt.toISOString(),
      uploadedByName: p.uploadedByUser.name,
      signedUrl: await storage.getSignedUrl(p.storageKey, 900, { tenantSlug }),
    }))
  );

  const consentDtos = await Promise.all(
    consents.map(async (c) => ({
      id: c.id,
      treatmentCategory: c.treatmentCategory,
      title: c.title,
      source: c.source,
      templateVersion: c.templateVersion,
      signedTextSnapshot: c.signedTextSnapshot,
      signerFullName: c.signerFullName,
      signerDocumentId: c.signerDocumentId,
      signerIp: c.signerIp,
      contentSha256: c.contentSha256,
      signedAtIso: c.signedAt.toISOString(),
      signedDateKey: utcDateToDateKey(c.signedAt),
      expiresAtIso: c.expiresAt?.toISOString() ?? null,
      expiresDateKey: c.expiresAt ? utcDateToDateKey(c.expiresAt) : null,
      status: computeConsentStatus(c, now),
      notes: c.notes,
      mimeType: c.mimeType,
      uploadedByName: c.uploadedByUser.name,
      signedUrl: c.storageKey
        ? await storage.getSignedUrl(c.storageKey, 900, { tenantSlug })
        : null,
      signatureSignedUrl: c.signatureStorageKey
        ? await storage.getSignedUrl(c.signatureStorageKey, 900, { tenantSlug })
        : null,
    }))
  );

  const hasActiveConsent = consentDtos.some((c) => c.status === "ACTIVE");

  return {
    client: clientDto,
    hideContact,
    policy: {
      healthReviewMaxMonths: policy.healthReviewMaxMonths,
      defaultConsentValidityMonths: policy.defaultConsentValidityMonths,
    },
    profile: {
      skinType: profile?.skinType ?? null,
      fitzpatrickType: profile?.fitzpatrickType ?? null,
      generalNotes: profile?.generalNotes ?? null,
      pregnancyOrLactation: profile?.pregnancyOrLactation ?? false,
      pregnancyOrLactationDetail: profile?.pregnancyOrLactationDetail ?? null,
      knownAllergies: profile?.knownAllergies ?? false,
      knownAllergiesDetail: profile?.knownAllergiesDetail ?? null,
      riskMedication: profile?.riskMedication ?? false,
      riskMedicationDetail: profile?.riskMedicationDetail ?? null,
      criticalMedicalHistory: profile?.criticalMedicalHistory ?? false,
      criticalMedicalHistoryDetail:
        profile?.criticalMedicalHistoryDetail ?? null,
      activeSkinConditions: profile?.activeSkinConditions ?? false,
      activeSkinConditionsDetail: profile?.activeSkinConditionsDetail ?? null,
      recentProceduresOrSun: profile?.recentProceduresOrSun ?? false,
      recentProceduresOrSunDetail: profile?.recentProceduresOrSunDetail ?? null,
      lastHealthReviewAtIso: profile?.lastHealthReviewAt?.toISOString() ?? null,
      lastHealthReviewByName: profile?.lastHealthReviewByUser?.name ?? null,
    },
    activeCriticalFlags,
    needsHealthReview,
    hasActiveConsent,
    sessions: sessions.map((s) => ({
      id: s.id,
      appointmentItemId: s.appointmentItemId,
      serviceId: s.serviceId,
      serviceName: s.service?.name ?? null,
      professionalId: s.professionalId,
      professionalName: s.professional?.name ?? null,
      performedAtIso: s.performedAt.toISOString(),
      createdByName: s.createdByUser.name,
      productsUsed: s.productsUsed,
      machineParams: (s.machineParams as Record<string, unknown> | null) ?? null,
      evolutionNotes: s.evolutionNotes,
    })),
    photos: photoDtos,
    consents: consentDtos,
    consentTemplates,
    consentRequests: consentRequests.map((r) => ({
      id: r.id,
      templateTitle: r.consentTemplate.title,
      treatmentCategory: r.consentTemplate.treatmentCategory,
      status:
        r.status === "PENDING" && r.expiresAt.getTime() < now.getTime()
          ? ("EXPIRED" as const)
          : r.status,
      expiresAtIso: r.expiresAt.toISOString(),
      completedAtIso: r.completedAt?.toISOString() ?? null,
      createdAtIso: r.createdAt.toISOString(),
      createdByName: r.createdByUser.name,
    })),
    services,
    professionals,
  };
}

export async function upsertClinicalProfile(params: {
  tenantId: string;
  clientId: string;
  auth: ClinicalActor;
  input: unknown;
  now?: Date;
}) {
  await assertCanAccessClientClinical(
    params.auth,
    params.tenantId,
    params.clientId
  );
  const data = clinicalProfileSchema.parse(params.input);
  const now = params.now ?? new Date();

  return prisma.$transaction(async (tx) => {
    const profile = await tx.clientClinicalProfile.upsert({
      where: {
        tenantId_clientId: {
          tenantId: params.tenantId,
          clientId: params.clientId,
        },
      },
      create: {
        tenantId: params.tenantId,
        clientId: params.clientId,
        ...data,
        lastHealthReviewAt: now,
        lastHealthReviewByUserId: params.auth.userId,
      },
      update: {
        ...data,
        lastHealthReviewAt: now,
        lastHealthReviewByUserId: params.auth.userId,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.auth.userId,
        action: "CLINICAL_PROFILE_UPDATED",
        entity: "ClientClinicalProfile",
        entityId: profile.id,
        metadata: {
          clientId: params.clientId,
          criticalFlagsCount: extractActiveCriticalFlags(profile).length,
        },
      },
      tx
    );

    return profile;
  });
}

export async function confirmHealthReview(params: {
  tenantId: string;
  clientId: string;
  auth: ClinicalActor;
  now?: Date;
}) {
  await assertCanAccessClientClinical(
    params.auth,
    params.tenantId,
    params.clientId
  );
  const now = params.now ?? new Date();

  return prisma.$transaction(async (tx) => {
    const profile = await tx.clientClinicalProfile.upsert({
      where: {
        tenantId_clientId: {
          tenantId: params.tenantId,
          clientId: params.clientId,
        },
      },
      create: {
        tenantId: params.tenantId,
        clientId: params.clientId,
        lastHealthReviewAt: now,
        lastHealthReviewByUserId: params.auth.userId,
      },
      update: {
        lastHealthReviewAt: now,
        lastHealthReviewByUserId: params.auth.userId,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.auth.userId,
        action: "CLINICAL_HEALTH_REVIEW_CONFIRMED",
        entity: "ClientClinicalProfile",
        entityId: profile.id,
        metadata: {
          clientId: params.clientId,
          reviewedAt: now.toISOString(),
        },
      },
      tx
    );

    return profile;
  });
}

export async function getLastSessionRecordForService(params: {
  tenantId: string;
  clientId: string;
  serviceId: string;
  auth: ClinicalActor;
}) {
  await assertCanAccessClientClinical(
    params.auth,
    params.tenantId,
    params.clientId
  );

  const last = await prisma.sessionRecord.findFirst({
    where: {
      tenantId: params.tenantId,
      clientId: params.clientId,
      serviceId: params.serviceId,
      archivedAt: null,
    },
    include: {
      service: { select: { id: true, name: true } },
      professional: { select: { id: true, name: true } },
    },
    orderBy: { performedAt: "desc" },
  });

  if (!last) return null;

  return {
    id: last.id,
    serviceId: last.serviceId,
    serviceName: last.service?.name ?? null,
    professionalName: last.professional?.name ?? null,
    performedAtIso: last.performedAt.toISOString(),
    productsUsed: last.productsUsed,
    machineParams:
      (last.machineParams as Record<string, unknown> | null) ?? null,
    evolutionNotes: last.evolutionNotes,
  };
}

export async function createSessionRecord(params: {
  tenantId: string;
  auth: ClinicalActor;
  input: unknown;
}) {
  const data = sessionRecordSchema.parse(params.input);
  await assertCanAccessClientClinical(
    params.auth,
    params.tenantId,
    data.clientId
  );

  // Verificar pertenencia de referencias opcionales al mismo tenant
  if (data.serviceId) {
    const svc = await prisma.service.findFirst({
      where: { id: data.serviceId, tenantId: params.tenantId },
      select: { id: true },
    });
    if (!svc) {
      throw new ValidationError("El servicio no pertenece a esta estética.");
    }
  }

  let resolvedProfId = data.professionalId;
  if (!resolvedProfId && params.auth.role === "PROFESSIONAL") {
    const linked = await prisma.professional.findFirst({
      where: {
        tenantId: params.tenantId,
        userId: params.auth.userId,
        isActive: true,
      },
      select: { id: true },
    });
    resolvedProfId = linked?.id ?? null;
  }

  if (resolvedProfId) {
    const prof = await prisma.professional.findFirst({
      where: { id: resolvedProfId, tenantId: params.tenantId },
      select: { id: true },
    });
    if (!prof) {
      throw new ValidationError("La profesional no pertenece a esta estética.");
    }
  }

  if (data.appointmentItemId) {
    const item = await prisma.appointmentItem.findFirst({
      where: {
        id: data.appointmentItemId,
        tenantId: params.tenantId,
        appointment: { tenantId: params.tenantId, clientId: data.clientId },
      },
      select: { id: true },
    });
    if (!item) {
      throw new ValidationError(
        "El turno vinculado no corresponde a esta clienta/estética."
      );
    }
  }

  return prisma.$transaction(async (tx) => {
    const record = await tx.sessionRecord.create({
      data: {
        tenantId: params.tenantId,
        clientId: data.clientId,
        appointmentItemId: data.appointmentItemId,
        serviceId: data.serviceId,
        professionalId: resolvedProfId,
        performedAt: data.performedAt,
        createdByUserId: params.auth.userId,
        productsUsed: data.productsUsed,
        machineParams:
          data.machineParams && Object.keys(data.machineParams).length > 0
            ? (data.machineParams as Prisma.InputJsonValue)
            : undefined,
        evolutionNotes: data.evolutionNotes,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.auth.userId,
        action: "SESSION_RECORD_CREATED",
        entity: "SessionRecord",
        entityId: record.id,
        metadata: {
          clientId: data.clientId,
          serviceId: data.serviceId,
        },
      },
      tx
    );

    return record;
  });
}

export async function archiveSessionRecord(params: {
  tenantId: string;
  sessionRecordId: string;
  auth: ClinicalActor;
  reason: string;
}) {
  assertRoleAllowed(params.auth.role, ["OWNER"]);
  const { reason } = auditReasonSchema.parse({ reason: params.reason });

  return prisma.$transaction(async (tx) => {
    const existing = await tx.sessionRecord.findFirst({
      where: { id: params.sessionRecordId, tenantId: params.tenantId },
    });
    if (!existing) {
      throw new AppError("Evolución no encontrada.", 404, "NOT_FOUND");
    }

    const updated = await tx.sessionRecord.update({
      where: { id: existing.id },
      data: { archivedAt: new Date() },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.auth.userId,
        action: "SESSION_RECORD_ARCHIVED",
        entity: "SessionRecord",
        entityId: updated.id,
        metadata: { clientId: existing.clientId, reason },
      },
      tx
    );

    return updated;
  });
}

export async function createSessionPhoto(params: {
  tenantId: string;
  auth: ClinicalActor;
  meta: unknown;
  file: { body: Buffer; contentType: string; sizeBytes: number };
}) {
  const data = sessionPhotoMetaSchema.parse(params.meta);
  await assertCanAccessClientClinical(
    params.auth,
    params.tenantId,
    data.clientId
  );

  const { mimeType, extension } = validateClinicalPhotoFile({
    contentType: params.file.contentType,
    sizeBytes: params.file.sizeBytes,
  });

  if (data.sessionRecordId) {
    const sr = await prisma.sessionRecord.findFirst({
      where: {
        id: data.sessionRecordId,
        tenantId: params.tenantId,
        clientId: data.clientId,
      },
      select: { id: true },
    });
    if (!sr) {
      throw new ValidationError("La sesión indicada no corresponde a esta clienta.");
    }
  }

  const storageKey = `tenants/${params.tenantId}/clinical/${data.clientId}/photos/${randomUUID()}.${extension}`;
  await getStorageProvider().upload({
    key: storageKey,
    body: params.file.body,
    contentType: mimeType,
  });

  return prisma.$transaction(async (tx) => {
    const photo = await tx.sessionPhoto.create({
      data: {
        tenantId: params.tenantId,
        clientId: data.clientId,
        sessionRecordId: data.sessionRecordId,
        kind: data.kind,
        zone: data.zone,
        caption: data.caption,
        storageKey,
        mimeType,
        sizeBytes: params.file.sizeBytes,
        takenAt: data.takenAt,
        uploadedByUserId: params.auth.userId,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.auth.userId,
        action: "SESSION_PHOTO_UPLOADED",
        entity: "SessionPhoto",
        entityId: photo.id,
        metadata: {
          clientId: data.clientId,
          kind: data.kind,
          zone: data.zone,
        },
      },
      tx
    );

    return photo;
  });
}

export async function archiveSessionPhoto(params: {
  tenantId: string;
  photoId: string;
  auth: ClinicalActor;
  reason: string;
}) {
  assertRoleAllowed(params.auth.role, ["OWNER"]);
  const { reason } = auditReasonSchema.parse({ reason: params.reason });

  return prisma.$transaction(async (tx) => {
    const existing = await tx.sessionPhoto.findFirst({
      where: { id: params.photoId, tenantId: params.tenantId },
    });
    if (!existing) {
      throw new AppError("Foto no encontrada.", 404, "NOT_FOUND");
    }

    const updated = await tx.sessionPhoto.update({
      where: { id: existing.id },
      data: { archivedAt: new Date() },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.auth.userId,
        action: "SESSION_PHOTO_ARCHIVED",
        entity: "SessionPhoto",
        entityId: updated.id,
        metadata: { clientId: existing.clientId, reason },
      },
      tx
    );

    return updated;
  });
}

export async function createClientConsent(params: {
  tenantId: string;
  auth: ClinicalActor;
  meta: unknown;
  file?: { body: Buffer; contentType: string; sizeBytes: number } | null;
}) {
  const data = clientConsentSchema.parse(params.meta);
  await assertCanAccessClientClinical(
    params.auth,
    params.tenantId,
    data.clientId
  );

  const policy = await getOrCreateClinicalPolicy(params.tenantId);

  const signedAt =
    data.signedAt instanceof Date
      ? data.signedAt
      : parseDateKeyToUtcMidnight(data.signedAt);

  const expiresAt =
    data.expiresAt === undefined || data.expiresAt === null
      ? addMonthsToDate(signedAt, policy.defaultConsentValidityMonths)
      : data.expiresAt instanceof Date
        ? data.expiresAt
        : parseDateKeyToUtcMidnight(data.expiresAt);

  let storageKey: string | null = null;
  let mimeType: string | null = null;

  if (params.file && params.file.sizeBytes > 0) {
    const validated = validateProofFile({
      contentType: params.file.contentType,
      sizeBytes: params.file.sizeBytes,
    });
    storageKey = `tenants/${params.tenantId}/clinical/${data.clientId}/consents/${randomUUID()}.${validated.extension}`;
    mimeType = validated.mimeType;

    await getStorageProvider().upload({
      key: storageKey,
      body: params.file.body,
      contentType: mimeType,
    });
  }

  return prisma.$transaction(async (tx) => {
    const consent = await tx.clientConsent.create({
      data: {
        tenantId: params.tenantId,
        clientId: data.clientId,
        treatmentCategory: data.treatmentCategory,
        title: data.title,
        signedAt,
        expiresAt,
        storageKey,
        mimeType,
        notes: data.notes,
        isRevoked: false,
        uploadedByUserId: params.auth.userId,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.auth.userId,
        action: "CLIENT_CONSENT_CREATED",
        entity: "ClientConsent",
        entityId: consent.id,
        metadata: {
          clientId: data.clientId,
          treatmentCategory: data.treatmentCategory,
          hasAttachment: Boolean(storageKey),
        },
      },
      tx
    );

    return consent;
  });
}

export async function revokeClientConsent(params: {
  tenantId: string;
  consentId: string;
  auth: ClinicalActor;
  reason: string;
}) {
  assertRoleAllowed(params.auth.role, ["OWNER"]);
  const { reason } = auditReasonSchema.parse({ reason: params.reason });

  return prisma.$transaction(async (tx) => {
    const existing = await tx.clientConsent.findFirst({
      where: { id: params.consentId, tenantId: params.tenantId },
    });
    if (!existing) {
      throw new AppError("Consentimiento no encontrado.", 404, "NOT_FOUND");
    }

    const updated = await tx.clientConsent.update({
      where: { id: existing.id },
      data: { isRevoked: true },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.auth.userId,
        action: "CLIENT_CONSENT_REVOKED",
        entity: "ClientConsent",
        entityId: updated.id,
        metadata: { clientId: existing.clientId, reason },
      },
      tx
    );

    return updated;
  });
}

export async function getSignedClinicalAssetUrl(params: {
  tenantId: string;
  tenantSlug: string;
  storageKey: string;
  auth: ClinicalActor;
  expiresInSeconds?: number;
}): Promise<string> {
  await assertCanAccessSignedStorageKey({
    auth: params.auth,
    tenantId: params.tenantId,
    key: params.storageKey,
  });

  return getStorageProvider().getSignedUrl(
    params.storageKey,
    params.expiresInSeconds ?? 600,
    { tenantSlug: params.tenantSlug }
  );
}
