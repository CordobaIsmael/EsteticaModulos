import { AppError } from "@/core/errors";

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export const ALLOWED_PROOF_MIME_TYPES = [
  ...ALLOWED_IMAGE_MIME_TYPES,
  "application/pdf",
] as const;

export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];
export type AllowedProofMimeType = (typeof ALLOWED_PROOF_MIME_TYPES)[number];

export const MAX_PROOF_FILE_SIZE_BYTES = 8 * 1024 * 1024; // 8 MB

const MIME_TO_EXTENSION: Record<AllowedProofMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

const EXTENSION_TO_MIME: Record<string, AllowedProofMimeType> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
};

export function validateProofFile(input: {
  contentType: string;
  sizeBytes: number;
}): { mimeType: AllowedProofMimeType; extension: string } {
  const normalizedMime = input.contentType.trim().toLowerCase();

  if (
    !(ALLOWED_PROOF_MIME_TYPES as readonly string[]).includes(normalizedMime)
  ) {
    throw new AppError(
      "Formato de archivo no permitido. Solo se aceptan JPG, PNG, WEBP o PDF.",
      400,
      "INVALID_FILE_TYPE"
    );
  }

  if (input.sizeBytes <= 0 || input.sizeBytes > MAX_PROOF_FILE_SIZE_BYTES) {
    throw new AppError(
      "El archivo debe pesar como máximo 8 MB.",
      400,
      "FILE_TOO_LARGE"
    );
  }

  const mimeType = normalizedMime as AllowedProofMimeType;
  return {
    mimeType,
    extension: MIME_TO_EXTENSION[mimeType],
  };
}

export function validateClinicalPhotoFile(input: {
  contentType: string;
  sizeBytes: number;
}): { mimeType: AllowedImageMimeType; extension: string } {
  const normalizedMime = input.contentType.trim().toLowerCase();

  if (
    !(ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(normalizedMime)
  ) {
    throw new AppError(
      "Formato de foto no permitido. Solo se aceptan imágenes JPG, PNG o WEBP.",
      400,
      "INVALID_FILE_TYPE"
    );
  }

  if (input.sizeBytes <= 0 || input.sizeBytes > MAX_PROOF_FILE_SIZE_BYTES) {
    throw new AppError(
      "La foto debe pesar como máximo 8 MB.",
      400,
      "FILE_TOO_LARGE"
    );
  }

  const mimeType = normalizedMime as AllowedImageMimeType;
  return {
    mimeType,
    extension: MIME_TO_EXTENSION[mimeType],
  };
}

export function inferAllowedMimeFromKey(
  key: string
): AllowedProofMimeType | null {
  const ext = key.split(".").pop()?.toLowerCase();
  if (!ext) return null;
  return EXTENSION_TO_MIME[ext] ?? null;
}
