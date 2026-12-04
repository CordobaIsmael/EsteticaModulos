import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "@/core/auth/password";
import { prisma } from "@/core/db/prisma";
import { ForbiddenError, ModuleDisabledError } from "@/core/errors";
import { getClinicalAlertSummariesForClients } from "@/core/modules/contracts";
import { requireModule } from "@/core/modules/guards";
import {
  createAppointment,
  getMyCabinAgenda,
  getReceptionAgenda,
} from "@/modules/agenda/service";
import { assertCanAccessSignedStorageKey } from "@/modules/clinical-records/access";
import { ensureClinicalAlertProviderRegistered } from "@/modules/clinical-records/provider";
import {
  archiveSessionPhoto,
  archiveSessionRecord,
  confirmHealthReview,
  createClientConsent,
  createSessionPhoto,
  createSessionRecord,
  getClientClinicalDossier,
  getLastSessionRecordForService,
  getSignedClinicalAssetUrl,
  revokeClientConsent,
  upsertClinicalProfile,
} from "@/modules/clinical-records/service";
import { tenantDateTimeToUtc } from "@/shared/lib/date";

const RUN = `f1b_${Date.now()}`;
const TZ = "America/Argentina/Buenos_Aires";
const MON_KEY = "2026-07-06"; // Lunes
const TUE_KEY = "2026-07-07";

// Pequeño JPEG sintético válido para tests de upload
const FAKE_JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

