# Feature build brief (read fully before writing code)

You are building one feature group of a React Native (Expo, TypeScript) mobile app for the School ERP backend.
Backend source (READ-ONLY, never modify): `../server` — Express + MongoDB, Zod validation on every route.
Mobile project: `/home/claude/school-erp-mobile`. Your files live ONLY in `src/features/<your-group>/**` and `tests/features/<your-group>*.test.ts`.

## 1. Read first
- `../server/docs/FRONTEND_INTEGRATION.md`, `docs/architecture/API_CONVENTIONS.md`
- `src/engine/types.ts` (the declarative module format you will mostly write), `src/ui/index.tsx` (UI kit), `src/api/client.ts`,
  `src/lib/format.ts`, `src/lib/files.ts`, `src/nav/useAppNav.ts`, `src/auth/AuthContext.tsx` + `useAccess.ts`
- `src/shared/permissions/catalogue.js` in the backend (the permission codes + NAVIGATION_MODULES keys)
- For EACH endpoint you cover: the module's `routes.js` (permission guard + which Zod schema), `validation.js` (exact body/query fields,
  enums, required-ness), `service.js` (state machine, business rules, errors), the Mongoose `model.js`/serializers (shape of what is returned).
  **Never guess a field name.** Strict schemas reject unknown fields with HTTP 400.
- Route table helper: `node scripts/route-map.mjs` writes `scripts/.cache/route-map.json` (method, full path, permission codes, body/query schema
  refs). For POST/PUT/PATCH routes it shows `body: null`, still read the handler — it can be body-less OR use a pattern the extractor missed.

## 2. What the app does around you (engine behaviour you can rely on)
`ModuleDef`s are rendered by generic screens:
- **Module menu**: a module appears when the signed-in user's `/auth/me/navigation` contains its `key` (a NAVIGATION_MODULES key). Inside it,
  a screen appears when the user holds `permission` (or any of `anyPermission`). Use the READ code for lists; self-service screens use the self code.
- **ResourceList**: infinite scroll, sends `?page=N&limit=20` (so the endpoint MUST accept page+limit, otherwise set `unpaged: true`), optional
  search box (`?q=`, only if `searchable: true` and the query schema has `q`), `filters` -> query params (keys must exist in the query schema),
  pull-to-refresh, "+" button when `create` exists and the user holds `create.permission`. Row tap opens the detail (if `detail`).
- **ResourceDetail**: GET `detail.path(id)`, header (title/subtitle/badge), `sections` (or auto-render every field if omitted), buttons for
  `actions` (filtered by `when(item)` and `permission`), `related` lists (first page, inline), `pdf` download buttons (authenticated download + share sheet),
  `edit`. An action with `form` opens a form first; `confirm` shows a confirmation dialog first; `idempotent` adds an Idempotency-Key header.
- **FormScreen** renders `FormDef.fields`. User input is converted by `src/engine/formData.ts#buildBody`: empty optionals are omitted, `money` -> integer paise,
  numbers parsed, `datetime` -> ISO instant, dotted names -> nested objects, `lines` -> array of objects. `toBody(body, item)` can reshape afterwards.
  Server 400 `details[].path` are shown next to the matching field.
- **ReportScreen**: optional params form -> GET -> `summary` stat cards + `tables`.
- **Custom screens** (`kind: 'custom'`): full React component for workflows the engine cannot express (marking attendance for a class, entering marks,
  check-in/out, trips). Receives `{ moduleKey, screenId, params }`. Navigate with `useAppNav()` (`openScreen`, `openDetail`, `openCreate`).
- Records may expose `id` or `_id`: use `getId(r)` from `src/lib/format.ts`. Money is integer paise: `formatMoney`. Dates: `formatDate/formatDateTime`.
- Status badges: `statusTone(status)` from `src/lib/format.ts`.

Minimal example of a module definition (field names here are ILLUSTRATIVE; yours must come from the real validation.js):
```ts
import type { ModuleDef } from '../../engine/types';
import { opts } from '../../engine/types';
import { formatDate, statusTone, humanize } from '../../lib/format';

export const modules: ModuleDef[] = [{
  key: 'hr', title: 'HR & leave', icon: 'calendar-outline',
  screens: [{
    kind: 'resource', id: 'leave-requests', title: 'Leave requests', icon: 'time-outline', permission: 'hr.leave.read',
    list: {
      path: '/leave-requests', filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['pending', 'approved', 'rejected']) }],
      row: { title: (r) => r.staff?.name ?? '—', subtitle: (r) => `${formatDate(r.startDate)} → ${formatDate(r.endDate)}`, badge: (r) => ({ text: humanize(r.status ?? ''), tone: statusTone(r.status) }) },
    },
    detail: {
      path: (id) => `/leave-requests/${id}`, title: (d) => d.staff?.name ?? 'Leave request',
      actions: [{ key: 'approve', label: 'Approve', method: 'POST', path: (d) => `/leave-requests/${d.id}/approve`, when: (d) => d.status === 'pending', permission: 'hr.leave.approve',
                  form: { title: 'Approve leave', fields: [{ kind: 'textarea', name: 'note', label: 'Note' }] } }],
    },
    create: { path: '/leave-requests', permission: 'hr.leave.request', form: { title: 'Request leave', fields: [/* exact fields from leaveRequestBody */] } },
  }],
}];
```

## 3. Rules (each one is checked by tests or review)
1. **Contract first.** Method, path, query keys, body fields, enum values and permission codes must match the backend source exactly. `FEATURES=<group> npm test`
   verifies this for engine-driven screens; it also scans your custom screens' `api.get('/…')`/`list('/…')` literals.
