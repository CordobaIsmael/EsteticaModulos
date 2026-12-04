import type { DepositType } from "@prisma/client";
import { recordAuditLog } from "@/core/audit/service";
import { prisma } from "@/core/db/prisma";
import { AppError, ValidationError } from "@/core/errors";
import {
  equipmentDateOverrideSchema,
  equipmentSchema,
  professionalDateOverrideSchema,
  professionalSchema,
  replaceProfessionalSchedulesSchema,
  roomSchema,
  serviceSchema,
} from "@/modules/catalog/schemas";
import { parseDateKeyToUtcMidnight, utcDateToDateKey } from "@/shared/lib/date";
import {
  bigintCentsToSafeNumber,
  numberCentsToBigInt,
} from "@/shared/lib/money";

export function calculateServiceDepositCents(service: {
  priceCents: bigint;
  depositType: DepositType;
  depositFixedCents: bigint | null;
  depositPercent: number | null;
}): bigint {
  if (service.depositType === "NONE") {
    return 0n;
  }
  if (service.depositType === "FIXED") {
    return service.depositFixedCents ?? 0n;
  }
  const percent = BigInt(service.depositPercent ?? 0);
  // Redondeo al centavo más cercano sin punto flotante
  return (service.priceCents * percent + 50n) / 100n;
}

export async function getCatalogOverview(tenantId: string) {
  const [professionals, rooms, equipments, services, members] =
    await Promise.all([
      prisma.professional.findMany({
        where: { tenantId },
        include: {
          user: { select: { id: true, name: true, email: true } },
          schedules: { orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }] },
          dateOverrides: { orderBy: [{ date: "desc" }, { startTime: "asc" }] },
        },
        orderBy: [{ isActive: "desc" }, { name: "asc" }],
      }),
      prisma.room.findMany({
        where: { tenantId },
        orderBy: [{ isActive: "desc" }, { name: "asc" }],
      }),
      prisma.equipment.findMany({
        where: { tenantId },
        include: {
          dateOverrides: { orderBy: [{ date: "desc" }, { startTime: "asc" }] },
        },
        orderBy: [{ isActive: "desc" }, { name: "asc" }],
      }),
      prisma.service.findMany({
        where: { tenantId },
        include: {
          professionals: { select: { professionalId: true } },
          rooms: { select: { roomId: true } },
          equipments: { select: { equipmentId: true } },
        },
        orderBy: [{ isActive: "desc" }, { category: "asc" }, { name: "asc" }],
      }),
      prisma.tenantMembership.findMany({
        where: { tenantId, isActive: true },
        include: {
          user: { select: { id: true, name: true, email: true } },
        },
        orderBy: { createdAt: "asc" },
      }),
    ]);

  return {
    professionals: professionals.map((p) => ({
      id: p.id,
      userId: p.userId,
      userEmail: p.user?.email ?? null,
      name: p.name,
      phone: p.phone,
      colorHex: p.colorHex,
      type: p.type,
      isActive: p.isActive,
      schedules: p.schedules.map((s) => ({
        id: s.id,
        dayOfWeek: s.dayOfWeek,
        startTime: s.startTime,
        endTime: s.endTime,
      })),
      dateOverrides: p.dateOverrides.map((o) => ({
        id: o.id,
        date: utcDateToDateKey(o.date),
        isAvailable: o.isAvailable,
        startTime: o.startTime,
        endTime: o.endTime,
        reason: o.reason,
      })),
    })),
    rooms: rooms.map((r) => ({
      id: r.id,
      name: r.name,
      category: r.category,
      isActive: r.isActive,
    })),
    equipments: equipments.map((e) => ({
      id: e.id,
      name: e.name,
      ownershipType: e.ownershipType,
      isActive: e.isActive,
      dateOverrides: e.dateOverrides.map((o) => ({
        id: o.id,
        date: utcDateToDateKey(o.date),
        isAvailable: o.isAvailable,
        startTime: o.startTime,
        endTime: o.endTime,
        reason: o.reason,
      })),
    })),
    services: services.map((s) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      durationMin: s.durationMin,
      bufferAfterMin: s.bufferAfterMin,
      priceCents: bigintCentsToSafeNumber(s.priceCents),
      depositType: s.depositType,
      depositFixedCents:
        s.depositFixedCents !== null
          ? bigintCentsToSafeNumber(s.depositFixedCents)
          : null,
      depositPercent: s.depositPercent,
      suggestedDepositCents: bigintCentsToSafeNumber(
        calculateServiceDepositCents(s)
      ),
      recommendedReturnDays: s.recommendedReturnDays,
      requiresConsent: s.requiresConsent,
      isActive: s.isActive,
      professionalIds: s.professionals.map((p) => p.professionalId),
      roomIds: s.rooms.map((r) => r.roomId),
      equipmentIds: s.equipments.map((e) => e.equipmentId),
    })),
    members: members.map((m) => ({
      userId: m.user.id,
      name: m.user.name,
      email: m.user.email,
      role: m.role,
    })),
  };
}

