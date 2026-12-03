import { StorageError } from "./errors.js";
import type {
  DownloadResult,
  StorageProvider,
  StorageSnapshot,
  StoredFile,
  UploadInput,
} from "./types.js";

function randomKeyName(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function extensionOf(name: string): string {
  const match = /\.[A-Za-z0-9]{1,10}$/.exec(name);
  return match ? match[0].toLowerCase() : "";
}

function mapError(error: unknown): StorageError {
  if (error instanceof StorageError) return error;
  return new StorageError("provider-error", "Cloudflare R2 request failed.", { cause: error });
}

export interface R2StorageOptions {
  bucket: R2Bucket;
  prefix?: string;
}

/**
 * Cloudflare R2 storage. R2 does not expose a quota API, so the snapshot
 * reports an unbounded quota and a usage estimate from a bounded listing.
 */
export class R2Storage implements StorageProvider {
  readonly id = "r2" as const;
  readonly #bucket: R2Bucket;
  readonly #prefix: string;

  constructor(options: R2StorageOptions) {
    this.#bucket = options.bucket;
    this.#prefix = (options.prefix ?? "kinova/").replace(/^\/+/, "").replace(/\/*$/, "/");
  }

  async ensureFolder(): Promise<string> {
    return this.#prefix;
  }

  async snapshot(): Promise<StorageSnapshot> {
    let usageBytes = 0;
    let cursor: string | undefined;
    for (let page = 0; page < 5; page += 1) {
      let result: R2Objects;
      try {
        result = await this.#bucket.list({ prefix: this.#prefix, limit: 1000, cursor });
      } catch (error) {
        throw mapError(error);
      }
      for (const object of result.objects) usageBytes += object.size;
      if (!result.truncated) break;
      cursor = result.cursor;
      if (!cursor) break;
    }
    return {
      account: { displayName: "Cloudflare R2" },
      quota: { limitBytes: null, usageBytes },
      folderId: this.#prefix,
    };
  }

  async upload(input: UploadInput): Promise<StoredFile> {
    const key = `${this.#prefix}${randomKeyName()}${extensionOf(input.name)}`;
    try {
      await this.#bucket.put(key, input.content, {
        httpMetadata: { contentType: input.mimeType },
      });
    } catch (error) {
      throw mapError(error);
    }
    return {
      id: key,
      name: input.name,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
    };
  }

  async download(fileId: string): Promise<DownloadResult> {
    let object: R2ObjectBody | null;
    try {
      object = await this.#bucket.get(fileId);
    } catch (error) {
      throw mapError(error);
    }
    if (!object) {
      throw new StorageError("not-found", "The object does not exist in R2.");
    }
    return {
      body: object.body as ReadableStream<Uint8Array>,
      sizeBytes: object.size,
    };
  }

  async delete(fileId: string): Promise<void> {
    try {
      await this.#bucket.delete(fileId);
    } catch (error) {
      throw mapError(error);
    }
  }
}
