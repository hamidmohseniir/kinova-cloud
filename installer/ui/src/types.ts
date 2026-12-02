export type EnvironmentName = "development" | "staging" | "production";

export interface EnvironmentCheck {
  id: string;
  label: string;
  ok: boolean;
  required: boolean;
  detail: string;
}

export interface PermissionCheck {
  scope: string;
  ok: boolean;
  message: string;
}

export interface AccountDiagnostics {
  account: { id: string; name: string };
  permissions: PermissionCheck[];
}

export type AuthMode = "apiToken" | "globalApiKey";

export interface CloudflareIdentity {
  id: string;
  email?: string;
}

export interface DiagnosticsReport {
  authMode: AuthMode;
  credentialsValid: boolean;
  credentialStatus: string;
  identity?: CloudflareIdentity;
  accounts: AccountDiagnostics[];
  selectedAccountId?: string;
  problems: string[];
}

export type CloudflareCredentials =
  | { mode: "apiToken"; token: string }
  | { mode: "globalApiKey"; email: string; apiKey: string };

export interface ValidationIssue {
  severity: "error" | "warning";
  code: string;
  path: string;
  message: string;
}

export interface CompatibilitySummary {
  ok: boolean;
  issues: ValidationIssue[];
  installerCompatible: boolean;
  compatibleInstaller: { min: string; maxExclusive?: string };
}

export interface PlanAction {
  id: string;
  type: "worker" | "database" | "bucket";
  resourceName: string;
  action: "create" | "update" | "reuse" | "skip" | "provided" | "blocked";
  destructive: boolean;
  implemented: boolean;
  reason: string;
}

export interface DeploymentPlan {
  schemaVersion: 1;
  generator: string;
  product: { name: string; version: string };
  environment: EnvironmentName;
  observedSource: "cloudflare" | "local-state" | "empty";
  actions: PlanAction[];
  summary: {
    create: number;
    update: number;
    reuse: number;
    skip: number;
    provided: number;
    blocked: number;
    destructive: number;
  };
  blocked: boolean;
  requiresConfirmation: boolean;
}

export interface PlanResult {
  validation: CompatibilitySummary;
  plan: DeploymentPlan | null;
  error?: string;
  storage?: StorageAudit | null;
}

export interface HealthCheckResult {
  component: string;
  path: string;
  expectedStatus: number;
  status: number | null;
  ok: boolean;
  error?: string;
}

export interface AppliedAction {
  id: string;
  type: string;
  action: string;
  status: "applied" | "reused" | "skipped";
}

export interface PostDeployResult {
  secrets: string[];
  migrations: string[];
}

export interface ApplyResult {
  ok: boolean;
  applied: AppliedAction[];
  workerUrl?: string;
  postDeploy?: PostDeployResult;
  failure?: { code: string; message: string; actionId?: string };
}

export interface DeployFailure {
  code: string;
  message: string;
  actionId?: string;
}

export interface DeployOutcome {
  ok: boolean;
  status: "deployed" | "degraded" | "failed";
  validation: CompatibilitySummary;
  plan?: DeploymentPlan;
  apply?: ApplyResult;
  health: HealthCheckResult[];
  workerUrl?: string;
  failure?: DeployFailure;
  administratorProvisioning?: string;
  note?: string;
  adminToken?: string;
}

export interface DeploymentRecord {
  environment: string;
  productVersion: string;
  installedVersion: string;
  deployedAt: string;
  accountId: string;
  workerUrl?: string;
  applied: AppliedAction[];
  health: HealthCheckResult[];
  status: "deployed" | "degraded";
}

export type QuotaWarningLevel = "ok" | "warning" | "critical" | "full";

export interface StorageQuotaSummary {
  limitBytes: number | null;
  usageBytes: number;
  remainingBytes: number | null;
  usedPercent: number | null;
  warningLevel: QuotaWarningLevel;
}

export interface StorageStatus {
  provider: "googleDrive";
  connected: boolean;
  configured: boolean;
  account: { email?: string; displayName?: string };
  quota: StorageQuotaSummary | null;
  folderId: string | null;
  warnPercent: number;
  criticalPercent: number;
  lastError: { code: string; message: string } | null;
  redirectUri?: string;
}

export interface StorageAudit {
  provider: "googleDrive";
  ok: boolean;
  connected: boolean;
  folderVerified: boolean;
  account: { email?: string; displayName?: string };
  quota: StorageQuotaSummary | null;
  error: string | null;
}

export interface StorageBeginResult {
  authUrl: string;
  redirectUri: string;
}

export interface StorageVerification {
  ok: true;
  bytes: number;
  fileName: string;
}

export interface ReleaseInfo {
  product: string;
  version: string;
  channel: "stable" | "prerelease";
  releasedAt: string | null;
  releaseUrl: string;
  notes: string;
  required: boolean;
  minimumServerVersion?: string;
  minimumClientVersion?: string;
}

export interface UpdateCheckResult {
  ok: boolean;
  checkedAt: string;
  installedVersion: string;
  releasesConsidered: number;
  skippedInvalid: number;
  latest: ReleaseInfo | null;
  compatibility: {
    status: "up-to-date" | "update-available" | "update-required" | "blocked";
    installedVersion: string;
    latestVersion: string | null;
    required: boolean;
    minimumSupportedVersion: string | null;
    reasons: string[];
  };
  error?: { code: string; message: string; status?: number; retryAfterSeconds?: number };
}
