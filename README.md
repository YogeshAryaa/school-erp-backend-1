# School ERP: backend + mobile app in one project

```
school-erp-fullstack/
  server/   Node 20 + Express + MongoDB backend (unchanged release 3), API at /api/v1
  mobile/   Expo / React Native / TypeScript app that talks to that API
  package.json   shortcuts for both
```

The mobile app calls the real backend routes. Every screen's route, permission code, form body and query keys are
checked by tests against the backend source in `server/`. See "What is and is not verified" before relying on it.

## 1. Start the backend

Needs Node 20+ and a MongoDB database (a free MongoDB Atlas cluster, or a local `mongod`).

```bash
cd server
npm install
cp .env.example .env
#   edit .env: set MONGODB_URI (e.g. mongodb://127.0.0.1:27017/school_erp for a local MongoDB, or your Atlas string)
#   and JWT_ACCESS_SECRET (at least 32 random characters)
#   keep DEFAULT_SCHOOL_CODE=demo (or choose your own; you type it on the app's sign-in screen)
npm run sync-indexes
BOOTSTRAP_ADMIN_EMAIL=admin@school.in BOOTSTRAP_ADMIN_PASSWORD='Strong-pass-123' npm run seed
npm run dev          # http://localhost:4000/api/v1/health
```

**Windows PowerShell:** set the seed variables like this instead of the `NAME=value command` form:
`$env:BOOTSTRAP_ADMIN_EMAIL="admin@school.in"; $env:BOOTSTRAP_ADMIN_PASSWORD="Strong-pass-123"; npm run seed`

**Change from the original backend:** the original `server/src/config/env.js` only read real environment variables and never
loaded `.env`, so `cp .env.example .env` had no effect ("JWT_ACCESS_SECRET: Required"). `env.js` now loads `server/.env`
when it exists (Node 20.12+; variables already set in the environment win; tests never read it). That is the only edit to `server/`.

`npm run seed` creates the school, the default roles and the first School Admin. Use that email and password to sign in.
Change the example password.

## 2. Start the mobile app

```bash
cd mobile
npm install
npx expo install --fix      # aligns Expo package versions with the SDK (package.json targets SDK 54)
EXPO_PUBLIC_API_URL=http://<your-computer-ip>:4000/api/v1 EXPO_PUBLIC_SCHOOL_CODE=demo npx expo start
```

- Use your computer's network address in the URL, not `localhost` (a phone cannot reach `localhost`). The phone and the
  computer must be on the same Wi-Fi. The address can also be changed on the app's sign-in screen.
- Open the app in Expo Go (or an emulator). Sign in with the administrator you seeded and the school code.
- From the root you can also use `npm run install:all`, `npm run server:dev`, `npm run mobile:start`.

### Things to know when connecting the two
- **Sign-in refresh uses the server's httpOnly cookie.** In development the cookie works over plain HTTP. When the server
  runs in staging/production the cookie is `Secure`, so the server must be reached over HTTPS or the app will sign the
  person out when the 15-minute access token expires. A mobile app sends no browser `Origin`, so `CORS_ORIGINS` does not
  need to list it.
- **Money** is integer paise on the server; the app shows and types rupees.
- **Online fee payment** needs the native Razorpay package, which does not run in Expo Go. See `mobile/README.md`.
  With `PAYMENT_PROVIDER=mock` on the server the payment flow cannot complete a real payment.
- **Uploads and downloads** (documents, receipts, exports) use the server's private storage (`STORAGE_DIR`).

## Tests

```bash
npm --prefix server test          # the backend's own tests (database-free ones; see server/README.md for the DB ones)
npm --prefix mobile test          # 92 mobile tests, including contract tests against ../server
npm --prefix mobile run typecheck
```

## What is and is not verified

Verified: the mobile project type-checks; its 92 tests pass; contract tests confirm each screen's routes, permission
codes, request bodies and query keys against the backend's real route files and Zod schemas.

**Not verified:** the two have not been run together. The app was never run on a phone or emulator, and the backend was
not started against a real database during this work. Expect some first-launch fixes (layout, Expo versions, response
fields, the cookie refresh). Report any error or screenshot and it can be fixed. Details and the list of skipped routes
are in `mobile/README.md` and each `mobile/src/features/*/COVERAGE.md`.

Backend gaps, not app bugs: role assignments cannot be revoked (no list route), and gallery/logo images are not previewed.
