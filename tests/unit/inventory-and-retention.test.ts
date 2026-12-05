import { describe, expect, it } from "vitest";
import { computeStockAlertSeverity } from "@/modules/inventory/service";
import {
  daysUntilNextBirthday,
  diffDaysBetweenDateKeys,
  renderRetentionTemplate,
} from "@/modules/retention/helpers";

describe("Fase 3A — Unitarias de INVENTORY y RETENTION", () => {
  it("clasifica severidad de alertas de stock correctamente (OUT_OF_STOCK / LOW_STOCK / OK)", () => {
    expect(computeStockAlertSeverity(-1, 3)).toBe("OUT_OF_STOCK");
    expect(computeStockAlertSeverity(0, 3)).toBe("OUT_OF_STOCK");
    expect(computeStockAlertSeverity(1, 3)).toBe("LOW_STOCK");
    expect(computeStockAlertSeverity(3, 3)).toBe("LOW_STOCK");
    expect(computeStockAlertSeverity(4, 3)).toBe("OK");
  });

  it("calcula cumpleaños con cruce de año (Dic 30 → Ene 3) y año bisiesto (29 Feb)", () => {
    // Cruce de año: hoy 2026-12-30, cumple 1995-01-03 => en 4 días (2027-01-03)
    const crossYear = daysUntilNextBirthday("1995-01-03", "2026-12-30");
    expect(crossYear.daysUntil).toBe(4);
    expect(crossYear.upcomingDateKey).toBe("2027-01-03");
    expect(crossYear.isToday).toBe(false);
    expect(crossYear.turningAge).toBe(32);

    // Cumple hoy
    const today = daysUntilNextBirthday("1990-12-30", "2026-12-30");
    expect(today.daysUntil).toBe(0);
    expect(today.isToday).toBe(true);

    // Nacida el 29 de febrero en año no bisiesto (2026) => se evalúa el 28 de febrero
    const leap = daysUntilNextBirthday("1996-02-29", "2026-02-25");
    expect(leap.daysUntil).toBe(3);
    expect(leap.upcomingDateKey).toBe("2026-02-28");

    expect(diffDaysBetweenDateKeys("2026-11-01", "2026-12-16")).toBe(45);
  });

  it("renderiza plantillas de retención con todos sus placeholders", () => {
    const msg = renderRetentionTemplate(
      "Hola {{clienta}}, hace {{dias_sin_venir}} días de {{ultimo_servicio}} en {{estetica}}.",
      {
        clienta: "Valentina",
        dias_sin_venir: 45,
        ultimo_servicio: "Limpieza facial",
        estetica: "Estética Demo",
      }
    );
    expect(msg).toBe(
      "Hola Valentina, hace 45 días de Limpieza facial en Estética Demo."
    );
  });
});
