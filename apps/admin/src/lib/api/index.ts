import { KinovaApiClient, MemoryTokenStore, ApiError } from "./client";
import { KinovaAdminApi } from "./endpoints";
import {
  ConfigError,
  defaultAdminMode,
  devApiBase,
  loadRuntimeConfig,
  type RuntimeConfig,
} from "../runtime-config";

export { KinovaApiClient, MemoryTokenStore, ApiError } from "./client";
export { KinovaAdminApi } from "./endpoints";
export type { ApiClientOptions, RequestOptions, RawResponse, TokenStore } from "./client";
export * from "./types";
export { ConfigError } from "../runtime-config";
export type { RuntimeConfig, ConfigErrorCode } from "../runtime-config";

export interface RealApiRuntime {
  mode: "real";
  config: RuntimeConfig;
  client: KinovaApiClient;
  api: KinovaAdminApi;
}

export interface MockApiRuntime {
  mode: "mock";
}

export type ApiRuntime = RealApiRuntime | MockApiRuntime;

export interface BootstrapOptions {
  fetchImpl?: typeof fetch;
  baseUri?: string;
  devApiBase?: string | null;
  onSessionCleared?: () => void;
}

/**
 * Resolves the runtime configuration for this installation and builds the API
 * client. A single build therefore serves every installation: the API origin
 * comes from discovery, never from a compiled-in developer URL.
 *
 * Mock mode is only reachable in an explicit development build that sets
 * VITE_KINOVA_ADMIN_MODE=mock; production builds always use the real API.
 */
export async function bootstrapApi(options: BootstrapOptions = {}): Promise<ApiRuntime> {
  if (defaultAdminMode() === "mock") {
    return { mode: "mock" };
  }
  const config = await loadRuntimeConfig({
    fetchImpl: options.fetchImpl,
    baseUri: options.baseUri,
    devApiBase: options.devApiBase ?? devApiBase(),
  });
  const client = new KinovaApiClient({
    baseUrl: config.apiBaseUrl,
    fetchImpl: options.fetchImpl,
    store: new MemoryTokenStore(),
    onSessionCleared: options.onSessionCleared,
  });
  return { mode: "real", config, client, api: new KinovaAdminApi(client) };
}
