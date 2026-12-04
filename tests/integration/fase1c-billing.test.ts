import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "@/core/auth/password";
import { prisma } from "@/core/db/prisma";
import {
  AppError,
  ForbiddenError,
  ModuleDisabledError,
  ValidationError,
} from "@/core/errors";
import { requireModule } from "@/core/modules/guards";
import {
  confirmDeposit,
  convertDepositToCredit,
  createAppointment,
} from "@/modules/agenda/service";
import { ensureBillingAgendaHookRegistered } from "@/modules/billing/provider";
import {
  closeCashRegisterSession,
  computeCashRegisterSummary,
  createExpense,
  createManualWalletAdjustment,
  createSaleWithPayments,
  getBillingRangeReport,
  getClientWalletBalance,
  getOrCreatePaymentMethodConfigs,
  openCashRegisterSession,
  updatePaymentMethodConfig,
  voidExpense,
  voidSale,
} from "@/modules/billing/service";
import { assertCanAccessSignedStorageKey } from "@/modules/clinical-records/access";
import { tenantDateTimeToUtc } from "@/shared/lib/date";

const RUN = `f1c_${Date.now()}`;
const TZ = "America/Argentina/Buenos_Aires";
const MON_KEY = "2026-08-10"; // Lunes
const THU_KEY = "2026-08-13"; // Jueves

