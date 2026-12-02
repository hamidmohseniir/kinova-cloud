import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "./api";
import {
  copy,
  directionOf,
  persistLanguage,
  planActionReason,
  planHeadline,
  readStoredLanguage,
  updateReason,
  type Copy,
  type Language,
} from "./i18n";
import {
  canApplyPlan,
  isDeployConfirmation,
  progressPercent,
  STEP_IDS,
  type StepId,
} from "./lib/flow";
import {
  validateAdministrator,
  validateCredentials,
  type AdministratorForm,
  type CredentialForm,
} from "./lib/validation";
import type {
  AuthMode,
  CloudflareCredentials,
  DeployOutcome,
  DiagnosticsReport,
  EnvironmentCheck,
  EnvironmentName,
  HealthCheckResult,
  PlanResult,
  UpdateCheckResult,
  ValidationIssue,
} from "./types";

const ENVIRONMENTS: EnvironmentName[] = ["development", "staging", "production"];

const HELP_LINKS = {
  dashboard: "https://dash.cloudflare.com/profile/api-tokens",
  keys: "https://developers.cloudflare.com/fundamentals/api/get-started/keys/",
  tokens: "https://developers.cloudflare.com/fundamentals/api/get-started/create-token/",
};

interface RequestFailure {
  status: number | null;
  detail: string;
}

function failureOf(error: unknown): RequestFailure {
  if (error instanceof ApiError) return { status: error.status, detail: error.message };
  return {
    status: null,
    detail: error instanceof Error ? error.message : String(error),
  };
}

function StatusBadge({ ok, children }: { ok: boolean; children: string }) {
  return <span className={`badge ${ok ? "badge-ok" : "badge-bad"}`}>{children}</span>;
}

function TechnicalDetails({ label, text }: { label: string; text?: string }) {
  if (!text) return null;
  return (
    <details className="technical-details">
      <summary>{label}</summary>
      <pre className="mono">{text}</pre>
    </details>
  );
}

function ErrorNotice({
  failure,
  t,
  deploy = false,
}: {
  failure: RequestFailure;
  t: Copy;
  deploy?: boolean;
}) {
  return (
    <div className="error-box">
      <p>
        {failure.status !== null ? t.errors.request(failure.status) : t.errors.generic}
      </p>
      {deploy ? <p className="muted small">{t.deploy.errorIntro}</p> : null}
      <TechnicalDetails label={t.common.technicalDetails} text={failure.detail} />
    </div>
  );
}

