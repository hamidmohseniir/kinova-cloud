import type { StepId } from "./lib/flow";
import type {
  GoogleClientJsonErrorCode,
  GoogleClientType,
} from "./lib/google-client-json";
import type { EnvironmentCheck, QuotaWarningLevel } from "./types";

export type Language = "en" | "fa";

export const LANGUAGES: Language[] = ["fa", "en"];
export const LANGUAGE_STORAGE_KEY = "kinova.language";

export function isLanguage(value: unknown): value is Language {
  return value === "en" || value === "fa";
}

export function resolveLanguage(
  stored: string | null | undefined,
  navigatorLanguage: string | undefined,
): Language {
  if (isLanguage(stored)) return stored;
  return navigatorLanguage?.toLowerCase().startsWith("fa") ? "fa" : "en";
}

export function directionOf(language: Language): "rtl" | "ltr" {
  return language === "fa" ? "rtl" : "ltr";
}

export function readStoredLanguage(): Language {
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
  } catch {
    stored = null;
  }
  return resolveLanguage(stored, navigator.language);
}

export function persistLanguage(language: Language): void {
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Language persistence is optional; setup continues without it.
  }
}

export interface PlanLike {
  environment: string;
  observedSource: string;
  actions: {
    type: string;
    action: string;
    destructive: boolean;
    implemented: boolean;
    resourceName: string;
    reason: string;
    id: string;
  }[];
  summary: {
    create: number;
    update: number;
    reuse: number;
    skip: number;
    provided: number;
    blocked: number;
  };
}

