# AI Development Guide

This document defines the rules that **every AI coding agent** (and automated contributor) must follow when working in the `kinova-cloud` repository.

Kinova is built incrementally through a sequence of implementation phases. **Later phases build on the exact files and commits already present in this repository. They must not restart the project from scratch.**

## First, before changing anything

1. **Inspect the current repository.** List the files, read the relevant ones, and check recent history (`git log`) before writing anything.
2. **Read the guides.** Read both `README.md` and `README.fa.md`, plus `docs/en/architecture-overview.md` and `docs/en/development-roadmap.md` (and their `docs/fa/` counterparts). Keep both languages consistent.
3. **Check current capabilities.** Read the "Current vs. planned capabilities" section in the README so you do not claim features that do not exist.

## Rules for every change

- **Follow the existing architecture and naming conventions.** Put code in `installer/`, `deploy/`, `services/`, `apps/`, or `packages/` according to its responsibility. Do not introduce a new top-level layout without justification.
- **Do not replace the project with a new scaffold.** Extend what is here.
- **Do not duplicate already-implemented components.** Search before creating.
- **Update documentation when capabilities or commands change.** Update `README.md`, `README.fa.md`, the relevant `docs/` pages, and `CHANGELOG.md` in the same commit.
- **Add or update tests for every new functional capability.** A feature without tests is not complete.
- **Never invent API endpoints** and never claim unverified deployment success.
- **Never commit credentials, tokens, or personal data.** Use `.env.example` placeholders only.
- **Use the existing deployment engine** in `installer/` and `packages/`. Do not create a parallel or hidden deployment path.
- **Keep Android client code in its separate future repository.** Do not add Kotlin, Gradle, or Android tooling here.
- **Run all applicable tests and checks before committing**: `npm run check`, `npm run typecheck`, `npm test`, and `npm run build`.
- **Never weaken the security properties of the setup server**: loopback-only binding, host/origin checks, session and CSRF requirements, body limits, token kept in memory, and secret redaction. Never add an unauthenticated deployment or update endpoint, and never delete deployed Cloudflare resources in ordinary cleanup.
- **Commit and push every completed implementation phase** to this same `kinova-cloud` repository.
- **Report precisely:** list the exact files changed, the tests/checks actually run and their results, the real deployment status, and any remaining manual steps.

## Security principles that must never be violated

See [SECURITY.md](SECURITY.md) for the full list. In short:

- Secrets never enter the repository or logs.
- Privileged Cloudflare credentials never reach browser code or the Android client.
- Prefer scoped, revocable API tokens over the Global API Key.
- Invitation tokens are scoped, expiring, and revocable; QR codes never carry permanent admin credentials.
- Real end-to-end encryption must be designed before private messaging is enabled, with no administrator backdoor.
- Administrative and member permissions stay separate.
- Deployment operations are auditable and non-destructive by default.

## Validation checklist before committing

- [ ] Inspected existing files and history.
- [ ] Read English and Persian docs and the roadmap.
- [ ] Change follows the existing architecture and naming.
- [ ] No duplicated components; no parallel scaffold.
- [ ] Documentation updated (both languages) if capabilities/commands changed.
- [ ] Tests added/updated for new functional capability.
- [ ] `git status` and `git diff` reviewed for accidental secrets or generated clutter.
- [ ] `npm run check` passes, along with `npm run typecheck`, `npm test`, and `npm run build`.
- [ ] Commit message describes the change and its purpose.
- [ ] Changes pushed to `kinova-cloud`; final report includes files, tests, deployment status, and manual steps.

## What this repository is (and is not)

- **Is:** the permanent source of truth for the Kinova management platform and deployment system.
- **Is not:** the Android client repository, and not yet a working product. Do not present planned features as implemented.