export async function saveProfessional(params: {
  tenantId: string;
  actorUserId: string;
  input: unknown;
}) {
  const data = professionalSchema.parse(params.input);

  if (data.userId) {
    const membership = await prisma.tenantMembership.findUnique({
      where: {
        tenantId_userId: { tenantId: params.tenantId, userId: data.userId },
      },
      select: { id: true, isActive: true },
    });
    if (!membership || !membership.isActive) {
      throw new ValidationError(
        "El usuario seleccionado no tiene membresía activa en esta estética."
      );
    }

    const existingLink = await prisma.professional.findFirst({
      where: {
        tenantId: params.tenantId,
        userId: data.userId,
        ...(data.id ? { NOT: { id: data.id } } : {}),
      },
      select: { id: true },
    });
    if (existingLink) {
      throw new AppError(
        "Ese usuario ya está vinculado a otra profesional de esta estética.",
        409,
        "USER_ALREADY_LINKED"
      );
    }
  }

  return prisma.$transaction(async (tx) => {
    if (data.id) {
      const existing = await tx.professional.findFirst({
        where: { id: data.id, tenantId: params.tenantId },
        select: { id: true },
      });
      if (!existing) {
        throw new AppError("Profesional no encontrada.", 404, "NOT_FOUND");
      }

      const updated = await tx.professional.update({
        where: { id: existing.id },
        data: {
          userId: data.userId,
          name: data.name,
          phone: data.phone,
          colorHex: data.colorHex,
          type: data.type,
          isActive: data.isActive,
        },
      });

      await recordAuditLog(
        {
          tenantId: params.tenantId,
          userId: params.actorUserId,
          action: "PROFESSIONAL_UPDATED",
          entity: "Professional",
          entityId: updated.id,
          metadata: { name: updated.name, type: updated.type },
        },
        tx
      );
      return updated;
    }

    const created = await tx.professional.create({
      data: {
        tenantId: params.tenantId,
        userId: data.userId,
        name: data.name,
        phone: data.phone,
        colorHex: data.colorHex,
        type: data.type,
        isActive: data.isActive,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "PROFESSIONAL_CREATED",
        entity: "Professional",
        entityId: created.id,
        metadata: { name: created.name, type: created.type },
      },
      tx
    );
    return created;
  });
}

export async function replaceProfessionalSchedules(params: {
  tenantId: string;
  actorUserId: string;
  input: unknown;
}) {
  const data = replaceProfessionalSchedulesSchema.parse(params.input);

  const prof = await prisma.professional.findFirst({
    where: { id: data.professionalId, tenantId: params.tenantId },
    select: { id: true, name: true },
  });
  if (!prof) {
    throw new AppError("Profesional no encontrada.", 404, "NOT_FOUND");
  }

  return prisma.$transaction(async (tx) => {
    await tx.professionalSchedule.deleteMany({
      where: { tenantId: params.tenantId, professionalId: prof.id },
    });

    if (data.slots.length > 0) {
      await tx.professionalSchedule.createMany({
        data: data.slots.map((slot) => ({
          tenantId: params.tenantId,
          professionalId: prof.id,
          dayOfWeek: slot.dayOfWeek,
          startTime: slot.startTime,
          endTime: slot.endTime,
        })),
      });
    }

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "PROFESSIONAL_SCHEDULES_UPDATED",
        entity: "Professional",
        entityId: prof.id,
        metadata: { slotsCount: data.slots.length },
      },
      tx
    );
  });
}

