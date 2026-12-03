import type {
  ApiEnvelope,
  CurrentUserResponse,
  LoginInput,
  LoginResult,
  ReauthResult,
  SessionTokens,
} from "./types";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }

  get isAuthError(): boolean {
    return this.status === 401 || this.code === "session_revoked" || this.code === "device_revoked";
  }

  get isPermissionError(): boolean {
    return this.status === 403 && !this.isReauthError;
  }

  get isReauthError(): boolean {
    return this.code === "reauth_required" || this.code === "reauth_invalid" || this.code === "reauth_expired";
  }

  get isNetworkError(): boolean {
    return this.status === 0;
  }

  get isUnsupported(): boolean {
    return this.code === "unsupported" || this.status === 422 || this.code === "capability_unsupported";
  }
}

export interface TokenStore {
  get(): SessionTokens | null;
  set(tokens: SessionTokens | null): void;
}

export class MemoryTokenStore implements TokenStore {
  #value: SessionTokens | null = null;

  get(): SessionTokens | null {
    return this.#value;
  }

  set(tokens: SessionTokens | null): void {
    this.#value = tokens;
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  fetchImpl?: typeof fetch;
  store?: TokenStore;
  onSessionCleared?: () => void;
  timeoutMs?: number;
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  idempotencyKey?: string;
  reauthToken?: string;
  signal?: AbortSignal;
  auth?: boolean;
  timeoutMs?: number;
}

export interface RawResponse<T> {
  status: number;
  data: T;
  meta: Record<string, unknown>;
}

const JSON_CONTENT_TYPE = "application/json";
const DEFAULT_TIMEOUT_MS = 15_000;
const AUTH_PATHS = new Set([
  "/api/v1/auth/login",
  "/api/v1/auth/refresh",
  "/api/v1/auth/logout",
  "/api/v1/auth/logout-all",
  "/api/v1/auth/reauth",
]);

function joinUrl(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  const suffix = path.startsWith("/") ? path : `/${path}`;
  return `${base}${suffix}`;
}

function isEnvelope(value: unknown): value is ApiEnvelope<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { success?: unknown }).success === "boolean"
  );
}

function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal !== "undefined" && "timeout" in AbortSignal) {
    return AbortSignal.timeout(ms);
  }
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

function combinedSignal(external: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = timeoutSignal(timeoutMs);
  if (!external) return timeout;
  if (typeof AbortSignal.any === "function") return AbortSignal.any([external, timeout]);
  return timeout;
}

/**
 * Browser API client for one Kinova installation. The access token is held in
 * memory only; the refresh token is an HttpOnly cookie set by the backend, so
 * every request is sent with credentials included.
 */
export class KinovaApiClient {
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;
  readonly #store: TokenStore;
  readonly #onSessionCleared: (() => void) | undefined;
  readonly #timeoutMs: number;
  #refreshInFlight: Promise<boolean> | null = null;
  #reauthToken: string | null = null;

  constructor(options: ApiClientOptions) {
    this.#baseUrl = options.baseUrl;
    this.#fetch = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.#store = options.store ?? new MemoryTokenStore();
    this.#onSessionCleared = options.onSessionCleared;
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  get baseUrl(): string {
    return this.#baseUrl;
  }

  get session(): SessionTokens | null {
    return this.#store.get();
  }

  get hasSession(): boolean {
    return Boolean(this.#store.get()?.accessToken);
  }

  setSession(tokens: SessionTokens | null): void {
    this.#store.set(tokens);
  }

  setAccessToken(accessToken: string): void {
    const current = this.#store.get();
    this.#store.set({ accessToken, deviceId: current?.deviceId });
  }

  clearSession(): void {
    this.#reauthToken = null;
    this.#store.set(null);
    this.#onSessionCleared?.();
  }

  async login(input: LoginInput): Promise<LoginResult> {
    const result = await this.request<LoginResult>("/api/v1/auth/login", {
      method: "POST",
      body: input,
      auth: false,
    });
    this.setSession({ accessToken: result.session.accessToken });
    return result;
  }

  async logout(): Promise<void> {
    try {
      if (this.hasSession) {
        await this.request("/api/v1/auth/logout", { method: "POST" });
      } else {
        await this.request("/api/v1/auth/logout", {
          method: "POST",
          body: {},
          auth: false,
        });
      }
    } finally {
      this.clearSession();
    }
  }

  /**
   * Rotates the session using the HttpOnly refresh cookie. Returns false when
   * the session no longer exists (expired, revoked, or forged).
   */
  async refresh(): Promise<boolean> {
    if (this.#refreshInFlight) return this.#refreshInFlight;
    this.#refreshInFlight = (async () => {
      try {
        const result = await this.request<{ session: { accessToken: string } }>(
          "/api/v1/auth/refresh",
          {
            method: "POST",
            body: {},
            auth: false,
          },
        );
        if (!result.session?.accessToken) {
          this.clearSession();
          return false;
        }
        this.setAccessToken(result.session.accessToken);
        return true;
      } catch {
        this.clearSession();
        return false;
      } finally {
        this.#refreshInFlight = null;
      }
    })();
    return this.#refreshInFlight;
  }

  /** Restores a browser session after a reload and returns the current identity. */
  async restore(): Promise<CurrentUserResponse | null> {
    const refreshed = await this.refresh();
    if (!refreshed) return null;
    try {
      return await this.request<CurrentUserResponse>("/api/v1/auth/me");
    } catch {
      this.clearSession();
      return null;
    }
  }

  async reauth(password: string): Promise<string> {
    const result = await this.request<ReauthResult>("/api/v1/auth/reauth", {
      method: "POST",
      body: { password },
    });
    this.#reauthToken = result.token;
    return result.token;
  }

  get reauthToken(): string | null {
    return this.#reauthToken;
  }

  clearReauthToken(): void {
    this.#reauthToken = null;
  }

  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const response = await this.requestWithMeta<T>(path, options);
    return response.data;
  }

