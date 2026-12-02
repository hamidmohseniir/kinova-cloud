# Contributing to Kinova

Thanks for your interest in Kinova. This repository is in an **early foundation** phase, so the most useful contributions right now are documentation fixes, architecture feedback, and small, well-scoped improvements to the repository tooling.

## Before you start

- Read the [English README](README.md) or [Persian README](README.fa.md).
- Read the [architecture overview](docs/en/architecture-overview.md) and [roadmap](docs/en/development-roadmap.md).
- If you are an AI agent or automated contributor, also read [AI_DEVELOPMENT_GUIDE.md](AI_DEVELOPMENT_GUIDE.md).
- Follow the [Code of Conduct](.github/CODE_OF_CONDUCT.md).

## Ground rules

- **Never commit secrets.** No API tokens, passwords, credentials, or personal data. See [SECURITY.md](SECURITY.md).
- **Keep the scope tight.** One logical change per pull request.
- **Do not fabricate behavior.** Do not claim a command, endpoint, or deployment works unless it has been implemented and tested.
- **Do not add the Android client here.** Android code lives in a separate, future repository.
- **Push to a feature branch**, not directly to `main`.

## Development workflow

1. Fork the repository (or create a branch if you have write access).
2. Create a descriptive branch, for example `docs/fix-installation-wording`.
3. Make your change.
4. Run the repository checks:

   ```bash
   nvm use
   npm run check
   ```

5. Review your diff for accidental secrets or generated clutter:

   ```bash
   git status
   git diff
   ```

6. Commit with a clear message (see below).
7. Open a pull request and fill in the template.

## Commit messages

Use a short, imperative subject line and a body that explains **why** the change is needed. Suggested prefixes:

- `docs:` documentation changes
- `chore:` repository/tooling changes
- `feat:` a new capability (only once real code exists)
- `fix:` a bug fix
- `test:` tests
- `refactor:` internal restructuring without behavior change

Example:

```text
docs: clarify that the installation command is not yet available
```

## Pull requests

- Fill in [`.github/PULL_REQUEST_TEMPLATE.md`](.github/PULL_REQUEST_TEMPLATE.md).
- Link related issues.
- State exactly what you changed, what you tested, and what remains manual.
- Keep the PR focused; split unrelated changes.

## Documentation language policy

- Keep `README.md` and `README.fa.md` consistent. If you change capabilities, commands, or the roadmap in one, update the other **in the same pull request**.
- Keep the English and Persian files under `docs/en/` and `docs/fa/` in sync the same way.
- If the two disagree, the English version is canonical until the Persian version is fixed.

## Reporting issues

Use the issue templates under `.github/ISSUE_TEMPLATE/`. For security issues, **do not** open a public issue — follow [SECURITY.md](SECURITY.md).
