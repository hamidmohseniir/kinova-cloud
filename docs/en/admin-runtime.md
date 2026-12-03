# Admin runtime configuration and multi-installation deployments

- [فارسی version](../fa/admin-runtime.md)

This page is the authoritative contract for how the React admin panel finds and
talks to a specific Kinova installation. The same contract is shared by the admin
panel, the Worker API, the installer, and the future Android client, so there is
only one source of truth for the API base, installation identity, API version,
capabilities, and setup status.

## 1. Principles

- One admin build serves any number of independent installations, each inside the
  family's own Cloudflare account.
- No developer Worker URL is hardcoded. The API base is resolved at runtime and
  validated before any protected request is sent.
- Same-origin deployment is the default. A separate origin is opt-in and must be
  configured on both sides (admin runtime file + server allowlist).
- Production never silently falls back to a development API.
- Discovery and runtime configuration contain no secrets, tokens, or private keys.

## 2. Supported topologies

| Topology | Admin hosting | API | When |
| --- | --- | --- | --- |
| Same origin (recommended) | The Worker or its static assets | `/api/v1` on the same origin | Default; simplest cookies and CORS |
| Separate origin | Static hosting (e.g. Cloudflare Pages) | `https://api.<family-domain>` | When the admin UI is hosted apart from the API |

## 3. Runtime resolution order

`apps/admin/src/lib/runtime-config.ts` resolves the API base in this order:

1. **Development override** — `VITE_KINOVA_API_BASE_URL`, used only when
   `import.meta.env.DEV === true`. It is never read in a production build.
2. **Runtime file** — `kinova-runtime-config.json`, fetched relative to
   `document.baseURI`. A `404` means "no file", which falls through to step 3.
3. **Same origin** — relative `/api/v1` paths.

The chosen base is then validated against the public discovery endpoint. If
discovery is unreachable, malformed, or reports a different installation or
canonical origin, the admin shows a configuration-error screen instead of
connecting.

Resolution failures surface as `ConfigError` codes:

`config_unreachable`, `config_invalid`, `config_incompatible`, `origin_invalid`,
`discovery_failed`, `discovery_invalid`, `installation_mismatch`,
`api_version_mismatch`.

## 4. `kinova-runtime-config.json`

Deploy this file next to `index.html` on the admin origin for separate-origin
installations (and optionally for same-origin pinning):

```json
{
  "schemaVersion": 1,
  "apiBaseUrl": "https://api.example-family.test",
  "installationId": "kin_7QpV4mS1rXa9ZtB2",
  "apiVersion": "v1"
}
```

- `schemaVersion` must be `1`.
- `apiBaseUrl` must be an absolute HTTPS origin (plain `http://` is accepted only
  for `localhost`/`127.0.0.1` during development). It must not contain credentials,
  a query, or a fragment. An empty string means "same origin".
- `installationId` is optional but recommended. When present it pins the panel to
  one installation, and a mismatch is refused.
- `apiVersion` is optional; only `v1` is accepted.

## 5. Discovery contract

