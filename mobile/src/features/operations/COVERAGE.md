# Operations coverage (HR/attendance, tasks, library, assets, repairs, inventory, canteen)

| Routes | Covered by |
|---|---|
| /staff-attendance/mine, check-in, check-out | `hr/checkin` (server stamps the time) |
| /staff-attendance list, get-by-row, corrections POST, summary | `hr/staff-attendance`, `hr/attendance-summary` |
| /staff-attendance/{id}/corrections GET | skipped (history view) |
| /leave-requests (mine, create, list, approve, reject, cancel), /leave-balances GET | `hr/leave-*` |
| /leave-balances/adjust | skipped: back-office correction |
| /leave-types, /shifts (list, create, patch, delete) | `hr/leave-types`, `hr/shifts` |
| /duty-rosters (mine, list, create, substitute, delete) | `hr/rosters*` |
| /tasks (mine, list, overdue, create, get, assign, claim, start, pause, resume, checklist, complete, verify, cancel, evidence upload, reports) | `tasks/*` |
| /tasks/{id}/evidence/{docId}/download-link | skipped: opening evidence files |
| /task-templates, /task-schedules (all routes) | `tasks/templates`, `tasks/schedules` |
| /library-books (list, create, get, patch, delete, copies POST) | `library/books` |
| /library-books/{id}/copies/{copyId}/status | skipped: per-copy damage/withdraw is a shelf-audit task |
| /library-loans (list, create, get, return, renew, lost, borrowers search) | `library/loans` (borrower search needs 3+ letters) |
| /library-fines list, collect, waive | `library/fines` |
| /assets (list, create, get, patch, retire, dispose) | `assets/assets` |
| /maintenance-work-orders (all routes) | `maintenance/work-orders` |
| /facilities-reports/summary | `maintenance/summary` |
| /inventory-items (list, create, patch, delete) | `inventory/items` |
| /inventory-transactions list, create | `inventory/transactions` (the server has an `eventKey` replay guard; the app does not send one, so a double tap after a network timeout could record twice. The button is disabled while sending.) |
| /canteen-checks list, create, review, close | `canteen/checks` |
