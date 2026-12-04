import { ResourceConflictError } from "@/core/errors";
import { formatTimeInTenantTz } from "@/shared/lib/date";

export interface CandidateBlock {
  sortOrder: number;
  serviceName: string;
  professionalId: string;
  professionalName: string;
  roomId: string | null;
  roomName: string | null;
  equipmentIds: readonly string[];
  equipmentNamesById: ReadonlyMap<string, string>;
  startAt: Date;
  endAt: Date;
  bufferAfterMin: number;
}

export interface ExistingActiveBlock {
  id: string;
  appointmentId: string;
  professionalId: string;
  professionalName: string;
  roomId: string | null;
  roomName: string | null;
  equipmentIds: readonly string[];
  equipmentNamesById: ReadonlyMap<string, string>;
  startAt: Date;
  endAt: Date;
  bufferAfterMin: number;
}

export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}

export function intervalsOverlap(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date
): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

/**
 * Valida que los bloques encadenados de la misma visita no se solapen entre sí
 * para la clienta en [startAt, endAt).
 * (Nota aprobada: se omite el buffer intermedio entre bloques consecutivos de la
 * misma visita que comparten recurso; el buffer sí aplica contra otros turnos).
 */
export function assertNoInternalVisitOverlap(
  blocks: readonly CandidateBlock[],
  timezone: string
): void {
  const sorted = [...blocks].sort(
    (a, b) => a.startAt.getTime() - b.startAt.getTime()
  );

  for (let i = 0; i < sorted.length; i++) {
    const current = sorted[i]!;
    if (current.endAt.getTime() <= current.startAt.getTime()) {
      throw new ResourceConflictError(
        `El bloque "${current.serviceName}" tiene una hora de fin igual o anterior al inicio.`,
        {
          resourceType: "CLIENT",
          resourceId: "visit",
          resourceName: current.serviceName,
          conflictStart: formatTimeInTenantTz(current.startAt, timezone),
          conflictEnd: formatTimeInTenantTz(current.endAt, timezone),
        }
      );
    }

    for (let j = i + 1; j < sorted.length; j++) {
      const next = sorted[j]!;
      if (
        intervalsOverlap(
          current.startAt,
          current.endAt,
          next.startAt,
          next.endAt
        )
      ) {
        const startLabel = formatTimeInTenantTz(next.startAt, timezone);
        const endLabel = formatTimeInTenantTz(current.endAt, timezone);
        throw new ResourceConflictError(
          `Los servicios encadenados "${current.serviceName}" y "${next.serviceName}" se solapan entre ${startLabel} y ${endLabel}.`,
          {
            resourceType: "CLIENT",
            resourceId: "visit",
            resourceName: `${current.serviceName} / ${next.serviceName}`,
            conflictStart: startLabel,
            conflictEnd: endLabel,
          }
        );
      }
    }
  }
}

/**
 * Valida que ningún bloque candidato colisione contra turnos activos existentes en
 * [startAt, endAt + bufferAfterMin) sobre profesional, cabina o aparatología.
 */
export function assertNoExternalResourceConflicts(params: {
  candidates: readonly CandidateBlock[];
  existingBlocks: readonly ExistingActiveBlock[];
  timezone: string;
}): void {
  const { candidates, existingBlocks, timezone } = params;

  for (const candidate of candidates) {
    const candidateOccupiedEnd = addMinutes(
      candidate.endAt,
      candidate.bufferAfterMin
    );

    for (const existing of existingBlocks) {
      const existingOccupiedEnd = addMinutes(
        existing.endAt,
        existing.bufferAfterMin
      );

      if (
        !intervalsOverlap(
          candidate.startAt,
          candidateOccupiedEnd,
          existing.startAt,
          existingOccupiedEnd
        )
      ) {
        continue;
      }

      const startLabel = formatTimeInTenantTz(existing.startAt, timezone);
      const endLabel = formatTimeInTenantTz(existingOccupiedEnd, timezone);

      if (candidate.professionalId === existing.professionalId) {
        throw new ResourceConflictError(
          `La profesional ${candidate.professionalName} ya está ocupada de ${startLabel} a ${endLabel}.`,
          {
            resourceType: "PROFESSIONAL",
            resourceId: candidate.professionalId,
            resourceName: candidate.professionalName,
            conflictStart: startLabel,
            conflictEnd: endLabel,
          }
        );
      }

      if (
        candidate.roomId &&
        existing.roomId &&
        candidate.roomId === existing.roomId
      ) {
        const roomName = candidate.roomName ?? existing.roomName ?? "Cabina";
        throw new ResourceConflictError(
          `La cabina ${roomName} ya está ocupada de ${startLabel} a ${endLabel}.`,
          {
            resourceType: "ROOM",
            resourceId: candidate.roomId,
            resourceName: roomName,
            conflictStart: startLabel,
            conflictEnd: endLabel,
          }
        );
      }

      const existingEquipSet = new Set(existing.equipmentIds);
      for (const equipId of candidate.equipmentIds) {
        if (existingEquipSet.has(equipId)) {
          const equipName =
            candidate.equipmentNamesById.get(equipId) ??
            existing.equipmentNamesById.get(equipId) ??
            "Equipo";
          throw new ResourceConflictError(
            `El equipo ${equipName} ya está reservado de ${startLabel} a ${endLabel}.`,
            {
              resourceType: "EQUIPMENT",
              resourceId: equipId,
              resourceName: equipName,
              conflictStart: startLabel,
              conflictEnd: endLabel,
            }
          );
        }
      }
    }
  }
}
