# Contributing to Golden Grace Legacy & Honey

Thank you for helping maintain the Golden Grace Legacy & Honey storefront (`goldengracelegacy.co.za`).

## Branching & Promotion Flow

This repository uses a fast-forward trunk promotion flow:

1. Create feature or fix branches off `dev` (or the latest synced `main` when patching production).
2. Merge open pull requests **oldest first** using squash merges so history remains linear and conflicts surface early.
3. Promote releases cleanly across trunks:
   - `dev` → `preview` (Vercel staging & UAT) → `main` (production canonical + annotated `vX.Y.Z` tag).
4. **Never** force-push shared trunks (`dev`, `preview`, `main`) or commit directly to `main`.

## Required Pre-PR Checks

Run the full local validation suite on a clean tree before opening or updating a pull request:

```bash
npm ci
npm run validate
```

`npm run validate` verifies:
- `npm run lint` (ESLint & Prettier alignment)
- `npm test` (Node native test runner with >85% branch coverage)
- `npm run check:assets` (static asset existence and Linux case-sensitivity parity)
- `npm run check:security` (secret pattern scan and production dependency audit)
- `npm run build` (Vite production bundle)

Update `CHANGELOG.md` under `## [Unreleased]` or the target release heading for user-facing changes.

## POPIA & Synthetic Data Rule

Use synthetic test fixtures only in tests, screenshots, issues, and pull requests. Never include real customer phone numbers, physical addresses, payment tokens, or private credentials.
