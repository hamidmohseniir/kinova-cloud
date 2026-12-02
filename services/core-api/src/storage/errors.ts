export type StorageErrorCode =
  | "unauthorized"
  | "reconnect-required"
  | "quota-exceeded"
  | "rate-limited"
  | "not-found"
  | "invalid-request"
  | "not-configured"
  | "provider-error"
  | "network";

export interface StorageErrorOptions {
  status?: number;
  retryAfterSeconds?: number;
  cause?: unknown;
}

export class StorageError extends Error {
  readonly code: StorageErrorCode;
  readonly status: number | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(code: StorageErrorCode, message: string, options: StorageErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "StorageError";
    this.code = code;
    this.status = options.status;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}
