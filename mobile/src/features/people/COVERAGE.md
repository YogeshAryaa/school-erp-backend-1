# People coverage (students, guardians, admissions, staff, HR cases)

| Routes | Covered by |
|---|---|
| /students list, create, get, patch, archive | `students/students` |
| /students/{id}/enrollments (GET, POST), promotions, transfers, withdraw | actions and "Class history" on the student |
| /students/{id}/medical PUT | "Set medical alert" action (GET medical is not shown; only the write is offered) |
| /students/{id}/guardians GET | "Guardians" block on the student |
| POST/PATCH/DELETE /students/{id}/guardians…, /verify | skipped: linking and verifying guardians is a desk workflow with flags per link |
| /students/{id}/pickup-authorizations GET | "Authorised pickup" block |
| POST/DELETE pickup-authorizations | skipped for now |
| /students/{id}/photo, /documents, /fee-account | skipped: file handling and the fee view live in the portal and fee screens |
| /guardians list, create, get, patch | `students/guardians` |
| /admissions list, create, get, patch, review, request-documents, accept, reject, withdraw, enroll | `admissions/applications` |
| /admissions/{id}/documents | skipped: document verification is a desk workflow |
| /admission-enquiries list, create, get, patch, status, follow-ups, done, convert, follow-ups/due | `admissions/enquiries`, `admissions/followups` |
| /staff list, create, get, patch, status, status-history, contracts, credentials, salary (PUT) | `staff/staff` |
| /staff/credentials/expiring | `staff/expiring` |
| /staff/{id}/credentials verify/reject, contracts terminate, link-user, onboarding, exit initiation, salary GET | skipped: per-item admin steps, desktop |
| /departments, /job-roles (list, create; department patch) | `staff/departments`, `staff/job-roles` |
| /staff-assignments list, create, end | `staff/assignments` |
| /exit-cases list, get, start-clearance, approve, complete, cancel | `staff/exits` |
| /exit-cases/{id}/items/{code}, /onboarding-cases/* | skipped: checklist ticking is a desktop workflow |
| /certificates list, create, get, approve, reject, issue, cancel, revoke, pdf | `certificates` |
| /complaints (mine, create, get, triage, start, escalate, resolve, close) | `grievances` (reviewers work from list rows because GET one needs the reporter permission) |
| /complaints evidence upload and download | skipped: confidential file handling needs a dedicated review |
| /vacancies, /recruitment-applications (all steps incl. hire) | `recruitment` |
| /staff-reviews (list, mine, create, patch, submit, acknowledge) | `performance` |
| /training-records (list, mine, create, delete) | `training` |

Notes: the enquiry "assigned to" picker uses `/users` and needs that permission; the field is optional.
