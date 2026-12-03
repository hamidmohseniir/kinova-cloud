import { describe, expect, it, vi } from "vitest";
import {
  ConfigError,
  loadRuntimeConfig,
  normalizeApiBase,
  parseDiscovery,
  parseRuntimeFile,
} from "./runtime-config";

const INSTALLATION_ID = "kin_AbCdEfGhIj1234";

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function discovery(overrides: Record<string, unknown> = {}): Response {
  return response({
    success: true,
    data: {
      schemaVersion: 1,
      installationId: INSTALLATION_ID,
      apiVersion: "v1",
      apiBaseUrl: null,
      environment: "production",
      setup: { completed: true },
      capabilities: { messaging: true, files: true, e2ee: true },
      auth: { login: true, refreshCookie: true, reauth: true, deviceHeader: true },
      ...overrides,
    },
  });
}

function fakeFetch(handler: (url: string) => Response | Promise<Response>) {
  const calls: string[] = [];
  const inits: RequestInit[] = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);
    inits.push(init ?? {});
    return handler(url);
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls, inits };
}

describe("normalizeApiBase", () => {
  it("treats an empty value as same-origin relative requests", () => {
    expect(normalizeApiBase("")).toBe("");
    expect(normalizeApiBase("   ")).toBe("");
  });

  it("normalizes absolute HTTPS origins and strips the trailing slash", () => {
    expect(normalizeApiBase("https://api.example.com/")).toBe("https://api.example.com");
    expect(normalizeApiBase("https://api.example.com/kinova/")).toBe("https://api.example.com/kinova");
  });

  it("allows plain HTTP only for loopback development", () => {
    expect(normalizeApiBase("http://localhost:8787")).toBe("http://localhost:8787");
    expect(normalizeApiBase("http://127.0.0.1:8787/")).toBe("http://127.0.0.1:8787");
    expect(() => normalizeApiBase("http://api.example.com")).toThrow(ConfigError);
  });

  it("rejects credentials, query strings, fragments, and garbage", () => {
    expect(() => normalizeApiBase("https://user:pass@api.example.com")).toThrow(/credentials/);
    expect(() => normalizeApiBase("https://api.example.com?x=1")).toThrow(/query/);
    expect(() => normalizeApiBase("https://api.example.com#x")).toThrow(/query or fragment/);
    expect(() => normalizeApiBase("not a url")).toThrow(/absolute URL/);
  });
});

describe("parseRuntimeFile", () => {
  it("accepts a valid runtime file with an installation id", () => {
    expect(
      parseRuntimeFile({ schemaVersion: 1, apiBaseUrl: "https://api.example.com", installationId: INSTALLATION_ID }),
    ).toEqual({ apiBaseUrl: "https://api.example.com", installationId: INSTALLATION_ID });
  });

  it("rejects an unsupported schema version", () => {
    try {
      parseRuntimeFile({ schemaVersion: 2, apiBaseUrl: "" });
      throw new Error("expected ConfigError");
    } catch (error) {
      expect((error as ConfigError).code).toBe("config_incompatible");
    }
  });

  it("rejects an unsupported API version", () => {
    expect(() => parseRuntimeFile({ schemaVersion: 1, apiVersion: "v2" })).toThrow(/API version/);
  });

  it("rejects a malformed public installation id", () => {
    expect(() => parseRuntimeFile({ schemaVersion: 1, installationId: "cloudflare-123" })).toThrow(
      /installationId/,
    );
  });
});

describe("parseDiscovery", () => {
  it("maps the success envelope into a typed discovery document", () => {
    const parsed = parseDiscovery({
      success: true,
      data: {
        schemaVersion: 1,
        installationId: INSTALLATION_ID,
        apiVersion: "v1",
        apiBaseUrl: "https://api.example.com",
        environment: "staging",
        setup: { completed: false },
        capabilities: { messaging: true, e2ee: false, nonsense: "x" },
        auth: { login: true, refreshCookie: true, reauth: false, deviceHeader: true },
      },
    });
    expect(parsed.installationId).toBe(INSTALLATION_ID);
    expect(parsed.apiBaseUrl).toBe("https://api.example.com");
    expect(parsed.environment).toBe("staging");
    expect(parsed.setup.completed).toBe(false);
    expect(parsed.capabilities).toEqual({ messaging: true, e2ee: false });
    expect(parsed.auth.reauth).toBe(false);
  });

  it("rejects a failed or unexpected envelope", () => {
    expect(() => parseDiscovery({ success: false })).toThrow(/envelope/);
    expect(() => parseDiscovery("nope")).toThrow(/envelope/);
  });

  it("rejects an incompatible API version", () => {
    expect(() => parseDiscovery({ success: true, data: { schemaVersion: 1, apiVersion: "v2" } })).toThrow(
      /API version/,
    );
  });

  it("rejects a malformed installation identity", () => {
    expect(() =>
      parseDiscovery({
        success: true,
        data: {
          schemaVersion: 1,
          apiVersion: "v1",
          installationId: "not-a-kinova-id",
          apiBaseUrl: null,
          setup: { completed: true },
        },
      }),
    ).toThrow(/identity/);
  });
});