2. **Phone-sized, role-aware.** Think about who holds the phone: parent, teacher, driver, gate guard, accountant, principal. Build the screens they would
   really use on a phone (lists, detail, approve/reject, create with a sensible form, PDFs, reports). Long master-data configuration that is only sensible on
   a desktop may be skipped, but say so in COVERAGE.md. Do not silently skip: every route in your mounts is either covered or listed with a reason.
3. **Never fake.** If the backend cannot persist or authorise something, do not simulate it. Use `kind: 'placeholder'` (never calls an API) or skip.
4. **State machines.** `when(item)` must mirror the server's legal transitions (read the service). Server remains the authority; 409/422 messages are shown to the user.
5. **Money & idempotency.** Money is integer paise (`kind: 'money'`). Money-moving or duplicate-sensitive POSTs: `idempotent: true` (check whether the route requires an
   `Idempotency-Key`). Never show a success state that the server did not confirm.
6. **Defensive mappers.** `row`, `title`, section `value` functions must not throw on `{}` (tests call them with `{}`): use `?.` and fallbacks. Use `guessTitle(r)` from format.ts as a fallback title.
7. **Query rule.** Only send query keys the route's query schema declares (the server returns 400 on unknown keys).
8. **Custom screens**: use the UI kit; always handle loading / empty / error (`ErrorBanner` with retry); pull-to-refresh via `Screen onRefresh`; disable submit while pending
   (no double submit); confirm destructive actions (`confirmAsync`); show the server's error message (`alertError`); accessibility labels on touchables; no secrets in logs.
   Put hand-built request bodies in EXPORTED PURE functions (`buildXxxPayload`) and unit-test them against the real Zod schema (see §5).
   Write API paths as literal or template strings inside `api.<verb>(...)`/`list(...)`/`downloadAndShare(...)` so the static scan can verify them.
9. **Sensitive data.** Salary/HR/health/finance screens only behind their permission; do not copy personal data into logs or route params beyond ids.
10. **No touching shared files.** Do not edit `src/engine/**`, `src/ui/**`, `src/api/**`, `src/lib/**`, `src/auth/**`, `src/nav/**`, `src/registry.ts`, `tests/helpers/**`,
    `tests/contract/**`, `scripts/**`, `package.json`. If you need a change there, do NOT make it; list it under ENGINE REQUESTS in your final report with the exact need.
    You may not add npm dependencies (network is blocked; only `react`, `react-native`, `@expo/vector-icons`, `@react-navigation/*`, expo-* already in package.json exist at runtime).
11. **Language.** Plain, friendly labels for school staff ("Mark attendance", "Fee dues"), Indian context (₹, 1 Apr 2026, 24-hour time).
12. Icons are Ionicons names (e.g. `'people-outline'`, `'cash-outline'`, `'checkmark-circle-outline'`): use real, existing names only.

## 4. Module/screen conventions
- `ModuleDef.key` = a NAVIGATION_MODULES key (test enforced). Several groups may contribute to the same key (screens are merged); screen ids must be unique within the key
  (prefix ids if your group shares a key with another, e.g. `timetable-…`). Set `featured: true` on the 1–2 modules per group that deserve a Home tile.
- Mark the primary read permission on every screen. For approval queues add a filtered list (e.g. `status: 'pending'`) as its own screen titled "Pending approvals".
- Parent/student portal screens are scoped by child: use `ctx.params.childId` in path builders and `useAppNav().openScreen(moduleKey, screenId, { childId })`.

## 5. Verification loop (run these; paste nothing but the result lines into your report)
```bash
cd /home/claude/school-erp-mobile
FEATURES=<group> npx --no-install tsx --tsconfig tsconfig.test.json --test "tests/**/*.test.ts"      # contract + your own tests
bash scripts/typecheck.sh 2>&1 | grep -E "src/features/<group>|tests/features/<group>"               # your files must be error-free
```
The type-check uses shims (React/RN types are `any`): annotate callback parameters yourself (`(r: any) =>`). Other groups' files may be mid-edit; ignore their errors.
Pure-logic tests: `tests/features/<group>.test.ts` using `node:test`; to validate a hand-built payload against the real backend schema:
```ts
import { findRoute, loadSchema, contractIssues, backendAvailable } from '../helpers/backend';
const route = findRoute('POST', '/attendance/sessions');            // method + concrete or templated path
const schema = await loadSchema(route!.body);                       // the route's Zod schema
assert.deepEqual(contractIssues(schema, buildSessionPayload(input)), []);
```
(`contractIssues` reports unknown/missing fields, wrong types and rejected enum values; it ignores range/regex rules that depend on sample data — also check those by reading the schema.)
Where the route map cannot resolve a schema, import it yourself: `await import(pathToFileURL('../server/src/modules/<m>/validation.js').href)`.

## 6. Deliverables
1. `src/features/<group>/index.ts` exporting `modules: ModuleDef[]` (split into files per module area for readability; custom screens as `.tsx`).
2. `src/features/<group>/COVERAGE.md`: a table of EVERY route under your mounts -> covered by (screen id) | skipped (reason).
3. Tests passing, type-check clean for your files.
4. Final message (<= 300 words): what you built (modules/screens/custom screens), routes skipped and why, assumptions or things you could not verify,
   ENGINE REQUESTS (if any), and any backend behaviour you noticed that the app has to work around.