export async function addProfessionalDateOverride(params: {
  tenantId: string;
  actorUserId: string;
  input: unknown;
}) {
  const data = professionalDateOverrideSchema.parse(params.input);

  const prof = await prisma.professional.findFirst({
    where: { id: data.professionalId, tenantId: params.tenantId },
    select: { id: true },
  });
  if (!prof) {
    throw new AppError("Profesional no encontrada.", 404, "NOT_FOUND");
  }

  return prisma.$transaction(async (tx) => {
    const created = await tx.professionalDateOverride.create({
      data: {
        tenantId: params.tenantId,
        professionalId: prof.id,
        date: parseDateKeyToUtcMidnight(data.date),
        isAvailable: data.isAvailable,
        startTime: data.startTime ?? null,
        endTime: data.endTime ?? null,
        reason: data.reason,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "PROFESSIONAL_OVERRIDE_CREATED",
        entity: "ProfessionalDateOverride",
        entityId: created.id,
        metadata: {
          professionalId: prof.id,
          date: data.date,
          isAvailable: data.isAvailable,
        },
      },
      tx
    );

    return created;
  });
}

export async function deleteProfessionalDateOverride(params: {
  tenantId: string;
  overrideId: string;
}) {
  const deleted = await prisma.professionalDateOverride.deleteMany({
    where: { id: params.overrideId, tenantId: params.tenantId },
  });
  if (deleted.count === 0) {
    throw new AppError("Excepción horaria no encontrada.", 404, "NOT_FOUND");
  }
}

export async function saveRoom(params: {
  tenantId: string;
  actorUserId: string;
  input: unknown;
}) {
  const data = roomSchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    if (data.id) {
      const existing = await tx.room.findFirst({
        where: { id: data.id, tenantId: params.tenantId },
        select: { id: true },
      });
      if (!existing) {
        throw new AppError("Cabina no encontrada.", 404, "NOT_FOUND");
      }

      const updated = await tx.room.update({
        where: { id: existing.id },
        data: {
          name: data.name,
          category: data.category,
          isActive: data.isActive,
        },
      });

      await recordAuditLog(
        {
          tenantId: params.tenantId,
          userId: params.actorUserId,
          action: "ROOM_UPDATED",
          entity: "Room",
          entityId: updated.id,
        },
        tx
      );
      return updated;
    }

    const created = await tx.room.create({
      data: {
        tenantId: params.tenantId,
        name: data.name,
        category: data.category,
        isActive: data.isActive,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "ROOM_CREATED",
        entity: "Room",
        entityId: created.id,
      },
      tx
    );
    return created;
  });
}

export async function saveEquipment(params: {
  tenantId: string;
  actorUserId: string;
  input: unknown;
}) {
  const data = equipmentSchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    if (data.id) {
      const existing = await tx.equipment.findFirst({
        where: { id: data.id, tenantId: params.tenantId },
        select: { id: true },
      });
      if (!existing) {
        throw new AppError("Equipo no encontrado.", 404, "NOT_FOUND");
      }

      const updated = await tx.equipment.update({
        where: { id: existing.id },
        data: {
          name: data.name,
          ownershipType: data.ownershipType,
          isActive: data.isActive,
        },
      });

      await recordAuditLog(
        {
          tenantId: params.tenantId,
          userId: params.actorUserId,
          action: "EQUIPMENT_UPDATED",
          entity: "Equipment",
          entityId: updated.id,
        },
        tx
      );
      return updated;
    }

    const created = await tx.equipment.create({
      data: {
        tenantId: params.tenantId,
        name: data.name,
        ownershipType: data.ownershipType,
        isActive: data.isActive,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "EQUIPMENT_CREATED",
        entity: "Equipment",
        entityId: created.id,
      },
      tx
    );
    return created;
  });
}

