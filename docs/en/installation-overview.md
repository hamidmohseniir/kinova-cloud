# Installation Overview

> **Status: planned — not yet available.** Kinova has **no working installer** yet. This page documents the intended long-term workflow so later phases can implement and test it. Do not present any installation command as functional until it has been implemented and verified.

- [فارسی](../fa/installation-overview.md)

## Intended user experience

The long-term goal is a guided, safe installation that a non-expert administrator can complete:

1. **Open the repository.** The user opens the Kinova GitHub repository.
2. **Copy the command.** The user copies the documented Node.js installation command.
3. **Open a terminal.** The user opens a terminal on their computer.
4. **Run the command.**
5. **Prerequisite check.** The installer verifies Node.js and other prerequisites.
6. **Open the setup interface.** The user opens the setup interface.
7. **Configure credentials.** The user configures Cloudflare credentials securely.
8. **Validate.** The installer validates the credentials and required permissions.
9. **Show the plan.** The installer presents the planned resource changes.
10. **Confirm.** The user confirms deployment.
11. **Provision and deploy.** The installer provisions resources, deploys the backend and management interface, and verifies the deployment.
12. **Report results.** The user receives the management-panel URL and setup status.

> **Planned — not yet available.** The final installation command is **not implemented or published**. Earlier phases (including the current one) must not imply that `npx kinova` or any similar command works today. When a tested installer exists, this page and both README files will be updated in the same commit.

## Security requirements for the intended installer

- Run on a **trusted machine**, not in a browser.
- Prefer **scoped, revocable Cloudflare API Tokens** over the Global API Key.
- Never write privileged credentials to the browser, the dashboard, or the Android client.
- Never store a full-account Cloudflare token in the application database.
- Keep secrets in the local deployment environment, covered by `.gitignore`.
- Show a **dry-run plan** and require **explicit confirmation** before changing resources.
- Make every deployment action **auditable** and **non-destructive by default**.

## Prerequisites (for the future workflow)

- Node.js 24 LTS and npm 11+.
- Git.
- A POSIX-compatible shell (or Git Bash on Windows).
- A Cloudflare account and a scoped API token.

## What you can do today

Until the installer exists, you can only validate the repository:

```bash
nvm use
npm run check
```

This checks file structure and relative documentation links. It does not install, build, or deploy anything.
