import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Provisioner, WorkerDeploymentResult } from "./apply.js";
import { CloudflareApi } from "./client.js";
import { runMigrations, type Migration } from "./migrations.js";

export interface WorkerDeployer {
  deploy(
    accountId: string,
    worker: { id: string; version: string },
  ): Promise<WorkerDeploymentResult>;
}

const MIGRATION_FILE_RE = /^(.+)\.sql$/i;

async function loadMigrationFiles(directory: string): Promise<Migration[]> {
  const entries = (await readdir(directory))
    .filter((entry) => MIGRATION_FILE_RE.test(entry))
    .sort((left, right) => left.localeCompare(right, "en"));
  const migrations: Migration[] = [];
  for (const entry of entries) {
    const version = entry.replace(MIGRATION_FILE_RE, "$1");
    migrations.push({ version, sql: await readFile(join(directory, entry), "utf8") });
  }
  return migrations;
}

export class CloudflareProvisioner implements Provisioner {
  readonly #api: CloudflareApi;
  readonly #workerDeployer: WorkerDeployer | undefined;

  constructor(api: CloudflareApi, workerDeployer?: WorkerDeployer) {
    this.#api = api;
    this.#workerDeployer = workerDeployer;
  }

  async createDatabase(accountId: string, name: string): Promise<{ uuid: string }> {
    const created = await this.#api.createD1Database(accountId, name);
    return { uuid: created.uuid };
  }

  async createBucket(accountId: string, name: string): Promise<void> {
    await this.#api.createR2Bucket(accountId, name);
  }

  async deployWorker(
    accountId: string,
    worker: { id: string; version: string },
  ): Promise<WorkerDeploymentResult> {
    if (!this.#workerDeployer) {
      throw new Error(
        "Worker deployment requires Wrangler and no worker deployer was configured.",
      );
    }
    return this.#workerDeployer.deploy(accountId, worker);
  }

  async uploadWorkerSecret(
    accountId: string,
    workerId: string,
    name: string,
    value: string,
  ): Promise<void> {
    await this.#api.putWorkerSecret(accountId, workerId, name, value);
  }

  async applyMigrations(
    accountId: string,
    databaseName: string,
    migrationsDir: string,
  ): Promise<string[]> {
    const databases = await this.#api.listD1Databases(accountId);
    const database = databases.find((entry) => entry.name === databaseName);
    if (!database) {
      throw new Error(
        `Database "${databaseName}" was not found after provisioning; cannot apply migrations.`,
      );
    }
    const migrations = await loadMigrationFiles(migrationsDir);
    const outcome = await runMigrations(
      (sql, params) => this.#api.queryD1(accountId, database.uuid, sql, params),
      migrations,
    );
    return outcome.applied;
  }
}
