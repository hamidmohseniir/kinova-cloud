import { KinovaApiClient, MemoryTokenStore, ApiError } from "./client";
import type { TokenStore } from "./client";
import type { ApiModeInfo } from "./types";

export { KinovaApiClient, MemoryTokenStore, ApiError } from "./client";
export type { ApiClientOptions, RequestOptions, RawResponse, TokenStore } from "./client";
export * from "./types";

interface AdminEnv {
  VITE_KINOVA_API_URL?: string;
  VITE_KINOVA_API_MODE?: string;
}

function readEnv(): AdminEnv {
  const env = (import.meta as { env?: AdminEnv }).env;
  return env ?? {};
}

/**
 * The admin panel keeps its mock store by default. A real connection is only
 * used when the build explicitly opts in, so mock data is never presented as
 * live backend data.
 */
export function apiMode(): ApiModeInfo {
  const env = readEnv();
  const mode = env.VITE_KINOVA_API_MODE === "real" ? "real" : "mock";
  const baseUrl = env.VITE_KINOVA_API_URL?.trim() || null;
  if (mode === "real" && !baseUrl) {
    throw new Error(
      "VITE_KINOVA_API_MODE=real requires VITE_KINOVA_API_URL pointing at the Kinova core API origin.",
    );
  }
  return { mode, baseUrl: mode === "real" ? baseUrl : null };
}

let client: KinovaApiClient | null = null;

/** Returns null in mock mode; pages must keep using the mock store then. */
export function getApiClient(store?: TokenStore): KinovaApiClient | null {
  const info = apiMode();
  if (info.mode !== "real" || !info.baseUrl) return null;
  if (!client) client = new KinovaApiClient({ baseUrl: info.baseUrl, store });
  return client;
}

export function isRealApiEnabled(): boolean {
  return apiMode().mode === "real";
}