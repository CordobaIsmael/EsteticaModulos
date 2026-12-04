import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);

const SALT_LENGTH = 16;
const KEY_LENGTH = 64;
const FORMAT_PREFIX = "scrypt";

/**
 * Hashea una contraseña usando crypto.scrypt nativo de Node.js con salt aleatorio por registro.
 * Formato persistido: "scrypt:<saltHex>:<derivedKeyHex>"
 */
export async function hashPassword(plainPassword: string): Promise<string> {
  if (!plainPassword || plainPassword.length < 8) {
    throw new Error("La contraseña debe tener al menos 8 caracteres.");
  }

  const salt = randomBytes(SALT_LENGTH).toString("hex");
  const derivedKey = (await scrypt(plainPassword, salt, KEY_LENGTH)) as Buffer;
  return `${FORMAT_PREFIX}:${salt}:${derivedKey.toString("hex")}`;
}

/**
 * Verifica una contraseña contra el hash almacenado usando comparación en tiempo constante.
 */
export async function verifyPassword(
  plainPassword: string,
  storedHash: string
): Promise<boolean> {
  const parts = storedHash.split(":");
  if (parts.length !== 3) {
    return false;
  }

  const [prefix, salt, keyHex] = parts;
  if (prefix !== FORMAT_PREFIX || !salt || !keyHex) {
    return false;
  }

  try {
    const storedKey = Buffer.from(keyHex, "hex");
    if (storedKey.length !== KEY_LENGTH) {
      return false;
    }

    const derivedKey = (await scrypt(plainPassword, salt, KEY_LENGTH)) as Buffer;
    if (derivedKey.length !== storedKey.length) {
      return false;
    }

    return timingSafeEqual(storedKey, derivedKey);
  } catch {
    return false;
  }
}
