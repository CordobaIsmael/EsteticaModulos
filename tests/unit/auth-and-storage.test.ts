import { describe, expect, it } from "vitest";
import { assertRoleAllowed } from "@/core/auth/guards";
import { hashPassword, verifyPassword } from "@/core/auth/password";
import { ForbiddenError } from "@/core/errors";
import { LocalStorageProvider } from "@/core/storage/local-provider";

describe("Password hashing (crypto.scrypt + timingSafeEqual)", () => {
  it("genera hashes con salt único y verifica correctamente", async () => {
    const hashA = await hashPassword("ClaveSegura123!");
    const hashB = await hashPassword("ClaveSegura123!");

    expect(hashA).not.toBe(hashB);
    expect(hashA.startsWith("scrypt:")).toBe(true);

    expect(await verifyPassword("ClaveSegura123!", hashA)).toBe(true);
    expect(await verifyPassword("ClaveIncorrecta", hashA)).toBe(false);
    expect(await verifyPassword("ClaveSegura123!", "formato-invalido")).toBe(
      false
    );
  });
});

describe("Authorization role assertion", () => {
  it("permite roles autorizados y bloquea roles fuera de la lista", () => {
    expect(() => assertRoleAllowed("OWNER", ["OWNER"])).not.toThrow();
    expect(() =>
      assertRoleAllowed("RECEPTIONIST", ["OWNER", "RECEPTIONIST"])
    ).not.toThrow();
    expect(() => assertRoleAllowed("PROFESSIONAL", ["OWNER"])).toThrow(
      ForbiddenError
    );
    expect(() => assertRoleAllowed("PROFESSIONAL")).not.toThrow();
  });
});

describe("LocalStorageProvider (signed URLs)", () => {
  it("genera y verifica URLs firmadas temporales y bloquea path traversal", async () => {
    const provider = new LocalStorageProvider({
      signingSecret: "test-secret-key-for-signed-urls",
      appUrl: "http://localhost:3000",
    });

    const signedUrl = await provider.getSignedUrl(
      "tenants/t_123/clinical/foto-1.jpg",
      300
    );
    const parsed = new URL(signedUrl);

    expect(parsed.pathname).toBe("/api/storage/signed");
    const key = parsed.searchParams.get("key") ?? "";
    const exp = Number(parsed.searchParams.get("exp") ?? "0");
    const sig = parsed.searchParams.get("sig") ?? "";

    expect(provider.verifySignedParams(key, exp, sig)).toBe(true);
    expect(provider.verifySignedParams(key, exp - 10000, sig)).toBe(false);
    expect(provider.verifySignedParams("tenants/otro/foto.jpg", exp, sig)).toBe(
      false
    );

    await expect(
      provider.getSignedUrl("../secret.txt", 300)
    ).rejects.toThrow();
    await expect(
      provider.getSignedUrl("tenants/t_123/foto.jpg", 0)
    ).rejects.toThrow(RangeError);
  });
});
