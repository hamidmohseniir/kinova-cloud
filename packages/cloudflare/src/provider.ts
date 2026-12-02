import { CloudflareApi, type CloudflareAccount, type CloudflareAuthMode } from "./client.js";

export interface Inventory {
  databases: { name: string; uuid: string }[];
  buckets: { name: string }[];
  workers: { name: string }[];
}

export interface InventoryOptions {
  /** R2 is only required when the target environment enables a bucket. */
  buckets?: boolean;
}

export interface DiagnoseOptions {
  /** Probe R2 read access only when the product actually uses R2 buckets. */
  checkR2?: boolean;
}

export interface PermissionCheck {
  scope: string;
  ok: boolean;
  message: string;
}

export interface AccountDiagnostics {
  account: CloudflareAccount;
  permissions: PermissionCheck[];
}

export interface CloudflareIdentity {
  id: string;
  email?: string;
}

export interface DiagnosticsReport {
  authMode: CloudflareAuthMode;
  credentialsValid: boolean;
  credentialStatus: string;
  identity?: CloudflareIdentity;
  accounts: AccountDiagnostics[];
  selectedAccountId?: string;
  problems: string[];
}

export class CloudflareProvider {
  readonly #api: CloudflareApi;

  constructor(api: CloudflareApi) {
    this.#api = api;
  }

  get api(): CloudflareApi {
    return this.#api;
  }

  get authMode(): CloudflareAuthMode {
    return this.#api.authMode;
  }

  verifyCredentials() {
    return this.#api.verifyCredentials();
  }

  async discoverAccount(preferredAccountId?: string): Promise<CloudflareAccount> {
    const accounts = await this.#api.listAccounts();
    if (accounts.length === 0) {
      throw new Error(
        "These Cloudflare credentials cannot access any account. Confirm the account email and key or the token's account scope.",
      );
    }
    if (preferredAccountId) {
      const match = accounts.find((account) => account.id === preferredAccountId);
      if (!match) {
        throw new Error(
          `Account ${preferredAccountId} is not accessible with these Cloudflare credentials.`,
        );
      }
      return match;
    }
    if (accounts.length > 1) {
      throw new Error(
        "These Cloudflare credentials can access multiple accounts. Select one account before continuing.",
      );
    }
    return accounts[0]!;
  }

  async inventory(accountId: string, options: InventoryOptions = {}): Promise<Inventory> {
    const includeBuckets = options.buckets !== false;
    const [databases, buckets, workers] = await Promise.all([
      this.#api.listD1Databases(accountId),
      includeBuckets ? this.#api.listR2Buckets(accountId) : Promise.resolve([]),
      this.#api.listWorkers(accountId),
    ]);
    return {
      databases: databases.map((database) => ({ name: database.name, uuid: database.uuid })),
      buckets: buckets.map((bucket) => ({ name: bucket.name })),
      workers: workers.map((worker) => ({ name: worker.id })),
    };
  }

  #redact(error: unknown): string {
    return this.#api.redact(error instanceof Error ? error.message : String(error));
  }

  async diagnose(
    preferredAccountId?: string,
    options: DiagnoseOptions = {},
  ): Promise<DiagnosticsReport> {
    const authMode = this.#api.authMode;
    const problems: string[] = [];
    let credentialStatus = "invalid";
    let identity: CloudflareIdentity | undefined;
    try {
      const verification = await this.#api.verifyCredentials();
      credentialStatus = verification.status;
      if (verification.status !== "active") {
        problems.push(`The credential status is "${verification.status}".`);
      } else if (verification.id) {
        identity = {
          id: verification.id,
          ...(verification.email ? { email: verification.email } : {}),
        };
      }
    } catch (error) {
      problems.push(this.#redact(error));
      return { authMode, credentialsValid: false, credentialStatus, accounts: [], problems };
    }

    let accounts: CloudflareAccount[] = [];
    try {
      accounts = await this.#api.listAccounts();
    } catch (error) {
      problems.push(this.#redact(error));
    }
    if (accounts.length === 0) {
      problems.push("No Cloudflare accounts are accessible with these credentials.");
    }

    const diagnostics: AccountDiagnostics[] = [];
    for (const account of accounts) {
      const permissions: PermissionCheck[] = [];
      const check = async (scope: string, action: () => Promise<unknown>) => {
        try {
          await action();
          permissions.push({ scope, ok: true, message: "Access confirmed." });
        } catch (error) {
          permissions.push({ scope, ok: false, message: this.#redact(error) });
        }
      };

      await check("Workers Scripts:Read", () => this.#api.listWorkers(account.id));
      await check("D1:Read", () => this.#api.listD1Databases(account.id));
      if (options.checkR2 !== false) {
        await check("Workers R2 Storage:Read", () => this.#api.listR2Buckets(account.id));
      }

      diagnostics.push({ account, permissions });
    }

    let selectedAccountId: string | undefined;
    const preferred = preferredAccountId?.trim();
    if (preferred) {
      if (accounts.some((account) => account.id === preferred)) {
        selectedAccountId = preferred;
      } else {
        problems.push(
          `The configured account ${preferred} is not accessible with these Cloudflare credentials.`,
        );
      }
    } else if (accounts.length === 1) {
      selectedAccountId = accounts[0]!.id;
    }

    return {
      authMode,
      credentialsValid: credentialStatus === "active",
      credentialStatus,
      ...(identity ? { identity } : {}),
      accounts: diagnostics,
      ...(selectedAccountId ? { selectedAccountId } : {}),
      problems,
    };
  }
}