  async requestWithMeta<T>(path: string, options: RequestOptions = {}): Promise<RawResponse<T>> {
    try {
      return await this.#send<T>(path, options);
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 401 &&
        options.auth !== false &&
        !AUTH_PATHS.has(path)
      ) {
        const refreshed = await this.refresh();
        if (refreshed) return this.#send<T>(path, options);
      }
      throw error;
    }
  }

  /** Fetches a non-JSON response (for example the audit CSV export). */
  async requestRaw(path: string, options: RequestOptions = {}): Promise<{ status: number; body: string; contentType: string }> {
    const headers = new Headers(options.headers ?? {});
    const session = this.session;
    if (options.auth !== false && session?.accessToken) {
      headers.set("authorization", `Bearer ${session.accessToken}`);
    }
    if (session?.deviceId) headers.set("x-kinova-device", session.deviceId);
    let response: Response;
    try {
      response = await this.#fetch(joinUrl(this.#baseUrl, path), {
        method: options.method ?? "GET",
        headers,
        credentials: "include",
        cache: "no-store",
        signal: combinedSignal(options.signal, options.timeoutMs ?? this.#timeoutMs),
      });
    } catch (error) {
      throw new ApiError(0, "network_error", "The Kinova API is unreachable.", {
        cause: error instanceof Error ? error.message : String(error),
      });
    }
    const body = await response.text();
    if (!response.ok) {
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(body) as unknown;
      } catch {
        parsed = null;
      }
      if (isEnvelope(parsed) && !parsed.success) {
        throw new ApiError(response.status, parsed.error.code, parsed.error.message, parsed.error.details);
      }
      throw new ApiError(response.status, "unexpected_response", `The API returned HTTP ${response.status}.`);
    }
    return {
      status: response.status,
      body,
      contentType: response.headers.get("content-type") ?? "application/octet-stream",
    };
  }

  async #send<T>(path: string, options: RequestOptions): Promise<RawResponse<T>> {
    const headers = new Headers(options.headers ?? {});
    const session = this.session;
    if (options.auth !== false && session?.accessToken) {
      headers.set("authorization", `Bearer ${session.accessToken}`);
    }
    if (session?.deviceId) headers.set("x-kinova-device", session.deviceId);
    const reauth = options.reauthToken ?? this.#reauthToken;
    if (reauth) headers.set("x-kinova-reauth", reauth);
    if (options.idempotencyKey) headers.set("idempotency-key", options.idempotencyKey);
    let body: BodyInit | undefined;
    if (options.body !== undefined) {
      headers.set("content-type", JSON_CONTENT_TYPE);
      body = JSON.stringify(options.body);
    }
    let response: Response;
    try {
      response = await this.#fetch(joinUrl(this.#baseUrl, path), {
        method: options.method ?? "GET",
        headers,
        body,
        credentials: "include",
        cache: "no-store",
        signal: combinedSignal(options.signal, options.timeoutMs ?? this.#timeoutMs),
      });
    } catch (error) {
      const aborted = error instanceof DOMException && error.name === "AbortError";
      throw new ApiError(
        0,
        aborted ? "timeout" : "network_error",
        aborted
          ? "The Kinova API did not respond in time."
          : "The Kinova API is unreachable. Check the network and the API URL.",
        { cause: error instanceof Error ? error.message : String(error) },
      );
    }
    const text = await response.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text) as unknown;
      } catch {
        parsed = text;
      }
    }
    if (!response.ok) {
      if (isEnvelope(parsed) && !parsed.success) {
        throw new ApiError(
          response.status,
          parsed.error.code,
          parsed.error.message,
          parsed.error.details,
        );
      }
      throw new ApiError(
        response.status,
        "unexpected_response",
        `The API returned HTTP ${response.status} without a Kinova error envelope.`,
      );
    }
    if (!isEnvelope(parsed) || !parsed.success) {
      throw new ApiError(
        response.status,
        "invalid_envelope",
        "The API response did not match the Kinova envelope contract.",
      );
    }
    return {
      status: response.status,
      data: parsed.data as T,
      meta: parsed.meta ?? {},
    };
  }
}
