import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "@/core/auth/password";
import { prisma } from "@/core/db/prisma";
import {
  ForbiddenError,
  ResourceConflictError,
  ValidationError,
} from "@/core/errors";
import {
  cancelAppointment,
  confirmDeposit,
  convertDepositToCredit,
  createAppointment,
  createWaitlistEntry,
  getMyCabinAgenda,
  getReceptionAgenda,
  markNoShow,
  rescheduleAppointment,
  updateAppointmentItemStatus,
} from "@/modules/agenda/service";
import { listClients } from "@/modules/clients/service";
import {
  parseDateKeyToUtcMidnight,
  tenantDateTimeToUtc,
} from "@/shared/lib/date";

const RUN = `f1a_${Date.now()}`;
const TZ = "America/Argentina/Buenos_Aires";

// Lunes 2026-06-15 (dayOfWeek = 1) y Martes 2026-06-16 (dayOfWeek = 2)
const MON_KEY = "2026-06-15";
const TUE_KEY = "2026-06-16";
const LASER_EVENT_KEY = "2026-06-17"; // Miércoles 2026-06-17

describe("Fase 1A — Motor Multi-Recurso, Visitas Encadenadas, Señas y Anti-Fuga (PostgreSQL)", () => {
  let tenantAId = "";
  let tenantASlug = "";
  let tenantBId = "";

  let ownerAId = "";
  let receptionAId = "";
  let proLauraUserId = "";
  let proSofiUserId = "";
  let ownerBId = "";

  let profLauraId = "";
  let profSofiId = "";
  let profExternalId = "";

  let room1Id = "";
  let room2Id = "";
  let room3Id = "";

  let eqRadioId = "";
  let eqLaserId = "";

  let svcRadioId = "";
  let svcCejasId = "";
  let svcLaserId = "";

  let client1Id = "";
  let client2Id = "";
  let clientBId = "";

  beforeAll(async () => {
    const pw = await hashPassword("TestPass123!");
    tenantASlug = `estetica-1a-a-${RUN}`;

    const [tA, tB] = await Promise.all([
      prisma.tenant.create({
        data: { name: "Estética 1A", slug: tenantASlug, timezone: TZ, currency: "ARS" },
      }),
      prisma.tenant.create({
        data: { name: "Estética 1B", slug: `estetica-1a-b-${RUN}`, timezone: TZ, currency: "ARS" },
      }),
    ]);
    tenantAId = tA.id;
    tenantBId = tB.id;

    const [uOwnerA, uRecepA, uLaura, uSofi, uOwnerB] = await Promise.all([
      prisma.user.create({ data: { email: `ownerA_${RUN}@t.local`, name: "Owner A", passwordHash: pw } }),
      prisma.user.create({ data: { email: `recepA_${RUN}@t.local`, name: "Recep A", passwordHash: pw } }),
      prisma.user.create({ data: { email: `laura_${RUN}@t.local`, name: "Laura", passwordHash: pw } }),
      prisma.user.create({ data: { email: `sofi_${RUN}@t.local`, name: "Sofi", passwordHash: pw } }),
      prisma.user.create({ data: { email: `ownerB_${RUN}@t.local`, name: "Owner B", passwordHash: pw } }),
    ]);
    ownerAId = uOwnerA.id;
    receptionAId = uRecepA.id;
    proLauraUserId = uLaura.id;
    proSofiUserId = uSofi.id;
    ownerBId = uOwnerB.id;

    await prisma.tenantMembership.createMany({
      data: [
        { tenantId: tenantAId, userId: ownerAId, role: "OWNER" },
        { tenantId: tenantAId, userId: receptionAId, role: "RECEPTIONIST" },
        { tenantId: tenantAId, userId: proLauraUserId, role: "PROFESSIONAL" },
        { tenantId: tenantAId, userId: proSofiUserId, role: "PROFESSIONAL" },
        { tenantId: tenantBId, userId: ownerBId, role: "OWNER" },
      ],
    });

    await prisma.tenantAgendaPolicy.create({
      data: {
        tenantId: tenantAId,
        depositHoldHours: 24,
        cancelWindowHours: 24,
        maxReschedulesWithDeposit: 1,
        rescheduleValidityDays: 30,
        hideClientContactForProfessionals: true,
      },
    });

    const [pLaura, pSofi, pExt] = await Promise.all([
      prisma.professional.create({
        data: { tenantId: tenantAId, userId: proLauraUserId, name: "Laura", type: "STAFF", colorHex: "#2B6CB0" },
      }),
      prisma.professional.create({
        data: { tenantId: tenantAId, userId: proSofiUserId, name: "Sofi", type: "STAFF", colorHex: "#B7791F" },
      }),
      prisma.professional.create({
        data: { tenantId: tenantAId, userId: null, name: "Dra. Camila Láser", type: "EXTERNAL", colorHex: "#9B2C2C" },
      }),
    ]);
    profLauraId = pLaura.id;
    profSofiId = pSofi.id;
    profExternalId = pExt.id;

    // Horarios Lunes a Sábado 09:00-19:00 para Laura y Sofi
    const schedData = [];
    for (const profId of [profLauraId, profSofiId]) {
      for (let d = 1; d <= 6; d++) {
        schedData.push({
          tenantId: tenantAId,
          professionalId: profId,
          dayOfWeek: d,
          startTime: "09:00",
          endTime: "19:00",
        });
      }
    }
    await prisma.professionalSchedule.createMany({ data: schedData });

    // Jornada puntual de Dra. Camila (EXTERNAL) SOLO el 2026-06-17
    await prisma.professionalDateOverride.create({
      data: {
        tenantId: tenantAId,
        professionalId: profExternalId,
        date: parseDateKeyToUtcMidnight(LASER_EVENT_KEY),
        isAvailable: true,
        startTime: "09:00",
        endTime: "18:00",
        reason: "Jornada Láser",
      },
    });

    const [r1, r2, r3] = await Promise.all([
      prisma.room.create({ data: { tenantId: tenantAId, name: "Cabina 1", category: "FACIAL_CORPORAL" } }),
      prisma.room.create({ data: { tenantId: tenantAId, name: "Cabina 2", category: "FACIAL_CORPORAL" } }),
      prisma.room.create({ data: { tenantId: tenantAId, name: "Cabina 3", category: "PESTANAS_DEPILACION" } }),
    ]);
    room1Id = r1.id;
    room2Id = r2.id;
    room3Id = r3.id;

    const [eqRadio, eqLaser] = await Promise.all([
      prisma.equipment.create({ data: { tenantId: tenantAId, name: "Radiofrecuencia", ownershipType: "OWNED" } }),
      prisma.equipment.create({ data: { tenantId: tenantAId, name: "Láser Soprano", ownershipType: "RENTED_EVENT" } }),
    ]);
    eqRadioId = eqRadio.id;
    eqLaserId = eqLaser.id;

    await prisma.equipmentDateOverride.create({
      data: {
        tenantId: tenantAId,
        equipmentId: eqLaserId,
        date: parseDateKeyToUtcMidnight(LASER_EVENT_KEY),
        isAvailable: true,
        startTime: "09:00",
        endTime: "18:00",
        reason: "Alquiler jornada láser",
      },
    });

    const [sRadio, sCejas, sLaser] = await Promise.all([
      prisma.service.create({
        data: {
          tenantId: tenantAId,
          name: "Limpieza con Radiofrecuencia",
          category: "Facial",
          durationMin: 50,
          bufferAfterMin: 10,
          priceCents: 4000000n,
          depositType: "FIXED",
          depositFixedCents: 1000000n,
        },
      }),
      prisma.service.create({
        data: {
          tenantId: tenantAId,
          name: "Perfilado de cejas",
          category: "Cejas",
          durationMin: 30,
          bufferAfterMin: 0,
          priceCents: 1500000n,
          depositType: "NONE",
        },
      }),
      prisma.service.create({
        data: {
          tenantId: tenantAId,
          name: "Depilación Láser",
          category: "Láser",
          durationMin: 40,
          bufferAfterMin: 10,
          priceCents: 4500000n,
          depositType: "FIXED",
          depositFixedCents: 1500000n,
        },
      }),
    ]);
    svcRadioId = sRadio.id;
    svcCejasId = sCejas.id;
    svcLaserId = sLaser.id;

    await prisma.serviceProfessional.createMany({
      data: [
        { tenantId: tenantAId, serviceId: svcRadioId, professionalId: profLauraId },
        { tenantId: tenantAId, serviceId: svcRadioId, professionalId: profSofiId },
        { tenantId: tenantAId, serviceId: svcCejasId, professionalId: profSofiId },
        { tenantId: tenantAId, serviceId: svcLaserId, professionalId: profExternalId },
      ],
    });
    await prisma.serviceRoom.createMany({
      data: [
        { tenantId: tenantAId, serviceId: svcRadioId, roomId: room1Id },
        { tenantId: tenantAId, serviceId: svcRadioId, roomId: room2Id },
        { tenantId: tenantAId, serviceId: svcCejasId, roomId: room3Id },
        { tenantId: tenantAId, serviceId: svcLaserId, roomId: room3Id },
      ],
    });
    await prisma.serviceEquipment.createMany({
      data: [
        { tenantId: tenantAId, serviceId: svcRadioId, equipmentId: eqRadioId },
        { tenantId: tenantAId, serviceId: svcLaserId, equipmentId: eqLaserId },
      ],
    });

    const [c1, c2, cB] = await Promise.all([
      prisma.client.create({
        data: { tenantId: tenantAId, firstName: "Camila", lastName: "Gómez", phone: "+54 9 11 1111-1111", email: "camila@test.local" },
      }),
      prisma.client.create({
        data: { tenantId: tenantAId, firstName: "Martina", lastName: "Silva", phone: "+54 9 11 2222-2222", email: "martina@test.local" },
      }),
      prisma.client.create({
        data: { tenantId: tenantBId, firstName: "Clienta", lastName: "OtroTenant", phone: "+54 9 11 9999-9999" },
      }),
    ]);
    client1Id = c1.id;
    client2Id = c2.id;
    clientBId = cB.id;
  });

  afterAll(async () => {
    const tenantIds = [tenantAId, tenantBId].filter(Boolean);
    const userIds = [ownerAId, receptionAId, proLauraUserId, proSofiUserId, ownerBId].filter(Boolean);

    await prisma.auditLog.deleteMany({
      where: { OR: [{ tenantId: { in: tenantIds } }, { userId: { in: userIds } }] },
    });
    await prisma.appointment.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  // 1. Colisión de equipo compartido
  it("1) bloquea colisión de equipo compartido (Radiofrecuencia) aunque haya 2 profesionales y 2 cabinas libres", async () => {
    const appt1 = await createAppointment({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: client1Id,
        expectedDepositCents: 0,
        items: [
          {
            serviceId: svcRadioId,
            professionalId: profLauraId,
            roomId: room1Id,
            startAt: tenantDateTimeToUtc(MON_KEY, "09:00", TZ),
          },
        ],
      },
    });

    // Sofi en Cabina 2 (ambas libres!) pero usa Radiofrecuencia en rango solapado
    await expect(
      createAppointment({
        tenantId: tenantAId,
        actorUserId: receptionAId,
        actorRole: "RECEPTIONIST",
        input: {
          clientId: client2Id,
          expectedDepositCents: 0,
          items: [
            {
              serviceId: svcRadioId,
              professionalId: profSofiId,
              roomId: room2Id,
              startAt: tenantDateTimeToUtc(MON_KEY, "09:30", TZ),
            },
          ],
        },
      })
    ).rejects.toThrow(/Radiofrecuencia/);

    await cancelAppointment({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      input: { appointmentId: appt1.id },
      now: tenantDateTimeToUtc("2026-06-10", "10:00", TZ),
    });
  });

  // 2. Colisión de cabina y de profesional respetando bufferAfterMin
  it("2) bloquea colisión de profesional y cabina respetando bufferAfterMin (50m + 10m buffer)", async () => {
    const appt1 = await createAppointment({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: client1Id,
        expectedDepositCents: 0,
        items: [
          {
            serviceId: svcRadioId, // 10:00-10:50 + 10m buffer => ocupa hasta 11:00
            professionalId: profLauraId,
            roomId: room1Id,
            startAt: tenantDateTimeToUtc(MON_KEY, "10:00", TZ),
          },
        ],
      },
    });

    // 10:55 entra dentro del buffer (10:50-11:00) -> debe fallar por profesional Laura
    await expect(
      createAppointment({
        tenantId: tenantAId,
        actorUserId: receptionAId,
        actorRole: "RECEPTIONIST",
        input: {
          clientId: client2Id,
          expectedDepositCents: 0,
          items: [
            {
              serviceId: svcRadioId,
              professionalId: profLauraId,
              roomId: room2Id,
              startAt: tenantDateTimeToUtc(MON_KEY, "10:55", TZ),
            },
          ],
        },
      })
    ).rejects.toThrow(ResourceConflictError);

    // A las 11:00 exactas (fin del buffer) sí debe permitir
    const appt2 = await createAppointment({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: client2Id,
        expectedDepositCents: 0,
        items: [
          {
            serviceId: svcRadioId,
            professionalId: profLauraId,
            roomId: room1Id,
            startAt: tenantDateTimeToUtc(MON_KEY, "11:00", TZ),
          },
        ],
      },
    });

    expect(appt2.items).toHaveLength(1);

    // Limpiar ambos
    for (const id of [appt1.id, appt2.id]) {
      await cancelAppointment({
        tenantId: tenantAId,
        actorUserId: receptionAId,
        actorRole: "RECEPTIONIST",
        input: { appointmentId: id },
        now: tenantDateTimeToUtc("2026-06-10", "10:00", TZ),
      });
    }
  });

  // 3. Visita encadenada (2 bloques) + rollback atómico + cancelación conjunta
  it("3) visita encadenada crea 2 bloques atómicamente, hace rollback si falla el 2.º y cancela ambos al cancelar la visita", async () => {
    // Ocupar a Sofi en Cabina 3 de 14:50 a 15:20
    const blocker = await createAppointment({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: client2Id,
        expectedDepositCents: 0,
        items: [
          {
            serviceId: svcCejasId,
            professionalId: profSofiId,
            roomId: room3Id,
            startAt: tenantDateTimeToUtc(MON_KEY, "14:50", TZ),
          },
        ],
      },
    });

    const countBefore = await prisma.appointment.count({
      where: { tenantId: tenantAId },
    });

    // Intentar visita encadenada donde el 1.º (14:00-14:50) está libre pero el 2.º (14:50-15:20) choca
    await expect(
      createAppointment({
        tenantId: tenantAId,
        actorUserId: receptionAId,
        actorRole: "RECEPTIONIST",
        input: {
          clientId: client1Id,
          items: [
            {
              serviceId: svcRadioId,
              professionalId: profLauraId,
              roomId: room1Id,
              startAt: tenantDateTimeToUtc(MON_KEY, "14:00", TZ),
            },
            {
              serviceId: svcCejasId,
              professionalId: profSofiId,
              roomId: room3Id,
              startAt: tenantDateTimeToUtc(MON_KEY, "14:50", TZ),
            },
          ],
        },
      })
    ).rejects.toThrow(ResourceConflictError);

    // Rollback atómico verificado: NO quedó ningún Appointment ni item colgado
    const countAfterFail = await prisma.appointment.count({
      where: { tenantId: tenantAId },
    });
    expect(countAfterFail).toBe(countBefore);

    // Ahora crear la visita encadenada en horario libre (16:00-16:50 + 16:50-17:20)
    const chained = await createAppointment({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: client1Id,
        items: [
          {
            serviceId: svcRadioId,
            professionalId: profLauraId,
            roomId: room1Id,
            startAt: tenantDateTimeToUtc(MON_KEY, "16:00", TZ),
          },
          {
            serviceId: svcCejasId,
            professionalId: profSofiId,
            roomId: room3Id,
            startAt: tenantDateTimeToUtc(MON_KEY, "16:50", TZ),
          },
        ],
      },
    });

    expect(chained.items).toHaveLength(2);
    expect(chained.startsAt.getTime()).toBe(
      tenantDateTimeToUtc(MON_KEY, "16:00", TZ).getTime()
    );
    expect(chained.endsAt.getTime()).toBe(
      tenantDateTimeToUtc(MON_KEY, "17:20", TZ).getTime()
    );

    // Cancelar la visita cancela AMBOS bloques
    await cancelAppointment({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      input: { appointmentId: chained.id },
      now: tenantDateTimeToUtc("2026-06-10", "10:00", TZ),
    });

    const cancelledItems = await prisma.appointmentItem.findMany({
      where: { appointmentId: chained.id },
    });
    expect(cancelledItems.every((it) => it.itemStatus === "CANCELLED")).toBe(
      true
    );

    await cancelAppointment({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      input: { appointmentId: blocker.id },
      now: tenantDateTimeToUtc("2026-06-10", "10:00", TZ),
    });
  });

  // 4. Profesional EXTERNAL + equipo RENTED_EVENT
  it("4) bloquea EXTERNAL + RENTED_EVENT fuera de la fecha de jornada y los permite dentro de la jornada", async () => {
    // Fuera de la jornada (Lunes 2026-06-15) -> bloqueado
    await expect(
      createAppointment({
        tenantId: tenantAId,
        actorUserId: receptionAId,
        actorRole: "RECEPTIONIST",
        input: {
          clientId: client1Id,
          items: [
            {
              serviceId: svcLaserId,
              professionalId: profExternalId,
              roomId: room3Id,
              startAt: tenantDateTimeToUtc(MON_KEY, "10:00", TZ),
            },
          ],
        },
      })
    ).rejects.toThrow(ValidationError);

    // Dentro de la jornada (Miércoles 2026-06-17 10:00) -> permitido
    const laserAppt = await createAppointment({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: client1Id,
        items: [
          {
            serviceId: svcLaserId,
            professionalId: profExternalId,
            roomId: room3Id,
            startAt: tenantDateTimeToUtc(LASER_EVENT_KEY, "10:00", TZ),
          },
        ],
      },
    });
    expect(laserAppt.items).toHaveLength(1);
    expect(laserAppt.status).toBe("PENDING_DEPOSIT");
  });

  // 5. Señas, vencimiento, reprogramaciones, cancelación tardía, NO_SHOW y excepción OWNER
  it("5) gestiona vencimiento de seña, reprogramación (1.ª OK / 2.ª bloqueada), FORFEITED y excepción OWNER", async () => {
    const createdAt = tenantDateTimeToUtc("2026-06-10", "10:00", TZ);
    const appt = await createAppointment({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      now: createdAt,
      input: {
        clientId: client1Id,
        items: [
          {
            serviceId: svcRadioId,
            professionalId: profLauraId,
            roomId: room1Id,
            startAt: tenantDateTimeToUtc(MON_KEY, "12:00", TZ),
          },
        ],
      },
    });

    expect(appt.status).toBe("PENDING_DEPOSIT");
    expect(appt.depositStatus).toBe("PENDING");

    // 25h después sin pagar -> se detecta isDepositExpired = true en agenda
    const agendaAfter25h = await getReceptionAgenda({
      tenantId: tenantAId,
      tenantSlug: tenantASlug,
      timezone: TZ,
      actorRole: "RECEPTIONIST",
      rangeStartUtc: tenantDateTimeToUtc(MON_KEY, "00:00", TZ),
      rangeEndUtc: tenantDateTimeToUtc(TUE_KEY, "00:00", TZ),
      now: tenantDateTimeToUtc("2026-06-11", "11:00", TZ),
    });
    const foundExpired = agendaAfter25h.find((a) => a.id === appt.id);
    expect(foundExpired?.isDepositExpired).toBe(true);

    // Confirmar seña -> pasa a CONFIRMED + PAID
    const paid = await confirmDeposit({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      input: {
        appointmentId: appt.id,
        paidDepositCents: 1000000,
        paymentMethod: "TRANSFER",
        reference: "OP-123",
      },
    });
    expect(paid.status).toBe("CONFIRMED");
    expect(paid.depositStatus).toBe("PAID");

    // 1.ª reprogramación válida (>24h antes, <=30 días) -> TRANSFERRED, rescheduleCount = 1
    const resched1 = await rescheduleAppointment({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      now: tenantDateTimeToUtc("2026-06-12", "10:00", TZ),
      input: {
        appointmentId: appt.id,
        items: [
          {
            serviceId: svcRadioId,
            professionalId: profLauraId,
            roomId: room1Id,
            startAt: tenantDateTimeToUtc(TUE_KEY, "12:00", TZ),
          },
        ],
      },
    });
    expect(resched1.depositStatus).toBe("TRANSFERRED");
    expect(resched1.rescheduleCount).toBe(1);

    // 2.ª reprogramación -> bloqueada por maxReschedulesWithDeposit = 1
    await expect(
      rescheduleAppointment({
        tenantId: tenantAId,
        actorUserId: receptionAId,
        actorRole: "RECEPTIONIST",
        now: tenantDateTimeToUtc("2026-06-12", "11:00", TZ),
        input: {
          appointmentId: appt.id,
          items: [
            {
              serviceId: svcRadioId,
              professionalId: profLauraId,
              roomId: room1Id,
              startAt: tenantDateTimeToUtc(TUE_KEY, "15:00", TZ),
            },
          ],
        },
      })
    ).rejects.toThrow(ValidationError);

    // Cancelación tardía (<24h antes del turno del 2026-06-16 12:00) -> CANCELLED_LATE + FORFEITED
    const lateCancel = await cancelAppointment({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      now: tenantDateTimeToUtc(TUE_KEY, "08:00", TZ),
      input: { appointmentId: appt.id, reason: "Canceló el mismo día" },
    });
    expect(lateCancel.appointment.status).toBe("CANCELLED_LATE");
    expect(lateCancel.appointment.depositStatus).toBe("FORFEITED");

    // RECEPTIONIST no puede ejecutar convertDepositToCredit
    await expect(
      convertDepositToCredit({
        tenantId: tenantAId,
        actorUserId: receptionAId,
        actorRole: "RECEPTIONIST",
        input: { appointmentId: appt.id, reason: "Intento recepción" },
      })
    ).rejects.toThrow(ForbiddenError);

    // OWNER sí puede pasar a CONVERTED_TO_CREDIT con motivo en AuditLog
    const credited = await convertDepositToCredit({
      tenantId: tenantAId,
      actorUserId: ownerAId,
      actorRole: "OWNER",
      input: { appointmentId: appt.id, reason: "Excepción médica justificada" },
    });
    expect(credited.depositStatus).toBe("CONVERTED_TO_CREDIT");

    // Probar también NO_SHOW -> FORFEITED
    const noShowAppt = await createAppointment({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: client2Id,
        items: [
          {
            serviceId: svcRadioId,
            professionalId: profLauraId,
            roomId: room1Id,
            startAt: tenantDateTimeToUtc(TUE_KEY, "16:00", TZ),
          },
        ],
      },
    });
    await confirmDeposit({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      input: {
        appointmentId: noShowAppt.id,
        paidDepositCents: 1000000,
        paymentMethod: "CASH",
      },
    });
    const noShowRes = await markNoShow({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      input: { appointmentId: noShowAppt.id },
    });
    expect(noShowRes.appointment.status).toBe("NO_SHOW");
    expect(noShowRes.appointment.depositStatus).toBe("FORFEITED");
  });

  // 6. Lista de espera al cancelar
  it("6) devuelve clientas compatibles de la lista de espera al cancelar una visita", async () => {
    await createWaitlistEntry({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: client2Id,
        serviceId: svcCejasId,
        preferredProfessionalId: profSofiId,
        preferredDateFrom: MON_KEY,
        preferredDateTo: TUE_KEY,
        preferredTimeSlot: "MORNING",
      },
    });

    const appt = await createAppointment({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: client1Id,
        items: [
          {
            serviceId: svcCejasId,
            professionalId: profSofiId,
            roomId: room3Id,
            startAt: tenantDateTimeToUtc(TUE_KEY, "10:00", TZ),
          },
        ],
      },
    });

    const res = await cancelAppointment({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      now: tenantDateTimeToUtc("2026-06-10", "10:00", TZ),
      input: { appointmentId: appt.id },
    });

    expect(res.waitlistMatches.length).toBeGreaterThanOrEqual(1);
    expect(res.waitlistMatches.some((w) => w.clientId === client2Id)).toBe(true);
  });

  // 7. Permisos Anti-Fuga para PROFESSIONAL
  it("7) aplica anti-fuga para PROFESSIONAL: solo sus bloques, sin phone/email, sin directorio ni turnos ajenos", async () => {
    const visit = await createAppointment({
      tenantId: tenantAId,
      actorUserId: receptionAId,
      actorRole: "RECEPTIONIST",
      input: {
        clientId: client1Id,
        expectedDepositCents: 0,
        items: [
          {
            serviceId: svcRadioId,
            professionalId: profLauraId,
            roomId: room1Id,
            startAt: tenantDateTimeToUtc(TUE_KEY, "09:00", TZ),
          },
          {
            serviceId: svcCejasId,
            professionalId: profSofiId,
            roomId: room3Id,
            startAt: tenantDateTimeToUtc(TUE_KEY, "09:50", TZ),
          },
        ],
      },
    });

    const lauraItem = visit.items.find((i) => i.professionalId === profLauraId)!;
    const sofiItem = visit.items.find((i) => i.professionalId === profSofiId)!;

    // Laura consulta su vista de cabina: solo ve su propio bloque y SIN phone/email
    const lauraCabin = await getMyCabinAgenda({
      tenantId: tenantAId,
      timezone: TZ,
      userId: proLauraUserId,
      rangeStartUtc: tenantDateTimeToUtc(TUE_KEY, "00:00", TZ),
      rangeEndUtc: tenantDateTimeToUtc("2026-06-17", "00:00", TZ),
    });

    expect(lauraCabin.hideClientContact).toBe(true);
    expect(lauraCabin.items.some((i) => i.id === lauraItem.id)).toBe(true);
    expect(lauraCabin.items.some((i) => i.id === sofiItem.id)).toBe(false);

    const lauraClientDto = lauraCabin.items.find(
      (i) => i.id === lauraItem.id
    )!.client;
    expect("phone" in lauraClientDto).toBe(false);
    expect("email" in lauraClientDto).toBe(false);

    // Laura NO puede leer el directorio de clientes ni la agenda global
    await expect(
      listClients({ tenantId: tenantAId, actorRole: "PROFESSIONAL" })
    ).rejects.toThrow(ForbiddenError);

    await expect(
      getReceptionAgenda({
        tenantId: tenantAId,
        tenantSlug: tenantASlug,
        timezone: TZ,
        actorRole: "PROFESSIONAL",
        rangeStartUtc: tenantDateTimeToUtc(TUE_KEY, "00:00", TZ),
        rangeEndUtc: tenantDateTimeToUtc("2026-06-17", "00:00", TZ),
      })
    ).rejects.toThrow(ForbiddenError);

    // Laura NO puede actualizar el bloque de Sofi
    await expect(
      updateAppointmentItemStatus({
        tenantId: tenantAId,
        actorUserId: proLauraUserId,
        actorRole: "PROFESSIONAL",
        input: { appointmentItemId: sofiItem.id, nextStatus: "IN_PROGRESS" },
      })
    ).rejects.toThrow(ForbiddenError);

    // Laura SÍ puede pasar su propio bloque a IN_PROGRESS -> sincroniza visita a IN_PROGRESS
    const step1 = await updateAppointmentItemStatus({
      tenantId: tenantAId,
      actorUserId: proLauraUserId,
      actorRole: "PROFESSIONAL",
      input: { appointmentItemId: lauraItem.id, nextStatus: "IN_PROGRESS" },
    });
    expect(step1.appointmentStatus).toBe("IN_PROGRESS");

    await updateAppointmentItemStatus({
      tenantId: tenantAId,
      actorUserId: proLauraUserId,
      actorRole: "PROFESSIONAL",
      input: { appointmentItemId: lauraItem.id, nextStatus: "COMPLETED" },
    });
    const stepFinal = await updateAppointmentItemStatus({
      tenantId: tenantAId,
      actorUserId: proSofiUserId,
      actorRole: "PROFESSIONAL",
      input: { appointmentItemId: sofiItem.id, nextStatus: "COMPLETED" },
    });
    expect(stepFinal.appointmentStatus).toBe("COMPLETED");
  });

  // 8. Aislamiento multi-tenant estricto
  it("8) impide usar recursos o leer/mutar visitas de otro tenant", async () => {
    // Tenant A no puede agendar una clienta perteneciente a Tenant B
    await expect(
      createAppointment({
        tenantId: tenantAId,
        actorUserId: ownerAId,
        actorRole: "OWNER",
        input: {
          clientId: clientBId,
          items: [
            {
              serviceId: svcCejasId,
              professionalId: profSofiId,
              roomId: room3Id,
              startAt: tenantDateTimeToUtc(TUE_KEY, "14:00", TZ),
            },
          ],
        },
      })
    ).rejects.toThrow(ValidationError);

    // Tenant B no puede usar servicios/profesionales de Tenant A
    await expect(
      createAppointment({
        tenantId: tenantBId,
        actorUserId: ownerBId,
        actorRole: "OWNER",
        input: {
          clientId: clientBId,
          items: [
            {
              serviceId: svcCejasId,
              professionalId: profSofiId,
              roomId: room3Id,
              startAt: tenantDateTimeToUtc(TUE_KEY, "14:00", TZ),
            },
          ],
        },
      })
    ).rejects.toThrow(ValidationError);

    // Tenant B no puede leer visitas de Tenant A
    const agendaB = await getReceptionAgenda({
      tenantId: tenantBId,
      tenantSlug: `estetica-1a-b-${RUN}`,
      timezone: TZ,
      actorRole: "OWNER",
      rangeStartUtc: tenantDateTimeToUtc(MON_KEY, "00:00", TZ),
      rangeEndUtc: tenantDateTimeToUtc("2026-06-20", "00:00", TZ),
    });
    expect(agendaB).toHaveLength(0);
  });
});
