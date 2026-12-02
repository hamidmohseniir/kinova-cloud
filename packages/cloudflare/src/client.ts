import { randomBytes } from "node:crypto";
import { z } from "zod";
import { redactSecret } from "./redact.js";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface CloudflareAccount {
  id: string;
  name: string;
}

export type CloudflareAuthMode = "apiToken" | "globalApiKey";

export interface ApiTokenCredentials {
  mode: "apiToken";
  token: string;
}

export interface GlobalApiKeyCredentials {
  mode: "globalApiKey";
  email: string;
  apiKey: string;
}

export type CloudflareCredentials = ApiTokenCredentials | GlobalApiKeyCredentials;

export interface CredentialVerification {
  mode: CloudflareAuthMode;
  id: string;
  status: string;
  email?: string;
  expiresOn?: string;
}

export interface D1DatabaseInfo {
  uuid: string;
  name: string;
}

export interface R2BucketInfo {
  name: string;
}

export interface WorkerScriptInfo {
  id: string;
  modifiedOn?: string;
}

export interface D1QueryResult {
  results?: Record<string, unknown>[];
  success?: boolean;
}

const envelopeSchema = z.object({
  success: z.boolean(),
  errors: z.array(z.object({ code: z.number(), message: z.string() })).optional(),
  result: z.unknown(),
});

const accountSchema = z.object({ id: z.string(), name: z.string() });
const userSchema = z.object({ id: z.string(), email: z.string().optional() });
const tokenVerificationSchema = z.object({
  id: z.string().optional(),
  status: z.string(),
  expires_on: z.string().optional(),
});
const d1Schema = z.object({ uuid: z.string(), name: z.string() });
const bucketSchema = z.object({ name: z.string() });
const workerSchema = z.object({ id: z.string(), modified_on: z.string().optional() });

export class CloudflareApiError extends Error {
  readonly status: number;
  readonly code: number | undefined;
  readonly details: string;

  constructor(message: string, status: number, code?: number, details = "") {
    super(message);
    this.name = "CloudflareApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface CloudflareApiOptions {
  credentials: CloudflareCredentials;
  fetchImpl?: FetchLike;
  baseUrl?: string;
  timeoutMs?: number;
  userAgent?: string;
}

function normalizeCredentials(credentials: CloudflareCredentials): CloudflareCredentials {
  if (credentials.mode === "apiToken") {
    const token = credentials.token.trim();
    if (token.length < 8) {
      throw new Error("A Cloudflare API token is required.");
    }
    return { mode: "apiToken", token };
  }
  const email = credentials.email.trim();
  const apiKey = credentials.apiKey.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("A valid Cloudflare account email is required for a Global API Key.");
  }
  if (apiKey.length < 8) {
    throw new Error("A Cloudflare Global API Key is required.");
  }
  return { mode: "globalApiKey", email, apiKey };
}

export function credentialSecret(credentials: CloudflareCredentials | undefined): string | undefined {
  if (!credentials) return undefined;
  return credentials.mode === "apiToken" ? credentials.token : credentials.apiKey;
}

function extractArray(result: unknown, key: string): unknown[] | null {
  if (Array.isArray(result)) return result;
  if (result && typeof result === "object") {
    const value = (result as Record<string, unknown>)[key];
    if (Array.isArray(value)) return value;
  }
  return null;
}

export class CloudflareApi {
  readonly #credentials: CloudflareCredentials;
  readonly #fetchImpl: FetchLike;
  readonly #baseUrl: string;
  readonly #timeoutMs: number;
  readonly #userAgent: string;

  constructor(options: CloudflareApiOptions) {
    this.#credentials = normalizeCredentials(options.credentials);
    this.#fetchImpl = options.fetchImpl ?? fetch;
    this.#baseUrl = (options.baseUrl ?? "https://api.cloudflare.com").replace(/\/$/, "");
    this.#timeoutMs = options.timeoutMs ?? 15_000;
    this.#userAgent = options.userAgent ?? "kinova-cloud-installer/0.1";
  }

