import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { timingSafeEqual } from "node:crypto";
import type { CloudflareCredentials, DiagnosticsReport } from "@kinova/cloudflare";
import { StorageError, randomUrlSafeToken, type QuotaSummary } from "@kinova/core-api/storage";
import type { UpdateCheckResult } from "@kinova/update";
import {
  DEFAULT_MANIFEST_PATH,
  DEFAULT_PORT,
  INSTALLER_VERSION,
  MAX_BODY_BYTES,
} from "./constants.js";
import { createLiveDiagnostics, makeLiveBundle } from "./bundle.js";
import { checkEnvironment, type EnvironmentCheck } from "./environment.js";
import {
  isEnvironmentName,
  SetupOrchestrator,
  type CloudflareContext,
  type DeployOutcome,
  type PlanResult,
} from "./orchestrator.js";
import { uiBuildDir, stateDir } from "./paths.js";
import { clearSessionCredentials, SessionStore, type SetupSession } from "./session.js";
import {
  StorageConnectionError,
  StorageConnector,
  type SetupStorageConnector,
  type SetupStorageSecrets,
} from "./storage.js";
import { FileStateStore, type DeploymentRecord } from "./state.js";

const SESSION_COOKIE = "kinova_session";
const CSRF_HEADER = "x-kinova-csrf";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export interface SetupBackend {
  validateCloudflare(credentials: CloudflareCredentials): Promise<DiagnosticsReport>;
  plan(
    environment: Parameters<SetupOrchestrator["plan"]>[0],
    context: CloudflareContext,
  ): Promise<PlanResult>;
  deploy(
    environment: Parameters<SetupOrchestrator["deploy"]>[0],
    options: { confirmation: string; confirmDestructive: boolean },
    context: CloudflareContext,
  ): Promise<DeployOutcome>;
  lastDeployment(): Promise<DeploymentRecord | null>;
  updateCheck(installedVersion?: string): Promise<UpdateCheckResult>;
}

export interface SetupServerOptions {
  repoRoot: string;
  manifestPath?: string;
  installerVersion?: string;
  stateRoot?: string;
  accountId?: string;
  host?: string;
  port?: number;
  uiDir?: string;
  backend?: SetupBackend;
  storageConnector?: SetupStorageConnector;
}

export interface StorageAudit {
  provider: "googleDrive";
  ok: boolean;
  connected: boolean;
  folderVerified: boolean;
  account: { email?: string; displayName?: string };
  quota: QuotaSummary | null;
  error: string | null;
}

export interface RunningSetupServer {
  url: string;
  port: number;
  close(): Promise<void>;
}

type Json = Record<string, unknown>;

class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function storageFailure(error: unknown): never {
  if (error instanceof HttpError) throw error;
  if (error instanceof StorageConnectionError) {
    throw new HttpError(error.status, error.message);
  }
  if (error instanceof StorageError) {
    const status =
      error.code === "rate-limited"
        ? 429
        : error.code === "invalid-request"
          ? 400
          : error.code === "not-configured"
            ? 503
            : 502;
    throw new HttpError(status, error.message);
  }
  throw error;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(payload);
}

function securityHeaders(res: ServerResponse): void {
  res.setHeader(
    "content-security-policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data:; connect-src 'self'; font-src 'self'; base-uri 'none'; " +
      "form-action 'none'; frame-ancestors 'none'; object-src 'none'",
  );
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "no-referrer");
  res.setHeader("x-frame-options", "DENY");
  res.setHeader("cross-origin-opener-policy", "same-origin");
  res.setHeader("cross-origin-resource-policy", "same-origin");
}

function hostnameOf(value: string): string | null {
  try {
    return new URL(value.includes("://") ? value : `http://${value}`).hostname;
  } catch {
    return null;
  }
}

function isLoopbackHostname(hostname: string | null): boolean {
  return hostname !== null && (LOOPBACK_HOSTS.has(hostname) || hostname.endsWith(".localhost"));
}

