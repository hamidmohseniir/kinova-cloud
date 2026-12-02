export type GoogleClientJsonErrorCode =
  | "invalid-json"
  | "unknown-structure"
  | "missing-client-id"
  | "missing-client-secret"
  | "invalid-auth-uri"
  | "invalid-token-uri"
  | "invalid-redirect-uris"
  | "redirect-mismatch";

export type GoogleClientType = "web" | "installed";

export interface GoogleClientJsonClient {
  type: GoogleClientType;
  clientId: string;
  clientSecret: string;
  redirectUris: string[];
}

export type GoogleClientJsonResult =
  | { ok: true; client: GoogleClientJsonClient; requiredRedirectUri: string }
  | { ok: false; code: GoogleClientJsonErrorCode; requiredRedirectUri: string };

const LOOPBACK_RE = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/.*)?$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Parses a Google OAuth `client_secret_*.json` file entirely in the browser.
 * Only the client ID and secret ever leave this function; the rest of the
 * file (project IDs, API keys, auth/token URIs) is validated, not retained.
 */
export function parseGoogleClientJson(
  raw: string,
  requiredRedirectUri: string,
): GoogleClientJsonResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, code: "invalid-json", requiredRedirectUri };
  }
  if (!isRecord(parsed) || (!isRecord(parsed.web) && !isRecord(parsed.installed))) {
    return { ok: false, code: "unknown-structure", requiredRedirectUri };
  }

  const type: GoogleClientType = isRecord(parsed.web) ? "web" : "installed";
  const config = (type === "web" ? parsed.web : parsed.installed) as Record<string, unknown>;

  const clientId = nonEmptyString(config.client_id);
  if (!clientId) return { ok: false, code: "missing-client-id", requiredRedirectUri };
  const clientSecret = nonEmptyString(config.client_secret);
  if (!clientSecret) return { ok: false, code: "missing-client-secret", requiredRedirectUri };

  if ("auth_uri" in config && typeof config.auth_uri !== "string") {
    return { ok: false, code: "invalid-auth-uri", requiredRedirectUri };
  }
  if ("token_uri" in config && typeof config.token_uri !== "string") {
    return { ok: false, code: "invalid-token-uri", requiredRedirectUri };
  }

  let redirectUris: string[] = [];
  if ("redirect_uris" in config) {
    const value = config.redirect_uris;
    if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
      return { ok: false, code: "invalid-redirect-uris", requiredRedirectUri };
    }
    redirectUris = (value as string[]).map((entry) => entry.trim()).filter((entry) => entry.length > 0);
  }

  if (type === "web") {
    if (!redirectUris.includes(requiredRedirectUri)) {
      return { ok: false, code: "redirect-mismatch", requiredRedirectUri };
    }
  } else if (redirectUris.length > 0) {
    const loopback = redirectUris.some(
      (uri) => uri === requiredRedirectUri || LOOPBACK_RE.test(uri),
    );
    if (!loopback) return { ok: false, code: "redirect-mismatch", requiredRedirectUri };
  }

  return {
    ok: true,
    client: { type, clientId, clientSecret, redirectUris },
    requiredRedirectUri,
  };
}
