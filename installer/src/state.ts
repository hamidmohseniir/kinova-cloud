import { dirname, join } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { HealthCheckResult } from "./health.js";

export interface AppliedActionRecord {
  id: string;
  type: string;
  action: string;
  status: string;
}

export interface DeploymentRecord {
  environment: string;
  productVersion: string;
  installedVersion: string;
  deployedAt: string;
  accountId: string;
  workerUrl?: string;
  applied: AppliedActionRecord[];
  health: HealthCheckResult[];
  status: "deployed" | "degraded";
}

export class FileStateStore {
  readonly #file: string;

  constructor(directory: string) {
    this.#file = join(directory, "state.json");
  }

  get filePath(): string {
    return this.#file;
  }

  async read(): Promise<DeploymentRecord | null> {
    try {
      const text = await readFile(this.#file, "utf8");
      const parsed: unknown = JSON.parse(text);
      if (!parsed || typeof parsed !== "object") return null;
      const record = parsed as DeploymentRecord;
      if (typeof record.environment !== "string" || typeof record.deployedAt !== "string") {
        return null;
      }
      return record;
    } catch {
      return null;
    }
  }

  async write(record: DeploymentRecord): Promise<void> {
    await mkdir(dirname(this.#file), { recursive: true });
    await writeFile(this.#file, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  }
}
