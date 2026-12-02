import { describe, expect, it } from "vitest";
import { StorageError } from "./errors.js";
import {
  GOOGLE_DEFAULT_SCOPES,
  GOOGLE_DRIVE_SCOPE,
  buildGoogleAuthUrl,
  createPkcePair,
  exchangeGoogleAuthorizationCode,
  fetchGoogleUserInfo,
  refreshGoogleAccessToken,
} from "./google-oauth.js";

const config = {
  clientId: "client-id.apps.googleusercontent.com",
  clientSecret: "client-secret-value",
  redirectUri: "http://127.0.0.1:4399/api/storage/google/callback",
};

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function captureBody(init: RequestInit | undefined): URLSearchParams {
  return new URLSearchParams(typeof init?.body === "string" ? init.body : "");
}

async function codeForError(promise: Promise<unknown>): Promise<StorageError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(StorageError);
    return error as StorageError;
  }
  throw new Error("Expected the call to fail.");
}

describe("google oauth helpers", () => {
  it("creates a PKCE verifier and a matching S256 challenge", async () => {
    const { verifier, challenge } = await createPkcePair();
    expect(verifier).toHaveLength(48);
    expect(verifier).toMatch(/^[A-Za-z0-9._~-]+$/);
    const digest = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
    );
    let binary = "";
    for (const byte of digest) binary += String.fromCharCode(byte);
    const expected = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(challenge).toBe(expected);
  });

  it("builds an offline consent URL with the minimum Drive scope", () => {
    const url = new URL(
      buildGoogleAuthUrl({ config, state: "state-value", codeChallenge: "challenge-value" }),
    );
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("client_id")).toBe(config.clientId);
    expect(url.searchParams.get("redirect_uri")).toBe(config.redirectUri);
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("state")).toBe("state-value");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("scope")?.split(" ")).toEqual([...GOOGLE_DEFAULT_SCOPES]);
    expect(GOOGLE_DEFAULT_SCOPES).toContain(GOOGLE_DRIVE_SCOPE);
  });

  it("exchanges an authorization code with the verifier and client secret", async () => {
    let seen: URLSearchParams | undefined;
    const tokens = await exchangeGoogleAuthorizationCode({
      config,
      code: "auth-code",
      codeVerifier: "verifier-value",
      fetchImpl: async (_url, init) => {
        seen = captureBody(init);
        return json(200, {
          access_token: "access-1",
          refresh_token: "refresh-1",
          expires_in: 3599,
          token_type: "Bearer",
          scope: GOOGLE_DRIVE_SCOPE,
        });
      },
    });
    expect(tokens).toMatchObject({
      accessToken: "access-1",
      refreshToken: "refresh-1",
      tokenType: "Bearer",
    });
    expect(seen?.get("grant_type")).toBe("authorization_code");
    expect(seen?.get("code")).toBe("auth-code");
    expect(seen?.get("code_verifier")).toBe("verifier-value");
    expect(seen?.get("client_secret")).toBe(config.clientSecret);
    expect(seen?.get("redirect_uri")).toBe(config.redirectUri);
  });

  it("maps invalid_grant to reconnect-required", async () => {
    const error = await codeForError(
      refreshGoogleAccessToken({
        config,
        refreshToken: "refresh-secret",
        fetchImpl: async () =>
          json(400, {
            error: "invalid_grant",
            error_description: "Token has been expired or revoked.",
          }),
      }),
    );
    expect(error.code).toBe("reconnect-required");
  });

  it("never leaks the refresh token in error messages", async () => {
    const refreshToken = "1//refresh-token-do-not-leak";
    const error = await codeForError(
      refreshGoogleAccessToken({
        config,
        refreshToken,
        fetchImpl: async () =>
          json(400, { error: "invalid_request", error_description: `bad ${refreshToken}` }),
      }),
    );
    expect(error.code).toBe("unauthorized");
    expect(error.message).not.toContain(refreshToken);
    expect(error.message).toContain("[REDACTED]");
  });

  it("maps authorisation rate limits with retry-after", async () => {
    const error = await codeForError(
      exchangeGoogleAuthorizationCode({
        config,
        code: "code",
        codeVerifier: "verifier",
        fetchImpl: async () => json(429, { error: "rate_limited" }, { "retry-after": "7" }),
      }),
    );
    expect(error.code).toBe("rate-limited");
    expect(error.retryAfterSeconds).toBe(7);
  });

  it("reports network failures without inventing tokens", async () => {
    const error = await codeForError(
      exchangeGoogleAuthorizationCode({
        config,
        code: "code",
        codeVerifier: "verifier",
        fetchImpl: async () => {
          throw new TypeError("connection refused");
        },
      }),
    );
    expect(error.code).toBe("network");
  });

  it("reads the Google account identity from userinfo", async () => {
    const info = await fetchGoogleUserInfo("access-1", async () =>
      json(200, { email: "family@example.com", name: "Kinova Family" }),
    );
    expect(info).toEqual({ email: "family@example.com", name: "Kinova Family" });
  });

  it("rejects an access token refused by userinfo", async () => {
    const error = await codeForError(fetchGoogleUserInfo("expired", async () => json(401, {})));
    expect(error.code).toBe("unauthorized");
  });
});
