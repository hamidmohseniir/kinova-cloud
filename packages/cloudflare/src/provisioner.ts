import type { Provisioner, WorkerDeploymentResult } from "./apply.js";
import { CloudflareApi } from "./client.js";

export interface WorkerDeployer {
  deploy(
    accountId: string,
    worker: { id: string; version: string },
  ): Promise<WorkerDeploymentResult>;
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
}
