/**
 * Convención monetaria de EsteticaModulos:
 * - En PostgreSQL / Prisma todo monto se almacena en BigInt representando centavos (*Cents).
 * - En dominio / JSON (Server <-> Client) se convierte de forma segura a number entero
 *   validando siempre Number.isSafeInteger().
 * - Nunca usar aritmética de punto flotante para montos ni prorrateos.
 */

const CURRENCY_LOCALES: Record<string, string> = {
  ARS: "es-AR",
  USD: "en-US",
  UYU: "es-UY",
  CLP: "es-CL",
  MXN: "es-MX",
  COP: "es-CO",
  EUR: "es-ES",
};

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);

/**
 * Convierte centavos en BigInt (Prisma) a number entero seguro para serialización JSON / UI.
 * Lanza RangeError si el monto excede el rango seguro de IEEE 754 (±9e15 centavos ≈ ±90 billones).
 */
export function bigintCentsToSafeNumber(cents: bigint): number {
  if (cents > MAX_SAFE_BIGINT || cents < MIN_SAFE_BIGINT) {
    throw new RangeError(
      `El monto en centavos (${cents.toString()}) excede Number.MAX_SAFE_INTEGER.`
    );
  }
  const value = Number(cents);
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(
      `El monto convertido (${value}) no es un entero seguro.`
    );
  }
  return value;
}

/**
 * Convierte un entero seguro de centavos a BigInt para persistencia en Prisma.
 */
export function numberCentsToBigInt(cents: number): bigint {
  if (!Number.isSafeInteger(cents)) {
    throw new RangeError(
      `Se esperaba un entero seguro en centavos, se recibió: ${cents}`
    );
  }
  return BigInt(cents);
}

/**
 * Parsea un monto expresado en unidad mayor (ej. "1500.50", "1500,5", 1500) a centavos en BigInt
 * sin pasar por aritmética de punto flotante imprecisa.
 */
export function parseMajorToCents(input: string | number): bigint {
  const raw = typeof input === "number" ? input.toFixed(2) : input.trim();
  const normalized = raw.replace(",", ".");

  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(normalized);
  if (!match) {
    throw new Error(`Monto inválido: "${String(input)}"`);
  }

  const sign = match[1] === "-" ? -1n : 1n;
  const wholePart = match[2] ?? "0";
  const fracPart = match[3] ?? "";

  if (fracPart.length > 2) {
    throw new Error(
      `El monto "${String(input)}" tiene más de 2 decimales. Redondeá explícitamente antes de convertir.`
    );
  }

  const paddedFrac = fracPart.padEnd(2, "0");
  const absCents = BigInt(wholePart) * 100n + BigInt(paddedFrac);
  return sign * absCents;
}

/**
 * Formatea un monto en centavos respetando la moneda del tenant (por defecto ARS / es-AR).
 */
export function formatCents(
  cents: bigint | number,
  currency = "ARS",
  locale?: string
): string {
  const safeCents =
    typeof cents === "bigint" ? bigintCentsToSafeNumber(cents) : cents;

  if (!Number.isSafeInteger(safeCents)) {
    throw new RangeError(
      `El monto en centavos debe ser un entero seguro, se recibió: ${safeCents}`
    );
  }

  const resolvedLocale = locale ?? CURRENCY_LOCALES[currency.toUpperCase()] ?? "es-AR";
  const majorAmount = safeCents / 100;

  return new Intl.NumberFormat(resolvedLocale, {
    style: "currency",
    currency: currency.toUpperCase(),
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(majorAmount);
}

/**
 * Prorrateo exacto de centavos en N partes iguales (ej. packs de sesiones)
 * garantizando que la suma de las partes sea SIEMPRE idéntica a totalCents.
 * El remanente se distribuye +1 (o -1 si es negativo) en las primeras partes.
 */
export function allocateCents(totalCents: bigint, parts: number): bigint[] {
  if (!Number.isInteger(parts) || parts <= 0) {
    throw new RangeError(
      `La cantidad de partes debe ser un entero mayor a 0, se recibió: ${parts}`
    );
  }

  const partsBig = BigInt(parts);
  const base = totalCents / partsBig;
  const remainder = totalCents % partsBig;
  const step = remainder >= 0n ? 1n : -1n;
  const absRemainder = remainder >= 0n ? remainder : -remainder;

  const result: bigint[] = [];
  for (let i = 0n; i < partsBig; i++) {
    result.push(i < absRemainder ? base + step : base);
  }
  return result;
}

/**
 * Prorrateo exacto por pesos enteros positivos (ej. distribución de comisiones o descuentos
 * proporcionales por servicio) usando método de restos mayores (Hamilton / largest remainder),
 * garantizando que la suma del resultado sea siempre igual a totalCents.
 */
export function allocateCentsByWeights(
  totalCents: bigint,
  weights: readonly number[]
): bigint[] {
  if (weights.length === 0) {
    throw new RangeError("Se requiere al menos un peso para prorratear.");
  }

  let totalWeight = 0n;
  const bigWeights = weights.map((w) => {
    if (!Number.isSafeInteger(w) || w < 0) {
      throw new RangeError(
        `Todos los pesos deben ser enteros seguros >= 0, se recibió: ${w}`
      );
    }
    const bw = BigInt(w);
    totalWeight += bw;
    return bw;
  });

  if (totalWeight <= 0n) {
    throw new RangeError("La suma de pesos debe ser mayor a 0.");
  }

  const sign = totalCents < 0n ? -1n : 1n;
  const absTotal = totalCents < 0n ? -totalCents : totalCents;

  const shares = bigWeights.map((weight, index) => {
    const numerator = absTotal * weight;
    return {
      index,
      quotient: numerator / totalWeight,
      remainder: numerator % totalWeight,
    };
  });

  let allocated = shares.reduce((acc, item) => acc + item.quotient, 0n);
  let leftover = absTotal - allocated;

  const byRemainder = [...shares].sort((a, b) => {
    if (b.remainder > a.remainder) return 1;
    if (b.remainder < a.remainder) return -1;
    return a.index - b.index;
  });

  for (let i = 0; i < byRemainder.length && leftover > 0n; i++) {
    const entry = byRemainder[i];
    if (entry) {
      entry.quotient += 1n;
      allocated += 1n;
      leftover -= 1n;
    }
  }

  return shares.map((item) => sign * item.quotient);
}
