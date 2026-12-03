export type RuntimeConfigSource = "same-origin" | "runtime-file" | "dev-override";

export interface RuntimeConfig {
  schemaVersion: 1;
  apiBaseUrl: string;
  installationId: string;
  apiVersion: "v1";
  environment: string;
  setupCompleted: boolean;
  capabilities: Record<string, boolean>;
  auth: {
    login: boolean;
    refreshCookie: boolean;
    reauth: boolean;
    deviceHeader: boolean;
  };
  source: RuntimeConfigSource;
}

export interface DiscoveryConfig {
  schemaVersion: 1;
  installationId: string;
  apiVersion: string;
  apiBaseUrl: string | null;
  environment: string;
  setup: { completed: boolean };
  capabilities: Record<string, boolean>;
  auth: RuntimeConfig["auth"];
}

export type ConfigErrorCode =
  | "config_unreachable"
  | "config_invalid"
  | "config_incompatible"
  | "origin_invalid"
  | "discovery_failed"
  | "discovery_invalid"
  | "installation_mismatch"
  | "api_version_mismatch";

export class ConfigError extends Error {
  constructor(
    readonly code: ConfigErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ConfigError";
  }
}

const INSTALLATION_ID = /^kin_[A-Za-z0-9_-]{8,}$/;
const TIMEOUT_MS = 8000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Normalizes an API base to an absolute origin+path without a trailing slash.
 * Empty means same-origin relative requests.
 */
