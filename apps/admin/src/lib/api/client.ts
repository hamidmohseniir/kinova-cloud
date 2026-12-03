import type {
  ApiEnvelope,
  LoginInput,
  LoginResult,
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
    return this.status === 403;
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
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  idempotencyKey?: string;
  reauthToken?: string;
  signal?: AbortSignal;
  auth?: boolean;
}

export interface RawResponse<T> {
  status: number;
  data: T;
  meta: Record<string, unknown>;
}

const JSON_CONTENT_TYPE = "application/json";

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

export class KinovaApiClient {
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;
  readonly #store: TokenStore;
  readonly #onSessionCleared: (() => void) | undefined;
  #refreshInFlight: Promise<boolean> | null = null;

  constructor(options: ApiClientOptions) {
    this.#baseUrl = options.baseUrl;
    this.#fetch = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.#store = options.store ?? new MemoryTokenStore();
    this.#onSessionCleared = options.onSessionCleared;
  }

  get session(): SessionTokens | null {
    return this.#store.get();
  }

  setSession(tokens: SessionTokens | null): void {
    this.#store.set(tokens);
  }

  clearSession(): void {
    this.#store.set(null);
    this.#onSessionCleared?.();
  }

  async login(input: LoginInput): Promise<LoginResult> {
    const result = await this.request<LoginResult>("/api/v1/auth/login", {
      method: "POST",
      body: input,
      auth: false,
    });
    this.setSession({
      accessToken: result.session.accessToken,
      refreshToken: result.session.refreshToken,
    });
    return result;
  }

  async logout(): Promise<void> {
    try {
      await this.request("/api/v1/auth/logout", { method: "POST" });
    } finally {
      this.clearSession();
    }
  }

  /** Rotates the refresh token; returns false when the session is gone. */
  async refresh(): Promise<boolean> {
    if (this.#refreshInFlight) return this.#refreshInFlight;
    const session = this.session;
    if (!session?.refreshToken) return false;
    this.#refreshInFlight = (async () => {
      try {
        const result = await this.request<{ session: { accessToken: string; refreshToken: string } }>(
          "/api/v1/auth/refresh",
          {
            method: "POST",
            body: { refreshToken: session.refreshToken },
            auth: false,
          },
        );
        this.setSession({
          accessToken: result.session.accessToken,
          refreshToken: result.session.refreshToken,
          deviceId: session.deviceId,
        });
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
        this.session?.refreshToken
      ) {
        const refreshed = await this.refresh();
        if (refreshed) return this.#send<T>(path, options);
      }
      throw error;
    }
  }

  async #send<T>(path: string, options: RequestOptions): Promise<RawResponse<T>> {
    const headers = new Headers(options.headers ?? {});
    const session = this.session;
    if (options.auth !== false && session?.accessToken) {
      headers.set("authorization", `Bearer ${session.accessToken}`);
    }
    if (session?.deviceId) headers.set("x-kinova-device", session.deviceId);
    if (options.reauthToken) headers.set("x-kinova-reauth", options.reauthToken);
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
        signal: options.signal,
      });
    } catch (error) {
      throw new ApiError(
        0,
        "network_error",
        "The Kinova API is unreachable. Check the network and the API URL.",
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
        const failure = parsed;
        throw new ApiError(
          response.status,
          failure.error.code,
          failure.error.message,
          failure.error.details,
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