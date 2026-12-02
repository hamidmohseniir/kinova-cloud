import { z } from "zod";

const semverString = z
  .string()
  .regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/);

export type UpdateChannel = "stable" | "prerelease";

/** Structured metadata embedded in a GitHub Release body as an HTML comment. */
export const releaseMetadataSchema = z.strictObject({
  required: z.boolean().optional(),
  channel: z.enum(["stable", "prerelease"]).optional(),
  minimumServerVersion: semverString.optional(),
  minimumClientVersion: semverString.optional(),
});

export type ReleaseMetadata = z.infer<typeof releaseMetadataSchema>;

export interface ReleaseInfo {
  product: string;
  version: string;
  channel: UpdateChannel;
  releasedAt: string | null;
  releaseUrl: string;
  notes: string;
  required: boolean;
  minimumServerVersion?: string;
  minimumClientVersion?: string;
}

export type CompatibilityStatus =
  | "up-to-date"
  | "update-available"
  | "update-required"
  | "blocked";

export interface CompatibilityResult {
  status: CompatibilityStatus;
  installedVersion: string;
  latestVersion: string | null;
  required: boolean;
  minimumSupportedVersion: string | null;
  reasons: string[];
}

/** Contract shared with the dashboard and the future Android client. */
export interface ClientVersionContract {
  installedVersion: string;
  latestStableVersion: string | null;
  minimumSupportedClientVersion: string | null;
  compatibility: CompatibilityStatus;
  releaseNotes: string;
  updateUrl: string | null;
  required: boolean;
}

/**
 * Planned update API surface. Only the read-only check is backed by an
 * implementation in this phase; the executor is designed, not implemented.
 */
export const UPDATE_API_ROUTES = {
  latest: "/v1/updates/latest",
  check: "/v1/updates/check",
  execute: "/v1/updates/execute",
} as const;

export interface UpdateStatusResponse {
  installed: { version: string; channel: UpdateChannel };
  latest: ReleaseInfo | null;
  compatibility: CompatibilityResult;
  checkedAt: string;
  updateExecutor: "unavailable" | "available";
}
