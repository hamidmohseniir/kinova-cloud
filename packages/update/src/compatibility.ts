import type { CompatibilityResult, ReleaseInfo } from "./contracts.js";
import { compareVersions } from "./semver.js";

export function evaluateUpdate(
  installedVersion: string,
  release: ReleaseInfo | null,
): CompatibilityResult {
  if (!release) {
    return {
      status: "up-to-date",
      installedVersion,
      latestVersion: null,
      required: false,
      minimumSupportedVersion: null,
      reasons: ["No published release metadata is available."],
    };
  }

  const minimumSupportedVersion = release.minimumServerVersion ?? null;
  const comparison = compareVersions(installedVersion, release.version);

  if (comparison === 0) {
    return {
      status: "up-to-date",
      installedVersion,
      latestVersion: release.version,
      required: false,
      minimumSupportedVersion,
      reasons: ["The installed version matches the latest published release."],
    };
  }

  if (comparison > 0) {
    return {
      status: "blocked",
      installedVersion,
      latestVersion: release.version,
      required: false,
      minimumSupportedVersion,
      reasons: [
        `Installed version ${installedVersion} is newer than the latest published release ${release.version}.`,
      ],
    };
  }

  if (minimumSupportedVersion && compareVersions(installedVersion, minimumSupportedVersion) < 0) {
    return {
      status: "blocked",
      installedVersion,
      latestVersion: release.version,
      required: release.required,
      minimumSupportedVersion,
      reasons: [
        `Installed version ${installedVersion} is below the minimum supported version ` +
          `${minimumSupportedVersion} required for this update.`,
      ],
    };
  }

  if (release.required) {
    return {
      status: "update-required",
      installedVersion,
      latestVersion: release.version,
      required: true,
      minimumSupportedVersion,
      reasons: [`Version ${release.version} is marked as required.`],
    };
  }

  return {
    status: "update-available",
    installedVersion,
    latestVersion: release.version,
    required: false,
    minimumSupportedVersion,
    reasons: [`Version ${release.version} is available.`],
  };
}
