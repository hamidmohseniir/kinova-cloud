import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "./api";
import {
  canApplyPlan,
  isDeployConfirmation,
  planHeadline,
  progressPercent,
  STEPS,
  type StepId,
} from "./lib/flow";
import { validateAdministrator, validateTokenInput, type AdministratorForm } from "./lib/validation";
import type {
  DeployOutcome,
  DiagnosticsReport,
  EnvironmentCheck,
  EnvironmentName,
  HealthCheckResult,
  PlanResult,
  UpdateCheckResult,
  ValidationIssue,
} from "./types";

function messageOf(error: unknown): string {
  if (error instanceof ApiError) return `${error.message} (HTTP ${error.status})`;
  return error instanceof Error ? error.message : String(error);
}

function StatusBadge({ ok, children }: { ok: boolean; children: string }) {
  return <span className={`badge ${ok ? "badge-ok" : "badge-bad"}`}>{children}</span>;
}

function IssueList({ issues }: { issues: ValidationIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <ul className="issue-list">
      {issues.map((issue, index) => (
        <li key={`${issue.code}-${index}`} className={issue.severity === "error" ? "issue-error" : "issue-warning"}>
          <strong>{issue.severity === "error" ? "Error" : "Warning"}</strong> {issue.path}: {issue.message}
        </li>
      ))}
    </ul>
  );
}