`GET /api/v1/setup/public-config` is the single runtime discovery endpoint (see
[Setup and Authentication](./api/setup-auth.md#1-public-runtime-discovery) and the
[OpenAPI schema](../api/openapi.yaml)). It returns:

- `schemaVersion` (`1`), `apiVersion` (`"v1"`).
- `installationId` — stable, generated once, independent of the Cloudflare account
  id, preserved across updates and redeploys, public-safe (`^kin_[A-Za-z0-9_-]{16,}$`).
- `apiBaseUrl` — canonical HTTPS origin from `KINOVA_PUBLIC_API_URL`, or `null`.
- `environment` — deployment label (defaults to `production`).
- `setup.completed` — whether the first administrator exists.
- `capabilities` — booleans such as `messaging`, `files`, `backups`, `audit`,
  `adminContentAccess`, `e2ee`, `directUpload`, `scheduledJobs`.
- `auth` — `login`, `refreshCookie`, `reauth`, `deviceHeader`.

If discovery advertises an `apiBaseUrl`, the admin requires it to equal the
resolved base; otherwise it reports `installation_mismatch` and refuses to connect.
This prevents pointing a panel at a different installation while the file claims
another.

## 6. Endpoint resolution

- Requests are `joinUrl(baseUrl, "/api/v1/...")`; an empty base yields same-origin
  relative paths.
- The browser client always sends `credentials: "include"` (for the HttpOnly
  refresh cookie) and `cache: "no-store"`.
- The access token is held in memory only. The refresh token lives in the
  `kinova_refresh` cookie (`Path=/api/v1/auth`); nothing sensitive is written to
  `localStorage`.
- On `401`, the client attempts one cookie refresh and retries the original request
  once; a failed refresh clears the session and returns the caller to the login
  screen.
- Sensitive operations attach an `x-kinova-reauth` token; device-scoped operations
  attach `x-kinova-device` and, where relevant, `Idempotency-Key`.

## 7. Security and origin validation

- **HTTPS only** in production; plain HTTP is allowed only for loopback development.
- **Reject malformed origins**: credentials, query strings, fragments, and
  non-absolute values are refused and never echoed.
- **CORS allowlist**: the Worker only returns credentialed CORS headers for origins
  in `KINOVA_ALLOWED_ORIGINS`. A separate-origin admin must be listed there.
- **CSRF boundary**: cookie-based `POST /auth/refresh` and `POST /auth/logout`
  require a trusted `Origin` (API origin or allowlist) and otherwise fail with
  `origin_required` / `origin_not_allowed`.
- **Cookie flags**: `HttpOnly`, `Path=/api/v1/auth`, `Secure` on HTTPS, and
  `SameSite=Strict` same-origin / `None; Secure` cross-origin.
- **No silent downgrade**: production builds ignore `VITE_KINOVA_API_BASE_URL`; a
  missing or invalid production configuration shows an explicit error, never a dev
  fallback.
- **No secrets**: discovery exposes only public identity and capability metadata.

## 8. Admin app behavior

The panel boots through `bootstrapApi()` and shows one of: configuration error,
setup required, login, forbidden (non-administrator), or the authenticated shell.
Authenticated data loads in parallel with per-section error capture, so a single
failing section produces an inline, honest error instead of blanking the panel.

Mock data is available only as an explicit development mode
(`VITE_KINOVA_ADMIN_MODE=mock` with a Vite dev server); it is never selected in a
production build and never used as a silent fallback for a failed API call.

## 9. Android client contract (Phase 4 input)

The future Android client reuses the same discovery contract:

- Resolve the API base the same way (pinned URL or discovery), validate it
  (HTTPS, no credentials), and read the stable `installationId` before pairing.
- Onboarding uses a **short-lived, single-use invitation** (code or QR) issued by
  the admin. The QR/link must contain only the invitation and connection hints —
  never long-lived admin credentials or any private key.
- Treat any URL from a QR/link as untrusted: require HTTPS, reject userinfo, query
  tricks, or non-API origins, and confirm the discovered `installationId` matches
  the invitation's installation.
- Store refresh credentials in the platform keystore (not world-readable storage)
  and send the device header on device-scoped calls.

This document defines the contract only; the Android app itself is out of scope for
this repository.

## 10. Installer responsibilities (Phase 5 input)

The installer must produce a deployment that satisfies this contract:

- Write `kinova-runtime-config.json` to the admin build output (or inject the same
  values at build time) for separate-origin installs.
- Set `KINOVA_PUBLIC_API_URL` when the API is on its own origin so discovery
  advertises the canonical base.
- Set `KINOVA_ALLOWED_ORIGINS` to the admin origin for cross-origin access, and set
  `KINOVA_ENVIRONMENT` to a distinguishable label (`production`, `staging`, …).
- Generate the stable `installationId` once (the API does this lazily on first
  discovery) and never regenerate it on updates.
- Deploy the admin build with the API, and keep all secrets out of the runtime file
  and the static bundle.

## 11. Limitations and unavailable features

These are real backend limits surfaced honestly in the UI; they are not bugs:

- **No MFA**, password change/reset, email verification, or avatar upload in this
  API.
- **Message content is ciphertext.** The web panel cannot decrypt it (no admin
  device key), and there is no server-side message search.
- **Managed admin content access** requires an active admin device with key
  envelopes; the browser has none, so viewing content from the panel is disabled.
- **E2EE is not bypassable**; older managed content is not re-exposed by mode changes.
- **Backups**: no scheduler; restore is settings-only, requires reauthentication,
  a reason, and the `RESTORE` confirmation.
- **Providers**: real statuses only. Google Drive needs credentials, R2 needs
  `KINOVA_MEDIA`, and SFTP/S3 are unsupported.
- **No historical trend, uptime percentage, or incident feeds**; monitoring shows
  measurable current state.
- **No scheduled jobs / direct upload** (`capabilities.scheduledJobs` and
  `directUpload` are `false`).

## References

- [OpenAPI specification](../api/openapi.yaml)
- [Setup and authentication API](./api/setup-auth.md)
- [Backend architecture](./architecture/backend.md)
- [Security architecture](./security/architecture.md)
