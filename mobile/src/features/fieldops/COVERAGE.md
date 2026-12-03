# Field operations: coverage

Modules: **security** (gate, visitors, vehicles, incidents) and **transport** (buses, routes, trips, inspections, incidents).

## Security
| Screen | Backend | Notes |
| --- | --- | --- |
| Gate pickup | `GET /gate/students/search`, `GET /gate/students/:id/receivers`, `POST /gate/pickup-releases` | Method is derived from the receiver type, never OTP. An unlisted person is recorded as a refusal; the server decides and alerts. A stable `eventKey` makes retries safe. |
| Pickup log, visitors, vehicle entries, incidents | list / create / actions | Visitor and vehicle detail are drawn from the list row (no get-one route or different gate). |

## Transport
| Screen | Backend | Notes |
| --- | --- | --- |
| My trips | `GET /trip-assignments/mine` | Shows the server's "not linked to a staff record" message for users without one. |
| Run a trip (crew) | `GET /trip-assignments/:id`, `POST .../dispatch`, `.../passenger-events`, `.../sweep`, `.../complete`, `GET .../receivers` | Passenger buttons follow the server's state machine (checked against `rules.js` in tests). Stop is sent only where the server wants it. Handover receivers come from the server's verified list. Blocked dispatch shows the server's reasons. Stable `eventKey` per child and event. |
| Pre-trip inspection | `GET /vehicle-inspections/checklist`, `POST /vehicle-inspections` | Safety-critical items cannot be answered N/A. The server computes the result; a critical fault blocks dispatch. |
| Unresolved trips and review | `GET /trip-assignments/unresolved`, `POST .../passengers/:studentId/resolve`, `POST .../review` | Needs passenger access to see names. |
| All trips | list, create, detail, refresh roster, add child, substitute conductor, cancel | |
| Vehicles | list, create, edit, detail (paperwork status), schedule maintenance, paperwork-due report | Maintenance completion is a separate screen (the engine cannot put a job id into an action path). |
| Routes | list, create (stops as rows), edit name / start time / duration / days, detail, archive | **Editing the stops of an existing route is not offered**: the server matches stops by id and refuses to drop stops that children use. Use the web app for that. |
| Bus assignments | assign screen (route then stop), list, end | |
| Inspections, incidents, summary | list / clear / report / acknowledge / resolve / summary (max 92 days) | |

## Not covered
- Editing stops of an existing route (above). Writing odometer or fuel history beyond what trips record.
- Live GPS: the backend has none, so the app shows none.
- Per-child resolve for users without passenger-read access (names are hidden by the server).

## Verified
Contract tests check every path, permission gate, form body, query key and lookup against the real backend routes and Zod schemas. `tests/features/transportLogic.test.ts` compares the passenger state machine, event rules, inspection rules and sweep checklist with the backend's own `rules.js`. Nothing was run on a device.