function assertRequestOrigin(req: IncomingMessage): void {
  const host = req.headers.host;
  if (!host || !isLoopbackHostname(hostnameOf(host))) {
    throw new HttpError(403, "This setup server only accepts loopback requests.");
  }
  if (req.method === "POST") {
    const origin = req.headers.origin;
    if (!origin) {
      throw new HttpError(403, "Cross-site requests are rejected: the Origin header is required.");
    }
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new HttpError(403, "Cross-site requests are rejected: invalid Origin header.");
    }
    if (!isLoopbackHostname(parsed.hostname) || parsed.host !== host) {
      throw new HttpError(403, "Cross-site requests are rejected: origin does not match the setup server.");
    }
  }
}

function parseCookies(header: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!header) return cookies;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    cookies.set(part.slice(0, separator).trim(), part.slice(separator + 1).trim());
  }
  return cookies;
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    let size = 0;
    let overflow = false;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      if (overflow) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        overflow = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (overflow) reject(new HttpError(413, "Request body is too large."));
      else resolvePromise(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", () => reject(new HttpError(400, "The request body could not be read.")));
  });
}

async function readJson(req: IncomingMessage): Promise<Json> {
  const contentType = req.headers["content-type"] ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    throw new HttpError(415, "Requests must use application/json.");
  }
  const text = await readBody(req);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpError(400, "The request body is not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new HttpError(400, "The request body must be a JSON object.");
  }
  return parsed as Json;
}

function requireString(value: unknown, field: string, min: number, max: number): string {
  if (typeof value !== "string" || value.trim().length < min || value.length > max) {
    throw new HttpError(400, `"${field}" must be a string between ${min} and ${max} characters.`);
  }
  return value.trim();
}

function parseCredentials(body: Json): CloudflareCredentials {
  const mode = body.mode;
  if (mode === "apiToken") {
    return { mode, token: requireString(body.token, "token", 8, 4096) };
  }
  if (mode === "globalApiKey") {
    return {
      mode,
      email: requireString(body.email, "email", 3, 254),
      apiKey: requireString(body.apiKey, "apiKey", 8, 4096),
    };
  }
  throw new HttpError(400, 'Authentication mode must be "globalApiKey" or "apiToken".');
}