  get authMode(): CloudflareAuthMode {
    return this.#credentials.mode;
  }

  redact(text: string): string {
    return redactSecret(text, credentialSecret(this.#credentials));
  }

  #authHeaders(): Record<string, string> {
    if (this.#credentials.mode === "apiToken") {
      return { authorization: `Bearer ${this.#credentials.token}` };
    }
    return {
      "x-auth-email": this.#credentials.email,
      "x-auth-key": this.#credentials.apiKey,
    };
  }

  async request<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
    return this.#execute<T>(method, path, {
      contentType: "application/json",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  async #execute<T>(
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    init: { contentType?: string; body?: string },
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.#timeoutMs);
    let response: Response;
    try {
      response = await this.#fetchImpl(`${this.#baseUrl}/client/v4${path}`, {
        method,
        headers: {
          ...this.#authHeaders(),
          accept: "application/json",
          ...(init.contentType ? { "content-type": init.contentType } : {}),
          "user-agent": this.#userAgent,
        },
        ...(init.body === undefined ? {} : { body: init.body }),
        signal: controller.signal,
      });
    } catch (error) {
      const aborted = error instanceof Error && error.name === "AbortError";
      throw new CloudflareApiError(
        aborted
          ? `Cloudflare API request timed out after ${this.#timeoutMs} ms.`
          : "Could not reach the Cloudflare API.",
        0,
      );
    } finally {
      clearTimeout(timer);
    }

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    const envelope = envelopeSchema.safeParse(payload);
    if (!response.ok || (envelope.success && envelope.data.success === false)) {
      const messages = envelope.success
        ? (envelope.data.errors ?? []).map((entry) => entry.message).join("; ")
        : "";
      const rawMessage = messages || `Cloudflare API returned HTTP ${response.status}.`;
      throw new CloudflareApiError(
        redactSecret(rawMessage, credentialSecret(this.#credentials)),
        response.status,
        envelope.success ? envelope.data.errors?.[0]?.code : undefined,
        redactSecret(messages, credentialSecret(this.#credentials)),
      );
    }
    if (!envelope.success) {
      throw new CloudflareApiError("Unexpected Cloudflare API response.", response.status);
    }
    return envelope.data.result as T;
  }

  async verifyCredentials(): Promise<CredentialVerification> {
    if (this.#credentials.mode === "globalApiKey") {
      const user = await this.verifyGlobalApiKey();
      return { mode: "globalApiKey", ...user };
    }
    const verification = await this.verifyToken();
    return { mode: "apiToken", ...verification };
  }

  async verifyToken(): Promise<Omit<CredentialVerification, "mode">> {
    if (this.#credentials.mode !== "apiToken") {
      throw new Error("API token verification requires API token authentication.");
    }
    const result = await this.request<unknown>("GET", "/user/tokens/verify");
    const parsed = tokenVerificationSchema.safeParse(result);
    if (!parsed.success) {
      throw new CloudflareApiError("Unexpected token verification response.", 200);
    }
    return {
      id: parsed.data.id ?? "",
      status: parsed.data.status,
      ...(parsed.data.expires_on ? { expiresOn: parsed.data.expires_on } : {}),
    };
  }

  async verifyGlobalApiKey(): Promise<Omit<CredentialVerification, "mode">> {
    if (this.#credentials.mode !== "globalApiKey") {
      throw new Error("Global API Key verification requires Global API Key authentication.");
    }
    const result = await this.request<unknown>("GET", "/user");
    const parsed = userSchema.safeParse(result);
    if (!parsed.success) {
      throw new CloudflareApiError("Unexpected user verification response.", 200);
    }
    return {
      id: parsed.data.id,
      status: "active",
      ...(parsed.data.email ? { email: parsed.data.email } : {}),
    };
  }

  async listAccounts(): Promise<CloudflareAccount[]> {
    const result = await this.request<unknown>("GET", "/accounts?per_page=50");
    const items = extractArray(result, "accounts");
    const parsed = z.array(accountSchema).safeParse(items);
    if (!parsed.success) {
      throw new CloudflareApiError("Unexpected account list response.", 200);
    }
    return parsed.data.map((account) => ({ id: account.id, name: account.name }));
  }

  async listD1Databases(accountId: string): Promise<D1DatabaseInfo[]> {
    const result = await this.request<unknown>(
      "GET",
      `/accounts/${encodeURIComponent(accountId)}/d1/database?per_page=100`,
    );
    const parsed = z.array(d1Schema).safeParse(extractArray(result, "databases"));
    if (!parsed.success) {
      throw new CloudflareApiError("Unexpected D1 database list response.", 200);
    }
    return parsed.data.map((database) => ({ uuid: database.uuid, name: database.name }));
  }

  async listR2Buckets(accountId: string): Promise<R2BucketInfo[]> {
    const result = await this.request<unknown>(
      "GET",
      `/accounts/${encodeURIComponent(accountId)}/r2/buckets`,
    );
    const parsed = z.array(bucketSchema).safeParse(extractArray(result, "buckets"));
    if (!parsed.success) {
      throw new CloudflareApiError("Unexpected R2 bucket list response.", 200);
    }
    return parsed.data.map((bucket) => ({ name: bucket.name }));
  }

  async listWorkers(accountId: string): Promise<WorkerScriptInfo[]> {
    const result = await this.request<unknown>(
      "GET",
      `/accounts/${encodeURIComponent(accountId)}/workers/scripts`,
    );
    const parsed = z.array(workerSchema).safeParse(extractArray(result, "scripts"));
    if (!parsed.success) {
      throw new CloudflareApiError("Unexpected Worker script list response.", 200);
    }
    return parsed.data.map((worker) => ({
      id: worker.id,
      ...(worker.modified_on ? { modifiedOn: worker.modified_on } : {}),
    }));
  }

  async createD1Database(accountId: string, name: string): Promise<D1DatabaseInfo> {
    const result = await this.request<unknown>(
      "POST",
      `/accounts/${encodeURIComponent(accountId)}/d1/database`,
      { name },
    );
    const parsed = d1Schema.safeParse(result);
    if (!parsed.success) {
      throw new CloudflareApiError("Unexpected D1 database creation response.", 200);
    }
    return { uuid: parsed.data.uuid, name: parsed.data.name };
  }

  async createR2Bucket(accountId: string, name: string): Promise<void> {
    await this.request<unknown>(
      "POST",
      `/accounts/${encodeURIComponent(accountId)}/r2/buckets`,
      { name },
    );
  }

  async queryD1(
    accountId: string,
    databaseId: string,
    sql: string,
    params?: (string | number | null)[],
  ): Promise<D1QueryResult[]> {
    const result = await this.request<unknown>(
      "POST",
      `/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}/query`,
      { sql, ...(params === undefined ? {} : { params }) },
    );
    if (!Array.isArray(result)) {
      throw new CloudflareApiError("Unexpected D1 query response.", 200);
    }
    return result as D1QueryResult[];
  }

  async putWorkerSecret(
    accountId: string,
    scriptName: string,
    name: string,
    text: string,
  ): Promise<void> {
    const boundary = `----kinovaFormBoundary${randomBytes(12).toString("hex")}`;
    const field = (key: string, value: string) =>
      `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`;
    const body =
      field("name", name) +
      field("text", text) +
      field("type", "secret_text") +
      `--${boundary}--\r\n`;
    await this.#execute<unknown>(
      "PUT",
      `/accounts/${encodeURIComponent(accountId)}/workers/scripts/${encodeURIComponent(scriptName)}/secrets`,
      { contentType: `multipart/form-data; boundary=${boundary}`, body },
    );
  }
}
