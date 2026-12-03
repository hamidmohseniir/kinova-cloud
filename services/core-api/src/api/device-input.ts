import { ApiError, requireString } from "./http.js";

const DEVICE_KEY_ALGS = new Set(["x25519", "p256"]);

export interface DeviceInput {
  name: string;
  os: string;
  model: string | null;
  publicKey: string;
  alg: string;
}

export function parseDeviceInput(body: Record<string, unknown>): DeviceInput {
  const device = body["device"];
  if (typeof device !== "object" || device === null || Array.isArray(device)) {
    throw new ApiError(400, "validation_error", "A device object with a public key is required.");
  }
  const record = device as Record<string, unknown>;
  const name = requireString(record, "name", { minLength: 1, maxLength: 100 });
  const os = requireString(record, "os", { minLength: 1, maxLength: 60 });
  const model = typeof record["model"] === "string" ? record["model"].trim().slice(0, 100) : null;
  const publicKey = requireString(record, "publicKey", { minLength: 16, maxLength: 4096, trim: false });
  const alg = requireString(record, "alg", { minLength: 3, maxLength: 20 });
  if (!DEVICE_KEY_ALGS.has(alg)) {
    throw new ApiError(400, "validation_error", "device.alg must be x25519 or p256.");
  }
  return { name, os, model, publicKey, alg };
}
