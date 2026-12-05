import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "@/core/auth/password";
import { prisma } from "@/core/db/prisma";
import { ForbiddenError } from "@/core/errors";
import { createAppointment, updateAppointmentItemStatus } from "@/modules/agenda/service";
import { ensureBillingAgendaHookRegistered } from "@/modules/billing/provider";
import {
  createSaleWithPayments,
  openCashRegisterSession,
  updatePaymentMethodConfig,
} from "@/modules/billing/service";
import {
  approveSettlement,
  buildSettlementCsv,
  createCommissionRule,
  createSettlement,
  markSettlementPaid,
  previewCommissions,
  updateCommissionPolicy,
  voidSettlement,
} from "@/modules/commissions/service";
import { getExecutiveDashboardData } from "@/modules/dashboard/service";
import { ensurePacksProvidersRegistered } from "@/modules/packs/provider";
import {
  consumePackSession,
  createPackTemplate,
  sellClientPack,
} from "@/modules/packs/service";
import { tenantDateTimeToUtc } from "@/shared/lib/date";

const TZ = "America/Argentina/Buenos_Aires";

describe("Fase 3B — COMMISSIONS (Precedencia, Packs, Recargos, Anti-doble-liquidación, Egreso) + Dashboard Ejecutivo", () => {
  const runId = `f3b_${Date.now()}`;
  let tenantAId = "";
  let tenantBId = "";
  let tenantNoPacksId = "";

  let ownerAId = "";
  let recepAId = "";
  let profLauraUserId = "";
  let profSofiUserId = "";
  let ownerBId = "";
  let ownerNoPacksId = "";

  let profLauraId = "";
  let profSofiId = "";
  let eqLaserId = "";
  let eqRadioId = "";
  let svcLaserId = "";
  let svcRadioId = "";
  let svcCejasId = "";
  let svcLimpiezaId = "";
  let clientAId = "";

  // Tenant sin PACKS
  let noPacksProfId = "";
  let noPacksSvcId = "";
  let noPacksClientId = "";

  const createdUserIds: string[] = [];

  beforeAll(async () => {
    ensureBillingAgendaHookRegistered();
    ensurePacksProvidersRegistered();

    const pw = await hashPassword("TestFase3B123!");

    const [tA, tB, tNoPacks] = await Promise.all([
      prisma.tenant.create({
        data: {
          name: `Estética F3B A ${runId}`,
          slug: `estetica-f3b-a-${runId}`,
          timezone: TZ,
          currency: "ARS",
        },
      }),
      prisma.tenant.create({
        data: {
          name: `Estética F3B B ${runId}`,
          slug: `estetica-f3b-b-${runId}`,
          timezone: TZ,
          currency: "ARS",
        },
      }),
      prisma.tenant.create({
        data: {
          name: `Estética Sin Packs ${runId}`,
          slug: `estetica-f3b-nopacks-${runId}`,
          timezone: TZ,
          currency: "ARS",
        },
      }),
    ]);
    tenantAId = tA.id;
    tenantBId = tB.id;
    tenantNoPacksId = tNoPacks.id;

    const users = await Promise.all([
      prisma.user.create({
        data: { email: `owner-a-${runId}@test.local`, name: "Dueña A", passwordHash: pw },
      }),
      prisma.user.create({
        data: { email: `recep-a-${runId}@test.local`, name: "Recep A", passwordHash: pw },
      }),
      prisma.user.create({
        data: { email: `laura-${runId}@test.local`, name: "Laura A", passwordHash: pw },
      }),
      prisma.user.create({
        data: { email: `sofi-${runId}@test.local`, name: "Sofi A", passwordHash: pw },
      }),
      prisma.user.create({
        data: { email: `owner-b-${runId}@test.local`, name: "Dueña B", passwordHash: pw },
      }),
      prisma.user.create({
        data: { email: `owner-np-${runId}@test.local`, name: "Dueña NP", passwordHash: pw },
      }),
    ]);
    ownerAId = users[0]!.id;
    recepAId = users[1]!.id;
    profLauraUserId = users[2]!.id;
    profSofiUserId = users[3]!.id;
    ownerBId = users[4]!.id;
    ownerNoPacksId = users[5]!.id;
    createdUserIds.push(...users.map((u) => u.id));

    await prisma.tenantMembership.createMany({
      data: [
        { tenantId: tenantAId, userId: ownerAId, role: "OWNER" },
        { tenantId: tenantAId, userId: recepAId, role: "RECEPTIONIST" },
        { tenantId: tenantAId, userId: profLauraUserId, role: "PROFESSIONAL" },
        { tenantId: tenantAId, userId: profSofiUserId, role: "PROFESSIONAL" },
        { tenantId: tenantBId, userId: ownerBId, role: "OWNER" },
        { tenantId: tenantNoPacksId, userId: ownerNoPacksId, role: "OWNER" },
      ],
    });

    const allModules = [
      "CATALOG",
      "CLIENTS",
      "AGENDA",
      "CLINICAL_RECORDS",
      "PACKS",
      "BILLING",
      "COMMISSIONS",
      "INVENTORY",
      "RETENTION",
    ] as const;

    await prisma.tenantModule.createMany({
      data: [
        ...allModules.map((moduleKey) => ({
          tenantId: tenantAId,
          moduleKey,
          enabled: true,
        })),
        ...allModules.map((moduleKey) => ({
          tenantId: tenantBId,
          moduleKey,
          enabled: true,
        })),
        ...(["CATALOG", "CLIENTS", "AGENDA", "BILLING", "COMMISSIONS"] as const).map(
          (moduleKey) => ({
            tenantId: tenantNoPacksId,
            moduleKey,
            enabled: true,
          })
        ),
        { tenantId: tenantNoPacksId, moduleKey: "PACKS", enabled: false },
        { tenantId: tenantNoPacksId, moduleKey: "INVENTORY", enabled: false },
        { tenantId: tenantNoPacksId, moduleKey: "RETENTION", enabled: false },
      ],
    });

    // Profesionales Tenant A
    const [pLaura, pSofi] = await Promise.all([
      prisma.professional.create({
        data: {
          tenantId: tenantAId,
          userId: profLauraUserId,
          name: "Laura Cosmiatra",
          type: "STAFF",
        },
      }),
      prisma.professional.create({
        data: {
          tenantId: tenantAId,
          userId: profSofiUserId,
          name: "Sofi Lashista",
          type: "STAFF",
        },
      }),
    ]);
    profLauraId = pLaura.id;
    profSofiId = pSofi.id;

    await prisma.professionalSchedule.createMany({
      data: [profLauraId, profSofiId].flatMap((professionalId) =>
        [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
          tenantId: tenantAId,
          professionalId,
          dayOfWeek,
          startTime: "08:00",
          endTime: "20:00",
        }))
      ),
    });

    // Equipos y servicios Tenant A
    const [eqL, eqR] = await Promise.all([
      prisma.equipment.create({
        data: { tenantId: tenantAId, name: "Láser Soprano", ownershipType: "OWNED" },
      }),
      prisma.equipment.create({
        data: { tenantId: tenantAId, name: "Radiofrecuencia", ownershipType: "OWNED" },
      }),
    ]);
    eqLaserId = eqL.id;
    eqRadioId = eqR.id;

    const [sLaser, sRadio, sCejas, sLimp, cA] = await Promise.all([
      prisma.service.create({
        data: {
          tenantId: tenantAId,
          name: "Depilación Láser",
          category: "APARATOLOGIA",
          durationMin: 30,
          priceCents: 3000000n, // $30.000 lista (pack prorrateado será $20.000)
        },
      }),
      prisma.service.create({
        data: {
          tenantId: tenantAId,
          name: "Radiofrecuencia Facial",
          category: "APARATOLOGIA",
          durationMin: 40,
          priceCents: 2500000n,
        },
      }),
      prisma.service.create({
        data: {
          tenantId: tenantAId,
          name: "Perfilado de Cejas",
          category: "MIRADA",
          durationMin: 30,
          priceCents: 1500000n,
        },
      }),
      prisma.service.create({
        data: {
          tenantId: tenantAId,
          name: "Limpieza Facial",
          category: "FACIAL",
          durationMin: 45,
          priceCents: 4000000n, // $40.000
        },
      }),
      prisma.client.create({
        data: {
          tenantId: tenantAId,
          firstName: "Camila",
          lastName: "Comision",
          phone: "1155558001",
        },
      }),
    ]);
    svcLaserId = sLaser.id;
    svcRadioId = sRadio.id;
    svcCejasId = sCejas.id;
    svcLimpiezaId = sLimp.id;
    clientAId = cA.id;

    await prisma.serviceEquipment.createMany({
      data: [
        { tenantId: tenantAId, serviceId: svcLaserId, equipmentId: eqLaserId },
        { tenantId: tenantAId, serviceId: svcRadioId, equipmentId: eqRadioId },
      ],
    });

    await openCashRegisterSession({
      tenantId: tenantAId,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: { openingCashCents: 1000000 },
    });

    await updatePaymentMethodConfig({
      tenantId: tenantAId,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: {
        code: "CREDIT",
        label: "Crédito",
        defaultAdjustmentBps: 1500, // +15% recargo
        allowManualAdjustmentOverride: true,
        countsAsCashDrawer: false,
        isActive: true,
      },
    });

    // Fixtures Tenant sin PACKS
    const npProf = await prisma.professional.create({
      data: {
        tenantId: tenantNoPacksId,
        name: "Ana SinPacks",
        type: "STAFF",
      },
    });
    noPacksProfId = npProf.id;
    await prisma.professionalSchedule.createMany({
      data: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        tenantId: tenantNoPacksId,
        professionalId: noPacksProfId,
        dayOfWeek,
        startTime: "08:00",
        endTime: "20:00",
      })),
    });
    const [npSvc, npCli] = await Promise.all([
      prisma.service.create({
        data: {
          tenantId: tenantNoPacksId,
          name: "Masaje Descontracturante",
          category: "CORPORAL",
          durationMin: 45,
          priceCents: 2000000n,
        },
      }),
      prisma.client.create({
        data: {
          tenantId: tenantNoPacksId,
          firstName: "Lucia",
          lastName: "NoPacks",
          phone: "1155558099",
        },
      }),
    ]);
    noPacksSvcId = npSvc.id;
    noPacksClientId = npCli.id;
    await openCashRegisterSession({
      tenantId: tenantNoPacksId,
      actorUserId: ownerNoPacksId,
      actorRole: "OWNER",
      input: { openingCashCents: 500000 },
    });
  });

  afterAll(async () => {
    await prisma.tenant.deleteMany({
      where: { id: { in: [tenantAId, tenantBId, tenantNoPacksId].filter(Boolean) } },
    });
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  it("1) Precedencia de reglas y aparatología en integración real (prof+svc > prof+scope > global+svc > global+scope > default)", async () => {
    await updateCommissionPolicy({
      tenantId: tenantAId,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: {
        defaultServiceBps: 3000,
        defaultEquipmentServiceBps: 2000,
        defaultProductSaleBps: 1000,
        packSaleCommissionEnabled: true,
        defaultPackSaleBps: 500,
        deductCashDiscountFromBase: false,
      },
    });

    // Reglas en varios niveles de precedencia
    await createCommissionRule({
      tenantId: tenantAId,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: {
        professionalId: profSofiId,
        serviceId: svcCejasId,
        scope: "SERVICE",
        rateBps: 3500, // Nivel 1: Sofi + Cejas = 35%
      },
    });
    await createCommissionRule({
      tenantId: tenantAId,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: {
        professionalId: null,
        serviceId: svcLaserId,
        scope: "SERVICE_WITH_EQUIPMENT",
        rateBps: 1500, // Nivel 3: Global + Láser = 15%
      },
    });

    // 3 turnos completados y facturados el 2026-10-05:
    // - Sofi hace Perfilado Cejas ($15.000) -> 35% = $5.250
    // - Laura hace Radiofrecuencia (equipo, sin regla específica) ($25.000) -> Default aparatología 20% = $5.000
    // - Laura hace Limpieza Facial (sin equipo, sin regla) ($40.000) -> Default estándar 30% = $12.000
    const d = "2026-10-05";
    const appt1 = await createAppointment({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: clientAId,
        items: [
          {
            serviceId: svcCejasId,
            professionalId: profSofiId,
            roomId: null,
            startAt: tenantDateTimeToUtc(d, "10:00", TZ),
          },
          {
            serviceId: svcRadioId,
            professionalId: profLauraId,
            roomId: null,
            startAt: tenantDateTimeToUtc(d, "10:30", TZ),
          },
          {
            serviceId: svcLimpiezaId,
            professionalId: profLauraId,
            roomId: null,
            startAt: tenantDateTimeToUtc(d, "11:15", TZ),
          },
        ],
      },
    });

    await createSaleWithPayments({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        appointmentId: appt1.id,
        items: [],
        payments: [
          {
            paymentMethod: "TRANSFER",
            appliedToDebtCents: 8000000, // $15k + $25k + $40k
          },
        ],
        markAppointmentCompleted: true,
      },
    });

    const prev = await previewCommissions({
      tenantId: tenantAId,
      timezone: TZ,
      actorRole: "OWNER",
      input: { fromDate: d, toDate: d },
    });

    const sofiBucket = prev.professionals.find((p) => p.professionalId === profSofiId)!;
    const lauraBucket = prev.professionals.find((p) => p.professionalId === profLauraId)!;

    expect(sofiBucket.commissionSubtotalCents).toBe(525000); // $5.250 (35%)
    expect(sofiBucket.items[0]!.appliedRateBps).toBe(3500);

    const radioLine = lauraBucket.items.find((i) => i.description === "Radiofrecuencia Facial")!;
    const limpLine = lauraBucket.items.find((i) => i.description === "Limpieza Facial")!;
    expect(radioLine.usesEquipment).toBe(true);
    expect(radioLine.appliedRateBps).toBe(2000); // Default aparatología
    expect(radioLine.commissionCents).toBe(500000); // $5.000

    expect(limpLine.usesEquipment).toBe(false);
    expect(limpLine.appliedRateBps).toBe(3000); // Default estándar
    expect(limpLine.commissionCents).toBe(1200000); // $12.000
    expect(lauraBucket.commissionSubtotalCents).toBe(1700000);
  });

  it("2) Packs por ejecución real vs. venta: Sofi vende pack $120.000 (5% = $6.000), Laura ejecuta sesión 1 Láser (15% sobre $20.000 prorrateados = $3.000, nunca sobre $120.000 ni lista)", async () => {
    const tpl = await createPackTemplate({
      tenantId: tenantAId,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: {
        name: "Pack 6 Depilación Láser F3B",
        serviceId: svcLaserId,
        totalSessions: 6,
        priceCents: 12000000, // $120.000
        validityDays: 180,
      },
    });

    const packDate = "2026-10-12";
    const soldAt = tenantDateTimeToUtc(packDate, "11:00", TZ);

    const { clientPack: pack } = await sellClientPack({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: clientAId,
        packTemplateId: tpl.id,
        serviceId: svcLaserId,
        name: tpl.name,
        totalSessions: 6,
        agreedTotalCents: 12000000,
        soldByProfessionalId: profSofiId,
        payments: [{ paymentMethod: "TRANSFER", appliedToDebtCents: 12000000 }],
      },
    });

    // Fijamos purchasedAt en 2026-10-12 para aislar el rango del test
    await prisma.clientPack.update({
      where: { id: pack.id },
      data: { purchasedAt: soldAt },
    });

    // Laura ejecuta sesión 1 del pack en 2026-10-12
    const { consumption } = await consumePackSession({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientPackId: pack.id,
        performedByProfessionalId: profLauraId,
      },
    });
    await prisma.packSessionConsumption.update({
      where: { id: consumption.id },
      data: { consumedAt: tenantDateTimeToUtc(packDate, "15:00", TZ) },
    });

    const prev = await previewCommissions({
      tenantId: tenantAId,
      timezone: TZ,
      actorRole: "OWNER",
      input: { fromDate: packDate, toDate: packDate },
    });

    const sofiBucket = prev.professionals.find((p) => p.professionalId === profSofiId)!;
    const packSaleLine = sofiBucket.items.find((i) => i.sourceType === "PACK_SALE")!;
    expect(packSaleLine).toBeDefined();
    expect(packSaleLine.baseAmountCents).toBe(12000000);
    expect(packSaleLine.appliedRateBps).toBe(500); // 5%
    expect(packSaleLine.commissionCents).toBe(600000); // $6.000

    const lauraBucket = prev.professionals.find((p) => p.professionalId === profLauraId)!;
    const packSessionLine = lauraBucket.items.find(
      (i) => i.sourceType === "PACK_SESSION"
    )!;
    expect(packSessionLine).toBeDefined();
    expect(packSessionLine.usesEquipment).toBe(true);
    // Prorrateado real: $120.000 / 6 = $20.000 (NUNCA $120.000 ni $30.000 de lista)
    expect(packSessionLine.baseAmountCents).toBe(2000000);
    // Regla global Láser (15%) creada en test 1 => $3.000
    expect(packSessionLine.appliedRateBps).toBe(1500);
    expect(packSessionLine.commissionCents).toBe(300000);
  });

  it("3) Sesión suelta + producto + tarjeta de crédito (+15%): el recargo financiero NO infla la comisión y PRODUCT_SALE acredita a la vendedora", async () => {
    const d = "2026-10-19";
    const appt = await createAppointment({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: clientAId,
        items: [
          {
            serviceId: svcLimpiezaId, // $40.000
            professionalId: profLauraId,
            roomId: null,
            startAt: tenantDateTimeToUtc(d, "14:00", TZ),
          },
        ],
      },
    });

    const sale = await createSaleWithPayments({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        appointmentId: appt.id,
        items: [
          {
            itemType: "PRODUCT",
            professionalId: profSofiId,
            description: "Serum Hialurónico 30ml",
            quantity: 1,
            unitListPriceCents: 3000000, // $30.000
          },
        ],
        payments: [
          {
            paymentMethod: "CREDIT", // +15% recargo financiero => cobra $80.500 sobre $70.000
            appliedToDebtCents: 7000000,
          },
        ],
        markAppointmentCompleted: true,
      },
    });

    // Ubicar createdAt de la venta en el día del test
    await prisma.sale.update({
      where: { id: sale.id },
      data: { createdAt: tenantDateTimeToUtc(d, "15:00", TZ) },
    });

    // Confirmar que la venta efectivamente cobró +15% ($80.500)
    expect(sale.totalCollectedCents).toBe(8050000n);

    const prev = await previewCommissions({
      tenantId: tenantAId,
      timezone: TZ,
      actorRole: "OWNER",
      input: { fromDate: d, toDate: d },
    });

    // Laura: comisión sobre $40.000 netos (NO $46.000 con recargo!) => 30% = $12.000
    const lauraLine = prev.professionals
      .find((p) => p.professionalId === profLauraId)!
      .items.find((i) => i.sourceType === "SINGLE_SERVICE")!;
    expect(lauraLine.baseAmountCents).toBe(4000000);
    expect(lauraLine.commissionCents).toBe(1200000);

    // Sofi: venta de producto $30.000 => 10% = $3.000
    const sofiLine = prev.professionals
      .find((p) => p.professionalId === profSofiId)!
      .items.find((i) => i.sourceType === "PRODUCT_SALE")!;
    expect(sofiLine.baseAmountCents).toBe(3000000);
    expect(sofiLine.appliedRateBps).toBe(1000);
    expect(sofiLine.commissionCents).toBe(300000);
  });

  it("4) Anti-doble-liquidación + Pago con egreso en Caja + Anulación que revierte Expense y libera ítems + CSV", async () => {
    const d = "2026-10-19";

    // Liquidar a Laura en 2026-10-19 ($12.000 + bono $1.000 = $13.000)
    const settlement = await createSettlement({
      tenantId: tenantAId,
      timezone: TZ,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: {
        professionalId: profLauraId,
        fromDate: d,
        toDate: d,
        initialStatus: "DRAFT",
        manualAdjustmentCents: 100000, // +$1.000 bono
        adjustmentNotes: "Bono cumplimiento",
      },
    });
    expect(settlement.status).toBe("DRAFT");
    expect(settlement.commissionSubtotalCents).toBe(1200000n);
    expect(settlement.totalPayableCents).toBe(1300000n);

    // Previsualización inmediata YA NO incluye a Laura en 2026-10-19
    const prevAfterSettle = await previewCommissions({
      tenantId: tenantAId,
      timezone: TZ,
      actorRole: "OWNER",
      input: { fromDate: d, toDate: d, professionalId: profLauraId },
    });
    expect(prevAfterSettle.totalItemsCount).toBe(0);

    // Intentar volver a liquidar el mismo período falla (anti-doble-liquidación)
    await expect(
      createSettlement({
        tenantId: tenantAId,
        timezone: TZ,
        actorUserId: ownerAId,
        actorRole: "OWNER",
        input: {
          professionalId: profLauraId,
          fromDate: d,
          toDate: d,
        },
      })
    ).rejects.toThrow(/No hay ítems comisionables pendientes/i);

    // Aprobar y marcar PAID registrando egreso en BILLING
    await approveSettlement({
      tenantId: tenantAId,
      settlementId: settlement.id,
      actorUserId: ownerAId,
      actorRole: "OWNER",
    });

    const paid = await markSettlementPaid({
      tenantId: tenantAId,
      timezone: TZ,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: {
        settlementId: settlement.id,
        paymentMethod: "CASH",
        recordAsExpense: true,
      },
    });
    expect(paid.status).toBe("PAID");
    expect(paid.expenseId).toBeTruthy();

    const expense = await prisma.expense.findUniqueOrThrow({
      where: { id: paid.expenseId! },
    });
    expect(expense.category).toBe("OTHER");
    expect(expense.amountCents).toBe(1300000n);
    expect(expense.voidedAt).toBeNull();

    // CSV limpio exportable por OWNER
    const { csv, filename } = await buildSettlementCsv({
      tenantId: tenantAId,
      settlementId: settlement.id,
      timezone: TZ,
      currency: "ARS",
      actorRole: "OWNER",
    });
    expect(filename).toMatch(/^liquidacion-laura-cosmiatra-.*\.csv$/);
    expect(csv).toContain("Limpieza Facial");
    expect(csv).toContain("TOTAL A PAGAR");
    expect(csv).toContain("13000.00");

    // Anular liquidación: anula el Expense vinculado y libera el ítem para reliquidar
    const voided = await voidSettlement({
      tenantId: tenantAId,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: {
        settlementId: settlement.id,
        reason: "Error en monto de bono manual",
      },
    });
    expect(voided.status).toBe("VOIDED");

    const expenseAfterVoid = await prisma.expense.findUniqueOrThrow({
      where: { id: paid.expenseId! },
    });
    expect(expenseAfterVoid.voidedAt).not.toBeNull();

    const prevAfterVoid = await previewCommissions({
      tenantId: tenantAId,
      timezone: TZ,
      actorRole: "OWNER",
      input: { fromDate: d, toDate: d, professionalId: profLauraId },
    });
    expect(prevAfterVoid.totalItemsCount).toBe(1);
    expect(prevAfterVoid.totalCommissionCents).toBe(1200000);
  });

  it("5) RBAC estricto (403 RECEPTIONIST y PROFESSIONAL), aislamiento multi-tenant, COMMISSIONS sin PACKS y Dashboard modular", async () => {
    // 5A. RECEPTIONIST y PROFESSIONAL reciben ForbiddenError en todo COMMISSIONS
    for (const role of ["RECEPTIONIST", "PROFESSIONAL"] as const) {
      await expect(
        previewCommissions({
          tenantId: tenantAId,
          timezone: TZ,
          actorRole: role,
          input: { fromDate: "2026-10-01", toDate: "2026-10-31" },
        })
      ).rejects.toThrow(ForbiddenError);

      await expect(
        updateCommissionPolicy({
          tenantId: tenantAId,
          actorUserId: recepAId,
          actorRole: role,
          input: {
            defaultServiceBps: 3000,
            defaultEquipmentServiceBps: 2000,
            defaultProductSaleBps: 1000,
            packSaleCommissionEnabled: true,
            defaultPackSaleBps: 500,
            deductCashDiscountFromBase: false,
          },
        })
      ).rejects.toThrow(ForbiddenError);
    }

    // 5B. Aislamiento multi-tenant: Tenant B no ve datos ni liquidaciones de Tenant A
    const prevTenantB = await previewCommissions({
      tenantId: tenantBId,
      timezone: TZ,
      actorRole: "OWNER",
      input: { fromDate: "2026-10-01", toDate: "2026-10-31" },
    });
    expect(prevTenantB.totalItemsCount).toBe(0);

    // 5C. COMMISSIONS funciona perfecto en Tenant con PACKS desactivado
    const dNoPacks = "2026-10-22";
    const npAppt = await createAppointment({
      tenantId: tenantNoPacksId,
      actorUserId: ownerNoPacksId,
      actorRole: "OWNER",
      input: {
        clientId: noPacksClientId,
        items: [
          {
            serviceId: noPacksSvcId,
            professionalId: noPacksProfId,
            roomId: null,
            startAt: tenantDateTimeToUtc(dNoPacks, "10:00", TZ),
          },
        ],
      },
    });
    await updateAppointmentItemStatus({
      tenantId: tenantNoPacksId,
      actorUserId: ownerNoPacksId,
      actorRole: "OWNER",
      input: { appointmentItemId: npAppt.items[0]!.id, nextStatus: "COMPLETED" },
    });
    await createSaleWithPayments({
      tenantId: tenantNoPacksId,
      actorUserId: ownerNoPacksId,
      actorRole: "OWNER",
      input: {
        appointmentId: npAppt.id,
        items: [],
        payments: [{ paymentMethod: "CASH", appliedToDebtCents: 2000000 }],
        markAppointmentCompleted: true,
      },
    });

    const prevNoPacks = await previewCommissions({
      tenantId: tenantNoPacksId,
      timezone: TZ,
      actorRole: "OWNER",
      input: { fromDate: dNoPacks, toDate: dNoPacks },
    });
    expect(prevNoPacks.hasPacksModule).toBe(false);
    expect(prevNoPacks.totalItemsCount).toBe(1);
    expect(prevNoPacks.totalCommissionCents).toBe(600000); // 30% de $20.000

    // 5D. Dashboard Ejecutivo respeta módulos apagados y roles sin fallar
    const dashNoPacksOwner = await getExecutiveDashboardData({
      tenantId: tenantNoPacksId,
      timezone: TZ,
      actorRole: "OWNER",
      now: tenantDateTimeToUtc(dNoPacks, "18:00", TZ),
    });
    expect(dashNoPacksOwner.agenda).not.toBeNull();
    expect(dashNoPacksOwner.billing).not.toBeNull();
    expect(dashNoPacksOwner.commissions).not.toBeNull();
    expect(dashNoPacksOwner.commissions!.monthPendingCommissionCents).toBe(600000);
    // Módulos apagados en tenantNoPacks deben ser null
    expect(dashNoPacksOwner.packs).toBeNull();
    expect(dashNoPacksOwner.inventory).toBeNull();
    expect(dashNoPacksOwner.retention).toBeNull();
    expect(dashNoPacksOwner.clinical).toBeNull();

    // Dashboard para RECEPTIONIST en Tenant A (con 9/9 módulos activos):
    // debe ver agenda/billing/inventory/retention/packs/clinical, pero NUNCA commissions!
    const dashRecepA = await getExecutiveDashboardData({
      tenantId: tenantAId,
      timezone: TZ,
      actorRole: "RECEPTIONIST",
      now: tenantDateTimeToUtc("2026-10-19", "18:00", TZ),
    });
    expect(dashRecepA.agenda).not.toBeNull();
    expect(dashRecepA.billing).not.toBeNull();
    expect(dashRecepA.inventory).not.toBeNull();
    expect(dashRecepA.retention).not.toBeNull();
    expect(dashRecepA.packs).not.toBeNull();
    expect(dashRecepA.commissions).toBeNull();
  });
});
