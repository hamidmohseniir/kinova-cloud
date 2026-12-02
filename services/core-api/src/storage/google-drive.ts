import {
  parseRetryAfter,
  refreshGoogleAccessToken,
  type FetchLike,
  type GoogleOAuthConfig,
} from "./google-oauth.js";
import { StorageError } from "./errors.js";
import { redactSecrets } from "./redact.js";
import type {
  DownloadResult,
  StorageProvider,
  StorageSnapshot,
  StoredFile,
  UploadInput,
} from "./types.js";

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
const FOLDER_MIME = "application/vnd.google-apps.folder";

export interface GoogleDriveStorageOptions {
  oauth: GoogleOAuthConfig;
  refreshToken: string;
  folderName?: string;
  fetchImpl?: FetchLike;
  now?: () => number;
  onRefreshToken?: (refreshToken: string) => void;
  accessToken?: string;
  accessTokenExpiresInSeconds?: number;
}

function escapeDriveQuery(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

class GoogleTokenSource {
  readonly #oauth: GoogleOAuthConfig;
  readonly #fetchImpl: FetchLike;
  readonly #now: () => number;
  readonly #onRefreshToken: ((refreshToken: string) => void) | undefined;
  #refreshToken: string;
  #accessToken: string | undefined;
  #expiresAt = 0;

  constructor(options: GoogleDriveStorageOptions) {
    this.#oauth = options.oauth;
    this.#fetchImpl = options.fetchImpl ?? fetch;
    this.#now = options.now ?? Date.now;
    this.#onRefreshToken = options.onRefreshToken;
    this.#refreshToken = options.refreshToken;
    if (options.accessToken) {
      this.#accessToken = options.accessToken;
      const seconds = options.accessTokenExpiresInSeconds ?? 3600;
      this.#expiresAt = this.#now() + seconds * 1000;
    }
  }

  async get(force = false): Promise<string> {
    if (!force && this.#accessToken && this.#now() + 60_000 < this.#expiresAt) {
      return this.#accessToken;
    }
    const tokens = await refreshGoogleAccessToken({
      config: this.#oauth,
      refreshToken: this.#refreshToken,
      fetchImpl: this.#fetchImpl,
    });
    this.#accessToken = tokens.accessToken;
    this.#expiresAt = this.#now() + tokens.expiresInSeconds * 1000;
    if (tokens.refreshToken && tokens.refreshToken !== this.#refreshToken) {
      this.#refreshToken = tokens.refreshToken;
      this.#onRefreshToken?.(tokens.refreshToken);
    }
    return tokens.accessToken;
  }

  invalidate(): void {
    this.#accessToken = undefined;
    this.#expiresAt = 0;
  }
}

function isBytes(content: UploadInput["content"]): content is Uint8Array {
  return content instanceof Uint8Array;
}

export class GoogleDriveStorage implements StorageProvider {
  readonly id = "googleDrive" as const;

  readonly #tokens: GoogleTokenSource;
  readonly #fetchImpl: FetchLike;
  readonly #folderName: string;
  readonly #secrets: string[];
  #folderId: string | undefined;

  constructor(options: GoogleDriveStorageOptions) {
    this.#tokens = new GoogleTokenSource(options);
    this.#fetchImpl = options.fetchImpl ?? fetch;
    this.#folderName = options.folderName?.trim() || "Kinova";
    this.#secrets = [options.oauth.clientSecret, options.refreshToken];
  }

  async #authorizedFetch(url: string, init: RequestInit = {}, retry = true, accessToken?: string): Promise<Response> {
    const token = accessToken ?? (await this.#tokens.get());
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${token}`);
    headers.set("accept", "application/json");
    let response: Response;
    try {
      response = await this.#fetchImpl(url, { ...init, headers });
    } catch (error) {
      throw new StorageError("network", "Could not reach Google Drive.", { cause: error });
    }
    if (response.status === 401 && retry) {
      this.#tokens.invalidate();
      const refreshed = await this.#tokens.get(true);
      return this.#authorizedFetch(url, init, false, refreshed);
    }
    return response;
  }

  async #failure(response: Response): Promise<StorageError> {
    let text = "";
    try {
      text = await response.text();
    } catch {
      text = "";
    }
    let detail = "";
    let reason = "";
    try {
      const parsed = JSON.parse(text) as {
        error?: { message?: string; errors?: Array<{ reason?: string }> };
      };
      detail = parsed.error?.message ?? "";
      reason = (parsed.error?.errors ?? []).map((entry) => entry.reason ?? "").join(",");
    } catch {
      detail = "";
    }
    if (response.status === 403 && /storageQuotaExceeded|quotaExceeded/i.test(`${reason} ${text}`)) {
      return new StorageError(
        "quota-exceeded",
        "Google Drive storage is full or the quota is exhausted. Free space, then retry.",
        { status: 403 },
      );
    }
    const safe = redactSecrets(detail || `Google Drive request failed (HTTP ${response.status}).`, this.#secrets);
    switch (response.status) {
      case 401:
        return new StorageError(
          "reconnect-required",
          "Google authorization expired or was revoked. Reconnect the Google account.",
          { status: 401 },
        );
      case 404:
        return new StorageError("not-found", "The requested file was not found in Google Drive.", {
          status: 404,
        });
      case 429:
        return new StorageError("rate-limited", "Google Drive is rate limiting requests. Retry shortly.", {
          status: 429,
          retryAfterSeconds: parseRetryAfter(response.headers),
        });
      case 400:
        return new StorageError("invalid-request", safe, { status: 400 });
      default:
        if (response.status >= 500) {
          return new StorageError("network", "Google Drive is temporarily unavailable.", {
            status: response.status,
          });
        }
        return new StorageError("provider-error", safe, { status: response.status });
    }
  }

  async ensureFolder(): Promise<string> {
    if (this.#folderId) return this.#folderId;
    const query = escapeDriveQuery(this.#folderName);
    const searchUrl =
      `${DRIVE_API}/files?q=${encodeURIComponent(
        `name = '${query}' and mimeType = '${FOLDER_MIME}' and trashed = false`,
      )}&spaces=drive&fields=${encodeURIComponent("files(id,name)")}&pageSize=10`;
    const response = await this.#authorizedFetch(searchUrl);
    if (!response.ok) throw await this.#failure(response);
    const payload = (await response.json().catch(() => null)) as { files?: Array<{ id?: unknown }> } | null;
    const existing = payload?.files?.find((file) => typeof file.id === "string" && file.id.length > 0);
    if (existing && typeof existing.id === "string") {
      this.#folderId = existing.id;
      return this.#folderId;
    }

    const createResponse = await this.#authorizedFetch(
      `${DRIVE_API}/files?fields=${encodeURIComponent("id,name")}`,
      {
        method: "POST",
        headers: { "content-type": "application/json; charset=UTF-8" },
        body: JSON.stringify({
          name: this.#folderName,
          mimeType: FOLDER_MIME,
          appProperties: { kinovaFolder: "true" },
        }),
      },
    );
    if (!createResponse.ok) throw await this.#failure(createResponse);
    const created = (await createResponse.json().catch(() => null)) as { id?: unknown } | null;
    if (!created || typeof created.id !== "string" || created.id.length === 0) {
      throw new StorageError("provider-error", "Google Drive did not return a folder identifier.");
    }
    this.#folderId = created.id;
    return this.#folderId;
  }

  async snapshot(): Promise<StorageSnapshot> {
    const folderId = await this.ensureFolder();
    const fields = encodeURIComponent(
      "user(displayName,emailAddress),storageQuota(limit,usage,usageInDrive,usageInDriveTrash)",
    );
    const response = await this.#authorizedFetch(`${DRIVE_API}/about?fields=${fields}`);
    if (!response.ok) throw await this.#failure(response);
    const payload = (await response.json().catch(() => null)) as {
      user?: { displayName?: unknown; emailAddress?: unknown };
      storageQuota?: {
        limit?: unknown;
        usage?: unknown;
        usageInDrive?: unknown;
        usageInDriveTrash?: unknown;
      };
    } | null;
    if (!payload) {
      throw new StorageError("provider-error", "Google Drive returned an unexpected storage response.");
    }
    const limit = asNumber(payload.storageQuota?.limit);
    return {
      account: {
        ...(typeof payload.user?.emailAddress === "string"
          ? { email: payload.user.emailAddress }
          : {}),
        ...(typeof payload.user?.displayName === "string"
          ? { displayName: payload.user.displayName }
          : {}),
      },
      quota: {
        limitBytes: limit !== undefined && limit > 0 ? limit : null,
        usageBytes: asNumber(payload.storageQuota?.usage) ?? 0,
        ...(asNumber(payload.storageQuota?.usageInDrive) !== undefined
          ? { usageInDriveBytes: asNumber(payload.storageQuota?.usageInDrive) }
          : {}),
        ...(asNumber(payload.storageQuota?.usageInDriveTrash) !== undefined
          ? { usageInTrashBytes: asNumber(payload.storageQuota?.usageInDriveTrash) }
          : {}),
      },
      folderId,
    };
  }

  async #startUpload(input: UploadInput, folderId: string): Promise<string> {
    const fields = encodeURIComponent("id,name,mimeType,size,createdTime");
    const response = await this.#authorizedFetch(
      `${DRIVE_UPLOAD_API}/files?uploadType=resumable&supportsAllDrives=false&fields=${fields}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json; charset=UTF-8",
          "x-upload-content-type": input.mimeType,
          "x-upload-content-length": String(input.sizeBytes),
        },
        body: JSON.stringify({
          name: input.name,
          mimeType: input.mimeType,
          parents: [folderId],
          appProperties: { kinovaFile: "true" },
        }),
      },
    );
    if (!response.ok) throw await this.#failure(response);
    const location = response.headers.get("location");
    if (!location) {
      throw new StorageError("provider-error", "Google Drive did not provide an upload session.");
    }
    return location;
  }

  async #cancelSession(location: string): Promise<void> {
    try {
      await this.#authorizedFetch(location, { method: "DELETE" });
    } catch {
      // Best-effort cleanup; the original failure is more useful to the caller.
    }
  }

  async #putChunk(
    location: string,
    chunk: Uint8Array,
    start: number,
    total: number,
  ): Promise<Response> {
    const end = start + chunk.length - 1;
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await this.#authorizedFetch(location, {
          method: "PUT",
          headers: {
            "content-type": "application/octet-stream",
            "content-range": `bytes ${start}-${end}/${total}`,
          },
          body: chunk,
        });
        if (response.status >= 500 && attempt < 2) {
          lastError = new StorageError("network", "Google Drive is temporarily unavailable.");
          continue;
        }
        return response;
      } catch (error) {
        lastError = error;
        if (!(error instanceof StorageError) || error.code !== "network") throw error;
      }
    }
    throw lastError instanceof StorageError
      ? lastError
      : new StorageError("network", "Google Drive upload failed before completion.");
  }

  async #readFile(response: Response, fallbackSize: number): Promise<StoredFile> {
    const payload = (await response.json().catch(() => null)) as {
      id?: unknown;
      name?: unknown;
      mimeType?: unknown;
      size?: unknown;
      createdTime?: unknown;
    } | null;
    if (!payload || typeof payload.id !== "string" || payload.id.length === 0) {
      throw new StorageError("provider-error", "Google Drive did not return the stored file.");
    }
    return {
      id: payload.id,
      name: typeof payload.name === "string" ? payload.name : "file",
      mimeType: typeof payload.mimeType === "string" ? payload.mimeType : "application/octet-stream",
      sizeBytes: asNumber(payload.size) ?? fallbackSize,
      ...(typeof payload.createdTime === "string" ? { createdAt: payload.createdTime } : {}),
    };
  }

  async #timeoutLocation(response: Response): Promise<number | undefined> {
    const range = response.headers.get("range");
    if (!range) return undefined;
    const match = /bytes=0-(\d+)/.exec(range);
    return match?.[1] !== undefined ? Number(match[1]) : undefined;
  }

  async #uploadBytes(location: string, content: Uint8Array, sizeBytes: number): Promise<StoredFile> {
    if (content.length !== sizeBytes) {
      throw new StorageError(
        "invalid-request",
        "The uploaded data does not match the declared size.",
      );
    }
    const response = await this.#putChunk(location, content, 0, sizeBytes);
    if (response.status === 308) {
      await this.#cancelSession(location);
      throw new StorageError("provider-error", "Google Drive did not finalize the upload.");
    }
    if (!response.ok) {
      const error = await this.#failure(response);
      await this.#cancelSession(location);
      throw error;
    }
    return this.#readFile(response, sizeBytes);
  }

  async #uploadStream(
    location: string,
    content: ReadableStream<Uint8Array>,
    sizeBytes: number,
  ): Promise<StoredFile> {
    const reader = content.getReader();
    let sent = 0;
    let buffer = new Uint8Array(0);
    try {
      while (sent < sizeBytes) {
        while (buffer.length < UPLOAD_CHUNK_BYTES && sent + buffer.length < sizeBytes) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          const next = new Uint8Array(buffer.length + value.length);
          next.set(buffer, 0);
          next.set(value, buffer.length);
          buffer = next;
          if (sent + buffer.length > sizeBytes) {
            await this.#cancelSession(location);
            throw new StorageError("invalid-request", "The upload exceeded the declared size.");
          }
        }
        if (buffer.length === 0) {
          await this.#cancelSession(location);
          throw new StorageError(
            "invalid-request",
            "The upload ended before the declared size was received.",
          );
        }
        const chunk = buffer;
        const response = await this.#putChunk(location, chunk, sent, sizeBytes);
        if (response.status === 308) {
          const received = await this.#timeoutLocation(response);
          if (received === undefined || received < sent + chunk.length - 1) {
            await this.#cancelSession(location);
            throw new StorageError(
              "network",
              "Google Drive did not fully acknowledge the upload chunk; retry the upload.",
            );
          }
          sent += chunk.length;
          buffer = new Uint8Array(0);
          continue;
        }
        if (!response.ok) {
          const error = await this.#failure(response);
          await this.#cancelSession(location);
          throw error;
        }
        if (sent + chunk.length !== sizeBytes) {
          await this.#cancelSession(location);
          throw new StorageError("provider-error", "Google Drive finalized the upload early.");
        }
        return this.#readFile(response, sizeBytes);
      }
      const extra = await reader.read();
      if (!extra.done) {
        await this.#cancelSession(location);
        throw new StorageError("invalid-request", "The upload exceeded the declared size.");
      }
      await this.#cancelSession(location);
      throw new StorageError("provider-error", "Google Drive did not finalize the upload.");
    } finally {
      reader.releaseLock();
    }
  }

  async upload(input: UploadInput): Promise<StoredFile> {
    const name = input.name.trim();
    if (!name || name.length > 255) {
      throw new StorageError("invalid-request", "A file name between 1 and 255 characters is required.");
    }
    if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
      throw new StorageError("invalid-request", "The file size must be a positive number of bytes.");
    }
    const folderId = await this.ensureFolder();
    const location = await this.#startUpload({ ...input, name }, folderId);
    if (isBytes(input.content)) {
      return this.#uploadBytes(location, input.content, input.sizeBytes);
    }
    return this.#uploadStream(location, input.content, input.sizeBytes);
  }

  async download(fileId: string): Promise<DownloadResult> {
    const response = await this.#authorizedFetch(
      `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=false`,
    );
    if (!response.ok) throw await this.#failure(response);
    if (!response.body) {
      throw new StorageError("provider-error", "Google Drive returned an empty download stream.");
    }
    const length = asNumber(response.headers.get("content-length"));
    return {
      body: response.body,
      ...(length !== undefined && length >= 0 ? { sizeBytes: length } : {}),
    };
  }

  async delete(fileId: string): Promise<void> {
    const response = await this.#authorizedFetch(
      `${DRIVE_API}/files/${encodeURIComponent(fileId)}?supportsAllDrives=false`,
      { method: "DELETE" },
    );
    if (response.status === 404 || response.status === 204 || response.ok) return;
    throw await this.#failure(response);
  }
}

export function createGoogleDriveStorage(options: GoogleDriveStorageOptions): GoogleDriveStorage {
  return new GoogleDriveStorage(options);
}
