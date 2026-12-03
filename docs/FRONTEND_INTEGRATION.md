# Frontend integration guide

Base URL: `/api/v1`. Interactive docs (non-production): `/api/v1/docs`. Machine-readable contract: `GET /api/v1/openapi.json`, and a static copy in `docs/api/openapi.json` (generate a typed client from it). Role-by-role permissions: `docs/permissions/ROLE_PERMISSION_MATRIX.md`.

## 1. The basics
| Topic | Rule |
|---|---|
| Envelope | Success `{ success: true, data, meta }`; error `{ success: false, error: { code, message, details[] }, meta: { requestId } }`. Show `error.message`; branch on `error.code`; put `meta.requestId` in "contact support" screens. |
| Status codes | 400 validation, 401 not signed in, 403 not allowed, 404 not found, 409 conflict / wrong state / duplicate, 429 rate-limited. `details[]` is `{ location, path, message }` — map `path` to form fields (nested paths use dots, e.g. `lines.0.accountId`). |
| Money | Integer **paise** everywhere (`totalMinor`, `debitMinor`, ...). Divide by 100 only for display. Never send decimals. |
| Dates | Date-only fields are `YYYY-MM-DD`. Instants are ISO-8601 with offset. Slot times are real instants; display in the school's time zone. |
| IDs | 24-hex ObjectId strings. |
| Lists | `?page=&limit=&sort=&q=`; `meta` has `page, limit, total, totalPages`. `sort=-createdAt` is descending; only each endpoint's allow-listed sort fields work. Unknown query/body fields are rejected with 400 — send only what the schema lists. |
| Idempotency | Money-moving POSTs (payments) need an `Idempotency-Key` header (8-64 characters: letters, digits, `_`, `-`); reuse the same key when retrying the same action. |
| Concurrency | State changes are guarded server-side. A 409 with code `INVALID_STATE_TRANSITION`, `VERSION_CONFLICT` or `SLOT_TAKEN` means "someone else changed it — reload and retry", not a bug. |

## 2. Authentication
1. `POST /auth/login` `{ identifier, password, schoolCode? }` → `data.accessToken`. A refresh cookie (httpOnly, SameSite=Strict, path `/api/v1/auth`) is set.
2. Send `Authorization: Bearer <accessToken>` on every call. Keep the token in memory, not localStorage.
3. On 401, call `POST /auth/refresh` **with credentials** (`fetch(..., { credentials: 'include' })`) once, then retry the original request. If refresh fails, go to login.
4. Add the front-end origin to `CORS_ORIGINS` (comma-separated) in the server `.env`; the API and web app should be served from the same site (SameSite=Strict cookie).
5. After login call `GET /auth/me/navigation` to build the menu and `GET /auth/me/permissions` for button-level checks. Hide what the user cannot do, but still handle 403: the server is the authority.

## 3. Capabilities and the AI assistant placeholder
`GET /meta/capabilities` (no sign-in needed) returns static, non-secret facts: `aiAssistant`, which integrations really deliver (`email.delivers`, `sms.delivers`, `payments.live`), and the navigation module keys.

**AI assistant — required behaviour:** show a menu entry / card labelled exactly **COMING SOON** (from `aiAssistant.label`), disabled. Do **not** render a prompt box, send button, sample answers or any request to an AI endpoint — none exists on the server (`/ai`, `/assistant` return 404).

If `email.delivers` / `sms.delivers` is false, mail and SMS are only logged by the server: do not promise users a message was delivered. If `payments.live` is false, the payment provider is the development mock.

## 4. Accounting & financial close — `/accounting/*`
Screens: Chart of accounts · Financial years & periods · Vouchers · Approvals queue · Ledger & reports · Budgets · Bank reconciliation.

