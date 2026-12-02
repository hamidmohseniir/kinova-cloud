import { describe, expect, it } from "vitest";
import { SessionStore } from "./session.js";
import { StorageConnectionError, StorageConnector } from "./storage.js";

const NOW = new Date("2026-12-02T09:00:00.000Z");

interface GoogleCall {
  url: string;
  method: string;
  headers: Headers;
  body: string;
}

class FakeGoogle {
  readonly calls: GoogleCall[] = [];
  readonly #handlers: Array<{
    method: string;
    pattern: RegExp;
    handle: (call: GoogleCall) => Response | Promise<Response>;
  }> = [];

  on(
    method: string,
    pattern: RegExp,
    handle: (call: GoogleCall) => Response | Promise<Response>,
  ): this {
    this.#handlers.push({ method, pattern, handle });
    return this;
  }

  readonly fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const call: GoogleCall = {
      url: input,
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : "",
    };
    this.calls.push(call);
    for (const handler of this.#handlers) {
      if (handler.method !== call.method) continue;
      if (!handler.pattern.test(input)) continue;
      return handler.handle(call);
    }
    throw new Error(`Unexpected Google request: ${call.method} ${input}`);
  };

  matching(method: string, pattern: RegExp): GoogleCall[] {
    return this.calls.filter((call) => call.method === method && pattern.test(call.url));
  }
}

function json(body: unknown, headers: Record<string, string> = {}): Response;
function json(status: number, body: unknown, headers?: Record<string, string>): Response;
function json(
  first: unknown,
  second?: unknown,
  third?: Record<string, string>,
): Response {
  const status = typeof first === "number" ? first : 200;
  const body = typeof first === "number" ? second : first;
  const headers = typeof first === "number" ? third : (second as Record<string, string> | undefined);
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function connectedGoogle(): FakeGoogle {
  return new FakeGoogle()
    .on("POST", /oauth2\.googleapis\.com\/token/, () =>
      json({ access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600, token_type: "Bearer" }),
    )
    .on("GET", /openidconnect\.googleapis\.com\/v1\/userinfo/, () =>
      json({ email: "family@example.com", name: "Kinova Family" }),
    )
    .on("GET", /\/drive\/v3\/files\?q=/, () => json({ files: [{ id: "folder-1" }] }))
    .on("GET", /\/drive\/v3\/about\?fields=/, () =>
      json({
        user: { emailAddress: "family@example.com", displayName: "Kinova Family" },
        storageQuota: { limit: "100", usage: "95" },
      }),
    );
}

function newSession() {
  return new SessionStore().create(NOW.getTime());
}

async function connectedSession(google: FakeGoogle) {
  const connector = new StorageConnector({ fetchImpl: google.fetch, now: () => NOW });
  const session = newSession();
  const begin = await connector.begin(
    session,
    { clientId: "client-id.apps.googleusercontent.com", clientSecret: "client-secret" },
    4399,
  );
  const state = new URL(begin.authUrl).searchParams.get("state") ?? "";
  await connector.complete(session, state, "auth-code");
  return { connector, session };
}

async function connectionError(promise: Promise<unknown>): Promise<StorageConnectionError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(StorageConnectionError);
    return error as StorageConnectionError;
  }
  throw new Error("Expected the call to fail.");
}