describe("loadRuntimeConfig", () => {
  it("falls back to same-origin relative discovery when no runtime file exists", async () => {
    const { fetchImpl, calls } = fakeFetch((url) =>
      url.endsWith("kinova-runtime-config.json") ? response({}, 404) : discovery(),
    );
    const config = await loadRuntimeConfig({ fetchImpl, baseUri: "https://admin.example.com/" });
    expect(config.source).toBe("same-origin");
    expect(config.apiBaseUrl).toBe("");
    expect(config.installationId).toBe(INSTALLATION_ID);
    expect(calls).toEqual([
      "https://admin.example.com/kinova-runtime-config.json",
      "/api/v1/setup/public-config",
    ]);
  });

  it("uses the runtime file to reach a separate-origin API", async () => {
    const { fetchImpl } = fakeFetch((url) => {
      if (url.endsWith("kinova-runtime-config.json")) {
        return response({ schemaVersion: 1, apiBaseUrl: "https://api.example.com", installationId: INSTALLATION_ID });
      }
      return discovery({ apiBaseUrl: "https://api.example.com" });
    });
    const config = await loadRuntimeConfig({ fetchImpl, baseUri: "https://admin.example.com/" });
    expect(config.source).toBe("runtime-file");
    expect(config.apiBaseUrl).toBe("https://api.example.com");
    expect(config.environment).toBe("production");
  });

  it("refuses to connect when the configured installation id does not match", async () => {
    const { fetchImpl } = fakeFetch((url) => {
      if (url.endsWith("kinova-runtime-config.json")) {
        return response({ schemaVersion: 1, apiBaseUrl: "", installationId: "kin_ZZZZZZZZZZZZ" });
      }
      return discovery();
    });
    await expect(loadRuntimeConfig({ fetchImpl, baseUri: "https://admin.example.com/" })).rejects.toMatchObject({
      code: "installation_mismatch",
    });
  });

  it("refuses to connect when discovery reports a different canonical origin", async () => {
    const { fetchImpl } = fakeFetch((url) => {
      if (url.endsWith("kinova-runtime-config.json")) {
        return response({ schemaVersion: 1, apiBaseUrl: "https://api.example.com", installationId: INSTALLATION_ID });
      }
      return discovery({ apiBaseUrl: "https://evil.example.com" });
    });
    await expect(loadRuntimeConfig({ fetchImpl, baseUri: "https://admin.example.com/" })).rejects.toMatchObject({
      code: "installation_mismatch",
    });
  });

  it("fails explicitly when the discovery endpoint is missing", async () => {
    const { fetchImpl } = fakeFetch((url) =>
      url.endsWith("kinova-runtime-config.json") ? response({}, 404) : response({}, 404),
    );
    await expect(loadRuntimeConfig({ fetchImpl, baseUri: "https://admin.example.com/" })).rejects.toMatchObject({
      code: "discovery_failed",
    });
  });

  it("reports an unreachable runtime file instead of silently guessing", async () => {
    const { fetchImpl } = fakeFetch(() => response({}, 500));
    await expect(loadRuntimeConfig({ fetchImpl, baseUri: "https://admin.example.com/" })).rejects.toMatchObject({
      code: "config_unreachable",
    });
  });

  it("requests configuration with credentials omitted and redirects rejected", async () => {
    const { fetchImpl, inits } = fakeFetch((url) =>
      url.endsWith("kinova-runtime-config.json") ? response({}, 404) : discovery(),
    );
    await loadRuntimeConfig({ fetchImpl, baseUri: "https://admin.example.com/" });
    expect(inits).toHaveLength(2);
    for (const init of inits) {
      expect(init.credentials).toBe("omit");
      expect(init.redirect).toBe("error");
      expect(init.cache).toBe("no-store");
    }
  });

  it("normalizes a network failure while loading the runtime file", async () => {
    const { fetchImpl } = fakeFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    await expect(loadRuntimeConfig({ fetchImpl, baseUri: "https://admin.example.com/" })).rejects.toMatchObject({
      code: "config_unreachable",
    });
  });

  it("reports an unreachable discovery endpoint after a network failure", async () => {
    const { fetchImpl } = fakeFetch((url) => {
      if (url.endsWith("kinova-runtime-config.json")) return response({}, 404);
      throw new TypeError("Failed to fetch");
    });
    await expect(loadRuntimeConfig({ fetchImpl, baseUri: "https://admin.example.com/" })).rejects.toMatchObject({
      code: "discovery_failed",
    });
  });

  it("keeps an explicit development override out of production builds", async () => {
    const { fetchImpl, calls } = fakeFetch(() => discovery());
    const config = await loadRuntimeConfig({
      fetchImpl,
      baseUri: "http://localhost:5173/",
      devApiBase: "http://localhost:8787",
    });
    expect(config.source).toBe("dev-override");
    expect(config.apiBaseUrl).toBe("http://localhost:8787");
    expect(calls).toEqual(["http://localhost:8787/api/v1/setup/public-config"]);
  });
});
