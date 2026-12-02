import type { DeploymentPlan } from "@kinova/manifest";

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
}

export interface ApplyOptions {
  accountId: string;
  confirmDestructive?: boolean;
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

    if (action.action === "skip") {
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

  return { ok: true, applied, ...(workerUrl ? { workerUrl } : {}) };
}
