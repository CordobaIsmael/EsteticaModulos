import { LocalStorageProvider } from "@/core/storage/local-provider";
import type { StorageProvider } from "@/core/storage/types";

export type {
  StorageProvider,
  StorageUploadInput,
  StorageUploadResult,
} from "@/core/storage/types";
export { LocalStorageProvider } from "@/core/storage/local-provider";

let cachedProvider: StorageProvider | null = null;

/**
 * Factory del proveedor de storage activo.
 * En Fase 0 utiliza LocalStorageProvider (stub local con URLs firmadas).
 * En fases futuras podrá conmutar a S3 / Cloudflare R2 por variable de entorno
 * sin modificar ningún módulo de negocio.
 */
export function getStorageProvider(): StorageProvider {
  if (!cachedProvider) {
    cachedProvider = new LocalStorageProvider();
  }
  return cachedProvider;
}