describe("Fase 1C — BILLING (Caja, Cobros Combinados, Descuentos/Recargos, Saldo a Favor, Gastos y RBAC)", () => {
  let tenantAId = "";
  let tenantBId = "";

  let ownerAId = "";
  let recepAId = "";
  let proAId = "";
  let ownerBId = "";

  let profAId = "";
  let roomAId = "";
  let svc1Id = "";
  let svc2Id = "";
  let clientAId = "";

  let profBId = "";
  let roomBId = "";
  let svcBId = "";
  let clientBId = "";

  beforeAll(async () => {
    ensureBillingAgendaHookRegistered();
    const pw = await hashPassword("TestPass123!");

    const [tA, tB] = await Promise.all([
      prisma.tenant.create({
        data: { name: "Estética 1C A", slug: `estetica-1c-a-${RUN}`, timezone: TZ, currency: "ARS" },
      }),
      prisma.tenant.create({
        data: { name: "Estética 1C B", slug: `estetica-1c-b-${RUN}`, timezone: TZ, currency: "ARS" },
      }),
    ]);
    tenantAId = tA.id;
    tenantBId = tB.id;

    // Tenant A con BILLING activo; Tenant B con BILLING apagado
    await prisma.tenantModule.createMany({
      data: [
        { tenantId: tenantAId, moduleKey: "CATALOG", enabled: true },
        { tenantId: tenantAId, moduleKey: "CLIENTS", enabled: true },
        { tenantId: tenantAId, moduleKey: "AGENDA", enabled: true },
        { tenantId: tenantAId, moduleKey: "BILLING", enabled: true },
        { tenantId: tenantBId, moduleKey: "CATALOG", enabled: true },
        { tenantId: tenantBId, moduleKey: "CLIENTS", enabled: true },
        { tenantId: tenantBId, moduleKey: "AGENDA", enabled: true },
        { tenantId: tenantBId, moduleKey: "BILLING", enabled: false },
      ],
    });

    const [uOwnerA, uRecepA, uProA, uOwnerB] = await Promise.all([
      prisma.user.create({ data: { email: `ownerA_${RUN}@t.local`, name: "Owner A", passwordHash: pw } }),
      prisma.user.create({ data: { email: `recepA_${RUN}@t.local`, name: "Recep A", passwordHash: pw } }),
      prisma.user.create({ data: { email: `proA_${RUN}@t.local`, name: "Pro A", passwordHash: pw } }),
      prisma.user.create({ data: { email: `ownerB_${RUN}@t.local`, name: "Owner B", passwordHash: pw } }),
    ]);
    ownerAId = uOwnerA.id;
    recepAId = uRecepA.id;
    proAId = uProA.id;
    ownerBId = uOwnerB.id;

    await prisma.tenantMembership.createMany({
      data: [
        { tenantId: tenantAId, userId: ownerAId, role: "OWNER" },
        { tenantId: tenantAId, userId: recepAId, role: "RECEPTIONIST" },
        { tenantId: tenantAId, userId: proAId, role: "PROFESSIONAL" },
        { tenantId: tenantBId, userId: ownerBId, role: "OWNER" },
      ],
    });

    // Defaults de PaymentMethodConfig en Tenant A (-10% CASH, +15% CREDIT)
    await getOrCreatePaymentMethodConfigs(tenantAId);

    const [pA, rA, s1, s2, cA] = await Promise.all([
      prisma.professional.create({
        data: { tenantId: tenantAId, userId: proAId, name: "Laura", type: "STAFF" },
      }),
      prisma.room.create({ data: { tenantId: tenantAId, name: "Cabina 1", category: "FACIAL" } }),
      prisma.service.create({
        data: {
          tenantId: tenantAId,
          name: "Limpieza facial",
          category: "Facial",
          durationMin: 50,
          priceCents: 3000000n, // $30.000
          depositType: "FIXED",
          depositFixedCents: 1000000n, // $10.000
        },
      }),
      prisma.service.create({
        data: {
          tenantId: tenantAId,
          name: "Perfilado cejas",
          category: "Cejas",
          durationMin: 30,
          priceCents: 1500000n, // $15.000
          depositType: "NONE",
        },
      }),
      prisma.client.create({
        data: { tenantId: tenantAId, firstName: "Camila", lastName: "Cobro", phone: "+5491111111111" },
      }),
    ]);
    profAId = pA.id;
    roomAId = rA.id;
    svc1Id = s1.id;
    svc2Id = s2.id;
    clientAId = cA.id;

    const [pB, rB, sB, cB] = await Promise.all([
      prisma.professional.create({ data: { tenantId: tenantBId, name: "Pro B", type: "STAFF" } }),
      prisma.room.create({ data: { tenantId: tenantBId, name: "Cabina B", category: "FACIAL" } }),
      prisma.service.create({
        data: {
          tenantId: tenantBId,
          name: "Servicio B",
          category: "Facial",
          durationMin: 45,
          priceCents: 2000000n,
          depositType: "FIXED",
          depositFixedCents: 500000n,
        },
      }),
      prisma.client.create({
        data: { tenantId: tenantBId, firstName: "Clienta", lastName: "TenantB", phone: "+5491199999999" },
      }),
    ]);
    profBId = pB.id;
    roomBId = rB.id;
    svcBId = sB.id;
    clientBId = cB.id;

    const scheds = [];
    for (let d = 1; d <= 6; d++) {
      scheds.push(
        { tenantId: tenantAId, professionalId: profAId, dayOfWeek: d, startTime: "09:00", endTime: "20:00" },
        { tenantId: tenantBId, professionalId: profBId, dayOfWeek: d, startTime: "09:00", endTime: "20:00" }
      );
    }
    await prisma.professionalSchedule.createMany({ data: scheds });
  });

  afterAll(async () => {
    const tenantIds = [tenantAId, tenantBId].filter(Boolean);
    const userIds = [ownerAId, recepAId, proAId, ownerBId].filter(Boolean);

    await prisma.auditLog.deleteMany({
      where: { OR: [{ tenantId: { in: tenantIds } }, { userId: { in: userIds } }] },
    });
    await prisma.sale.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await prisma.appointment.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  // 1. Cobro combinado completo + no duplicar seña previa en caja de hoy
  it("1) cobro combinado (visita encadenada + seña previa lunes + producto + Efectivo -10% + MP QR 0%) no duplica seña en caja del jueves", async () => {
    // LUNES: abrir caja lunes, agendar visita encadenada del jueves ($30k + $15k = $45k) y cobrar seña $10k por transferencia
    const mondayCash = await openCashRegisterSession({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: { openingCashCents: 0 },
    });

    const appt = await createAppointment({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: clientAId,
        items: [
          {
            serviceId: svc1Id, // $30.000
            professionalId: profAId,
            roomId: roomAId,
            startAt: tenantDateTimeToUtc(THU_KEY, "10:00", TZ),
          },
          {
            serviceId: svc2Id, // $15.000
            professionalId: profAId,
            roomId: roomAId,
            startAt: tenantDateTimeToUtc(THU_KEY, "10:50", TZ),
          },
        ],
      },
    });

    await confirmDeposit({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      paidAt: tenantDateTimeToUtc(MON_KEY, "11:00", TZ),
      input: {
        appointmentId: appt.id,
        paidDepositCents: 1000000, // $10.000
        paymentMethod: "TRANSFER",
        reference: "TRF-LUNES",
      },
    });

    const mondaySummary = await computeCashRegisterSummary(
      tenantAId,
      mondayCash.id
    );
    expect(mondaySummary.byPaymentMethod.TRANSFER).toBe(1000000);
    expect(mondaySummary.byConcept.depositsReceivedCents).toBe(1000000);

    await closeCashRegisterSession({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: { sessionId: mondayCash.id, countedCashCents: 0 },
    });

    // JUEVES: abrir caja jueves y cobrar visita ($45.000) + producto crema ($15.000) = $60.000 neto
    // Seña aplicada: $10.000 -> saldo a cubrir: $50.000
    // Pago combinado: $20.000 en Efectivo (-10% => cobra $18.000) + $30.000 en MP QR (0% => cobra $30.000)
    // Total real que entra el jueves: $48.000 (NO $58.000!)
    const thursdayCash = await openCashRegisterSession({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: { openingCashCents: 1000000 }, // $10.000 cambio inicial
    });

    const sale = await createSaleWithPayments({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      paidAt: tenantDateTimeToUtc(THU_KEY, "11:30", TZ),
      input: {
        appointmentId: appt.id,
        items: [
          {
            itemType: "PRODUCT",
            description: "Crema hidratante FPS 50",
            quantity: 1,
            unitListPriceCents: 1500000, // $15.000
          },
        ],
        payments: [
          { paymentMethod: "CASH", appliedToDebtCents: 2000000 }, // -$2.000 => $18.000 real
          { paymentMethod: "MERCADO_PAGO_QR", appliedToDebtCents: 3000000 }, // $30.000 real
        ],
      },
    });

    expect(sale.status).toBe("PAID");
    expect(sale.netSubtotalCents).toBe(6000000n);
    expect(sale.appliedDepositCents).toBe(1000000n);
    expect(sale.totalPaidAppliedCents).toBe(5000000n);
    expect(sale.totalCollectedCents).toBe(4800000n); // $18k + $30k
    expect(sale.balanceDueCents).toBe(0n);

    const updatedAppt = await prisma.appointment.findUniqueOrThrow({
      where: { id: appt.id },
    });
    expect(updatedAppt.depositStatus).toBe("APPLIED");

    // Verificar que la caja del JUEVES suma SOLO $48.000 ($18k efectivo + $30k MP QR) y $0 de seña del lunes
    const thursdaySummary = await computeCashRegisterSummary(
      tenantAId,
      thursdayCash.id
    );
    expect(thursdaySummary.totalRealCollectedCents).toBe(4800000);
    expect(thursdaySummary.byPaymentMethod.CASH).toBe(1800000);
    expect(thursdaySummary.byPaymentMethod.MERCADO_PAGO_QR).toBe(3000000);
    expect(thursdaySummary.byPaymentMethod.TRANSFER).toBe(0);
    expect(thursdaySummary.byConcept.depositsReceivedCents).toBe(0);
    expect(
      thursdaySummary.byConcept.servicesCents +
        thursdaySummary.byConcept.productsCents
    ).toBe(4800000);

    await closeCashRegisterSession({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        sessionId: thursdayCash.id,
        countedCashCents: 2800000, // $10k inicial + $18k efectivo
      },
    });
  });

  // 2. Recargo tarjeta de crédito (+15%) exacto en centavos
  it("2) aplica recargo exacto de +15% en tarjeta de crédito y lo refleja en caja", async () => {
    const cash = await openCashRegisterSession({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: { openingCashCents: 0 },
    });

    const sale = await createSaleWithPayments({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        items: [
          {
            itemType: "PRODUCT",
            description: "Serum Vitamina C",
            quantity: 1,
            unitListPriceCents: 2000000, // $20.000
          },
        ],
        payments: [{ paymentMethod: "CREDIT", appliedToDebtCents: 2000000 }],
      },
    });

    expect(sale.status).toBe("PAID");
    expect(sale.payments[0]?.adjustmentBps).toBe(1500);
    expect(sale.payments[0]?.adjustmentCents).toBe(300000n); // +$3.000
    expect(sale.payments[0]?.collectedAmountCents).toBe(2300000n); // $23.000
    expect(sale.totalCollectedCents).toBe(2300000n);

    const summary = await computeCashRegisterSummary(tenantAId, cash.id);
    expect(summary.byPaymentMethod.CREDIT).toBe(2300000);
    expect(summary.totalRealCollectedCents).toBe(2300000);

    await closeCashRegisterSession({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: { sessionId: cash.id, countedCashCents: 0 },
    });
  });

  // 3. Integración AGENDA -> BILLING (idempotencia depósito + excepción OWNER saldo a favor + consumo + rechazo por exceso)
  it("3) confirmDeposit y convertDepositToCredit integran idempotentemente con BILLING y la clienta consume saldo a favor", async () => {
    const cash = await openCashRegisterSession({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: { openingCashCents: 0 },
    });

    const appt = await createAppointment({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: clientAId,
        items: [
          {
            serviceId: svc1Id,
            professionalId: profAId,
            roomId: roomAId,
            startAt: tenantDateTimeToUtc(THU_KEY, "15:00", TZ),
          },
        ],
      },
    });

    // Confirmar seña dos veces -> Payment(DEPOSIT) idempotente (solo 1 fila)
    await confirmDeposit({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        appointmentId: appt.id,
        paidDepositCents: 1000000,
        paymentMethod: "TRANSFER",
      },
    });
    await confirmDeposit({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        appointmentId: appt.id,
        paidDepositCents: 1000000,
        paymentMethod: "TRANSFER",
      },
    });

    const depositPayments = await prisma.payment.findMany({
      where: { tenantId: tenantAId, appointmentId: appt.id, kind: "DEPOSIT" },
    });
    expect(depositPayments).toHaveLength(1);
    expect(depositPayments[0]?.cashRegisterSessionId).toBe(cash.id);

    // Excepción OWNER: convertir seña a saldo a favor -> acredita +$10.000
    await convertDepositToCredit({
      tenantId: tenantAId,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: { appointmentId: appt.id, reason: "Excepción médica acreditada" },
    });

    expect(await getClientWalletBalance(tenantAId, clientAId)).toBe(1000000n);

    // Intentar usar $12.000 (> saldo $10.000) -> rechazado
    await expect(
      createSaleWithPayments({
        tenantId: tenantAId,
        actorUserId: recepAId,
        actorRole: "RECEPTIONIST",
        input: {
          clientId: clientAId,
          items: [
            {
              itemType: "PRODUCT",
              description: "Protector solar",
              quantity: 1,
              unitListPriceCents: 1500000,
            },
          ],
          payments: [
            { paymentMethod: "CLIENT_CREDIT", appliedToDebtCents: 1200000 },
          ],
        },
      })
    ).rejects.toThrow(ValidationError);

    // Usar $10.000 de saldo a favor + $5.000 transferencia -> OK, saldo queda en $0 y CLIENT_CREDIT no infla dinero real
    const saleWithCredit = await createSaleWithPayments({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: clientAId,
        items: [
          {
            itemType: "PRODUCT",
            description: "Protector solar",
            quantity: 1,
            unitListPriceCents: 1500000,
          },
        ],
        payments: [
          { paymentMethod: "CLIENT_CREDIT", appliedToDebtCents: 1000000 },
          { paymentMethod: "TRANSFER", appliedToDebtCents: 500000 },
        ],
      },
    });
    expect(saleWithCredit.status).toBe("PAID");
    expect(saleWithCredit.totalPaidAppliedCents).toBe(1500000n);
    expect(saleWithCredit.totalCollectedCents).toBe(500000n);
    expect(await getClientWalletBalance(tenantAId, clientAId)).toBe(0n);

    const sum = await computeCashRegisterSummary(tenantAId, cash.id);
    expect(sum.clientCreditRedeemedCents).toBe(1000000);
    // Real ingresado en esta caja: $10k de seña + $5k de transferencia = $15k (NO $25k)
    expect(sum.totalRealCollectedCents).toBe(1500000);

    await closeCashRegisterSession({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: { sessionId: cash.id, countedCashCents: 0 },
    });
  });

  // 4. Cierre de caja diario + gastos chicos + bloqueo doble caja abierta
  it("4) cierre de caja calcula expectedCashCents, cashDifferenceCents, desgloses y bloquea doble caja abierta", async () => {
    const cash = await openCashRegisterSession({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: { openingCashCents: 2000000 }, // $20.000 inicial
    });

    // Bloquea abrir una segunda caja simultánea
    await expect(
      openCashRegisterSession({
        tenantId: tenantAId,
        actorUserId: ownerAId,
        actorRole: "OWNER",
        input: { openingCashCents: 500000 },
      })
    ).rejects.toThrow(AppError);

    // Venta en efectivo: $10.000 con -10% => $9.000 efectivo real
    await createSaleWithPayments({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        items: [
          {
            itemType: "PRODUCT",
            description: "Agua micelar",
            quantity: 1,
            unitListPriceCents: 1000000,
          },
        ],
        payments: [{ paymentMethod: "CASH", appliedToDebtCents: 1000000 }],
      },
    });

    // Gasto en efectivo: $4.000
    await createExpense({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        category: "COFFEE_SNACKS",
        description: "Café recepción",
        amountCents: 400000,
        paymentMethod: "CASH",
      },
    });

    // Esperado en cajón: $20.000 + $9.000 - $4.000 = $25.000
    // Contado: $24.500 -> diferencia: -$500 (faltante)
    const closed = await closeCashRegisterSession({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        sessionId: cash.id,
        countedCashCents: 2450000,
        closingNotes: "Faltante $500 por cambio",
      },
    });

    expect(closed.session.status).toBe("CLOSED");
    expect(closed.session.expectedCashCents).toBe(2500000n);
    expect(closed.session.countedCashCents).toBe(2450000n);
    expect(closed.session.cashDifferenceCents).toBe(-50000n);
    expect(closed.summary.expensesByCategory.COFFEE_SNACKS).toBe(400000);
  });

  // 5. Seguridad, roles y aislamiento multi-tenant
  it("5) PROFESSIONAL recibe 403 en todo BILLING y expenses/; RECEPTIONIST recibe 403 en anulaciones/config/reportes; aislamiento multi-tenant", async () => {
    // PROFESSIONAL bloqueado en todo BILLING
    await expect(
      openCashRegisterSession({
        tenantId: tenantAId,
        actorUserId: proAId,
        actorRole: "PROFESSIONAL",
        input: { openingCashCents: 0 },
      })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      createSaleWithPayments({
        tenantId: tenantAId,
        actorUserId: proAId,
        actorRole: "PROFESSIONAL",
        input: {
          items: [{ itemType: "OTHER", description: "X", quantity: 1, unitListPriceCents: 1000 }],
          payments: [],
        },
      })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      createExpense({
        tenantId: tenantAId,
        actorUserId: proAId,
        actorRole: "PROFESSIONAL",
        input: { category: "OTHER", description: "X", amountCents: 1000, paymentMethod: "CASH" },
      })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      assertCanAccessSignedStorageKey({
        auth: { userId: proAId, role: "PROFESSIONAL" },
        tenantId: tenantAId,
        key: `tenants/${tenantAId}/expenses/ticket.jpg`,
      })
    ).rejects.toThrow(ForbiddenError);

    // RECEPTIONIST bloqueado en OWNER-only
    const sale = await createSaleWithPayments({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        items: [{ itemType: "OTHER", description: "Venta test", quantity: 1, unitListPriceCents: 100000 }],
        payments: [{ paymentMethod: "TRANSFER", appliedToDebtCents: 100000 }],
      },
    });
    const expense = await createExpense({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: { category: "OTHER", description: "Gasto test", amountCents: 50000, paymentMethod: "CASH" },
    });

    await expect(
      voidSale({
        tenantId: tenantAId,
        saleId: sale.id,
        actorUserId: recepAId,
        actorRole: "RECEPTIONIST",
        reason: "Intento recepción",
      })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      voidExpense({
        tenantId: tenantAId,
        expenseId: expense.id,
        actorUserId: recepAId,
        actorRole: "RECEPTIONIST",
        reason: "Intento recepción",
      })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      updatePaymentMethodConfig({
        tenantId: tenantAId,
        actorUserId: recepAId,
        actorRole: "RECEPTIONIST",
        input: {
          code: "CASH",
          label: "Efectivo",
          defaultAdjustmentBps: -500,
          allowManualAdjustmentOverride: true,
          isActive: true,
        },
      })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      createManualWalletAdjustment({
        tenantId: tenantAId,
        actorUserId: recepAId,
        actorRole: "RECEPTIONIST",
        input: { clientId: clientAId, direction: "CREDIT", amountCents: 10000, reason: "Intento" },
      })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      getBillingRangeReport({
        tenantId: tenantAId,
        actorRole: "RECEPTIONIST",
        rangeStartUtc: new Date("2026-01-01T00:00:00Z"),
        rangeEndUtc: new Date("2026-12-31T00:00:00Z"),
      })
    ).rejects.toThrow(ForbiddenError);

    // Aislamiento multi-tenant: Tenant B no puede anular ventas ni ver comprobantes de Tenant A
    await expect(
      voidSale({
        tenantId: tenantBId,
        saleId: sale.id,
        actorUserId: ownerBId,
        actorRole: "OWNER",
        reason: "Intento cross-tenant",
      })
    ).rejects.toThrow();

    await expect(
      assertCanAccessSignedStorageKey({
        auth: { userId: ownerBId, role: "OWNER" },
        tenantId: tenantBId,
        key: `tenants/${tenantAId}/expenses/ticket.jpg`,
      })
    ).rejects.toThrow(ForbiddenError);

    // OWNER de Tenant A SÍ puede anular venta y gasto
    const voided = await voidSale({
      tenantId: tenantAId,
      saleId: sale.id,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      reason: "Error de carga",
    });
    expect(voided.status).toBe("VOIDED");
  });

  // 6. Desacoplamiento modular: BILLING apagado en Tenant B
  it("6) con BILLING apagado, AGENDA confirma señas y convierte excepciones sin errores y requireModule bloquea BILLING", async () => {
    await expect(requireModule(tenantBId, "BILLING")).rejects.toThrow(
      ModuleDisabledError
    );

    const apptB = await createAppointment({
      tenantId: tenantBId,
      actorUserId: ownerBId,
      actorRole: "OWNER",
      input: {
        clientId: clientBId,
        items: [
          {
            serviceId: svcBId,
            professionalId: profBId,
            roomId: roomBId,
            startAt: tenantDateTimeToUtc(MON_KEY, "10:00", TZ),
          },
        ],
      },
    });

    const paidB = await confirmDeposit({
      tenantId: tenantBId,
      actorUserId: ownerBId,
      actorRole: "OWNER",
      input: {
        appointmentId: apptB.id,
        paidDepositCents: 500000,
        paymentMethod: "TRANSFER",
      },
    });
    expect(paidB.depositStatus).toBe("PAID");

    const creditedB = await convertDepositToCredit({
      tenantId: tenantBId,
      actorUserId: ownerBId,
      actorRole: "OWNER",
      input: { appointmentId: apptB.id, reason: "Excepción sin BILLING activo" },
    });
    expect(creditedB.depositStatus).toBe("CONVERTED_TO_CREDIT");

    // Como BILLING está apagado en Tenant B, NO se generaron registros en Payment ni ClientWalletTransaction
    const [paymentsB, walletB] = await Promise.all([
      prisma.payment.count({ where: { tenantId: tenantBId } }),
      prisma.clientWalletTransaction.count({ where: { tenantId: tenantBId } }),
    ]);
    expect(paymentsB).toBe(0);
    expect(walletB).toBe(0);
  });
});
