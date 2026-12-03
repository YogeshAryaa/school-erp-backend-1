# School ERP: mobile app

An Expo / React Native / TypeScript app for the School ERP backend (`school-erp-backend-release3`). One app serves every
role. What a person sees comes from the server's `/auth/me/navigation` and their permissions, so a parent, a teacher and an
administrator each get their own screens.

> **Read this first.** This code was written and checked without a phone or emulator. It has been type-checked, unit-tested,
> and tested against the real backend's route list and Zod schemas. It has **never been run on a device**. Expect to fix some
> layout, dependency-version and platform problems on first launch. The list of things most likely to need attention is in
> "Known risks" below.

## Run it

```bash
npm install
npx expo install --fix        # aligns Expo package versions with the installed SDK (package.json targets SDK 54)
c
```

- `EXPO_PUBLIC_API_URL`: the backend's `/api/v1` address. The default is `http://localhost:4000/api/v1`, which a phone cannot
  reach; use your computer's network address (for example `http://192.168.1.20:4000/api/v1`) or a deployed HTTPS URL.
  It can also be changed on the sign-in screen.
- `EXPO_PUBLIC_SCHOOL_CODE`: optional, pre-fills the school code.
- Start the backend first (see its own README). The app needs it for everything; there is no offline mode.

## Scripts

| Command | What it does |
|---|---|
| `npm run typecheck` | TypeScript check (`tsconfig.check.json`) |
| `npm test` | All unit and contract tests (92) |
| `npm run check:routes` | Rebuilds the backend route map used by the contract tests (`scripts/.cache/route-map.json`) |

The contract tests read the backend source (default `../server`, the sibling folder; set `BACKEND_DIR` to point elsewhere). Without
the backend present they skip rather than fail. `FEATURES=<group>` limits which feature groups load
(`portal, learning, people, finance, ledger, operations, fieldops, admin`).

## How it is built

- `src/api`: HTTP client. Bearer access token held in memory, one shared refresh on a 401 (`POST /auth/refresh`), one retry,
  Idempotency-Key on money-moving calls, uploads as multipart.
- `src/engine`: a declarative engine. Most back-office modules are plain data (`ModuleDef` → screens: list, detail, form,
  report), validated and shaped exactly like the backend's strict Zod bodies (unknown fields are rejected by the server, so
  the engine sends only declared fields; money is typed in rupees and sent as integer paise).
- `src/features/<group>`: the modules. Anything that needs its own UI is a custom screen. Each group has a `COVERAGE.md` that
  maps backend routes to screens and lists, honestly, what is **not** covered.
- `src/registry.ts`: merges all groups. Navigation and visibility come from the server (`useAccess().can(code)`).
- `tests/`: unit tests, plus `tests/contract/` which checks every screen's routes, permission codes, form bodies and query
  keys against the real backend.

## What is covered

Parent/student/teacher portals, learning (timetable, attendance, homework, exams, results), people (students, staff,
admissions, enquiries, leave), finance (fee collection, invoices, concessions, refunds, fee setup, payroll, reimbursements,
expenses), ledger/accounting, operations (library, transport, inventory, visitors, tasks), field operations, and
administration (school, settings, users, roles, academics, announcements, audit, reports, exports, imports).
See the `COVERAGE.md` in each feature folder for exact routes, and the skipped ones.

The AI Assistant is visible but disabled and labelled **COMING SOON**. Hostel, health office, counselling, sports and alumni
appear as "Coming later" cards because the backend has no such routes; the app never simulates a workflow the server cannot save.

## Online fee payment (Razorpay)

Parents see a Pay button only after a payment launcher is registered. Razorpay's checkout needs a native SDK that cannot run
in Expo Go:

```bash
npx expo install react-native-razorpay   # then build a development build, not Expo Go
```

Call `registerPaymentLauncher(...)` once at start-up (see `src/features/portal/paymentLauncher.ts`) with a function that opens
checkout. The app marks a payment "paid" only after the server confirms it from Razorpay's webhook.

## Known risks

1. **Never run on a device.** Layout and runtime issues are likely.
2. **Dependency versions.** `package.json` targets Expo SDK 54; run `npx expo install --fix` after `npm install`.
3. **Sign-in refresh depends on a cookie.** The backend's refresh credential is an httpOnly cookie. React Native's networking
   keeps it in the native cookie jar, which normally works over HTTPS; over plain HTTP, or if the jar misbehaves, the person is
   signed out when the access token expires. Test this early against your deployment.
4. **File APIs.** `expo-file-system` changes between SDK versions; downloads, receipts and exports use it.
5. **Dates are typed as text** (YYYY-MM-DD) rather than picked from a calendar.
6. **Not checked by tests:** response shapes (screens read fields defensively) and inline route schemas.
7. **Some pickers need extra permission.** For example the enquiry assignee picker lists `/users`, which not every role may read.
8. **Backend gaps, not app bugs:** role assignments cannot be revoked (no list route), and images such as the gallery and
   school logo are not previewed.
9. **Skipped on purpose** (desktop-style or bulk): timetable editor, staff onboarding and exit, pickup authorizations, guardian
   linking, payroll record listing, role-permission editing, among others. Each is named in its `COVERAGE.md`.

## Deliverable checkpoints

The project was built in module groups; a zipped checkpoint was saved after each group. The latest includes everything.