describe("installer storage connector", () => {
  it("builds an authorization URL without exposing the client secret", async () => {
    const google = new FakeGoogle();
    const connector = new StorageConnector({ fetchImpl: google.fetch, now: () => NOW });
    const session = newSession();

    const result = await connector.begin(
      session,
      { clientId: "client-id.apps.googleusercontent.com", clientSecret: "client-secret-value" },
      4399,
    );
    expect(result.redirectUri).toBe("http://127.0.0.1:4399/api/storage/google/callback");
    const url = new URL(result.authUrl);
    expect(url.searchParams.get("client_id")).toBe("client-id.apps.googleusercontent.com");
    expect(url.searchParams.get("redirect_uri")).toBe(result.redirectUri);
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("scope")).toContain(
      "https://www.googleapis.com/auth/drive.file",
    );
    expect(result.authUrl).not.toContain("client-secret-value");
    expect(session.pendingStorage?.state).toBe(url.searchParams.get("state"));
    expect(session.storage?.config.clientId).toBe("client-id.apps.googleusercontent.com");
    expect(session.storage?.refreshToken).toBeUndefined();
    const status = await connector.status(session);
    expect(status.connected).toBe(false);
    expect(status.configured).toBe(true);
  });

  it("exchanges the code, verifies the account, and reports quota", async () => {
    const google = connectedGoogle();
    const connector = new StorageConnector({
      fetchImpl: google.fetch,
      now: () => NOW,
      warnPercent: 80,
      criticalPercent: 95,
    });
    const session = newSession();
    const begin = await connector.begin(
      session,
      { clientId: "client-id.apps.googleusercontent.com", clientSecret: "client-secret" },
      4399,
    );
    const verifier = session.pendingStorage?.codeVerifier;
    const state = new URL(begin.authUrl).searchParams.get("state") ?? "";

    const status = await connector.complete(session, state, "auth-code");

    expect(status).toMatchObject({
      provider: "googleDrive",
      connected: true,
      configured: true,
      account: { email: "family@example.com", displayName: "Kinova Family" },
      folderId: "folder-1",
      lastError: null,
    });
    expect(status.quota).toMatchObject({
      limitBytes: 100,
      usageBytes: 95,
      remainingBytes: 5,
      warningLevel: "critical",
    });
    expect(session.storage?.refreshToken).toBe("refresh-1");
    expect(session.pendingStorage).toBeUndefined();

    const tokenCall = google.matching("POST", /token/)[0];
    const body = new URLSearchParams(tokenCall?.body ?? "");
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code_verifier")).toBe(verifier);
    expect(body.get("client_secret")).toBe("client-secret");
  });

  it("rejects a mismatched or expired authorization state", async () => {
    const connector = new StorageConnector({ fetchImpl: new FakeGoogle().fetch, now: () => NOW });
    const session = newSession();
    await connector.begin(
      session,
      { clientId: "client-id.apps.googleusercontent.com", clientSecret: "client-secret" },
      4399,
    );

    const mismatch = await connectionError(connector.complete(session, "wrong-state", "code"));
    expect(mismatch.code).toBe("invalid_state");
    expect(session.pendingStorage).toBeUndefined();

    await connector.begin(
      session,
      { clientId: "client-id.apps.googleusercontent.com", clientSecret: "client-secret" },
      4399,
    );
    const state = session.pendingStorage?.state ?? "";
    const later = new StorageConnector({
      fetchImpl: new FakeGoogle().fetch,
      now: () => new Date(NOW.getTime() + 11 * 60 * 1000),
    });
    const expired = await connectionError(later.complete(session, state, "code"));
    expect(expired.code).toBe("expired_state");
  });

  it("explains a missing refresh token instead of pretending to be connected", async () => {
    const google = new FakeGoogle().on("POST", /token/, () =>
      json({ access_token: "access-1", expires_in: 3600, token_type: "Bearer" }),
    );
    const connector = new StorageConnector({ fetchImpl: google.fetch, now: () => NOW });
    const session = newSession();
    const begin = await connector.begin(
      session,
      { clientId: "client-id.apps.googleusercontent.com", clientSecret: "client-secret" },
      4399,
    );
    const state = new URL(begin.authUrl).searchParams.get("state") ?? "";

    const error = await connectionError(connector.complete(session, state, "code"));
    expect(error.code).toBe("no_refresh_token");
    expect(session.storage?.refreshToken).toBeUndefined();
    expect(session.storage?.config.clientId).toBe("client-id.apps.googleusercontent.com");
  });

  it("marks the connection as reconnecting when Google revokes the token", async () => {
    const google = new FakeGoogle().on("POST", /token/, () =>
      json(400, { error: "invalid_grant", error_description: "Token has been revoked." }),
    );
    const connector = new StorageConnector({ fetchImpl: google.fetch, now: () => NOW });
    const session = newSession();
    session.storage = {
      config: {
        clientId: "client-id.apps.googleusercontent.com",
        clientSecret: "client-secret",
        redirectUri: "http://127.0.0.1:4399/api/storage/google/callback",
      },
      refreshToken: "stale-refresh-token",
    };

    const status = await connector.status(session);
    expect(status.connected).toBe(false);
    expect(status.configured).toBe(true);
    expect(status.lastError?.code).toBe("reconnect-required");
    expect(JSON.stringify(status)).not.toContain("stale-refresh-token");
  });

  it("disconnects by dropping tokens while keeping the client configuration", async () => {
    const google = connectedGoogle();
    const { connector, session } = await connectedSession(google);

    const status = await connector.disconnect(session);
    expect(status.connected).toBe(false);
    expect(status.configured).toBe(true);
    expect(session.storage?.refreshToken).toBeUndefined();
    expect(session.storage?.accessToken).toBeUndefined();
    expect(connector.secrets(session)).toBeNull();
  });

  it("round-trips a test file through upload, download, and delete", async () => {
    const google = connectedGoogle()
      .on("POST", /upload\/drive\/v3\/files\?uploadType=resumable/, () =>
        new Response(null, { status: 200, headers: { location: "https://upload.example/session-1" } }),
      )
      .on("PUT", /upload\.example\/session-1/, () =>
        json({ id: "file-1", name: "kinova-storage-check.txt", mimeType: "text/plain", size: "20" }),
      )
      .on("GET", /\/drive\/v3\/files\/file-1\?alt=media/, () =>
        new Response("kinova storage check", { status: 200 }),
      )
      .on("DELETE", /\/drive\/v3\/files\/file-1\?/, () => new Response(null, { status: 204 }));
    const { connector, session } = await connectedSession(google);

    const result = await connector.verify(session);
    expect(result.ok).toBe(true);
    expect(result.bytes).toBe(20);
    expect(result.fileName).toContain("kinova-storage-check");
    expect(google.matching("DELETE", /file-1/)).toHaveLength(1);
  });

  it("deletes the probe file even when the downloaded content is wrong", async () => {
    const google = connectedGoogle()
      .on("POST", /uploadType=resumable/, () =>
        new Response(null, { status: 200, headers: { location: "https://upload.example/session-2" } }),
      )
      .on("PUT", /upload\.example\/session-2/, () =>
        json({ id: "file-2", name: "probe.txt", mimeType: "text/plain", size: "20" }),
      )
      .on("GET", /\/drive\/v3\/files\/file-2\?alt=media/, () =>
        new Response("tampered content", { status: 200 }),
      )
      .on("DELETE", /\/drive\/v3\/files\/file-2\?/, () => new Response(null, { status: 204 }));
    const { connector, session } = await connectedSession(google);

    const error = await connectionError(connector.verify(session));
    expect(error.code).toBe("verification_failed");
    expect(google.matching("DELETE", /file-2/)).toHaveLength(1);
  });

  it("exposes deployment secrets only while connected", async () => {
    const google = connectedGoogle();
    const { connector, session } = await connectedSession(google);
    expect(connector.secrets(session)).toEqual({
      clientId: "client-id.apps.googleusercontent.com",
      clientSecret: "client-secret",
      refreshToken: "refresh-1",
    });
  });
});