function sessionContext(
  session: SetupSession | undefined,
  storageSecrets?: SetupStorageSecrets | null,
): CloudflareContext {
  return {
    ...(session?.credentials ? { credentials: session.credentials } : {}),
    ...(session?.accountId ? { selectedAccountId: session.accountId } : {}),
    ...(storageSecrets ? { storageSecrets } : {}),
    ...(session?.adminToken ? { adminToken: session.adminToken } : {}),
  };
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

async function serveStatic(
  req: IncomingMessage,
  res: ServerResponse,
  uiDir: string,
  pathname: string,
): Promise<void> {
  let relativePath: string;
  try {
    relativePath = pathname === "/" ? "index.html" : decodeURIComponent(pathname.slice(1));
  } catch {
    throw new HttpError(400, "Invalid request path.");
  }

  const candidate = resolve(uiDir, relativePath);
  const inside = candidate === uiDir || candidate.startsWith(uiDir + sep);
  if (!inside) throw new HttpError(404, "Not found.");

  let filePath = candidate;
  try {
    await readFile(filePath);
  } catch {
    if (extname(candidate) !== "") throw new HttpError(404, "Not found.");
    filePath = resolve(uiDir, "index.html");
  }

  let content: Buffer;
  try {
    content = await readFile(filePath);
  } catch {
    res.writeHead(503, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(
      "<!doctype html><meta charset=\"utf-8\"><title>Kinova installer</title>" +
        "<h1>Installer UI is not built</h1>" +
        "<p>Run <code>npm run build</code> from the repository root, then restart the installer.</p>",
    );
    return;
  }

  const ext = extname(filePath).toLowerCase();
  const isAsset = pathname.startsWith("/assets/");
  res.writeHead(200, {
    "content-type": MIME_TYPES[ext] ?? "application/octet-stream",
    "cache-control": isAsset ? "public, max-age=31536000, immutable" : "no-cache",
    "content-length": content.length,
  });
  res.end(req.method === "HEAD" ? undefined : content);
}

function summarizeCheck(check: EnvironmentCheck): Json {
  return {
    id: check.id,
    label: check.label,
    ok: check.ok,
    required: check.required,
    detail: check.detail,
  };
}

export async function startSetupServer(options: SetupServerOptions): Promise<RunningSetupServer> {
  const repoRoot = options.repoRoot;
  const stateRoot = options.stateRoot ?? process.cwd();
  const manifestPath = options.manifestPath ?? resolve(repoRoot, DEFAULT_MANIFEST_PATH);
  const installerVersion = options.installerVersion ?? INSTALLER_VERSION;
  const uiDir = resolve(options.uiDir ?? uiBuildDir(repoRoot));
  const accountId =
    options.accountId?.trim() ||
    process.env.KINOVA_CLOUDFLARE_ACCOUNT_ID?.trim() ||
    undefined;
  const backend =
    options.backend ??
    new SetupOrchestrator({
      repoRoot,
      manifestPath,
      installerVersion,
      ...(accountId ? { preferredAccountId: accountId } : {}),
      createDiagnostics: createLiveDiagnostics,
      createBundle: makeLiveBundle(repoRoot, stateRoot),
      stateStore: new FileStateStore(stateDir(stateRoot)),
    });
  const sessions = new SessionStore();
  const storageConnector = options.storageConnector ?? new StorageConnector();
  const port = options.port ?? DEFAULT_PORT;
  let boundPort = port;
  const host = options.host ?? "127.0.0.1";

  // Audit the selected storage provider through real provider calls (token,
  // account, dedicated folder, quota); it never substitutes a Cloudflare check.
  const auditStorage = async (session: SetupSession | undefined): Promise<StorageAudit | null> => {
    if (!session) return null;
    try {
      const status = await storageConnector.status(session);
      return {
        provider: "googleDrive",
        ok: status.connected && status.folderId !== null,
        connected: status.connected,
        folderVerified: status.folderId !== null,
        account: status.account,
        quota: status.quota,
        error: status.lastError?.message ?? null,
      };
    } catch (error) {
      return {
        provider: "googleDrive",
        ok: false,
        connected: false,
        folderVerified: false,
        account: {},
        quota: null,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };

  const requestListener = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    securityHeaders(res);
    try {
      assertRequestOrigin(req);
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const pathname = url.pathname;

      if (!pathname.startsWith("/api/")) {
        if (req.method !== "GET" && req.method !== "HEAD") {
          throw new HttpError(405, "Method not allowed.");
        }
        await serveStatic(req, res, uiDir, pathname);
        return;
      }

      const cookies = parseCookies(req.headers.cookie);
      const session = sessions.get(cookies.get(SESSION_COOKIE));

      if (pathname === "/api/session") {
        if (req.method !== "GET") throw new HttpError(405, "Method not allowed.");
        const active = session ?? sessions.create();
        res.setHeader(
          "set-cookie",
          `${SESSION_COOKIE}=${active.id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=7200`,
        );
        sendJson(res, 200, { csrf: active.csrf, installerVersion });
        return;
      }

      if (req.method !== "GET" && req.method !== "POST") {
        throw new HttpError(405, "Method not allowed.");
      }

      if (pathname === "/api/storage/google/callback") {
        if (req.method !== "GET") throw new HttpError(405, "Method not allowed.");
        const state = url.searchParams.get("state") ?? "";
        const code = url.searchParams.get("code") ?? "";
        const denied = url.searchParams.get("error");
        const target = sessions.findPendingStorage(state);
        let outcome: "connected" | "denied" | "error" = "error";
        if (!denied && code && target) {
          try {
            await storageConnector.complete(target, state, code);
            outcome = "connected";
          } catch {
            outcome = "error";
          }
        } else if (denied) {
          if (target) delete target.pendingStorage;
          outcome = "denied";
        } else if (target) {
          delete target.pendingStorage;
        }
        res.writeHead(303, { location: `/?storage=${outcome}`, "cache-control": "no-store" });
        res.end();
        return;
      }

      if (req.method === "POST") {
        if (!session) throw new HttpError(401, "A setup session is required.");
        const csrf = req.headers[CSRF_HEADER];
        if (typeof csrf !== "string" || !safeEqual(csrf, session.csrf)) {
          throw new HttpError(403, "The CSRF token is missing or invalid.");
        }
      }

      switch (pathname) {
        case "/api/environment": {
          if (req.method !== "GET") throw new HttpError(405, "Method not allowed.");
          const checks = checkEnvironment(repoRoot).map(summarizeCheck);
          sendJson(res, 200, {
            checks,
            ok: checks.every((check) => check.ok === true || check.required === false),
          });
          return;
        }
        case "/api/cloudflare/validate": {
          if (req.method !== "POST") throw new HttpError(405, "Method not allowed.");
          if (!session) throw new HttpError(401, "A setup session is required.");
          const body = await readJson(req);
          const credentials = parseCredentials(body);
          const report = await backend.validateCloudflare(credentials);
          if (report.credentialsValid && report.accounts.length > 0) {
            session.credentials = credentials;
            session.accounts = report.accounts.map((entry) => entry.account);
            if (report.selectedAccountId) session.accountId = report.selectedAccountId;
            else delete session.accountId;
          } else {
            clearSessionCredentials(session);
          }
          sendJson(res, 200, report);
          return;
        }
        case "/api/cloudflare/account": {
          if (req.method !== "POST") throw new HttpError(405, "Method not allowed.");
          if (!session?.credentials || !session.accounts) {
            throw new HttpError(409, "Validate Cloudflare credentials before selecting an account.");
          }
          const body = await readJson(req);
          const accountId = requireString(body.accountId, "accountId", 1, 64);
          if (!session.accounts.some((account) => account.id === accountId)) {
            throw new HttpError(400, "That account is not accessible with the validated credentials.");
          }
          session.accountId = accountId;
          sendJson(res, 200, { selectedAccountId: accountId });
          return;
        }
        case "/api/cloudflare/clear": {
          if (req.method !== "POST") throw new HttpError(405, "Method not allowed.");
          if (!session) throw new HttpError(401, "A setup session is required.");
          clearSessionCredentials(session);
          sendJson(res, 200, { ok: true });
          return;
        }
        case "/api/plan": {
          if (req.method !== "POST") throw new HttpError(405, "Method not allowed.");
          const body = await readJson(req);
          const environment = requireString(body.environment, "environment", 1, 40);
          if (!isEnvironmentName(environment)) {
            throw new HttpError(400, 'Environment must be "development", "staging", or "production".');
          }
          const result = await backend.plan(environment, sessionContext(session));
          sendJson(res, 200, { ...result, storage: await auditStorage(session) });
          return;
        }
        case "/api/deploy": {
          if (req.method !== "POST") throw new HttpError(405, "Method not allowed.");
          const body = await readJson(req);
          const environment = requireString(body.environment, "environment", 1, 40);
          if (!isEnvironmentName(environment)) {
            throw new HttpError(400, 'Environment must be "development", "staging", or "production".');
          }
          if (body.confirmation !== "DEPLOY") {
            throw new HttpError(400, 'Submit confirmation "DEPLOY" to start a deployment.');
          }
          if (body.administrator !== undefined) {
            const admin = body.administrator;
            if (!admin || typeof admin !== "object" || Array.isArray(admin)) {
              throw new HttpError(400, '"administrator" must be an object.');
            }
            const record = admin as Json;
            requireString(record.email, "administrator.email", 3, 254);
            requireString(record.name, "administrator.name", 1, 120);
            requireString(record.password, "administrator.password", 12, 512);
          }
          if (!session) throw new HttpError(401, "A setup session is required.");
          session.adminToken ??= randomUrlSafeToken();
          const storageSecrets = storageConnector.secrets(session);
          const outcome = await backend.deploy(
            environment,
            {
              confirmation: "DEPLOY",
              confirmDestructive: body.confirmDestructive === true,
            },
            sessionContext(session, storageSecrets),
          );
          sendJson(res, 200, {
            ...outcome,
            adminToken: session.adminToken,
            administratorProvisioning: "not-implemented",
            note:
              "Administrator credentials are validated locally and never stored or transmitted by this " +
              "installer phase; account provisioning is planned for a later phase.",
          });
          return;
        }
        case "/api/deployment": {
          if (req.method !== "GET") throw new HttpError(405, "Method not allowed.");
          sendJson(res, 200, { deployment: await backend.lastDeployment() });
          return;
        }
        case "/api/update-check": {
          if (req.method !== "GET") throw new HttpError(405, "Method not allowed.");
          sendJson(res, 200, await backend.updateCheck());
          return;
        }
        case "/api/storage/status": {
          if (req.method !== "GET") throw new HttpError(405, "Method not allowed.");
          if (!session) throw new HttpError(401, "A setup session is required.");
          try {
            const status = await storageConnector.status(session);
            sendJson(res, 200, { ...status, redirectUri: storageConnector.redirectUri(boundPort) });
          } catch (error) {
            storageFailure(error);
          }
          return;
        }
        case "/api/storage/google/begin": {
          if (req.method !== "POST") throw new HttpError(405, "Method not allowed.");
          if (!session) throw new HttpError(401, "A setup session is required.");
          const body = await readJson(req);
          let input: { clientId: string; clientSecret: string };
          if (body.clientId !== undefined || body.clientSecret !== undefined) {
            input = {
              clientId: requireString(body.clientId, "clientId", 10, 300),
              clientSecret: requireString(body.clientSecret, "clientSecret", 8, 300),
            };
          } else if (session.storage?.config) {
            input = {
              clientId: session.storage.config.clientId,
              clientSecret: session.storage.config.clientSecret,
            };
          } else {
            throw new HttpError(
              400,
              "Enter the OAuth client ID and client secret to connect Google Drive.",
            );
          }
          try {
            const result = await storageConnector.begin(session, input, boundPort);
            sendJson(res, 200, {
              ...result,
              redirectUri: storageConnector.redirectUri(boundPort),
            });
          } catch (error) {
            storageFailure(error);
          }
          return;
        }
        case "/api/storage/google/disconnect": {
          if (req.method !== "POST") throw new HttpError(405, "Method not allowed.");
          try {
            const status = await storageConnector.disconnect(session as SetupSession);
            sendJson(res, 200, { ...status, redirectUri: storageConnector.redirectUri(boundPort) });
          } catch (error) {
            storageFailure(error);
          }
          return;
        }
        case "/api/storage/google/test": {
          if (req.method !== "POST") throw new HttpError(405, "Method not allowed.");
          try {
            sendJson(res, 200, await storageConnector.verify(session as SetupSession));
          } catch (error) {
            storageFailure(error);
          }
          return;
        }
        default:
          throw new HttpError(404, "Unknown setup API endpoint.");
      }
    } catch (error) {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (error instanceof HttpError) {
        sendJson(res, error.status, { error: error.message });
        return;
      }
      sendJson(res, 500, {
        error: "The setup server hit an unexpected error. Check the terminal for diagnostics.",
      });
    }
  };

  const server = createServer((req, res) => {
    void requestListener(req, res);
  });

  await new Promise<void>((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolvePromise();
    });
  });

  const address = server.address();
  boundPort = typeof address === "object" && address !== null ? address.port : port;

  return {
    url: `http://${host}:${boundPort}`,
    port: boundPort,
    close: () =>
      new Promise<void>((resolvePromise) => {
        sessions.clear();
        server.closeAllConnections?.();
        server.close(() => resolvePromise());
      }),
  };
}

export type { SetupSession };
