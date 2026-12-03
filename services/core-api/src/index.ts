import { handleFilesRequest, type FilesDeps } from "./files.js";
import { handleApiRequest } from "./api/index.js";
import { log, logRequest } from "./logging.js";
import {
  API_VERSION,
  SERVICE_NAME,
  UPDATE_CONTRACT_VERSION,
  resolveBuild,
  type CoreApiEnv,
} from "./version.js";

const JSON_HEADERS: Record<string, string> = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};

function json(status: number, body: unknown, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, ...extraHeaders },
  });
}

async function readiness(env: CoreApiEnv, now: () => Date): Promise<Response> {
  const build = resolveBuild(env);
  const base = {
    service: SERVICE_NAME,
    version: build.version,
    environment: build.environment,
    checkedAt: now().toISOString(),
  };

  if (!env.KINOVA_DB) {
    log("warn", { event: "readiness_database_unconfigured" });
    return json(503, {
      ...base,
      status: "not-ready",
      checks: { database: "unavailable" },
    });
  }

  try {
    await env.KINOVA_DB.prepare("SELECT 1").first();
    return json(200, {
      ...base,
      status: "ready",
      checks: { database: "ok" },
    });
  } catch {
    log("error", { event: "readiness_database_failed" });
    return json(503, {
      ...base,
      status: "not-ready",
      checks: { database: "failed" },
    });
  }
}

export interface WorkerOptions {
  now?: () => Date;
  files?: FilesDeps;
}

export function createWorker(options: WorkerOptions = {}) {
  const now = options.now ?? (() => new Date());

  return {
    async fetch(request: Request, env: CoreApiEnv): Promise<Response> {
      const url = new URL(request.url);

      if (
        url.pathname === "/files" ||
        url.pathname.startsWith("/files/") ||
        url.pathname === "/storage/status"
      ) {
        const response = await handleFilesRequest(request, env, url, {
          ...options.files,
          now,
        });
        logRequest(request.method, url.pathname, response?.status ?? 404);
        return response ?? json(404, { error: "not_found" });
      }

      const apiResponse = await handleApiRequest(request, env, now);
      if (apiResponse) return apiResponse;

      if (request.method !== "GET") {
        logRequest(request.method, url.pathname, 405);
        return json(405, { error: "method_not_allowed" }, { allow: "GET" });
      }

      const build = resolveBuild(env);

      switch (url.pathname) {
        case "/health": {
          logRequest("GET", url.pathname, 200);
          return json(200, {
            status: "ok",
            service: SERVICE_NAME,
            version: build.version,
            environment: build.environment,
            checkedAt: now().toISOString(),
          });
        }
        case "/ready": {
          const response = await readiness(env, now);
          logRequest("GET", url.pathname, response.status);
          return response;
        }
        case "/version": {
          logRequest("GET", url.pathname, 200);
          return json(200, {
            service: SERVICE_NAME,
            version: build.version,
            apiVersion: API_VERSION,
            updateContractVersion: UPDATE_CONTRACT_VERSION,
            build: {
              sha: build.sha,
              ref: build.ref,
              environment: build.environment,
            },
          });
        }
        default: {
          logRequest("GET", url.pathname, 404);
          return json(404, { error: "not_found" });
        }
      }
    },
  };
}

export default createWorker();
