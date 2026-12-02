# Updates and Execution

> **Status: read-only update checking is implemented. The update executor is designed but not implemented.** Nothing in this document authorizes automatic deployment: no trusted execution path exists yet, and no endpoint in this repository can apply an update over the network.

- [فارسی](../fa/updates-and-execution.md)

## What exists today

- Semver parsing and comparison, including prerelease precedence.
- Version-range checks used to enforce manifest/installer compatibility.
- A declared release-metadata contract embedded in GitHub Release bodies.
- A compatibility evaluator that returns `up-to-date`, `update-available`, `update-required`, or `blocked`.
- A read-only GitHub Releases checker used by the CLI (`update-check`) and the setup API (`GET /api/update-check`).
- Shared client version contracts for the future dashboard and the future Android client.

Tests inject fake HTTP responses, so network failures, rate limits, invalid metadata, and prereleases are covered offline.

## How the checker works

`npm run kinova -- update-check` performs a real read-only request to the public GitHub Releases API:

- Drafts are ignored.
- Prereleases are ignored unless explicitly allowed; the installed channel is stable.
- Tags must be `vX.Y.Z` or `X.Y.Z`.
- Releases may embed machine-readable metadata as an HTML comment:

```text
<!-- kinova-release: {"channel":"stable","minimumServerVersion":"0.1.0","minimumClientVersion":"1.0.0","required":false} -->
```

- Invalid or malformed metadata is skipped and counted, never trusted blindly.
- The newest valid release becomes the candidate.
- Errors are explicit instead of silent: `network`, `rate-limited` (with `retryAfterSeconds` when available), `not-found`, `invalid-response`, and `github-error`.
- A failed check never blocks local use and never triggers a deployment.

The installed version is taken from the last recorded deployment, then the product manifest, then the installer version.

## Planned execution path — not implemented

The intended update flow is deliberately conservative:

1. The checker reports that a newer stable release exists.
2. Compatibility rules decide whether the update is allowed.
3. A user on the administrator machine explicitly starts the update.
4. The release is downloaded from a trusted GitHub Release, verified, and executed locally by the installer — never by an unauthenticated HTTP endpoint.

Design constraints for the future executor:

- No arbitrary remote command execution. The executor may only run a fixed, known update routine, not a command supplied by a network caller.
- No unauthenticated endpoint that can start deployment or update operations.
- No automatic deployment of arbitrary `main` branch commits; only reviewed, versioned releases.
- No privilege escalation: privileged Cloudflare credentials stay in the trusted local deployment environment.
- No silent updates. The administrator sees the version, compatibility result, and planned actions before applying them.

The constants in `@kinova/update` describe the future API surface (`/v1/updates/latest`, `/v1/updates/check`, `/v1/updates/execute`) for the dashboard and Android client. **Only the read-only logic is implemented.** The `core-api` Worker does not expose any update endpoint, and `updateExecutor` is reported as `unavailable`.

## Android compatibility contract

The Android client is not in this repository, and no APK installation or automatic update behavior is claimed here. The shared contract (`ClientVersionContract`) defines what a future client will consume:

- installed client version
- latest stable version
- minimum supported client version
- compatibility status
- release notes and update URL
- whether the update is required

That contract lets the future Android app decide whether to prompt, block, or continue, without receiving any privileged Cloudflare credentials.

## Limitations

- No release has been published for this repository yet, so a live check can legitimately report that there is no latest release.
- The executor, signature verification, download pipeline, and dashboard update screen do not exist.
- No automatic migration or rollback is provided.
- Update behavior has not been tested against a real deployment.

## Related documents

- [Deployment engine and installer](deployment-engine.md)
- [Architecture overview](architecture-overview.md)
- [Development roadmap](development-roadmap.md)
