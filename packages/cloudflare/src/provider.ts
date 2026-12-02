import { CloudflareApi, type CloudflareAccount } from "./client.js";
import { redactError } from "./redact.js";

export interface Inventory {
  databases: { name: string; uuid: string }[];
  buckets: { name: string }[];
  workers: { name: string }[];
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

export interface DiagnosticsReport {
  tokenValid: boolean;
  tokenStatus: string;
  accounts: AccountDiagnostics[];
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

  verifyToken() {
    return this.#api.verifyToken();
  }

  async discoverAccount(preferredAccountId?: string): Promise<CloudflareAccount> {
    const accounts = await this.#api.listAccounts();
    if (accounts.length === 0) {
      throw new Error(
        "The API token cannot access any Cloudflare accounts. Grant the token access to an account.",
      );
    }
    if (preferredAccountId) {
      const match = accounts.find((account) => account.id === preferredAccountId);
      if (!match) {
        throw new Error(`Account ${preferredAccountId} is not accessible with this token.`);
      }
      return match;
    }
    if (accounts.length > 1) {
      throw new Error(
        "The API token can access multiple accounts. Specify KINOVA_CLOUDFLARE_ACCOUNT_ID.",
      );
    }
    return accounts[0]!;
  }

  async inventory(accountId: string): Promise<Inventory> {
    const [databases, buckets, workers] = await Promise.all([
      this.#api.listD1Databases(accountId),
      this.#api.listR2Buckets(accountId),
      this.#api.listWorkers(accountId),
    ]);
    return {
      databases: databases.map((database) => ({ name: database.name, uuid: database.uuid })),
      buckets: buckets.map((bucket) => ({ name: bucket.name })),
      workers: workers.map((worker) => ({ name: worker.id })),
    };
  }

  async diagnose(): Promise<DiagnosticsReport> {
    const problems: string[] = [];
    let tokenStatus = "invalid";
    try {
      const verification = await this.#api.verifyToken();
      tokenStatus = verification.status;
      if (verification.status !== "active") {
        problems.push(`The API token status is "${verification.status}".`);
      }
    } catch (error) {
      problems.push(redactError(error));
      return { tokenValid: false, tokenStatus, accounts: [], problems };
    }

    let accounts: CloudflareAccount[] = [];
    try {
      accounts = await this.#api.listAccounts();
    } catch (error) {
      problems.push(redactError(error));
    }
    if (accounts.length === 0) {
      problems.push("No Cloudflare accounts are accessible with this token.");
    }

    const diagnostics: AccountDiagnostics[] = [];
    for (const account of accounts) {
      const permissions: PermissionCheck[] = [];
      const check = async (scope: string, action: () => Promise<unknown>) => {
        try {
          await action();
          permissions.push({ scope, ok: true, message: "Access confirmed." });
        } catch (error) {
          permissions.push({ scope, ok: false, message: redactError(error) });
        }
      };

      await check("Workers Scripts:Read", () => this.#api.listWorkers(account.id));
      await check("D1:Read", () => this.#api.listD1Databases(account.id));
      await check("Workers R2 Storage:Read", () => this.#api.listR2Buckets(account.id));

      diagnostics.push({ account, permissions });
    }

    return {
      tokenValid: tokenStatus === "active",
      tokenStatus,
      accounts: diagnostics,
      problems,
    };
  }
}
