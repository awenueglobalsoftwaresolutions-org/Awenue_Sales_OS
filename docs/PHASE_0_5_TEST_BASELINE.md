# Phase 0.5 — Test baseline

## What changed
- The test suites referenced by `package.json` were never in the repository: `.gitignore` excludes `scripts/`, `supabase/tests/`, `worker/test/` and `*.test.*` on purpose. They live only on developers' machines, so a fresh clone has none. The originals could not be recovered, so replacements were written against the current code on `master`. They stay local (still git-ignored). The CI step that runs them is already conditional on them being tracked.
- New suites (run with `npm test`):
  - `supabase/tests/migrations.test.mjs` — every migration applies; core tables, functions and seed data exist.
  - `supabase/tests/access_control.test.mjs` — first-user Super Admin, anonymous lockdown, record scoping, audit trail, protected accounts.
  - `supabase/tests/enterprise_access_control.test.mjs` — per-user allow/deny overrides (migration 0020).
  - `supabase/tests/email_notification_logs.test.mjs` — email log constraints and read access (migration 0021).
  - `worker/test/cors.test.mjs`, `worker/test/guards.test.mjs` — CORS config and session guards on Worker routes.
  - `scripts/invoice-format.test.mjs`, `scripts/email-template.test.mjs`, `scripts/email-templates.test.mjs` — formatting, arithmetic, templates, sender identities, recipient validation.
- `@electric-sql/pglite` added as a dev dependency (in-process Postgres for database tests).

## Result
- 35 tests pass: 15 database, 5 Worker, 5 PDF/invoice, 10 email. `npm run build` passes.

## Findings for the next phases
1. **Protection can be granted to non-Super Admins, and then can't be removed.** `guard_permanent_flag` and `protect_permanent_founder_profile` (0017) check the role on any change to a protected account, so a protected non-Super Admin is stuck. Fix: refuse granting protection unless the role is `super_admin`, and allow unprotecting first.
2. **Two overlapping permission systems in the history.** The override table from an earlier, unmerged branch is not in `master`. Migration 0020 is the one in use.
3. **Lead statuses are limited to six** (`0001`). The spec needs fifteen; this needs a migration in Phase 5.
4. **No lead discovery, provider or job code exists.** Expected; Phase 3.
5. **The Phase 0.5 tests cover what exists on `master`.** Behaviour of the older invoice and Gmail flows is covered only at the level of formatting and guards, not end to end.
