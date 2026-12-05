const MS_PER_DAY = 24 * 60 * 60_000;

function parseYmd(dateKey: string): { year: number; month: number; day: number } {
  const [y, m, d] = dateKey.split("-").map(Number);
  return { year: y!, month: m!, day: d! };
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function toDateKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function diffDaysBetweenDateKeys(
  olderDateKey: string,
  newerDateKey: string
): number {
  const a = parseYmd(olderDateKey);
  const b = parseYmd(newerDateKey);
  const utcA = Date.UTC(a.year, a.month - 1, a.day);
  const utcB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((utcB - utcA) / MS_PER_DAY);
}

/**
 * Calcula cuántos días faltan desde `todayDateKey` hasta el próximo cumpleaños de `birthDateKey`.
 * Soporta cruce de año (ej. hoy 2026-12-30, cumple 1995-01-03 => 4 días) y nacidos el 29 de febrero
 * (en años no bisiestos se celebra el 28 de febrero).
 */
export function daysUntilNextBirthday(
  birthDateKey: string,
  todayDateKey: string
): {
  daysUntil: number;
  upcomingDateKey: string;
  isToday: boolean;
  turningAge: number;
} {
  const birth = parseYmd(birthDateKey);
  const today = parseYmd(todayDateKey);

  const resolveForYear = (targetYear: number): string => {
    let day = birth.day;
    if (birth.month === 2 && birth.day === 29 && !isLeapYear(targetYear)) {
      day = 28;
    }
    return toDateKey(targetYear, birth.month, day);
  };

  let candidateYear = today.year;
  let candidateKey = resolveForYear(candidateYear);
  let diff = diffDaysBetweenDateKeys(todayDateKey, candidateKey);

  if (diff < 0) {
    candidateYear = today.year + 1;
    candidateKey = resolveForYear(candidateYear);
    diff = diffDaysBetweenDateKeys(todayDateKey, candidateKey);
  }

  return {
    daysUntil: diff,
    upcomingDateKey: candidateKey,
    isToday: diff === 0,
    turningAge: Math.max(0, candidateYear - birth.year),
  };
}

export function renderRetentionTemplate(
  template: string,
  vars: Record<string, string | number | null | undefined>
): string {
  return template
    .replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (_match, rawKey: string) => {
      const key = rawKey.toLowerCase();
      const val = vars[key];
      return val !== undefined && val !== null ? String(val) : "";
    })
    .replace(/\s{2,}/g, " ")
    .trim();
}
