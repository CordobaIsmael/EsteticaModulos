import type { Role } from "@prisma/client";
import { recordAuditLog } from "@/core/audit/service";
import { prisma } from "@/core/db/prisma";
import { AppError, ForbiddenError } from "@/core/errors";
import { clientSchema } from "@/modules/clients/schemas";
import { parseDateKeyToUtcMidnight, utcDateToDateKey } from "@/shared/lib/date";

export interface ClientDirectoryItem {
  id: string;
  firstName: string;
  lastName: string;
  fullName: string;
  phone: string;
  email: string | null;
  birthDate: string | null;
  notes: string | null;
  isActive: boolean;
  appointmentsCount: number;
}

/**
 * Guardia anti-fuga obligatoria en dominio: PROFESSIONAL no puede listar ni buscar
 * el directorio general de clientas.
 */
export function assertClientsDirectoryAccess(actorRole: Role): void {
  if (actorRole === "PROFESSIONAL") {
    throw new ForbiddenError(
      "El rol PROFESSIONAL no tiene acceso al directorio general de clientes."
    );
  }
}

export async function listClients(params: {
  tenantId: string;
  actorRole: Role;
  query?: string;
  includeInactive?: boolean;
}): Promise<ClientDirectoryItem[]> {
  assertClientsDirectoryAccess(params.actorRole);

  const q = params.query?.trim() ?? "";

  const rows = await prisma.client.findMany({
    where: {
      tenantId: params.tenantId,
      ...(params.includeInactive ? {} : { isActive: true }),
      ...(q.length > 0
        ? {
            OR: [
              { firstName: { contains: q, mode: "insensitive" } },
              { lastName: { contains: q, mode: "insensitive" } },
              { phone: { contains: q, mode: "insensitive" } },
              { email: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    include: {
      _count: { select: { appointments: true } },
    },
    orderBy: [{ isActive: "desc" }, { lastName: "asc" }, { firstName: "asc" }],
    take: 200,
  });

  return rows.map((c) => ({
    id: c.id,
    firstName: c.firstName,
    lastName: c.lastName,
    fullName: `${c.firstName} ${c.lastName}`,
    phone: c.phone,
    email: c.email,
    birthDate: c.birthDate ? utcDateToDateKey(c.birthDate) : null,
    notes: c.notes,
    isActive: c.isActive,
    appointmentsCount: c._count.appointments,
  }));
}

export async function saveClient(params: {
  tenantId: string;
  actorUserId: string;
  actorRole: Role;
  input: unknown;
}) {
  assertClientsDirectoryAccess(params.actorRole);
  const data = clientSchema.parse(params.input);

  return prisma.$transaction(async (tx) => {
    const birthDate = data.birthDate
      ? parseDateKeyToUtcMidnight(data.birthDate)
      : null;

    if (data.id) {
      const existing = await tx.client.findFirst({
        where: { id: data.id, tenantId: params.tenantId },
        select: { id: true },
      });
      if (!existing) {
        throw new AppError("Clienta no encontrada.", 404, "NOT_FOUND");
      }

      const updated = await tx.client.update({
        where: { id: existing.id },
        data: {
          firstName: data.firstName,
          lastName: data.lastName,
          phone: data.phone,
          email: data.email,
          birthDate,
          notes: data.notes,
          isActive: data.isActive,
        },
      });

      await recordAuditLog(
        {
          tenantId: params.tenantId,
          userId: params.actorUserId,
          action: "CLIENT_UPDATED",
          entity: "Client",
          entityId: updated.id,
        },
        tx
      );
      return updated;
    }

    const created = await tx.client.create({
      data: {
        tenantId: params.tenantId,
        firstName: data.firstName,
        lastName: data.lastName,
        phone: data.phone,
        email: data.email,
        birthDate,
        notes: data.notes,
        isActive: data.isActive,
      },
    });

    await recordAuditLog(
      {
        tenantId: params.tenantId,
        userId: params.actorUserId,
        action: "CLIENT_CREATED",
        entity: "Client",
        entityId: created.id,
      },
      tx
    );
    return created;
  });
}
