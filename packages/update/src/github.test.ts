import { describe, expect, it } from "vitest";
import { checkForUpdates, parseReleaseMetadata, type FetchLike } from "./github.js";

interface RawRelease {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  html_url: string;
  body: string | null;
  published_at: string | null;
}

const rawRelease = (overrides: Partial<RawRelease> = {}): RawRelease => ({
  tag_name: "v0.2.0",
  draft: false,
  prerelease: false,
  html_url: "https://github.com/hamidmohseniir/kinova-cloud/releases/tag/v0.2.0",
  body: "Release notes",
  published_at: "2026-11-01T00:00:00Z",
  ...overrides,
});

function jsonResponse(payload: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const options = (fetchImpl: FetchLike, extra: Record<string, unknown> = {}) => ({
  owner: "hamidmohseniir",
  repo: "kinova-cloud",
  installedVersion: "0.1.0",
  fetchImpl,
  ...extra,
});

describe("parseReleaseMetadata", () => {
  it("reads structured metadata from an HTML comment", () => {
    const body =
      'Notes\n<!-- kinova-release: {"required":true,"minimumServerVersion":"0.2.0"} -->';
    expect(parseReleaseMetadata(body)).toEqual({
      required: true,
      minimumServerVersion: "0.2.0",
    });
  });

  it("returns null when absent and invalid when malformed", () => {
    expect(parseReleaseMetadata("plain notes")).toBeNull();
    expect(parseReleaseMetadata("<!-- kinova-release: {not json} -->")).toBe("invalid");
    expect(parseReleaseMetadata('<!-- kinova-release: {"required":"yes"} -->')).toBe("invalid");
  });
});

describe("checkForUpdates", () => {
  it("selects the highest stable release and ignores drafts/prereleases", async () => {
    const fetchImpl: FetchLike = async () =>
      jsonResponse([
        rawRelease({ tag_name: "v0.1.5" }),
        rawRelease({ tag_name: "v0.2.0" }),
        rawRelease({ tag_name: "v0.3.0", draft: true }),
        rawRelease({ tag_name: "v0.4.0-beta.1", prerelease: true }),
      ]);

    const result = await checkForUpdates(options(fetchImpl));
    expect(result.ok).toBe(true);
    expect(result.latest?.version).toBe("0.2.0");
    expect(result.compatibility.status).toBe("update-available");
  });

  it("includes prereleases when allowed", async () => {
    const fetchImpl: FetchLike = async () =>
      jsonResponse([
        rawRelease({ tag_name: "v0.2.0" }),
        rawRelease({ tag_name: "v0.3.0-beta.1", prerelease: true }),
      ]);

    const result = await checkForUpdates(options(fetchImpl, { allowPrerelease: true }));
    expect(result.latest?.version).toBe("0.3.0-beta.1");
    expect(result.latest?.channel).toBe("prerelease");
  });

  it("parses required metadata and compatibility", async () => {
    const fetchImpl: FetchLike = async () =>
      jsonResponse([
        rawRelease({
          body: 'Notes\n<!-- kinova-release: {"required":true} -->',
        }),
      ]);

    const result = await checkForUpdates(options(fetchImpl));
    expect(result.latest?.required).toBe(true);
    expect(result.compatibility.status).toBe("update-required");
  });

  it("skips invalid tags and invalid metadata without failing", async () => {
    const fetchImpl: FetchLike = async () =>
      jsonResponse([
        rawRelease({ tag_name: "nightly" }),
        rawRelease({ tag_name: "v0.2.0", body: "<!-- kinova-release: nope -->" }),
        rawRelease({ tag_name: "v0.1.9" }),
      ]);

    const result = await checkForUpdates(options(fetchImpl));
    expect(result.ok).toBe(true);
    expect(result.skippedInvalid).toBe(2);
    expect(result.latest?.version).toBe("0.1.9");
  });

  it("reports rate limiting with a retry hint", async () => {
    const now = new Date("2026-12-02T00:00:00Z");
    const fetchImpl: FetchLike = async () =>
      jsonResponse({ message: "rate limited" }, 403, {
        "x-ratelimit-reset": String(Math.floor(now.getTime() / 1000) + 120),
      });

    const result = await checkForUpdates(options(fetchImpl, { now: () => now }));
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("rate-limited");
    expect(result.error?.retryAfterSeconds).toBe(120);
  });

  it("handles network failures and timeouts", async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error("socket hang up");
    };
    const result = await checkForUpdates(options(fetchImpl));
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("network");
  });

  it("handles missing repositories and non-array responses", async () => {
    const notFound = await checkForUpdates(
      options(async () => jsonResponse({ message: "Not Found" }, 404)),
    );
    expect(notFound.error?.code).toBe("not-found");

    const invalid = await checkForUpdates(options(async () => jsonResponse({ releases: [] })));
    expect(invalid.error?.code).toBe("invalid-response");
  });

  it("reports server errors", async () => {
    const result = await checkForUpdates(options(async () => jsonResponse({}, 500)));
    expect(result.error?.code).toBe("github-error");
    expect(result.error?.status).toBe(500);
  });
});