function HealthTable({ results }: { results: HealthCheckResult[] }) {
  if (results.length === 0) {
    return <p className="muted">No health checks were declared for this environment.</p>;
  }
  return (
    <table>
      <thead>
        <tr>
          <th>Component</th>
          <th>Path</th>
          <th>Expected</th>
          <th>Observed</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        {results.map((result) => (
          <tr key={`${result.component}-${result.path}`}>
            <td>{result.component}</td>
            <td>{result.path}</td>
            <td>{result.expectedStatus}</td>
            <td>{result.status ?? "no response"}</td>
            <td>
              <StatusBadge ok={result.ok}>{result.ok ? "ok" : "failed"}</StatusBadge>
              {result.error ? <div className="cell-note">{result.error}</div> : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function DiagnosticsPanel({ report }: { report: DiagnosticsReport }) {
  return (
    <div className="diagnostics">
      <p>
        Token status: <StatusBadge ok={report.tokenValid}>{report.tokenStatus}</StatusBadge>
      </p>
      {report.accounts.length === 0 ? (
        <p className="callout callout-error">
          This token cannot access any Cloudflare account. Create a scoped token with access to exactly one
          account.
        </p>
      ) : null}
      {report.accounts.map((account) => (
        <div key={account.account.id} className="account-card">
          <div>
            <strong>{account.account.name}</strong>
            <div className="muted mono">{account.account.id}</div>
          </div>
          <ul className="permission-list">
            {account.permissions.map((permission) => (
              <li key={permission.scope}>
                <StatusBadge ok={permission.ok}>{permission.ok ? "granted" : "missing"}</StatusBadge>{" "}
                <span className="mono">{permission.scope}</span>
                {permission.ok ? null : <div className="cell-note">{permission.message}</div>}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {report.problems.length > 0 ? (
        <ul className="issue-list">
          {report.problems.map((problem, index) => (
            <li key={index} className="issue-error">
              {problem}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const ENVIRONMENT_OPTIONS: { id: EnvironmentName; label: string; description: string }[] = [
  {
    id: "development",
    label: "Development",
    description: "Names are suffixed with -dev. Best for a first trial deployment.",
  },
  {
    id: "staging",
    label: "Staging",
    description: "Names are suffixed with -staging. Verify releases before production.",
  },
  {
    id: "production",
    label: "Production",
    description: "The family's real installation. Uses kinova-core and kinova-media.",
  },
];

export function App() {
  const [step, setStep] = useState<StepId>("environment");
  const [bootError, setBootError] = useState<string | null>(null);
  const [checks, setChecks] = useState<EnvironmentCheck[] | null>(null);
  const [checking, setChecking] = useState(true);

  const [environment, setEnvironment] = useState<EnvironmentName>("development");
  const [token, setToken] = useState("");
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [validating, setValidating] = useState(false);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsReport | null>(null);

  const [admin, setAdmin] = useState<AdministratorForm>({
    email: "",
    name: "",
    password: "",
    confirmPassword: "",
  });
  const [adminErrors, setAdminErrors] = useState<ReturnType<typeof validateAdministrator>["errors"]>({});
  const [adminVerified, setAdminVerified] = useState(false);

  const [planResult, setPlanResult] = useState<PlanResult | null>(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);

  const [confirmation, setConfirmation] = useState("");
  const [confirmDestructive, setConfirmDestructive] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [deployError, setDeployError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<DeployOutcome | null>(null);

  const [updateState, setUpdateState] = useState<{
    loading: boolean;
    result?: UpdateCheckResult;
    error?: string;
  }>({ loading: false });

  const loadEnvironment = useCallback(async () => {
    setChecking(true);
    setBootError(null);
    try {
      await api.ensureSession();
      const result = await api.environment();
      setChecks(result.checks);
    } catch (error) {
      setBootError(messageOf(error));
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void loadEnvironment();
  }, [loadEnvironment]);

  const loadPlan = useCallback(async () => {
    setPlanLoading(true);
    setPlanError(null);
    try {
      const result = await api.plan(environment);
      setPlanResult(result);
    } catch (error) {
      setPlanError(messageOf(error));
    } finally {
      setPlanLoading(false);
    }
  }, [environment]);

  const handleValidateToken = async (): Promise<void> => {
    const inputError = validateTokenInput(token);
    if (inputError) {
      setTokenError(inputError);
      return;
    }
    setTokenError(null);
    setDiagnostics(null);
    setValidating(true);
    try {
      const report = await api.validateCloudflare(token.trim());
      setDiagnostics(report);
      if (report.tokenValid && report.accounts.length === 1) {
        setToken("");
      }
    } catch (error) {
      setTokenError(messageOf(error));
    } finally {
      setValidating(false);
    }
  };

  const handleAdminContinue = (): void => {
    const validation = validateAdministrator(admin);
    setAdminErrors(validation.errors);
    setAdminVerified(validation.ok);
    if (!validation.ok) return;
    setStep("review");
    void loadPlan();
  };

  const handleDeploy = async (): Promise<void> => {
    if (!isDeployConfirmation(confirmation)) return;
    setDeploying(true);
    setDeployError(null);
    try {
      const result = await api.deploy(environment, confirmDestructive);
      setOutcome(result);
      if (result.failure) {
        setDeployError(`${result.failure.code}: ${result.failure.message}`);
      } else {
        setStep("result");
      }
    } catch (error) {
      setDeployError(messageOf(error));
    } finally {
      setDeploying(false);
    }
  };

  const handleUpdateCheck = async (): Promise<void> => {
    setUpdateState({ loading: true });
    try {
      const result = await api.updateCheck();
      setUpdateState({ loading: false, result });
    } catch (error) {
      setUpdateState({ loading: false, error: messageOf(error) });
    }
  };

  const resetAll = (): void => {
    setStep("environment");
    setToken("");
    setDiagnostics(null);
    setAdmin({ email: "", name: "", password: "", confirmPassword: "" });
    setAdminErrors({});
    setAdminVerified(false);
    setPlanResult(null);
    setPlanError(null);
    setConfirmation("");
    setConfirmDestructive(false);
    setOutcome(null);
    setDeployError(null);
    setUpdateState({ loading: false });
    void loadEnvironment();
  };

  const requiredOk = checks !== null && checks.every((check) => check.ok || !check.required);
  const accountReady = diagnostics !== null && diagnostics.tokenValid && diagnostics.accounts.length === 1;
  const plan = planResult?.plan ?? null;
  const activeStep = STEPS.find((entry) => entry.id === step) ?? STEPS[0]!;

  if (bootError) {
    return (
      <div className="boot-error">
        <div className="card">
          <h1>Kinova Setup</h1>
          <p className="callout callout-error">{bootError}</p>
          <p className="muted">
            Confirm the installer process is still running and that you opened the URL printed in your
            terminal. The setup server only accepts loopback connections.
          </p>
          <button type="button" className="button primary" onClick={() => void loadEnvironment()}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">K</div>
          <div>
            <div className="brand-name">Kinova</div>
            <div className="brand-sub">Private family platform</div>
          </div>
        </div>
        <ol className="steps">
          {STEPS.map((entry, index) => {
            const current = entry.id === step;
            const done = STEPS.findIndex((item) => item.id === step) > index;
            return (
              <li key={entry.id} className={current ? "current" : done ? "done" : ""}>
                <span className="step-index">{done ? "✓" : index + 1}</span>
                <span>
                  <span className="step-title">{entry.title}</span>
                  {current ? <span className="step-summary">{entry.summary}</span> : null}
                </span>
              </li>
            );
          })}
        </ol>
        <div className="progress">
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${progressPercent(step)}%` }} />
          </div>
          <span className="muted small">Step {STEPS.findIndex((entry) => entry.id === step) + 1} of {STEPS.length}</span>
        </div>
        <p className="sidebar-note">
          Local-only setup server on 127.0.0.1. Cloudflare credentials stay in this process and are never
          written to browser storage.
        </p>
      </aside>

      <main className="main">
        <header className="page-head">
          <div>
            <p className="eyebrow">Bootstrap installer — phase 1</p>
            <h1>{activeStep.title}</h1>
            <p className="muted">{activeStep.summary}</p>
          </div>
        </header>

        {step === "environment" ? (
          <section className="card">
            <h2>Local prerequisites</h2>
            <p className="muted">
              These checks run on this machine. The graphical installer requires Node.js 24, npm, a valid
              deployment manifest, and the core worker sources.
            </p>
            {checking ? <p className="loading">Checking environment…</p> : null}
            {checks ? (
              <ul className="check-list">
                {checks.map((check) => (
                  <li key={check.id}>
                    <StatusBadge ok={check.ok}>{check.ok ? "pass" : check.required ? "fail" : "warn"}</StatusBadge>
                    <div>
                      <strong>{check.label}</strong>
                      <div className="muted mono small">{check.detail}</div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="actions">
              <button type="button" className="button" onClick={() => void loadEnvironment()} disabled={checking}>
                Re-check
              </button>
              <button type="button" className="button primary" disabled={!requiredOk} onClick={() => setStep("cloudflare")}>
                Continue
              </button>
            </div>
            {!requiredOk && checks ? (
              <p className="callout callout-warning">
                Fix the failing required checks, then run Re-check. The optional UI check only affects the
                browser interface.
              </p>
            ) : null}
          </section>
        ) : null}

        {step === "cloudflare" ? (
          <section className="card">
            <h2>Cloudflare connection</h2>
            <p className="muted">
              Use a scoped, revocable API token. This phase requires a token that can access exactly one
              account and has read access to Workers Scripts, D1, and R2. The Global API Key is not accepted.
            </p>
            <label className="field">
              <span>Cloudflare API token</span>
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={token}
                placeholder="Paste a scoped API token"
                onChange={(event) => setToken(event.target.value)}
              />
            </label>
            {tokenError ? <p className="callout callout-error">{tokenError}</p> : null}
            <div className="actions">
              <button type="button" className="button" onClick={() => void handleValidateToken()} disabled={validating}>
                {validating ? "Validating…" : "Validate token"}
              </button>
            </div>

            {diagnostics ? <DiagnosticsPanel report={diagnostics} /> : null}
            {diagnostics && accountReady ? (
              <p className="callout callout-ok">
                The token is valid and its permissions were checked against the live Cloudflare API. Continue
                to configure the initial administrator.
              </p>
            ) : null}
            {diagnostics && diagnostics.tokenValid && diagnostics.accounts.length > 1 ? (
              <p className="callout callout-warning">
                This token can access multiple accounts. This phase supports tokens scoped to exactly one
                account; create a narrower token to continue.
              </p>
            ) : null}

            <h3>Target environment</h3>
            <div className="choice-grid">
              {ENVIRONMENT_OPTIONS.map((option) => (
                <label key={option.id} className={`choice ${environment === option.id ? "selected" : ""}`}>
                  <input
                    type="radio"
                    name="environment"
                    value={option.id}
                    checked={environment === option.id}
                    onChange={() => setEnvironment(option.id)}
                  />
                  <span>
                    <strong>{option.label}</strong>
                    <span className="muted small">{option.description}</span>
                  </span>
                </label>
              ))}
            </div>

            <div className="actions">
              <button type="button" className="button" onClick={() => setStep("environment")}>
                Back
              </button>
              <button
                type="button"
                className="button primary"
                disabled={!accountReady}
                onClick={() => setStep("administrator")}
              >
                Continue
              </button>
            </div>
          </section>
        ) : null}

        {step === "administrator" ? (
          <section className="card">
            <h2>Initial administrator</h2>
            <p className="muted">
              These values are validated in this browser tab only. Administrator provisioning is planned for a
              later phase, so this installer does not create the account or store the password.
            </p>
            <div className="field-grid">
              <label className="field">
                <span>Email address</span>
                <input
                  type="email"
                  autoComplete="off"
                  value={admin.email}
                  onChange={(event) => setAdmin({ ...admin, email: event.target.value })}
                />
                {adminErrors.email ? <span className="field-error">{adminErrors.email}</span> : null}
              </label>
              <label className="field">
                <span>Full name</span>
                <input
                  type="text"
                  autoComplete="off"
                  value={admin.name}
                  onChange={(event) => setAdmin({ ...admin, name: event.target.value })}
                />
                {adminErrors.name ? <span className="field-error">{adminErrors.name}</span> : null}
              </label>
              <label className="field">
                <span>Password (at least 12 characters)</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={admin.password}
                  onChange={(event) => setAdmin({ ...admin, password: event.target.value })}
                />
                {adminErrors.password ? <span className="field-error">{adminErrors.password}</span> : null}
              </label>
              <label className="field">
                <span>Confirm password</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={admin.confirmPassword}
                  onChange={(event) => setAdmin({ ...admin, confirmPassword: event.target.value })}
                />
                {adminErrors.confirmPassword ? (
                  <span className="field-error">{adminErrors.confirmPassword}</span>
                ) : null}
              </label>
            </div>
            {adminVerified ? (
              <p className="callout callout-ok">
                Local validation passed. The account has not been created; the deployment review is next.
              </p>
            ) : null}
            <div className="actions">
              <button type="button" className="button" onClick={() => setStep("cloudflare")}>
                Back
              </button>
              <button type="button" className="button primary" onClick={handleAdminContinue}>
                Validate and review
              </button>
            </div>
          </section>
        ) : null}

        {step === "review" ? (
          <section className="card">
            <h2>Deployment plan</h2>
            <p className="muted">
              The plan is computed from the manifest and live account inventory. Repeated planning against
              unchanged configuration produces the same logical plan.
            </p>
            {planLoading ? <p className="loading">Computing plan…</p> : null}
            {planError ? (
              <div className="error-box">
                <p>{planError}</p>
                <button type="button" className="button" onClick={() => void loadPlan()}>
                  Retry plan
                </button>
              </div>
            ) : null}
            {planResult ? (
              <>
                <p>
                  Manifest:{" "}
                  <StatusBadge ok={planResult.validation.ok}>
                    {planResult.validation.ok ? "valid" : "invalid"}
                  </StatusBadge>{" "}
                  {planResult.plan ? <span className="muted">· {planHeadline(planResult.plan)}</span> : null}
                </p>
                <IssueList issues={planResult.validation.issues} />
                {planResult.error ? <p className="callout callout-error">{planResult.error}</p> : null}
                {plan ? (
                  <>
                    <p className="muted small">
                      Environment: <span className="mono">{plan.environment}</span> · observed state:{" "}
                      <span className="mono">{plan.observedSource}</span>
                    </p>
                    <table>
                      <thead>
                        <tr>
                          <th>Action</th>
                          <th>Resource</th>
                          <th>Name</th>
                          <th>Details</th>
                        </tr>
                      </thead>
                      <tbody>
                        {plan.actions.map((action) => (
                          <tr key={`${action.type}-${action.id}`}>
                            <td>
                              <span className={`pill pill-${action.action}`}>{action.action}</span>
                              {action.destructive ? <span className="pill pill-destructive">destructive</span> : null}
                              {action.implemented ? null : <span className="pill pill-blocked">not implemented</span>}
                            </td>
                            <td className="mono">{action.id}</td>
                            <td className="mono">{action.resourceName}</td>
                            <td>{action.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {plan.blocked ? (
                      <p className="callout callout-error">
                        This plan is blocked and cannot be applied. Resolve the blocked actions first.
                      </p>
                    ) : null}
                    {plan.requiresConfirmation ? (
                      <label className="checkbox">
                        <input
                          type="checkbox"
                          checked={confirmDestructive}
                          onChange={(event) => setConfirmDestructive(event.target.checked)}
                        />
                        <span>
                          I understand this plan contains destructive changes ({plan.summary.destructive}) and
                          want to review the confirmation step.
                        </span>
                      </label>
                    ) : null}
                  </>
                ) : null}
              </>
            ) : null}
            <div className="actions">
              <button type="button" className="button" onClick={() => setStep("administrator")}>
                Back
              </button>
              <button
                type="button"
                className="button primary"
                disabled={
                  !canApplyPlan(plan) ||
                  planLoading ||
                  planResult?.validation.ok !== true ||
                  (plan?.requiresConfirmation === true && !confirmDestructive)
                }
                onClick={() => setStep("deploy")}
              >
                Continue to confirmation
              </button>
            </div>
          </section>
        ) : null}

        {step === "deploy" ? (
          <section className="card">
            <h2>Confirm deployment</h2>
            <p className="muted">
              Applying the plan creates or updates real Cloudflare resources in the selected account and
              deploys the core API worker with Wrangler, then runs health checks against the deployed URL.
            </p>
            {plan ? (
              <div className="summary-grid">
                <div>
                  <div className="muted small">Environment</div>
                  <div className="mono">{plan.environment}</div>
                </div>
                <div>
                  <div className="muted small">Product version</div>
                  <div className="mono">{plan.product.version}</div>
                </div>
                <div>
                  <div className="muted small">Plan</div>
                  <div>{planHeadline(plan)}</div>
                </div>
              </div>
            ) : null}
            <label className="field">
              <span>
                Type <span className="mono">DEPLOY</span> to confirm
              </span>
              <input
                type="text"
                value={confirmation}
                autoComplete="off"
                onChange={(event) => setConfirmation(event.target.value)}
              />
            </label>
            {plan?.requiresConfirmation ? (
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={confirmDestructive}
                  onChange={(event) => setConfirmDestructive(event.target.checked)}
                />
                <span>Confirm the destructive changes flagged in the plan.</span>
              </label>
            ) : null}
            {deployError ? (
              <div className="error-box">
                <p>{deployError}</p>
                <p className="muted small">
                  Check the token permissions and the terminal output. Nothing is reported as deployed until
                  the real operation succeeds.
                </p>
              </div>
            ) : null}
            <div className="actions">
              <button type="button" className="button" onClick={() => setStep("review")} disabled={deploying}>
                Back
              </button>
              <button
                type="button"
                className="button primary"
                disabled={!isDeployConfirmation(confirmation) || deploying}
                onClick={() => void handleDeploy()}
              >
                {deploying ? "Deploying…" : deployError ? "Retry deployment" : "Deploy Kinova"}
              </button>
            </div>
          </section>
        ) : null}

        {step === "result" && outcome ? (
          <section className="card">
            <h2>Deployment result</h2>
            <p>
              Status: <StatusBadge ok={outcome.status === "deployed"}>{outcome.status}</StatusBadge>
            </p>
            {outcome.status === "degraded" ? (
              <p className="callout callout-warning">
                Infrastructure actions succeeded, but one or more health checks did not return the expected
                status. The installation is recorded as degraded.
              </p>
            ) : null}
            {outcome.workerUrl ? (
              <p>
                Worker URL: <span className="mono">{outcome.workerUrl}</span>
              </p>
            ) : (
              <p className="callout callout-warning">
                Wrangler did not report a workers.dev URL. Confirm the worker route in the Cloudflare
                dashboard and run the health checks again from a later phase.
              </p>
            )}

            <h3>Applied actions</h3>
            <table>
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Type</th>
                  <th>Resource</th>
                </tr>
              </thead>
              <tbody>
                {(outcome.apply?.applied ?? []).map((action) => (
                  <tr key={`${action.type}-${action.id}`}>
                    <td>{action.status}</td>
                    <td className="mono">{action.type}</td>
                    <td className="mono">{action.id}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <h3>Health checks</h3>
            <HealthTable results={outcome.health} />

            <h3>Update status</h3>
            <p className="muted small">
              The update checker is read-only in this phase. The trusted update executor is designed but not
              implemented, so the dashboard cannot apply updates yet.
            </p>
            <button
              type="button"
              className="button"
              onClick={() => void handleUpdateCheck()}
              disabled={updateState.loading}
            >
              {updateState.loading ? "Checking GitHub Releases…" : "Check for updates"}
            </button>
            {updateState.error ? <p className="callout callout-error">{updateState.error}</p> : null}
            {updateState.result ? (
              <div className="update-result">
                <p>
                  Installed <span className="mono">{updateState.result.installedVersion}</span> · Latest{" "}
                  <span className="mono">{updateState.result.latest?.version ?? "none"}</span> ·{" "}
                  <StatusBadge ok={updateState.result.compatibility.status === "up-to-date"}>
                    {updateState.result.compatibility.status}
                  </StatusBadge>
                </p>
                <ul className="issue-list">
                  {updateState.result.compatibility.reasons.map((reason, index) => (
                    <li key={index}>{reason}</li>
                  ))}
                </ul>
                {updateState.result.error ? (
                  <p className="callout callout-warning">
                    {updateState.result.error.code}: {updateState.result.error.message}
                  </p>
                ) : null}
              </div>
            ) : null}

            <h3>What this phase did not do</h3>
            <ul className="plain-list">
              <li>The administrator account was validated locally but not created.</li>
              <li>Migrations were not applied beyond the empty schema version declared in the manifest.</li>
              <li>No secrets were uploaded to Cloudflare.</li>
              <li>Installer cleanup is deferred until the update executor exists.</li>
            </ul>
            {outcome.note ? <p className="muted small">{outcome.note}</p> : null}

            <div className="actions">
              <button type="button" className="button primary" onClick={resetAll}>
                Start another setup
              </button>
            </div>
          </section>
        ) : null}
      </main>
    </div>
  );
}