function IssueList({
  issues,
  t,
  language,
}: {
  issues: ValidationIssue[];
  t: Copy;
  language: Language;
}) {
  if (issues.length === 0) return null;
  return (
    <ul className="issue-list">
      {issues.map((issue, index) => (
        <li
          key={`${issue.code}-${index}`}
          className={issue.severity === "error" ? "issue-error" : "issue-warning"}
        >
          <strong>{issue.severity === "error" ? t.common.error : t.common.warning}</strong>{" "}
          <span className="mono">{issue.path}</span>
          {language === "fa" ? (
            <TechnicalDetails label={t.common.technicalDetails} text={issue.message} />
          ) : (
            <span> {issue.message}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

function HealthTable({ results, t }: { results: HealthCheckResult[]; t: Copy }) {
  if (results.length === 0) {
    return <p className="muted">{t.result.healthEmpty}</p>;
  }
  return (
    <table>
      <thead>
        <tr>
          <th>{t.result.component}</th>
          <th>{t.result.path}</th>
          <th>{t.result.expected}</th>
          <th>{t.result.observed}</th>
          <th>{t.result.status}</th>
        </tr>
      </thead>
      <tbody>
        {results.map((result) => (
          <tr key={`${result.component}-${result.path}`}>
            <td>{result.component}</td>
            <td className="mono">{result.path}</td>
            <td>{result.expectedStatus}</td>
            <td>{result.status ?? t.common.noResponse}</td>
            <td>
              <StatusBadge ok={result.ok}>
                {result.ok ? t.common.ok : t.common.failed}
              </StatusBadge>
              {result.error ? (
                <TechnicalDetails label={t.common.technicalDetails} text={result.error} />
              ) : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function DiagnosticsPanel({
  report,
  t,
  selectedAccountId,
  selecting,
  onSelectAccount,
  accountError,
}: {
  report: DiagnosticsReport;
  t: Copy;
  selectedAccountId: string | null;
  selecting: boolean;
  onSelectAccount: (accountId: string) => void;
  accountError: RequestFailure | null;
}) {
  const selectable = report.accounts.length > 1;
  return (
    <div className="diagnostics">
      <p>
        {t.cloudflare.authMode}:{" "}
        <span className="mono">{t.cloudflare.modes[report.authMode].title}</span>
      </p>
      <p>
        {t.cloudflare.credentialStatus}:{" "}
        <StatusBadge ok={report.credentialsValid}>
          {t.cloudflare.credentialStatuses[report.credentialStatus] ?? report.credentialStatus}
        </StatusBadge>
      </p>
      {report.identity?.email ? (
        <p>
          {t.cloudflare.signedInAs}: <span className="mono ltr-text">{report.identity.email}</span>
        </p>
      ) : null}
      {report.accounts.length === 0 ? (
        <p className="callout callout-error">{t.cloudflare.noAccounts}</p>
      ) : null}
      {selectable ? (
        <p className="muted small">
          {selectedAccountId ? t.cloudflare.accounts : t.cloudflare.multiAccount}
        </p>
      ) : null}
      {report.accounts.length === 1 ? (
        <p className="muted small">{t.cloudflare.singleAccount}</p>
      ) : null}

      <div className="account-list">
        {report.accounts.map((account) => {
          const selected = account.account.id === selectedAccountId;
          return (
            <div
              key={account.account.id}
              className={`account-card ${selected ? "selected" : ""}`}
            >
              <div className="account-head">
                {selectable ? (
                  <input
                    type="radio"
                    name="cloudflare-account"
                    checked={selected}
                    disabled={selecting}
                    aria-label={`${t.cloudflare.accountSelect}: ${account.account.name}`}
                    onChange={() => onSelectAccount(account.account.id)}
                  />
                ) : null}
                <div>
                  <strong>{account.account.name}</strong>
                  <div className="muted mono ltr-text">{account.account.id}</div>
                </div>
                {selected ? (
                  <StatusBadge ok>{t.cloudflare.accountSelected}</StatusBadge>
                ) : null}
              </div>
              <details className="permission-details">
                <summary>{t.cloudflare.permissions}</summary>
                <ul className="permission-list">
                  {account.permissions.map((permission) => (
                    <li key={permission.scope}>
                      <StatusBadge ok={permission.ok}>
                        {permission.ok ? t.common.granted : t.common.missing}
                      </StatusBadge>{" "}
                      <span className="mono">{permission.scope}</span>
                      {permission.ok ? null : (
                        <div className="cell-note">{permission.message}</div>
                      )}
                    </li>
                  ))}
                </ul>
                {account.permissions.some((permission) => !permission.ok) ? (
                  <p className="muted small">{t.cloudflare.technicalNote}</p>
                ) : null}
              </details>
            </div>
          );
        })}
      </div>

      {accountError ? <ErrorNotice failure={accountError} t={t} /> : null}

      {report.problems.length > 0 ? (
        <details className="technical-details">
          <summary>{t.cloudflare.problems}</summary>
          <ul className="issue-list">
            {report.problems.map((problem, index) => (
              <li key={index} className="issue-error">
                <span className="mono ltr-text">{problem}</span>
              </li>
            ))}
          </ul>
          <p className="muted small">{t.cloudflare.technicalNote}</p>
        </details>
      ) : null}
    </div>
  );
}

function LanguageSwitch({
  language,
  t,
  onChange,
}: {
  language: Language;
  t: Copy;
  onChange: (language: Language) => void;
}) {
  return (
    <div className="language-switch" role="group" aria-label={t.common.language}>
      <button
        type="button"
        lang="fa"
        aria-pressed={language === "fa"}
        className={language === "fa" ? "active" : ""}
        onClick={() => onChange("fa")}
      >
        {t.common.persian}
      </button>
      <button
        type="button"
        lang="en"
        aria-pressed={language === "en"}
        className={language === "en" ? "active" : ""}
        onClick={() => onChange("en")}
      >
        {t.common.english}
      </button>
    </div>
  );
}

function HelpPanel({ t, onClose }: { t: Copy; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cloudflare-help-title"
      >
        <header className="modal-head">
          <div>
            <p className="eyebrow">{t.common.help}</p>
            <h2 id="cloudflare-help-title">{t.help.title}</h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="icon-button"
            aria-label={t.common.close}
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <p className="muted">{t.help.intro}</p>
        <ol className="help-steps">
          {t.help.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>

        <div className="help-links">
          <a href={HELP_LINKS.dashboard} target="_blank" rel="noopener noreferrer">
            {t.help.dashboardLink}
          </a>
          <a href={HELP_LINKS.keys} target="_blank" rel="noopener noreferrer">
            {t.help.keysDocsLink}
          </a>
          <a href={HELP_LINKS.tokens} target="_blank" rel="noopener noreferrer">
            {t.help.tokensDocsLink}
          </a>
        </div>

        <div className="help-compare">
          <div className="help-card">
            <h3>{t.help.globalKeyTitle}</h3>
            <p className="muted small">{t.help.globalKeyText}</p>
          </div>
          <div className="help-card">
            <h3>{t.help.tokenTitle}</h3>
            <p className="muted small">{t.help.tokenText}</p>
          </div>
        </div>

        <p className="callout callout-warning">{t.help.distinction}</p>
        <p className="muted small">{t.help.security}</p>
      </section>
    </div>
  );
}

type DeployErrorView = {
  code?: string;
  actionId?: string;
  status?: number | null;
  detail?: string;
};

export function App() {
  const [language, setLanguage] = useState<Language>(() => readStoredLanguage());
  const t = copy[language];

  const [step, setStep] = useState<StepId>("environment");
  const [bootError, setBootError] = useState<RequestFailure | null>(null);
  const [checks, setChecks] = useState<EnvironmentCheck[] | null>(null);
  const [checking, setChecking] = useState(true);

  const [environment, setEnvironment] = useState<EnvironmentName>("development");

  const [authMode, setAuthMode] = useState<AuthMode>("globalApiKey");
  const [email, setEmail] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [token, setToken] = useState("");
  const [credentialErrors, setCredentialErrors] = useState<
    ReturnType<typeof validateCredentials>["errors"]
  >({});
  const [validating, setValidating] = useState(false);
  const [authError, setAuthError] = useState<RequestFailure | null>(null);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsReport | null>(null);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [accountError, setAccountError] = useState<RequestFailure | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  const [admin, setAdmin] = useState<AdministratorForm>({
    email: "",
    name: "",
    password: "",
    confirmPassword: "",
  });
  const [adminErrors, setAdminErrors] = useState<
    ReturnType<typeof validateAdministrator>["errors"]
  >({});
  const [adminVerified, setAdminVerified] = useState(false);

  const [planResult, setPlanResult] = useState<PlanResult | null>(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [planError, setPlanError] = useState<RequestFailure | null>(null);

  const [confirmation, setConfirmation] = useState("");
  const [confirmDestructive, setConfirmDestructive] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [deployError, setDeployError] = useState<DeployErrorView | null>(null);
  const [outcome, setOutcome] = useState<DeployOutcome | null>(null);

  const [updateState, setUpdateState] = useState<{
    loading: boolean;
    result?: UpdateCheckResult;
    error?: RequestFailure;
  }>({ loading: false });

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = directionOf(language);
    document.title = `${t.common.appName} — ${t.steps[step].title}`;
  }, [language, step, t]);

  const changeLanguage = (next: Language): void => {
    if (next === language) return;
    setLanguage(next);
    persistLanguage(next);
  };

  const loadEnvironment = useCallback(async () => {
    setChecking(true);
    setBootError(null);
    try {
      await api.ensureSession();
      const result = await api.environment();
      setChecks(result.checks);
    } catch (error) {
      setBootError(failureOf(error));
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
      setPlanError(failureOf(error));
    } finally {
      setPlanLoading(false);
    }
  }, [environment]);

  const invalidateCredentials = (): void => {
    if (!diagnostics && !selectedAccountId) return;
    setDiagnostics(null);
    setSelectedAccountId(null);
    setAccountError(null);
    void api.clearCloudflare().catch(() => undefined);
  };

  const changeAuthMode = (mode: AuthMode): void => {
    if (mode === authMode) return;
    invalidateCredentials();
    setAuthMode(mode);
    setCredentialErrors({});
    setAuthError(null);
    setApiKey("");
    setToken("");
  };

  const handleValidateCredentials = async (): Promise<void> => {
    const form: CredentialForm = { mode: authMode, email, apiKey, token };
    const validation = validateCredentials(form, t.validation);
    setCredentialErrors(validation.errors);
    if (!validation.ok) return;

    setAuthError(null);
    setDiagnostics(null);
    setSelectedAccountId(null);
    setAccountError(null);
    setValidating(true);
    try {
      await api.clearCloudflare().catch(() => undefined);
      const credentials: CloudflareCredentials =
        authMode === "apiToken"
          ? { mode: "apiToken", token: token.trim() }
          : { mode: "globalApiKey", email: email.trim(), apiKey: apiKey.trim() };
      const report = await api.validateCloudflare(credentials);
      setDiagnostics(report);
      setSelectedAccountId(report.selectedAccountId ?? null);
      if (report.credentialsValid) {
        if (authMode === "apiToken") setToken("");
        else setApiKey("");
      }
    } catch (error) {
      setAuthError(failureOf(error));
    } finally {
      setValidating(false);
    }
  };

  const handleSelectAccount = async (accountId: string): Promise<void> => {
    setSelecting(true);
    setAccountError(null);
    try {
      const result = await api.selectCloudflareAccount(accountId);
      setSelectedAccountId(result.selectedAccountId);
    } catch (error) {
      setAccountError(failureOf(error));
    } finally {
      setSelecting(false);
    }
  };

  const handleAdminContinue = (): void => {
    const validation = validateAdministrator(admin, t.validation);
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
        setDeployError({
          code: result.failure.code,
          detail: result.failure.message,
          ...(result.failure.actionId ? { actionId: result.failure.actionId } : {}),
        });
      } else {
        setStep("result");
      }
    } catch (error) {
      const failure = failureOf(error);
      setDeployError({ status: failure.status, detail: failure.detail });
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
      setUpdateState({ loading: false, error: failureOf(error) });
    }
  };

  const resetAll = (): void => {
    void api.clearCloudflare().catch(() => undefined);
    setStep("environment");
    setAuthMode("globalApiKey");
    setEmail("");
    setApiKey("");
    setToken("");
    setCredentialErrors({});
    setAuthError(null);
    setDiagnostics(null);
    setSelectedAccountId(null);
    setAccountError(null);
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
    setHelpOpen(false);
    void loadEnvironment();
  };

  const requiredOk = checks !== null && checks.every((check) => check.ok || !check.required);
  const selectedAccount =
    diagnostics?.accounts.find((entry) => entry.account.id === selectedAccountId) ?? null;
  const accountReady = diagnostics?.credentialsValid === true && selectedAccount !== null;
  const plan = planResult?.plan ?? null;
  const currentIndex = STEP_IDS.indexOf(step);

  if (bootError) {
    return (
      <div className="boot-error">
        <div className="boot-language">
          <LanguageSwitch language={language} t={t} onChange={changeLanguage} />
        </div>
        <div className="card">
          <h1>{t.errors.bootTitle}</h1>
          <ErrorNotice failure={bootError} t={t} />
          <p className="muted">{t.errors.bootNote}</p>
          <button type="button" className="button primary" onClick={() => void loadEnvironment()}>
            {t.common.retry}
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="shell">
        <aside className="sidebar">
          <div className="brand">
            <div className="brand-mark">K</div>
            <div>
              <div className="brand-name">{t.common.appName}</div>
              <div className="brand-sub">{t.common.brandSub}</div>
            </div>
          </div>
          <ol className="steps">
            {STEP_IDS.map((id, index) => {
              const current = id === step;
              const done = currentIndex > index;
              return (
                <li key={id} className={current ? "current" : done ? "done" : ""}>
                  <span className="step-index">{done ? "✓" : index + 1}</span>
                  <span>
                    <span className="step-title">{t.steps[id].title}</span>
                    {current ? (
                      <span className="step-summary">{t.steps[id].summary}</span>
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ol>
          <div className="progress">
            <div className="progress-track">
              <div
                className="progress-fill"
                style={{ width: `${progressPercent(step)}%` }}
              />
            </div>
            <span className="muted small">
              {t.common.stepOf(currentIndex + 1, STEP_IDS.length)}
            </span>
          </div>
          <p className="sidebar-note">{t.sidebar.note}</p>
        </aside>

        <main className="main">
          <header className="page-head">
            <div>
              <p className="eyebrow">{t.common.bootstrap}</p>
              <h1>{t.steps[step].title}</h1>
              <p className="muted">{t.steps[step].summary}</p>
            </div>
            <LanguageSwitch language={language} t={t} onChange={changeLanguage} />
          </header>

          {step === "environment" ? (
            <section className="card">
              <h2>{t.env.title}</h2>
              <p className="muted">{t.env.intro}</p>
              {checking ? <p className="loading">{t.env.checking}</p> : null}
              {checks ? (
                <ul className="check-list">
                  {checks.map((check) => (
                    <li key={check.id}>
                      <StatusBadge ok={check.ok}>
                        {check.ok ? t.common.pass : check.required ? t.common.fail : t.common.warn}
                      </StatusBadge>
                      <div>
                        <strong>{t.env.labels[check.id] ?? check.label}</strong>
                        <div className="muted mono small ltr-text">
                          {t.env.detail(check)}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : null}
              <div className="actions">
                <button
                  type="button"
                  className="button"
                  onClick={() => void loadEnvironment()}
                  disabled={checking}
                >
                  {t.common.recheck}
                </button>
                <button
                  type="button"
                  className="button primary"
                  disabled={!requiredOk}
                  onClick={() => setStep("cloudflare")}
                >
                  {t.common.continue}
                </button>
              </div>
              {!requiredOk && checks ? (
                <p className="callout callout-warning">{t.env.requiredFailed}</p>
              ) : null}
            </section>
          ) : null}

          {step === "cloudflare" ? (
            <section className="card">
              <div className="card-head">
                <h2>{t.cloudflare.title}</h2>
                <button
                  type="button"
                  className="button help-button"
                  onClick={() => setHelpOpen(true)}
                >
                  {t.cloudflare.help}
                </button>
              </div>
              <p className="muted">{t.cloudflare.intro}</p>

              <div className="mode-switch" role="group" aria-label={t.cloudflare.modeLabel}>
                {(["globalApiKey", "apiToken"] as AuthMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={authMode === mode}
                    className={`mode-button ${authMode === mode ? "active" : ""}`}
                    onClick={() => changeAuthMode(mode)}
                  >
                    {t.cloudflare.modes[mode].title}
                  </button>
                ))}
              </div>
              <p className="muted small">{t.cloudflare.modes[authMode].description}</p>

              {authMode === "globalApiKey" ? (
                <div className="field-grid">
                  <label className="field">
                    <span>{t.cloudflare.email}</span>
                    <input
                      type="email"
                      dir="ltr"
                      className="ltr-input"
                      autoComplete="off"
                      value={email}
                      placeholder={t.cloudflare.emailPlaceholder}
                      aria-invalid={Boolean(credentialErrors.email)}
                      onChange={(event) => {
                        if (diagnostics) invalidateCredentials();
                        setEmail(event.target.value);
                      }}
                    />
                    {credentialErrors.email ? (
                      <span className="field-error">{credentialErrors.email}</span>
                    ) : null}
                  </label>
                  <label className="field">
                    <span>{t.cloudflare.apiKey}</span>
                    <input
                      type="password"
                      dir="ltr"
                      className="ltr-input"
                      autoComplete="off"
                      spellCheck={false}
                      value={apiKey}
                      placeholder={t.cloudflare.apiKeyPlaceholder}
                      aria-invalid={Boolean(credentialErrors.apiKey)}
                      onChange={(event) => {
                        if (diagnostics) invalidateCredentials();
                        setApiKey(event.target.value);
                      }}
                    />
                    {credentialErrors.apiKey ? (
                      <span className="field-error">{credentialErrors.apiKey}</span>
                    ) : null}
                  </label>
                </div>
              ) : (
                <label className="field">
                  <span>{t.cloudflare.token}</span>
                  <input
                    type="password"
                    dir="ltr"
                    className="ltr-input"
                    autoComplete="off"
                    spellCheck={false}
                    value={token}
                    placeholder={t.cloudflare.tokenPlaceholder}
                    aria-invalid={Boolean(credentialErrors.token)}
                    onChange={(event) => {
                      if (diagnostics) invalidateCredentials();
                      setToken(event.target.value);
                    }}
                  />
                  {credentialErrors.token ? (
                    <span className="field-error">{credentialErrors.token}</span>
                  ) : null}
                </label>
              )}
              <p className="muted small">{t.cloudflare.editToClear}</p>

              {authError ? <ErrorNotice failure={authError} t={t} /> : null}

              <div className="actions">
                <button
                  type="button"
                  className="button"
                  onClick={() => void handleValidateCredentials()}
                  disabled={validating}
                >
                  {validating ? t.cloudflare.validating : t.cloudflare.validate}
                </button>
              </div>

              {diagnostics ? (
                <DiagnosticsPanel
                  report={diagnostics}
                  t={t}
                  selectedAccountId={selectedAccountId}
                  selecting={selecting}
                  onSelectAccount={(accountId) => void handleSelectAccount(accountId)}
                  accountError={accountError}
                />
              ) : null}
              {diagnostics?.credentialsValid && accountReady ? (
                <>
                  <p className="callout callout-ok">{t.cloudflare.afterAuth}</p>
                  <p className="muted small">{t.cloudflare.authCaveat}</p>
                </>
              ) : null}

              <h3>{t.cloudflare.targetEnvironment}</h3>
              <div className="choice-grid">
                {ENVIRONMENTS.map((id) => {
                  const option = t.cloudflare.environments[id];
                  return (
                    <label key={id} className={`choice ${environment === id ? "selected" : ""}`}>
                      <input
                        type="radio"
                        name="environment"
                        value={id}
                        checked={environment === id}
                        onChange={() => setEnvironment(id)}
                      />
                      <span>
                        <strong>{option.label}</strong>
                        <span className="muted small">{option.description}</span>
                      </span>
                    </label>
                  );
                })}
              </div>

              <div className="actions">
                <button type="button" className="button" onClick={() => setStep("environment")}>
                  {t.common.back}
                </button>
                <button
                  type="button"
                  className="button primary"
                  disabled={!accountReady}
                  onClick={() => setStep("administrator")}
                >
                  {t.common.continue}
                </button>
              </div>
            </section>
          ) : null}

          {step === "administrator" ? (
            <section className="card">
              <h2>{t.admin.title}</h2>
              <p className="muted">{t.admin.intro}</p>
              <div className="field-grid">
                <label className="field">
                  <span>{t.admin.email}</span>
                  <input
                    type="email"
                    dir="ltr"
                    className="ltr-input"
                    autoComplete="off"
                    value={admin.email}
                    onChange={(event) => setAdmin({ ...admin, email: event.target.value })}
                  />
                  {adminErrors.email ? (
                    <span className="field-error">{adminErrors.email}</span>
                  ) : null}
                </label>
                <label className="field">
                  <span>{t.admin.name}</span>
                  <input
                    type="text"
                    autoComplete="off"
                    value={admin.name}
                    onChange={(event) => setAdmin({ ...admin, name: event.target.value })}
                  />
                  {adminErrors.name ? (
                    <span className="field-error">{adminErrors.name}</span>
                  ) : null}
                </label>
                <label className="field">
                  <span>{t.admin.password}</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={admin.password}
                    onChange={(event) => setAdmin({ ...admin, password: event.target.value })}
                  />
                  {adminErrors.password ? (
                    <span className="field-error">{adminErrors.password}</span>
                  ) : null}
                </label>
                <label className="field">
                  <span>{t.admin.confirmPassword}</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={admin.confirmPassword}
                    onChange={(event) =>
                      setAdmin({ ...admin, confirmPassword: event.target.value })
                    }
                  />
                  {adminErrors.confirmPassword ? (
                    <span className="field-error">{adminErrors.confirmPassword}</span>
                  ) : null}
                </label>
              </div>
              {adminVerified ? (
                <p className="callout callout-ok">{t.admin.verified}</p>
              ) : null}
              <div className="actions">
                <button type="button" className="button" onClick={() => setStep("cloudflare")}>
                  {t.common.back}
                </button>
                <button type="button" className="button primary" onClick={handleAdminContinue}>
                  {t.admin.validateAndReview}
                </button>
              </div>
            </section>
          ) : null}

          {step === "review" ? (
            <section className="card">
              <h2>{t.review.title}</h2>
              <p className="muted">{t.review.intro}</p>
              {planLoading ? <p className="loading">{t.review.computing}</p> : null}
              {planError ? (
                <div className="error-box">
                  <ErrorNotice failure={planError} t={t} />
                  <button type="button" className="button" onClick={() => void loadPlan()}>
                    {t.review.retry}
                  </button>
                </div>
              ) : null}
              {planResult ? (
                <>
                  <p>
                    {t.review.manifest}:{" "}
                    <StatusBadge ok={planResult.validation.ok}>
                      {planResult.validation.ok ? t.common.valid : t.common.invalid}
                    </StatusBadge>{" "}
                    {planResult.plan ? (
                      <span className="muted">· {planHeadline(planResult.plan, language)}</span>
                    ) : null}
                  </p>
                  <IssueList issues={planResult.validation.issues} t={t} language={language} />
                  {planResult.error ? (
                    <TechnicalDetails
                      label={t.common.technicalDetails}
                      text={planResult.error}
                    />
                  ) : null}
                  {plan ? (
                    <>
                      <p className="muted small">
                        {t.review.environment}: <span className="mono">{plan.environment}</span> ·{" "}
                        {t.review.observedState}:{" "}
                        <span className="mono">
                          {t.review.observed[plan.observedSource] ?? plan.observedSource}
                        </span>
                      </p>
                      <table>
                        <thead>
                          <tr>
                            <th>{t.review.action}</th>
                            <th>{t.review.resource}</th>
                            <th>{t.review.name}</th>
                            <th>{t.review.details}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {plan.actions.map((action) => (
                            <tr key={`${action.type}-${action.id}`}>
                              <td>
                                <span className={`pill pill-${action.action}`}>
                                  {t.review.actions[action.action] ?? action.action}
                                </span>
                                {action.destructive ? (
                                  <span className="pill pill-destructive">
                                    {t.review.destructive}
                                  </span>
                                ) : null}
                                {action.implemented ? null : (
                                  <span className="pill pill-blocked">
                                    {t.review.notImplemented}
                                  </span>
                                )}
                              </td>
                              <td className="mono">{action.id}</td>
                              <td className="mono">{action.resourceName}</td>
                              <td>{planActionReason(action, language)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {plan.blocked ? (
                        <p className="callout callout-error">{t.review.blocked}</p>
                      ) : null}
                      {plan.requiresConfirmation ? (
                        <label className="checkbox">
                          <input
                            type="checkbox"
                            checked={confirmDestructive}
                            onChange={(event) => setConfirmDestructive(event.target.checked)}
                          />
                          <span>{t.review.destructiveConfirm(plan.summary.destructive)}</span>
                        </label>
                      ) : null}
                    </>
                  ) : null}
                </>
              ) : null}
              <div className="actions">
                <button type="button" className="button" onClick={() => setStep("administrator")}>
                  {t.common.back}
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
                  {t.review.continueToConfirmation}
                </button>
              </div>
            </section>
          ) : null}

          {step === "deploy" ? (
            <section className="card">
              <h2>{t.deploy.title}</h2>
              <p className="muted">{t.deploy.intro}</p>
              {plan ? (
                <div className="summary-grid">
                  <div>
                    <div className="muted small">{t.deploy.environment}</div>
                    <div className="mono">{plan.environment}</div>
                  </div>
                  <div>
                    <div className="muted small">{t.deploy.productVersion}</div>
                    <div className="mono">{plan.product.version}</div>
                  </div>
                  <div>
                    <div className="muted small">{t.deploy.plan}</div>
                    <div>{planHeadline(plan, language)}</div>
                  </div>
                </div>
              ) : null}
              <label className="field">
                <span>{t.deploy.confirmLabel}</span>
                <input
                  type="text"
                  dir="ltr"
                  className="ltr-input"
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
                  <span>{t.deploy.destructiveConfirm}</span>
                </label>
              ) : null}
              {deploying ? <p className="loading">{t.deploy.progress}</p> : null}
              {deployError ? (
                <div className="error-box">
                  <p>
                    {deployError.code
                      ? t.deploy.failure(deployError.code)
                      : deployError.status !== undefined && deployError.status !== null
                        ? t.errors.request(deployError.status)
                        : t.errors.generic}
                  </p>
                  {deployError.actionId ? (
                    <p className="muted small mono">{deployError.actionId}</p>
                  ) : null}
                  <p className="muted small">{t.deploy.errorIntro}</p>
                  <TechnicalDetails
                    label={t.common.technicalDetails}
                    text={deployError.detail}
                  />
                </div>
              ) : null}
              <div className="actions">
                <button
                  type="button"
                  className="button"
                  onClick={() => setStep("review")}
                  disabled={deploying}
                >
                  {t.common.back}
                </button>
                <button
                  type="button"
                  className="button primary"
                  disabled={!isDeployConfirmation(confirmation) || deploying}
                  onClick={() => void handleDeploy()}
                >
                  {deploying
                    ? t.deploy.deploying
                    : deployError
                      ? t.deploy.retry
                      : t.deploy.deploy}
                </button>
              </div>
            </section>
          ) : null}

          {step === "result" && outcome ? (
            <section className="card">
              <h2>{t.result.title}</h2>
              <p>
                {t.result.status}:{" "}
                <StatusBadge ok={outcome.status === "deployed"}>
                  {t.result.statuses[outcome.status] ?? outcome.status}
                </StatusBadge>
              </p>
              {outcome.status === "degraded" ? (
                <p className="callout callout-warning">{t.result.degraded}</p>
              ) : null}
              {outcome.workerUrl ? (
                <p>
                  {t.result.workerUrl}:{" "}
                  <span className="mono ltr-text">{outcome.workerUrl}</span>
                </p>
              ) : (
                <p className="callout callout-warning">{t.result.noWorkerUrl}</p>
              )}

              <h3>{t.result.applied}</h3>
              <table>
                <thead>
                  <tr>
                    <th>{t.result.appliedStatus}</th>
                    <th>{t.result.type}</th>
                    <th>{t.result.resource}</th>
                  </tr>
                </thead>
                <tbody>
                  {(outcome.apply?.applied ?? []).map((action) => (
                    <tr key={`${action.type}-${action.id}`}>
                      <td>
                        {t.result.appliedStatuses[action.status] ?? action.status}
                      </td>
                      <td className="mono">{action.type}</td>
                      <td className="mono">{action.id}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <h3>{t.result.health}</h3>
              <HealthTable results={outcome.health} t={t} />

              <h3>{t.result.update}</h3>
              <p className="muted small">{t.result.updateNote}</p>
              <button
                type="button"
                className="button"
                onClick={() => void handleUpdateCheck()}
                disabled={updateState.loading}
              >
                {updateState.loading ? t.result.checkingUpdates : t.result.checkUpdates}
              </button>
              {updateState.error ? (
                <ErrorNotice failure={updateState.error} t={t} />
              ) : null}
              {updateState.result ? (
                <div className="update-result">
                  <p>
                    {t.result.installed}{" "}
                    <span className="mono">{updateState.result.installedVersion}</span> ·{" "}
                    {t.result.latest}{" "}
                    <span className="mono">
                      {updateState.result.latest?.version ?? t.common.none}
                    </span>{" "}
                    ·{" "}
                    <StatusBadge
                      ok={updateState.result.compatibility.status === "up-to-date"}
                    >
                      {t.result.compatibility[updateState.result.compatibility.status] ??
                        updateState.result.compatibility.status}
                    </StatusBadge>
                  </p>
                  <ul className="issue-list">
                    {updateState.result.compatibility.reasons.map((reason, index) => (
                      <li key={index}>{updateReason(reason, language)}</li>
                    ))}
                  </ul>
                  {updateState.result.error ? (
                    <TechnicalDetails
                      label={t.common.technicalDetails}
                      text={`${updateState.result.error.code}: ${updateState.result.error.message}`}
                    />
                  ) : null}
                </div>
              ) : null}

              <h3>{t.result.notDone}</h3>
              <ul className="plain-list">
                {t.result.notDoneItems.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>

              <div className="actions">
                <button type="button" className="button primary" onClick={resetAll}>
                  {t.result.startAnother}
                </button>
              </div>
            </section>
          ) : null}
        </main>
      </div>

      {helpOpen ? <HelpPanel t={t} onClose={() => setHelpOpen(false)} /> : null}
    </>
  );
}
