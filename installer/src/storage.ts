import {
  GoogleDriveStorage,
  StorageError,
  buildGoogleAuthUrl,
  createPkcePair,
  exchangeGoogleAuthorizationCode,
  fetchGoogleUserInfo,
  randomUrlSafeToken,
  summarizeQuota,
  type FetchLike,
  type GoogleOAuthConfig,
  type QuotaSummary,
} from "@kinova/core-api/storage";
import { clearStorageTokens, type SetupSession } from "./session.js";

const PENDING_TTL_MS = 10 * 60 * 1000;

export interface StorageCredentialsInput {
  clientId: string;
  clientSecret: string;
}

export interface StorageBeginResult {
  authUrl: string;
  redirectUri: string;
}

export interface StorageStatusResult {
  provider: "googleDrive";
  connected: boolean;
  configured: boolean;
  account: { email?: string; displayName?: string };
  quota: QuotaSummary | null;
  folderId: string | null;
  warnPercent: number;
  criticalPercent: number;
  lastError: { code: string; message: string } | null;
}

export interface StorageVerificationResult {
  ok: true;
  bytes: number;
  fileName: string;
}

export interface SetupStorageSecrets {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export interface SetupStorageConnector {
  redirectUri(port: number): string;
  begin(
    session: SetupSession,
    credentials: StorageCredentialsInput,
    port: number,
  ): Promise<StorageBeginResult>;
  complete(session: SetupSession, state: string, code: string): Promise<StorageStatusResult>;
  status(session: SetupSession): Promise<StorageStatusResult>;
  disconnect(session: SetupSession): Promise<StorageStatusResult>;
  verify(session: SetupSession): Promise<StorageVerificationResult>;
  secrets(session: SetupSession): SetupStorageSecrets | null;
}

export class StorageConnectionError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "StorageConnectionError";
    this.status = status;
    this.code = code;
  }
}

export interface StorageConnectorOptions {
  fetchImpl?: FetchLike;
  now?: () => Date;
  folderName?: string;
  warnPercent?: number;
  criticalPercent?: number;
}

export class StorageConnector implements SetupStorageConnector {
  readonly #fetch: FetchLike | undefined;
  readonly #now: () => Date;
  readonly #folderName: string;
  readonly #warnPercent: number;
  readonly #criticalPercent: number;

  constructor(options: StorageConnectorOptions = {}) {
    this.#fetch = options.fetchImpl;
    this.#now = options.now ?? (() => new Date());
    this.#folderName = options.folderName ?? "Kinova";
    this.#warnPercent = options.warnPercent ?? 85;
    this.#criticalPercent = options.criticalPercent ?? 95;
  }

  redirectUri(port: number): string {
    return `http://127.0.0.1:${Math.trunc(port)}/api/storage/google/callback`;
  }

  async begin(
    session: SetupSession,
    credentials: StorageCredentialsInput,
    port: number,
  ): Promise<StorageBeginResult> {
    const redirectUri = this.redirectUri(port);
    const { verifier, challenge } = await createPkcePair();
    const state = randomUrlSafeToken(24);
    const config: GoogleOAuthConfig = {
      clientId: credentials.clientId.trim(),
      clientSecret: credentials.clientSecret,
      redirectUri,
    };
    session.pendingStorage = {
      state,
      codeVerifier: verifier,
      config,
      createdAt: this.#now().getTime(),
    };
    if (!session.storage) {
      session.storage = { config, lastError: null };
    } else if (!session.storage.refreshToken) {
      session.storage.config = config;
      session.storage.lastError = null;
    }
    const authUrl = buildGoogleAuthUrl({ config, state, codeChallenge: challenge });
    return { authUrl, redirectUri };
  }

