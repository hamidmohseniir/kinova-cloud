# `scripts/` — Repository maintenance

**Status: partially implemented.**

Repository maintenance and validation scripts live here.

## Available today

- [`check-docs.mjs`](check-docs.mjs) — zero-dependency validation:
  - verifies required files and directories exist,
  - resolves relative Markdown links across the repository,
  - confirms the two primary guides link to each other.

Run it with:

```bash
npm run check        # alias of npm run check:docs
npm run check:docs
```

The CI workflow [`.github/workflows/validate.yml`](../.github/workflows/validate.yml) runs the same check. Expand these scripts as real code is introduced.
