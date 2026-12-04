import type { EquipmentOwnershipType, ProfessionalType } from "@prisma/client";
import { hhmmToMinutes } from "@/shared/lib/date";

export interface TimeWindow {
  startMin: number;
  endMin: number;
}

export interface WeeklyScheduleInput {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}

export interface DateOverrideInput {
  isAvailable: boolean;
  startTime: string | null;
  endTime: string | null;
}

function normalizeAndMergeWindows(windows: TimeWindow[]): TimeWindow[] {
  const valid = windows
    .filter((w) => w.endMin > w.startMin)
    .sort((a, b) => a.startMin - b.startMin);

  if (valid.length === 0) return [];

  const merged: TimeWindow[] = [{ ...valid[0]! }];
  for (let i = 1; i < valid.length; i++) {
    const current = valid[i]!;
    const last = merged[merged.length - 1]!;
    if (current.startMin <= last.endMin) {
      last.endMin = Math.max(last.endMin, current.endMin);
    } else {
      merged.push({ ...current });
    }
  }
  return merged;
}

export function subtractWindow(
  windows: TimeWindow[],
  blocked: TimeWindow
): TimeWindow[] {
  const result: TimeWindow[] = [];
  for (const w of windows) {
    if (blocked.endMin <= w.startMin || blocked.startMin >= w.endMin) {
      result.push(w);
      continue;
    }
    if (blocked.startMin > w.startMin) {
      result.push({ startMin: w.startMin, endMin: blocked.startMin });
    }
    if (blocked.endMin < w.endMin) {
      result.push({ startMin: blocked.endMin, endMin: w.endMin });
    }
  }
  return result;
}

function applyNegativeOverrides(
  baseWindows: TimeWindow[],
  negativeOverrides: readonly DateOverrideInput[]
): TimeWindow[] {
  let windows = normalizeAndMergeWindows(baseWindows);
  for (const ov of negativeOverrides) {
    if (!ov.startTime || !ov.endTime) {
      return [];
    }
    windows = subtractWindow(windows, {
      startMin: hhmmToMinutes(ov.startTime),
      endMin: hhmmToMinutes(ov.endTime),
    });
  }
  return windows;
}

/**
 * Precedencia oficial aprobada para disponibilidad de Profesional en una fecha:
 * 1. Si existen overrides `isAvailable: true` en la fecha, sus franjas definen la ventana
 *    habilitada (reemplazando el horario semanal de STAFF y habilitando jornada de EXTERNAL).
 * 2. Si NO existen overrides positivos:
 *    - STAFF usa ProfessionalSchedule para `dayOfWeek`.
 *    - EXTERNAL usa ProfessionalSchedule solo si tiene franjas semanales explícitas; si no, [].
 * 3. Luego, cualquier override `isAvailable: false` en la fecha resta su franja
 *    (o bloquea el día completo si startTime/endTime son null).
 */
export function resolveProfessionalDayWindows(params: {
  type: ProfessionalType;
  dayOfWeek: number;
  weeklySchedules: readonly WeeklyScheduleInput[];
  dateOverrides: readonly DateOverrideInput[];
}): TimeWindow[] {
  const positiveOverrides = params.dateOverrides.filter((o) => o.isAvailable);
  const negativeOverrides = params.dateOverrides.filter((o) => !o.isAvailable);

  let baseWindows: TimeWindow[];

  if (positiveOverrides.length > 0) {
    baseWindows = positiveOverrides
      .filter((o) => o.startTime && o.endTime)
      .map((o) => ({
        startMin: hhmmToMinutes(o.startTime!),
        endMin: hhmmToMinutes(o.endTime!),
      }));
  } else {
    const daySlots = params.weeklySchedules.filter(
      (s) => s.dayOfWeek === params.dayOfWeek
    );
    if (params.type === "STAFF" || daySlots.length > 0) {
      baseWindows = daySlots.map((s) => ({
        startMin: hhmmToMinutes(s.startTime),
        endMin: hhmmToMinutes(s.endTime),
      }));
    } else {
      baseWindows = [];
    }
  }

  return applyNegativeOverrides(baseWindows, negativeOverrides);
}

/**
 * Precedencia oficial aprobada para disponibilidad de Equipo en una fecha:
 * 1. Si existen overrides `isAvailable: true`, esas franjas definen la ventana habilitada
 *    (habilita RENTED_EVENT para la jornada o acota un equipo OWNED).
 * 2. Si NO existen overrides positivos:
 *    - OWNED: disponible todo el día [00:00, 24:00).
 *    - RENTED_EVENT: no disponible [].
 * 3. Luego, cualquier override `isAvailable: false` resta su franja (o todo el día si null).
 */
export function resolveEquipmentDayWindows(params: {
  ownershipType: EquipmentOwnershipType;
  dateOverrides: readonly DateOverrideInput[];
}): TimeWindow[] {
  const positiveOverrides = params.dateOverrides.filter((o) => o.isAvailable);
  const negativeOverrides = params.dateOverrides.filter((o) => !o.isAvailable);

  let baseWindows: TimeWindow[];

  if (positiveOverrides.length > 0) {
    baseWindows = positiveOverrides
      .filter((o) => o.startTime && o.endTime)
      .map((o) => ({
        startMin: hhmmToMinutes(o.startTime!),
        endMin: hhmmToMinutes(o.endTime!),
      }));
  } else if (params.ownershipType === "OWNED") {
    baseWindows = [{ startMin: 0, endMin: 24 * 60 }];
  } else {
    baseWindows = [];
  }

  return applyNegativeOverrides(baseWindows, negativeOverrides);
}

export function isIntervalContainedInWindows(
  startMin: number,
  endMin: number,
  windows: readonly TimeWindow[]
): boolean {
  if (endMin <= startMin) return false;
  return windows.some((w) => startMin >= w.startMin && endMin <= w.endMin);
}
