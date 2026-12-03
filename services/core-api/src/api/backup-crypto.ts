import { ApiError } from "./http.js";

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  let index = 0;
  for (; index + 2 < bytes.length; index += 3) {
    const chunk = ((bytes[index]! << 16) | (bytes[index + 1]! << 8) | bytes[index + 2]!) >>> 0;
    out += BASE64_ALPHABET[(chunk >>> 18) & 63];
    out += BASE64_ALPHABET[(chunk >>> 12) & 63];
    out += BASE64_ALPHABET[(chunk >>> 6) & 63];
    out += BASE64_ALPHABET[chunk & 63];
  }
  const remaining = bytes.length - index;
  if (remaining === 1) {
    const chunk = bytes[index]! << 16;
    out += BASE64_ALPHABET[(chunk >>> 18) & 63];
    out += BASE64_ALPHABET[(chunk >>> 12) & 63];
    out += "==";
  } else if (remaining === 2) {
    const chunk = (bytes[index]! << 16) | (bytes[index + 1]! << 8);
    out += BASE64_ALPHABET[(chunk >>> 18) & 63];
    out += BASE64_ALPHABET[(chunk >>> 12) & 63];
    out += BASE64_ALPHABET[(chunk >>> 6) & 63];
    out += "=";
  }
  return out;
}

export function base64ToBytes(value: string): Uint8Array {
  const normalized = value.replace(/\s+/g, "");
  const clean = normalized.replace(/=+$/, "");
  const output = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let index = 0;
  for (const char of clean) {
    const valueIndex = BASE64_ALPHABET.indexOf(char);
    if (valueIndex < 0) throw new ApiError(500, "backup_corrupt", "The backup payload is not valid base64.");
    buffer = (buffer << 6) | valueIndex;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output[index] = (buffer >>> bits) & 0xff;
      index += 1;
    }
  }
  return output.subarray(0, index);
}

export function backupKeyFromEnv(keyBase64: string | undefined): Uint8Array | null {
  if (!keyBase64) return null;
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(keyBase64.trim());
  } catch {
    return null;
  }
  return bytes.byteLength === 32 ? bytes : null;
}

export interface EncryptedBackup {
  payload: Uint8Array;
  iv: Uint8Array;
}

const IV_BYTES = 12;

export async function encryptBackup(plain: Uint8Array, key: Uint8Array): Promise<EncryptedBackup> {
  const cryptoKey = await crypto.subtle.importKey("raw", key, { name: "AES-GCM" }, false, ["encrypt"]);
  const iv = new Uint8Array(IV_BYTES);
  crypto.getRandomValues(iv);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, cryptoKey, plain),
  );
  const payload = new Uint8Array(iv.byteLength + ciphertext.byteLength);
  payload.set(iv, 0);
  payload.set(ciphertext, iv.byteLength);
  return { payload, iv };
}

export async function decryptBackup(payload: Uint8Array, key: Uint8Array): Promise<Uint8Array> {
  if (payload.byteLength <= IV_BYTES) {
    throw new ApiError(500, "backup_corrupt", "The backup payload is truncated.");
  }
  const iv = payload.subarray(0, IV_BYTES);
  const ciphertext = payload.subarray(IV_BYTES);
  const cryptoKey = await crypto.subtle.importKey("raw", key, { name: "AES-GCM" }, false, ["decrypt"]);
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, cryptoKey, ciphertext);
    return new Uint8Array(plain);
  } catch {
    throw new ApiError(422, "backup_decrypt_failed", "The backup could not be decrypted with the configured key.");
  }
}
