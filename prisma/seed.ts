import { PrismaClient, type ModuleKey } from "@prisma/client";
import { hashPassword } from "../src/core/auth/password";
import { MODULE_KEYS } from "../src/core/modules/registry";
import {
  addDaysToDateKey,
  getDayOfWeekForDateKey,
  getTenantDateKey,
  parseDateKeyToUtcMidnight,
  tenantDateTimeToUtc,
} from "../src/shared/lib/date";
import { allocateCents } from "../src/shared/lib/money";

const prisma = new PrismaClient();

const DEMO_ENABLED_MODULES: ReadonlySet<ModuleKey> = new Set<ModuleKey>([
  "CATALOG",
  "CLIENTS",
  "AGENDA",
  "CLINICAL_RECORDS",
  "PACKS",
  "BILLING",
  "COMMISSIONS",
  "INVENTORY",
  "RETENTION",
]);

const TENANT_TZ = "America/Argentina/Buenos_Aires";

async function ensureDemoUser(params: {
  email: string;
  name: string;
  password: string;
  isSuperAdmin?: boolean;
}) {
  const passwordHash = await hashPassword(params.password);
  return prisma.user.upsert({
    where: { email: params.email.trim().toLowerCase() },
    create: {
      email: params.email.trim().toLowerCase(),
      name: params.name,
      passwordHash,
      isSuperAdmin: params.isSuperAdmin ?? false,
      isActive: true,
    },
    update: {
      name: params.name,
      isSuperAdmin: params.isSuperAdmin ?? false,
      isActive: true,
    },
  });
}

