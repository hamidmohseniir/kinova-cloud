# Security Policy

Kinova is a privacy-focused, self-hosted platform. Security is a first-class requirement of the project, not an afterthought. This document explains how to report vulnerabilities and the principles every contribution must respect.

## Project status and security expectations

> **Kinova is in an early foundation phase and is not production-ready.** Authentication, encrypted messaging, media access policies, and audit logging are not yet implemented. Do not deploy this repository to a production environment and do not store real family data with it.

## Reporting a vulnerability

**Please do not open a public GitHub issue for security problems.**

Instead, report privately using one of these channels:

- GitHub's **private vulnerability reporting** feature on this repository (Security tab → "Report a vulnerability"), if enabled.
- Email the maintainer listed in the repository profile, using a subject line that starts with `[SECURITY]`.

Please include:

- A description of the issue and its impact.
- Steps to reproduce or a proof of concept.
- Affected files, versions, or commits.
- Any suggested remediation.

We will acknowledge reports as quickly as possible and coordinate disclosure with you. Please give us reasonable time to fix the issue before any public disclosure.

## Non-negotiable security principles

These principles apply to every phase and every contribution:

- **Never commit secrets or API tokens.** No credentials in source, history, logs, or documentation.
- **Never expose privileged Cloudflare credentials** to browser-side code or the Android client.
- **Prefer least-privilege, revocable Cloudflare API Tokens** over the Global API Key.
- **Do not store a full-account Cloudflare token** in the public application database.
- **Keep deployment credentials in a trusted deployment environment.**
- **Use scoped, revocable invitation tokens** for family-member onboarding.
- **Do not put permanent administrator credentials into QR codes.** Only short-lived, scoped invitation tokens may be encoded.
- **Design real end-to-end encryption before enabling private production messaging.**
- **Do not introduce a hidden mechanism** that lets administrators read supposedly end-to-end-encrypted messages.
- **Separate administrative permissions from ordinary member permissions.**
- **Make deployment operations auditable** and avoid destructive actions by default.

The fact that the installer may eventually offer a simple credential-entry field does not justify insecure credential storage or exposure.

## Supported versions

There are no released versions yet. Security fixes will be applied to the `main` branch until a versioning scheme is introduced.

## Handling secrets in development

- Use `.env.example` to document **placeholder** variable names only.
- Keep real values in untracked local files (`.env`, `.dev.vars`, etc.) that are covered by `.gitignore`.
- If you suspect a secret was committed, treat it as compromised: revoke it immediately, then remove it from history and rotate.
