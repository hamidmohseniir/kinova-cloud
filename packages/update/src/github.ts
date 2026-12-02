import { z } from "zod";
import { evaluateUpdate } from "./compatibility.js";
import {
  releaseMetadataSchema,
  type CompatibilityResult,
  type ReleaseInfo,
  type ReleaseMetadata,
  type UpdateChannel,
} from "./contracts.js";
import { compareVersions, parseVersion } from "./semver.js";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const githubReleaseSchema = z.object({
  tag_name: z.string(),
  draft: z.boolean(),
  prerelease: z.boolean(),
  html_url: z.string(),
  body: z.string().nullable().optional(),
  published_at: z.string().nullable().optional(),
});

const METADATA_RE = /<!--\s*kinova-release:\s*([\s\S]*?)-->/;
const TAG_RE =
  /^v?((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?)$/;

export type UpdateErrorCode =
  | "network"
  | "rate-limited"
  | "not-found"
  | "invalid-response"
  | "github-error";

export interface UpdateCheckError {
  code: UpdateErrorCode;
  message: string;
  status?: number;
  retryAfterSeconds?: number;
}

export interface UpdateCheckOptions {
  owner: string;
  repo: string;
  installedVersion: string;
  fetchImpl?: FetchLike;
  apiBaseUrl?: string;
  allowPrerelease?: boolean;
  timeoutMs?: number;
  now?: () => Date;
  product?: string;
  userAgent?: string;
}

export interface UpdateCheckResult {
  ok: boolean;
  checkedAt: string;
  installedVersion: string;
  releasesConsidered: number;
  skippedInvalid: number;
  latest: ReleaseInfo | null;
  compatibility: CompatibilityResult;
  error?: UpdateCheckError;
}

export function parseReleaseMetadata(
  body: string | null | undefined,
): ReleaseMetadata | "invalid" | null {
  if (!body) return null;
  const match = METADATA_RE.exec(body);
  if (!match || !match[1]) return null;
  try {
    const parsed = releaseMetadataSchema.safeParse(JSON.parse(match[1]));
    return parsed.success ? parsed.data : "invalid";
  } catch {
    return "invalid";
  }
}

function rateLimitSeconds(headers: Headers, now: Date): number {
  const retryAfter = headers.get("retry-after");
  if (retryAfter && /^\d+$/.test(retryAfter.trim())) return Number(retryAfter.trim());
  const reset = headers.get("x-ratelimit-reset");
  if (reset && /^\d+$/.test(reset.trim())) {
    const targetMs = Number(reset.trim()) * 1000;
    return Math.max(0, Math.ceil((targetMs - now.getTime()) / 1000));
  }
  return 0;
}

function failure(
  installedVersion: string,
  checkedAt: string,
  error: UpdateCheckError,
  releasesConsidered = 0,
  skippedInvalid = 0,
): UpdateCheckResult {
  return {
    ok: false,
    checkedAt,
    installedVersion,
    releasesConsidered,
    skippedInvalid,
    latest: null,
    compatibility: evaluateUpdate(installedVersion, null),
    error,
  };
}

export async function checkForUpdates(options: UpdateCheckOptions): Promise<UpdateCheckResult> {
  const {
    owner,
    repo,
    installedVersion,
    fetchImpl = fetch,
    apiBaseUrl = "https://api.github.com",
    allowPrerelease = false,
    timeoutMs = 10_000,
    now = () => new Date(),
    product = "kinova",
    userAgent = "kinova-update-checker/0.1",
  } = options;

  const checkedAt = now().toISOString();
  const url =
    `${apiBaseUrl.replace(/\/$/, "")}/repos/${encodeURIComponent(owner)}/` +
    `${encodeURIComponent(repo)}/releases?per_page=50`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": userAgent,
        "x-github-api-version": "2022-11-28",
      },
      signal: controller.signal,
    });
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    return failure(installedVersion, checkedAt, {
      code: "network",
      message: aborted
        ? `Update check timed out after ${timeoutMs} ms.`
        : "Could not reach the GitHub Releases API.",
    });
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 404) {
    return failure(installedVersion, checkedAt, {
      code: "not-found",
      message: "The release repository was not found.",
      status: response.status,
    });
  }

  if (response.status === 403 || response.status === 429) {
    const retryAfterSeconds = rateLimitSeconds(response.headers, now());
    return failure(installedVersion, checkedAt, {
      code: "rate-limited",
      message: "The GitHub Releases API rate limit was reached.",
      status: response.status,
      ...(retryAfterSeconds > 0 ? { retryAfterSeconds } : {}),
    });
  }

  if (!response.ok) {
    return failure(installedVersion, checkedAt, {
      code: "github-error",
      message: `The GitHub Releases API returned HTTP ${response.status}.`,
      status: response.status,
    });
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return failure(installedVersion, checkedAt, {
      code: "invalid-response",
      message: "The GitHub Releases API returned a non-JSON response.",
      status: response.status,
    });
  }

  if (!Array.isArray(payload)) {
    return failure(installedVersion, checkedAt, {
      code: "invalid-response",
      message: "The GitHub Releases API response was not a release list.",
      status: response.status,
    });
  }

  let skippedInvalid = 0;
  const releases: ReleaseInfo[] = [];

  for (const item of payload) {
    const parsed = githubReleaseSchema.safeParse(item);
    if (!parsed.success) {
      skippedInvalid += 1;
      continue;
    }
    const release = parsed.data;
    if (release.draft) continue;
    if (release.prerelease && !allowPrerelease) continue;

    const tag = TAG_RE.exec(release.tag_name.trim());
    const version = tag?.[1];
    if (!version || !parseVersion(version)) {
      skippedInvalid += 1;
      continue;
    }

    const metadata = parseReleaseMetadata(release.body);
    if (metadata === "invalid") {
      skippedInvalid += 1;
      continue;
    }

    const releasedAt =
      release.published_at && !Number.isNaN(Date.parse(release.published_at))
        ? release.published_at
        : null;

    const channel: UpdateChannel =
      release.prerelease || metadata?.channel === "prerelease" ? "prerelease" : "stable";

    releases.push({
      product,
      version,
      channel,
      releasedAt,
      releaseUrl: release.html_url,
      notes: release.body ?? "",
      required: metadata?.required ?? false,
      ...(metadata?.minimumServerVersion
        ? { minimumServerVersion: metadata.minimumServerVersion }
        : {}),
      ...(metadata?.minimumClientVersion
        ? { minimumClientVersion: metadata.minimumClientVersion }
        : {}),
    });
  }

  let latest: ReleaseInfo | null = null;
  for (const release of releases) {
    if (!latest || compareVersions(release.version, latest.version) > 0) {
      latest = release;
    }
  }

  return {
    ok: true,
    checkedAt,
    installedVersion,
    releasesConsidered: payload.length,
    skippedInvalid,
    latest,
    compatibility: evaluateUpdate(installedVersion, latest),
  };
}
