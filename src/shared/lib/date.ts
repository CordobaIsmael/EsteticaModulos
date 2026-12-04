/**
 * Utilidades de fecha y hora respetando el timezone IANA del tenant.
 * Convención: PostgreSQL siempre almacena timestamps en UTC (DateTime).
 * Toda presentación al usuario o agrupación diaria usa el timezone del tenant.
 */

export const DEFAULT_TENANT_TIMEZONE = "America/Argentina/Buenos_Aires";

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
