import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { CloudflareCredentials, DiagnosticsReport } from "@kinova/cloudflare";
import type { DeploymentPlan, EnvironmentName, ValidationIssue } from "@kinova/manifest";
import type { UpdateCheckResult } from "@kinova/update";
import { parseArgs, type ParsedArgs } from "./args.js";
import { createLiveDiagnostics, makeLiveBundle } from "./bundle.js";
import { DEFAULT_MANIFEST_PATH, DEFAULT_PORT, INSTALLER_VERSION } from "./constants.js";
import { checkEnvironment } from "./environment.js";
import { loadManifest } from "./manifest-loader.js";
import { SetupOrchestrator } from "./orchestrator.js";
import { readPackageVersion, repoRootFromModuleUrl, stateDir, uiBuildDir } from "./paths.js";
import { startSetupServer, type RunningSetupServer } from "./server.js";
import { FileStateStore } from "./state.js";

export interface SetupServerLaunchOptions {
  repoRoot: string;
  manifestPath?: string;
  installerVersion?: string;
  stateRoot?: string;
  accountId?: string;
  port?: number;
}

export interface CliRuntime {
  root: string;
  stateRoot: string;
  manifestPath: string;
  installerVersion: string;
  out: (line: string) => void;
  err: (line: string) => void;
  env: NodeJS.ProcessEnv;
  openBrowser: (url: string) => void;
  startServer: (options: SetupServerLaunchOptions) => Promise<RunningSetupServer>;
  waitForShutdown: () => Promise<void>;
  probeInstaller?: (port: number) => Promise<boolean>;
  fetch?: typeof fetch;
}

export function defaultRuntime(): CliRuntime {
  const root = repoRootFromModuleUrl(import.meta.url);
  return {
    root,
    stateRoot: process.cwd(),
    manifestPath: resolve(root, DEFAULT_MANIFEST_PATH),
    installerVersion: readPackageVersion(root) ?? INSTALLER_VERSION,
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    env: process.env,
    openBrowser,
    startServer: (options) => startSetupServer(options),
    probeInstaller: (port) => probeKinovaInstaller(port),
    waitForShutdown: () =>
      new Promise<void>((resolvePromise) => {
        const done = () => resolvePromise();
        process.once("SIGINT", done);
        process.once("SIGTERM", done);
      }),
  };
}

export function openBrowser(url: string): void {
  const command =
    process.platform === "win32"
      ? { file: "explorer.exe", args: [url] }
      : process.platform === "darwin"
        ? { file: "open", args: [url] }
        : { file: "xdg-open", args: [url] };
  try {
    const child = spawn(command.file, command.args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.on("error", () => {
      // The URL is printed regardless; opening the browser is best-effort.
    });
    child.unref();
  } catch {
    // The URL is printed regardless; opening the browser is best-effort.
  }
}

export async function probeKinovaInstaller(
  port: number,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const response = await fetchImpl(`http://127.0.0.1:${port}/api/session`, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(750),
    });
    if (!response.ok) return false;
    const payload: unknown = await response.json();
    return (
      payload !== null &&
      typeof payload === "object" &&
      typeof (payload as { installerVersion?: unknown }).installerVersion === "string"
    );
  } catch {
    return false;
  }
}

const HELP = `Kinova bootstrap installer

Usage: kinova <command> [options]
       npx kinova-cloud install

Commands:
  install                     Start the local graphical installer (default port 4317)
  doctor                      Check the local toolchain and packaged runtime files
  validate                    Validate the deployment manifest
  plan [--env <environment>]  Produce a deterministic deployment plan
  status                      Show the last recorded deployment in the current directory
  update-check                Check GitHub Releases for a newer stable Kinova version
  help                        Show this help

Options:
  -h, --help                  Show this help
  -v, --version               Print the installed CLI version
  --env <name>                development | staging | production (default: development)
  --json                      Print machine-readable JSON where supported
  --port <port>               Port for the graphical installer (default: 4317)
  --no-open                   Do not open a browser automatically

Environment:
  KINOVA_CLOUDFLARE_API_TOKEN  Optional scoped token for planning against a live account.
                               Tokens are never accepted as command-line arguments.
  KINOVA_CLOUDFLARE_ACCOUNT_ID Optional account ID when the token can access several accounts.

The setup server binds to 127.0.0.1 only. Deployment state is stored in .kinova/ under the
current working directory. Stopping the installer does not delete Cloudflare resources.
Exit codes: 0 success, 1 failed check/operation, 2 invalid usage.
`;