const en = {
  common: {
    appName: "Kinova",
    brandSub: "Private family platform",
    language: "Language",
    english: "English",
    persian: "فارسی",
    help: "Help",
    close: "Close",
    back: "Back",
    continue: "Continue",
    retry: "Retry",
    recheck: "Re-check",
    loading: "Loading…",
    pass: "pass",
    fail: "fail",
    warn: "warn",
    ok: "ok",
    failed: "failed",
    valid: "valid",
    invalid: "invalid",
    granted: "granted",
    missing: "missing",
    none: "none",
    noResponse: "no response",
    technicalDetails: "Technical details",
    error: "Error",
    warning: "Warning",
    stepOf: (current: number, total: number) => `Step ${current} of ${total}`,
    bootstrap: "Bootstrap installer — phase 1",
  },
  steps: {
    environment: {
      title: "Environment",
      summary: "Check the local toolchain and repository before touching Cloudflare.",
    },
    cloudflare: {
      title: "Cloudflare",
      summary: "Connect with a Global API Key or an API token and choose the target account.",
    },
    storage: {
      title: "Storage",
      summary: "Connect the Google Drive account that will store family files.",
    },
    administrator: {
      title: "Administrator",
      summary: "Collect the initial owner account for this family installation.",
    },
    review: {
      title: "Review",
      summary: "Inspect the real deployment plan and every resource change.",
    },
    deploy: {
      title: "Deploy",
      summary: "Confirm and apply the plan, then verify the deployed worker.",
    },
    result: {
      title: "Result",
      summary: "Deployment summary, health checks, and update status.",
    },
  } satisfies Record<StepId, { title: string; summary: string }>,
  sidebar: {
    note: "Local-only setup server on 127.0.0.1. Cloudflare credentials stay in this process and are never written to browser storage.",
  },
  env: {
    title: "Local prerequisites",
    intro:
      "These checks run on this machine. The graphical installer requires Node.js 24, npm, a valid deployment manifest, and the core worker sources.",
    checking: "Checking environment…",
    requiredFailed:
      "Fix the failing required checks, then run Re-check. The optional UI check only affects the browser interface.",
    labels: {
      node: "Node.js 24 LTS or newer",
      npm: "npm 11 or newer",
      platform: "Supported operating system",
      manifest: "Deployment manifest present",
      worker: "Core API worker source present",
      ui: "Graphical installer UI built",
    } as Record<string, string>,
    detail: (check: EnvironmentCheck): string => {
      const version = check.detail.match(/\d+\.\d+\.\d+/)?.[0];
      switch (check.id) {
        case "node":
          return version ? `Detected Node.js ${version}.` : check.detail;
        case "npm":
          return version ? `Detected npm ${version}.` : "npm could not be executed.";
        case "platform":
          return `Detected ${check.detail}.`;
        case "ui":
          return check.ok ? check.detail : "Run `npm run build` to build the installer UI.";
        default:
          return check.detail;
      }
    },
  },
  cloudflare: {
    title: "Cloudflare connection",
    intro:
      "Connect with a Global API Key or an API token. Both methods are supported, but they use different credentials and validation endpoints.",
    help: "Help",
    modeLabel: "Authentication method",
    modes: {
      globalApiKey: {
        title: "Global API Key",
        description:
          "Your account-wide legacy key. Used together with the account email. It grants broad access, so keep it private.",
      },
      apiToken: {
        title: "API Token",
        description:
          "A scoped, revocable token. No email is required and it can be limited to this account.",
      },
    },
    email: "Cloudflare account email",
    emailPlaceholder: "you@example.com",
    apiKey: "Global API Key",
    apiKeyPlaceholder: "Paste the Global API Key",
    token: "Cloudflare API Token",
    tokenPlaceholder: "Paste the API token",
    validate: "Validate credentials",
    validating: "Validating…",
    authMode: "Authentication method",
    credentialStatus: "Credential status",
    credentialStatuses: {
      active: "active",
      invalid: "invalid",
      disabled: "disabled",
      expired: "expired",
      unknown: "unknown",
    } as Record<string, string>,
    signedInAs: "Signed in as",
    accounts: "Accessible accounts",
    accountSelect: "Choose the target account",
    accountSelected: "Selected",
    singleAccount: "The only accessible account was selected automatically.",
    multiAccount:
      "These credentials can access multiple accounts. Choose the account Kinova should deploy into.",
    noAccounts:
      "These credentials cannot access any Cloudflare account. Confirm the account email and key, or the token's account scope.",
    permissions: "Read access checks",
    problems: "Problems",
    technicalNote:
      "Cloudflare returned the technical messages below. They are shown as received and are not translated.",
    afterAuth:
      "The credentials were validated against the live Cloudflare API. Continue to configure the initial administrator.",
    authCaveat:
      "Successful validation confirms these credentials and account access. It does not guarantee that every later create or deploy operation will succeed; those results are reported individually.",
    editToClear: "Editing a credential field clears the validated session until you validate again.",
    targetEnvironment: "Target environment",
    environments: {
      development: {
        label: "Development",
        description: "Names are suffixed with -dev. Best for a first trial deployment.",
      },
      staging: {
        label: "Staging",
        description: "Names are suffixed with -staging. Verify releases before production.",
      },
      production: {
        label: "Production",
        description: "The family's real installation. Uses kinova-core and kinova-media.",
      },
    },
  },
  storage: {
    title: "Google Drive storage",
    intro:
      "Kinova stores family files in a private folder in your own Google Drive. This step completes a real OAuth connection and keeps the refresh token only in the local setup process until it is uploaded to the worker as a secret.",
    provider: "Provider",
    providerName: "Google Drive",
    helpTitle: "Create the Google OAuth client",
    helpIntro:
      "These steps happen in the Google Cloud console. The Drive API is free to use, and every personal Google account has about 15 GB shared with Gmail and Photos.",
    helpSteps: [
      "Open the Google Cloud console and create a project (or choose an existing one).",
      "Enable the Google Drive API for that project.",
      "Configure the OAuth consent screen as External, add your Google account as a test user, and keep the app in testing unless you want Google verification.",
      "Create an OAuth client ID of type Web application.",
      "Add the exact redirect URI shown below to the authorized redirect URIs of that client.",
      "Copy the client ID and client secret into the fields below.",
      "Choose Connect, sign in with the Google account that will own the files, and approve access to files created by Kinova.",
    ],
    consoleLink: "Open Google Cloud console",
    driveApiLink: "Enable the Google Drive API",
    credentialsLink: "Create OAuth credentials",
    redirectLabel: "Authorized redirect URI",
    copy: "Copy",
    copied: "Copied",
    copyManual: "Select and copy this address.",
    clientId: "OAuth client ID",
    clientIdPlaceholder: "…apps.googleusercontent.com",
    clientSecret: "OAuth client secret",
    clientSecretPlaceholder: "Paste the client secret",
    clientJson: "Load values from a client_secret JSON file",
    clientJsonHelp:
      "Choose the client_secret_*.json file downloaded from the Google Cloud console. It is parsed in this browser only; the rest of the file is not kept or sent anywhere.",
    clientJsonSuccess: (type: GoogleClientType): string =>
      type === "web"
        ? "Values loaded from the web client file. Its redirect URI matches this installer."
        : "Values loaded from the installed client file. Google redirects to this installer over the loopback address.",
    clientJsonFix:
      "Open Google Cloud console, then APIs & Services, then Credentials, edit this OAuth client, and add the authorized redirect URI shown above exactly as written.",
    clientJsonError: {
      "invalid-json": "The selected file is not valid JSON.",
      "unknown-structure":
        'This file is not a Google OAuth client file. It must contain a "web" or "installed" section.',
      "missing-client-id": "The file does not contain a client_id value.",
      "missing-client-secret": "The file does not contain a client_secret value.",
      "invalid-auth-uri": "The auth_uri value in the file is not a valid string.",
      "invalid-token-uri": "The token_uri value in the file is not a valid string.",
      "invalid-redirect-uris":
        "The redirect_uris value in the file is not a list of addresses.",
      "redirect-mismatch":
        "The file does not allow the redirect URI this installer needs.",
    } as Record<GoogleClientJsonErrorCode, string>,
    connect: "Connect Google Drive",
    connecting: "Redirecting to Google…",
    reconnect: "Reconnect Google Drive",
    changeAccount: "Connect a different account",
    disconnect: "Disconnect",
    disconnecting: "Disconnecting…",
    test: "Upload a test file",
    testing: "Testing upload, download, and delete…",
    testOk: (fileName: string) => `Upload, download, and delete succeeded (${fileName}).`,
    statusConnected: "Connected",
    statusDisconnected: "Not connected",
    statusReconnect: "Reconnect required",
    account: "Google account",
    quota: "Drive quota",
    quotaUnlimited: "No fixed limit reported",
    quotaUsage: (used: string, total: string) => `${used} of ${total}`,
    quotaRemaining: (remaining: string) => `${remaining} remaining`,
    quotaShared:
      "This is the same 15 GB quota shared by Drive, Gmail, and Photos on this Google account.",
    folder: "Kinova folder",
    warning: {
      ok: "There is enough free space in Drive.",
      warning: "Drive is filling up. Large uploads may start to fail soon.",
      critical:
        "Drive is almost full. Free space or use another Google account before uploading.",
      full: "Drive is full. Uploads will fail until space is freed or another account is connected.",
    } as Record<QuotaWarningLevel, string>,
    notice: {
      connected: "Google Drive is connected.",
      denied: "Google sign-in was cancelled. Nothing changed.",
      error: "The Google authorization did not complete. Start the connection again.",
    } as Record<"connected" | "denied" | "error", string>,
    reconnectRequired:
      "Google rejected the stored token. Reconnect to continue; the client configuration was kept.",
    required:
      "Connect Google Drive to continue. It is the default storage for new installations.",
    security:
      "The installer sends the refresh token only to this local server, keeps it in memory, and uploads it later as a Worker secret. It is never written to browser storage, a URL, logs, or a configuration file.",
    secretsNotStored: "The client secret is kept in this setup process memory only.",
    configuredHint:
      "The OAuth client is saved for this setup session. Reconnect or switch accounts without entering it again.",
    lastError: "Last Google error",
  },
  help: {
    title: "Get Cloudflare credentials",
    intro: "Follow these steps in the Cloudflare dashboard, then return to Kinova.",
    steps: [
      "Open https://dash.cloudflare.com/ and sign in to the account that owns the domain.",
      "Open your profile menu, then choose My Profile.",
      "Open API Tokens (the page also contains the API Keys section).",
      "Find API Keys, then the Global API Key row, and choose View.",
      "Complete the identity verification Cloudflare asks for.",
      "Copy the Global API Key and the email address of this Cloudflare account.",
      "Return to Kinova, choose Global API Key, enter the email and key, then validate.",
    ],
    dashboardLink: "Open the Cloudflare dashboard",
    keysDocsLink: "Official Global API Key documentation",
    tokensDocsLink: "Official API Token documentation",
    globalKeyTitle: "What is a Global API Key?",
    globalKeyText:
      "It is an account-wide legacy key that works only together with the account email, sent as X-Auth-Email and X-Auth-Key. It grants broad access, so treat it as a password.",
    tokenTitle: "What is an API Token?",
    tokenText:
      "It is a scoped, revocable credential that uses Bearer authentication. It does not need an email address and can be limited to the Operations you allow.",
    distinction:
      "Global API Keys and API Tokens are not interchangeable. Do not paste one into the other's field and do not send a Global API Key as a Bearer token.",
    security:
      "Kinova keeps these values only in the local installer process memory. They are never saved in the browser, a configuration file, a URL, or a command-line argument.",
  },
  admin: {
    title: "Initial administrator",
    intro:
      "These values are validated in this browser tab only. Administrator provisioning is planned for a later phase, so this installer does not create the account or store the password.",
    email: "Email address",
    name: "Full name",
    password: "Password (at least 12 characters)",
    confirmPassword: "Confirm password",
    validateAndReview: "Validate and review",
    verified:
      "Local validation passed. The account has not been created; the deployment review is next.",
  },
  validation: {
    tokenRequired: "Enter a scoped Cloudflare API token.",
    tokenShort: "This token is too short to be a Cloudflare API token.",
    tokenWhitespace: "A Cloudflare API token cannot contain whitespace.",
    emailRequired: "Enter the Cloudflare account email.",
    emailInvalid: "Enter a valid email address.",
    apiKeyRequired: "Enter the Global API Key.",
    apiKeyShort: "This key is too short to be a Cloudflare Global API Key.",
    apiKeyWhitespace: "The Global API Key cannot contain whitespace.",
    adminEmail: "Enter a valid email address.",
    adminName: "Enter the administrator's name.",
    adminPassword: "Use a password with at least 12 characters.",
    adminConfirm: "The passwords do not match.",
    storageClientId: "Enter the OAuth client ID from the Google Cloud console.",
    storageClientIdShort: "This does not look like a Google OAuth client ID.",
    storageSecret: "Enter the OAuth client secret.",
    storageSecretShort: "This client secret is too short.",
  },
  review: {
    title: "Deployment plan",
    intro:
      "The plan is computed from the manifest and live account inventory. Repeated planning against unchanged configuration produces the same logical plan.",
    computing: "Computing plan…",
    retry: "Retry plan",
    manifest: "Manifest",
    environment: "Environment",
    observedState: "Observed state",
    action: "Action",
    resource: "Resource",
    name: "Name",
    details: "Details",
    destructive: "destructive",
    notImplemented: "not implemented",
    blocked:
      "This plan is blocked and cannot be applied. Resolve the blocked actions first.",
    storageTitle: "Storage provider",
    storageOk: (account: string) => `Google Drive verified as ${account}.`,
    storageNoAccount: "Google Drive connection verified.",
    storageQuota: (usedPercent: number) => `Google Drive quota in use: ${usedPercent}%.`,
    storageBlocked:
      "Google Drive must be connected and verified before deployment. Reconnect it in the storage step.",
    storageErrorLabel: "Storage check error",
    destructiveConfirm: (count: number) =>
      `I understand this plan contains destructive changes (${count}) and want to review the confirmation step.`,
    continueToConfirmation: "Continue to confirmation",
    actions: {
      create: "create",
      update: "update",
      reuse: "reuse",
      skip: "skip",
      provided: "provided",
      blocked: "blocked",
    } as Record<string, string>,
    observed: {
      cloudflare: "Cloudflare",
      "local-state": "local state",
      empty: "empty",
    } as Record<string, string>,
  },
  plan: {
    headline: (plan: PlanLike): string =>
      [
        `${plan.summary.create} create`,
        `${plan.summary.update} update`,
        `${plan.summary.reuse} reuse`,
        `${plan.summary.skip} skip`,
        `${plan.summary.provided ?? 0} provided`,
        `${plan.summary.blocked} blocked`,
      ].join(" · "),
    reason: (action: {
      type: string;
      action: string;
      destructive: boolean;
      implemented: boolean;
      resourceName: string;
      reason: string;
      id: string;
    }): string => {
      if (action.action === "skip") return "Component is disabled for this environment.";
      if (action.action === "provided") {
        return "Google Drive is the storage provider; this component needs no R2 bucket.";
      }
      if (action.type === "database") {
        return action.action === "reuse"
          ? "Database already exists; it will be reused."
          : "Database will be created.";
      }
      if (action.type === "bucket") {
        if (action.action === "blocked") {
          return "Public bucket access policies are not implemented; Kinova requires private media buckets.";
        }
        return action.action === "reuse"
          ? "Bucket already exists; it will be reused."
          : "Private bucket will be created.";
      }
      const version = action.reason.match(/\d+\.\d+\.\d+/)?.[0];
      if (action.action === "create") {
        return version ? `Worker will be deployed at version ${version}.` : "Worker will be deployed.";
      }
      if (action.action === "update") {
        const versions = action.reason.match(/\d+\.\d+\.\d+/g) ?? [];
        if (action.destructive && versions.length >= 2) {
          return `Downgrade from ${versions[0]} to ${versions[1]} requires explicit confirmation.`;
        }
        return version ? `Worker will be updated to version ${version}.` : "Worker will be updated.";
      }
      return action.reason;
    },
  },
  deploy: {
    title: "Confirm deployment",
    intro:
      "Applying the plan creates or updates real Cloudflare resources in the selected account, deploys the core API worker with Wrangler, then runs health checks against the deployed URL.",
    environment: "Environment",
    productVersion: "Product version",
    plan: "Plan",
    confirmLabel: "Type DEPLOY to confirm",
    destructiveConfirm: "Confirm the destructive changes flagged in the plan.",
    deploying: "Deploying…",
    deploy: "Deploy Kinova",
    retry: "Retry deployment",
    errorIntro:
      "Check the credential permissions and the terminal output. Nothing is reported as deployed until the real operation succeeds.",
    progress: "Applying the deployment plan and running health checks…",
    failure: (code: string): string => {
      switch (code) {
        case "validation-failed":
          return "The manifest validation failed, so nothing was deployed.";
        case "confirmation-required":
          return 'The deployment was not confirmed. Type "DEPLOY" to proceed.';
        case "credentials-required":
          return "Cloudflare credentials were not validated in this setup session.";
        case "plan-blocked":
          return "The deployment plan contains blocked actions.";
        case "confirmation-required-destructive":
          return "The plan contains destructive changes that were not confirmed.";
        case "action-failed":
          return "A Cloudflare operation failed. Completed actions are listed above; later actions were not started.";
        case "deployment-error":
          return "The deployment stopped with an unexpected error.";
        default:
          return "The deployment did not complete.";
      }
    },
  },
  result: {
    title: "Deployment result",
    status: "Status",
    statuses: {
      deployed: "deployed",
      degraded: "degraded",
      failed: "failed",
    } as Record<string, string>,
    degraded:
      "Infrastructure actions succeeded, but one or more health checks did not return the expected status. The installation is recorded as degraded.",
    workerUrl: "Worker URL",
    noWorkerUrl:
      "Wrangler did not report a workers.dev URL. Confirm the worker route in the Cloudflare dashboard and run the health checks again from a later phase.",
    applied: "Applied actions",
    appliedStatus: "Status",
    type: "Type",
    resource: "Resource",
    appliedStatuses: {
      applied: "applied",
      reused: "reused",
      skipped: "skipped",
      provided: "provided",
    } as Record<string, string>,
    postDeploy: "Worker secrets and migrations",
    secretsUploaded: "Secrets uploaded",
    migrationsApplied: "Migrations applied",
    adminToken: "Temporary administrator token",
    adminTokenNote:
      "The file API requires this token as a Bearer credential until member accounts are implemented. It is shown only for this setup session and is not stored by the installer. Save it before leaving this page.",
    copy: "Copy",
    copied: "Copied",
    health: "Health checks",
    healthEmpty: "No health checks were declared for this environment.",
    component: "Component",
    path: "Path",
    expected: "Expected",
    observed: "Observed",
    update: "Update status",
    updateNote:
      "The update checker is read-only in this phase. The trusted update executor is designed but not implemented, so the dashboard cannot apply updates yet.",
    checkUpdates: "Check for updates",
    checkingUpdates: "Checking GitHub Releases…",
    installed: "Installed",
    latest: "Latest",
    compatibility: {
      "up-to-date": "up-to-date",
      "update-available": "update available",
      "update-required": "update required",
      blocked: "blocked",
    } as Record<string, string>,
    notDone: "What this phase did not do",
    notDoneItems: [
      "The administrator account was validated locally but not created.",
      "File bytes live in the connected Google Drive; member sign-in and per-member file permissions are planned for a later phase.",
      "Later schema changes ship with product updates; this installer applies the migration set included with its version.",
      "Installer cleanup is deferred until the update executor exists.",
    ],
    startAnother: "Start another setup",
  },
  errors: {
    bootTitle: "Kinova Setup",
    bootNote:
      "Confirm the installer process is still running and that you opened the URL printed in your terminal. The setup server only accepts loopback connections.",
    request: (status: number) => `The local setup server returned HTTP ${status}.`,
    generic: "The operation could not be completed.",
    setupSession: "Could not establish a local setup session.",
    csrf: "The setup session response did not include a CSRF token.",
    unavailable: "The setup server is unavailable.",
    statusLabel: "Error",
  },
};

