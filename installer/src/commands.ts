import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { DiagnosticsReport } from "@kinova/cloudflare";
import type { DeploymentPlan, EnvironmentName, ValidationIssue } from "@kinova/manifest";
import type { UpdateCheckResult } from "@kinova/update";
import { parseArgs, type ParsedArgs } from "./args.js";
import { createLiveDiagnostics, makeLiveBundle } from "./bundle.js";
import { DEFAULT_MANIFEST_PATH, INSTALLER_VERSION } from "./constants.js";
import { checkEnvironment } from "./environment.js";
import { loadManifest } from "./manifest-loader.js";
import { SetupOrchestrator } from "./orchestrator.js";
import { repoRootFromModuleUrl, stateDir, uiBuildDir } from "./paths.js";
import { startSetupServer, type RunningSetupServer } from "./server.js";
import { FileStateStore } from "./state.js";

export interface CliRuntime {
  root: string;
  manifestPath: string;
  installerVersion: string;
  out: (line: string) => void;
  err: (line: string) => void;
  env: NodeJS.ProcessEnv;
  openBrowser: (url: string) => void;
  startServer: (options: { repoRoot: string; port?: number }) => Promise<RunningSetupServer>;
  waitForShutdown: () => Promise<void>;
}

export function defaultRuntime(): CliRuntime {
  return {
    root: repoRootFromModuleUrl(import.meta.url),
    manifestPath: resolve(repoRootFromModuleUrl(import.meta.url), DEFAULT_MANIFEST_PATH),
    installerVersion: INSTALLER_VERSION,
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    env: process.env,
    openBrowser,
    startServer: (options) => startSetupServer(options),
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
      ? { file: "cmd", args: ["/c", "start", "", url] }
      : process.platform === "darwin"
        ? { file: "open", args: [url] }
        : { file: "xdg-open", args: [url] };
  try {
    const child = spawn(command.file, command.args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.unref();
  } catch {
    // The URL is printed regardless; opening the browser is best-effort.
  }
}

const HELP = `Kinova bootstrap installer

Usage: kinova <command> [options]

Commands:
  install                     Start the local graphical installer (default port 4317)
  doctor                      Check the local toolchain and repository prerequisites
  validate                    Validate the deployment manifest
  plan [--env <environment>]  Produce a deterministic deployment plan
  status                      Show the last recorded deployment for this checkout
  update-check                Check GitHub Releases for a newer stable Kinova version
  help                        Show this help

Options:
  --env <name>                development | staging | production (default: development)
  --json                      Print machine-readable JSON where supported
  --port <port>               Port for the graphical installer (default: 4317)
  --no-open                   Do not open a browser automatically
  --version                   Print the installer version

Environment:
  KINOVA_CLOUDFLARE_API_TOKEN Optional scoped token for planning against a live account.
                              Tokens are never accepted as command-line arguments.

Exit codes: 0 success, 1 failed check/operation, 2 invalid usage.
`;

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
  const { create, update, reuse, skip, blocked, destructive } = plan.summary;
  lines.push(
    `Summary: ${create} create, ${update} update, ${reuse} reuse, ${skip} skip, ` +
      `${blocked} blocked, ${destructive} destructive.`,
  );
  if (plan.blocked) lines.push("This plan is blocked and cannot be applied.");
  if (plan.requiresConfirmation) {
    lines.push("This plan contains destructive changes and requires explicit confirmation.");
  }
  return lines;
}

function tokenFromEnv(runtime: CliRuntime): string | undefined {
  const token = runtime.env.KINOVA_CLOUDFLARE_API_TOKEN?.trim();
  return token && token.length > 0 ? token : undefined;
}

function createOrchestrator(runtime: CliRuntime): SetupOrchestrator {
  return new SetupOrchestrator({
    repoRoot: runtime.root,
    manifestPath: runtime.manifestPath,
    installerVersion: runtime.installerVersion,
    createDiagnostics: createLiveDiagnostics,
    createBundle: makeLiveBundle(runtime.root),
    stateStore: new FileStateStore(stateDir(runtime.root)),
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
  const token = tokenFromEnv(runtime);

  if (token) {
    let diagnostics: DiagnosticsReport;
    try {
      diagnostics = await orchestrator.validateCloudflare(token);
    } catch (error) {
      runtime.err(`Cloudflare credential validation failed: ${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }
    if (!diagnostics.tokenValid || diagnostics.accounts.length === 0) {
      for (const problem of diagnostics.problems) runtime.err(`Cloudflare: ${problem}`);
      return 1;
    }
  }

  const result = await orchestrator.plan(environment);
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
  const store = new FileStateStore(stateDir(runtime.root));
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
    runtime.out(`  ${action.status} ${action.type} ${action.id}`);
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
    runtime.err("Run `npm run build` from the repository root, then run `npm run kinova -- install` again.");
    return 1;
  }
  const portFlag = flagValue(args, "port");
  const port = portFlag === undefined ? undefined : Number(portFlag);
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    runtime.err(`Invalid port "${portFlag}".`);
    return 2;
  }

  const server = await runtime.startServer({ repoRoot: runtime.root, ...(port ? { port } : {}) });
  runtime.out(`Kinova graphical installer running at ${server.url}`);
  runtime.out("This setup server only listens on loopback. Press Ctrl+C to stop it.");
  if (!flagEnabled(args, "no-open")) runtime.openBrowser(server.url);
  await runtime.waitForShutdown();
  await server.close();
  runtime.out("Installer server stopped. Deployed Cloudflare resources are not removed.");
  return 0;
}

export async function runCli(argv: string[], runtime: CliRuntime = defaultRuntime()): Promise<number> {
  const args = parseArgs(argv);

  if (flagEnabled(args, "help") || args.command === "help" || args.command === undefined) {
    runtime.out(HELP);
    return 0;
  }
  if (flagEnabled(args, "version")) {
    runtime.out(runtime.installerVersion);
    return 0;
  }
  if (args.flags.token !== undefined) {
    runtime.err("Do not pass API tokens as command-line arguments. Use KINOVA_CLOUDFLARE_API_TOKEN.");
    return 2;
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
