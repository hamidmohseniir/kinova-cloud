import { describe, expect, it } from "vitest";
import { parseGoogleClientJson } from "./google-client-json";

const REDIRECT = "http://127.0.0.1:4399/api/storage/google/callback";

function webJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    web: {
      client_id: "123.apps.googleusercontent.com",
      project_id: "kinova",
      auth_uri: "https://accounts.google.com/o/oauth2/auth",
      token_uri: "https://oauth2.googleapis.com/token",
      auth_provider_x509_cert_url: "https://www.googleapis.com/oauth2/v1/certs",
      client_secret: "GOCSPX-secret",
      redirect_uris: [REDIRECT],
      javascript_origins: ["http://127.0.0.1:4399"],
      ...overrides,
    },
  });
}

describe("parseGoogleClientJson", () => {
  it("extracts client credentials from a valid web client file", () => {
    const result = parseGoogleClientJson(webJson(), REDIRECT);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.client).toEqual({
      type: "web",
      clientId: "123.apps.googleusercontent.com",
      clientSecret: "GOCSPX-secret",
      redirectUris: [REDIRECT],
    });
  });

  it("rejects invalid JSON", () => {
    const result = parseGoogleClientJson("{not json", REDIRECT);
    expect(result).toMatchObject({ ok: false, code: "invalid-json" });
  });

  it("rejects unknown structures", () => {
    const result = parseGoogleClientJson(JSON.stringify({ service_account: {} }), REDIRECT);
    expect(result).toMatchObject({ ok: false, code: "unknown-structure" });
  });

  it("rejects a file without a client secret", () => {
    const result = parseGoogleClientJson(webJson({ client_secret: "" }), REDIRECT);
    expect(result).toMatchObject({ ok: false, code: "missing-client-secret" });
  });

  it("rejects a file without a client ID", () => {
    const result = parseGoogleClientJson(webJson({ client_id: "   " }), REDIRECT);
    expect(result).toMatchObject({ ok: false, code: "missing-client-id" });
  });

  it("rejects a web client whose redirect URIs do not include the Kinova callback", () => {
    const result = parseGoogleClientJson(
      webJson({ redirect_uris: ["https://example.com/oauth/callback"] }),
      REDIRECT,
    );
    expect(result).toMatchObject({ ok: false, code: "redirect-mismatch" });
  });

  it("rejects non-string redirect URIs", () => {
    const result = parseGoogleClientJson(webJson({ redirect_uris: [42] }), REDIRECT);
    expect(result).toMatchObject({ ok: false, code: "invalid-redirect-uris" });
  });

  it("rejects a non-string token URI", () => {
    const result = parseGoogleClientJson(webJson({ token_uri: 42 }), REDIRECT);
    expect(result).toMatchObject({ ok: false, code: "invalid-token-uri" });
  });

  it("accepts an installed client without a redirect URI (Google desktop flow)", () => {
    const result = parseGoogleClientJson(
      JSON.stringify({
        installed: {
          client_id: "abc.apps.googleusercontent.com",
          client_secret: "GOCSPX-installed",
          auth_uri: "https://accounts.google.com/o/oauth2/auth",
          token_uri: "https://oauth2.googleapis.com/token",
        },
      }),
      REDIRECT,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.client.type).toBe("installed");
    expect(result.client.redirectUris).toEqual([]);
  });

  it("accepts an installed client with a loopback redirect on another port", () => {
    const result = parseGoogleClientJson(
      JSON.stringify({
        installed: {
          client_id: "abc.apps.googleusercontent.com",
          client_secret: "GOCSPX-installed",
          redirect_uris: ["http://localhost:5000/oauth2callback"],
        },
      }),
      REDIRECT,
    );
    expect(result.ok).toBe(true);
  });

  it("rejects an installed client whose redirect URIs contain no loopback option", () => {
    const result = parseGoogleClientJson(
      JSON.stringify({
        installed: {
          client_id: "abc.apps.googleusercontent.com",
          client_secret: "GOCSPX-installed",
          redirect_uris: ["https://example.com/callback"],
        },
      }),
      REDIRECT,
    );
    expect(result).toMatchObject({ ok: false, code: "redirect-mismatch" });
  });
});
