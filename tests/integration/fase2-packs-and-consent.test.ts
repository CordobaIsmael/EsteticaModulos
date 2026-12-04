import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "@/core/auth/password";
import { prisma } from "@/core/db/prisma";
import { AppError, ForbiddenError } from "@/core/errors";
import { getClinicalAlertBadgesForClients } from "@/core/modules/contracts";
import {
  cancelAppointment,
  createAppointment,
  getMyCabinAgenda,
  getReceptionAgenda,
} from "@/modules/agenda/service";
import { ensureBillingProvidersRegistered } from "@/modules/billing/provider";
import {
  createSaleWithPayments,
  openCashRegisterSession,
  voidSale,
} from "@/modules/billing/service";
import { assertCanAccessSignedStorageKey } from "@/modules/clinical-records/access";
import {
  createConsentRequest,
  createConsentTemplate,
  getPublicConsentRequestByToken,
  submitPublicConsentSignature,
  updateConsentTemplate,
} from "@/modules/clinical-records/consents-digital";
import { ensureClinicalAlertProviderRegistered } from "@/modules/clinical-records/provider";
import { ensurePacksProvidersRegistered } from "@/modules/packs/provider";
import {
  cancelClientPack,
  consumePackSession,
  createPackTemplate,
  getPacksWorkspaceData,
  issueGiftCard,
  listPackTemplates,
  payClientPackBalance,
  reversePackSessionConsumption,
  sellClientPack,
  voidGiftCard,
} from "@/modules/packs/service";
import { tenantDateTimeToUtc } from "@/shared/lib/date";

