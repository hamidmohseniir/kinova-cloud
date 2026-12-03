import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { createWorker } from "../index.js";
import type { CoreApiEnv } from "../version.js";
import { sha256Hex } from "../api/http.js";
import { createSqliteD1, splitSqlStatements, type SqliteD1 } from "./sqlite-d1.js";

const MIGRATIONS_DIR = fileURLToPath(new URL("../../migrations/", import.meta.url));

export const BOOTSTRAP_TOKEN = "bootstrap-token-for-tests-0123456789";
export const ADMIN_EMAIL = "owner@example.test";
export const ADMIN_PASSWORD = "correct-horse-battery-staple";
export const ADMIN_KEY = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

export class FakeR2Bucket {
  readonly objects = new Map<string, { bytes: Uint8Array; contentType: string }>();

  async put(
    key: string,
    value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<void> {
    let bytes: Uint8Array;
    if (value instanceof ReadableStream) {
      bytes = new Uint8Array(await new Response(value).arrayBuffer());
    } else if (value instanceof ArrayBuffer) {
      bytes = new Uint8Array(value);
    } else if (ArrayBuffer.isView(value)) {
      bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    } else if (typeof value === "string") {
      bytes = new TextEncoder().encode(value);
    } else {
      bytes = new Uint8Array(await value.arrayBuffer());
    }
    this.objects.set(key, {
      bytes,
      contentType: options?.httpMetadata?.contentType ?? "application/octet-stream",
    });
  }

  async get(key: string) {
    const entry = this.objects.get(key);
    if (!entry) return null;
    return {
      key,
      size: entry.bytes.byteLength,
      body: new Response(entry.bytes.slice()).body,
    };
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async list(options: { prefix?: string; limit?: number; cursor?: string } = {}) {
    const prefix = options.prefix ?? "";
    const limit = options.limit ?? 1000;
    const keys = [...this.objects.keys()].filter((key) => key.startsWith(prefix)).sort();
    const start = options.cursor ? Number(options.cursor) : 0;
    const page = keys.slice(start, start + limit);
    const truncated = start + page.length < keys.length;
    return {
      objects: page.map((key) => ({ key, size: this.objects.get(key)!.bytes.byteLength })),
      truncated,
      cursor: truncated ? String(start + page.length) : undefined,
    };
  }
}

export function applyMigrations(raw: SqliteD1["raw"]): string[] {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const source = readFileSync(join(MIGRATIONS_DIR, file), "utf8");
    for (const statement of splitSqlStatements(source)) {
      raw.exec(statement);
    }
  }
  return files;
}

export interface JsonResponse {
  status: number;
  body: Record<string, any>;
  headers: Headers;
}

export interface TestApp {
  env: CoreApiEnv;
  sqlite: SqliteD1;
  bucket: FakeR2Bucket;
  migrations: string[];
  studentNow: () => Date;
  advance(ms: number): void;
  request(
    method: string,
    path: string,
    options?: {
      token?: string;
      body?: unknown;
      headers?: Record<string, string>;
      deviceId?: string;
      reauth?: string;
      rawBody?: BodyInit;
    },
  ): Promise<JsonResponse>;
  bootstrap(): Promise<JsonResponse>;
  login(email: string, password: string): Promise<JsonResponse>;
  reauth(token: string, password: string): Promise<string>;
  close(): void;
}

let clock = new Date("2026-12-02T09:00:00.000Z");

export function createTestApp(overrides: Partial<CoreApiEnv> = {}): TestApp {
  clock = new Date("2026-12-02T09:00:00.000Z");
  const sqlite = createSqliteD1();
  const migrations = applyMigrations(sqlite.raw);
  const bucket = new FakeR2Bucket();

  const env: CoreApiEnv = {
    SERVICE_VERSION: "0.1.0",
    GIT_SHA: "test",
    GIT_REF: "test",
    KINOVA_ENVIRONMENT: "test",
    KINOVA_DB: sqlite.db,
    KINOVA_MEDIA: bucket as unknown as R2Bucket,
    KINOVA_BOOTSTRAP_TOKEN_HASH: "",
    KINOVA_BOOTSTRAP_EXPIRES_AT: "2026-12-03T00:00:00.000Z",
    KINOVA_BACKUP_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
    KINOVA_ALLOWED_ORIGINS: "https://admin.test",
    ...overrides,
  };

  const handler = createWorker({ now: () => clock });

  async function request(
    method: string,
    path: string,
    options: {
      token?: string;
      body?: unknown;
      headers?: Record<string, string>;
      deviceId?: string;
      reauth?: string;
      rawBody?: BodyInit;
    } = {},
  ): Promise<JsonResponse> {
    const headers = new Headers(options.headers ?? {});
    if (options.token) headers.set("authorization", `Bearer ${options.token}`);
    if (options.deviceId) headers.set("x-kinova-device", options.deviceId);
    if (options.reauth) headers.set("x-kinova-reauth", options.reauth);
    let body: BodyInit | undefined = options.rawBody;
    if (options.body !== undefined) {
      headers.set("content-type", "application/json");
      body = JSON.stringify(options.body);
    } else if (options.rawBody !== undefined && !headers.has("content-type")) {
      headers.set("content-type", "application/octet-stream");
    }
    const response = await handler.fetch(
      new Request(`https://core-api.test${path}`, { method, headers, body }),
      env,
    );
    const text = await response.text();
    let parsed: Record<string, any> = {};
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, any>;
      } catch {
        parsed = { raw: text };
      }
    }
    return { status: response.status, body: parsed, headers: response.headers };
  }

  return {
    env,
    sqlite,
    bucket,
    migrations,
    studentNow: () => clock,
    advance: (ms: number) => {
      clock = new Date(clock.getTime() + ms);
    },
    request,
    async bootstrap() {
      env.KINOVA_BOOTSTRAP_TOKEN_HASH = await sha256Hex(BOOTSTRAP_TOKEN);
      return request("POST", "/api/v1/setup/bootstrap", {
        body: {
          token: BOOTSTRAP_TOKEN,
          name: "Family Owner",
          email: ADMIN_EMAIL,
          password: ADMIN_PASSWORD,
          deviceLabel: "Owner browser",
        },
      });
    },
    login(email: string, password: string) {
      return request("POST", "/api/v1/auth/login", {
        body: { email, password, deviceLabel: "Test browser" },
      });
    },
    async reauth(token: string, password: string) {
      const response = await request("POST", "/api/v1/auth/reauth", {
        token,
        body: { password },
      });
      if (response.status !== 200) {
        throw new Error(`reauth failed: ${response.status} ${JSON.stringify(response.body)}`);
      }
      return response.body.data.reauthToken as string;
    },
    close: () => sqlite.close(),
  };
}