export type Copy = typeof en;

const fa: Copy = {
  common: {
    appName: "کینووا",
    brandSub: "پلتفرم خصوصی خانواده",
    language: "زبان",
    english: "English",
    persian: "فارسی",
    help: "راهنما",
    close: "بستن",
    back: "بازگشت",
    continue: "ادامه",
    retry: "تلاش دوباره",
    recheck: "بررسی دوباره",
    loading: "در حال بارگذاری…",
    pass: "موفق",
    fail: "ناموفق",
    warn: "هشدار",
    ok: "سالم",
    failed: "ناموفق",
    valid: "معتبر",
    invalid: "نامعتبر",
    granted: "تأیید شد",
    missing: "ناموجود",
    none: "هیچ",
    noResponse: "بدون پاسخ",
    technicalDetails: "جزئیات فنی",
    error: "خطا",
    warning: "هشدار",
    stepOf: (current, total) => `گام ${current} از ${total}`,
    bootstrap: "نصب‌کننده اولیه — فاز ۱",
  },
  steps: {
    environment: {
      title: "محیط",
      summary: "پیش از اتصال به کلادفلر، ابزارهای محلی و مخزن پروژه را بررسی کنید.",
    },
    cloudflare: {
      title: "کلادفلر",
      summary: "با Global API Key یا API Token متصل شوید و حساب مقصد را انتخاب کنید.",
    },
    storage: {
      title: "فضای ذخیره‌سازی",
      summary: "حساب Google Drive ذخیره‌کنندهٔ فایل‌های خانواده را متصل کنید.",
    },
    administrator: {
      title: "مدیر",
      summary: "حساب مالک اولیه برای این نصب خانوادگی را مشخص کنید.",
    },
    review: {
      title: "بازبینی",
      summary: "نقشه واقعی استقرار و همه تغییرات منابع را بررسی کنید.",
    },
    deploy: {
      title: "استقرار",
      summary: "نقشه را تأیید و اجرا کنید، سپس ورکر مستقرشده را بررسی کنید.",
    },
    result: {
      title: "نتیجه",
      summary: "خلاصه استقرار، بررسی سلامت و وضعیت به‌روزرسانی.",
    },
  },
  sidebar: {
    note: "سرور نصب فقط روی 127.0.0.1 اجرا می‌شود. اطلاعات ورود کلادفلر فقط در حافظه همین فرایند می‌ماند و هرگز در حافظه مرورگر نوشته نمی‌شود.",
  },
  env: {
    title: "پیش‌نیازهای محلی",
    intro:
      "این بررسی‌ها روی همین دستگاه اجرا می‌شوند. نصب‌کننده گرافیکی به Node.js 24، npm، مانیفست معتبر استقرار و سورس ورکر اصلی نیاز دارد.",
    checking: "در حال بررسی محیط…",
    requiredFailed:
      "بررسی‌های الزامی ناموفق را برطرف کنید و سپس بررسی دوباره را اجرا کنید. بررسی اختیاری رابط فقط بر رابط مرورگر اثر دارد.",
    labels: {
      node: "Node.js 24 LTS یا جدیدتر",
      npm: "npm 11 یا جدیدتر",
      platform: "سیستم عامل پشتیبانی‌شده",
      manifest: "فایل مانیفست استقرار موجود است",
      worker: "سورس ورکر Core API موجود است",
      ui: "رابط گرافیکی نصب‌کننده ساخته شده است",
    },
    detail: (check) => {
      const version = check.detail.match(/\d+\.\d+\.\d+/)?.[0];
      switch (check.id) {
        case "node":
          return version ? `نسخه شناسایی‌شده Node.js: ${version}` : check.detail;
        case "npm":
          return version ? `نسخه شناسایی‌شده npm: ${version}` : "اجرای npm ممکن نشد.";
        case "platform": {
          const names: Record<string, string> = {
            win32: "ویندوز",
            darwin: "مک‌اواس",
            linux: "لینوکس",
          };
          return `پلتفرم شناسایی‌شده: ${names[check.detail] ?? check.detail}`;
        }
        case "ui":
          return check.ok ? check.detail : "برای ساخت رابط، فرمان npm run build را اجرا کنید.";
        default:
          return check.detail;
      }
    },
  },
  cloudflare: {
    title: "اتصال به کلادفلر",
    intro:
      "با Global API Key یا API Token متصل شوید. هر دو روش پشتیبانی می‌شوند، اما اطلاعات ورود و مسیر اعتبارسنجی متفاوتی دارند.",
    help: "راهنما",
    modeLabel: "روش احراز هویت",
    modes: {
      globalApiKey: {
        title: "Global API Key",
        description:
          "کلید سراسری و قدیمی حساب که همراه ایمیل حساب استفاده می‌شود. دسترسی گسترده دارد؛ آن را محرمانه نگه دارید.",
      },
      apiToken: {
        title: "API Token",
        description:
          "توکن محدود و قابل ابطال. به ایمیل نیاز ندارد و می‌توان آن را به همین حساب محدود کرد.",
      },
    },
    email: "ایمیل حساب کلادفلر",
    emailPlaceholder: "you@example.com",
    apiKey: "Global API Key",
    apiKeyPlaceholder: "مقدار Global API Key را وارد کنید",
    token: "Cloudflare API Token",
    tokenPlaceholder: "مقدار API Token را وارد کنید",
    validate: "اعتبارسنجی اطلاعات ورود",
    validating: "در حال اعتبارسنجی…",
    authMode: "روش احراز هویت",
    credentialStatus: "وضعیت اطلاعات ورود",
    credentialStatuses: {
      active: "فعال",
      invalid: "نامعتبر",
      disabled: "غیرفعال",
      expired: "منقضی",
      unknown: "نامشخص",
    } as Record<string, string>,
    signedInAs: "وارد شده به عنوان",
    accounts: "حساب‌های در دسترس",
    accountSelect: "حساب مقصد را انتخاب کنید",
    accountSelected: "انتخاب‌شده",
    singleAccount: "تنها حساب در دسترس به‌طور خودکار انتخاب شد.",
    multiAccount:
      "این اطلاعات ورود به چند حساب دسترسی دارد. حسابی را انتخاب کنید که کینووا باید در آن مستقر شود.",
    noAccounts:
      "این اطلاعات ورود به هیچ حساب کلادفلری دسترسی ندارد. ایمیل و کلید حساب یا محدوده حساب توکن را بررسی کنید.",
    permissions: "بررسی دسترسی خواندن",
    problems: "مشکلات",
    technicalNote:
      "کلادفلر پیام‌های فنی زیر را برگردانده است. این پیام‌ها همان‌گونه که دریافت شده‌اند نمایش داده می‌شوند و ترجمه نشده‌اند.",
    afterAuth:
      "اطلاعات ورود در برابر API زنده کلادفلر معتبرسنجی شد. برای تنظیم مدیر اولیه ادامه دهید.",
    authCaveat:
      "اعتبارسنجی موفق، معتبر بودن اطلاعات و دسترسی به حساب را تأیید می‌کند؛ اما تضمین نمی‌کند همه عملیات ایجاد یا استقرار بعدی موفق شوند. نتیجه هر عملیات جداگانه گزارش می‌شود.",
    editToClear:
      "با ویرایش هر فیلد اطلاعات ورود، نشست معتبرسنجی‌شده پاک می‌شود و باید دوباره اعتبارسنجی کنید.",
    targetEnvironment: "محیط مقصد",
    environments: {
      development: {
        label: "توسعه",
        description: "نام منابع پسوند -dev می‌گیرند. برای نخستین استقرار آزمایشی مناسب است.",
      },
      staging: {
        label: "آماده‌سازی",
        description: "نام منابع پسوند -staging می‌گیرند. انتشارها را پیش از تولید بررسی کنید.",
      },
      production: {
        label: "تولید",
        description: "نصب واقعی خانواده. از kinova-core و kinova-media استفاده می‌کند.",
      },
    },
  },
  storage: {
    title: "ذخیره‌سازی Google Drive",
    intro:
      "کینووا فایل‌های خانواده را در پوشه‌ای خصوصی در Google Drive خودتان نگه می‌دارد. این مرحله یک اتصال واقعی OAuth انجام می‌دهد و Refresh Token را فقط در حافظه فرایند نصب محلی نگه می‌دارد تا بعداً به‌عنوان Secret در ورکر بارگذاری شود.",
    provider: "سرویس‌دهنده",
    providerName: "Google Drive",
    helpTitle: "ساخت کلاینت OAuth گوگل",
    helpIntro:
      "این مراحل در کنسول Google Cloud انجام می‌شود. استفاده از Drive API رایگان است و هر حساب شخصی گوگل حدود ۱۵ گیگابایت فضای مشترک با Gmail و Photos دارد.",
    helpSteps: [
      "کنسول Google Cloud را باز کنید و یک پروژه بسازید (یا پروژه موجود را انتخاب کنید).",
      "Google Drive API را برای همان پروژه فعال کنید.",
      "صفحه رضایت OAuth را از نوع External تنظیم کنید، حساب گوگل خود را به‌عنوان کاربر آزمایشی اضافه کنید و تا زمانی که تأیید گوگل نمی‌خواهید، برنامه را در حالت Testing نگه دارید.",
      "یک OAuth Client ID از نوع Web application بسازید.",
      "نشانی Redirect URI نمایش‌داده‌شده در پایین را دقیقاً و بدون تغییر به فهرست Authorized redirect URIs همان کلاینت اضافه کنید.",
      "Client ID و Client Secret را در فیلدهای پایین کپی کنید.",
      "گزینه اتصال را بزنید، با همان حساب گوگلی که مالک فایل‌هاست وارد شوید و دسترسی به فایل‌های ساخته‌شده توسط کینووا را تأیید کنید.",
    ],
    consoleLink: "باز کردن کنسول Google Cloud",
    driveApiLink: "فعال‌سازی Google Drive API",
    credentialsLink: "ساخت اطلاعات ورود OAuth",
    redirectLabel: "Redirect URI مجاز",
    copy: "کپی",
    copied: "کپی شد",
    copyManual: "این نشانی را انتخاب و کپی کنید.",
    clientId: "OAuth Client ID",
    clientIdPlaceholder: "…apps.googleusercontent.com",
    clientSecret: "OAuth Client Secret",
    clientSecretPlaceholder: "مقدار Client Secret را وارد کنید",
    clientJson: "بارگذاری مقادیر از فایل JSON کلاینت",
    clientJsonHelp:
      "فایل client_secret_*.json را که از کنسول Google Cloud دانلود کرده‌اید انتخاب کنید. این فایل فقط در همین مرورگر پردازش می‌شود؛ بقیه محتوای آن نگه داشته یا ارسال نمی‌شود.",
    clientJsonSuccess: (type: GoogleClientType): string =>
      type === "web"
        ? "مقادیر از فایل کلاینت Web خوانده شد. Redirect URI آن با این نصب‌کننده مطابقت دارد."
        : "مقادیر از فایل کلاینت Installed خوانده شد. گوگل از طریق نشانی Loopback به این نصب‌کننده هدایت می‌کند.",
    clientJsonFix:
      "کنسول Google Cloud را باز کنید، به APIs & Services و سپس Credentials بروید، همین کلاینت OAuth را ویرایش کنید و نشانی Redirect URI نمایش‌داده‌شده در بالا را دقیقاً همان‌طور که نوشته شده اضافه کنید.",
    clientJsonError: {
      "invalid-json": "فایل انتخاب‌شده JSON معتبری نیست.",
      "unknown-structure":
        "این فایل، فایل کلاینت OAuth گوگل نیست. باید بخشی با نام web یا installed داشته باشد.",
      "missing-client-id": "فایل مقدار client_id ندارد.",
      "missing-client-secret": "فایل مقدار client_secret ندارد.",
      "invalid-auth-uri": "مقدار auth_uri در فایل، رشته معتبری نیست.",
      "invalid-token-uri": "مقدار token_uri در فایل، رشته معتبری نیست.",
      "invalid-redirect-uris": "مقدار redirect_uris در فایل، فهرستی از نشانی‌ها نیست.",
      "redirect-mismatch": "این فایل اجازه Redirect URI موردنیاز این نصب‌کننده را نمی‌دهد.",
    } as Record<GoogleClientJsonErrorCode, string>,
    connect: "اتصال Google Drive",
    connecting: "در حال انتقال به گوگل…",
    reconnect: "اتصال دوباره Google Drive",
    changeAccount: "اتصال حساب دیگر",
    disconnect: "قطع اتصال",
    disconnecting: "در حال قطع اتصال…",
    test: "آپلود فایل آزمایشی",
    testing: "در حال آزمایش آپلود، دانلود و حذف…",
    testOk: (fileName: string) => `آپلود، دانلود و حذف با موفقیت انجام شد (${fileName}).`,
    statusConnected: "متصل",
    statusDisconnected: "متصل نیست",
    statusReconnect: "نیاز به اتصال دوباره",
    account: "حساب گوگل",
    quota: "سهمیه Drive",
    quotaUnlimited: "سقف مشخصی گزارش نشده است",
    quotaUsage: (used: string, total: string) => `${used} از ${total}`,
    quotaRemaining: (remaining: string) => `${remaining} باقی مانده`,
    quotaShared:
      "این همان ۱۵ گیگابایت مشترک Drive، Gmail و Photos در این حساب گوگل است.",
    folder: "پوشه کینووا",
    warning: {
      ok: "فضای کافی در Drive وجود دارد.",
      warning: "فضای Drive در حال پر شدن است. آپلودهای بزرگ ممکن است به‌زودی ناموفق شوند.",
      critical: "Drive تقریباً پر است. پیش از آپلود، فضا آزاد کنید یا از حساب گوگل دیگری استفاده کنید.",
      full: "Drive پر است. تا آزاد شدن فضا یا اتصال حساب دیگر، آپلودها ناموفق خواهند بود.",
    } as Record<QuotaWarningLevel, string>,
    notice: {
      connected: "Google Drive متصل شد.",
      denied: "ورود گوگل لغو شد. هیچ تغییری اعمال نشد.",
      error: "مجوز گوگل کامل نشد. اتصال را دوباره آغاز کنید.",
    } as Record<"connected" | "denied" | "error", string>,
    reconnectRequired:
      "گوگل توکن ذخیره‌شده را رد کرد. برای ادامه دوباره متصل شوید؛ تنظیمات کلاینت حفظ شده است.",
    required:
      "برای ادامه Google Drive را متصل کنید. این فضای ذخیره‌سازی پیش‌فرض نصب‌های جدید است.",
    security:
      "نصب‌کننده Refresh Token را فقط به همین سرور محلی می‌فرستد، در حافظه نگه می‌دارد و بعداً به‌عنوان Secret در ورکر بارگذاری می‌کند. این مقدار هرگز در حافظه مرورگر، نشانی، لاگ یا فایل تنظیمات نوشته نمی‌شود.",
    secretsNotStored: "Client Secret فقط در حافظه همین فرایند نصب نگه داشته می‌شود.",
    configuredHint:
      "کلاینت OAuth برای این نشست نصب ذخیره شده است. بدون ورود دوباره، اتصال را تکرار یا حساب را عوض کنید.",
    lastError: "آخرین خطای گوگل",
  },
  help: {
    title: "دریافت اطلاعات ورود کلادفلر",
    intro: "این مراحل را در داشبورد کلادفلر دنبال کنید و سپس به کینووا بازگردید.",
    steps: [
      "نشانی https://dash.cloudflare.com/ را باز کنید و به حسابی که دامنه را در اختیار دارد وارد شوید.",
      "منوی پروفایل خود را باز کنید و گزینه My Profile را انتخاب کنید.",
      "صفحه API Tokens را باز کنید؛ بخش API Keys نیز در همین صفحه قرار دارد.",
      "بخش API Keys و سپس ردیف Global API Key را پیدا کنید و View را بزنید.",
      "تأیید هویتی را که کلادفلر درخواست می‌کند کامل کنید.",
      "مقدار Global API Key و ایمیل همین حساب کلادفلر را کپی کنید.",
      "به کینووا بازگردید، Global API Key را انتخاب کنید، ایمیل و کلید را وارد کنید و اعتبارسنجی را بزنید.",
    ],
    dashboardLink: "باز کردن داشبورد کلادفلر",
    keysDocsLink: "مستندات رسمی Global API Key",
    tokensDocsLink: "مستندات رسمی API Token",
    globalKeyTitle: "Global API Key چیست؟",
    globalKeyText:
      "کلید سراسری و قدیمی حساب است که فقط همراه ایمیل حساب و با سرآیندهای X-Auth-Email و X-Auth-Key کار می‌کند. دسترسی گسترده دارد؛ آن را مانند گذرواژه محافظت کنید.",
    tokenTitle: "API Token چیست؟",
    tokenText:
      "توکن محدود و قابل ابطال است که با احراز هویت Bearer استفاده می‌شود. به ایمیل نیاز ندارد و می‌توان آن را به عملیات مشخصی محدود کرد.",
    distinction:
      "Global API Key و API Token جایگزین یکدیگر نیستند. یکی را در فیلد دیگری وارد نکنید و Global API Key را به‌عنوان توکن Bearer ارسال نکنید.",
    security:
      "کینووا این مقادیر را فقط در حافظه فرایند نصب‌کننده محلی نگه می‌دارد. آنها هرگز در مرورگر، فایل تنظیمات، نشانی اینترنتی یا آرگومان خط فرمان ذخیره نمی‌شوند.",
  },
  admin: {
    title: "مدیر اولیه",
    intro:
      "این مقادیر فقط در همین زبانه مرورگر بررسی می‌شوند. ساخت حساب مدیر برای فاز بعدی برنامه‌ریزی شده است؛ بنابراین این نصب‌کننده حساب را نمی‌سازد و گذرواژه را ذخیره نمی‌کند.",
    email: "نشانی ایمیل",
    name: "نام و نام خانوادگی",
    password: "گذرواژه (دست‌کم ۱۲ نویسه)",
    confirmPassword: "تکرار گذرواژه",
    validateAndReview: "اعتبارسنجی و بازبینی",
    verified: "بررسی محلی موفق بود. حساب ساخته نشده است؛ مرحله بعد بازبینی استقرار است.",
  },
  validation: {
    tokenRequired: "توکن API کلادفلر را وارد کنید.",
    tokenShort: "این توکن برای API Token کلادفلر کوتاه‌تر از حد لازم است.",
    tokenWhitespace: "توکن API کلادفلر نمی‌تواند فاصله داشته باشد.",
    emailRequired: "ایمیل حساب کلادفلر را وارد کنید.",
    emailInvalid: "یک نشانی ایمیل معتبر وارد کنید.",
    apiKeyRequired: "مقدار Global API Key را وارد کنید.",
    apiKeyShort: "این کلید برای Global API Key کلادفلر کوتاه‌تر از حد لازم است.",
    apiKeyWhitespace: "Global API Key نمی‌تواند فاصله داشته باشد.",
    adminEmail: "یک نشانی ایمیل معتبر وارد کنید.",
    adminName: "نام مدیر را وارد کنید.",
    adminPassword: "گذرواژه‌ای با دست‌کم ۱۲ نویسه انتخاب کنید.",
    adminConfirm: "گذرواژه‌ها یکسان نیستند.",
    storageClientId: "OAuth Client ID را از کنسول Google Cloud وارد کنید.",
    storageClientIdShort: "این مقدار شبیه OAuth Client ID گوگل نیست.",
    storageSecret: "OAuth Client Secret را وارد کنید.",
    storageSecretShort: "این Client Secret کوتاه‌تر از حد لازم است.",
  },
  review: {
    title: "نقشه استقرار",
    intro:
      "نقشه از مانیفست و فهرست زنده حساب ساخته می‌شود. اجرای دوباره برنامه‌ریزی با تنظیمات بدون تغییر، نقشه منطقی یکسانی تولید می‌کند.",
    computing: "در حال محاسبه نقشه…",
    retry: "تلاش دوباره برای نقشه",
    manifest: "مانیفست",
    environment: "محیط",
    observedState: "وضعیت مشاهده‌شده",
    action: "عملیات",
    resource: "منبع",
    name: "نام",
    details: "جزئیات",
    destructive: "تخریبی",
    notImplemented: "پیاده‌سازی نشده",
    blocked: "این نقشه مسدود است و اجرا نمی‌شود. ابتدا عملیات مسدود را برطرف کنید.",
    storageTitle: "سرویس ذخیره‌سازی",
    storageOk: (account) => `Google Drive با حساب ${account} تأیید شد.`,
    storageNoAccount: "اتصال Google Drive تأیید شد.",
    storageQuota: (usedPercent) => `سهمیه مصرف‌شده Google Drive: ${usedPercent}٪.`,
    storageBlocked:
      "پیش از استقرار، اتصال Google Drive باید برقرار و تأیید شود. آن را در مرحله فضای ذخیره‌سازی دوباره متصل کنید.",
    storageErrorLabel: "خطای بررسی ذخیره‌سازی",
    destructiveConfirm: (count) =>
      `می‌دانم این نقشه ${count} تغییر تخریبی دارد و می‌خواهم مرحله تأیید را ببینم.`,
    continueToConfirmation: "ادامه به تأیید",
    actions: {
      create: "ایجاد",
      update: "به‌روزرسانی",
      reuse: "استفاده مجدد",
      skip: "رد",
      provided: "تأمین‌شده",
      blocked: "مسدود",
    },
    observed: {
      cloudflare: "کلادفلر",
      "local-state": "وضعیت محلی",
      empty: "خالی",
    },
  },
  plan: {
    headline: (plan) =>
      [
        `${plan.summary.create} ایجاد`,
        `${plan.summary.update} به‌روزرسانی`,
        `${plan.summary.reuse} استفاده مجدد`,
        `${plan.summary.skip} رد`,
        `${plan.summary.provided ?? 0} تأمین‌شده`,
        `${plan.summary.blocked} مسدود`,
      ].join(" · "),
    reason: (action) => {
      if (action.action === "skip") return "این مؤلفه برای این محیط غیرفعال است.";
      if (action.action === "provided") {
        return "ذخیره‌سازی روی Google Drive است؛ این مؤلفه به سبد R2 نیاز ندارد.";
      }
      if (action.type === "database") {
        return action.action === "reuse"
          ? "پایگاه داده از قبل وجود دارد و دوباره استفاده می‌شود."
          : "پایگاه داده ساخته می‌شود.";
      }
      if (action.type === "bucket") {
        if (action.action === "blocked") {
          return "دسترسی عمومی به سبد ذخیره‌سازی پیاده‌سازی نشده است؛ کینووا به سبد خصوصی نیاز دارد.";
        }
        return action.action === "reuse"
          ? "سبد ذخیره‌سازی از قبل وجود دارد و دوباره استفاده می‌شود."
          : "سبد ذخیره‌سازی خصوصی ساخته می‌شود.";
      }
      const version = action.reason.match(/\d+\.\d+\.\d+/)?.[0];
      if (action.action === "create") {
        return version ? `ورکر با نسخه ${version} مستقر می‌شود.` : "ورکر مستقر می‌شود.";
      }
      if (action.action === "update") {
        const versions = action.reason.match(/\d+\.\d+\.\d+/g) ?? [];
        if (action.destructive && versions.length >= 2) {
          return `تنزل از نسخه ${versions[0]} به ${versions[1]} به تأیید صریح نیاز دارد.`;
        }
        return version ? `ورکر به نسخه ${version} به‌روزرسانی می‌شود.` : "ورکر به‌روزرسانی می‌شود.";
      }
      return action.reason;
    },
  },
  deploy: {
    title: "تأیید استقرار",
    intro:
      "اجرای نقشه، منابع واقعی کلادفلر را در حساب انتخاب‌شده ایجاد یا به‌روزرسانی می‌کند، ورکر Core API را با Wrangler مستقر می‌کند و سپس بررسی سلامت را روی نشانی استقرار اجرا می‌کند.",
    environment: "محیط",
    productVersion: "نسخه محصول",
    plan: "نقشه",
    confirmLabel: "برای تأیید عبارت DEPLOY را وارد کنید",
    destructiveConfirm: "تغییرات تخریبی مشخص‌شده در نقشه را تأیید می‌کنم.",
    deploying: "در حال استقرار…",
    deploy: "استقرار کینووا",
    retry: "تلاش دوباره برای استقرار",
    errorIntro:
      "دسترسی‌های اطلاعات ورود و خروجی ترمینال را بررسی کنید. تا زمانی که عملیات واقعی موفق نشود، هیچ چیز مستقر گزارش نمی‌شود.",
    progress: "در حال اجرای نقشه استقرار و بررسی سلامت…",
    failure: (code) => {
      switch (code) {
        case "validation-failed":
          return "اعتبارسنجی مانیفست ناموفق بود؛ هیچ چیز مستقر نشد.";
        case "confirmation-required":
          return 'استقرار تأیید نشد. برای ادامه عبارت "DEPLOY" را وارد کنید.';
        case "credentials-required":
          return "اطلاعات ورود کلادفلر در این نشست نصب اعتبارسنجی نشده است.";
        case "plan-blocked":
          return "نقشه استقرار عملیات مسدود دارد.";
        case "confirmation-required-destructive":
          return "نقشه تغییرات تخریبی دارد که تأیید نشده‌اند.";
        case "action-failed":
          return "یکی از عملیات کلادفلر ناموفق بود. عملیات تکمیل‌شده در بالا فهرست شده و عملیات بعدی اجرا نشده است.";
        case "deployment-error":
          return "استقرار با خطای پیش‌بینی‌نشده متوقف شد.";
        default:
          return "استقرار کامل نشد.";
      }
    },
  },
  result: {
    title: "نتیجه استقرار",
    status: "وضعیت",
    statuses: {
      deployed: "مستقر شد",
      degraded: "ناقص",
      failed: "ناموفق",
    },
    degraded:
      "عملیات زیرساخت موفق بود، اما یک یا چند بررسی سلامت وضعیت مورد انتظار را برنگرداندند. نصب به‌صورت ناقص ثبت می‌شود.",
    workerUrl: "نشانی ورکر",
    noWorkerUrl:
      "Wrangler نشانی workers.dev گزارش نکرد. مسیر ورکر را در داشبورد کلادفلر بررسی کنید و بررسی سلامت را در فاز بعدی دوباره اجرا کنید.",
    applied: "عملیات اجراشده",
    appliedStatus: "وضعیت",
    type: "نوع",
    resource: "منبع",
    appliedStatuses: {
      applied: "اجرا شد",
      reused: "دوباره استفاده شد",
      skipped: "رد شد",
      provided: "تأمین‌شده",
    },
    postDeploy: "Secretهای ورکر و مهاجرت‌ها",
    secretsUploaded: "Secretهای بارگذاری‌شده",
    migrationsApplied: "مهاجرت‌های اجراشده",
    adminToken: "توکن موقت مدیر",
    adminTokenNote:
      "تا زمانی که حساب اعضا پیاده‌سازی شود، API فایل‌ها این توکن را به‌عنوان Bearer نیاز دارد. این توکن فقط برای همین نشست نصب نمایش داده می‌شود و نصب‌کننده آن را ذخیره نمی‌کند. پیش از ترک این صفحه آن را در جای امنی نگه دارید.",
    copy: "کپی",
    copied: "کپی شد",
    health: "بررسی‌های سلامت",
    healthEmpty: "برای این محیط هیچ بررسی سلامتی تعریف نشده است.",
    component: "مؤلفه",
    path: "مسیر",
    expected: "انتظار",
    observed: "مشاهده",
    update: "وضعیت به‌روزرسانی",
    updateNote:
      "بررسی به‌روزرسانی در این فاز فقط خواندنی است. اجراکننده مورد اعتماد به‌روزرسانی طراحی شده اما پیاده‌سازی نشده است؛ بنابراین داشبورد هنوز نمی‌تواند به‌روزرسانی اعمال کند.",
    checkUpdates: "بررسی به‌روزرسانی",
    checkingUpdates: "در حال بررسی انتشارهای گیت‌هاب…",
    installed: "نصب‌شده",
    latest: "آخرین",
    compatibility: {
      "up-to-date": "به‌روز",
      "update-available": "به‌روزرسانی موجود است",
      "update-required": "به‌روزرسانی الزامی است",
      blocked: "مسدود",
    },
    notDone: "کارهایی که این فاز انجام نداد",
    notDoneItems: [
      "حساب مدیر به‌صورت محلی بررسی شد اما ساخته نشد.",
      "محتوای فایل‌ها در Google Drive متصل‌شده قرار می‌گیرد؛ ورود اعضا و مجوز فایل هر عضو برای فاز بعدی برنامه‌ریزی شده است.",
      "تغییرات بعدی طرح با به‌روزرسانی محصول ارائه می‌شوند؛ این نصب‌کننده مجموعه مهاجرت همراه نسخه خود را اعمال می‌کند.",
      "پاک‌سازی نصب‌کننده تا زمانی که اجراکننده به‌روزرسانی ساخته شود به تعویق افتاده است.",
    ],
    startAnother: "شروع نصب دیگر",
  },
  errors: {
    bootTitle: "راه‌اندازی کینووا",
    bootNote:
      "مطمئن شوید فرایند نصب‌کننده هنوز در حال اجراست و نشانی چاپ‌شده در ترمینال را باز کرده‌اید. سرور نصب فقط اتصال‌های محلی (loopback) را می‌پذیرد.",
    request: (status) => `سرور نصب محلی پاسخ HTTP ${status} برگرداند.`,
    generic: "عملیات کامل نشد.",
    setupSession: "ساخت نشست محلی نصب ممکن نشد.",
    csrf: "پاسخ نشست، توکن CSRF نداشت.",
    unavailable: "سرور نصب در دسترس نیست.",
    statusLabel: "خطا",
  },
};