export function normalizeApiBase(raw: string): string {
  const value = raw.trim();
  if (!value) return "";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError("origin_invalid", "The API base URL is not a valid absolute URL.");
  }
  if (url.username || url.password) {
    throw new ConfigError("origin_invalid", "The API base URL must not contain credentials.");
  }
  const localhost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && localhost)) {
    throw new ConfigError("origin_invalid", "The API base URL must use HTTPS.");
  }
  if (url.search || url.hash) {
    throw new ConfigError("origin_invalid", "The API base URL must not contain a query or fragment.");
  }
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.origin}${path === "/" ? "" : path}`;
}

export function parseRuntimeFile(value: unknown): {
  apiBaseUrl: string;
  installationId: string | null;
} {
  if (!isRecord(value)) {
    throw new ConfigError("config_invalid", "The runtime configuration must be a JSON object.");
  }
  if (value["schemaVersion"] !== 1) {
    throw new ConfigError("config_incompatible", "Unsupported runtime configuration schema.");
  }
  const rawBase = value["apiBaseUrl"];
  if (rawBase !== undefined && typeof rawBase !== "string") {
    throw new ConfigError("config_invalid", "apiBaseUrl must be a string.");
  }
  const rawId = value["installationId"];
  if (rawId !== undefined && typeof rawId !== "string") {
    throw new ConfigError("config_invalid", "installationId must be a string.");
  }
  if (rawId !== undefined && !INSTALLATION_ID.test(rawId)) {
    throw new ConfigError("config_invalid", "installationId has an invalid format.");
  }
  const apiVersion = value["apiVersion"];
  if (apiVersion !== undefined && apiVersion !== "v1") {
    throw new ConfigError("api_version_mismatch", "The runtime configuration targets another API version.");
  }
  return {
    apiBaseUrl: normalizeApiBase(typeof rawBase === "string" ? rawBase : ""),
    installationId: typeof rawId === "string" ? rawId : null,
  };
}

export function parseDiscovery(value: unknown): DiscoveryConfig {
  if (!isRecord(value) || value["success"] !== true || !isRecord(value["data"])) {
    throw new ConfigError("discovery_invalid", "The discovery endpoint returned an unexpected envelope.");
  }
  const data = value["data"];
  if (data["schemaVersion"] !== 1) {
    throw new ConfigError("discovery_invalid", "The discovery schema is not supported.");
  }
  if (data["apiVersion"] !== "v1") {
    throw new ConfigError("api_version_mismatch", "The Kinova API version is not supported.");
  }
  const installationId = data["installationId"];
  if (typeof installationId !== "string" || !INSTALLATION_ID.test(installationId)) {
    throw new ConfigError("discovery_invalid", "The installation identity is missing or malformed.");
  }
  const apiBaseUrl = data["apiBaseUrl"];
  if (apiBaseUrl !== null && typeof apiBaseUrl !== "string") {
    throw new ConfigError("discovery_invalid", "apiBaseUrl must be null or a string.");
  }
  const setup = data["setup"];
  if (!isRecord(setup) || typeof setup["completed"] !== "boolean") {
    throw new ConfigError("discovery_invalid", "The setup status is missing.");
  }
  return {
    schemaVersion: 1,
    installationId,
    apiVersion: "v1",
    apiBaseUrl: apiBaseUrl === null ? null : normalizeApiBase(apiBaseUrl),
    environment: typeof data["environment"] === "string" ? data["environment"] : "unknown",
    setup: { completed: setup["completed"] },
    capabilities: isRecord(data["capabilities"])
      ? Object.fromEntries(
          Object.entries(data["capabilities"]).filter((entry): entry is [string, boolean] =>
            typeof entry[1] === "boolean",
          ),
        )
      : {},
    auth: isRecord(data["auth"])
      ? {
          login: data["auth"]["login"] === true,
          refreshCookie: data["auth"]["refreshCookie"] === true,
          reauth: data["auth"]["reauth"] === true,
          deviceHeader: data["auth"]["deviceHeader"] === true,
        }
      : { login: false, refreshCookie: false, reauth: false, deviceHeader: false },
  };
}

export interface LoadConfigOptions {
  fetchImpl?: typeof fetch;
  baseUri?: string;
  devApiBase?: string | null;
  timeoutMs?: number;
}

function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal !== "undefined" && "timeout" in AbortSignal) {
    return AbortSignal.timeout(ms);
  }
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

async function fetchJson(url: string, fetchImpl: typeof fetch, timeoutMs: number): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: { accept: "application/json" },
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: timeoutSignal(timeoutMs),
    });
  } catch {
    throw new ConfigError("config_unreachable", "The configuration request could not be completed.");
  }
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new ConfigError("config_unreachable", `The configuration request returned HTTP ${response.status}.`);
  }
  try {
    return await response.json();
  } catch {
    throw new ConfigError("config_invalid", "The configuration response is not valid JSON.");
  }
}

/**
 * Resolution order:
 * 1. explicit development override (never used in production builds)
 * 2. ./kinova-runtime-config.json on the admin origin
 * 3. same-origin relative API paths
 *
 * Every candidate is validated against the public discovery endpoint.
 */
export async function loadRuntimeConfig(options: LoadConfigOptions = {}): Promise<RuntimeConfig> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const baseUri = options.baseUri ?? (typeof document === "undefined" ? "http://localhost/" : document.baseURI);
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;

  let apiBaseUrl = "";
  let source: RuntimeConfigSource = "same-origin";
  let expectedInstallationId: string | null = null;

  if (options.devApiBase) {
    apiBaseUrl = normalizeApiBase(options.devApiBase);
    source = "dev-override";
  } else {
    let fileValue: unknown = null;
    try {
      fileValue = await fetchJson(new URL("kinova-runtime-config.json", baseUri).toString(), fetchImpl, timeoutMs);
    } catch (error) {
      if (error instanceof ConfigError && error.code === "config_unreachable") {
        throw new ConfigError(
          "config_unreachable",
          "The runtime configuration file could not be loaded. Check the admin hosting setup.",
        );
      }
      throw error;
    }
    if (fileValue !== null) {
      const parsed = parseRuntimeFile(fileValue);
      apiBaseUrl = parsed.apiBaseUrl;
      expectedInstallationId = parsed.installationId;
      source = "runtime-file";
    }
  }

  const discoveryUrl = `${apiBaseUrl}/api/v1/setup/public-config`;
  let discoveryValue: unknown;
  try {
    discoveryValue = await fetchJson(discoveryUrl, fetchImpl, timeoutMs);
  } catch (error) {
    if (error instanceof ConfigError && error.code === "config_invalid") throw error;
    throw new ConfigError(
      "discovery_failed",
      "The Kinova API discovery endpoint is unreachable at the configured URL.",
    );
  }
  if (discoveryValue === null) {
    throw new ConfigError("discovery_failed", "The Kinova discovery endpoint was not found at this URL.");
  }
  const discovery = parseDiscovery(discoveryValue);
  if (expectedInstallationId && expectedInstallationId !== discovery.installationId) {
    throw new ConfigError(
      "installation_mismatch",
      "The configured installation identity does not match the API. Refusing to connect.",
    );
  }
  if (discovery.apiBaseUrl !== null && apiBaseUrl && discovery.apiBaseUrl !== apiBaseUrl) {
    throw new ConfigError(
      "installation_mismatch",
      "The API reports a different canonical origin. Refusing to connect.",
    );
  }

  return {
    schemaVersion: 1,
    apiBaseUrl,
    installationId: discovery.installationId,
    apiVersion: "v1",
    environment: discovery.environment,
    setupCompleted: discovery.setup.completed,
    capabilities: discovery.capabilities,
    auth: discovery.auth,
    source,
  };
}

export function defaultAdminMode(): "mock" | "real" {
  const env = (import.meta as { env?: Record<string, string | boolean | undefined> }).env;
  if (!env) return "real";
  return env["DEV"] === true && env["VITE_KINOVA_ADMIN_MODE"] === "mock" ? "mock" : "real";
}

export function devApiBase(): string | null {
  const env = (import.meta as { env?: Record<string, string | boolean | undefined> }).env;
  if (!env || env["DEV"] !== true) return null;
  const value = env["VITE_KINOVA_API_BASE_URL"];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}