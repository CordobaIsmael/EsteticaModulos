import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "@/core/auth/password";
import { prisma } from "@/core/db/prisma";
import { AppError, ForbiddenError } from "@/core/errors";
import {
  createAppointment,
  updateAppointmentItemStatus,
} from "@/modules/agenda/service";
import { ensureBillingProvidersRegistered } from "@/modules/billing/provider";
import {
  createSaleWithPayments,
  openCashRegisterSession,
  voidSale,
} from "@/modules/billing/service";
import { ensureInventoryProvidersRegistered } from "@/modules/inventory/provider";
import {
  adjustStock,
  createInventoryItem,
  getInventoryAlerts,
  getInventoryWorkspaceData,
  openCabinBulkUnit,
  recordRestock,
  upsertServiceConsumable,
} from "@/modules/inventory/service";
import {
  getBirthdayClientsRadar,
  getInactiveClientsRadar,
  getRetentionWorkspaceData,
  getTouchupClientsRadar,
  logAndBuildRetentionWhatsApp,
  updateRetentionPolicy,
} from "@/modules/retention/service";
import {
  parseDateKeyToUtcMidnight,
  tenantDateTimeToUtc,
} from "@/shared/lib/date";

describe("Fase 3A — INVENTORY (3 categorías + Kardex) y RETENTION (3 radares + WhatsApp)", () => {
  const suffix = `f3a_${Date.now()}`;
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];

  let tenantAId = "";
  let tenantBId = "";
  let tenantNoInvId = "";

  let ownerAId = "";
  let recepAId = "";
  let profAUserId = "";
  let ownerBId = "";
  let ownerNoInvId = "";

  let profAId = "";
  let svcDermapenId = "";
  let svcLimpiezaId = "";
  let clientInactiveId = "";
  let clientWithFutureId = "";
  let clientCrossYearBdayId = "";
  let clientTodayBdayId = "";

  let profNoInvId = "";
  let svcNoInvId = "";
  let clientNoInvId = "";

  const TZ = "America/Argentina/Buenos_Aires";

  beforeAll(async () => {
    ensureBillingProvidersRegistered();
    ensureInventoryProvidersRegistered();

    const pw = await hashPassword("TestPass123!");

    const [tA, tB, tNoInv] = await Promise.all([
      prisma.tenant.create({
        data: {
          name: `Estética F3A A ${suffix}`,
          slug: `estetica-f3a-a-${suffix}`,
          timezone: TZ,
          currency: "ARS",
        },
      }),
      prisma.tenant.create({
        data: {
          name: `Estética F3A B ${suffix}`,
          slug: `estetica-f3a-b-${suffix}`,
          timezone: TZ,
          currency: "ARS",
        },
      }),
      prisma.tenant.create({
        data: {
          name: `Estética Sin Inv ${suffix}`,
          slug: `estetica-noinv-${suffix}`,
          timezone: TZ,
          currency: "ARS",
        },
      }),
    ]);

    tenantAId = tA.id;
    tenantBId = tB.id;
    tenantNoInvId = tNoInv.id;
    createdTenantIds.push(tenantAId, tenantBId, tenantNoInvId);

    const [uOwnerA, uRecepA, uProfA, uOwnerB, uOwnerNoInv] = await Promise.all([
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
          email: `owner_ni_${suffix}@test.local`,
          name: "Owner NoInv",
          passwordHash: pw,
        },
      }),
    ]);

    ownerAId = uOwnerA.id;
    recepAId = uRecepA.id;
    profAUserId = uProfA.id;
    ownerBId = uOwnerB.id;
    ownerNoInvId = uOwnerNoInv.id;
    createdUserIds.push(ownerAId, recepAId, profAUserId, ownerBId, ownerNoInvId);

    await prisma.tenantMembership.createMany({
      data: [
        { tenantId: tenantAId, userId: ownerAId, role: "OWNER" },
        { tenantId: tenantAId, userId: recepAId, role: "RECEPTIONIST" },
        { tenantId: tenantAId, userId: profAUserId, role: "PROFESSIONAL" },
        { tenantId: tenantBId, userId: ownerBId, role: "OWNER" },
        { tenantId: tenantNoInvId, userId: ownerNoInvId, role: "OWNER" },
      ],
    });

    const fullModules = [
      "CATALOG",
      "CLIENTS",
      "AGENDA",
      "BILLING",
      "INVENTORY",
      "RETENTION",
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
        ...(["CATALOG", "CLIENTS", "AGENDA", "BILLING"] as const).map(
          (moduleKey) => ({
            tenantId: tenantNoInvId,
            moduleKey,
            enabled: true,
          })
        ),
        { tenantId: tenantNoInvId, moduleKey: "INVENTORY", enabled: false },
      ],
    });

    // Catálogo Tenant A
    const profA = await prisma.professional.create({
      data: {
        tenantId: tenantAId,
        userId: profAUserId,
        name: "Laura Cabina",
        type: "STAFF",
      },
    });
    profAId = profA.id;

    await prisma.professionalSchedule.createMany({
      data: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        tenantId: tenantAId,
        professionalId: profAId,
        dayOfWeek,
        startTime: "08:00",
        endTime: "20:00",
      })),
    });

    const [svcDerm, svcLimp, cInact, cFut, cBdayCross, cBdayToday] =
      await Promise.all([
        prisma.service.create({
          data: {
            tenantId: tenantAId,
            name: "Dermapen Facial",
            category: "APARATOLOGIA",
            durationMin: 45,
            priceCents: 5000000n,
            recommendedReturnDays: 30,
          },
        }),
        prisma.service.create({
          data: {
            tenantId: tenantAId,
            name: "Limpieza Profunda",
            category: "FACIAL",
            durationMin: 50,
            priceCents: 3500000n,
            recommendedReturnDays: 30,
          },
        }),
        prisma.client.create({
          data: {
            tenantId: tenantAId,
            firstName: "Valentina",
            lastName: "Inactiva",
            phone: "1155554001",
          },
        }),
        prisma.client.create({
          data: {
            tenantId: tenantAId,
            firstName: "Sofia",
            lastName: "ConTurnoFuturo",
            phone: "1155554002",
          },
        }),
        prisma.client.create({
          data: {
            tenantId: tenantAId,
            firstName: "Paula",
            lastName: "EneroTres",
            phone: "1155554003",
            birthDate: parseDateKeyToUtcMidnight("1993-01-03"),
          },
        }),
        prisma.client.create({
          data: {
            tenantId: tenantAId,
            firstName: "Julieta",
            lastName: "DicTreinta",
            phone: "1155554004",
            birthDate: parseDateKeyToUtcMidnight("1991-12-30"),
          },
        }),
      ]);

    svcDermapenId = svcDerm.id;
    svcLimpiezaId = svcLimp.id;
    clientInactiveId = cInact.id;
    clientWithFutureId = cFut.id;
    clientCrossYearBdayId = cBdayCross.id;
    clientTodayBdayId = cBdayToday.id;

    await prisma.serviceProfessional.createMany({
      data: [
        { tenantId: tenantAId, serviceId: svcDermapenId, professionalId: profAId },
        { tenantId: tenantAId, serviceId: svcLimpiezaId, professionalId: profAId },
      ],
    });

    await openCashRegisterSession({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: { openingCashCents: 500000 },
    });

    // Catálogo Tenant sin INVENTORY
    const pNI = await prisma.professional.create({
      data: { tenantId: tenantNoInvId, name: "Ana NoInv", type: "STAFF" },
    });
    profNoInvId = pNI.id;
    await prisma.professionalSchedule.createMany({
      data: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        tenantId: tenantNoInvId,
        professionalId: profNoInvId,
        dayOfWeek,
        startTime: "08:00",
        endTime: "20:00",
      })),
    });
    const [sNI, cNI] = await Promise.all([
      prisma.service.create({
        data: {
          tenantId: tenantNoInvId,
          name: "Facial Básico",
          category: "FACIAL",
          durationMin: 40,
          priceCents: 2000000n,
        },
      }),
      prisma.client.create({
        data: {
          tenantId: tenantNoInvId,
          firstName: "Elena",
          lastName: "NoInv",
          phone: "1144445555",
        },
      }),
    ]);
    svcNoInvId = sNI.id;
    clientNoInvId = cNI.id;
    await prisma.serviceProfessional.create({
      data: {
        tenantId: tenantNoInvId,
        serviceId: svcNoInvId,
        professionalId: profNoInvId,
      },
    });
    await openCashRegisterSession({
      tenantId: tenantNoInvId,
      actorUserId: ownerNoInvId,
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

  it("1) Reventa RESALE <-> BILLING: descuenta 1-a-1, guarda professionalId vendedor, rechaza sobreventa y voidSale revierte stock", async () => {
    const solar = await createInventoryItem({
      tenantId: tenantAId,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: {
        name: "Protector Solar FPS 50",
        kind: "RESALE",
        unitLabel: "Frasco",
        currentStock: 3,
        minStock: 2,
        costCents: 1500000,
        salePriceCents: 2800000,
      },
    });

    // Rechaza si pide 4 teniendo solo 3
    await expect(
      createSaleWithPayments({
        tenantId: tenantAId,
        actorUserId: recepAId,
        actorRole: "RECEPTIONIST",
        input: {
          clientId: clientInactiveId,
          items: [
            {
              itemType: "PRODUCT",
              productId: solar.id,
              professionalId: profAId,
              description: solar.name,
              quantity: 4,
              unitListPriceCents: 2800000,
            },
          ],
          payments: [{ paymentMethod: "TRANSFER", appliedToDebtCents: 11200000 }],
        },
      })
    ).rejects.toThrow(/Stock insuficiente/i);

    // Venta válida de 2 unidades con atribución de vendedora profAId
    const sale = await createSaleWithPayments({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: clientInactiveId,
        items: [
          {
            itemType: "PRODUCT",
            productId: solar.id,
            professionalId: profAId,
            description: solar.name,
            quantity: 2,
            unitListPriceCents: 2800000,
          },
        ],
        payments: [{ paymentMethod: "TRANSFER", appliedToDebtCents: 5600000 }],
      },
    });

    expect(sale.items[0]!.professionalId).toBe(profAId);

    const afterSale = await prisma.inventoryItem.findUniqueOrThrow({
      where: { id: solar.id },
    });
    expect(afterSale.currentStock).toBe(1);

    const outMov = await prisma.stockMovement.findFirst({
      where: {
        tenantId: tenantAId,
        inventoryItemId: solar.id,
        type: "SALE_OUT",
        referenceId: sale.id,
      },
    });
    expect(outMov?.quantityDelta).toBe(-2);
    expect(outMov?.stockAfter).toBe(1);

    // voidSale de OWNER devuelve automáticamente las 2 unidades (SALE_VOID_IN)
    await voidSale({
      tenantId: tenantAId,
      saleId: sale.id,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      reason: "Devolución cerrada en el día",
    });

    const afterVoid = await prisma.inventoryItem.findUniqueOrThrow({
      where: { id: solar.id },
    });
    expect(afterVoid.currentStock).toBe(3);

    const voidMov = await prisma.stockMovement.findFirst({
      where: {
        tenantId: tenantAId,
        inventoryItemId: solar.id,
        type: "SALE_VOID_IN",
        referenceId: sale.id,
      },
    });
    expect(voidMov?.quantityDelta).toBe(2);
    expect(voidMov?.stockAfter).toBe(3);
  });

  it("2) CABIN_BULK (Pasar a cabina -1 + alerta) y CABIN_UNIT <-> AGENDA (descuento automático idempotente desde cabina por PROFESSIONAL)", async () => {
    const gel = await createInventoryItem({
      tenantId: tenantAId,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: {
        name: "Gel Conductor 1L",
        kind: "CABIN_BULK",
        unitLabel: "Envase 1L",
        currentStock: 2,
        minStock: 1,
      },
    });

    // RECEPTIONIST pasa 1 envase cerrado a cabina => queda 1 (<= minStock 1 -> LOW_STOCK)
    const opened = await openCabinBulkUnit({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: { inventoryItemId: gel.id, quantity: 1 },
    });
    expect(opened.item.currentStock).toBe(1);
    expect(opened.movement.type).toBe("CABIN_OPEN_OUT");

    const alertsAfterBulk = await getInventoryAlerts({
      tenantId: tenantAId,
      actorRole: "RECEPTIONIST",
    });
    expect(
      alertsAfterBulk.cabinAlerts.some(
        (a) => a.id === gel.id && a.severity === "LOW_STOCK"
      )
    ).toBe(true);

    // Consumible unitario CABIN_UNIT vinculado a Dermapen (1 cartucho/sesión)
    const cartridge = await createInventoryItem({
      tenantId: tenantAId,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: {
        name: "Cartucho Dermapen 36 agujas",
        kind: "CABIN_UNIT",
        unitLabel: "Cartucho",
        currentStock: 1,
        minStock: 2,
      },
    });

    await upsertServiceConsumable({
      tenantId: tenantAId,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: {
        serviceId: svcDermapenId,
        inventoryItemId: cartridge.id,
        quantityPerSession: 1,
      },
    });

    const cabinClient = await prisma.client.create({
      data: {
        tenantId: tenantAId,
        firstName: "Lucia",
        lastName: "CabinaTest",
        phone: "1155554099",
      },
    });

    const appt = await createAppointment({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: cabinClient.id,
        items: [
          {
            serviceId: svcDermapenId,
            professionalId: profAId,
            roomId: null,
            startAt: tenantDateTimeToUtc("2026-12-21", "10:00", TZ),
          },
        ],
      },
    });
    const apptItemId = appt.items[0]!.id;

    // PROFESSIONAL cierra su bloque desde Mi Agenda (Cabina) => descuenta 1 cartucho automáticamente
    await updateAppointmentItemStatus({
      tenantId: tenantAId,
      actorUserId: profAUserId,
      actorRole: "PROFESSIONAL",
      input: { appointmentItemId: apptItemId, nextStatus: "COMPLETED" },
    });

    // Llamar de nuevo (idempotencia) NO descuenta 2 veces el mismo turno!
    await updateAppointmentItemStatus({
      tenantId: tenantAId,
      actorUserId: profAUserId,
      actorRole: "PROFESSIONAL",
      input: { appointmentItemId: apptItemId, nextStatus: "COMPLETED" },
    });

    const cartAfter = await prisma.inventoryItem.findUniqueOrThrow({
      where: { id: cartridge.id },
    });
    expect(cartAfter.currentStock).toBe(0);

    const consMovs = await prisma.stockMovement.findMany({
      where: {
        tenantId: tenantAId,
        inventoryItemId: cartridge.id,
        type: "SESSION_CONSUMABLE_OUT",
        referenceId: apptItemId,
      },
    });
    expect(consMovs).toHaveLength(1);

    const alertsAfterUnit = await getInventoryAlerts({
      tenantId: tenantAId,
      actorRole: "OWNER",
    });
    expect(
      alertsAfterUnit.cabinAlerts.some(
        (a) => a.id === cartridge.id && a.severity === "OUT_OF_STOCK"
      )
    ).toBe(true);
  });

  it("3) Los 3 radares de RETENTION: Inactivas (excluye turno futuro), Retoques (excluye turno futuro del servicio) y Cumpleaños con cruce de año + log WhatsApp", async () => {
    // Referencia temporal: 30 de diciembre de 2026 (prueba cruce de año hacia Ene 3!)
    const refNow = tenantDateTimeToUtc("2026-12-30", "12:00", TZ);

    // Visita completada hace 45 días para clientInactive (sin turno futuro)
    const past45Start = tenantDateTimeToUtc("2026-11-15", "10:00", TZ);
    const past45End = tenantDateTimeToUtc("2026-11-15", "10:50", TZ);
    await prisma.appointment.create({
      data: {
        tenantId: tenantAId,
        clientId: clientInactiveId,
        startsAt: past45Start,
        endsAt: past45End,
        status: "COMPLETED",
        items: {
          create: [
            {
              tenantId: tenantAId,
              sortOrder: 0,
              serviceId: svcLimpiezaId,
              professionalId: profAId,
              startAt: past45Start,
              endAt: past45End,
              itemStatus: "COMPLETED",
              listPriceCents: 3500000n,
            },
          ],
        },
      },
    });

    // Visita completada hace 50 días para clientWithFuture + turno futuro activo el 2027-01-05 (mismo servicio Limpieza)
    const past50Start = tenantDateTimeToUtc("2026-11-10", "10:00", TZ);
    const past50End = tenantDateTimeToUtc("2026-11-10", "10:50", TZ);
    const futStart = tenantDateTimeToUtc("2027-01-05", "10:00", TZ);
    const futEnd = tenantDateTimeToUtc("2027-01-05", "10:50", TZ);

    await prisma.appointment.create({
      data: {
        tenantId: tenantAId,
        clientId: clientWithFutureId,
        startsAt: past50Start,
        endsAt: past50End,
        status: "COMPLETED",
        items: {
          create: [
            {
              tenantId: tenantAId,
              sortOrder: 0,
              serviceId: svcLimpiezaId,
              professionalId: profAId,
              startAt: past50Start,
              endAt: past50End,
              itemStatus: "COMPLETED",
              listPriceCents: 3500000n,
            },
          ],
        },
      },
    });

    await prisma.appointment.create({
      data: {
        tenantId: tenantAId,
        clientId: clientWithFutureId,
        startsAt: futStart,
        endsAt: futEnd,
        status: "CONFIRMED",
        items: {
          create: [
            {
              tenantId: tenantAId,
              sortOrder: 0,
              serviceId: svcLimpiezaId,
              professionalId: profAId,
              startAt: futStart,
              endAt: futEnd,
              itemStatus: "PENDING",
              listPriceCents: 3500000n,
            },
          ],
        },
      },
    });

    // 3A. Radar Inactivas: incluye Valentina (45d) y EXCLUYE Sofia (tiene turno futuro)
    const inactive = await getInactiveClientsRadar({
      tenantId: tenantAId,
      actorRole: "RECEPTIONIST",
      timezone: TZ,
      minDays: 30,
      now: refNow,
    });
    const inactiveIds = inactive.map((r) => r.clientId);
    expect(inactiveIds).toContain(clientInactiveId);
    expect(inactiveIds).not.toContain(clientWithFutureId);

    // 3B. Radar Retoques: incluye Valentina (Limpieza cada 30d, atrasada 15d) y EXCLUYE Sofia (ya tiene turno futuro de Limpieza)
    const touchups = await getTouchupClientsRadar({
      tenantId: tenantAId,
      actorRole: "RECEPTIONIST",
      timezone: TZ,
      now: refNow,
    });
    const valentinaTouchup = touchups.find(
      (t) => t.clientId === clientInactiveId && t.serviceId === svcLimpiezaId
    );
    expect(valentinaTouchup).toBeDefined();
    expect(valentinaTouchup!.status).toBe("OVERDUE");
    expect(valentinaTouchup!.daysOverdue).toBe(15);
    expect(
      touchups.some(
        (t) => t.clientId === clientWithFutureId && t.serviceId === svcLimpiezaId
      )
    ).toBe(false);

    // 3C. Radar Cumpleaños en 2026-12-30 (lookahead 7 días):
    // Julieta (Dic 30 -> HOY primero) y Paula (Ene 3 -> cruce de año, en 4 días)
    const birthdays = await getBirthdayClientsRadar({
      tenantId: tenantAId,
      actorRole: "RECEPTIONIST",
      timezone: TZ,
      now: refNow,
    });
    expect(birthdays.length).toBeGreaterThanOrEqual(2);
    expect(birthdays[0]!.clientId).toBe(clientTodayBdayId);
    expect(birthdays[0]!.isToday).toBe(true);
    const paulaBday = birthdays.find((b) => b.clientId === clientCrossYearBdayId);
    expect(paulaBday).toBeDefined();
    expect(paulaBday!.daysUntil).toBe(4);
    expect(paulaBday!.upcomingDateKey).toBe("2027-01-03");

    // 3D. WhatsApp 1-clic + RetentionContactLog
    const wa = await logAndBuildRetentionWhatsApp({
      tenantId: tenantAId,
      actorUserId: recepAId,
      actorRole: "RECEPTIONIST",
      now: refNow,
      input: {
        clientId: clientCrossYearBdayId,
        campaignType: "BIRTHDAY",
      },
    });
    expect(wa.url).toContain("https://wa.me/5491155554003");
    expect(wa.recentContactWarning).toBeNull();

    const savedLog = await prisma.retentionContactLog.findUnique({
      where: { id: wa.logId },
    });
    expect(savedLog).not.toBeNull();
    expect(savedLog!.campaignType).toBe("BIRTHDAY");
  });

  it("4) RBAC estricto, aislamiento multi-tenant y desacoplamiento total cuando INVENTORY está apagado", async () => {
    // PROFESSIONAL recibe 403 en todo INVENTORY y RETENTION
    await expect(
      getInventoryWorkspaceData({
        tenantId: tenantAId,
        actorRole: "PROFESSIONAL",
      })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      getRetentionWorkspaceData({
        tenantId: tenantAId,
        timezone: TZ,
        actorRole: "PROFESSIONAL",
      })
    ).rejects.toThrow(ForbiddenError);

    // RECEPTIONIST recibe 403 en CRUD de ítems, costos en restock, adjustStock, ServiceConsumable y TenantRetentionPolicy
    await expect(
      createInventoryItem({
        tenantId: tenantAId,
        actorUserId: recepAId,
        actorRole: "RECEPTIONIST",
        input: {
          name: "Intento Recep",
          kind: "CABIN_BULK",
        },
      })
    ).rejects.toThrow(ForbiddenError);

    const anyItemA = await prisma.inventoryItem.findFirstOrThrow({
      where: { tenantId: tenantAId },
    });

    await expect(
      recordRestock({
        tenantId: tenantAId,
        actorUserId: recepAId,
        actorRole: "RECEPTIONIST",
        input: {
          inventoryItemId: anyItemA.id,
          quantity: 2,
          unitCostCents: 99900,
        },
      })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      adjustStock({
        tenantId: tenantAId,
        actorUserId: recepAId,
        actorRole: "RECEPTIONIST",
        input: {
          inventoryItemId: anyItemA.id,
          quantityDelta: -1,
          reason: "Intento de recepción",
        },
      })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      updateRetentionPolicy({
        tenantId: tenantAId,
        actorUserId: recepAId,
        actorRole: "RECEPTIONIST",
        input: {
          inactiveWarningDays: 30,
          inactiveCriticalDays: 60,
          touchupLeadDays: 5,
          birthdayLookaheadDays: 7,
          whatsappInactiveTemplate: "Plantilla modificada por recepción.",
          whatsappTouchupTemplate: "Plantilla modificada por recepción.",
          whatsappBirthdayTemplate: "Plantilla modificada por recepción.",
        },
      })
    ).rejects.toThrow(ForbiddenError);

    // Aislamiento multi-tenant: Tenant B no puede reponer ni tocar ítems de Tenant A
    await expect(
      recordRestock({
        tenantId: tenantBId,
        actorUserId: ownerBId,
        actorRole: "OWNER",
        input: { inventoryItemId: anyItemA.id, quantity: 1 },
      })
    ).rejects.toThrow(AppError);

    // Desacoplamiento: con INVENTORY apagado, BILLING y AGENDA operan sin errores
    const niAppt = await createAppointment({
      tenantId: tenantNoInvId,
      actorUserId: ownerNoInvId,
      actorRole: "OWNER",
      input: {
        clientId: clientNoInvId,
        items: [
          {
            serviceId: svcNoInvId,
            professionalId: profNoInvId,
            roomId: null,
            startAt: tenantDateTimeToUtc("2026-12-26", "10:00", TZ),
          },
        ],
      },
    });

    await expect(
      updateAppointmentItemStatus({
        tenantId: tenantNoInvId,
        actorUserId: ownerNoInvId,
        actorRole: "OWNER",
        input: { appointmentItemId: niAppt.items[0]!.id, nextStatus: "COMPLETED" },
      })
    ).resolves.toMatchObject({ appointmentStatus: "COMPLETED" });

    const niSale = await createSaleWithPayments({
      tenantId: tenantNoInvId,
      actorUserId: ownerNoInvId,
      actorRole: "OWNER",
      input: {
        clientId: clientNoInvId,
        items: [
          {
            itemType: "PRODUCT",
            productId: anyItemA.id, // aunque venga productId, INVENTORY está OFF => no toca stock ajeno
            description: "Crema mostrador libre",
            quantity: 1,
            unitListPriceCents: 1500000,
          },
        ],
        payments: [{ paymentMethod: "CASH", appliedToDebtCents: 1500000 }],
      },
    });
    expect(niSale.status).toBe("PAID");
  });
});
