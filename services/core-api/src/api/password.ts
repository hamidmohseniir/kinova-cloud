import { bytesToHex } from "./http.js";

export interface PasswordRecord {
  hash: string;
  salt: string;
  iterations: number;
}

const ITERATIONS = 210_000;
const SALT_BYTES = 16;
const KEY_BITS = 256;

function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(hex)) {
    throw new Error("invalid hex");
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

async function derive(password: string, saltHex: string, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: hexToBytes(saltHex).buffer as ArrayBuffer,
      iterations,
    },
    key,
    KEY_BITS,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<PasswordRecord> {
  const salt = new Uint8Array(SALT_BYTES);
  crypto.getRandomValues(salt);
  const saltHex = bytesToHex(salt);
  const derived = await derive(password, saltHex, ITERATIONS);
  return { hash: bytesToHex(derived), salt: saltHex, iterations: ITERATIONS };
}

export async function verifyPassword(
  password: string,
  record: PasswordRecord,
): Promise<boolean> {
  let derived: Uint8Array;
  try {
    derived = await derive(password, record.salt, record.iterations);
  } catch {
    return false;
  }
  const expected = hexToBytes(record.hash);
  if (derived.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < derived.length; index += 1) {
    difference |= derived[index]! ^ expected[index]!;
  }
  return difference === 0;
}
