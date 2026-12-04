import { describe, expect, it } from "vitest";
import {
  formatDateInTenantTz,
  formatTimeInTenantTz,
  getTenantDateKey,
  isValidTimeZone,
} from "@/shared/lib/date";
import {
  allocateCents,
  allocateCentsByWeights,
  bigintCentsToSafeNumber,
  formatCents,
  numberCentsToBigInt,
  parseMajorToCents,
} from "@/shared/lib/money";

describe("Money utilities (BigInt centavos)", () => {
  it("convierte de forma segura entre BigInt y number entero", () => {
    expect(bigintCentsToSafeNumber(125050n)).toBe(125050);
    expect(numberCentsToBigInt(125050)).toBe(125050n);

    expect(() =>
      bigintCentsToSafeNumber(BigInt(Number.MAX_SAFE_INTEGER) + 1n)
    ).toThrow(RangeError);
    expect(() => numberCentsToBigInt(12.34)).toThrow(RangeError);
  });

  it("parsea montos mayores a centavos sin errores de punto flotante", () => {
    expect(parseMajorToCents("1500.50")).toBe(150050n);
    expect(parseMajorToCents("1500,5")).toBe(150050n);
    expect(parseMajorToCents("-250.05")).toBe(-25005n);
    expect(parseMajorToCents(19.99)).toBe(1999n);
    expect(() => parseMajorToCents("10.123")).toThrow();
  });

  it("formatea centavos según moneda del tenant", () => {
    const ars = formatCents(150050n, "ARS");
    expect(ars).toContain("1.500,50");

    const usd = formatCents(150050n, "USD");
    expect(usd).toContain("1,500.50");
  });

  it("prorratea centavos sin perder ni 1 centavo (allocateCents)", () => {
    const parts = allocateCents(10000n, 3);
    expect(parts).toEqual([3334n, 3333n, 3333n]);
    expect(parts.reduce((a, b) => a + b, 0n)).toBe(10000n);

    const negativeParts = allocateCents(-100n, 3);
    expect(negativeParts).toEqual([-34n, -33n, -33n]);
    expect(negativeParts.reduce((a, b) => a + b, 0n)).toBe(-100n);

    expect(() => allocateCents(100n, 0)).toThrow(RangeError);
  });

  it("prorratea por pesos enteros preservando el total exacto", () => {
    const shares = allocateCentsByWeights(1000n, [1, 1, 1]);
    expect(shares).toEqual([334n, 333n, 333n]);
    expect(shares.reduce((a, b) => a + b, 0n)).toBe(1000n);

    const weighted = allocateCentsByWeights(10000n, [70, 30]);
    expect(weighted).toEqual([7000n, 3000n]);
  });
});

describe("Date & Timezone utilities", () => {
  it("valida zonas horarias IANA", () => {
    expect(isValidTimeZone("America/Argentina/Buenos_Aires")).toBe(true);
    expect(isValidTimeZone("America/Montevideo")).toBe(true);
    expect(isValidTimeZone("Invalid/Zone")).toBe(false);
  });

  it("calcula la fecha calendario respetando el timezone del tenant", () => {
    // 2026-05-01 01:30 UTC es 2026-04-30 22:30 en Buenos Aires (UTC-3)
    const utcMidnightCross = new Date("2026-05-01T01:30:00.000Z");

    expect(getTenantDateKey(utcMidnightCross, "UTC")).toBe("2026-05-01");
    expect(
      getTenantDateKey(utcMidnightCross, "America/Argentina/Buenos_Aires")
    ).toBe("2026-04-30");
    expect(
      formatDateInTenantTz(utcMidnightCross, "America/Argentina/Buenos_Aires")
    ).toBe("30/04/2026");
    expect(
      formatTimeInTenantTz(utcMidnightCross, "America/Argentina/Buenos_Aires")
    ).toBe("22:30");
  });
});
