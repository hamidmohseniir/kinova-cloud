import { compareVersions } from "@kinova/update";
import type { EnvironmentName, Manifest } from "./schema.js";

export interface ObservedState {
  databases: { name: string; uuid?: string }[];
  buckets: { name: string }[];
  workers: { name: string; version?: string }[];
  source: "cloudflare" | "local-state" | "empty";
}

export type PlanActionType = "worker" | "database" | "bucket";
export type PlanActionKind =
  | "create"
  | "update"
  | "reuse"
  | "skip"
  | "provided"
  | "blocked";

export type StorageProviderId = "googleDrive" | "r2";

export interface PlanOptions {
  /**
   * Selected storage provider. Buckets are R2 resources, so with Google Drive
   * they are reported as "provided" instead of being provisioned. Defaults to
   * Google Drive, the product default.
   */
  storageProvider?: StorageProviderId;
}

export interface PlanAction {
  id: string;
  type: PlanActionType;
  resourceName: string;
  action: PlanActionKind;
  destructive: boolean;
  implemented: boolean;
  reason: string;
}

export interface PlanSummary {
  create: number;
  update: number;
  reuse: number;
  skip: number;
  provided: number;
  blocked: number;
  destructive: number;
}

export interface DeploymentPlan {
  schemaVersion: 1;
  generator: "kinova-planner/1";
  product: { name: string; version: string };
  environment: EnvironmentName;
  observedSource: ObservedState["source"];
  actions: PlanAction[];
  summary: PlanSummary;
  blocked: boolean;
  requiresConfirmation: boolean;
}

export function emptyObservedState(): ObservedState {
  return { databases: [], buckets: [], workers: [], source: "empty" };
}

const TYPE_ORDER: Record<PlanActionType, number> = {
  database: 0,
  bucket: 1,
  worker: 2,
};

function isDowngrade(observedVersion: string | undefined, desiredVersion: string): boolean {
  if (!observedVersion) return false;
  try {
    return compareVersions(observedVersion, desiredVersion) > 0;
  } catch {
    return false;
  }
}

export function planDeployment(
  manifest: Manifest,
  environmentName: EnvironmentName,
  observed: ObservedState,
  options: PlanOptions = {},
): DeploymentPlan {
  const env = manifest.environments[environmentName];
  const disabled = new Set(env.disabled);
  const storageProvider = options.storageProvider ?? "googleDrive";
  const actions: PlanAction[] = [];

  const databaseNames = new Set(observed.databases.map((entry) => entry.name));
  const bucketNames = new Set(observed.buckets.map((entry) => entry.name));
  const workerNames = new Set(observed.workers.map((entry) => entry.name));
  const workerVersions = new Map(
    observed.workers.map((entry) => [entry.name, entry.version] as const),
  );

  for (const database of env.databases) {
    if (disabled.has(database.id)) {
      actions.push({
        id: database.id,
        type: "database",
        resourceName: database.databaseName,
        action: "skip",
        destructive: false,
        implemented: true,
        reason: "Component is disabled for this environment.",
      });
      continue;
    }
    const exists = databaseNames.has(database.databaseName);
    actions.push({
      id: database.id,
      type: "database",
      resourceName: database.databaseName,
      action: exists ? "reuse" : "create",
      destructive: false,
      implemented: true,
      reason: exists
        ? "Database already exists; it will be reused."
        : "Database will be created.",
    });
  }

  for (const bucket of env.buckets) {
    if (disabled.has(bucket.id)) {
      actions.push({
        id: bucket.id,
        type: "bucket",
        resourceName: bucket.bucketName,
        action: "skip",
        destructive: false,
        implemented: true,
        reason: "Component is disabled for this environment.",
      });
      continue;
    }
    if (bucket.access !== "private") {
      actions.push({
        id: bucket.id,
        type: "bucket",
        resourceName: bucket.bucketName,
        action: "blocked",
        destructive: false,
        implemented: false,
        reason: "Public bucket access policies are not implemented; Kinova requires private media buckets.",
      });
      continue;
    }
    if (storageProvider === "googleDrive") {
      actions.push({
        id: bucket.id,
        type: "bucket",
        resourceName: bucket.bucketName,
        action: "provided",
        destructive: false,
        implemented: true,
        reason: "Google Drive is the storage provider; no R2 bucket is required for this component.",
      });
      continue;
    }
    const exists = bucketNames.has(bucket.bucketName);
    actions.push({
      id: bucket.id,
      type: "bucket",
      resourceName: bucket.bucketName,
      action: exists ? "reuse" : "create",
      destructive: false,
      implemented: true,
      reason: exists
        ? "Bucket already exists; it will be reused."
        : "Private bucket will be created.",
    });
  }

  for (const worker of env.workers) {
    if (disabled.has(worker.id)) {
      actions.push({
        id: worker.id,
        type: "worker",
        resourceName: worker.id,
        action: "skip",
        destructive: false,
        implemented: true,
        reason: "Component is disabled for this environment.",
      });
      continue;
    }
    const exists = workerNames.has(worker.id);
    if (!exists) {
      actions.push({
        id: worker.id,
        type: "worker",
        resourceName: worker.id,
        action: "create",
        destructive: false,
        implemented: true,
        reason: `Worker will be deployed at version ${worker.version}.`,
      });
      continue;
    }
    const observedVersion = workerVersions.get(worker.id);
    const downgrade = isDowngrade(observedVersion, worker.version);
    actions.push({
      id: worker.id,
      type: "worker",
      resourceName: worker.id,
      action: "update",
      destructive: downgrade,
      implemented: true,
      reason: downgrade
        ? `Downgrade from ${observedVersion} to ${worker.version} requires explicit confirmation.`
        : `Worker will be updated to version ${worker.version}.`,
    });
  }

  actions.sort(
    (a, b) => TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.id.localeCompare(b.id),
  );

  const summary: PlanSummary = {
    create: 0,
    update: 0,
    reuse: 0,
    skip: 0,
    provided: 0,
    blocked: 0,
    destructive: 0,
  };
  for (const action of actions) {
    summary[action.action] += 1;
    if (action.destructive) summary.destructive += 1;
  }

  return {
    schemaVersion: 1,
    generator: "kinova-planner/1",
    product: { name: manifest.product.name, version: manifest.product.version },
    environment: environmentName,
    observedSource: observed.source,
    actions,
    summary,
    blocked: summary.blocked > 0,
    requiresConfirmation: summary.destructive > 0,
  };
}
