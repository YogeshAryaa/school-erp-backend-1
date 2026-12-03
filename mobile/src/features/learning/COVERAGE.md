# Learning coverage (attendance, exams, homework, timetable, meetings, compliance)

| Routes | Covered by |
|---|---|
| /attendance/sessions (GET, POST), /{id}, /{id}/records, /submit, /lock, /records/{id}/corrections (POST) | `MarkAttendanceScreen`, `SessionsListScreen`, `AttendanceSessionScreen` |
| GET /attendance/records/{id}/corrections | skipped: audit trail, desktop-style detail |
| GET /attendance/reports | report `report` (section mode). Per-student mode is covered by the portal and student screens |
| /exams (list, create, get, patch, schedule, remarks, publish-results) | `examinations/exams` resource + actions |
| /exam-subjects (list, marks GET/PUT, submit-marks, review) | `PapersScreen`, `MarksEntryScreen` |
| /exam-results list, history, corrections, approve, reject; /report-cards(/pdf) | `ResultsScreen` |
| /homework (list, create, get, patch, publish, close, archive), /{id}/submissions, feedback | `homework` resource, `SubmissionsScreen` |
| POST /homework/{id}/documents, /documents/{docId}/download-link | skipped: attaching files to homework from a phone is rare; students/parents download via the portal |
| /periods GET/POST | `timetable-periods` |
| PATCH/DELETE /periods/{id} | skipped: configuration, desktop |
| /timetable list, get, publish, new-version, /mine | `timetable-list`, `timetable-mine` |
| POST /timetable, PUT /timetable/{id}/entries, POST /timetable/validate | skipped: the weekly grid editor is a desktop workflow |
| /meetings/events (list, create, get, patch, publish, close, cancel, availability) | `meeting-events` (availability for the signed-in teacher only) |
| /meetings/events/{id}/slots | skipped: slots are summarised in the booking views |
| /meetings/bookings (list, get, cancel, outcome, no-show) | `meeting-bookings` |
| POST /meetings/bookings (book on behalf) | skipped: front-desk workflow |
| /compliance/dashboard, /submissions (list, create, get, validate, submit, outcome, reopen), /students (list, get, consents POST) | `compliance` screens |
| PATCH /compliance/students/{id}, GET consents, /validation, /export, /ids/validate, /ids/commit | skipped: bulk validation, ID import and exports are desktop workflows |
