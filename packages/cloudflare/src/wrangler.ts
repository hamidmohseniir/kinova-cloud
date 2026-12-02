import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import type { Environment, WorkerComponent } from "@kinova/manifest";
import type { WorkerDeploymentResult } from "./apply.js";
import type { WorkerDeployer } from "./provisioner.js";
import { credentialSecret, type CloudflareCredentials } from "./client.js";
import { redactError } from "./redact.js";

export interface ProcessResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export type ProcessRunner = (
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
) => Promise<ProcessResult>;

export const defaultProcessRunner: ProcessRunner = (command, args, options) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: unknown) => {
      stdout += String(chunk);
    });
    child.stderr?.on("data", (chunk: unknown) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });

export interface ResourceLookup {
  listD1Databases(accountId: string): Promise<{ uuid: string; name: string }[]>;
  listR2Buckets(accountId: string): Promise<{ name: string }[]>;
}

export interface WranglerDeployerOptions {
  cwd: string;
  resourceRoot?: string;
  credentials: CloudflareCredentials;
  environmentName: string;
  environment: Environment;
  worker: WorkerComponent;
  resources: ResourceLookup;
  stateDir?: string;
  runner?: ProcessRunner;
  wranglerCliPath?: string;
}

const WORKERS_URL_RE = /https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.workers\.dev/gi;

const CREDENTIAL_ENV_KEYS = new Set([
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_API_KEY",
  "CLOUDFLARE_EMAIL",
  "CLOUDFLARE_API_USER_SERVICE_KEY",
  "CF_API_TOKEN",
  "CF_API_KEY",
  "CF_API_EMAIL",
]);

export function buildCloudflareEnv(
  base: NodeJS.ProcessEnv,
  credentials: CloudflareCredentials,
  accountId: string,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base };
  for (const key of Object.keys(env)) {
    if (CREDENTIAL_ENV_KEYS.has(key.toUpperCase())) delete env[key];
  }
  if (credentials.mode === "apiToken") {
    env.CLOUDFLARE_API_TOKEN = credentials.token;
  } else {
    env.CLOUDFLARE_API_KEY = credentials.apiKey;
    env.CLOUDFLARE_EMAIL = credentials.email;
  }
  env.CLOUDFLARE_ACCOUNT_ID = accountId;
  env.WRANGLER_SEND_METRICS = "false";
  env.CI = "1";
  return env;
}

// Run Wrangler's CLI through Node instead of a shell so no argument is re-parsed.
function resolveWranglerCli(): string {
  return createRequire(import.meta.url).resolve("wrangler");
}

export class WranglerWorkerDeployer implements WorkerDeployer {
  readonly #options: WranglerDeployerOptions;

  constructor(options: WranglerDeployerOptions) {
    this.#options = options;
  }

  async #buildConfig(accountId: string): Promise<{ path: string; config: unknown }> {
    const { environment, environmentName, worker, resources, cwd, resourceRoot, stateDir } =
      this.#options;
    const needsBuckets = worker.bindings.some((binding) => binding.type === "r2");
    const [databases, buckets] = await Promise.all([
      resources.listD1Databases(accountId),
      needsBuckets ? resources.listR2Buckets(accountId) : Promise.resolve([]),
    ]);
    const databaseByName = new Map(databases.map((entry) => [entry.name, entry.uuid]));
    const bucketNames = new Set(buckets.map((entry) => entry.name));

    const d1Bindings = [];
    const r2Bindings = [];
    const plainBindings: Record<string, string> = { KINOVA_ENVIRONMENT: environmentName };

    for (const binding of worker.bindings) {
      if (binding.type === "d1") {
        const database = environment.databases.find((entry) => entry.id === binding.database);
        if (!database) throw new Error(`Unknown database binding target "${binding.database}".`);
        const uuid = databaseByName.get(database.databaseName);
        if (!uuid) {
          throw new Error(
            `Database "${database.databaseName}" was not found after provisioning; cannot bind.`,
          );
        }
        d1Bindings.push({
          binding: binding.name,
          database_name: database.databaseName,
          database_id: uuid,
        });
      } else if (binding.type === "r2") {
        const bucket = environment.buckets.find((entry) => entry.id === binding.bucket);
        if (!bucket) throw new Error(`Unknown bucket binding target "${binding.bucket}".`);
        if (!bucketNames.has(bucket.bucketName)) {
          throw new Error(
            `Bucket "${bucket.bucketName}" was not found after provisioning; cannot bind.`,
          );
        }
        r2Bindings.push({ binding: binding.name, bucket_name: bucket.bucketName });
      } else if (binding.type === "plain") {
        plainBindings[binding.name] = binding.value;
      }
    }

    const config = {
      name: worker.id,
      main: resolve(resourceRoot ?? cwd, worker.entry),
      compatibility_date: worker.compatibilityDate,
      observability: { enabled: true },
      vars: plainBindings,
      ...(d1Bindings.length > 0 ? { d1_databases: d1Bindings } : {}),
      ...(r2Bindings.length > 0 ? { r2_buckets: r2Bindings } : {}),
    };

    const directory = stateDir ?? join(cwd, ".kinova");
    await mkdir(directory, { recursive: true });
    const path = join(directory, `wrangler.${environmentName}.json`);
    await writeFile(path, `${JSON.stringify(config, null, 2)}\n`, "utf8");
    return { path, config };
  }

  async deploy(
    accountId: string,
    worker: { id: string; version: string },
  ): Promise<WorkerDeploymentResult> {
    const { path } = await this.#buildConfig(accountId);
    const runner = this.#options.runner ?? defaultProcessRunner;
    const wranglerCli = this.#options.wranglerCliPath ?? resolveWranglerCli();

    const result = await runner(process.execPath, [wranglerCli, "deploy", "--config", path], {
      cwd: this.#options.cwd,
      env: buildCloudflareEnv(process.env, this.#options.credentials, accountId),
    });

    if (result.code !== 0) {
      throw new Error(
        redactError(
          new Error(result.stderr.trim() || result.stdout.trim() || "Wrangler deployment failed."),
          credentialSecret(this.#options.credentials),
        ),
      );
    }

    const url = WORKERS_URL_RE.exec(result.stdout)?.[0];
    return { version: worker.version, ...(url ? { url } : {}) };
  }
}