const COMMAND_FLAGS: Record<string, ReadonlySet<string>> = {
  doctor: new Set(),
  validate: new Set(["json"]),
  plan: new Set(["env", "json"]),
  status: new Set(["json"]),
  "update-check": new Set(),
  install: new Set(["port", "no-open"]),
  help: new Set(),
};

const GLOBAL_FLAGS = new Set(["help", "version"]);
const ALL_FLAGS = new Set([
  ...GLOBAL_FLAGS,
  "env",
  "json",
  "port",
  "no-open",
  "token",
]);
const VALUE_FLAGS = new Set(["env", "port", "token"]);

function usageProblem(args: ParsedArgs): string | undefined {
  for (const key of Object.keys(args.flags)) {
    if (!ALL_FLAGS.has(key)) return `Unknown option "--${key}".`;
    if (VALUE_FLAGS.has(key) && typeof args.flags[key] !== "string") {
      return `Option "--${key}" requires a value.`;
    }
  }

  if (args.command !== undefined && COMMAND_FLAGS[args.command]) {
    const allowed = COMMAND_FLAGS[args.command]!;
    for (const key of Object.keys(args.flags)) {
      if (!GLOBAL_FLAGS.has(key) && !allowed.has(key)) {
        return `Option "--${key}" is not valid for "${args.command}".`;
      }
    }
  } else if (args.command === undefined) {
    for (const key of Object.keys(args.flags)) {
      if (!GLOBAL_FLAGS.has(key)) {
        return `Option "--${key}" is not valid without a command.`;
      }
    }
  }

  if (args.rest.length > 0) {
    return `Unexpected argument "${args.rest[0]}".`;
  }
  return undefined;
}

function flagValue(args: ParsedArgs, name: string): string | undefined {
  const value = args.flags[name];
  return typeof value === "string" ? value : undefined;
}

function flagEnabled(args: ParsedArgs, name: string): boolean {
  return args.flags[name] === true || args.flags[name] === "true";
}

function printIssues(issues: ValidationIssue[], out: (line: string) => void): void {
  for (const issue of issues) {
    out(`${issue.severity === "error" ? "ERROR" : "WARN "} ${issue.path}: ${issue.message}`);
  }
}

export function formatPlan(plan: DeploymentPlan): string[] {
  const lines: string[] = [];
  lines.push(`Deployment plan for "${plan.environment}" (observed: ${plan.observedSource})`);
  for (const action of plan.actions) {
    const markers = [action.action.toUpperCase()];
    if (action.destructive) markers.push("DESTRUCTIVE");
    if (!action.implemented) markers.push("NOT-IMPLEMENTED");
    lines.push(
      `  ${markers.join(" ").padEnd(28)} ${action.type} ${action.id} -> ${action.resourceName}: ${action.reason}`,
    );
  }
  const { create, update, reuse, skip, provided, blocked, destructive } = plan.summary;
  lines.push(
    `Summary: ${create} create, ${update} update, ${reuse} reuse, ${skip} skip, ` +
      `${provided} provided, ${blocked} blocked, ${destructive} destructive.`,
  );
  if (plan.blocked) lines.push("This plan is blocked and cannot be applied.");
  if (plan.requiresConfirmation) {
    lines.push("This plan contains destructive changes and requires explicit confirmation.");
  }
  return lines;
}

function credentialsFromEnv(runtime: CliRuntime): CloudflareCredentials | undefined {
  const token = runtime.env.KINOVA_CLOUDFLARE_API_TOKEN?.trim();
  if (token) return { mode: "apiToken", token };
  const email = runtime.env.KINOVA_CLOUDFLARE_EMAIL?.trim();
  const apiKey = runtime.env.KINOVA_CLOUDFLARE_API_KEY?.trim();
  if (email && apiKey) return { mode: "globalApiKey", email, apiKey };
  return undefined;
}

export function preferredAccountIdFromEnv(env: NodeJS.ProcessEnv): string | undefined {
  const accountId = env.KINOVA_CLOUDFLARE_ACCOUNT_ID?.trim();
  return accountId && accountId.length > 0 ? accountId : undefined;
}