export const copy: Record<Language, Copy> = { en, fa };

export function planHeadline(plan: PlanLike, language: Language): string {
  return copy[language].plan.headline(plan);
}

export function planActionReason(action: PlanLike["actions"][number], language: Language): string {
  return copy[language].plan.reason(action);
}

export function updateReason(reason: string, language: Language): string {
  if (language === "en") return reason;
  if (reason === "No published release metadata is available.") {
    return "فراداده انتشار منتشرشده‌ای در دسترس نیست.";
  }
  if (reason === "The installed version matches the latest published release.") {
    return "نسخه نصب‌شده با آخرین انتشار منتشرشده یکسان است.";
  }
  const newer = reason.match(
    /^Installed version (\S+) is newer than the latest published release (\S+)\.$/,
  );
  if (newer) {
    return `نسخه نصب‌شده ${newer[1]} از آخرین انتشار ${newer[2]} جدیدتر است.`;
  }
  const minimum = reason.match(
    /^Installed version (\S+) is below the minimum supported version (\S+) required for this update\.$/,
  );
  if (minimum) {
    return `نسخه نصب‌شده ${minimum[1]} پایین‌تر از حداقل نسخه پشتیبانی‌شده ${minimum[2]} برای این به‌روزرسانی است.`;
  }
  const required = reason.match(/^Version (\S+) is marked as required\.$/);
  if (required) {
    return `نسخه ${required[1]} الزامی علامت‌گذاری شده است.`;
  }
  const available = reason.match(/^Version (\S+) is available\.$/);
  if (available) {
    return `نسخه ${available[1]} در دسترس است.`;
  }
  return reason;
}