export interface OnboardedMember {
  memberId: string;
  userId: string;
  token: string;
  deviceId: string;
  email: string;
}

export const MEMBER_PASSWORD = "member-password-123456";

export async function onboardMember(
  app: TestApp,
  admin: AdminSession,
  email = "member@example.test",
  role: "member" | "admin" | "restricted" = "member",
): Promise<OnboardedMember> {
  const created = await app.request("POST", "/api/v1/members", {
    token: admin.token,
    body: { name: "Family Member", email, role },
  });
  if (created.status !== 201) {
    throw new Error(`member create failed: ${created.status} ${JSON.stringify(created.body)}`);
  }
  const invitationToken = created.body.data.invitation.token as string;
  const memberId = created.body.data.member.id as string;

  const redeemed = await app.request(
    "POST",
    `/api/v1/invitations/redeem/${invitationToken}`,
    {
      body: {
        password: MEMBER_PASSWORD,
        device: {
          name: "Member phone",
          os: "Android",
          model: "Pixel",
          publicKey: "member-device-public-key-000000000001",
          alg: "x25519",
        },
      },
    },
  );
  if (redeemed.status !== 201) {
    throw new Error(`redeem failed: ${redeemed.status} ${JSON.stringify(redeemed.body)}`);
  }
  return {
    memberId,
    userId: redeemed.body.data.user.id as string,
    token: redeemed.body.data.session.accessToken as string,
    deviceId: redeemed.body.data.device.id as string,
    email,
  };
}

export interface AdminSession {
  token: string;
  refreshToken: string;
  userId: string;
  memberId: string;
  adminId: string;
  sessionId: string;
  deviceId: string;
}

/**
 * Bootstraps the family owner and registers a device plus an admin key so that
 * Managed-mode messaging and attachment tests have the required recipients.
 */
export async function setupAdmin(app: TestApp): Promise<AdminSession> {
  const boot = await app.bootstrap();
  if (boot.status !== 201) {
    throw new Error(`bootstrap failed: ${boot.status} ${JSON.stringify(boot.body)}`);
  }
  const token = boot.body.data.session.accessToken as string;
  const refreshToken = boot.body.data.session.refreshToken as string;
  const envelope = await app.request("POST", "/api/v1/devices/register", {
    token,
    body: {
      device: {
        name: "Owner phone",
        os: "Android",
        model: "Pixel",
        publicKey: "device-public-key-with-enough-length-0001",
        alg: "x25519",
      },
    },
  });
  if (envelope.status !== 201) {
    throw new Error(`device register failed: ${envelope.status} ${JSON.stringify(envelope.body)}`);
  }
  const key = await app.request("POST", "/api/v1/admin/keys", {
    token,
    body: { publicKey: ADMIN_KEY, alg: "x25519" },
  });
  if (key.status !== 201) {
    throw new Error(`admin key failed: ${key.status} ${JSON.stringify(key.body)}`);
  }
  return {
    token,
    refreshToken,
    userId: boot.body.data.user.id as string,
    memberId: boot.body.data.member.id as string,
    adminId: boot.body.data.admin.id as string,
    sessionId: boot.body.data.session.id as string,
    deviceId: envelope.body.data.device.id as string,
  };
}