export async function addEquipmentDateOverride(params: {
  tenantId: string;
  actorUserId: string;
  input: unknown;
}) {
  const data = equipmentDateOverrideSchema.parse(params.input);

  const equipment = await prisma.equipment.findFirst({
    where: { id: data.equipmentId, tenantId: params.tenantId },
    select: { id: true },
  });
  if (!equipment) {
    throw new AppError("Equipo no encontrado.", 404, "NOT_FOUND");
  }

  return prisma.$transaction(async (tx) => {
    const created = await tx.equipmentDateOverride.create({
      data: {
        tenantId: params.tenantId,
        equipmentId: equipment.id,
        date: parseDateKeyToUtcMidnight(data.date),
        isAvailable: data.isAvailable,
        startTime: data.startTime ?? null,
        endTime: data.endTime ?? null,
        reason: data.reason,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "EQUIPMENT_OVERRIDE_CREATED",
        entity: "EquipmentDateOverride",
        entityId: created.id,
        metadata: {
          equipmentId: equipment.id,
          date: data.date,
          isAvailable: data.isAvailable,
        },
      },
      tx
    );
    return created;
  });
}

export async function deleteEquipmentDateOverride(params: {
  tenantId: string;
  overrideId: string;
}) {
  const deleted = await prisma.equipmentDateOverride.deleteMany({
    where: { id: params.overrideId, tenantId: params.tenantId },
  });
  if (deleted.count === 0) {
    throw new AppError("Excepción de equipo no encontrada.", 404, "NOT_FOUND");
  }
}

export async function saveService(params: {
  tenantId: string;
  actorUserId: string;
  input: unknown;
}) {
  const data = serviceSchema.parse(params.input);
  const uniqueProfIds = Array.from(new Set(data.professionalIds));
  const uniqueRoomIds = Array.from(new Set(data.roomIds));
  const uniqueEquipIds = Array.from(new Set(data.equipmentIds));

  // Verificar pertenencia de todos los recursos al mismo tenantId
  const [validProfs, validRooms, validEquips] = await Promise.all([
    uniqueProfIds.length > 0
      ? prisma.professional.count({
          where: { tenantId: params.tenantId, id: { in: uniqueProfIds } },
        })
      : Promise.resolve(0),
    uniqueRoomIds.length > 0
      ? prisma.room.count({
          where: { tenantId: params.tenantId, id: { in: uniqueRoomIds } },
        })
      : Promise.resolve(0),
    uniqueEquipIds.length > 0
      ? prisma.equipment.count({
          where: { tenantId: params.tenantId, id: { in: uniqueEquipIds } },
        })
      : Promise.resolve(0),
  ]);

  if (
    validProfs !== uniqueProfIds.length ||
    validRooms !== uniqueRoomIds.length ||
    validEquips !== uniqueEquipIds.length
  ) {
    throw new ValidationError(
      "Uno o más recursos seleccionados no pertenecen a esta estética."
    );
  }

  const priceCents = numberCentsToBigInt(data.priceCents);
  const depositFixedCents =
    data.depositType === "FIXED" && data.depositFixedCents != null
      ? numberCentsToBigInt(data.depositFixedCents)
      : null;
  const depositPercent =
    data.depositType === "PERCENTAGE" ? (data.depositPercent ?? null) : null;

  return prisma.$transaction(async (tx) => {
    let serviceId: string;

    if (data.id) {
      const existing = await tx.service.findFirst({
        where: { id: data.id, tenantId: params.tenantId },
        select: { id: true },
      });
      if (!existing) {
        throw new AppError("Servicio no encontrado.", 404, "NOT_FOUND");
      }

      await tx.service.update({
        where: { id: existing.id },
        data: {
          name: data.name,
          category: data.category,
          durationMin: data.durationMin,
          bufferAfterMin: data.bufferAfterMin,
          priceCents,
          depositType: data.depositType,
          depositFixedCents,
          depositPercent,
          recommendedReturnDays: data.recommendedReturnDays ?? null,
          requiresConsent: data.requiresConsent,
          isActive: data.isActive,
        },
      });
      serviceId = existing.id;

      await Promise.all([
        tx.serviceProfessional.deleteMany({ where: { serviceId } }),
        tx.serviceRoom.deleteMany({ where: { serviceId } }),
        tx.serviceEquipment.deleteMany({ where: { serviceId } }),
      ]);
    } else {
      const created = await tx.service.create({
        data: {
          tenantId: params.tenantId,
          name: data.name,
          category: data.category,
          durationMin: data.durationMin,
          bufferAfterMin: data.bufferAfterMin,
          priceCents,
          depositType: data.depositType,
          depositFixedCents,
          depositPercent,
          recommendedReturnDays: data.recommendedReturnDays ?? null,
          requiresConsent: data.requiresConsent,
          isActive: data.isActive,
        },
      });
      serviceId = created.id;
    }

    if (uniqueProfIds.length > 0) {
      await tx.serviceProfessional.createMany({
        data: uniqueProfIds.map((professionalId) => ({
          tenantId: params.tenantId,
          serviceId,
          professionalId,
        })),
      });
    }
    if (uniqueRoomIds.length > 0) {
      await tx.serviceRoom.createMany({
        data: uniqueRoomIds.map((roomId) => ({
          tenantId: params.tenantId,
          serviceId,
          roomId,
        })),
      });
    }
    if (uniqueEquipIds.length > 0) {
      await tx.serviceEquipment.createMany({
        data: uniqueEquipIds.map((equipmentId) => ({
          tenantId: params.tenantId,
          serviceId,
          equipmentId,
        })),
      });
    }

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: data.id ? "SERVICE_UPDATED" : "SERVICE_CREATED",
        entity: "Service",
        entityId: serviceId,
        metadata: { name: data.name, priceCents: data.priceCents },
      },
      tx
    );

    return { id: serviceId };
  });
}
