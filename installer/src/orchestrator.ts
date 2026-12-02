import {
  applyPlan,
  redactError,
  credentialSecret,
  type ApplyResult,
  type CloudflareCredentials,
  type DiagnoseOptions,
  type DiagnosticsReport,
  type Inventory,
  type InventoryOptions,
  type PostDeployOptions,
  type Provisioner,
} from "@kinova/cloudflare";
import {
  emptyObservedState,
  planDeployment,
  isEnvironmentName,
  type DeploymentPlan,
  type EnvironmentName,
  type Manifest,
  type StorageProviderId,
  type ValidationIssue,
} from "@kinova/manifest";
import { checkForUpdates, isWithinRange, type UpdateCheckResult } from "@kinova/update";
import { resolve } from "node:path";
import { REPO_NAME, REPO_OWNER } from "./constants.js";
import { runHealthChecks, type HealthCheckResult } from "./health.js";
import { loadManifest } from "./manifest-loader.js";
import { FileStateStore, type DeploymentRecord } from "./state.js";
import { stateDir } from "./paths.js";

export interface ProviderFacade {
  diagnose(preferredAccountId?: string, options?: DiagnoseOptions): Promise<DiagnosticsReport>;
  discoverAccount(preferredAccountId?: string): Promise<{ id: string; name: string }>;
  inventory(accountId: string, options?: InventoryOptions): Promise<Inventory>;
}

export interface ProviderBundle {
  provider: ProviderFacade;
  provisioner: Provisioner;
}

export type BundleFactory = (
  credentials: CloudflareCredentials,
  manifest: Manifest,
  environmentName: EnvironmentName,
) => ProviderBundle;

export interface StorageSecrets {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export interface CloudflareContext {
  credentials?: CloudflareCredentials;
  selectedAccountId?: string;
  storageSecrets?: StorageSecrets;
  adminToken?: string;
}

// The installer connects Google Drive, so R2 resources are only probed when a
// caller explicitly selects R2. The manifest always declares the media bucket,
// but declaring it must not imply that R2 is in use.
const DEFAULT_STORAGE_PROVIDER: StorageProviderId = "googleDrive";

export interface OrchestratorDeps {
  repoRoot: string;
  manifestPath: string;
  installerVersion: string;
  createDiagnostics: (credentials: CloudflareCredentials) => ProviderFacade;
  createBundle: BundleFactory;
  preferredAccountId?: string;
  storageProvider?: StorageProviderId;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  stateStore?: FileStateStore;
}

export interface ValidationSummary {
  ok: boolean;
  issues: ValidationIssue[];
  installerCompatible: boolean;
  compatibleInstaller: { min: string; maxExclusive?: string };
}

export interface PlanResult {
  validation: ValidationSummary;
  plan: DeploymentPlan | null;
  error?: string;
}

export interface DeployFailure {
  code:
    | "validation-failed"
    | "confirmation-required"
    | "credentials-required"
    | "plan-blocked"
    | "confirmation-required-destructive"
    | "action-failed"
    | "deployment-error";
  message: string;
  actionId?: string;
}

export interface DeployOutcome {
  ok: boolean;
  status: "deployed" | "degraded" | "failed";
  validation: ValidationSummary;
  plan?: DeploymentPlan;
  apply?: ApplyResult;
  health: HealthCheckResult[];
  workerUrl?: string;
  failure?: DeployFailure;
}

function firstError(issues: ValidationIssue[]): string {
  return issues.find((issue) => issue.severity === "error")?.message ?? "The manifest is invalid.";
}

export class SetupOrchestrator {
  readonly #deps: OrchestratorDeps;
  readonly #state: FileStateStore;
  readonly #preferredAccountId: string | undefined;
  readonly #storageProvider: StorageProviderId;

  constructor(deps: OrchestratorDeps) {
    this.#deps = deps;
    this.#preferredAccountId = deps.preferredAccountId?.trim() || undefined;
    this.#storageProvider = deps.storageProvider ?? DEFAULT_STORAGE_PROVIDER;
    this.#state = deps.stateStore ?? new FileStateStore(stateDir(deps.repoRoot));
  }

  #usesR2(): boolean {
    return this.#storageProvider === "r2";
  }

