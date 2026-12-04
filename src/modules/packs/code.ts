import { randomBytes } from "node:crypto";

/**
 * Alfabeto legible sin caracteres ambiguos (sin 0, O, 1, I).
 */
const GIFT_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function randomChunk(length: number): string {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    const idx = bytes[i]! % GIFT_CODE_ALPHABET.length;
    out += GIFT_CODE_ALPHABET[idx];
  }
  return out;
}

/**
 * Genera un código legible de Gift Card ej. "GIFT-7K2M-9P4Q".
 */
export function generateGiftCardCode(): string {
  return `GIFT-${randomChunk(4)}-${randomChunk(4)}`;
}

/**
 * Normaliza un código de Gift Card para búsquedas y validaciones.
 */
export function normalizeGiftCardCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}