describe("Fase 1B — CLINICAL_RECORDS (Alertas, Evoluciones, Fotos Privadas, Consentimientos y Anti-Fuga)", () => {
  let tenantAId = "";
  let tenantASlug = "";
  let tenantBId = "";
  let tenantBSlug = "";

  let ownerAId = "";
  let recepAId = "";
  let lauraUserId = "";
  let sofiUserId = "";
  let ownerBId = "";

  let profLauraId = "";
  let profSofiId = "";
  let room1Id = "";
  let svcConsentId = "";
  let svcSimpleId = "";

  let clientAssignedToLauraId = "";
  let clientOnlySofiId = "";
  let clientBId = "";

  const uploadedKeys: string[] = [];

  beforeAll(async () => {
    ensureClinicalAlertProviderRegistered();
    const pw = await hashPassword("TestPass123!");
    tenantASlug = `estetica-1b-a-${RUN}`;
    tenantBSlug = `estetica-1b-b-${RUN}`;

    const [tA, tB] = await Promise.all([
      prisma.tenant.create({
        data: { name: "Estética 1B A", slug: tenantASlug, timezone: TZ, currency: "ARS" },
      }),
      prisma.tenant.create({
        data: { name: "Estética 1B B", slug: tenantBSlug, timezone: TZ, currency: "ARS" },
      }),
    ]);
    tenantAId = tA.id;
    tenantBId = tB.id;

    // Tenant A con CLINICAL_RECORDS activo; Tenant B SIN CLINICAL_RECORDS activo
    await prisma.tenantModule.createMany({
      data: [
        { tenantId: tenantAId, moduleKey: "CATALOG", enabled: true },
        { tenantId: tenantAId, moduleKey: "CLIENTS", enabled: true },
        { tenantId: tenantAId, moduleKey: "AGENDA", enabled: true },
        { tenantId: tenantAId, moduleKey: "CLINICAL_RECORDS", enabled: true },
        { tenantId: tenantBId, moduleKey: "CATALOG", enabled: true },
        { tenantId: tenantBId, moduleKey: "CLIENTS", enabled: true },
        { tenantId: tenantBId, moduleKey: "AGENDA", enabled: true },
        { tenantId: tenantBId, moduleKey: "CLINICAL_RECORDS", enabled: false },
      ],
    });

    const [uOwnerA, uRecepA, uLaura, uSofi, uOwnerB] = await Promise.all([
      prisma.user.create({ data: { email: `ownerA_${RUN}@t.local`, name: "Owner A", passwordHash: pw } }),
      prisma.user.create({ data: { email: `recepA_${RUN}@t.local`, name: "Recep A", passwordHash: pw } }),
      prisma.user.create({ data: { email: `laura_${RUN}@t.local`, name: "Laura", passwordHash: pw } }),
      prisma.user.create({ data: { email: `sofi_${RUN}@t.local`, name: "Sofi", passwordHash: pw } }),
      prisma.user.create({ data: { email: `ownerB_${RUN}@t.local`, name: "Owner B", passwordHash: pw } }),
    ]);
    ownerAId = uOwnerA.id;
    recepAId = uRecepA.id;
    lauraUserId = uLaura.id;
    sofiUserId = uSofi.id;
    ownerBId = uOwnerB.id;

    await prisma.tenantMembership.createMany({
      data: [
        { tenantId: tenantAId, userId: ownerAId, role: "OWNER" },
        { tenantId: tenantAId, userId: recepAId, role: "RECEPTIONIST" },
        { tenantId: tenantAId, userId: lauraUserId, role: "PROFESSIONAL" },
        { tenantId: tenantAId, userId: sofiUserId, role: "PROFESSIONAL" },
        { tenantId: tenantBId, userId: ownerBId, role: "OWNER" },
      ],
    });

    await prisma.tenantAgendaPolicy.create({
      data: { tenantId: tenantAId, hideClientContactForProfessionals: true },
    });

    await prisma.tenantClinicalPolicy.create({
      data: {
        tenantId: tenantAId,
        healthReviewMaxMonths: 3,
        defaultConsentValidityMonths: 12,
      },
    });

    const [pLaura, pSofi, room1] = await Promise.all([
      prisma.professional.create({
        data: { tenantId: tenantAId, userId: lauraUserId, name: "Laura", type: "STAFF" },
      }),
      prisma.professional.create({
        data: { tenantId: tenantAId, userId: sofiUserId, name: "Sofi", type: "STAFF" },
      }),
      prisma.room.create({
        data: { tenantId: tenantAId, name: "Cabina 1", category: "FACIAL" },
      }),
    ]);
    profLauraId = pLaura.id;
    profSofiId = pSofi.id;
    room1Id = room1.id;

    await prisma.professionalSchedule.createMany({
      data: [
        { tenantId: tenantAId, professionalId: profLauraId, dayOfWeek: 1, startTime: "09:00", endTime: "19:00" },
        { tenantId: tenantAId, professionalId: profSofiId, dayOfWeek: 1, startTime: "09:00", endTime: "19:00" },
      ],
    });

    const [sConsent, sSimple] = await Promise.all([
      prisma.service.create({
        data: {
          tenantId: tenantAId,
          name: "Dermapen (requiere consentimiento)",
          category: "Facial",
          durationMin: 45,
          priceCents: 5000000n,
          requiresConsent: true,
        },
      }),
      prisma.service.create({
        data: {
          tenantId: tenantAId,
          name: "Limpieza simple",
          category: "Facial",
          durationMin: 30,
          priceCents: 2000000n,
          requiresConsent: false,
        },
      }),
    ]);
    svcConsentId = sConsent.id;
    svcSimpleId = sSimple.id;

    const [cLaura, cSofi, cB] = await Promise.all([
      prisma.client.create({
        data: {
          tenantId: tenantAId,
          firstName: "Camila",
          lastName: "Asignada",
          phone: "+54 9 11 1111-1111",
          email: "camila@t.local",
        },
      }),
      prisma.client.create({
        data: {
          tenantId: tenantAId,
          firstName: "Paula",
          lastName: "SoloSofi",
          phone: "+54 9 11 2222-2222",
          email: "paula@t.local",
        },
      }),
      prisma.client.create({
        data: {
          tenantId: tenantBId,
          firstName: "Clienta",
          lastName: "TenantB",
          phone: "+54 9 11 9999-9999",
        },
      }),
    ]);
    clientAssignedToLauraId = cLaura.id;
    clientOnlySofiId = cSofi.id;
    clientBId = cB.id;

    // Turno de Camila con Laura (servicio que requiere consentimiento)
    await createAppointment({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: clientAssignedToLauraId,
        expectedDepositCents: 0,
        items: [
          {
            serviceId: svcConsentId,
            professionalId: profLauraId,
            roomId: room1Id,
            startAt: tenantDateTimeToUtc(MON_KEY, "10:00", TZ),
          },
        ],
      },
    });

    // Turno de Paula SOLO con Sofi (Laura NO tiene turnos con Paula)
    await createAppointment({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: clientOnlySofiId,
        expectedDepositCents: 0,
        items: [
          {
            serviceId: svcSimpleId,
            professionalId: profSofiId,
            roomId: room1Id,
            startAt: tenantDateTimeToUtc(MON_KEY, "12:00", TZ),
          },
        ],
      },
    });
  });

  afterAll(async () => {
    const { getStorageProvider } = await import("@/core/storage");
    const storage = getStorageProvider();
    for (const key of uploadedKeys) {
      await storage.delete(key).catch(() => {});
    }

    const tenantIds = [tenantAId, tenantBId].filter(Boolean);
    const userIds = [ownerAId, recepAId, lauraUserId, sofiUserId, ownerBId].filter(Boolean);

    await prisma.auditLog.deleteMany({
      where: { OR: [{ tenantId: { in: tenantIds } }, { userId: { in: userIds } }] },
    });
    await prisma.appointment.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  // 1. Batch ClinicalAlertBadgeProvider
  it("1) ClinicalAlertBadgeProvider detecta criticalFlagsCount, needsHealthReview (y confirmHealthReview) y missingConsent", async () => {
    const fiveMonthsAgo = new Date("2026-01-15T12:00:00.000Z");
    const testNow = new Date("2026-07-06T12:00:00.000Z");

    await upsertClinicalProfile({
      tenantId: tenantAId,
      clientId: clientAssignedToLauraId,
      auth: { userId: ownerAId, role: "OWNER" },
      now: fiveMonthsAgo,
      input: {
        skinType: "SENSIBLE",
        knownAllergies: true,
        knownAllergiesDetail: "Látex",
        riskMedication: true,
        riskMedicationDetail: "Isotretinoína",
      },
    });

    const summariesBefore = await getClinicalAlertSummariesForClients(tenantAId, {
      clientIds: [clientAssignedToLauraId, clientOnlySofiId],
      clientRequiresConsentIds: new Set([clientAssignedToLauraId]),
      now: testNow,
    });

    const camilaBefore = summariesBefore.get(clientAssignedToLauraId)!;
    expect(camilaBefore.criticalFlagsCount).toBe(2);
    expect(camilaBefore.activeFlagLabels).toEqual(
      expect.arrayContaining(["Alergias", "Medicación de riesgo"])
    );
    expect(camilaBefore.needsHealthReview).toBe(true);
    expect(camilaBefore.missingConsent).toBe(true);

    // Confirmar revisión de salud en 1 clic -> needsHealthReview pasa a false
    await confirmHealthReview({
      tenantId: tenantAId,
      clientId: clientAssignedToLauraId,
      auth: { userId: lauraUserId, role: "PROFESSIONAL" },
      now: testNow,
    });

    // Consentimiento vencido -> sigue missingConsent = true
    await createClientConsent({
      tenantId: tenantAId,
      auth: { userId: recepAId, role: "RECEPTIONIST" },
      meta: {
        clientId: clientAssignedToLauraId,
        treatmentCategory: "APARATOLOGIA",
        title: "Consentimiento viejo",
        signedAt: "2024-01-01",
        expiresAt: "2025-01-01",
      },
    });

    const summariesExpiredConsent = await getClinicalAlertSummariesForClients(
      tenantAId,
      {
        clientIds: [clientAssignedToLauraId],
        clientRequiresConsentIds: new Set([clientAssignedToLauraId]),
        now: testNow,
      }
    );
    expect(
      summariesExpiredConsent.get(clientAssignedToLauraId)?.needsHealthReview
    ).toBe(false);
    expect(
      summariesExpiredConsent.get(clientAssignedToLauraId)?.missingConsent
    ).toBe(true);

    // Consentimiento vigente -> missingConsent pasa a false
    const activeConsent = await createClientConsent({
      tenantId: tenantAId,
      auth: { userId: lauraUserId, role: "PROFESSIONAL" },
      meta: {
        clientId: clientAssignedToLauraId,
        treatmentCategory: "APARATOLOGIA",
        title: "Consentimiento vigente Dermapen",
        signedAt: "2026-07-01",
        expiresAt: "2027-07-01",
      },
    });

    const summariesActive = await getClinicalAlertSummariesForClients(tenantAId, {
      clientIds: [clientAssignedToLauraId],
      clientRequiresConsentIds: new Set([clientAssignedToLauraId]),
      now: testNow,
    });
    expect(summariesActive.get(clientAssignedToLauraId)?.missingConsent).toBe(
      false
    );

    // Revocar consentimiento (OWNER) -> vuelve a missingConsent = true
    await revokeClientConsent({
      tenantId: tenantAId,
      consentId: activeConsent.id,
      auth: { userId: ownerAId, role: "OWNER" },
      reason: "Revocado por cambio de tratamiento",
    });

    const summariesRevoked = await getClinicalAlertSummariesForClients(
      tenantAId,
      {
        clientIds: [clientAssignedToLauraId],
        clientRequiresConsentIds: new Set([clientAssignedToLauraId]),
        now: testNow,
      }
    );
    expect(summariesRevoked.get(clientAssignedToLauraId)?.missingConsent).toBe(
      true
    );
  });

  // 2. Permisos Anti-Fuga para PROFESSIONAL
  it("2) anti-fuga PROFESSIONAL: accede a su clienta sin phone/email, bloqueado 403 en clientas ajenas, archivos de seña y borrado/revocación", async () => {
    const lauraAuth = { userId: lauraUserId, role: "PROFESSIONAL" as const };

    // Puede abrir ficha de Camila (tiene turno con Laura) SIN phone ni email
    const dossier = await getClientClinicalDossier({
      tenantId: tenantAId,
      tenantSlug: tenantASlug,
      clientId: clientAssignedToLauraId,
      auth: lauraAuth,
    });
    expect(dossier.hideContact).toBe(true);
    expect("phone" in dossier.client).toBe(false);
    expect("email" in dossier.client).toBe(false);

    // Puede crear evolución y subir foto privada de Camila
    const session = await createSessionRecord({
      tenantId: tenantAId,
      auth: lauraAuth,
      input: {
        clientId: clientAssignedToLauraId,
        serviceId: svcConsentId,
        productsUsed: "Ácido hialurónico",
        machineParams: { depthMm: "0.75", head: "12 agujas" },
        evolutionNotes: "Buena respuesta inicial",
      },
    });

    const photo = await createSessionPhoto({
      tenantId: tenantAId,
      auth: lauraAuth,
      meta: {
        clientId: clientAssignedToLauraId,
        sessionRecordId: session.id,
        kind: "BEFORE",
        zone: "Rostro frente",
      },
      file: {
        body: FAKE_JPG,
        contentType: "image/jpeg",
        sizeBytes: FAKE_JPG.byteLength,
      },
    });
    uploadedKeys.push(photo.storageKey);

    // Laura SÍ puede obtener URL firmada de la foto de Camila
    const signedUrl = await getSignedClinicalAssetUrl({
      tenantId: tenantAId,
      tenantSlug: tenantASlug,
      storageKey: photo.storageKey,
      auth: lauraAuth,
    });
    expect(signedUrl).toContain(`/api/t/${tenantASlug}/storage/signed`);

    // Laura recibe 403 sobre Paula (sin turno asignado con Laura)
    await expect(
      getClientClinicalDossier({
        tenantId: tenantAId,
        tenantSlug: tenantASlug,
        clientId: clientOnlySofiId,
        auth: lauraAuth,
      })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      createSessionRecord({
        tenantId: tenantAId,
        auth: lauraAuth,
        input: { clientId: clientOnlySofiId, evolutionNotes: "Intento ajeno" },
      })
    ).rejects.toThrow(ForbiddenError);

    const paulaPhoto = await createSessionPhoto({
      tenantId: tenantAId,
      auth: { userId: sofiUserId, role: "PROFESSIONAL" },
      meta: { clientId: clientOnlySofiId, kind: "BEFORE", zone: "Cejas" },
      file: {
        body: FAKE_JPG,
        contentType: "image/jpeg",
        sizeBytes: FAKE_JPG.byteLength,
      },
    });
    uploadedKeys.push(paulaPhoto.storageKey);

    // Laura recibe 403 al intentar leer la URL firmada de una foto de Paula
    await expect(
      assertCanAccessSignedStorageKey({
        auth: lauraAuth,
        tenantId: tenantAId,
        key: paulaPhoto.storageKey,
      })
    ).rejects.toThrow(ForbiddenError);

    // Laura recibe 403 al intentar acceder a un comprobante de seña (deposits/)
    await expect(
      assertCanAccessSignedStorageKey({
        auth: lauraAuth,
        tenantId: tenantAId,
        key: `tenants/${tenantAId}/deposits/comprobante.jpg`,
      })
    ).rejects.toThrow(ForbiddenError);

    // Laura recibe 403 al intentar archivar evolución, archivar foto o revocar consentimiento (solo OWNER)
    await expect(
      archiveSessionRecord({
        tenantId: tenantAId,
        sessionRecordId: session.id,
        auth: lauraAuth,
        reason: "Intento profesional",
      })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      archiveSessionPhoto({
        tenantId: tenantAId,
        photoId: photo.id,
        auth: lauraAuth,
        reason: "Intento profesional",
      })
    ).rejects.toThrow(ForbiddenError);

    const consent = await createClientConsent({
      tenantId: tenantAId,
      auth: lauraAuth,
      meta: {
        clientId: clientAssignedToLauraId,
        treatmentCategory: "GENERAL",
        title: "Consentimiento prueba",
        signedAt: "2026-07-06",
      },
    });

    await expect(
      revokeClientConsent({
        tenantId: tenantAId,
        consentId: consent.id,
        auth: lauraAuth,
        reason: "Intento profesional",
      })
    ).rejects.toThrow(ForbiddenError);
  });

  // 3. Última sesión del mismo servicio
  it("3) getLastSessionRecordForService devuelve la evolución más reciente no archivada para ese (clientId, serviceId)", async () => {
    const ownerAuth = { userId: ownerAId, role: "OWNER" as const };

    await createSessionRecord({
      tenantId: tenantAId,
      auth: ownerAuth,
      input: {
        clientId: clientAssignedToLauraId,
        serviceId: svcSimpleId,
        performedAt: new Date("2026-05-01T12:00:00.000Z"),
        productsUsed: "Sesión 1 vieja",
      },
    });

    const middle = await createSessionRecord({
      tenantId: tenantAId,
      auth: ownerAuth,
      input: {
        clientId: clientAssignedToLauraId,
        serviceId: svcSimpleId,
        performedAt: new Date("2026-06-01T12:00:00.000Z"),
        productsUsed: "Sesión 2 válida",
      },
    });

    const newestArchived = await createSessionRecord({
      tenantId: tenantAId,
      auth: ownerAuth,
      input: {
        clientId: clientAssignedToLauraId,
        serviceId: svcSimpleId,
        performedAt: new Date("2026-07-01T12:00:00.000Z"),
        productsUsed: "Sesión 3 archivada por error",
      },
    });

    await archiveSessionRecord({
      tenantId: tenantAId,
      sessionRecordId: newestArchived.id,
      auth: ownerAuth,
      reason: "Cargada por error",
    });

    const last = await getLastSessionRecordForService({
      tenantId: tenantAId,
      clientId: clientAssignedToLauraId,
      serviceId: svcSimpleId,
      auth: { userId: lauraUserId, role: "PROFESSIONAL" },
    });

    expect(last?.id).toBe(middle.id);
    expect(last?.productsUsed).toBe("Sesión 2 válida");
  });

  // 4. Desacoplamiento modular cuando CLINICAL_RECORDS está apagado
  it("4) si CLINICAL_RECORDS está desactivado, AGENDA sigue funcionando sin badges y requireModule bloquea CLINICAL_RECORDS", async () => {
    await expect(requireModule(tenantBId, "CLINICAL_RECORDS")).rejects.toThrow(
      ModuleDisabledError
    );

    const summariesOff = await getClinicalAlertSummariesForClients(tenantBId, {
      clientIds: [clientBId],
    });
    expect(summariesOff.size).toBe(0);

    const agendaB = await getReceptionAgenda({
      tenantId: tenantBId,
      tenantSlug: tenantBSlug,
      timezone: TZ,
      actorRole: "OWNER",
      rangeStartUtc: tenantDateTimeToUtc(MON_KEY, "00:00", TZ),
      rangeEndUtc: tenantDateTimeToUtc(TUE_KEY, "00:00", TZ),
    });
    expect(Array.isArray(agendaB)).toBe(true);

    // En Tenant A (con CLINICAL_RECORDS activo), Mi Agenda sí recibe badges clínicos
    const lauraCabin = await getMyCabinAgenda({
      tenantId: tenantAId,
      timezone: TZ,
      userId: lauraUserId,
      rangeStartUtc: tenantDateTimeToUtc(MON_KEY, "00:00", TZ),
      rangeEndUtc: tenantDateTimeToUtc(TUE_KEY, "00:00", TZ),
    });
    expect(lauraCabin.items.length).toBeGreaterThanOrEqual(1);
    expect(lauraCabin.items[0]!.client.clinicalAlerts.length).toBeGreaterThan(0);
  });

  // 5. Aislamiento multi-tenant estricto
  it("5) impide leer o mutar perfiles, evoluciones o URLs firmadas de otro tenant", async () => {
    const ownerBAuth = { userId: ownerBId, role: "OWNER" as const };

    await expect(
      getClientClinicalDossier({
        tenantId: tenantBId,
        tenantSlug: tenantBSlug,
        clientId: clientAssignedToLauraId,
        auth: ownerBAuth,
      })
    ).rejects.toThrow();

    await expect(
      upsertClinicalProfile({
        tenantId: tenantBId,
        clientId: clientAssignedToLauraId,
        auth: ownerBAuth,
        input: { skinType: "GRASA" },
      })
    ).rejects.toThrow();

    await expect(
      assertCanAccessSignedStorageKey({
        auth: ownerBAuth,
        tenantId: tenantBId,
        key: `tenants/${tenantAId}/clinical/${clientAssignedToLauraId}/photos/a.jpg`,
      })
    ).rejects.toThrow(ForbiddenError);
  });
});
