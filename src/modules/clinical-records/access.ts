import type { Role } from "@prisma/client";
import { prisma } from "@/core/db/prisma";
import { AppError, ForbiddenError } from "@/core/errors";

export interface ClinicalActor {
  userId: string;
  role: Role;
  isSuperAdmin?: boolean;
}

/**
 * Helper obligatorio de autorización clínica (anti-fuga):
 * - OWNER, RECEPTIONIST y SUPER_ADMIN (soporte): acceso completo dentro del tenant.
 * - PROFESSIONAL: únicamente si existe al menos un AppointmentItem en ese tenant
 *   para esa clientId asignado al Professional vinculado al usuario.
 * - Valida siempre que la clientId pertenezca al tenantId.
 */
export async function assertCanAccessClientClinical(
  auth: ClinicalActor,
  tenantId: string,
  clientId: string
): Promise<void> {
  const client = await prisma.client.findFirst({
    where: { id: clientId, tenantId },
    select: { id: true },
  });

  if (!client) {
    throw new AppError("Clienta no encontrada en esta estética.", 404, "NOT_FOUND");
  }

  if (
    auth.isSuperAdmin ||
    auth.role === "OWNER" ||
    auth.role === "RECEPTIONIST"
  ) {
    return;
  }

  const linkedProf = await prisma.professional.findFirst({
    where: { tenantId, userId: auth.userId, isActive: true },
    select: { id: true },
  });

  if (!linkedProf) {
    throw new ForbiddenError(
      "Tu usuario no tiene perfil de profesional activo vinculado."
    );
  }

  const assignedTurn = await prisma.appointmentItem.findFirst({
    where: {
      tenantId,
      professionalId: linkedProf.id,
      appointment: {
        tenantId,
        clientId,
      },
    },
    select: { id: true },
  });

  if (!assignedTurn) {
    throw new ForbiddenError(
      "Solo podés acceder a la ficha clínica de clientas que tengan turnos asignados con vos."
    );
  }
}

/**
 * Control de acceso por prefijo de StorageProvider para `/api/t/[slug]/storage/signed`:
 * - `tenants/<tenantId>/deposits/...` -> exclusivo OWNER / RECEPTIONIST / SUPER_ADMIN (PROFESSIONAL => 403).
 * - `tenants/<tenantId>/clinical/<clientId>/...` -> OWNER / RECEPTIONIST / SUPER_ADMIN, o PROFESSIONAL
 *   únicamente si pasa `assertCanAccessClientClinical(auth, tenantId, clientId)`.
 */
export async function assertCanAccessSignedStorageKey(params: {
  auth: ClinicalActor;
  tenantId: string;
  key: string;
}): Promise<void> {
  const { auth, tenantId, key } = params;
  const tenantPrefix = `tenants/${tenantId}/`;

  if (!key.startsWith(tenantPrefix)) {
    throw new ForbiddenError("Acceso denegado a recurso de otro tenant.");
  }

  const relativePath = key.slice(tenantPrefix.length);

  if (relativePath.startsWith("deposits/")) {
    if (
      auth.isSuperAdmin ||
      auth.role === "OWNER" ||
      auth.role === "RECEPTIONIST"
    ) {
      return;
    }
    throw new ForbiddenError(
      "El rol PROFESSIONAL no tiene acceso a comprobantes de señas."
    );
  }

  if (relativePath.startsWith("expenses/")) {
    if (
      auth.isSuperAdmin ||
      auth.role === "OWNER" ||
      auth.role === "RECEPTIONIST"
    ) {
      return;
    }
    throw new ForbiddenError(
      "El rol PROFESSIONAL no tiene acceso a comprobantes de gastos."
    );
  }

  if (relativePath.startsWith("clinical/")) {
    const segments = relativePath.split("/");
    const clientId = segments[1];
    if (!clientId) {
      throw new ForbiddenError("Ruta de recurso clínico inválida.");
    }
    await assertCanAccessClientClinical(auth, tenantId, clientId);
    return;
  }

  throw new ForbiddenError("Prefijo de archivo no autorizado.");
}
