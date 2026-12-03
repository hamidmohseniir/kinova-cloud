import type { CoreApiEnv } from "../version.js";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export interface ApiMeta {
  page?: number;
  pageSize?: number;
  total?: number;
  [key: string]: unknown;
}

const JSON_HEADERS: Record<string, string> = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

export function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, ...headers },
  });
}

export function success(data: unknown, meta?: ApiMeta, status = 200): Response {
  return jsonResponse(status, meta === undefined ? { success: true, data } : { success: true, data, meta });
}

export function failure(error: ApiError): Response {
  const headers: Record<string, string> = {};
  if (error.status === 401) headers["www-authenticate"] = "Bearer";
  return jsonResponse(error.status, {
    success: false,
    error: {
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
    },
  }, headers);
}

export function noContent(): Response {
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}

export function toErrorResponse(error: unknown): Response {
  if (error instanceof ApiError) return failure(error);
  return failure(new ApiError(500, "internal_error", "Unexpected server error."));
}

export function nowIso(now: () => Date): string {
  return now().toISOString();
}

const encoder = new TextEncoder();

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

export async function sha256Hex(value: string | Uint8Array): Promise<string> {
  const data = typeof value === "string" ? encoder.encode(value) : value;
  const digest = await crypto.subtle.digest("SHA-256", data);
  return bytesToHex(new Uint8Array(digest));
}

const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function randomToken(bytes = 32): string {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  let out = "";
  for (const byte of buffer) out += BASE64URL_ALPHABET[byte % 64];
  return out;
}

/** Human-friendly pairing code: 4-4 characters, no ambiguous characters. */
export function randomInviteCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const pick = (length: number) => {
    const buffer = new Uint8Array(length);
    crypto.getRandomValues(buffer);
    let out = "";
    for (const byte of buffer) out += alphabet[byte % alphabet.length];
    return out;
  };
  return `${pick(4)}-${pick(4)}`;
}

