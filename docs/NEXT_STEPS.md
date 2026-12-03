# Next steps (resume here)

## Release 3 addition: what changed and what you must run first
This release adds **Accounting/GL with financial close, Procurement (vendor to payment with 3-way match), Parent-Teacher Meetings, and UDISE+/APAAR compliance tracking**, plus `GET /meta/capabilities`, `docs/FRONTEND_INTEGRATION.md` and a static `docs/api/openapi.json`. It was written in an environment **without npm access or MongoDB**, so none of it has run against Express, Mongoose or a database. Only these were checked there: syntax of every file, that every import resolves to a real export, and the 60 pure-rule tests in `tests/unit/phaseP2-rules.test.js` (including role-template invariants).

Run on your machine, in this order:
```
npm ci
npm test                                   # the new tests/authorization/phaseP2.routes.test.js and tests/unit/phaseP2-rules.test.js must pass
npm run sync-indexes                       # new collections/indexes (unique partial indexes matter for numbering and ID uniqueness)
npm run seed                               # adds the Finance Manager role; existing customised roles are not overwritten, so ADD the new permissions to custom roles by hand
TEST_MONGODB_URI=mongodb://localhost:27017/erp_test npm test
```
Expect to fix small things the first run exposes (this code has never executed against Mongoose). The riskiest spots, in order: accounting aggregations (`reports.service.js`), the guarded array updates on purchase-order lines (`procurement/service.js`), bulk upserts in `compliance/service.js`, the slot upserts in `meetings/service.js`.

Still **not built** from the gap analysis: hostel, medical room, counselling, sports, alumni, multi-branch. Fee receipts and payroll are not auto-posted to the ledger. UDISE+/APAAR is tracking and validation only; nothing is filed or verified with the national portals. Email/SMS still only log, MFA is not built.

Existing-code fix made during review: expense-claim receipts and complaint evidence uploads were rejected as an unknown document category (`documents/service.js`).

---
**What this ZIP is:** all sixteen phases (A-P) are written. It installs (`npm ci`) and its 626 database-free tests pass. It has **not** been shown to work against a real database.

## 1. Make the database tests pass (blocking)
**Update:** the integration tests have now been run against a real MongoDB 8 and all 64 pass (with the 731 database-free tests: 795). Getting there fixed: guardian portal accounts could not be created (a `$exists:false` check against a field stored as null), a retried manual payment returned 400 instead of replaying its stored result, and several stale test expectations. `vitest.config.js` now runs the integration files one at a time when `TEST_MONGODB_URI` is set (each file drops the database) with longer hook timeouts, and raises the login rate limit for tests only. Older notes below are kept for history.

Do this first, on your machine:
```
docker run -d -p 27017:27017 mongo:7
TEST_MONGODB_URI=mongodb://localhost:27017/erp_test npx vitest run tests/integration/auth-rbac.flow.test.js
```
If the hook times out again, raise `hookTimeout` in `vitest.config.js` (index creation on an empty database can exceed 10 s on a cold start) and re-run. Then run the whole suite. Expect to fix real bugs: the integration tests for Phases B-I were written but have never been green, and **Phases J-O have no integration tests at all**.

## 2. Tests that still have to be written
Route-level tests for Phases J-N3 were written once and lost in a sandbox reset; only unit tests of the pure rules exist for them now (transport safety, security, facilities, library, payroll, workforce, casework, imports/exports). Re-add route tests for the high-risk paths first: transport dispatch/passenger events/reconciliation, payroll approval and payslip privacy, confidential complaints, gate pickup release.

## 3. Before real use
- Real email and SMS providers (`src/modules/notifications/providers.js`, `src/shared/mailer.js`): today they only log, so no one receives activation or reset mail.
- Razorpay in test mode (the adapter has only ever run against the built-in mock).
- Run the jobs: `JOBS_ENABLED=true` or `npm run jobs` every minute (outbox, scheduled announcements, attendance lock and absences, task generation and escalation, transport escalation, visitor and library overdue, training reminders, export cleanup).
- `npm audit`: `zod` reports a high-severity advisory whose fix is a major upgrade (v4); it was not applied because it changes validation behaviour. Plan and test the upgrade.
- Security review; MFA is not built.

## 4. Known gaps (see docs/IMPLEMENTATION_PLAN.md for per-phase limitations)
PDF and Excel output (CSV only), imports for students/staff/guardians, student attendance and examination reports, payslip/report-card/certificate PDFs, biometric attendance, multi-level reporting scopes.