function createOrchestrator(runtime: CliRuntime): SetupOrchestrator {
  const accountId = preferredAccountIdFromEnv(runtime.env);
  return new SetupOrchestrator({
    repoRoot: runtime.root,
    manifestPath: runtime.manifestPath,
    installerVersion: runtime.installerVersion,
    ...(accountId ? { preferredAccountId: accountId } : {}),
    createDiagnostics: createLiveDiagnostics,
    createBundle: makeLiveBundle(runtime.root, runtime.stateRoot),
    stateStore: new FileStateStore(stateDir(runtime.stateRoot)),
  });
}

async function runDoctor(runtime: CliRuntime): Promise<number> {
  const checks = checkEnvironment(runtime.root);
  for (const check of checks) {
    runtime.out(`${check.ok ? "[ok]" : check.required ? "[!!]" : "[--]"} ${check.label}: ${check.detail}`);
  }
  const requiredOk = checks.every((check) => check.ok || !check.required);
  runtime.out(requiredOk ? "Required checks passed." : "Some required checks failed.");
  return requiredOk ? 0 : 1;
}

async function runValidate(runtime: CliRuntime, args: ParsedArgs): Promise<number> {
  const loaded = await loadManifest(runtime.manifestPath);
  if (flagEnabled(args, "json")) {
    runtime.out(JSON.stringify({ ok: loaded.ok, issues: loaded.issues, readError: loaded.readError }, null, 2));
    return loaded.ok ? 0 : 1;
  }
  if (loaded.readError) {
    runtime.err(loaded.readError);
    return 1;
  }
  printIssues(loaded.issues, runtime.out);
  runtime.out(loaded.ok ? "The deployment manifest is valid." : "The deployment manifest is invalid.");
  return loaded.ok ? 0 : 1;
}

