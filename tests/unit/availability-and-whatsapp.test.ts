import { describe, expect, it } from "vitest";
import {
  ManualWhatsAppLinkProvider,
  normalizePhoneForWhatsApp,
} from "@/core/notifications/whatsapp";
import { validateProofFile } from "@/core/storage/validation";
import {
  isIntervalContainedInWindows,
  resolveEquipmentDayWindows,
  resolveProfessionalDayWindows,
} from "@/modules/catalog/availability";

describe("Availability precedence engine (STAFF/EXTERNAL & OWNED/RENTED_EVENT)", () => {
  it("STAFF soporta horario cortado mañana/tarde y resta bloqueos parciales", () => {
    const windows = resolveProfessionalDayWindows({
      type: "STAFF",
      dayOfWeek: 1,
      weeklySchedules: [
        { dayOfWeek: 1, startTime: "09:00", endTime: "13:00" },
        { dayOfWeek: 1, startTime: "15:00", endTime: "20:00" },
      ],
      dateOverrides: [
        { isAvailable: false, startTime: "16:00", endTime: "17:00" },
      ],
    });

    expect(windows).toEqual([
      { startMin: 540, endMin: 780 },
      { startMin: 900, endMin: 960 },
      { startMin: 1020, endMin: 1200 },
    ]);
    expect(isIntervalContainedInWindows(540, 600, windows)).toBe(true);
    expect(isIntervalContainedInWindows(780, 840, windows)).toBe(false);
    expect(isIntervalContainedInWindows(960, 1020, windows)).toBe(false);
  });

  it("override positivo reemplaza semanal de STAFF y habilita jornada EXTERNAL", () => {
    const staffCustom = resolveProfessionalDayWindows({
      type: "STAFF",
      dayOfWeek: 1,
      weeklySchedules: [{ dayOfWeek: 1, startTime: "09:00", endTime: "18:00" }],
      dateOverrides: [
        { isAvailable: true, startTime: "10:00", endTime: "14:00" },
      ],
    });
    expect(staffCustom).toEqual([{ startMin: 600, endMin: 840 }]);

    const externalNoOverride = resolveProfessionalDayWindows({
      type: "EXTERNAL",
      dayOfWeek: 1,
      weeklySchedules: [],
      dateOverrides: [],
    });
    expect(externalNoOverride).toEqual([]);

    const externalEventDay = resolveProfessionalDayWindows({
      type: "EXTERNAL",
      dayOfWeek: 1,
      weeklySchedules: [],
      dateOverrides: [
        { isAvailable: true, startTime: "09:00", endTime: "19:00" },
      ],
    });
    expect(externalEventDay).toEqual([{ startMin: 540, endMin: 1140 }]);
  });

  it("OWNED disponible salvo mantenimiento; RENTED_EVENT solo en fecha habilitada", () => {
    expect(
      resolveEquipmentDayWindows({ ownershipType: "OWNED", dateOverrides: [] })
    ).toEqual([{ startMin: 0, endMin: 1440 }]);

    expect(
      resolveEquipmentDayWindows({
        ownershipType: "OWNED",
        dateOverrides: [{ isAvailable: false, startTime: null, endTime: null }],
      })
    ).toEqual([]);

    expect(
      resolveEquipmentDayWindows({
        ownershipType: "RENTED_EVENT",
        dateOverrides: [],
      })
    ).toEqual([]);

    expect(
      resolveEquipmentDayWindows({
        ownershipType: "RENTED_EVENT",
        dateOverrides: [
          { isAvailable: true, startTime: "09:00", endTime: "19:00" },
        ],
      })
    ).toEqual([{ startMin: 540, endMin: 1140 }]);
  });
});

describe("WhatsApp 1-clic provider & storage receipt validation", () => {
  it("normaliza teléfonos AR/E.164 y renderiza plantilla con servicios encadenados", () => {
    expect(normalizePhoneForWhatsApp("+54 9 11 5123-4567")).toBe(
      "5491151234567"
    );
    expect(normalizePhoneForWhatsApp("1151234567")).toBe("5491151234567");
    expect(normalizePhoneForWhatsApp("011 15 5123-4567")).toBe("5491151234567");

    const provider = new ManualWhatsAppLinkProvider();
    const res = provider.buildReminder({
      phone: "+54 9 11 5123-4567",
      template:
        "Hola {{clienta}}! Turno {{fecha}} {{hora}}: {{servicios}}. {{sena}} {{politica}}",
      variables: {
        clienta: "Camila",
        fecha: "15/06/2026",
        hora: "10:00",
        servicios: "Limpieza facial + Perfilado de cejas",
        sena: "Seña registrada: $ 11.400,00.",
        politica: "Cambios con 24h.",
      },
    });

    expect(res.url.startsWith("https://wa.me/5491151234567?text=")).toBe(true);
    expect(res.message).toContain("Limpieza facial + Perfilado de cejas");
  });

  it("valida allowlist MIME y tope 8 MB en comprobantes", () => {
    expect(
      validateProofFile({ contentType: "image/jpeg", sizeBytes: 1024 })
    ).toEqual({ mimeType: "image/jpeg", extension: "jpg" });
    expect(
      validateProofFile({ contentType: "application/pdf", sizeBytes: 5000 })
    ).toEqual({ mimeType: "application/pdf", extension: "pdf" });

    expect(() =>
      validateProofFile({ contentType: "text/html", sizeBytes: 500 })
    ).toThrow();
    expect(() =>
      validateProofFile({
        contentType: "image/png",
        sizeBytes: 9 * 1024 * 1024,
      })
    ).toThrow();
  });
});
