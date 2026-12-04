export interface StorageUploadInput {
  /** Clave prefijada siempre por tenantId (ej. "tenants/<tenantId>/clinical/<uuid>.jpg") */
  key: string;
  body: Buffer | Uint8Array;
  contentType: string;
  metadata?: Record<string, string>;
}

export interface StorageUploadResult {
  key: string;
  sizeBytes: number;
  contentType: string;
}

/**
 * Contrato agnóstico de almacenamiento para archivos privados (fotos clínicas,
 * consentimientos firmados, comprobantes).
 * Regla de seguridad: NUNCA exponer URLs públicas permanentes; toda lectura se realiza
 * mediante getSignedUrl(key, expiresInSeconds).
 */
export interface StorageProvider {
  upload(input: StorageUploadInput): Promise<StorageUploadResult>;
  delete(key: string): Promise<void>;
  getSignedUrl(key: string, expiresInSeconds: number): Promise<string>;
}
