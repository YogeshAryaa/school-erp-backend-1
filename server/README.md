# School ERP Backend — Phases A to P plus Release 3

Node.js 20+ · Express 4 · MongoDB/Mongoose · Zod · Vitest/Supertest. Modular monolith under `/api/v1`.

**Status: all sixteen phases (A-P) are written, and the 'not built' list of Phase O is finished** (attendance and exam reports, student/staff/guardian imports, Excel and PDF output, PDF report cards, payslips and certificates), plus school logo, student photos and a school gallery (pictures on local disk or Cloudinary). **795 tests pass: 731 need no database, 64 integration tests passed against a real MongoDB 8** (the first real-database run found and fixed real bugs: guardian portal accounts could never be created, and a retried payment returned an error instead of its original result). **Not yet verified:** the real Cloudinary service (run `npm run smoke:cloudinary` with your credentials), real email/SMS, Razorpay test mode, MFA and a security review.

**Release 3** adds Accounting/GL with financial close, Procurement (vendor to payment, 3-way match), Parent-Teacher Meetings and UDISE+/APAAR compliance tracking. **Frontend developers start with `docs/FRONTEND_INTEGRATION.md`** (also `docs/api/openapi.json`, `GET /api/v1/meta/capabilities`). Release 3 was written without access to npm or a database: run `npm ci && npm test` and read `docs/NEXT_STEPS.md` before relying on it.

## Run locally
```bash
npm install
cp .env.example .env        # fill MONGODB_URI and JWT_ACCESS_SECRET
npm run sync-indexes        # create indexes (autoIndex is off in production)
BOOTSTRAP_ADMIN_EMAIL=you@school.in BOOTSTRAP_ADMIN_PASSWORD='Strong-pass-123' npm run seed
npm run dev                 # http://localhost:4000/api/v1/health, docs at /api/v1/docs (non-production)
```
Seed creates the school (`DEFAULT_SCHOOL_CODE`), all default roles (never overwrites customised roles) and, only if no School Admin exists, the first administrator.

## Tests
```bash
npm test                                             # database-free tests (795 total with the DB tests before Release 3; Release 3 adds more, see docs/testing/TEST_REPORT.md)
TEST_MONGODB_URI=mongodb://localhost:27017/erp_test npm test   # also runs the 64 DB integration tests (they run one file at a time: each rebuilds the database)
```
## MongoDB Atlas
Create a cluster, a database user with readWrite on `school_erp`, allow your server's IP, and put the SRV string in `MONGODB_URI`. Enable continuous backups (Atlas Cloud Backup) for staging/production; restore via Atlas "Restore" to a new cluster and verify before cutover.

## Auth design
Short-lived JWT access token (Bearer) + rotating opaque refresh token in an `httpOnly`, `SameSite=Strict` cookie scoped to `/api/v1/auth`. Every request re-checks session and user status in the database, so logout, disable and password change take effect immediately. Reuse of a rotated refresh token revokes the session. Passwords: bcrypt (cost ≥ 10 in production).

## Layout
`src/config`, `src/middleware`, `src/modules/<module>/{model,validation,service,controller,routes}.js`, `src/shared`, `scripts`, `tests`, `docs`.

## Private documents
Files are stored outside any public path (`STORAGE_DIR`, default `./storage-private`; keep it off the web root and back it up). Uploads are limited to PDF/JPEG/PNG detected by content (max `DOC_MAX_MB`, default 5). Downloads use short-lived HMAC-signed links (`DOWNLOAD_LINK_TTL_SEC`, default 300 s; optionally set a dedicated `DOWNLOAD_URL_SECRET`). Replace `storage.js` with an S3/GCS adapter and `scanner.js` with a real malware scanner before production.