  #redact(error: unknown, credentials: CloudflareCredentials | undefined): string {
    return redactError(error, credentialSecret(credentials));
  }

  async #load(): Promise<{
    manifest?: Manifest;
    validation: ValidationSummary;
    readError?: string;
  }> {
    const loaded = await loadManifest(this.#deps.manifestPath);
    const issues = [...loaded.issues];
    let installerCompatible = true;
    let compatibleInstaller: { min: string; maxExclusive?: string } = { min: "0.0.0" };

    if (loaded.manifest) {
      compatibleInstaller = loaded.manifest.compatibleInstaller;
      try {
        installerCompatible = isWithinRange(
          this.#deps.installerVersion,
          compatibleInstaller.min,
          compatibleInstaller.maxExclusive,
        );
      } catch {
        installerCompatible = false;
      }
      if (!installerCompatible) {
        issues.push({
          severity: "error",
          code: "installer-incompatible",
          path: "compatibleInstaller",
          message:
            `Installer ${this.#deps.installerVersion} is outside the supported range ` +
            `${compatibleInstaller.min}${compatibleInstaller.maxExclusive ? ` to <${compatibleInstaller.maxExclusive}` : "+"}.`,
        });
      }
    }

    if (loaded.readError) {
      issues.push({
        severity: "error",
        code: "manifest-read",
        path: "(file)",
        message: loaded.readError,
      });
    }

    return {
      ...(loaded.manifest ? { manifest: loaded.manifest } : {}),
      validation: {
        ok: loaded.ok && installerCompatible && !loaded.readError,
        issues,
        installerCompatible,
        compatibleInstaller,
      },
      ...(loaded.readError ? { readError: loaded.readError } : {}),
    };
  }

  async validateCloudflare(credentials: CloudflareCredentials): Promise<DiagnosticsReport> {
    const loaded = await this.#load();
    return this.#deps
      .createDiagnostics(credentials)
      .diagnose(this.#preferredAccountId, {
        checkR2: this.#usesR2(),
      });
  }

  async plan(
    environmentName: EnvironmentName,
    context: CloudflareContext = {},
  ): Promise<PlanResult> {
    const loaded = await this.#load();
    if (!loaded.validation.ok || !loaded.manifest) {
      return { validation: loaded.validation, plan: null };
    }

    let observed = emptyObservedState();
    if (context.credentials) {
      try {
        const bundle = this.#deps.createBundle(context.credentials, loaded.manifest, environmentName);
        const account = await bundle.provider.discoverAccount(
          context.selectedAccountId ?? this.#preferredAccountId,
        );
        const inventory = await bundle.provider.inventory(account.id, {
          buckets: this.#usesR2(),
        });
        observed = {
          databases: inventory.databases,
          buckets: inventory.buckets,
          workers: inventory.workers,
          source: "cloudflare",
        };
      } catch (error) {
        return {
          validation: loaded.validation,
          plan: null,
          error: this.#redact(error, context.credentials),
        };
      }
    }

    return {
      validation: loaded.validation,
      plan: planDeployment(loaded.manifest, environmentName, observed, {
        storageProvider: this.#storageProvider,
      }),
    };
  }

  async deploy(
    environmentName: EnvironmentName,
    options: { confirmation: string; confirmDestructive: boolean },
    context: CloudflareContext = {},
  ): Promise<DeployOutcome> {
    const loaded = await this.#load();
    const base = { validation: loaded.validation, health: [] as HealthCheckResult[] };

    if (!loaded.validation.ok || !loaded.manifest) {
      return {
        ...base,
        ok: false,
        status: "failed",
        failure: { code: "validation-failed", message: firstError(loaded.validation.issues) },
      };
    }

    if (options.confirmation !== "DEPLOY") {
      return {
        ...base,
        ok: false,
        status: "failed",
        failure: {
          code: "confirmation-required",
          message: 'Explicit confirmation is required. Submit confirmation "DEPLOY".',
        },
      };
    }

    if (!context.credentials) {
      return {
        ...base,
        ok: false,
        status: "failed",
        failure: {
          code: "credentials-required",
          message: "Validate Cloudflare credentials before deploying.",
        },
      };
    }

    const manifest = loaded.manifest;
    try {
      const bundle = this.#deps.createBundle(context.credentials, manifest, environmentName);
      const account = await bundle.provider.discoverAccount(
        context.selectedAccountId ?? this.#preferredAccountId,
      );
      const inventory = await bundle.provider.inventory(account.id, {
        buckets: this.#usesR2(),
      });
      const plan = planDeployment(
        manifest,
        environmentName,
        {
          databases: inventory.databases,
          buckets: inventory.buckets,
          workers: inventory.workers,
          source: "cloudflare",
        },
        { storageProvider: this.#storageProvider },
      );

      if (plan.blocked) {
        return {
          ...base,
          plan,
          ok: false,
          status: "failed",
          failure: {
            code: "plan-blocked",
            message: "The deployment plan contains blocked actions.",
          },
        };
      }

      const applyResult = await applyPlan(plan, bundle.provisioner, {
        accountId: account.id,
        confirmDestructive: options.confirmDestructive,
        postDeploy: this.#postDeploy(manifest, environmentName, context),
      });

      if (!applyResult.ok) {
        return {
          ...base,
          plan,
          apply: applyResult,
          ok: false,
          status: "failed",
          ...(applyResult.failure ? { failure: applyResult.failure } : {}),
        };
      }

      const environment = manifest.environments[environmentName];
      const health = await runHealthChecks(
        applyResult.workerUrl,
        environment.healthChecks,
        this.#deps.fetchImpl ?? fetch,
      );
      const status = health.length > 0 && health.every((check) => check.ok) ? "deployed" : "degraded";

      const record: DeploymentRecord = {
        environment: environmentName,
        productVersion: manifest.product.version,
        installedVersion: this.#deps.installerVersion,
        deployedAt: (this.#deps.now ?? (() => new Date()))().toISOString(),
        accountId: account.id,
        ...(applyResult.workerUrl ? { workerUrl: applyResult.workerUrl } : {}),
        applied: applyResult.applied.map((action) => ({
          id: action.id,
          type: action.type,
          action: action.action,
          status: action.status,
        })),
        health,
        status,
      };
      await this.#state.write(record);

      return {
        ...base,
        plan,
        apply: applyResult,
        health,
        ok: status === "deployed",
        status,
        ...(applyResult.workerUrl ? { workerUrl: applyResult.workerUrl } : {}),
      };
    } catch (error) {
      return {
        ...base,
        ok: false,
        status: "failed",
        failure: {
          code: "deployment-error",
          message: this.#redact(error, context.credentials),
        },
      };
    }
  }

  #postDeploy(
    manifest: Manifest,
    environmentName: EnvironmentName,
    context: CloudflareContext,
  ): PostDeployOptions | undefined {
    const environment = manifest.environments[environmentName];
    const worker = environment.workers[0];
    if (!worker || environment.disabled.includes(worker.id)) return undefined;

    const secrets: Record<string, string> = {};
    if (context.adminToken) secrets["KINOVA_ADMIN_TOKEN"] = context.adminToken;
    if (context.storageSecrets) {
      secrets["GOOGLE_CLIENT_ID"] = context.storageSecrets.clientId;
      secrets["GOOGLE_CLIENT_SECRET"] = context.storageSecrets.clientSecret;
      secrets["GOOGLE_REFRESH_TOKEN"] = context.storageSecrets.refreshToken;
    }

    const database = environment.databases.find(
      (entry) => !environment.disabled.includes(entry.id),
    );
    return {
      workerId: worker.id,
      secrets,
      ...(database
        ? {
            migrations: {
              databaseName: database.databaseName,
              directory: resolve(this.#deps.repoRoot, database.migrationsDir),
            },
          }
        : {}),
    };
  }

  async lastDeployment(): Promise<DeploymentRecord | null> {
    return this.#state.read();
  }

  async updateCheck(installedVersion?: string): Promise<UpdateCheckResult> {
    const loaded = await this.#load();
    const record = await this.#state.read();
    const version =
      installedVersion ?? record?.installedVersion ?? loaded.manifest?.product.version ?? "0.1.0";
    return checkForUpdates({
      owner: REPO_OWNER,
      repo: REPO_NAME,
      installedVersion: version,
      allowPrerelease: false,
      ...(this.#deps.fetchImpl ? { fetchImpl: this.#deps.fetchImpl } : {}),
      ...(this.#deps.now ? { now: this.#deps.now } : {}),
    });
  }
}

export { isEnvironmentName };
