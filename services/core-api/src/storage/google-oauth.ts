import { StorageError } from "./errors.js";
import { redactSecrets } from "./redact.js";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export const GOOGLE_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const GOOGLE_DEFAULT_SCOPES = ["openid", "email", GOOGLE_DRIVE_SCOPE];

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const USERINFO_ENDPOINT = "https://openidconnect.googleapis.com/v1/userinfo";
const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const PKCE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";
const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface GoogleTokenSet {
  accessToken: string;
  refreshToken?: string;
  expiresInSeconds: number;
  scope?: string;
  tokenType: string;
}

export interface GoogleUserInfo {
  email?: string;
  name?: string;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let output = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0;
    const second = bytes[index + 1];
    const third = bytes[index + 2];
    output += BASE64_ALPHABET[first >> 2];
    output += BASE64_ALPHABET[((first & 0x03) << 4) | ((second ?? 0) >> 4)];
    if (second === undefined) break;
    output += BASE64_ALPHABET[((second & 0x0f) << 2) | ((third ?? 0) >> 6)];
    if (third === undefined) break;
    output += BASE64_ALPHABET[third & 0x3f];
  }
  return output.replace(/\+/g, "-").replace(/\//g, "_");
}

export function randomUrlSafeToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

export async function createPkcePair(): Promise<{ verifier: string; challenge: string }> {
  const bytes = new Uint8Array(48);
  crypto.getRandomValues(bytes);
  let verifier = "";
  for (const byte of bytes) {
    verifier += PKCE_ALPHABET[byte % PKCE_ALPHABET.length];
  }
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  return { verifier, challenge: base64UrlEncode(digest) };
}

export function buildGoogleAuthUrl(options: {
  config: GoogleOAuthConfig;
  state: string;
  codeChallenge: string;
  scopes?: string[];
}): string {
  const url = new URL(AUTH_ENDPOINT);
  const scopes = options.scopes ?? GOOGLE_DEFAULT_SCOPES;
  url.searchParams.set("client_id", options.config.clientId);
  url.searchParams.set("redirect_uri", options.config.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", scopes.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("state", options.state);
  url.searchParams.set("code_challenge", options.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

function parseRetryAfter(headers: Headers): number | undefined {
  const value = headers.get("retry-after");
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

function describeTokenError(status: number, payload: unknown, secrets: Array<string | undefined>): string {
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    const description = typeof record.error_description === "string" ? record.error_description : "";
    const code = typeof record.error === "string" ? record.error : "";
    const message = description || code;
    if (message) return redactSecrets(message, secrets);
  }
  return `Google authorization failed (HTTP ${status}).`;
}

async function postToken(
  body: Record<string, string>,
  fetchImpl: FetchLike,
  secrets: Array<string | undefined>,
): Promise<{ status: number; headers: Headers; payload: unknown }> {
  let response: Response;
  try {
    response = await fetchImpl(TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams(body).toString(),
    });
  } catch (error) {
    throw new StorageError("network", "Could not reach Google authorization servers.", { cause: error });
  }
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  return { status: response.status, headers: response.headers, payload };
}

function tokenError(
  status: number,
  headers: Headers,
  payload: unknown,
  secrets: Array<string | undefined>,
): StorageError {
  const code =
    payload && typeof payload === "object" && typeof (payload as Record<string, unknown>).error === "string"
      ? ((payload as Record<string, unknown>).error as string)
      : "";
  if (code === "invalid_grant") {
    return new StorageError(
      "reconnect-required",
      "Google authorization expired or was revoked. Reconnect the Google account.",
      { status },
    );
  }
  if (status === 429) {
    return new StorageError("rate-limited", "Google is rate limiting authorization requests.", {
      status,
      retryAfterSeconds: parseRetryAfter(headers),
    });
  }
  if (status >= 500) {
    return new StorageError("network", "Google authorization servers are temporarily unavailable.", {
      status,
    });
  }
  return new StorageError("unauthorized", describeTokenError(status, payload, secrets), { status });
}

function toTokenSet(payload: unknown, secrets: Array<string | undefined>): GoogleTokenSet {
  if (!payload || typeof payload !== "object") {
    throw new StorageError("provider-error", "Google returned an unexpected token response.");
  }
  const record = payload as Record<string, unknown>;
  const accessToken = typeof record.access_token === "string" ? record.access_token : "";
  const refreshToken = typeof record.refresh_token === "string" ? record.refresh_token : undefined;
  const expiresIn = Number(record.expires_in);
  const tokenType = typeof record.token_type === "string" ? record.token_type : "Bearer";
  if (!accessToken) {
    throw new StorageError(
      "provider-error",
      redactSecrets("Google did not return an access token.", secrets),
    );
  }
  return {
    accessToken,
    ...(refreshToken ? { refreshToken } : {}),
    expiresInSeconds: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600,
    tokenType,
    ...(typeof record.scope === "string" ? { scope: record.scope } : {}),
  };
}

export async function exchangeGoogleAuthorizationCode(options: {
  config: GoogleOAuthConfig;
  code: string;
  codeVerifier: string;
  fetchImpl?: FetchLike;
}): Promise<GoogleTokenSet> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const secrets = [options.config.clientSecret, options.code, options.codeVerifier];
  const result = await postToken(
    {
      grant_type: "authorization_code",
      code: options.code,
      client_id: options.config.clientId,
      client_secret: options.config.clientSecret,
      redirect_uri: options.config.redirectUri,
      code_verifier: options.codeVerifier,
    },
    fetchImpl,
    secrets,
  );
  if (result.status < 200 || result.status >= 300) {
    throw tokenError(result.status, result.headers, result.payload, secrets);
  }
  return toTokenSet(result.payload, secrets);
}

export async function refreshGoogleAccessToken(options: {
  config: GoogleOAuthConfig;
  refreshToken: string;
  fetchImpl?: FetchLike;
}): Promise<GoogleTokenSet> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const secrets = [options.config.clientSecret, options.refreshToken];
  const result = await postToken(
    {
      grant_type: "refresh_token",
      refresh_token: options.refreshToken,
      client_id: options.config.clientId,
      client_secret: options.config.clientSecret,
    },
    fetchImpl,
    secrets,
  );
  if (result.status < 200 || result.status >= 300) {
    throw tokenError(result.status, result.headers, result.payload, secrets);
  }
  return toTokenSet(result.payload, secrets);
}

export async function fetchGoogleUserInfo(
  accessToken: string,
  fetchImpl: FetchLike = fetch,
): Promise<GoogleUserInfo> {
  let response: Response;
  try {
    response = await fetchImpl(USERINFO_ENDPOINT, {
      headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
    });
  } catch (error) {
    throw new StorageError("network", "Could not reach Google user information.", { cause: error });
  }
  if (response.status === 401) {
    throw new StorageError("unauthorized", "Google rejected the access token.", { status: 401 });
  }
  if (!response.ok) {
    throw new StorageError("provider-error", `Google user information failed (HTTP ${response.status}).`, {
      status: response.status,
    });
  }
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!payload || typeof payload !== "object") {
    throw new StorageError("provider-error", "Google returned an unexpected user information response.");
  }
  const record = payload as Record<string, unknown>;
  return {
    ...(typeof record.email === "string" ? { email: record.email } : {}),
    ...(typeof record.name === "string" ? { name: record.name } : {}),
  };
}

export { parseRetryAfter };
