# Test report (this checkpoint)
Command: `npm test`. Vitest: **626 tests pass** without a database; **52 database integration tests are skipped** unless `TEST_MONGODB_URI` is set.

## What the passing tests cover
Pure rules and request schemas, role-template invariants (who may and may not do what), and route-level behaviour with stubbed persistence for Phases A-I. For Phases J-O only the pure rules, schemas and role invariants are tested (see below).

## The one real-database run
Near the end a real MongoDB 8 was started and the suite was run once with `TEST_MONGODB_URI` set. **It did not pass.** The first integration suite failed in its `beforeAll` hook (timeout, 10 s) and 17 tests failed in total. The cause was not investigated. This means **database behaviour is still unverified**: unique and partial indexes, atomic claims under concurrency, guarded stock and balance updates, aggregations, scheduled jobs, import/export round trips.

## Known test gaps
- No route-level tests for Phases J-O (written once, lost in a sandbox reset, not rewritten).
- No integration tests for Phases J-O.
- Razorpay, email and SMS adapters have never run against real services.


## Release 3 additions (not yet run with the real toolchain)
- `tests/unit/phaseP2-rules.test.js` (60 tests): accounting voucher/ledger/carry-forward/reconciliation rules, procurement approvals, goods-receipt and three-way match, depreciation, meeting slot generation (IST), booking rules, APAAR/PEN rules, capabilities (AI assistant stays COMING SOON and disabled) and role-template invariants (maker-checker, no one both prepares and approves, teachers cannot see all bookings). These passed under a minimal stand-in for Vitest in a sandbox with no npm access.
- `tests/authorization/phaseP2.routes.test.js`: 401/403 for 30 new routes, maker-checker by permission, public capabilities endpoint, no AI endpoint exists, strict bodies. **Written but not executed** (needs express, supertest, mongoose).
- No integration tests for the new modules against a real database yet.