* **First setup:** `POST /accounting/accounts/bootstrap-defaults` (a standard school chart), `POST /accounting/financial-years` (creates monthly periods), `PUT /accounting/financial-years/{id}/opening-balances` (must balance).
* **Voucher lifecycle:** `draft → submitted → approved → posted → reversed` (`rejected`, `cancelled` also exist). Create/edit/submit/withdraw = maker; approve/reject = checker; post = poster; reverse = senior role. **The person who prepared a voucher cannot approve or post it** (403 `SEPARATION_OF_DUTIES`).
* A voucher has `type` (`receipt`, `payment`, `journal`, `contra`, `expense`, `bill`, `invoice`) and `lines[]` of `{ accountId, debitMinor | creditMinor, memo?, partyType?, partyId? }`. Total debits must equal total credits. Per-type rules are returned as 400 `details` — render them next to the lines. Show a live "Dr = Cr" total on the form.
* Voucher numbers (`RCT/2026-27/00001`) are assigned **at posting**; drafts have none.
* Locked or closed periods refuse posting (409). Reopening a period/year needs `accounting.periods.reopen` and a reason.
* Posted vouchers are never edited. `POST /accounting/vouchers/{id}/reverse` `{ date, reason }` creates a mirror voucher.
* Reports (`/accounting/reports/...`): `trial-balance`, `general-ledger`, `cash-book`, `income-expenditure`, `balance-sheet`, `budget-vs-actual`, `outstanding` (payables/receivables ageing). All amounts are paise; the trial balance returns `balanced` — show a warning banner if false.
* **Bank reconciliation:** import a statement as JSON rows (`POST /accounting/bank-statements`; parse the bank's CSV in the browser), then per line: `suggestions` → `match` / `unmatch` / `ignore`. `GET /accounting/bank-reconciliation?accountId=` gives the reconciling statement.
* Year-end: `close` → `carry-forward` (choose the surplus/deficit account). Fee receipts and payroll are **not** auto-posted to the ledger in this release; post them by journal/receipt vouchers.

## 5. Procurement — `/vendors`, `/purchase-requisitions`, `/purchase-orders`, `/goods-receipts`, `/vendor-invoices`, `/procurement`
Flow: **Vendor → Requisition → Approval → Purchase order → Goods receipt → Vendor invoice (3-way match) → Approval → Payment.**

* Vendors: bank details are hidden unless the user has `procurement.vendors.read_bank` (the response has `hasBank`). Duplicate name/GSTIN → 409.
* Requisition: `draft → submitted → approved | returned | rejected → ordered`. The approval level needed (`requiredLevel` 1–3) is computed from the total using the school's tiers (`GET/PUT /procurement/settings`; default ₹10,000 / ₹1,00,000). The approver needs that level and cannot be the requester (403 `APPROVAL_LEVEL_TOO_LOW` / `SEPARATION_OF_DUTIES`). Use `GET /purchase-requisitions?awaiting=me` for the approver inbox.
* Purchase order: created from an **approved** requisition (`requisitionId`, `vendorId`, `lines[]`), total within tolerance of the approved amount (409 `ABOVE_APPROVED_AMOUNT`). `draft → issued → partially_received → received → closed`, or `cancelled` before any receipt. Issue accepts `sentTo[]` emails (best effort).
* Goods receipt: per PO line `{ poLineNo, receivedQty, acceptedQty, rejectedQty, rejectionReason? }`; quantities are whole numbers. 409 `OVER_RECEIPT` if more than remains. Stock and asset records are created automatically; if that step fails the receipt still exists and `effects.applied=false` — show a "Retry" button → `POST /goods-receipts/{id}/retry-effects`.
* Invoice: entered against a PO; the server runs the **three-way match** (order vs goods accepted vs invoice). `status: matched` can be approved; `on_hold` shows `match.issues[]` (`kind`: quantity, price, tax, total, unknown_line). Quantity problems can't be overridden — record the delivery then `POST .../rematch`. Price/total differences can be approved by a senior user with `overrideReason`. The person who entered an invoice can't approve or pay it. Approval drafts a ledger voucher; if accounting isn't set up, `accountingWarning` explains why (not an error).
* `GET /procurement/summary` (dashboard tiles), `GET /procurement/asset-depreciation?asOf=` (straight-line, monthly).

## 6. Parent-teacher meetings — `/meetings/*` (staff) and `/portal/parent/children/{id}/meetings/*` (parents)
**Staff screens:** Events list/editor · Teacher availability · Bookings.
* Event `draft → published → closed`, or `cancelled` (cancels all bookings, notifies parents). Dates and slot length can't change once slots exist.
* Teachers set their own availability: `PUT /meetings/events/{id}/availability` `{ windows: [{ date, from: 'HH:mm', to: 'HH:mm' }] }` in **school time**. It replaces their open slots; booked slots are never removed. Office staff may pass `staffId`.
* Publish needs at least one slot. `POST /meetings/bookings` lets office staff book for a parent. After the slot starts a teacher records the `outcome` (summary + action items) or marks `no-show`.
* Teachers see only their own bookings; principal/office/coordinators (`meetings.bookings.read_all`) see all.

**Parent screens** (the child comes from the verified guardian link in the URL):
1. `GET .../meetings/events` — open events for the child's class.
2. `GET .../meetings/events/{eventId}` — the child's teachers with open slots (`available`), plus `myBookingSlotId` per teacher.
3. `POST .../meetings/events/{eventId}/bookings` `{ slotId, topic? }`. Handle 409: `SLOT_TAKEN` (refresh slots), `ALREADY_BOOKED_WITH_TEACHER`, `TIME_CLASH`, `BOOKING_LIMIT`, `BOOKING_CLOSED`.
4. `GET .../meetings/bookings`, `POST .../meetings/bookings/{bookingId}/cancel` (409 `CANCEL_CUTOFF_PASSED` close to the start time — tell the parent to call the school).

## 7. UDISE+ / APAAR compliance — `/compliance/*`
Screens: Dashboard · Student list with status chips · Student record · Bulk ID import · Validation report · Submissions.
* `GET /compliance/dashboard` — counts by APAAR status, consent, PEN.
* `GET /compliance/students/{id}` returns `record`, `consent` (`granted`, latest, history) and `problems[]` (`severity: error|warning`, `code`, `field`, `message`).
* APAAR statuses: `not_started, consent_pending, submitted, generated, rejected, consent_withdrawn`. **Consent must be recorded first** (`POST .../consents`; append-only — withdrawal is a new record). Marking `submitted`/`generated` without consent → 400.
* **IDs are checked for format only** (APAAR 12 digits, PEN 11). The system never contacts the national registry. Show helper text: "Format checked only — confirm on the official portal".
* No Aadhaar number is stored or accepted anywhere.
* Bulk import: parse the sheet in the browser into `rows: [{ admissionNumber, apaarId?, penNumber? }]` (max 2000), `POST /compliance/ids/validate` (dry run, per-row problems) then `POST /compliance/ids/commit` (applies only valid rows).
* `GET /compliance/validation` — school-wide readiness (`summary.readyPercent`, `byCode`, paged `students`). `GET /compliance/export?format=csv|xlsx[&onlyReady=true]` downloads a template file (use a blob download with the Authorization header).
* Submissions track the filing: `draft → validated → submitted → accepted | rejected`. `validate` only succeeds when no student has a blocking error; `submit` re-checks first (409 `DATA_CHANGED`). The system **records** the reference number you get from the UDISE+ portal; it does not file for you.

## 8. File uploads and downloads
Uploads are multipart with field `file` (PDF/JPEG/PNG, size limit from `DOC_MAX_MB`) plus `category`. Content is sniffed server-side; a wrong type is 415. Downloads of private files go through the signed-link endpoints, never a public URL.

## 9. Error codes you will meet in the new modules
`SEPARATION_OF_DUTIES`, `APPROVAL_LEVEL_TOO_LOW`, `INVALID_STATE_TRANSITION`, `VERSION_CONFLICT`, `ABOVE_APPROVED_AMOUNT`, `REQUISITION_NOT_APPROVED`, `REQUISITION_ALREADY_ORDERED`, `VENDOR_NOT_ACTIVE`, `OVER_RECEIPT`, `ALREADY_BILLED`, `QUANTITY_MISMATCH`, `OVERRIDE_NOT_ALLOWED`, `DUPLICATE_VENDOR`, `DUPLICATE_VENDOR_INVOICE`, `NO_SLOTS`, `SLOT_TAKEN`, `TIME_CLASH`, `BOOKING_LIMIT`, `BOOKING_CLOSED`, `NOT_IN_AUDIENCE`, `TEACHER_NOT_ASSIGNED`, `CANCEL_CUTOFF_PASSED`, `MEETING_NOT_STARTED`, `DUPLICATE_ID`, `CONSENT_UNCHANGED`, `NOT_VALIDATED`, `DATA_CHANGED`, `TOO_MANY_ROWS`.

## 10. Not available yet (don't build screens that call them)
Hostel, medical room, counselling, sports, alumni, multi-branch, MFA, real email/SMS delivery (provider is `log` by default), automatic fee→ledger and payroll→ledger posting, AI assistant (placeholder only).
