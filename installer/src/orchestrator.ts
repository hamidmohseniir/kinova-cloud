import {
  applyPlan,
  CloudflareApi,
  CloudflareProvider,
  CloudflareProvisioner,
  WranglerWorkerDeployer,
  redactError,
  type ApplyResult,
  type DiagnosticsReport,
  type Inventory,
  type Provisioner,
} from "@kinova/cloudflare";
import {
  emptyObservedState,
  planDeployment,
  isEnvironmentName,
  type DeploymentPlan,
  type EnvironmentName,
  type Manifest,
  type ValidationIssue,
} from "@kinova/manifest";
import { checkForUpdates, isWithinRange, type UpdateCheckResult } from "@kinova/update";
import { REPO_NAME, REPO_OWNER } from "./constants.js";
import { runHealthChecks, type HealthCheckResult } from "./health.js";
import { loadManifest } from "./manifest-loader.js";
import { FileStateStore, type DeploymentRecord } from "./state.js";
import { stateDir } from "./paths.js";

export interface ProviderFacade {
  diagnose(): Promise<DiagnosticsReport>;
  discoverAccount(preferredAccountId?: string): Promise<{ id: string; name: string }>;
  inventory(accountId: string): Promise<Inventory>;
}

export interface ProviderBundle {
  provider: ProviderFacade;
  provisioner: Provisioner;
}

export type BundleFactory = (
  token: string,
  manifest: Manifest,
  environmentName: EnvironmentName,
) => ProviderBundle;

export interface OrchestratorDeps {
  repoRoot: string;
  manifestPath: string;
  installerVersion: string;
  createDiagnostics: (token: string) => ProviderFacade;
  createBundle: BundleFactory;
  preferredAccountId?: string;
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
    | "token-required"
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
  #token: string | undefined;
  #accountId: string | undefined;

  constructor(deps: OrchestratorDeps) {
    this.#deps = deps;
    this.#accountId = deps.preferredAccountId?.trim() || undefined;
    this.#state = deps.stateStore ?? new FileStateStore(stateDir(deps.repoRoot));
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

  async validateCloudflare(token: string): Promise<DiagnosticsReport> {
    const report = await this.#deps.createDiagnostics(token).diagnose();
    if (report.tokenValid) {
      this.#token = token;
      if (!this.#accountId && report.accounts.length === 1) {
        this.#accountId = report.accounts[0]!.account.id;
      }
    }
    return report;
  }

  hasToken(): boolean {
    return this.#token !== undefined;
  }

  async plan(environmentName: EnvironmentName): Promise<PlanResult> {
    const loaded = await this.#load();
    if (!loaded.validation.ok || !loaded.manifest) {
      return { validation: loaded.validation, plan: null };
    }

    let observed = emptyObservedState();
    if (this.#token) {
      try {
        const bundle = this.#deps.createBundle(this.#token, loaded.manifest, environmentName);
        const account = await bundle.provider.discoverAccount(this.#accountId);
        const inventory = await bundle.provider.inventory(account.id);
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
          error: redactError(error, this.#token),
        };
      }
    }

    return {
      validation: loaded.validation,
      plan: planDeployment(loaded.manifest, environmentName, observed),
    };
  }

  async deploy(
    environmentName: EnvironmentName,
    options: { confirmation: string; confirmDestructive: boolean },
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

    if (!this.#token) {
      return {
        ...base,
        ok: false,
        status: "failed",
        failure: {
          code: "token-required",
          message: "Validate a Cloudflare API token before deploying.",
        },
      };
    }

    const manifest = loaded.manifest;
    try {
      const bundle = this.#deps.createBundle(this.#token, manifest, environmentName);
      const account = await bundle.provider.discoverAccount(this.#accountId);
      const inventory = await bundle.provider.inventory(account.id);
      const plan = planDeployment(manifest, environmentName, {
        databases: inventory.databases,
        buckets: inventory.buckets,
        workers: inventory.workers,
        source: "cloudflare",
      });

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
          message: redactError(error, this.#token),
        },
      };
    }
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