  async complete(
    session: SetupSession,
    state: string,
    code: string,
  ): Promise<StorageStatusResult> {
    const pending = session.pendingStorage;
    if (!pending || !state || pending.state !== state) {
      delete session.pendingStorage;
      throw new StorageConnectionError(
        400,
        "invalid_state",
        "The Google authorization response could not be verified. Start the connection again.",
      );
    }
    delete session.pendingStorage;
    if (this.#now().getTime() - pending.createdAt > PENDING_TTL_MS) {
      throw new StorageConnectionError(
        400,
        "expired_state",
        "The Google authorization request expired. Start the connection again.",
      );
    }
    if (!code) {
      throw new StorageConnectionError(
        400,
        "missing_code",
        "Google did not return an authorization code.",
      );
    }

    let tokens;
    try {
      tokens = await exchangeGoogleAuthorizationCode({
        config: pending.config,
        code,
        codeVerifier: pending.codeVerifier,
        ...(this.#fetch ? { fetchImpl: this.#fetch } : {}),
      });
    } catch (error) {
      this.#rememberError(session, error);
      throw error;
    }
    if (!tokens.refreshToken) {
      throw new StorageConnectionError(
        502,
        "no_refresh_token",
        "Google did not return a refresh token. Remove Kinova from your Google account's third-party access, then connect again.",
      );
    }

    let account: { email?: string; displayName?: string } = {};
    try {
      const info = await fetchGoogleUserInfo(tokens.accessToken, this.#fetch ?? fetch);
      account = {
        ...(info.email !== undefined ? { email: info.email } : {}),
        ...(info.name !== undefined ? { displayName: info.name } : {}),
      };
    } catch {
      account = {};
    }

    session.storage = {
      config: pending.config,
      refreshToken: tokens.refreshToken,
      accessToken: tokens.accessToken,
      accessTokenExpiresAt: this.#now().getTime() + tokens.expiresInSeconds * 1000,
      ...(account.email !== undefined || account.displayName !== undefined ? { account } : {}),
      connectedAt: this.#now().toISOString(),
      lastError: null,
    };
    return this.status(session);
  }

  async status(session: SetupSession): Promise<StorageStatusResult> {
    const connection = session.storage;
    const base: StorageStatusResult = {
      provider: "googleDrive",
      connected: false,
      configured: connection !== undefined,
      account: connection?.account ?? {},
      quota: null,
      folderId: null,
      warnPercent: this.#warnPercent,
      criticalPercent: this.#criticalPercent,
      lastError: connection?.lastError ?? null,
    };
    if (!connection?.refreshToken) return base;

    const provider = this.#provider(session);
    if (!provider) return base;
    try {
      const snapshot = await provider.snapshot();
      connection.account = snapshot.account;
      connection.lastError = null;
      return {
        ...base,
        connected: true,
        account: snapshot.account,
        quota: summarizeQuota(snapshot.quota, {
          warnPercent: this.#warnPercent,
          criticalPercent: this.#criticalPercent,
        }),
        folderId: snapshot.folderId,
      };
    } catch (error) {
      if (
        error instanceof StorageError &&
        (error.code === "reconnect-required" || error.code === "unauthorized")
      ) {
        connection.lastError = { code: error.code, message: error.message };
        return { ...base, connected: false, lastError: connection.lastError };
      }
      throw error;
    }
  }

  async disconnect(session: SetupSession): Promise<StorageStatusResult> {
    clearStorageTokens(session);
    return this.status(session);
  }

  async verify(session: SetupSession): Promise<StorageVerificationResult> {
    const provider = this.#provider(session);
    if (!provider) {
      throw new StorageConnectionError(
        409,
        "not_connected",
        "Connect a Google Drive account before running the storage test.",
      );
    }
    const payload = "kinova storage check";
    const content = new TextEncoder().encode(payload);
    const fileName = `kinova-storage-check-${this.#now().getTime()}.txt`;
    const stored = await provider.upload({
      name: fileName,
      mimeType: "text/plain",
      sizeBytes: content.length,
      content,
    });
    try {
      const download = await provider.download(stored.id);
      const text = await new Response(download.body).text();
      if (text !== payload) {
        throw new StorageConnectionError(
          502,
          "verification_failed",
          "The downloaded test file did not match what was uploaded.",
        );
      }
    } finally {
      try {
        await provider.delete(stored.id);
      } catch {
        // Cleanup is best effort; the test result is what matters to the user.
      }
    }
    return { ok: true, bytes: content.length, fileName: stored.name };
  }

  secrets(session: SetupSession): SetupStorageSecrets | null {
    const connection = session.storage;
    if (!connection?.refreshToken) return null;
    return {
      clientId: connection.config.clientId,
      clientSecret: connection.config.clientSecret,
      refreshToken: connection.refreshToken,
    };
  }

  #rememberError(session: SetupSession, error: unknown): void {
    if (!session.storage) return;
    if (error instanceof StorageError) {
      session.storage.lastError = { code: error.code, message: error.message };
    }
  }

  #provider(session: SetupSession): GoogleDriveStorage | null {
    const connection = session.storage;
    if (!connection?.refreshToken) return null;
    const nowMs = this.#now().getTime();
    const usesCachedToken =
      connection.accessToken !== undefined &&
      connection.accessTokenExpiresAt !== undefined &&
      connection.accessTokenExpiresAt - nowMs > 60_000;
    return new GoogleDriveStorage({
      oauth: connection.config,
      refreshToken: connection.refreshToken,
      folderName: this.#folderName,
      ...(this.#fetch ? { fetchImpl: this.#fetch } : {}),
      now: () => this.#now().getTime(),
      ...(usesCachedToken && connection.accessToken !== undefined
        ? {
            accessToken: connection.accessToken,
            accessTokenExpiresInSeconds: Math.floor(
              ((connection.accessTokenExpiresAt ?? 0) - nowMs) / 1000,
            ),
          }
        : {}),
      onRefreshToken: (token) => {
        connection.refreshToken = token;
      },
    });
  }
}
