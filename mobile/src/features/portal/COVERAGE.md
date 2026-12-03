# Portal coverage (`/portal/parent`, `/portal/student`)

| Route | Covered by |
|---|---|
| GET /portal/parent/children | parentPortal `children`, `child` hub |
| GET /portal/parent/children/{id} | hub header (uses the children list; profile detail adds nothing on a phone) |
| …/attendance, results, report-cards/{examId}(+/pdf), timetable, transport, library, pickup-authorizations | report/resource screens in `defs.ts` |
| …/certificates (GET, POST, /{certId}/pdf) | `CertificatesScreen` |
| …/homework (+resources, download-link) | `HomeworkScreen` |
| …/meetings/events, events/{id}, bookings (GET/POST), cancel | `MeetingsScreen` |
| …/fee-account, payments/{id}/receipt (JSON) | `FeesScreen` (receipt panel, shareable text) |
| POST …/payments/checkout | `FeesScreen`, **only when a payment launcher is registered** (see paymentLauncher.ts) |
| GET …/payments/{paymentId} | skipped: the fee account already lists every payment with its status |
| GET …/photo (parent and student) | skipped: image endpoint, not needed for the first release |
| /portal/student/* (profile, attendance, results, report cards, timetable, transport, library, homework, submissions, submission/documents, fees) | studentPortal screens + `HomeworkScreen`/`FeesScreen` |
| POST /portal-accounts, /portal-accounts/revoke | admin group |
