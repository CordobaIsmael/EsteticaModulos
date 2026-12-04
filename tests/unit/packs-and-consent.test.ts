import { describe, expect, it } from "vitest";
import {
  computeDigitalConsentSha256,
  generateConsentToken,
  hashConsentToken,
  parseAndValidateSignaturePng,
} from "@/modules/clinical-records/consents-digital";
import {
  generateGiftCardCode,
  normalizeGiftCardCode,
} from "@/modules/packs/code";
import { allocateCents } from "@/shared/lib/money";

// Minimal valid 1x1 PNG binary (68 bytes)
const VALID_1X1_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("Fase 2 — Unitarias de PACKS y Consentimiento Digital", () => {
  it("genera códigos de Gift Card legibles sin caracteres ambiguos (0/O/1/I)", () => {
    for (let i = 0; i < 30; i++) {
      const code = generateGiftCardCode();
      expect(code).toMatch(/^GIFT-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      expect(code.slice(5)).not.toMatch(/[0O1I]/);
    }
    expect(normalizeGiftCardCode("  gift-demo-2026 ")).toBe("GIFT-DEMO-2026");
  });

  it("prorratea exactamente 3 sesiones de $100.000,00 sin perder 1 centavo", () => {
    const shares = allocateCents(10000000n, 3);
    expect(shares).toEqual([3333334n, 3333333n, 3333333n]);
    expect(shares.reduce((a, b) => a + b, 0n)).toBe(10000000n);
  });

  it("genera hash SHA-256 de tokens y valida PNG + hash inmutable de firma digital", () => {
    const raw = generateConsentToken();
    const hash = hashConsentToken(raw);
    expect(hash).toHaveLength(64);
    expect(hash).not.toBe(raw);
    expect(hashConsentToken(raw)).toBe(hash);

    const pngBuf = parseAndValidateSignaturePng(
      `data:image/png;base64,${VALID_1X1_PNG_BASE64}`
    );
    expect(pngBuf.length).toBeGreaterThanOrEqual(67);

    expect(() =>
      parseAndValidateSignaturePng("data:image/jpeg;base64,AAAA")
    ).toThrow();
    expect(() =>
      parseAndValidateSignaturePng(
        `data:image/png;base64,${Buffer.from("not-a-real-png-content-12345678901234567890123456789012345678901234567890").toString("base64")}`
      )
    ).toThrow();

    const digest1 = computeDigitalConsentSha256({
      tenantId: "t1",
      clientId: "c1",
      consentTemplateId: "tpl1",
      templateVersion: 1,
      signedTextSnapshot: "Texto original",
      signerFullName: "Camila Gómez",
      signerDocumentId: "35123456",
      signedAtIso: "2026-12-04T12:00:00.000Z",
      signaturePngBytes: pngBuf,
    });
    const digest2 = computeDigitalConsentSha256({
      tenantId: "t1",
      clientId: "c1",
      consentTemplateId: "tpl1",
      templateVersion: 1,
      signedTextSnapshot: "Texto alterado",
      signerFullName: "Camila Gómez",
      signerDocumentId: "35123456",
      signedAtIso: "2026-12-04T12:00:00.000Z",
      signaturePngBytes: pngBuf,
    });
    expect(digest1).toHaveLength(64);
    expect(digest1).not.toBe(digest2);
  });
});
