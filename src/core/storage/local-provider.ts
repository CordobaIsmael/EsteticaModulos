import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  StorageProvider,
  StorageUploadInput,
  StorageUploadResult,
} from "@/core/storage/types";

const MAX_SIGNED_URL_TTL_SECONDS = 3600;

function sanitizeStorageKey(key: string): string {
  const normalized = key.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.includes("..")) {
    throw new Error(`Clave de storage inválida: "${key}"`);
  }
  return normalized;
}

export class LocalStorageProvider implements StorageProvider {
  private readonly baseDir: string;
  private readonly signingSecret: string;
  private readonly appUrl: string;

  constructor(options?: {
    baseDir?: string;
    signingSecret?: string;
    appUrl?: string;
  }) {
    const configuredDir =
      options?.baseDir ?? process.env.STORAGE_LOCAL_DIR ?? ".local-storage";
    this.baseDir = path.resolve(/*turbopackIgnore: true*/ configuredDir);
    this.signingSecret =
      options?.signingSecret ??
      process.env.STORAGE_SIGNING_SECRET ??
      "dev-insecure-local-storage-secret";
    this.appUrl = (
      options?.appUrl ??
      process.env.APP_URL ??
      "http://localhost:3000"
    ).replace(/\/+$/, "");
  }

  private resolveSafePath(key: string): string {
    const cleanKey = sanitizeStorageKey(key);
    const fullPath = path.resolve(this.baseDir, cleanKey);
    if (!fullPath.startsWith(`${this.baseDir}${path.sep}`)) {
      throw new Error("Acceso fuera del directorio raíz de storage bloqueado.");
    }
    return fullPath;
  }

  private computeSignature(key: string, expiresAtUnix: number): string {
    return createHmac("sha256", this.signingSecret)
      .update(`${key}:${expiresAtUnix}`)
      .digest("hex");
  }

  async upload(input: StorageUploadInput): Promise<StorageUploadResult> {
    const cleanKey = sanitizeStorageKey(input.key);
    const fullPath = this.resolveSafePath(cleanKey);
    await mkdir(path.dirname(fullPath), { recursive: true });
    await writeFile(fullPath, input.body);

    return {
      key: cleanKey,
      sizeBytes: input.body.byteLength,
      contentType: input.contentType,
    };
  }

  async read(key: string): Promise<Buffer> {
    const fullPath = this.resolveSafePath(key);
    return readFile(fullPath);
  }

  async delete(key: string): Promise<void> {
    const fullPath = this.resolveSafePath(key);
    await rm(fullPath, { force: true });
  }

  async getSignedUrl(
    key: string,
    expiresInSeconds: number,
    options?: { tenantSlug?: string }
  ): Promise<string> {
    if (
      !Number.isInteger(expiresInSeconds) ||
      expiresInSeconds <= 0 ||
      expiresInSeconds > MAX_SIGNED_URL_TTL_SECONDS
    ) {
      throw new RangeError(
        `expiresInSeconds debe ser un entero entre 1 y ${MAX_SIGNED_URL_TTL_SECONDS}.`
      );
    }

    const cleanKey = sanitizeStorageKey(key);
    const expiresAtUnix = Math.floor(Date.now() / 1000) + expiresInSeconds;
    const signature = this.computeSignature(cleanKey, expiresAtUnix);

    const routePath = options?.tenantSlug
      ? `/api/t/${options.tenantSlug}/storage/signed`
      : "/api/storage/signed";

    const url = new URL(routePath, this.appUrl);
    url.searchParams.set("key", cleanKey);
    url.searchParams.set("exp", String(expiresAtUnix));
    url.searchParams.set("sig", signature);

    return url.toString();
  }

  verifySignedParams(
    key: string,
    expiresAtUnix: number,
    signature: string
  ): boolean {
    if (!Number.isFinite(expiresAtUnix)) return false;
    if (Math.floor(Date.now() / 1000) > expiresAtUnix) return false;

    try {
      const cleanKey = sanitizeStorageKey(key);
      const expected = this.computeSignature(cleanKey, expiresAtUnix);
      const a = Buffer.from(expected, "hex");
      const b = Buffer.from(signature, "hex");
      if (a.length !== b.length) return false;
      return timingSafeEqual(a, b);
    } catch {
      return false;
    }
  }
}