**Pictures (school logo, student photos, school gallery).** These are separate from private documents and live in a picture store chosen by `MEDIA_STORAGE`: `local` (this server's disk, the default) or `cloudinary`. With Cloudinary every picture is uploaded as an `authenticated` asset, so there is no public link to a student's photo: pictures are only delivered by this API after its permission checks. MongoDB keeps only the key and facts about each picture, never the bytes. Set `MEDIA_STORAGE=cloudinary` plus `CLOUDINARY_URL` (or `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`), then check your account with `npm run smoke:cloudinary`. Pictures already saved on the other store keep working after a switch, because reading follows the key. Every upload is decoded and re-encoded (JPEG/PNG only; EXIF such as GPS is removed; logos keep PNG transparency; limits: logo 2 MB, student photo 3 MB, gallery 5 MB; the stored size is capped at 512, 600 and 1600 px).
- School admin (`schools.update`): `PUT/DELETE /school/logo`, `POST /school/gallery` (photo, multipart `file` + optional `caption`), `POST /school/gallery/videos` (a YouTube or Vimeo link; video files are not uploaded to this server), `DELETE /school/gallery/:id`. Anyone with `schools.read`: `GET /school/logo`, `GET /school/gallery`, `GET /school/gallery/:id/file`. The school profile now says `branding.hasLogo` and `branding.logoUrl`. The logo also appears in the header of report card, payslip and certificate PDFs.
- `GET /public/school-logo/:code` needs no sign-in (for the login page) and returns only the school's logo.
- Student photo: `PUT/DELETE /students/:id/photo` (`students.update`) and `GET /students/:id/photo` (`students.read`), with the same class/section scope as the student record; parents `GET /portal/parent/children/:id/photo` (verified links only); students `GET /portal/student/photo`. Student records carry `hasPhoto`. Private pictures are `Cache-Control: private` and `Cross-Origin-Resource-Policy: same-origin`, so the frontend loads them with `fetch` and the Bearer token, then `URL.createObjectURL(blob)`; only the public logo can be used directly as an `<img src>`.

## Scheduled job
`npm run lock-attendance` locks submitted attendance sessions older than each school's `attendance.autoLockAfterHours`. Run it hourly from cron or your platform scheduler (idempotent).

## Payments
Set `PAYMENT_PROVIDER` (`mock` for development only; `razorpay` for real use together with `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `PAYMENT_WEBHOOK_SECRET`). Register the webhook `POST /api/v1/payment-webhooks/razorpay` (events `payment.captured`, `payment.failed`, `refund.processed`). A payment is captured **only** by a verified webhook; there is no client-side "success" call. Mutating money endpoints (`/payments/manual`, `/payments/checkout`, `/refund-requests/:id/process`) require an `Idempotency-Key` header (8-64 chars) so retries never duplicate a payment or refund. Money is always integer paise (INR).

## Background jobs and notifications
Queued email/SMS (the outbox), scheduled announcements and attendance auto-lock run from one job cycle. Either set `JOBS_ENABLED=true` (the API process runs the cycle every `JOBS_INTERVAL_SEC`, with a database lock so only one instance runs it) or run `npm run jobs` from cron every minute. In-app notifications are written immediately and do not need the job runner. `MAIL_PROVIDER` and `SMS_PROVIDER` are `log` only until you implement a real adapter. Notification text is generic and available in English and Hindi (the user's `preferredLanguage`).

## Portals
Create logins with `POST /portal-accounts` (guardian or student; activation by emailed link). A guardian sees a child only through an active relationship that staff have **verified** (`POST /students/:id/guardians/:linkId/verify`); fee and result visibility follow the relationship flags. Students see only their own record; students see fees only if `portal.studentCanViewFees` is enabled in school settings.

## HR and tasks
Staff record their own attendance with `POST /staff-attendance/check-in` / `check-out` (server time; the shift is chosen from the duty roster, including overnight shifts; shift times are school-local). HR can record others for up to 48 hours back and correct records with a reason. Leave is counted in half-days; by default an employee's own request is approved directly when the balance suffices — set `approvals.leave.required: true` in school settings for an approval step. Supervisors (housekeeping, maintenance, transport, security) work on their **direct reports**: set each employee's `supervisorId` in the staff directory. Tasks, recurring schedules, escalation and absence marking run from the job cycle (`JOBS_ENABLED=true` or `npm run jobs`).

## Accounting, procurement, meetings and compliance (Release 3)
See `docs/FRONTEND_INTEGRATION.md` for the screens, flows and error codes, and `docs/IMPLEMENTATION_PLAN.md` for design and limitations. Money is integer paise. Maker-checker is enforced (the person who prepared a voucher or invoice cannot approve, post or pay it, and a School Admin does not hold the approval permissions by default). A new role, Finance Manager, is added by `npm run seed`. The AI assistant is a visible, disabled **COMING SOON** placeholder only; there is no AI endpoint.

## Reports, exports and imports
`GET /reports/overview|students|staff|attendance/summary|attendance/low|exams/:examId/analysis` (school-wide readers only), CSV exports (`POST /exports`, then a short-lived signed link), CSV imports for library books, inventory items, students (optionally enrolled into a class and section of the active session), staff (no login, salary or supervisor) and guardians (linked to students by admission number, shared across siblings, links start unverified) (`POST /imports`, `/validate`, `/commit`; all rows must pass; importing people also needs `students.create`, `staff.create` or `guardians.create`), and a read-only audit log (`GET /audit-logs`). PDF downloads (same rights as the matching JSON route, never cached): staff `GET /report-cards/pdf`, `GET /payslips/mine/pdf?period=YYYY-MM`, `GET /staff/:id/payslips/pdf?period=`, `GET /certificates/:id/pdf` (issued only), parent portal `/portal/parent/children/:id/report-cards/:examId/pdf` and `/certificates/:certId/pdf`, student portal `/portal/student/report-cards/:examId/pdf`. Exports can be CSV, Excel (.xlsx) or PDF (PDF capped at 5,000 rows; Hindi prints correctly using the bundled Noto fonts in `src/assets/fonts`, SIL Open Font License).