async function main() {
  if (
    process.env.NODE_ENV === "production" &&
    process.env.ALLOW_PROD_SEED !== "true"
  ) {
    throw new Error(
      "El seed está bloqueado en producción. Definí ALLOW_PROD_SEED=true solo si sabés lo que hacés."
    );
  }

  const superAdmin = await ensureDemoUser({
    email: process.env.SEED_SUPER_ADMIN_EMAIL ?? "admin@esteticamodulos.local",
    name: process.env.SEED_SUPER_ADMIN_NAME ?? "Super Administrador",
    password: process.env.SEED_SUPER_ADMIN_PASSWORD ?? "SuperAdmin123!",
    isSuperAdmin: true,
  });

  const demoTenant = await prisma.tenant.upsert({
    where: { slug: "estetica-demo" },
    create: {
      name: "Estética Demo",
      slug: "estetica-demo",
      timezone: TENANT_TZ,
      currency: "ARS",
      isActive: true,
    },
    update: {
      name: "Estética Demo",
      timezone: TENANT_TZ,
      currency: "ARS",
      isActive: true,
    },
  });

  // Usuarios del escenario real (separados: OWNER que atiende, RECEPTIONIST, 2 STAFF PROFESSIONAL)
  const demoOwner = await ensureDemoUser({
    email: process.env.SEED_DEMO_OWNER_EMAIL ?? "duena@esteticademo.local",
    name: process.env.SEED_DEMO_OWNER_NAME ?? "Valeria Dueña",
    password: process.env.SEED_DEMO_OWNER_PASSWORD ?? "OwnerDemo123!",
  });

  const receptionist = await ensureDemoUser({
    email: "recepcion@esteticademo.local",
    name: "Micaela Recepción",
    password: "Recepcion123!",
  });

  const lauraUser = await ensureDemoUser({
    email: "laura@esteticademo.local",
    name: "Laura Cosmiatra",
    password: "ProDemo123!",
  });

  const sofiUser = await ensureDemoUser({
    email: "sofi@esteticademo.local",
    name: "Sofi Lashista",
    password: "ProDemo123!",
  });

  const memberships: Array<{
    userId: string;
    role: "OWNER" | "RECEPTIONIST" | "PROFESSIONAL";
  }> = [
    { userId: demoOwner.id, role: "OWNER" },
    { userId: receptionist.id, role: "RECEPTIONIST" },
    { userId: lauraUser.id, role: "PROFESSIONAL" },
    { userId: sofiUser.id, role: "PROFESSIONAL" },
  ];

  for (const m of memberships) {
    await prisma.tenantMembership.upsert({
      where: {
        tenantId_userId: { tenantId: demoTenant.id, userId: m.userId },
      },
      create: {
        tenantId: demoTenant.id,
        userId: m.userId,
        role: m.role,
        isActive: true,
      },
      update: {
        role: m.role,
        isActive: true,
      },
    });
  }

  // Módulos del tenant
  for (const moduleKey of MODULE_KEYS) {
    const enabled = DEMO_ENABLED_MODULES.has(moduleKey);
    await prisma.tenantModule.upsert({
      where: {
        tenantId_moduleKey: { tenantId: demoTenant.id, moduleKey },
      },
      create: { tenantId: demoTenant.id, moduleKey, enabled },
      update: { enabled },
    });
  }

  // Política de Agenda
  await prisma.tenantAgendaPolicy.upsert({
    where: { tenantId: demoTenant.id },
    create: {
      tenantId: demoTenant.id,
      depositHoldHours: 24,
      cancelWindowHours: 24,
      maxReschedulesWithDeposit: 1,
      rescheduleValidityDays: 30,
      hideClientContactForProfessionals: true,
    },
    update: {},
  });

  // Profesionales (IDs deterministas por tenant para 100% idempotencia)
  const profOwner = await prisma.professional.upsert({
    where: { id: `seed_prof_owner_${demoTenant.id}` },
    create: {
      id: `seed_prof_owner_${demoTenant.id}`,
      tenantId: demoTenant.id,
      userId: demoOwner.id,
      name: "Valeria Dueña",
      phone: "+54 9 11 5555-0001",
      colorHex: "#1F5F5B",
      type: "STAFF",
      isActive: true,
    },
    update: {
      userId: demoOwner.id,
      name: "Valeria Dueña",
      isActive: true,
    },
  });

  const profLaura = await prisma.professional.upsert({
    where: { id: `seed_prof_laura_${demoTenant.id}` },
    create: {
      id: `seed_prof_laura_${demoTenant.id}`,
      tenantId: demoTenant.id,
      userId: lauraUser.id,
      name: "Laura",
      phone: "+54 9 11 5555-0002",
      colorHex: "#2B6CB0",
      type: "STAFF",
      isActive: true,
    },
    update: {
      userId: lauraUser.id,
      name: "Laura",
      isActive: true,
    },
  });

  const profSofi = await prisma.professional.upsert({
    where: { id: `seed_prof_sofi_${demoTenant.id}` },
    create: {
      id: `seed_prof_sofi_${demoTenant.id}`,
      tenantId: demoTenant.id,
      userId: sofiUser.id,
      name: "Sofi",
      phone: "+54 9 11 5555-0003",
      colorHex: "#B7791F",
      type: "STAFF",
      isActive: true,
    },
    update: {
      userId: sofiUser.id,
      name: "Sofi",
      isActive: true,
    },
  });

  const profLaserExternal = await prisma.professional.upsert({
    where: { id: `seed_prof_laser_${demoTenant.id}` },
    create: {
      id: `seed_prof_laser_${demoTenant.id}`,
      tenantId: demoTenant.id,
      userId: null,
      name: "Dra. Camila (Láser Externa)",
      phone: "+54 9 11 5555-0004",
      colorHex: "#9B2C2C",
      type: "EXTERNAL",
      isActive: true,
    },
    update: {
      name: "Dra. Camila (Láser Externa)",
      type: "EXTERNAL",
      isActive: true,
    },
  });

  // Horarios semanales (Lunes a Sábado con horario cortado 09:00-13:00 y 14:00-20:00)
  for (const prof of [profOwner, profLaura, profSofi]) {
    const existingCount = await prisma.professionalSchedule.count({
      where: { tenantId: demoTenant.id, professionalId: prof.id },
    });
    if (existingCount === 0) {
      const slots = [];
      for (let dow = 1; dow <= 6; dow++) {
        slots.push(
          {
            tenantId: demoTenant.id,
            professionalId: prof.id,
            dayOfWeek: dow,
            startTime: "09:00",
            endTime: "13:00",
          },
          {
            tenantId: demoTenant.id,
            professionalId: prof.id,
            dayOfWeek: dow,
            startTime: "14:00",
            endTime: "20:00",
          }
        );
      }
      await prisma.professionalSchedule.createMany({ data: slots });
    }
  }

  // Fecha de jornada láser: hoy + 5 días (evitando domingo)
  const todayKey = getTenantDateKey(new Date(), TENANT_TZ);
  let laserDateKey = addDaysToDateKey(todayKey, 5);
  if (getDayOfWeekForDateKey(laserDateKey) === 0) {
    laserDateKey = addDaysToDateKey(laserDateKey, 1);
  }
  const laserDateUtc = parseDateKeyToUtcMidnight(laserDateKey);

  const existingLaserProfOv = await prisma.professionalDateOverride.findFirst({
    where: {
      tenantId: demoTenant.id,
      professionalId: profLaserExternal.id,
      reason: "Jornada Depilación Láser",
    },
  });
  if (!existingLaserProfOv) {
    await prisma.professionalDateOverride.create({
      data: {
        tenantId: demoTenant.id,
        professionalId: profLaserExternal.id,
        date: laserDateUtc,
        isAvailable: true,
        startTime: "09:00",
        endTime: "19:00",
        reason: "Jornada Depilación Láser",
      },
    });
  }

  // 3 Cabinas
  const room1 = await prisma.room.upsert({
    where: { id: `seed_room_1_${demoTenant.id}` },
    create: {
      id: `seed_room_1_${demoTenant.id}`,
      tenantId: demoTenant.id,
      name: "Cabina 1 (Facial/Corporal)",
      category: "FACIAL_CORPORAL",
      isActive: true,
    },
    update: { name: "Cabina 1 (Facial/Corporal)", isActive: true },
  });

  const room2 = await prisma.room.upsert({
    where: { id: `seed_room_2_${demoTenant.id}` },
    create: {
      id: `seed_room_2_${demoTenant.id}`,
      tenantId: demoTenant.id,
      name: "Cabina 2 (Facial/Corporal)",
      category: "FACIAL_CORPORAL",
      isActive: true,
    },
    update: { name: "Cabina 2 (Facial/Corporal)", isActive: true },
  });

  const room3 = await prisma.room.upsert({
    where: { id: `seed_room_3_${demoTenant.id}` },
    create: {
      id: `seed_room_3_${demoTenant.id}`,
      tenantId: demoTenant.id,
      name: "Cabina 3 (Pestañas/Cejas/Depilación)",
      category: "PESTANAS_DEPILACION",
      isActive: true,
    },
    update: { name: "Cabina 3 (Pestañas/Cejas/Depilación)", isActive: true },
  });

  // 3 Equipos (2 OWNED + 1 RENTED_EVENT)
  const eqRadio = await prisma.equipment.upsert({
    where: { id: `seed_eq_radio_${demoTenant.id}` },
    create: {
      id: `seed_eq_radio_${demoTenant.id}`,
      tenantId: demoTenant.id,
      name: "Radiofrecuencia",
      ownershipType: "OWNED",
      isActive: true,
    },
    update: { name: "Radiofrecuencia", ownershipType: "OWNED", isActive: true },
  });

  const eqDermapen = await prisma.equipment.upsert({
    where: { id: `seed_eq_dermapen_${demoTenant.id}` },
    create: {
      id: `seed_eq_dermapen_${demoTenant.id}`,
      tenantId: demoTenant.id,
      name: "Dermapen",
      ownershipType: "OWNED",
      isActive: true,
    },
    update: { name: "Dermapen", ownershipType: "OWNED", isActive: true },
  });

  const eqLaser = await prisma.equipment.upsert({
    where: { id: `seed_eq_laser_${demoTenant.id}` },
    create: {
      id: `seed_eq_laser_${demoTenant.id}`,
      tenantId: demoTenant.id,
      name: "Láser Soprano",
      ownershipType: "RENTED_EVENT",
      isActive: true,
    },
    update: {
      name: "Láser Soprano",
      ownershipType: "RENTED_EVENT",
      isActive: true,
    },
  });

  const existingLaserEqOv = await prisma.equipmentDateOverride.findFirst({
    where: {
      tenantId: demoTenant.id,
      equipmentId: eqLaser.id,
      reason: "Alquiler Jornada Láser",
    },
  });
  if (!existingLaserEqOv) {
    await prisma.equipmentDateOverride.create({
      data: {
        tenantId: demoTenant.id,
        equipmentId: eqLaser.id,
        date: laserDateUtc,
        isAvailable: true,
        startTime: "09:00",
        endTime: "19:00",
        reason: "Alquiler Jornada Láser",
      },
    });
  }

  // Servicios + compatibilidades
  const svcLimpieza = await prisma.service.upsert({
    where: { id: `seed_svc_limpieza_${demoTenant.id}` },
    create: {
      id: `seed_svc_limpieza_${demoTenant.id}`,
      tenantId: demoTenant.id,
      name: "Limpieza facial profunda",
      category: "Facial",
      durationMin: 50,
      bufferAfterMin: 10,
      priceCents: 3800000n,
      depositType: "PERCENTAGE",
      depositPercent: 30,
      recommendedReturnDays: 30,
      requiresConsent: false,
      isActive: true,
    },
    update: { isActive: true },
  });

  const svcDermapen = await prisma.service.upsert({
    where: { id: `seed_svc_dermapen_${demoTenant.id}` },
    create: {
      id: `seed_svc_dermapen_${demoTenant.id}`,
      tenantId: demoTenant.id,
      name: "Dermapen facial",
      category: "Facial",
      durationMin: 45,
      bufferAfterMin: 15,
      priceCents: 5200000n,
      depositType: "FIXED",
      depositFixedCents: 1500000n,
      recommendedReturnDays: 30,
      requiresConsent: true,
      isActive: true,
    },
    update: { isActive: true },
  });

  const svcPerfilado = await prisma.service.upsert({
    where: { id: `seed_svc_perfilado_${demoTenant.id}` },
    create: {
      id: `seed_svc_perfilado_${demoTenant.id}`,
      tenantId: demoTenant.id,
      name: "Perfilado de cejas",
      category: "Cejas y Pestañas",
      durationMin: 30,
      bufferAfterMin: 5,
      priceCents: 1600000n,
      depositType: "NONE",
      recommendedReturnDays: 21,
      requiresConsent: false,
      isActive: true,
    },
    update: { isActive: true },
  });

  const svcLifting = await prisma.service.upsert({
    where: { id: `seed_svc_lifting_${demoTenant.id}` },
    create: {
      id: `seed_svc_lifting_${demoTenant.id}`,
      tenantId: demoTenant.id,
      name: "Lifting de pestañas",
      category: "Cejas y Pestañas",
      durationMin: 50,
      bufferAfterMin: 10,
      priceCents: 2800000n,
      depositType: "PERCENTAGE",
      depositPercent: 30,
      recommendedReturnDays: 45,
      requiresConsent: false,
      isActive: true,
    },
    update: { isActive: true },
  });

  const svcLaser = await prisma.service.upsert({
    where: { id: `seed_svc_laser_${demoTenant.id}` },
    create: {
      id: `seed_svc_laser_${demoTenant.id}`,
      tenantId: demoTenant.id,
      name: "Depilación láser pierna entera",
      category: "Depilación Láser",
      durationMin: 40,
      bufferAfterMin: 10,
      priceCents: 4500000n,
      depositType: "FIXED",
      depositFixedCents: 1500000n,
      recommendedReturnDays: 30,
      requiresConsent: true,
      isActive: true,
    },
    update: { isActive: true },
  });

  const svcRadio = await prisma.service.upsert({
    where: { id: `seed_svc_radio_${demoTenant.id}` },
    create: {
      id: `seed_svc_radio_${demoTenant.id}`,
      tenantId: demoTenant.id,
      name: "Radiofrecuencia facial",
      category: "Aparatología",
      durationMin: 45,
      bufferAfterMin: 10,
      priceCents: 2800000n,
      depositType: "NONE",
      recommendedReturnDays: 15,
      requiresConsent: true,
      isActive: true,
    },
    update: { isActive: true },
  });

  // Compatibilidades (createMany skipDuplicates)
  await prisma.serviceProfessional.createMany({
    skipDuplicates: true,
    data: [
      { tenantId: demoTenant.id, serviceId: svcLimpieza.id, professionalId: profLaura.id },
      { tenantId: demoTenant.id, serviceId: svcLimpieza.id, professionalId: profOwner.id },
      { tenantId: demoTenant.id, serviceId: svcDermapen.id, professionalId: profLaura.id },
      { tenantId: demoTenant.id, serviceId: svcDermapen.id, professionalId: profOwner.id },
      { tenantId: demoTenant.id, serviceId: svcPerfilado.id, professionalId: profSofi.id },
      { tenantId: demoTenant.id, serviceId: svcLifting.id, professionalId: profSofi.id },
      { tenantId: demoTenant.id, serviceId: svcLaser.id, professionalId: profLaserExternal.id },
      { tenantId: demoTenant.id, serviceId: svcRadio.id, professionalId: profLaura.id },
    ],
  });

  await prisma.serviceRoom.createMany({
    skipDuplicates: true,
    data: [
      { tenantId: demoTenant.id, serviceId: svcLimpieza.id, roomId: room1.id },
      { tenantId: demoTenant.id, serviceId: svcLimpieza.id, roomId: room2.id },
      { tenantId: demoTenant.id, serviceId: svcDermapen.id, roomId: room1.id },
      { tenantId: demoTenant.id, serviceId: svcDermapen.id, roomId: room2.id },
      { tenantId: demoTenant.id, serviceId: svcRadio.id, roomId: room2.id },
      { tenantId: demoTenant.id, serviceId: svcPerfilado.id, roomId: room3.id },
      { tenantId: demoTenant.id, serviceId: svcLifting.id, roomId: room3.id },
      { tenantId: demoTenant.id, serviceId: svcLaser.id, roomId: room3.id },
    ],
  });

  await prisma.serviceEquipment.createMany({
    skipDuplicates: true,
    data: [
      { tenantId: demoTenant.id, serviceId: svcLimpieza.id, equipmentId: eqRadio.id },
      { tenantId: demoTenant.id, serviceId: svcDermapen.id, equipmentId: eqDermapen.id },
      { tenantId: demoTenant.id, serviceId: svcLaser.id, equipmentId: eqLaser.id },
    ],
  });

  // 3 Clientas demo
  const clientCamila = await prisma.client.upsert({
    where: { id: `seed_client_camila_${demoTenant.id}` },
    create: {
      id: `seed_client_camila_${demoTenant.id}`,
      tenantId: demoTenant.id,
      firstName: "Camila",
      lastName: "Gómez",
      phone: "+54 9 11 5123-4567",
      email: "camila.gomez@demo.local",
      notes: "Prefiere turnos por la mañana.",
      isActive: true,
    },
    update: { isActive: true },
  });

  const clientMartina = await prisma.client.upsert({
    where: { id: `seed_client_martina_${demoTenant.id}` },
    create: {
      id: `seed_client_martina_${demoTenant.id}`,
      tenantId: demoTenant.id,
      firstName: "Martina",
      lastName: "Silva",
      phone: "+54 9 11 5234-5678",
      email: "martina.silva@demo.local",
      isActive: true,
    },
    update: { isActive: true },
  });

  await prisma.client.upsert({
    where: { id: `seed_client_lucia_${demoTenant.id}` },
    create: {
      id: `seed_client_lucia_${demoTenant.id}`,
      tenantId: demoTenant.id,
      firstName: "Lucía",
      lastName: "Fernández",
      phone: "+54 9 11 5345-6789",
      email: "lucia.fernandez@demo.local",
      isActive: true,
    },
    update: { isActive: true },
  });

  // 1 Visita encadenada de ejemplo (Limpieza facial con Laura en Cabina 1 + Perfilado con Sofi en Cabina 3)
  let demoVisitDateKey = todayKey;
  if (getDayOfWeekForDateKey(demoVisitDateKey) === 0) {
    demoVisitDateKey = addDaysToDateKey(demoVisitDateKey, 1);
  }
  const chainedApptId = `seed_appt_chained_${demoTenant.id}`;
  const existingChained = await prisma.appointment.findUnique({
    where: { id: chainedApptId },
  });

  if (!existingChained) {
    const b1Start = tenantDateTimeToUtc(demoVisitDateKey, "10:00", TENANT_TZ);
    const b1End = tenantDateTimeToUtc(demoVisitDateKey, "10:50", TENANT_TZ);
    const b2Start = tenantDateTimeToUtc(demoVisitDateKey, "10:50", TENANT_TZ);
    const b2End = tenantDateTimeToUtc(demoVisitDateKey, "11:20", TENANT_TZ);

    const appt = await prisma.appointment.create({
      data: {
        id: chainedApptId,
        tenantId: demoTenant.id,
        clientId: clientCamila.id,
        startsAt: b1Start,
        endsAt: b2End,
        status: "CONFIRMED",
        expectedDepositCents: 1140000n,
        paidDepositCents: 1140000n,
        depositStatus: "PAID",
        depositPaymentMethod: "TRANSFER",
        depositReference: "TRF-DEMO-001",
        notes: "Visita combo encadenada demo (Cabina 1 -> Cabina 3)",
      },
    });

    const item1 = await prisma.appointmentItem.create({
      data: {
        id: `seed_item_1_${demoTenant.id}`,
        tenantId: demoTenant.id,
        appointmentId: appt.id,
        sortOrder: 0,
        serviceId: svcLimpieza.id,
        professionalId: profLaura.id,
        roomId: room1.id,
        startAt: b1Start,
        endAt: b1End,
        bufferAfterMin: 10,
        itemStatus: "PENDING",
        listPriceCents: svcLimpieza.priceCents,
      },
    });

    await prisma.appointmentItemEquipment.create({
      data: {
        tenantId: demoTenant.id,
        appointmentItemId: item1.id,
        equipmentId: eqRadio.id,
      },
    });

    await prisma.appointmentItem.create({
      data: {
        id: `seed_item_2_${demoTenant.id}`,
        tenantId: demoTenant.id,
        appointmentId: appt.id,
        sortOrder: 1,
        serviceId: svcPerfilado.id,
        professionalId: profSofi.id,
        roomId: room3.id,
        startAt: b2Start,
        endAt: b2End,
        bufferAfterMin: 5,
        itemStatus: "PENDING",
        listPriceCents: svcPerfilado.priceCents,
      },
    });
  }

  // 1 Registro en lista de espera demo
  const demoWaitlistId = `seed_waitlist_1_${demoTenant.id}`;
  await prisma.waitlistEntry.upsert({
    where: { id: demoWaitlistId },
    create: {
      id: demoWaitlistId,
      tenantId: demoTenant.id,
      clientId: clientMartina.id,
      serviceId: svcLimpieza.id,
      preferredProfessionalId: profLaura.id,
      preferredDateFrom: parseDateKeyToUtcMidnight(demoVisitDateKey),
      preferredDateTo: parseDateKeyToUtcMidnight(
        addDaysToDateKey(demoVisitDateKey, 7)
      ),
      preferredTimeSlot: "MORNING",
      status: "WAITING",
      notes: "Avisar si se libera un turno por la mañana.",
    },
    update: {},
  });

  // ============================================================================
  // FASE 1B: CLINICAL_RECORDS (Política, perfil con 2 alertas rojas + revisión vencida, evolución previa y consentimiento vigente)
  // ============================================================================
  await prisma.tenantClinicalPolicy.upsert({
    where: { tenantId: demoTenant.id },
    create: {
      tenantId: demoTenant.id,
      healthReviewMaxMonths: 3,
      defaultConsentValidityMonths: 12,
    },
    update: {},
  });

  const fourAndHalfMonthsAgo = new Date();
  fourAndHalfMonthsAgo.setUTCDate(fourAndHalfMonthsAgo.getUTCDate() - 135);

  await prisma.clientClinicalProfile.upsert({
    where: {
      tenantId_clientId: {
        tenantId: demoTenant.id,
        clientId: clientCamila.id,
      },
    },
    create: {
      tenantId: demoTenant.id,
      clientId: clientCamila.id,
      skinType: "SENSIBLE",
      fitzpatrickType: "III",
      generalNotes: "Piel reactiva en mejillas, evitar exfoliantes agresivos.",
      knownAllergies: true,
      knownAllergiesDetail: "Alergia al látex (usar guantes de nitrilo) y níquel.",
      riskMedication: true,
      riskMedicationDetail: "Corticoides tópicos hace 2 semanas.",
      lastHealthReviewAt: fourAndHalfMonthsAgo,
      lastHealthReviewByUserId: demoOwner.id,
    },
    update: {},
  });

  const priorSessionId = `seed_session_camila_${demoTenant.id}`;
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setUTCDate(thirtyDaysAgo.getUTCDate() - 30);

  await prisma.sessionRecord.upsert({
    where: { id: priorSessionId },
    create: {
      id: priorSessionId,
      tenantId: demoTenant.id,
      clientId: clientCamila.id,
      serviceId: svcLimpieza.id,
      professionalId: profLaura.id,
      performedAt: thirtyDaysAgo,
      createdByUserId: lauraUser.id,
      productsUsed: "Leche de limpieza sin fragancia, ácido hialurónico, gel neutro, FPS 50+",
      machineParams: {
        equipmentName: "Radiofrecuencia",
        zone: "Rostro completo",
        temperature: "40°C",
        head: "Bipolar facial",
        notes: "Potencia media-baja por piel sensible",
      },
      evolutionNotes:
        "Excelente tolerancia. Leve eritema que cedió en 15 minutos. Recomendado evitar sol 48h.",
    },
    update: {},
  });

  const martinaConsentId = `seed_consent_martina_${demoTenant.id}`;
  const signedRecent = new Date();
  signedRecent.setUTCDate(signedRecent.getUTCDate() - 10);
  const expiresNextYear = new Date(signedRecent.getTime());
  expiresNextYear.setUTCMonth(expiresNextYear.getUTCMonth() + 12);

  await prisma.clientConsent.upsert({
    where: { id: martinaConsentId },
    create: {
      id: martinaConsentId,
      tenantId: demoTenant.id,
      clientId: clientMartina.id,
      treatmentCategory: "GENERAL",
      title: "Consentimiento Informado Estético General",
      signedAt: signedRecent,
      expiresAt: expiresNextYear,
      notes: "Firmado en recepción en papel y archivado.",
      isRevoked: false,
      uploadedByUserId: receptionist.id,
    },
    update: {},
  });

  // ============================================================================
  // FASE 1C: BILLING (Medios de pago, caja abierta con cambio inicial y 1 gasto chico)
  // ============================================================================
  const defaultMethods = [
    { code: "CASH" as const, label: "Efectivo", defaultAdjustmentBps: -1000, allowManualAdjustmentOverride: true, countsAsCashDrawer: true },
    { code: "TRANSFER" as const, label: "Transferencia / Alias", defaultAdjustmentBps: 0, allowManualAdjustmentOverride: true, countsAsCashDrawer: false },
    { code: "MERCADO_PAGO_QR" as const, label: "Mercado Pago / QR", defaultAdjustmentBps: 0, allowManualAdjustmentOverride: true, countsAsCashDrawer: false },
    { code: "DEBIT" as const, label: "Débito", defaultAdjustmentBps: 0, allowManualAdjustmentOverride: true, countsAsCashDrawer: false },
    { code: "CREDIT" as const, label: "Crédito", defaultAdjustmentBps: 1500, allowManualAdjustmentOverride: true, countsAsCashDrawer: false },
    { code: "CLIENT_CREDIT" as const, label: "Saldo a favor", defaultAdjustmentBps: 0, allowManualAdjustmentOverride: false, countsAsCashDrawer: false },
    { code: "VOUCHER" as const, label: "Voucher / Gift Card", defaultAdjustmentBps: 0, allowManualAdjustmentOverride: false, countsAsCashDrawer: false },
  ];

  for (const m of defaultMethods) {
    await prisma.paymentMethodConfig.upsert({
      where: { tenantId_code: { tenantId: demoTenant.id, code: m.code } },
      create: { tenantId: demoTenant.id, ...m, isActive: true },
      update: {},
    });
  }

  let openCashSession = await prisma.cashRegisterSession.findFirst({
    where: { tenantId: demoTenant.id, status: "OPEN" },
  });
  if (!openCashSession) {
    openCashSession = await prisma.cashRegisterSession.upsert({
      where: { id: `seed_cash_open_${demoTenant.id}` },
      create: {
        id: `seed_cash_open_${demoTenant.id}`,
        tenantId: demoTenant.id,
        status: "OPEN",
        openedByUserId: receptionist.id,
        openingCashCents: 2000000n, // $20.000 cambio inicial
      },
      update: {},
    });
  }

  await prisma.expense.upsert({
    where: { id: `seed_expense_1_${demoTenant.id}` },
    create: {
      id: `seed_expense_1_${demoTenant.id}`,
      tenantId: demoTenant.id,
      cashRegisterSessionId: openCashSession.id,
      category: "COFFEE_SNACKS",
      description: "Café, agua mineral y algodones para recepción",
      amountCents: 450000n, // $4.500
      paymentMethod: "CASH",
      createdByUserId: receptionist.id,
    },
    update: {},
  });

  // ============================================================================
  // FASE 2: PACKS (2 plantillas, 1 pack activo para Martina con 1/6 consumida,
  // 1 Gift Card GIFT-DEMO-2026) + 2 Plantillas de Consentimiento Digital
  // ============================================================================
  const tplLaser = await prisma.packTemplate.upsert({
    where: { id: `seed_pack_tpl_laser_${demoTenant.id}` },
    create: {
      id: `seed_pack_tpl_laser_${demoTenant.id}`,
      tenantId: demoTenant.id,
      name: "Pack 6 sesiones Depilación Láser",
      serviceId: svcLaser.id,
      totalSessions: 6,
      priceCents: 12000000n, // $120.000
      validityDays: 180,
      isActive: true,
    },
    update: { isActive: true },
  });

  await prisma.packTemplate.upsert({
    where: { id: `seed_pack_tpl_radio_${demoTenant.id}` },
    create: {
      id: `seed_pack_tpl_radio_${demoTenant.id}`,
      tenantId: demoTenant.id,
      name: "Pack 4 sesiones Radiofrecuencia",
      serviceId: svcRadio.id,
      totalSessions: 4,
      priceCents: 9000000n, // $90.000
      validityDays: 120,
      isActive: true,
    },
    update: { isActive: true },
  });

  const martinaPackId = `seed_client_pack_martina_${demoTenant.id}`;
  const martinaPackTotalCents = 12000000n;
  const martinaPackExpiry = new Date(
    Date.now() + 180 * 24 * 60 * 60_000
  );
  const martinaPack = await prisma.clientPack.upsert({
    where: { id: martinaPackId },
    create: {
      id: martinaPackId,
      tenantId: demoTenant.id,
      clientId: clientMartina.id,
      packTemplateId: tplLaser.id,
      serviceId: svcLaser.id,
      name: tplLaser.name,
      totalSessions: 6,
      usedSessions: 1,
      agreedTotalCents: martinaPackTotalCents,
      paidCents: martinaPackTotalCents,
      soldByProfessionalId: profLaura.id,
      expiresAt: martinaPackExpiry,
      status: "ACTIVE",
      notes: "Pack demo con 1 sesión ejecutada por Laura y 5 restantes.",
    },
    update: {},
  });

  const martinaConsumption1Id = `seed_pack_cons_1_${demoTenant.id}`;
  const firstSessionShare = allocateCents(martinaPackTotalCents, 6)[0]!;
  await prisma.packSessionConsumption.upsert({
    where: { id: martinaConsumption1Id },
    create: {
      id: martinaConsumption1Id,
      tenantId: demoTenant.id,
      clientPackId: martinaPack.id,
      sessionNumber: 1,
      performedByProfessionalId: profLaura.id,
      allocatedValueCents: firstSessionShare,
      recordedByUserId: receptionist.id,
    },
    update: {},
  });

  await prisma.giftCard.upsert({
    where: {
      tenantId_code: { tenantId: demoTenant.id, code: "GIFT-DEMO-2026" },
    },
    create: {
      tenantId: demoTenant.id,
      code: "GIFT-DEMO-2026",
      type: "MONETARY_AMOUNT",
      initialAmountCents: 2500000n, // $25.000
      remainingAmountCents: 2500000n,
      purchaserName: "Sofía Amiga",
      recipientName: "Camila Gómez",
      recipientPhone: clientCamila.phone,
      recipientClientId: clientCamila.id,
      message: "¡Feliz cumpleaños! Disfrutá un mimo en Estética Demo.",
      expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60_000),
      status: "ACTIVE",
      createdByUserId: receptionist.id,
    },
    update: {},
  });

  await prisma.consentTemplate.upsert({
    where: { id: `seed_consent_tpl_general_${demoTenant.id}` },
    create: {
      id: `seed_consent_tpl_general_${demoTenant.id}`,
      tenantId: demoTenant.id,
      treatmentCategory: "GENERAL",
      title: "Consentimiento General y Ficha de Salud",
      version: 1,
      bodyText:
        "Declaro que la información proporcionada en mi ficha de salud es veraz y completa, y me comprometo a informar cualquier cambio en medicación, alergias, embarazo, lactancia o condiciones de la piel antes de cada sesión.\n\nAutorizo al equipo profesional de Estética Demo a realizar los tratamientos estéticos no invasivos acordados, comprendiendo los cuidados previos y posteriores recomendados.",
      validityMonths: 12,
      isActive: true,
    },
    update: {},
  });

  await prisma.consentTemplate.upsert({
    where: { id: `seed_consent_tpl_aparatologia_${demoTenant.id}` },
    create: {
      id: `seed_consent_tpl_aparatologia_${demoTenant.id}`,
      tenantId: demoTenant.id,
      treatmentCategory: "APARATOLOGIA",
      title: "Consentimiento Aparatología Estética",
      version: 1,
      bodyText:
        "He recibido información clara sobre el procedimiento de aparatología estética (Láser / Radiofrecuencia / Dermapen), sus posibles efectos transitorios esperados (eritema leve, sensibilidad temporal) y las contraindicaciones absolutas.\n\nConfirmo no haberme expuesto recientemente al sol sin protección ni haber utilizado activos fotosensibilizantes no declarados, y acepto seguir las indicaciones post-tratamiento.",
      validityMonths: 12,
      isActive: true,
    },
    update: {},
  });

  // ============================================================================
  // FASE 3A: INVENTORY (2 RESALE, 2 CABIN_BULK, 1 CABIN_UNIT vinculado a Dermapen)
  // ============================================================================
  const invSolar = await prisma.inventoryItem.upsert({
    where: { id: `seed_inv_solar_${demoTenant.id}` },
    create: {
      id: `seed_inv_solar_${demoTenant.id}`,
      tenantId: demoTenant.id,
      name: "Protector Solar FPS 50 Toque Seco",
      sku: "SK-FPS50",
      brand: "Dermaglós Pro",
      category: "Skincare",
      kind: "RESALE",
      unitLabel: "Frasco",
      currentStock: 6,
      minStock: 3,
      costCents: 1500000n,
      salePriceCents: 2800000n, // $28.000
      isActive: true,
    },
    update: {},
  });

  await prisma.inventoryItem.upsert({
    where: { id: `seed_inv_vitc_${demoTenant.id}` },
    create: {
      id: `seed_inv_vitc_${demoTenant.id}`,
      tenantId: demoTenant.id,
      name: "Serum Vitamina C 15%",
      sku: "SK-VITC15",
      brand: "Lidherma",
      category: "Skincare",
      kind: "RESALE",
      unitLabel: "Frasco",
      currentStock: 2, // <= minStock 3 -> alerta amarilla
      minStock: 3,
      costCents: 1850000n,
      salePriceCents: 3400000n, // $34.000
      isActive: true,
    },
    update: {},
  });

  await prisma.inventoryItem.upsert({
    where: { id: `seed_inv_gel_${demoTenant.id}` },
    create: {
      id: `seed_inv_gel_${demoTenant.id}`,
      tenantId: demoTenant.id,
      name: "Gel Neutro Conductor 1L",
      category: "Aparatología",
      kind: "CABIN_BULK",
      unitLabel: "Envase 1L",
      currentStock: 4,
      minStock: 2,
      costCents: 450000n,
      isActive: true,
    },
    update: {},
  });

  await prisma.inventoryItem.upsert({
    where: { id: `seed_inv_gloves_${demoTenant.id}` },
    create: {
      id: `seed_inv_gloves_${demoTenant.id}`,
      tenantId: demoTenant.id,
      name: "Guantes Nitrilo Caja x100",
      category: "Descartables",
      kind: "CABIN_BULK",
      unitLabel: "Caja x100",
      currentStock: 1, // <= minStock 2 -> alerta amarilla
      minStock: 2,
      costCents: 980000n,
      isActive: true,
    },
    update: {},
  });

  const invCartridge = await prisma.inventoryItem.upsert({
    where: { id: `seed_inv_dermapen_cart_${demoTenant.id}` },
    create: {
      id: `seed_inv_dermapen_cart_${demoTenant.id}`,
      tenantId: demoTenant.id,
      name: "Cartucho Descartable Dermapen",
      category: "Aparatología",
      kind: "CABIN_UNIT",
      unitLabel: "Cartucho",
      currentStock: 5,
      minStock: 3,
      costCents: 320000n,
      isActive: true,
    },
    update: {},
  });

  await prisma.serviceConsumable.upsert({
    where: {
      tenantId_serviceId_inventoryItemId: {
        tenantId: demoTenant.id,
        serviceId: svcDermapen.id,
        inventoryItemId: invCartridge.id,
      },
    },
    create: {
      tenantId: demoTenant.id,
      serviceId: svcDermapen.id,
      inventoryItemId: invCartridge.id,
      quantityPerSession: 1,
    },
    update: { quantityPerSession: 1 },
  });

  // ============================================================================
  // FASE 3A: RETENTION (Política + clienta inactiva 45d + cumpleaños en 3 días)
  // ============================================================================
  await prisma.tenantRetentionPolicy.upsert({
    where: { tenantId: demoTenant.id },
    create: { tenantId: demoTenant.id },
    update: {},
  });

  // Cumpleaños de Martina Silva en +3 días (en 1994) para ver en Radar Cumpleaños
  const birthdayIn3Key = addDaysToDateKey(todayKey, 3);
  const martinaBirthKey = `1994-${birthdayIn3Key.slice(5)}`;
  await prisma.client.update({
    where: { id: clientMartina.id },
    data: { birthDate: parseDateKeyToUtcMidnight(martinaBirthKey) },
  });

  // Clienta inactiva hace 45 días sin turno futuro (para ver en Inactivas y Retoques)
  const clientValentina = await prisma.client.upsert({
    where: { id: `seed_client_valentina_${demoTenant.id}` },
    create: {
      id: `seed_client_valentina_${demoTenant.id}`,
      tenantId: demoTenant.id,
      firstName: "Valentina",
      lastName: "Morales",
      phone: "+54 9 11 5555-3003",
      email: "valentina.morales@ejemplo.local",
      notes: "Clienta demo para radar de inactivas (45d) y retoques.",
      isActive: true,
    },
    update: { isActive: true },
  });

  const inactiveDateKey = addDaysToDateKey(todayKey, -45);
  const inactiveStartUtc = tenantDateTimeToUtc(inactiveDateKey, "11:00", TENANT_TZ);
  const inactiveEndUtc = tenantDateTimeToUtc(inactiveDateKey, "11:50", TENANT_TZ);
  const inactiveApptId = `seed_appt_inactive_valentina_${demoTenant.id}`;

  await prisma.appointment.upsert({
    where: { id: inactiveApptId },
    create: {
      id: inactiveApptId,
      tenantId: demoTenant.id,
      clientId: clientValentina.id,
      startsAt: inactiveStartUtc,
      endsAt: inactiveEndUtc,
      status: "COMPLETED",
      expectedDepositCents: 0n,
      paidDepositCents: 0n,
      depositStatus: "NOT_REQUIRED",
      notes: "Visita histórica completada hace 45 días (demo Retención).",
      items: {
        create: [
          {
            id: `seed_appt_item_inactive_valentina_${demoTenant.id}`,
            tenantId: demoTenant.id,
            sortOrder: 0,
            serviceId: svcLimpieza.id,
            professionalId: profLaura.id,
            roomId: room1.id,
            startAt: inactiveStartUtc,
            endAt: inactiveEndUtc,
            bufferAfterMin: 10,
            itemStatus: "COMPLETED",
            listPriceCents: svcLimpieza.priceCents,
          },
        ],
      },
    },
    update: {},
  });

  // ============================================================================
  // FASE 3B: COMMISSIONS (Política, 2 reglas reales y 1 venta PAID con producto vendido por Laura)
  // ============================================================================
  await prisma.tenantCommissionPolicy.upsert({
    where: { tenantId: demoTenant.id },
    create: {
      tenantId: demoTenant.id,
      defaultServiceBps: 3000,
      defaultEquipmentServiceBps: 2000,
      defaultProductSaleBps: 1000,
      packSaleCommissionEnabled: true,
      defaultPackSaleBps: 500,
      deductCashDiscountFromBase: false,
    },
    update: {},
  });

  await prisma.commissionRule.upsert({
    where: { id: `seed_comm_rule_laser_${demoTenant.id}` },
    create: {
      id: `seed_comm_rule_laser_${demoTenant.id}`,
      tenantId: demoTenant.id,
      professionalId: null,
      serviceId: svcLaser.id,
      scope: "SERVICE_WITH_EQUIPMENT",
      rateBps: 1500, // 15% global en Depilación Láser
      isActive: true,
    },
    update: {},
  });

  await prisma.commissionRule.upsert({
    where: { id: `seed_comm_rule_sofi_cejas_${demoTenant.id}` },
    create: {
      id: `seed_comm_rule_sofi_cejas_${demoTenant.id}`,
      tenantId: demoTenant.id,
      professionalId: profSofi.id,
      serviceId: svcPerfilado.id,
      scope: "SERVICE",
      rateBps: 3500, // 35% para Sofi en Perfilado de cejas
      isActive: true,
    },
    update: {},
  });

  const demoProductSaleId = `seed_sale_product_laura_${demoTenant.id}`;
  const existingProductSale = await prisma.sale.findUnique({
    where: { id: demoProductSaleId },
    select: { id: true },
  });

  if (!existingProductSale) {
    const productPrice = invSolar.salePriceCents ?? 2800000n;
    await prisma.sale.create({
      data: {
        id: demoProductSaleId,
        tenantId: demoTenant.id,
        clientId: clientCamila.id,
        status: "PAID",
        listSubtotalCents: productPrice,
        manualDiscountCents: 0n,
        netSubtotalCents: productPrice,
        appliedDepositCents: 0n,
        totalPaidAppliedCents: productPrice,
        totalCollectedCents: productPrice,
        balanceDueCents: 0n,
        notes: "Venta demo producto reventa recomendada por Laura.",
        createdByUserId: receptionist.id,
        items: {
          create: [
            {
              id: `seed_sale_item_product_laura_${demoTenant.id}`,
              tenantId: demoTenant.id,
              itemType: "PRODUCT",
              productId: invSolar.id,
              professionalId: profLaura.id,
              description: invSolar.name,
              quantity: 1,
              unitListPriceCents: productPrice,
              discountCents: 0n,
              netTotalCents: productPrice,
            },
          ],
        },
        payments: {
          create: [
            {
              id: `seed_payment_product_laura_${demoTenant.id}`,
              tenantId: demoTenant.id,
              cashRegisterSessionId: openCashSession.id,
              kind: "SALE_PAYMENT",
              paymentMethod: "TRANSFER",
              appliedToDebtCents: productPrice,
              adjustmentBps: 0,
              adjustmentCents: 0n,
              collectedAmountCents: productPrice,
              reference: "DEMO-TRF-001",
              recordedByUserId: receptionist.id,
            },
          ],
        },
      },
    });
  }

  const existingSeedAudit = await prisma.auditLog.findFirst({
    where: {
      tenantId: demoTenant.id,
      action: "SEED_FASE3B_INITIALIZED",
      entity: "Tenant",
      entityId: demoTenant.id,
    },
    select: { id: true },
  });

  if (!existingSeedAudit) {
    await prisma.auditLog.create({
      data: {
        tenantId: demoTenant.id,
        userId: superAdmin.id,
        action: "SEED_FASE3B_INITIALIZED",
        entity: "Tenant",
        entityId: demoTenant.id,
        metadata: {
          enabledModulesCount: DEMO_ENABLED_MODULES.size,
          laserEventDate: laserDateKey,
          chainedDemoDate: demoVisitDateKey,
          clinicalDemoClient: clientCamila.id,
          openCashSessionId: openCashSession.id,
          martinaPackId: martinaPack.id,
          demoGiftCardCode: "GIFT-DEMO-2026",
          inactiveDemoClient: clientValentina.id,
          demoProductSaleId,
        },
      },
    });
  }

  console.log("Seed idempotente (Fase 0 + 1A + 1B + 1C + 2 + 3A + 3B · 9/9 módulos) completado:");
  console.log(`  - SUPER_ADMIN:  ${superAdmin.email}`);
  console.log(`  - OWNER:        ${demoOwner.email} (${demoOwner.name}, vinculada a Professional)`);
  console.log(`  - RECEPTIONIST: ${receptionist.email}`);
  console.log(`  - PROFESSIONAL: ${lauraUser.email} / ${sofiUser.email}`);
  console.log(`  - Jornada Láser (Externa + Láser Soprano): ${laserDateKey}`);
  console.log(`  - Visita encadenada demo: ${demoVisitDateKey} 10:00–11:20`);
  console.log("  - Ficha Clínica demo: Camila (2 alertas rojas + revisión vencida + evolución previa), Martina (consentimiento vigente)");
  console.log("  - Caja demo: ABIERTA con $20.000 cambio inicial, medios (-10% Efectivo, +15% Crédito), 1 venta producto ($28.000) y 1 gasto chico ($4.500)");
  console.log("  - Packs & Gift Cards demo: 2 plantillas, Pack Martina (1/6 usada, 5 disp.), Gift Card GIFT-DEMO-2026 ($25.000), 2 plantillas de consentimiento digital");
  console.log("  - Stock demo: 2 RESALE (1 en alerta), 2 CABIN_BULK (1 en alerta), 1 CABIN_UNIT (Cartucho Dermapen vinculado a Dermapen)");
  console.log(`  - Retención demo: Valentina inactiva hace 45d (${inactiveDateKey}, Limpieza facial) + Martina cumple en 3 días (${birthdayIn3Key})`);
  console.log("  - Comisiones demo: política 30%/20%/10%/5% + 2 reglas (Láser 15% global, Sofi Perfilado 35%) + venta producto Laura ($28.000)");
}

main()
  .catch((error) => {
    console.error("Error ejecutando seed:", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