const VALID_1X1_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("Fase 2 — PACKS, Gift Cards y Consentimiento Informado Digital (Integración PG)", () => {
  const suffix = `f2_${Date.now()}`;
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];

  let tenantAId = "";
  let tenantBId = "";
  let tenantNoPacksId = "";

  let ownerAId = "";
  let recepAId = "";
  let profAUserId = "";
  let ownerBId = "";
  let ownerNoPacksId = "";

  let profAId = "";
  let serviceLaserAId = "";
  let serviceFacialAId = "";
  let clientA1Id = "";
  let clientA2Id = "";
  let serviceNoPacksId = "";
  let profNoPacksId = "";
  let clientNoPacksId = "";

  beforeAll(async () => {
    ensureBillingProvidersRegistered();
    ensurePacksProvidersRegistered();
    ensureClinicalAlertProviderRegistered();

    const pw = await hashPassword("TestPass123!");

    const [tA, tB, tNoPacks] = await Promise.all([
      prisma.tenant.create({
        data: {
          name: `Estética F2 A ${suffix}`,
          slug: `estetica-f2-a-${suffix}`,
          timezone: "America/Argentina/Buenos_Aires",
          currency: "ARS",
        },
      }),
      prisma.tenant.create({
        data: {
          name: `Estética F2 B ${suffix}`,
          slug: `estetica-f2-b-${suffix}`,
          timezone: "America/Argentina/Buenos_Aires",
          currency: "ARS",
        },
      }),
      prisma.tenant.create({
        data: {
          name: `Estética Sin Packs ${suffix}`,
          slug: `estetica-nopacks-${suffix}`,
          timezone: "America/Argentina/Buenos_Aires",
          currency: "ARS",
        },
      }),
    ]);

    tenantAId = tA.id;
    tenantBId = tB.id;
    tenantNoPacksId = tNoPacks.id;
    createdTenantIds.push(tenantAId, tenantBId, tenantNoPacksId);

    const [uOwnerA, uRecepA, uProfA, uOwnerB, uOwnerNoPacks] =
      await Promise.all([
        prisma.user.create({
          data: {
            email: `owner_a_${suffix}@test.local`,
            name: "Owner A",
            passwordHash: pw,
          },
        }),
        prisma.user.create({
          data: {
            email: `recep_a_${suffix}@test.local`,
            name: "Recep A",
            passwordHash: pw,
          },
        }),
        prisma.user.create({
          data: {
            email: `prof_a_${suffix}@test.local`,
            name: "Prof A",
            passwordHash: pw,
          },
        }),
        prisma.user.create({
          data: {
            email: `owner_b_${suffix}@test.local`,
            name: "Owner B",
            passwordHash: pw,
          },
        }),
        prisma.user.create({
          data: {
            email: `owner_np_${suffix}@test.local`,
            name: "Owner NoPacks",
            passwordHash: pw,
          },
        }),
      ]);

    ownerAId = uOwnerA.id;
    recepAId = uRecepA.id;
    profAUserId = uProfA.id;
    ownerBId = uOwnerB.id;
    ownerNoPacksId = uOwnerNoPacks.id;
    createdUserIds.push(
      ownerAId,
      recepAId,
      profAUserId,
      ownerBId,
      ownerNoPacksId
    );

    await prisma.tenantMembership.createMany({
      data: [
        { tenantId: tenantAId, userId: ownerAId, role: "OWNER" },
        { tenantId: tenantAId, userId: recepAId, role: "RECEPTIONIST" },
        { tenantId: tenantAId, userId: profAUserId, role: "PROFESSIONAL" },
        { tenantId: tenantBId, userId: ownerBId, role: "OWNER" },
        { tenantId: tenantNoPacksId, userId: ownerNoPacksId, role: "OWNER" },
      ],
    });

    const fullModules = [
      "CATALOG",
      "CLIENTS",
      "AGENDA",
      "CLINICAL_RECORDS",
      "BILLING",
      "PACKS",
    ] as const;
    await prisma.tenantModule.createMany({
      data: [
        ...fullModules.map((moduleKey) => ({
          tenantId: tenantAId,
          moduleKey,
          enabled: true,
        })),
        ...fullModules.map((moduleKey) => ({
          tenantId: tenantBId,
          moduleKey,
          enabled: true,
        })),
        // Tenant sin PACKS activado
        ...(["CATALOG", "CLIENTS", "AGENDA", "BILLING"] as const).map(
          (moduleKey) => ({
            tenantId: tenantNoPacksId,
            moduleKey,
            enabled: true,
          })
        ),
        { tenantId: tenantNoPacksId, moduleKey: "PACKS", enabled: false },
      ],
    });

    // Catálogo & Clientas Tenant A
    const profA = await prisma.professional.create({
      data: {
        tenantId: tenantAId,
        userId: profAUserId,
        name: "Laura Test",
        type: "STAFF",
      },
    });
    profAId = profA.id;

    // Horario todos los días 08:00–20:00
    await prisma.professionalSchedule.createMany({
      data: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        tenantId: tenantAId,
        professionalId: profAId,
        dayOfWeek,
        startTime: "08:00",
        endTime: "20:00",
      })),
    });

    const [svcLaser, svcFacial, c1, c2] = await Promise.all([
      prisma.service.create({
        data: {
          tenantId: tenantAId,
          name: "Depilación Láser",
          category: "APARATOLOGIA",
          durationMin: 40,
          bufferAfterMin: 10,
          priceCents: 4000000n, // $40.000
          requiresConsent: true,
        },
      }),
      prisma.service.create({
        data: {
          tenantId: tenantAId,
          name: "Limpieza Facial",
          category: "FACIAL",
          durationMin: 45,
          bufferAfterMin: 5,
          priceCents: 2500000n, // $25.000
          requiresConsent: false,
        },
      }),
      prisma.client.create({
        data: {
          tenantId: tenantAId,
          firstName: "Martina",
          lastName: "Silva",
          phone: "1155551001",
        },
      }),
      prisma.client.create({
        data: {
          tenantId: tenantAId,
          firstName: "Camila",
          lastName: "Gómez",
          phone: "1155551002",
        },
      }),
    ]);

    serviceLaserAId = svcLaser.id;
    serviceFacialAId = svcFacial.id;
    clientA1Id = c1.id;
    clientA2Id = c2.id;

    await prisma.serviceProfessional.createMany({
      data: [
        { tenantId: tenantAId, serviceId: serviceLaserAId, professionalId: profAId },
        { tenantId: tenantAId, serviceId: serviceFacialAId, professionalId: profAId },
      ],
    });

    // Abrir caja diaria en Tenant A
    await openCashRegisterSession({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: { openingCashCents: 1000000 },
    });

    // Catálogo & Clienta Tenant sin PACKS
    const profNP = await prisma.professional.create({
      data: {
        tenantId: tenantNoPacksId,
        name: "Ana SinPacks",
        type: "STAFF",
      },
    });
    profNoPacksId = profNP.id;
    await prisma.professionalSchedule.createMany({
      data: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        tenantId: tenantNoPacksId,
        professionalId: profNoPacksId,
        dayOfWeek,
        startTime: "08:00",
        endTime: "20:00",
      })),
    });
    const [svcNP, cNP] = await Promise.all([
      prisma.service.create({
        data: {
          tenantId: tenantNoPacksId,
          name: "Masaje Relajante",
          category: "CORPORAL",
          durationMin: 60,
          priceCents: 3000000n,
        },
      }),
      prisma.client.create({
        data: {
          tenantId: tenantNoPacksId,
          firstName: "Lucía",
          lastName: "Pérez",
          phone: "1144442002",
        },
      }),
    ]);
    serviceNoPacksId = svcNP.id;
    clientNoPacksId = cNP.id;
    await prisma.serviceProfessional.create({
      data: {
        tenantId: tenantNoPacksId,
        serviceId: serviceNoPacksId,
        professionalId: profNoPacksId,
      },
    });
    await openCashRegisterSession({
      tenantId: tenantNoPacksId,
      actorUserId: ownerNoPacksId,
      actorRole: "OWNER",
      input: { openingCashCents: 0 },
    });
  });

  afterAll(async () => {
    for (const tenantId of createdTenantIds) {
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  it("1) Prorrateo exacto centavo a centavo, bloqueo duplicado/vencido/agotado, reversión OWNER + AuditLog y reversión automática al cancelar en tiempo", async () => {
    const tpl = await createPackTemplate({
      tenantId: tenantAId,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: {
        name: "Pack 3 Láser Exacto",
        serviceId: serviceLaserAId,
        totalSessions: 3,
        priceCents: 10000000, // $100.000,00 -> 3333334 + 3333333 + 3333333
        validityDays: 180,
      },
    });

    const { clientPack } = await sellClientPack({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: clientA1Id,
        packTemplateId: tpl.id,
        payments: [{ paymentMethod: "TRANSFER", appliedToDebtCents: 10000000 }],
      },
    });

    // Crear visita para probar vínculo con appointmentItemId
    const appt = await createAppointment({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: clientA1Id,
        items: [
          {
            serviceId: serviceLaserAId,
            professionalId: profAId,
            roomId: null,
            startAt: tenantDateTimeToUtc(
              "2026-12-20",
              "10:00",
              "America/Argentina/Buenos_Aires"
            ),
          },
        ],
      },
    });
    const apptItemId = appt.items[0]!.id;

    // Sesión 1 vinculada a appointmentItemId
    const c1 = await consumePackSession({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientPackId: clientPack.id,
        appointmentItemId: apptItemId,
      },
    });
    expect(c1.consumption.sessionNumber).toBe(1);
    expect(c1.consumption.allocatedValueCents).toBe(3333334n);

    // Bloqueo de consumo duplicado del mismo appointmentItemId
    await expect(
      consumePackSession({
        tenantId: tenantAId,
        actorUserId: recepAId,
        actorRole: "RECEPTIONIST",
        input: {
          clientPackId: clientPack.id,
          appointmentItemId: apptItemId,
        },
      })
    ).rejects.toMatchObject({ statusCode: 409 });

    // Badge neutro en Cabina (sin precio)
    const cabin = await getMyCabinAgenda({
      tenantId: tenantAId,
      timezone: "America/Argentina/Buenos_Aires",
      userId: profAUserId,
      rangeStartUtc: tenantDateTimeToUtc(
        "2026-12-20",
        "00:00",
        "America/Argentina/Buenos_Aires"
      ),
      rangeEndUtc: tenantDateTimeToUtc(
        "2026-12-21",
        "00:00",
        "America/Argentina/Buenos_Aires"
      ),
    });
    expect(cabin.items[0]?.packBadgeLabel).toBe("Pack · Sesión 1 de 3");

    // Cancelar en tiempo revierte automáticamente el consumo y devuelve el cupo
    await cancelAppointment({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: { appointmentId: appt.id, reason: "Clienta avisó con 48hs" },
      now: tenantDateTimeToUtc(
        "2026-12-18",
        "10:00",
        "America/Argentina/Buenos_Aires"
      ),
    });

    const packAfterCancel = await prisma.clientPack.findUniqueOrThrow({
      where: { id: clientPack.id },
    });
    expect(packAfterCancel.usedSessions).toBe(0);
    expect(packAfterCancel.status).toBe("ACTIVE");

    // Consumir las 3 sesiones completas y verificar suma EXACTA al centavo
    const s1 = await consumePackSession({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: { clientPackId: clientPack.id, performedByProfessionalId: profAId },
    });
    const s2 = await consumePackSession({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: { clientPackId: clientPack.id, performedByProfessionalId: profAId },
    });
    const s3 = await consumePackSession({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: { clientPackId: clientPack.id, performedByProfessionalId: profAId },
    });

    const totalAllocated =
      s1.consumption.allocatedValueCents +
      s2.consumption.allocatedValueCents +
      s3.consumption.allocatedValueCents;
    expect(totalAllocated).toBe(10000000n);
    expect(s3.pack.status).toBe("COMPLETED");

    // Bloquea consumo de pack agotado
    await expect(
      consumePackSession({
        tenantId: tenantAId,
        actorUserId: recepAId,
        actorRole: "RECEPTIONIST",
        input: { clientPackId: clientPack.id },
      })
    ).rejects.toThrow(/agotó/i);

    // Reversión exclusiva de OWNER devuelve la sesión y audita en AuditLog
    const reversed = await reversePackSessionConsumption({
      tenantId: tenantAId,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: {
        consumptionId: s3.consumption.id,
        reason: "Error de carga manual en mostrador",
      },
    });
    expect(reversed.pack.usedSessions).toBe(2);
    expect(reversed.pack.status).toBe("ACTIVE");

    const audit = await prisma.auditLog.findFirst({
      where: {
        tenantId: tenantAId,
        action: "PACK_SESSION_REVERSED",
        entityId: s3.consumption.id,
      },
    });
    expect(audit).not.toBeNull();

    // Bloquea pack vencido
    const expiredPack = await sellClientPack({
      tenantId: tenantAId,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: {
        clientId: clientA1Id,
        serviceId: serviceLaserAId,
        name: "Pack Vencido Test",
        totalSessions: 2,
        agreedTotalCents: 5000000,
        expiresAt: new Date("2026-01-01T00:00:00.000Z"),
        payments: [{ paymentMethod: "CASH", appliedToDebtCents: 5000000 }],
      },
      now: new Date("2025-12-01T00:00:00.000Z"),
    });

    await expect(
      consumePackSession({
        tenantId: tenantAId,
        actorUserId: ownerAId,
        actorRole: "OWNER",
        input: {
          clientPackId: expiredPack.clientPack.id,
          consumedAt: new Date("2026-06-01T12:00:00.000Z"),
        },
      })
    ).rejects.toThrow(/vencido/i);
  });

  it("2) Integración PACKS <-> BILLING: venta parcial + pago saldo, cobro de visita cubierto por pack ($0) y canje/reversión de Gift Card VOUCHER", async () => {
    // 2A. Venta de pack con entrega parcial ($60.000 de $120.000) y cobro posterior del saldo
    const sold = await sellClientPack({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: clientA2Id,
        serviceId: serviceLaserAId,
        name: "Pack 4 Láser Camila",
        totalSessions: 4,
        agreedTotalCents: 12000000,
        payments: [{ paymentMethod: "TRANSFER", appliedToDebtCents: 6000000 }],
      },
    });
    expect(sold.saleId).not.toBeNull();
    expect(sold.clientPack.paidCents).toBe(6000000n);

    const paidPack = await payClientPackBalance({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientPackId: sold.clientPack.id,
        payments: [
          { paymentMethod: "MERCADO_PAGO_QR", appliedToDebtCents: 6000000 },
        ],
      },
    });
    expect(paidPack.paidCents).toBe(12000000n);

    const linkedSale = await prisma.sale.findUniqueOrThrow({
      where: { id: sold.saleId! },
    });
    expect(linkedSale.status).toBe("PAID");

    // 2B. Cobro de visita encadenada (Láser cubierto por pack -> $0 + Limpieza Facial $25.000)
    const visit = await createAppointment({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: clientA2Id,
        items: [
          {
            serviceId: serviceLaserAId,
            professionalId: profAId,
            roomId: null,
            startAt: tenantDateTimeToUtc(
              "2026-12-22",
              "10:00",
              "America/Argentina/Buenos_Aires"
            ),
          },
          {
            serviceId: serviceFacialAId,
            professionalId: profAId,
            roomId: null,
            startAt: tenantDateTimeToUtc(
              "2026-12-22",
              "10:40",
              "America/Argentina/Buenos_Aires"
            ),
          },
        ],
      },
    });
    const laserItem = visit.items[0]!;

    // Emitir Gift Card de $30.000
    const { giftCard } = await issueGiftCard({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        type: "MONETARY_AMOUNT",
        initialAmountCents: 3000000, // $30.000
        purchaserName: "Ana Regalo",
        recipientName: "Camila Gómez",
        recipientPhone: "1155551002",
        payments: [{ paymentMethod: "TRANSFER", appliedToDebtCents: 3000000 }],
      },
    });

    // Cobrar la visita: Láser cubierto por pack ($0) + Facial ($25.000) pagado parcialmente con Gift Card ($20.000) + $5.000 Transferencia
    const visitSale = await createSaleWithPayments({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        appointmentId: visit.id,
        packCoverages: { [laserItem.id]: sold.clientPack.id },
        payments: [
          {
            paymentMethod: "VOUCHER",
            appliedToDebtCents: 2000000, // $20.000 canje parcial
            voucherCode: giftCard.code,
          },
          {
            paymentMethod: "TRANSFER",
            appliedToDebtCents: 500000, // $5.000 real cashflow
          },
        ],
      },
    });

    // Subtotal neto = $25.000 (Láser entró en $0 por estar cubierto por el pack!)
    expect(visitSale.netSubtotalCents).toBe(2500000n);
    expect(visitSale.totalPaidAppliedCents).toBe(2500000n);
    // Solo $5.000 inflaron caja (el VOUCHER no infla cashflow real)
    expect(visitSale.totalCollectedCents).toBe(500000n);
    expect(visitSale.status).toBe("PAID");

    const voucherAfterPartial = await prisma.giftCard.findUniqueOrThrow({
      where: { id: giftCard.id },
    });
    expect(voucherAfterPartial.remainingAmountCents).toBe(1000000n);
    expect(voucherAfterPartial.status).toBe("ACTIVE");

    // Canjear los $10.000 restantes en una venta mostrador -> pasa a REDEEMED
    const sale2 = await createSaleWithPayments({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: clientA2Id,
        items: [
          {
            itemType: "PRODUCT",
            description: "Serum Vitamina C",
            quantity: 1,
            unitListPriceCents: 1000000,
          },
        ],
        payments: [
          {
            paymentMethod: "VOUCHER",
            appliedToDebtCents: 1000000,
            reference: giftCard.code,
          },
        ],
      },
    });
    expect(sale2.totalCollectedCents).toBe(0n);

    const voucherRedeemed = await prisma.giftCard.findUniqueOrThrow({
      where: { id: giftCard.id },
    });
    expect(voucherRedeemed.remainingAmountCents).toBe(0n);
    expect(voucherRedeemed.status).toBe("REDEEMED");

    // Anular sale2 (OWNER) -> devuelve automáticamente los $10.000 a la Gift Card y reactiva a ACTIVE
    await voidSale({
      tenantId: tenantAId,
      saleId: sale2.id,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      reason: "Devolución de producto en el día",
    });

    const voucherRestored = await prisma.giftCard.findUniqueOrThrow({
      where: { id: giftCard.id },
    });
    expect(voucherRestored.remainingAmountCents).toBe(1000000n);
    expect(voucherRestored.status).toBe("ACTIVE");
  });

  it("3) Consentimiento Informado Digital /consent/[token]: token hasheado, firma PNG privada, snapshot inmutable + SHA-256, limpieza de alertas clínicas y bloqueo de re-uso / expiración", async () => {
    // Antes de firmar, clientA2 tiene alertas de "Revalidar ficha" y "Falta consentimiento"
    const badgesBefore = await getClinicalAlertBadgesForClients(
      tenantAId,
      [clientA2Id],
      { clientRequiresConsentIds: new Set([clientA2Id]) }
    );
    const codesBefore = (badgesBefore.get(clientA2Id) ?? []).map((b) => b.code);
    expect(codesBefore).toContain("HEALTH_REVIEW_DUE");
    expect(codesBefore).toContain("MISSING_CONSENT");

    const tpl = await createConsentTemplate({
      tenantId: tenantAId,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: {
        treatmentCategory: "APARATOLOGIA",
        title: "Consentimiento Láser Digital",
        bodyText:
          "Declaro haber sido informada sobre el tratamiento láser y sus cuidados previos y posteriores.",
        validityMonths: 12,
      },
    });

    const req = await createConsentRequest({
      tenantId: tenantAId,
      auth: { userId: recepAId, role: "RECEPTIONIST" },
      input: {
        clientId: clientA2Id,
        consentTemplateId: tpl.id,
        expiresInHours: 48,
      },
      baseUrl: "https://demo.esteticamodulos.local",
    });

    expect(req.whatsappUrl).toContain("https://wa.me/");
    // Verificar que el token plano NO se guarda en DB
    const dbReq = await prisma.consentRequest.findUniqueOrThrow({
      where: { id: req.requestId },
    });
    expect(dbReq.tokenHash).not.toBe(req.token);
    expect(dbReq.tokenHash).toHaveLength(64);

    // Vista pública sin login devuelve solo datos mínimos
    const publicView = await getPublicConsentRequestByToken(req.token);
    expect(publicView.state).toBe("READY");
    if (publicView.state === "READY") {
      expect(publicView.clientFirstName).toBe("Camila");
      expect(publicView.templateTitle).toBe("Consentimiento Láser Digital");
    }

    // Firma digital pública con 1 alerta roja (alergia) + PNG válido
    const signed = await submitPublicConsentSignature({
      rawToken: req.token,
      signerIp: "200.55.10.20",
      signerUserAgent: "Vitest-Tablet/1.0",
      input: {
        pregnancyOrLactation: false,
        knownAllergies: true,
        knownAllergiesDetail: "Alergia a látex",
        riskMedication: false,
        criticalMedicalHistory: false,
        activeSkinConditions: false,
        recentProceduresOrSun: false,
        accepted: true,
        signerFullName: "Camila Gómez",
        signerDocumentId: "35111222",
        signatureDataUrl: VALID_1X1_PNG_DATA_URL,
      },
    });

    expect(signed.contentSha256).toHaveLength(64);

    // Verificar ClientConsent inmutable + storage privado
    const consentRow = await prisma.clientConsent.findUniqueOrThrow({
      where: { id: signed.consentId },
    });
    expect(consentRow.source).toBe("DIGITAL_SIGNATURE");
    expect(consentRow.signedTextSnapshot).toBe(tpl.bodyText);
    expect(consentRow.contentSha256).toBe(signed.contentSha256);
    expect(consentRow.signerIp).toBe("200.55.10.20");
    expect(consentRow.signatureStorageKey).toContain(
      `tenants/${tenantAId}/clinical/${clientA2Id}/consents/`
    );

    // Acceso a la firma privada: permitido a OWNER/RECEP, bloqueado a otro tenant
    await expect(
      assertCanAccessSignedStorageKey({
        auth: { userId: ownerAId, role: "OWNER" },
        tenantId: tenantAId,
        key: consentRow.signatureStorageKey!,
      })
    ).resolves.toBeUndefined();
    await expect(
      assertCanAccessSignedStorageKey({
        auth: { userId: ownerBId, role: "OWNER" },
        tenantId: tenantBId,
        key: consentRow.signatureStorageKey!,
      })
    ).rejects.toThrow(ForbiddenError);

    // Actualizar plantilla a v2 NO altera el signedTextSnapshot del consentimiento ya firmado
    const tplV2 = await updateConsentTemplate({
      tenantId: tenantAId,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: {
        id: tpl.id,
        bodyText: "Nuevo texto legal versión 2 completamente distinto al anterior.",
      },
    });
    expect(tplV2.version).toBe(2);
    const consentUnchanged = await prisma.clientConsent.findUniqueOrThrow({
      where: { id: signed.consentId },
    });
    expect(consentUnchanged.signedTextSnapshot).toBe(tpl.bodyText);
    expect(consentUnchanged.templateVersion).toBe(1);

    // Badges de "Revalidar ficha" y "Falta consentimiento" desaparecen, y aparece alerta roja de alergia
    const badgesAfter = await getClinicalAlertBadgesForClients(
      tenantAId,
      [clientA2Id],
      { clientRequiresConsentIds: new Set([clientA2Id]) }
    );
    const codesAfter = (badgesAfter.get(clientA2Id) ?? []).map((b) => b.code);
    expect(codesAfter).not.toContain("HEALTH_REVIEW_DUE");
    expect(codesAfter).not.toContain("MISSING_CONSENT");
    expect(codesAfter).toContain("CRITICAL_FLAGS");

    // Re-uso del mismo token rechazado con 409
    await expect(
      submitPublicConsentSignature({
        rawToken: req.token,
        input: {
          accepted: true,
          signerFullName: "Camila Gómez",
          signatureDataUrl: VALID_1X1_PNG_DATA_URL,
        },
      })
    ).rejects.toMatchObject({ statusCode: 409 });

    const viewAfter = await getPublicConsentRequestByToken(req.token);
    expect(viewAfter.state).toBe("COMPLETED");

    // Token expirado rechazado con 410
    const expReq = await createConsentRequest({
      tenantId: tenantAId,
      auth: { userId: recepAId, role: "RECEPTIONIST" },
      input: {
        clientId: clientA2Id,
        consentTemplateId: tpl.id,
        expiresInHours: 1,
      },
      now: new Date("2025-01-01T10:00:00.000Z"),
    });
    const expView = await getPublicConsentRequestByToken(
      expReq.token,
      new Date("2025-01-01T12:00:00.000Z")
    );
    expect(expView.state).toBe("EXPIRED");

    await expect(
      submitPublicConsentSignature({
        rawToken: expReq.token,
        now: new Date("2025-01-01T12:00:00.000Z"),
        input: {
          accepted: true,
          signerFullName: "Camila Gómez",
          signatureDataUrl: VALID_1X1_PNG_DATA_URL,
        },
      })
    ).rejects.toMatchObject({ statusCode: 410 });
  });

  it("4) RBAC estricto, aislamiento multi-tenant y desacoplamiento total cuando PACKS está apagado", async () => {
    // PROFESSIONAL recibe 403 en todo PACKS y en edición de ConsentTemplate
    await expect(
      listPackTemplates({ tenantId: tenantAId, actorRole: "PROFESSIONAL" })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      getPacksWorkspaceData({ tenantId: tenantAId, actorRole: "PROFESSIONAL" })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      sellClientPack({
        tenantId: tenantAId,
        actorUserId: profAUserId,
        actorRole: "PROFESSIONAL",
        input: {
          clientId: clientA1Id,
          serviceId: serviceLaserAId,
          totalSessions: 4,
          agreedTotalCents: 1000000,
        },
      })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      createConsentTemplate({
        tenantId: tenantAId,
        actorUserId: profAUserId,
        actorRole: "PROFESSIONAL",
        input: {
          treatmentCategory: "GENERAL",
          title: "Intento Pro",
          bodyText: "Texto que una profesional no debería poder crear nunca.",
        },
      })
    ).rejects.toThrow(ForbiddenError);

    // RECEPTIONIST recibe 403 en plantillas, reversión manual, cancelación y anulación de Gift Card
    await expect(
      createPackTemplate({
        tenantId: tenantAId,
        actorUserId: recepAId,
        actorRole: "RECEPTIONIST",
        input: {
          name: "Intento Recep",
          serviceId: serviceLaserAId,
          totalSessions: 4,
          priceCents: 5000000,
        },
      })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      reversePackSessionConsumption({
        tenantId: tenantAId,
        actorUserId: recepAId,
        actorRole: "RECEPTIONIST",
        input: { consumptionId: "any", reason: "Intento de recepción" },
      })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      cancelClientPack({
        tenantId: tenantAId,
        actorUserId: recepAId,
        actorRole: "RECEPTIONIST",
        input: { clientPackId: "any", reason: "Intento de recepción" },
      })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      voidGiftCard({
        tenantId: tenantAId,
        actorUserId: recepAId,
        actorRole: "RECEPTIONIST",
        input: { giftCardId: "any", reason: "Intento de recepción" },
      })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      createConsentTemplate({
        tenantId: tenantAId,
        actorUserId: recepAId,
        actorRole: "RECEPTIONIST",
        input: {
          treatmentCategory: "GENERAL",
          title: "Intento Recep",
          bodyText: "Recepción tampoco puede editar plantillas legales.",
        },
      })
    ).rejects.toThrow(ForbiddenError);

    // Aislamiento multi-tenant: Tenant B no puede consumir pack ni canjear Gift Card de Tenant A
    const somePackA = await prisma.clientPack.findFirstOrThrow({
      where: { tenantId: tenantAId, status: "ACTIVE" },
    });
    await expect(
      consumePackSession({
        tenantId: tenantBId,
        actorUserId: ownerBId,
        actorRole: "OWNER",
        input: { clientPackId: somePackA.id },
      })
    ).rejects.toThrow(AppError);

    const someGiftA = await prisma.giftCard.findFirstOrThrow({
      where: { tenantId: tenantAId, status: "ACTIVE" },
    });
    await expect(
      createSaleWithPayments({
        tenantId: tenantBId,
        actorUserId: ownerBId,
        actorRole: "OWNER",
        input: {
          items: [
            {
              itemType: "OTHER",
              description: "Intento cross-tenant",
              quantity: 1,
              unitListPriceCents: 100000,
            },
          ],
          payments: [
            {
              paymentMethod: "VOUCHER",
              appliedToDebtCents: 100000,
              voucherCode: someGiftA.code,
            },
          ],
        },
      })
    ).rejects.toThrow(/No se encontró ninguna Gift Card/i);

    // Desacoplamiento total: con PACKS apagado, AGENDA y BILLING operan normalmente sin errores
    const npAppt = await createAppointment({
      tenantId: tenantNoPacksId,
      actorUserId: ownerNoPacksId,
      actorRole: "OWNER",
      input: {
        clientId: clientNoPacksId,
        items: [
          {
            serviceId: serviceNoPacksId,
            professionalId: profNoPacksId,
            roomId: null,
            startAt: tenantDateTimeToUtc(
              "2026-12-25",
              "11:00",
              "America/Argentina/Buenos_Aires"
            ),
          },
        ],
      },
    });

    const npAgenda = await getReceptionAgenda({
      tenantId: tenantNoPacksId,
      tenantSlug: `estetica-nopacks-${suffix}`,
      timezone: "America/Argentina/Buenos_Aires",
      actorRole: "OWNER",
      rangeStartUtc: tenantDateTimeToUtc(
        "2026-12-25",
        "00:00",
        "America/Argentina/Buenos_Aires"
      ),
      rangeEndUtc: tenantDateTimeToUtc(
        "2026-12-26",
        "00:00",
        "America/Argentina/Buenos_Aires"
      ),
    });
    expect(npAgenda.length).toBe(1);
    expect(npAgenda[0]!.items[0]!.packBadge).toBeNull();

    const npSale = await createSaleWithPayments({
      tenantId: tenantNoPacksId,
      actorUserId: ownerNoPacksId,
      actorRole: "OWNER",
      input: {
        appointmentId: npAppt.id,
        payments: [{ paymentMethod: "TRANSFER", appliedToDebtCents: 3000000 }],
      },
    });
    expect(npSale.status).toBe("PAID");
    expect(npSale.totalCollectedCents).toBe(3000000n);
  });
});
