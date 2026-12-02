import type { DeploymentPlan } from "@kinova/manifest";
import { redactError } from "./redact.js";

export interface WorkerDeploymentResult {
  url?: string;
  version: string;
}

export interface Provisioner {
  createDatabase(accountId: string, name: string): Promise<{ uuid: string }>;
  createBucket(accountId: string, name: string): Promise<void>;
  deployWorker(
    accountId: string,
    worker: { id: string; version: string },
  ): Promise<WorkerDeploymentResult>;
  uploadWorkerSecret(
    accountId: string,
    workerId: string,
    name: string,
    value: string,
  ): Promise<void>;
  applyMigrations(
    accountId: string,
    databaseName: string,
    migrationsDir: string,
  ): Promise<string[]>;
}

export interface PostDeployMigrations {
  databaseName: string;
  directory: string;
}

export interface PostDeployOptions {
  workerId: string;
  secrets: Record<string, string>;
  migrations?: PostDeployMigrations;
}

export interface ApplyOptions {
  accountId: string;
  confirmDestructive?: boolean;
  postDeploy?: PostDeployOptions;
}

export interface PostDeployResult {
  secrets: string[];
  migrations: string[];
}

export type AppliedStatus = "applied" | "reused" | "skipped";

export interface AppliedAction {
  id: string;
  type: string;
  action: string;
  status: AppliedStatus;
}

export interface ApplyFailure {
  code: "plan-blocked" | "confirmation-required" | "action-failed";
  message: string;
  actionId?: string;
}

export interface ApplyResult {
  ok: boolean;
  applied: AppliedAction[];
  workerUrl?: string;
  postDeploy?: PostDeployResult;
  failure?: ApplyFailure;
}

export async function applyPlan(
  plan: DeploymentPlan,
  provisioner: Provisioner,
  options: ApplyOptions,
): Promise<ApplyResult> {
  if (plan.blocked) {
    return {
      ok: false,
      applied: [],
      failure: {
        code: "plan-blocked",
        message: "The deployment plan contains blocked actions and cannot be applied.",
      },
    };
  }

  if (plan.requiresConfirmation && !options.confirmDestructive) {
    return {
      ok: false,
      applied: [],
      failure: {
        code: "confirmation-required",
        message: "The plan contains destructive changes that require explicit confirmation.",
      },
    };
  }

  const applied: AppliedAction[] = [];
  let workerUrl: string | undefined;

  for (const action of plan.actions) {
    const base = { id: action.id, type: action.type, action: action.action };

    if (action.action === "skip" || action.action === "provided") {
      applied.push({ ...base, status: "skipped" });
      continue;
    }
    if (action.action === "reuse") {
      applied.push({ ...base, status: "reused" });
      continue;
    }
    if (action.action === "blocked" || !action.implemented) {
      return {
        ok: false,
        applied,
        failure: {
          code: "action-failed",
          actionId: action.id,
          message: `${action.id}: ${action.reason}`,
        },
      };
    }

    try {
      if (action.type === "database") {
        await provisioner.createDatabase(options.accountId, action.resourceName);
      } else if (action.type === "bucket") {
        await provisioner.createBucket(options.accountId, action.resourceName);
      } else {
        const result = await provisioner.deployWorker(options.accountId, {
          id: action.resourceName,
          version: plan.product.version,
        });
        if (result.url) workerUrl = result.url;
      }
      applied.push({ ...base, status: "applied" });
    } catch (error) {
      return {
        ok: false,
        applied,
        failure: {
          code: "action-failed",
          actionId: action.id,
          message: `${action.id}: ${error instanceof Error ? error.message : String(error)}`,
        },
      };
    }
  }

  const postDeploy: PostDeployResult = { secrets: [], migrations: [] };
  if (options.postDeploy) {
    for (const [name, value] of Object.entries(options.postDeploy.secrets)) {
      try {
        await provisioner.uploadWorkerSecret(
          options.accountId,
          options.postDeploy.workerId,
          name,
          value,
        );
        postDeploy.secrets.push(name);
      } catch (error) {
        return {
          ok: false,
          applied,
          postDeploy,
          failure: {
            code: "action-failed",
            actionId: `worker-secret:${name}`,
            message: `worker-secret:${name}: ${redactError(error, value)}`,
          },
        };
      }
    }

    const migrations = options.postDeploy.migrations;
    if (migrations) {
      try {
        postDeploy.migrations = await provisioner.applyMigrations(
          options.accountId,
          migrations.databaseName,
          migrations.directory,
        );
      } catch (error) {
        return {
          ok: false,
          applied,
          postDeploy,
          failure: {
            code: "action-failed",
            actionId: `migrations:${migrations.databaseName}`,
            message: `migrations:${migrations.databaseName}: ${redactError(error)}`,
          },
        };
      }
    }
  }

  return { ok: true, applied, postDeploy, ...(workerUrl ? { workerUrl } : {}) };
}