export async function constantTimeEqualStrings(a: string, b: string): Promise<boolean> {
  const [digestA, digestB] = await Promise.all([sha256Hex(a), sha256Hex(b)]);
  let difference = 0;
  for (let index = 0; index < digestA.length; index += 1) {
    difference |= digestA.charCodeAt(index) ^ digestB.charCodeAt(index);
  }
  return difference === 0;
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

export interface Pagination {
  page: number;
  pageSize: number;
  offset: number;
}

export function pagination(url: URL, defaultSize = 20, maxSize = 100): Pagination {
  const rawPage = Number(url.searchParams.get("page") ?? "1");
  const rawSize = Number(url.searchParams.get("pageSize") ?? String(defaultSize));
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const pageSize =
    Number.isFinite(rawSize) && rawSize >= 1 ? Math.min(maxSize, Math.floor(rawSize)) : defaultSize;
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export function clampLimit(value: string | null, fallback: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(max, Math.floor(parsed));
}

const MAX_JSON_BODY_BYTES = 128 * 1024;

export async function readJsonBody<T = Record<string, unknown>>(request: Request): Promise<T> {
  const header = request.headers.get("content-type") ?? "";
  if (!header.toLowerCase().includes("application/json")) {
    throw new ApiError(415, "unsupported_media_type", "Send the body as application/json.");
  }
  const text = await request.text();
  if (text.length > MAX_JSON_BODY_BYTES) {
    throw new ApiError(413, "payload_too_large", "The JSON body is too large.");
  }
  if (!text.trim()) {
    throw new ApiError(400, "invalid_json", "The request body is empty.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ApiError(400, "invalid_json", "The request body is not valid JSON.");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ApiError(400, "invalid_json", "The request body must be a JSON object.");
  }
  return parsed as T;
}

export function requireString(
  body: Record<string, unknown>,
  field: string,
  options: { minLength?: number; maxLength?: number; trim?: boolean } = {},
): string {
  const raw = body[field];
  if (typeof raw !== "string") {
    throw new ApiError(400, "validation_error", `Field "${field}" is required and must be a string.`, {
      field,
    });
  }
  const value = options.trim === false ? raw : raw.trim();
  const min = options.minLength ?? 1;
  const max = options.maxLength ?? 500;
  if (value.length < min || value.length > max) {
    throw new ApiError(
      400,
      "validation_error",
      `Field "${field}" must be between ${min} and ${max} characters.`,
      { field },
    );
  }
  return value;
}

export function requireEmail(body: Record<string, unknown>, field = "email"): string {
  const value = normalizeEmail(requireString(body, field, { maxLength: 254 }));
  if (!isValidEmail(value)) {
    throw new ApiError(400, "validation_error", "A valid email address is required.", { field });
  }
  return value;
}

export function requirePassword(body: Record<string, unknown>, field = "password"): string {
  const raw = body[field];
  if (typeof raw !== "string") {
    throw new ApiError(400, "validation_error", `Field "${field}" is required.`, { field });
  }
  if (raw.length < 12 || raw.length > 256) {
    throw new ApiError(
      400,
      "validation_error",
      "Passwords must be 12 to 256 characters long.",
      { field },
    );
  }
  return raw;
}

export function optionalString(
  body: Record<string, unknown>,
  field: string,
  maxLength = 200,
): string | null {
  const raw = body[field];
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw new ApiError(400, "validation_error", `Field "${field}" must be a string.`, { field });
  }
  const value = raw.trim();
  if (!value) return null;
  if (value.length > maxLength) {
    throw new ApiError(400, "validation_error", `Field "${field}" is too long.`, { field });
  }
  return value;
}

export function clientIp(request: Request): string | null {
  return request.headers.get("cf-connecting-ip");
}

export function userAgent(request: Request): string | null {
  const value = request.headers.get("user-agent");
  return value ? value.slice(0, 400) : null;
}

export function requireDb(env: CoreApiEnv): D1Database {
  if (!env.KINOVA_DB) {
    throw new ApiError(503, "database_unavailable", "The database binding is not configured.");
  }
  return env.KINOVA_DB;
}

function allowedOrigins(env: CoreApiEnv): string[] {
  return (env.KINOVA_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export const REFRESH_COOKIE = "kinova_refresh";

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    const value = part.slice(separator + 1).trim();
    return value || null;
  }
  return null;
}

/**
 * The cookie is only accepted from the API's own origin or an explicitly
 * allowlisted admin origin; this is the CSRF boundary for cookie refresh.
 */
export function assertTrustedOrigin(request: Request, env: CoreApiEnv): void {
  const origin = request.headers.get("origin");
  if (!origin) {
    throw new ApiError(403, "origin_required", "This request must include a trusted Origin header.");
  }
  const requestOrigin = new URL(request.url).origin;
  if (origin === requestOrigin || allowedOrigins(env).includes(origin)) return;
  throw new ApiError(403, "origin_not_allowed", "The request origin is not allowed.");
}

function refreshCookieAttributes(request: Request): { secure: boolean; sameSite: string } {
  const secure = new URL(request.url).protocol === "https:";
  const origin = request.headers.get("origin");
  const crossOrigin = origin !== null && origin !== new URL(request.url).origin;
  return {
    secure,
    // Cross-site XHR requires SameSite=None, which browsers only honour with Secure.
    sameSite: crossOrigin && secure ? "None" : "Strict",
  };
}

export function refreshCookieHeader(
  request: Request,
  token: string,
  maxAgeSeconds: number,
): string {
  const { secure, sameSite } = refreshCookieAttributes(request);
  return [
    `${REFRESH_COOKIE}=${token}`,
    "Path=/api/v1/auth",
    "HttpOnly",
    `SameSite=${sameSite}`,
    secure ? "Secure" : null,
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ]
    .filter(Boolean)
    .join("; ");
}

export function clearRefreshCookieHeader(request: Request): string {
  const { secure, sameSite } = refreshCookieAttributes(request);
  return [
    `${REFRESH_COOKIE}=`,
    "Path=/api/v1/auth",
    "HttpOnly",
    `SameSite=${sameSite}`,
    secure ? "Secure" : null,
    "Max-Age=0",
  ]
    .filter(Boolean)
    .join("; ");
}

export function withSetCookie(response: Response, cookie: string): Response {
  const headers = new Headers(response.headers);
  headers.append("set-cookie", cookie);
  return new Response(response.body, { status: response.status, headers });
}

export function corsHeaders(request: Request, env: CoreApiEnv): Record<string, string> {
  const origin = request.headers.get("origin");
  if (!origin || !allowedOrigins(env).includes(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-credentials": "true",
    "access-control-allow-methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
    "access-control-allow-headers":
      "authorization, content-type, x-kinova-device, x-kinova-reauth, idempotency-key, x-kinova-file-name, x-kinova-checksum",
    "access-control-max-age": "600",
    vary: "origin",
  };
}

export function preflight(request: Request, env: CoreApiEnv): Response | null {
  if (request.method !== "OPTIONS") return null;
  const headers = corsHeaders(request, env);
  if (!request.headers.get("origin") || Object.keys(headers).length === 0) {
    return new Response(null, { status: 403, headers: { "cache-control": "no-store" } });
  }
  return new Response(null, { status: 204, headers });
}

export function parseIntEnv(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}
