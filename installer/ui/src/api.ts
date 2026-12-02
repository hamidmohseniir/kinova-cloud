import type {
  CloudflareCredentials,
  DeployOutcome,
  DeploymentRecord,
  DiagnosticsReport,
  EnvironmentCheck,
  EnvironmentName,
  PlanResult,
  StorageBeginResult,
  StorageStatus,
  StorageVerification,
  UpdateCheckResult,
} from "./types";

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

let csrfToken: string | null = null;

async function ensureSession(): Promise<void> {
  if (csrfToken) return;
  const response = await fetch("/api/session", { credentials: "same-origin" });
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok || !payload || typeof payload !== "object") {
    throw new ApiError("Could not establish a local setup session.", response.status);
  }
  const csrf = (payload as { csrf?: unknown }).csrf;
  if (typeof csrf !== "string" || csrf.length === 0) {
    throw new ApiError("The setup session response did not include a CSRF token.", response.status);
  }
  csrfToken = csrf;
}

async function request<T>(path: string, method: "GET" | "POST", body?: unknown): Promise<T> {
  await ensureSession();
  const response = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: {
      accept: "application/json",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(method === "POST" && csrfToken ? { "x-kinova-csrf": csrfToken } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const message =
      payload && typeof payload === "object" && typeof (payload as { error?: unknown }).error === "string"
        ? (payload as { error: string }).error
        : `The setup server returned HTTP ${response.status}.`;
    throw new ApiError(message, response.status);
  }
  return payload as T;
}

export const api = {
  ensureSession,

  async environment(): Promise<{ checks: EnvironmentCheck[]; ok: boolean }> {
    return request("/api/environment", "GET");
  },

  async validateCloudflare(credentials: CloudflareCredentials): Promise<DiagnosticsReport> {
    return request("/api/cloudflare/validate", "POST", credentials);
  },

  async selectCloudflareAccount(accountId: string): Promise<{ selectedAccountId: string }> {
    return request("/api/cloudflare/account", "POST", { accountId });
  },

  async clearCloudflare(): Promise<{ ok: boolean }> {
    return request("/api/cloudflare/clear", "POST", {});
  },

  async plan(environment: EnvironmentName): Promise<PlanResult> {
    return request("/api/plan", "POST", { environment });
  },

  async deploy(environment: EnvironmentName, confirmDestructive: boolean): Promise<DeployOutcome> {
    return request("/api/deploy", "POST", { environment, confirmation: "DEPLOY", confirmDestructive });
  },

  async deployment(): Promise<{ deployment: DeploymentRecord | null }> {
    return request("/api/deployment", "GET");
  },

  async storageStatus(): Promise<StorageStatus> {
    return request("/api/storage/status", "GET");
  },

  async storageBegin(
    clientId?: string,
    clientSecret?: string,
  ): Promise<StorageBeginResult> {
    return request(
      "/api/storage/google/begin",
      "POST",
      clientId !== undefined || clientSecret !== undefined
        ? { clientId, clientSecret }
        : {},
    );
  },

  async storageDisconnect(): Promise<StorageStatus> {
    return request("/api/storage/google/disconnect", "POST", {});
  },

  async storageTest(): Promise<StorageVerification> {
    return request("/api/storage/google/test", "POST", {});
  },

  async updateCheck(): Promise<UpdateCheckResult> {
    return request("/api/update-check", "GET");
  },
};
