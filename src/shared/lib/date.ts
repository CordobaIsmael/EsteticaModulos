/**
 * Utilidades de fecha y hora respetando el timezone IANA del tenant.
 * Convención: PostgreSQL siempre almacena timestamps en UTC (DateTime).
 * Toda presentación al usuario, cálculo de franja horaria y agrupación diaria usa el timezone del tenant.
 */

export const DEFAULT_TENANT_TIMEZONE = "America/Argentina/Buenos_Aires";

const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTimeZone(timezone: string): boolean {
  try {
    Intl.DateTimeFormat("es-AR", { timeZone: timezone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function resolveTenantTimeZone(timezone?: string | null): string {
  if (timezone && isValidTimeZone(timezone)) {
    return timezone;
  }
  return DEFAULT_TENANT_TIMEZONE;
}

export function formatDateInTenantTz(
  date: Date | string | number,
  timezone = DEFAULT_TENANT_TIMEZONE,
  locale = "es-AR"
): string {
  const value = date instanceof Date ? date : new Date(date);
  return new Intl.DateTimeFormat(locale, {
    timeZone: resolveTenantTimeZone(timezone),
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(value);
}

export function formatTimeInTenantTz(
  date: Date | string | number,
  timezone = DEFAULT_TENANT_TIMEZONE,
  locale = "es-AR"
): string {
  const value = date instanceof Date ? date : new Date(date);
  return new Intl.DateTimeFormat(locale, {
    timeZone: resolveTenantTimeZone(timezone),
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(value);
}

export function formatDateTimeInTenantTz(
  date: Date | string | number,
  timezone = DEFAULT_TENANT_TIMEZONE,
  locale = "es-AR"
): string {
  const value = date instanceof Date ? date : new Date(date);
  return new Intl.DateTimeFormat(locale, {
    timeZone: resolveTenantTimeZone(timezone),
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(value);
}

/**
 * Devuelve la clave calendario YYYY-MM-DD en el timezone del tenant.
 * Útil para agrupar turnos, caja diaria y métricas sin desfasajes por UTC.
 */
export function getTenantDateKey(
  date: Date | string | number,
  timezone = DEFAULT_TENANT_TIMEZONE
): string {
  const value = date instanceof Date ? date : new Date(date);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: resolveTenantTimeZone(timezone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);

  const year = parts.find((p) => p.type === "year")?.value ?? "0000";
  const month = parts.find((p) => p.type === "month")?.value ?? "00";
  const day = parts.find((p) => p.type === "day")?.value ?? "00";

  return `${year}-${month}-${day}`;
}

/**
 * Convierte YYYY-MM-DD en Date UTC midnight para columnas Prisma `@db.Date`.
 */
export function parseDateKeyToUtcMidnight(dateKey: string): Date {
  if (!DATE_KEY_REGEX.test(dateKey)) {
    throw new Error(`Fecha inválida (esperado YYYY-MM-DD): "${dateKey}"`);
  }
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!, 0, 0, 0, 0));
}

/**
 * Extrae YYYY-MM-DD de una columna `@db.Date` devuelta por Prisma (siempre UTC midnight).
 */
export function utcDateToDateKey(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Día de la semana (0 = Domingo ... 6 = Sábado) para un YYYY-MM-DD.
 */
export function getDayOfWeekForDateKey(dateKey: string): number {
  return parseDateKeyToUtcMidnight(dateKey).getUTCDay();
}

export function hhmmToMinutes(hhmm: string): number {
  const match = HHMM_REGEX.exec(hhmm.trim());
  if (!match) {
    throw new Error(`Horario inválido (esperado HH:mm): "${hhmm}"`);
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

export function minutesToHhmm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/**
 * Devuelve minutos desde las 00:00 en el timezone del tenant para un instante UTC.
 */
export function getTenantMinutesOfDay(
  date: Date,
  timezone = DEFAULT_TENANT_TIMEZONE
): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: resolveTenantTimeZone(timezone),
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const rawHour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  return hour * 60 + minute;
}

/**
 * Calcula el offset (en ms) entre UTC y un timezone IANA en un instante dado.
 */
function getTimeZoneOffsetMs(utcDate: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(utcDate);

  const year = Number(parts.find((p) => p.type === "year")?.value ?? "0");
  const month = Number(parts.find((p) => p.type === "month")?.value ?? "1");
  const day = Number(parts.find((p) => p.type === "day")?.value ?? "1");
  const rawHour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  const second = Number(parts.find((p) => p.type === "second")?.value ?? "0");

  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  return asUtc - utcDate.getTime();
}

/**
 * Convierte una fecha local del tenant (YYYY-MM-DD + HH:mm) a instante Date UTC exacto.
 */
export function tenantDateTimeToUtc(
  dateKey: string,
  hhmm: string,
  timezone = DEFAULT_TENANT_TIMEZONE
): Date {
  const tz = resolveTenantTimeZone(timezone);
  const [y, m, d] = dateKey.split("-").map(Number);
  const totalMin = hhmmToMinutes(hhmm);
  const h = Math.floor(totalMin / 60);
  const min = totalMin % 60;

  const naiveUtc = new Date(Date.UTC(y!, m! - 1, d!, h, min, 0, 0));
  const offset1 = getTimeZoneOffsetMs(naiveUtc, tz);
  const candidate = new Date(naiveUtc.getTime() - offset1);
  const offset2 = getTimeZoneOffsetMs(candidate, tz);

  return offset1 === offset2
    ? candidate
    : new Date(naiveUtc.getTime() - offset2);
}

export function addDaysToDateKey(dateKey: string, days: number): string {
  const base = parseDateKeyToUtcMidnight(dateKey);
  base.setUTCDate(base.getUTCDate() + days);
  return utcDateToDateKey(base);
}

/**
 * Devuelve los 7 YYYY-MM-DD (Lunes a Domingo) de la semana que contiene `dateKey`.
 */
export function getWeekDateKeys(dateKey: string): string[] {
  const dow = getDayOfWeekForDateKey(dateKey);
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  const monday = addDaysToDateKey(dateKey, diffToMonday);
  return Array.from({ length: 7 }, (_, i) => addDaysToDateKey(monday, i));
}

export function formatDateKeyShortLabel(dateKey: string): string {
  const date = parseDateKeyToUtcMidnight(dateKey);
  return new Intl.DateTimeFormat("es-AR", {
    timeZone: "UTC",
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
  }).format(date);
}
