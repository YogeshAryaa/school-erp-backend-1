# Admin group: coverage

Modules: **administration**, **academics** (merged with the timetable screens), **announcements**, **audit**, **reports** ("Reports & exports") and **imports**.

| Area | Screens | Backend |
| --- | --- | --- |
| School profile | one custom screen: view, edit details, upload/replace/remove logo | `GET/PATCH /school`, `PUT/DELETE /school/logo` |
| School settings | custom screen, 12 sections, each saved on its own (so nothing else is overwritten) | `GET/PATCH /school/settings` |
| Logins | list, search, create, edit, disable/enable, give a role | `/users`, `/users/:id/(disable|enable|role-assignments)` |
| Roles | view only (name, reach, permission codes) | `GET /roles` |
| Portal logins | give / remove access for a guardian or student | `POST /portal-accounts`, `/portal-accounts/revoke` |
| Buildings and rooms | list, create, rename/capacity, archive | `/locations` |
| School gallery | photos and video links: add, remove | `/school/gallery*` |
| Academic years | create, edit, start, close, archive | `/academic-sessions*` |
| Calendar and working days | entries: create, edit, remove; working-day count | `/calendar/*` |
| Classes, sections, subjects | create, edit, archive; "set up Class 1 to 12" | `/classes*`, `/sections*`, `/subjects*` |
| Grading schemes | create, edit (band editor with a live 0-100 check), delete | `/grading-schemes*` |
| Announcements | draft, edit, schedule, publish now, archive | `/announcements*` |
| Audit log | filtered list, entry detail | `/audit-logs*` |
| Reports | overview, students, staff, attendance by class, low attendance, exam analysis | `/reports/*` |
| Downloads | create CSV/Excel/PDF exports, download | `/exports` (list, create, download-link) |
| Bulk import | upload CSV, check, add records, cancel; file layout help | `/imports*` |

## Not covered (and why)
- **Role permission editing** (`PUT /roles/:id/permissions`, `GET /permissions`): changing what a role may do is a security-sensitive job over 300 codes. Use the web app.
- **Taking a role away** (`DELETE /users/:id/role-assignments/:assignmentId`): **backend gap**. No route lists another person's role assignments, so the app cannot know the assignment id. Giving a role works.
- **Role reach limited to a class, section, subject or department**: needs a record picker per type; the app offers school-wide, own records, assigned classes/records and linked children.
- **Viewing gallery photos / school logo images** (`GET /school/logo`, `GET /school/gallery/:id/file`, `GET /public/school-logo/:code`): images need the sign-in header, so the app lists captions but does not preview them.
- `GET /exports/:id` (the list already shows status) and `GET /exports/download/:token` (opened by the signed link).
- Public and webhook routes (`/public/*`, `/auth/refresh` is handled by the sign-in layer).
- Announcement **section-level audience** is not editable (kept as it was when you edit); "class" audience is.

## Engine fix made here
Edit and action forms on lists that have no "get one" route (`fromList` details) tried to fetch `/…/:id` and would have failed. They now use the row the list showed. This also helps earlier modules (e.g. refund and visitor actions with forms).

## Verified
Unit tests compare the app's rules with the backend's: academic year dates and transitions, grading-band rules, location parent rules; every settings section is built into a body and parsed by the real Zod schema, including both ends of every limit; school, user, role-assignment, portal, announcement, academics and gallery-video forms are parsed by their schemas; export and import lists and permissions are read from the backend source. Contract tests check every registry screen's routes, gates, bodies and filter keys. Nothing was run on a device.