async function runPlan(runtime: CliRuntime, args: ParsedArgs): Promise<number> {
  const requested = flagValue(args, "env") ?? "development";
  if (requested !== "development" && requested !== "staging" && requested !== "production") {
    runtime.err(`Unknown environment "${requested}". Use development, staging, or production.`);
    return 2;
  }
  const environment: EnvironmentName = requested;
  const orchestrator = createOrchestrator(runtime);
  const credentials = credentialsFromEnv(runtime);
  const accountId = preferredAccountIdFromEnv(runtime.env);

  if (credentials) {
    let diagnostics: DiagnosticsReport;
    try {
      diagnostics = await orchestrator.validateCloudflare(credentials);
    } catch (error) {
      runtime.err(`Cloudflare credential validation failed: ${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }
    if (!diagnostics.credentialsValid || diagnostics.accounts.length === 0) {
      for (const problem of diagnostics.problems) runtime.err(`Cloudflare: ${problem}`);
      return 1;
    }
    if (!diagnostics.selectedAccountId && diagnostics.accounts.length > 1) {
      runtime.err("These Cloudflare credentials can access multiple accounts. Set KINOVA_CLOUDFLARE_ACCOUNT_ID.");
      return 1;
    }
  }

  const result = await orchestrator.plan(environment, {
    ...(credentials ? { credentials } : {}),
    ...(accountId ? { selectedAccountId: accountId } : {}),
  });
  if (!result.validation.ok) {
    if (flagEnabled(args, "json")) {
      runtime.out(JSON.stringify(result, null, 2));
    } else {
      printIssues(result.validation.issues, runtime.err);
      runtime.err("Manifest validation failed, so no plan was produced.");
    }
    return 1;
  }
  if (!result.plan) {
    runtime.err(result.error ?? "No deployment plan could be produced.");
    return 1;
  }
  if (flagEnabled(args, "json")) {
    runtime.out(JSON.stringify(result, null, 2));
  } else {
    for (const line of formatPlan(result.plan)) runtime.out(line);
  }
  return result.plan.blocked ? 1 : 0;
}

async function runStatus(runtime: CliRuntime, args: ParsedArgs): Promise<number> {
  const store = new FileStateStore(stateDir(runtime.stateRoot));
  const record = await store.read();
  if (!record) {
    runtime.err(`No deployment is recorded in ${store.filePath}.`);
    return 1;
  }
  if (flagEnabled(args, "json")) {
    runtime.out(JSON.stringify(record, null, 2));
    return 0;
  }
  runtime.out(`Environment: ${record.environment}`);
  runtime.out(`Status: ${record.status}`);
  runtime.out(`Installed version: ${record.installedVersion}`);
  runtime.out(`Deployed at: ${record.deployedAt}`);
  if (record.workerUrl) runtime.out(`Worker URL: ${record.workerUrl}`);
  for (const action of record.applied) {
    const status = action.action === "provided" ? "provided" : action.status;
    runtime.out(`  ${status} ${action.type} ${action.id}`);
  }
  for (const check of record.health) {
    runtime.out(`  health ${check.path}: ${check.ok ? "ok" : "failed"}`);
  }
  return 0;
}

async function runUpdateCheck(runtime: CliRuntime): Promise<number> {
  const result: UpdateCheckResult = await createOrchestrator(runtime).updateCheck();
  if (!result.ok && result.error) {
    runtime.err(`Update check failed (${result.error.code}): ${result.error.message}`);
    return 1;
  }
  runtime.out(`Installed version: ${result.installedVersion}`);
  runtime.out(`Latest release: ${result.latest?.version ?? "none"}`);
  runtime.out(`Compatibility: ${result.compatibility.status}`);
  for (const reason of result.compatibility.reasons) runtime.out(`  ${reason}`);
  return 0;
}

async function runInstall(runtime: CliRuntime, args: ParsedArgs): Promise<number> {
  const indexFile = join(uiBuildDir(runtime.root), "index.html");
  if (!existsSync(indexFile)) {
    runtime.err("The graphical installer UI is not built.");
    runtime.err(
      "Reinstall the Kinova package, or from a source checkout run `npm run build` and try again.",
    );
    return 1;
  }
  const portFlag = flagValue(args, "port");
  const port = portFlag === undefined ? DEFAULT_PORT : Number(portFlag);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    runtime.err(`Invalid port "${portFlag}".`);
    return 2;
  }

  const probe =
    runtime.probeInstaller ??
    ((candidate: number) => probeKinovaInstaller(candidate, runtime.fetch ?? fetch));
  if (await probe(port)) {
    runtime.err(`A Kinova installer already appears to be running at http://127.0.0.1:${port}.`);
    runtime.err("Stop that process before starting another one, or choose another port with --port.");
    return 1;
  }

  const accountId = preferredAccountIdFromEnv(runtime.env);
  let server: RunningSetupServer;
  try {
    server = await runtime.startServer({
      repoRoot: runtime.root,
      manifestPath: runtime.manifestPath,
      installerVersion: runtime.installerVersion,
      stateRoot: runtime.stateRoot,
      ...(accountId ? { accountId } : {}),
      port,
    });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === "EADDRINUSE") {
      runtime.err(`Port ${port} is already in use.`);
      runtime.err("Stop the process using that port, or choose another loopback port with --port.");
    } else {
      runtime.err(
        `The graphical installer could not start: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return 1;
  }

  runtime.out(`Kinova graphical installer running at ${server.url}`);
  runtime.out("This setup server only listens on loopback. Press Ctrl+C to stop it.");
  runtime.out("Stopping the installer does not delete deployed Cloudflare resources.");
  if (!flagEnabled(args, "no-open")) {
    try {
      runtime.openBrowser(server.url);
    } catch {
      runtime.out(`Open ${server.url} manually in a browser.`);
    }
  }

  try {
    await runtime.waitForShutdown();
  } finally {
    await server.close();
    runtime.out("Installer server stopped.");
  }
  return 0;
}

export async function runCli(argv: string[], runtime: CliRuntime = defaultRuntime()): Promise<number> {
  const args = parseArgs(argv);

  if (args.flags.token !== undefined) {
    runtime.err("Do not pass API tokens as command-line arguments. Use KINOVA_CLOUDFLARE_API_TOKEN.");
    return 2;
  }

  const problem = usageProblem(args);
  if (problem) {
    runtime.err(problem);
    runtime.err('Run "kinova --help" for usage.');
    return 2;
  }

  if (flagEnabled(args, "help") || args.command === "help") {
    runtime.out(HELP);
    return 0;
  }
  if (flagEnabled(args, "version")) {
    runtime.out(runtime.installerVersion);
    return 0;
  }
  if (args.command === undefined) {
    runtime.out(HELP);
    return 0;
  }

  switch (args.command) {
    case "doctor":
      return runDoctor(runtime);
    case "validate":
      return runValidate(runtime, args);
    case "plan":
      return runPlan(runtime, args);
    case "status":
      return runStatus(runtime, args);
    case "update-check":
      return runUpdateCheck(runtime);
    case "install":
      return runInstall(runtime, args);
    default:
      runtime.err(`Unknown command "${args.command}".`);
      runtime.out(HELP);
      return 2;
  }
}
