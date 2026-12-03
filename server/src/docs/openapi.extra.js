// Phases J-P plus accounting, procurement, meetings, compliance and meta. One line per operation: "METHOD /path | summary". Every operation needs a bearer token except the two marked (public).
const LINES = `
GET /vehicles | List vehicles
POST /vehicles | Register a vehicle
GET /vehicles/compliance | Vehicles with expired, missing or soon-expiring paperwork
GET /vehicles/{id} | Vehicle with compliance and maintenance
PATCH /vehicles/{id} | Update (not out of service while trips are scheduled)
GET /vehicles/{id}/maintenance | Maintenance schedule
POST /vehicles/{id}/maintenance | Schedule maintenance
POST /vehicles/{id}/maintenance/{maintenanceId}/complete | Complete maintenance
GET /transport-routes | List routes
POST /transport-routes | Create route with stops
GET /transport-routes/{id} | Route
PATCH /transport-routes/{id} | Update route (stop ids are kept)
DELETE /transport-routes/{id} | Archive route
GET /student-transport-assignments | List student assignments
POST /student-transport-assignments | Assign a student to pickup and/or drop route and stop
POST /student-transport-assignments/{id}/end | End assignment
GET /trip-assignments | Trips (scoped to the caller's own and direct reports')
GET /trip-assignments/mine | My trips (driver or conductor)
GET /trip-assignments/unresolved | Trips with children not accounted for
POST /trip-assignments | Create trip (overlap and crew checks)
GET /trip-assignments/{id} | Trip: drivers get counts only, conductors the roster
POST /trip-assignments/{id}/roster/refresh | Refresh roster before departure
POST /trip-assignments/{id}/passengers | Add a late rider (supervisor)
GET /trip-assignments/{id}/passengers/{studentId}/receivers | Who may receive this child (names only)
POST /trip-assignments/{id}/passengers/{studentId}/resolve | Resolve a child who is not accounted for
POST /trip-assignments/{id}/dispatch | Dispatch (blocked by paperwork, licence, leave, inspection, capacity, odometer)
POST /trip-assignments/{id}/passenger-events | Record boarding, absence, drop-off, handover, exception (idempotent)
POST /trip-assignments/{id}/sweep | End-of-trip bus sweep
POST /trip-assignments/{id}/complete | Complete (needs a clear sweep; never marks children safe)
POST /trip-assignments/{id}/substitute-conductor | Replace the conductor
POST /trip-assignments/{id}/review | Supervisor review (needs every child accounted for)
POST /trip-assignments/{id}/cancel | Cancel a scheduled trip
GET /vehicle-inspections/checklist | Inspection checklist
GET /vehicle-inspections | List inspections
POST /vehicle-inspections | Submit inspection (server decides critical items)
POST /vehicle-inspections/{id}/clear | Clear a failed critical inspection (not the inspector)
GET /transport-incidents | List incidents
POST /transport-incidents | Report incident
POST /transport-incidents/{id}/acknowledge | Acknowledge
POST /transport-incidents/{id}/resolve | Resolve
GET /transport-reports/summary | Transport and safety overview
GET /portal/parent/children/{id}/transport | Child's route, stop and today's journey status
GET /portal/student/transport | My route and journey status
GET /visitor-logs | Visitor log (guards: two-day window)
POST /visitor-logs | Register or walk-in visitor
POST /visitor-logs/{id}/check-in | Check in (ID type only)
POST /visitor-logs/{id}/check-out | Check out
POST /visitor-logs/{id}/deny-entry | Deny entry
GET /vehicle-entry-logs | Gate vehicle log (90-day retention)
POST /vehicle-entry-logs | Vehicle in
POST /vehicle-entry-logs/{id}/exit | Vehicle out
GET /security-incidents | Incidents (own reports, or all with restricted access)
POST /security-incidents | Report incident
GET /security-incidents/{id} | Incident (restricted fields only for reviewers and the reporter)
POST /security-incidents/{id}/assign | Assign reviewer (conflict checks)
POST /security-incidents/{id}/investigate | Start investigation
POST /security-incidents/{id}/escalate | Escalate
POST /security-incidents/{id}/resolve | Resolve
POST /security-incidents/{id}/close | Close
POST /security-incidents/{id}/evidence | Upload evidence
POST /security-incidents/{id}/evidence/{docId}/download-link | Signed evidence link
GET /gate/students/search | Minimal student lookup for pickup
GET /gate/students/{id}/receivers | Who may collect this child (names only)
POST /gate/pickup-releases | Record releasing a child (unauthorised receivers are denied and raise an incident)
GET /gate/pickup-releases | Release history
GET /assets | Assets
POST /assets | Register asset
GET /assets/{id} | Asset with open work orders
PATCH /assets/{id} | Update asset
POST /assets/{id}/retire | Retire
POST /assets/{id}/dispose | Dispose
GET /maintenance-work-orders | Work orders (own requests, or scoped)
POST /maintenance-work-orders | Report a problem
GET /maintenance-work-orders/{id} | Work order
POST /maintenance-work-orders/{id}/triage | Triage priority, safety class, verification policy
POST /maintenance-work-orders/{id}/assign | Assign a maintenance technician
POST /maintenance-work-orders/{id}/start | Start work
POST /maintenance-work-orders/{id}/awaiting-parts | Waiting for parts
POST /maintenance-work-orders/{id}/complete | Complete (materials issued from stock, rolled back on failure)
POST /maintenance-work-orders/{id}/verify | Verify (not the technician)
POST /maintenance-work-orders/{id}/cancel | Cancel
GET /inventory-items | Items (lowStock filter)
POST /inventory-items | Create item (no opening stock field)
PATCH /inventory-items/{id} | Update item
DELETE /inventory-items/{id} | Archive (stock must be zero)
GET /inventory-transactions | Stock movements
POST /inventory-transactions | Post a movement (guarded; never negative; idempotent key)
GET /canteen-checks | Canteen checks
POST /canteen-checks | Submit a check (any failed item makes it failed)
POST /canteen-checks/{id}/review | Review (not the recorder)
POST /canteen-checks/{id}/close | Close after corrective action
GET /facilities-reports/summary | Facilities overview
GET /library-books | Catalogue with copy counts
POST /library-books | Add book and copies
GET /library-books/{id} | Book with copies
PATCH /library-books/{id} | Update book
DELETE /library-books/{id} | Archive book
POST /library-books/{id}/copies | Add copies
POST /library-books/{id}/copies/{copyId}/status | Mark damaged, withdrawn or available
GET /library-loans | Loans
GET /library-loans/borrowers | Borrower lookup (names only)
POST /library-loans | Issue a copy
GET /library-loans/{id} | Loan
POST /library-loans/{id}/return | Return (late fine on open days only)
POST /library-loans/{id}/renew | Renew
POST /library-loans/{id}/lost | Mark lost (replacement price needed)
GET /library-fines | Fines
POST /library-fines/{id}/collect | Collect
POST /library-fines/{id}/waive | Waive (leadership only)
GET /portal/parent/children/{id}/library | Child's books and fines
GET /portal/student/library | My books and fines
GET /salary-plans | Salary plans
POST /salary-plans | Create plan (draft)
GET /salary-plans/{id} | Plan
PATCH /salary-plans/{id} | Edit a draft plan
POST /salary-plans/{id}/activate | Activate (then locked)
POST /salary-plans/{id}/retire | Retire
POST /salary-plans/{id}/assign | Assign plan to staff from a date
GET /payroll-runs | Payroll runs
POST /payroll-runs | Create run for a month
GET /payroll-runs/{id} | Run
POST /payroll-runs/{id}/calculate | Calculate (integer paise; skipped staff listed)
POST /payroll-runs/{id}/adjustments | Add adjustment
DELETE /payroll-runs/{id}/adjustments/{adjustmentId} | Remove adjustment
POST /payroll-runs/{id}/submit-review | Send for review
POST /payroll-runs/{id}/send-back | Send back
POST /payroll-runs/{id}/approve | Approve (not the preparer; freezes the month's attendance)
POST /payroll-runs/{id}/mark-paid | Mark paid (run becomes immutable)
POST /payroll-runs/{id}/cancel | Cancel (not once paid)
GET /payroll-records | Salary records (audited)
GET /payslips/mine | My payslips (paid runs only)
GET /staff/{id}/payslips | A staff member's payslips (audited)
GET /reimbursements | Reimbursement claims
GET /reimbursements/mine | My claims
POST /reimbursements | Submit a claim
GET /reimbursements/{id} | Claim
POST /reimbursements/{id}/approve | Approve (not your own)
POST /reimbursements/{id}/reject | Reject with reason
POST /reimbursements/{id}/mark-paid | Mark paid
POST /reimbursements/{id}/cancel | Cancel own claim
POST /reimbursements/{id}/receipt | Attach receipt
GET /expenses | School expenses
POST /expenses | Record an expense
GET /expenses/{id} | Expense
POST /expenses/{id}/approve | Approve (not the requester)
POST /expenses/{id}/reject | Reject
POST /expenses/{id}/pay | Pay
POST /expenses/{id}/cancel | Cancel
GET /vacancies | Vacancies
POST /vacancies | Create vacancy
PATCH /vacancies/{id} | Update
POST /vacancies/{id}/open | Open
POST /vacancies/{id}/close | Close
GET /recruitment-applications | Applications (names and status; reads audited)
POST /recruitment-applications | Record application
GET /recruitment-applications/{id} | Application (audited)
POST /recruitment-applications/{id}/screen | Screen
POST /recruitment-applications/{id}/interviews | Schedule interview
POST /recruitment-applications/{id}/interviews/{interviewId}/result | Record result (panel member, once)
POST /recruitment-applications/{id}/offer | Make offer (needs a completed non-negative interview)
POST /recruitment-applications/{id}/reject | Reject
POST /recruitment-applications/{id}/withdraw | Withdraw
POST /recruitment-applications/{id}/hire | Hire (vacancy slot taken atomically; creates staff and onboarding)
GET /staff/{id}/onboarding | Onboarding checklist
POST /staff/{id}/onboarding | Start onboarding
POST /staff/{id}/exit | Start exit process
POST /onboarding-cases/{id}/items/{code} | Tick or untick an item
POST /onboarding-cases/{id}/complete | Complete (required items)
POST /onboarding-cases/{id}/block | Block
GET /exit-cases | Exit cases (restricted reason for HR only)
GET /exit-cases/{id} | Exit case with outstanding blockers
POST /exit-cases/{id}/start-clearance | Start clearance
POST /exit-cases/{id}/items/{code} | Sign off a clearance item
POST /exit-cases/{id}/approve | Approve (not the initiator; blocked by anything outstanding)
POST /exit-cases/{id}/complete | Complete (ends employment, revokes access)
POST /exit-cases/{id}/cancel | Cancel
GET /staff-reviews | Reviews (scoped)
GET /staff-reviews/mine | My submitted reviews
POST /staff-reviews | Start a review
PATCH /staff-reviews/{id} | Edit draft
POST /staff-reviews/{id}/submit | Submit
POST /staff-reviews/{id}/acknowledge | Acknowledge (seen, not agreed)
GET /training-records | Training records
GET /training-records/mine | My training
POST /training-records | Add training
DELETE /training-records/{id} | Remove training
GET /certificates | Certificates
POST /certificates | Request a certificate
GET /certificates/{id} | Certificate
POST /certificates/{id}/approve | Approve (not the requester)
POST /certificates/{id}/reject | Reject
POST /certificates/{id}/issue | Issue (frozen snapshot, number, verification code)
POST /certificates/{id}/cancel | Cancel own request
POST /certificates/{id}/revoke | Revoke with reason
GET /certificate-verification/{code} | (public) Check a printed certificate code
GET /portal/parent/children/{id}/certificates | Child's certificates
POST /portal/parent/children/{id}/certificates | Request a certificate for a linked child
GET /admission-enquiries | Enquiries
GET /admission-enquiries/follow-ups/due | My due follow-ups
POST /admission-enquiries | Record an enquiry (duplicate guard)
GET /admission-enquiries/{id} | Enquiry
PATCH /admission-enquiries/{id} | Update
POST /admission-enquiries/{id}/status | Move along the pipeline
POST /admission-enquiries/{id}/follow-ups | Add follow-up
POST /admission-enquiries/{id}/follow-ups/{followUpId}/done | Mark follow-up done
POST /admission-enquiries/{id}/convert | Convert to an admission application
GET /complaints | Confidential complaints: metadata only
GET /complaints/mine | My own reports
POST /complaints | Raise a confidential matter (optionally anonymous)
GET /complaints/{id} | Case (narrative only for investigator, granted people and HR; never subjects)
POST /complaints/{id}/triage | Assign an investigator without conflicts
POST /complaints/{id}/start | Start investigation (assigned investigator)
POST /complaints/{id}/escalate | Escalate (grants this case to leadership)
POST /complaints/{id}/resolve | Resolve
POST /complaints/{id}/close | Close
POST /complaints/{id}/evidence | Upload evidence
POST /complaints/{id}/evidence/{docId}/download-link | Signed evidence link
GET /audit-logs | Audit log (read-only; reading is audited)
GET /exports | My exports
POST /exports | Create an export as csv (default), xlsx or pdf (PDF holds at most 5,000 rows); needs the export right and school-wide read access
GET /exports/{id} | Export
POST /exports/{id}/download-link | Short-lived signed link
GET /exports/download/{token} | (public, signed) Download the file in the format it was created in
GET /imports | My imports
GET /imports/templates/{importType} | Columns for an import type (library_books, inventory_items, students, staff, guardians)
POST /imports | Upload a CSV (multipart)
GET /imports/{id} | Import status and row errors
POST /imports/{id}/validate | Validate every row (all-or-nothing)
POST /imports/{id}/commit | Commit a validated import (idempotent retry)
POST /imports/{id}/cancel | Cancel
GET /reports/overview | Dashboard cards the caller may see
GET /reports/students | Student counts by status, gender and class
GET /report-cards/pdf | Report card as PDF (same scope rules as the JSON report card)
GET /payslips/mine/pdf | Own paid payslip for ?period=YYYY-MM as PDF
GET /staff/{id}/payslips/pdf | A staff member's paid payslip for ?period=YYYY-MM as PDF
GET /certificates/{id}/pdf | Issued certificate as PDF (409 unless issued)
GET /portal/parent/children/{id}/report-cards/{examId}/pdf | Child's report card as PDF
GET /portal/parent/children/{id}/certificates/{certId}/pdf | Child's issued certificate as PDF
GET /portal/student/report-cards/{examId}/pdf | Own report card as PDF
PUT /school/logo | Upload or replace the school logo (multipart file; JPEG/PNG; schools.update)
DELETE /school/logo | Remove the school logo
GET /school/logo | The school logo image (schools.read)
GET /public/school-logo/{code} | (public) The school logo for the login page
GET /school/gallery | School gallery items: photos and video links (schools.read)
POST /school/gallery | Add a gallery photo (multipart file + caption; schools.update)
POST /school/gallery/videos | Add a YouTube or Vimeo link to the gallery
GET /school/gallery/{id}/file | A gallery photo
DELETE /school/gallery/{id} | Remove a gallery photo or video link
PUT /students/{id}/photo | Upload or replace a student's photo (students.update, scoped)
DELETE /students/{id}/photo | Remove a student's photo
GET /students/{id}/photo | A student's photo (students.read, scoped)
GET /portal/parent/children/{id}/photo | A linked child's photo (verified links only)
GET /portal/student/photo | The signed-in student's own photo
GET /reports/staff | Staff counts by status, type and department
GET /reports/attendance/summary | Attendance by class and section over a date range (school-wide readers; submitted/locked sessions only)
GET /reports/attendance/low | Students below an attendance threshold (default 75%, at least 5 counted days)
GET /reports/exams/:examId/analysis | Pass rates, averages, grade spread and subject analysis of a published exam (no student ranking)
GET /accounting/accounts | List accounts
POST /accounting/accounts/bootstrap-defaults | Bootstrap chart
POST /accounting/accounts | Create account
GET /accounting/accounts/{id} | Get account
PATCH /accounting/accounts/{id} | Update account
GET /accounting/financial-years | List years
POST /accounting/financial-years | Create year
GET /accounting/financial-years/{id} | Get year
GET /accounting/financial-years/{id}/opening-balances | Get opening balances
PUT /accounting/financial-years/{id}/opening-balances | Set opening balances
POST /accounting/financial-years/{id}/close | Close year
POST /accounting/financial-years/{id}/reopen | Reopen year
POST /accounting/financial-years/{id}/carry-forward | Carry forward year
GET /accounting/periods | List periods
POST /accounting/periods/{id}/lock | Lock period
POST /accounting/periods/{id}/reopen | Reopen period
GET /accounting/vouchers | List vouchers
POST /accounting/vouchers | Create voucher
GET /accounting/vouchers/{id} | Get voucher
PATCH /accounting/vouchers/{id} | Update voucher
POST /accounting/vouchers/{id}/submit | Submit voucher
POST /accounting/vouchers/{id}/withdraw | Withdraw voucher
POST /accounting/vouchers/{id}/cancel | Cancel voucher
POST /accounting/vouchers/{id}/approve | Approve voucher
POST /accounting/vouchers/{id}/reject | Reject voucher
POST /accounting/vouchers/{id}/post | Post voucher
POST /accounting/vouchers/{id}/reverse | Reverse voucher
GET /accounting/vouchers/{id}/attachments | List attachments
POST /accounting/vouchers/{id}/attachments | vouchers :id attachments
GET /accounting/budgets | Get budgets
PUT /accounting/budgets | Set budgets
GET /accounting/bank-statements | List statements
POST /accounting/bank-statements | Import statement
GET /accounting/bank-statements/{id} | Get statement
GET /accounting/bank-statement-lines | List lines
GET /accounting/bank-statement-lines/{id}/suggestions | Suggestions
POST /accounting/bank-statement-lines/{id}/match | Match line
POST /accounting/bank-statement-lines/{id}/unmatch | Unmatch line
POST /accounting/bank-statement-lines/{id}/ignore | Ignore line
GET /accounting/bank-reconciliation | Reconciliation
GET /accounting/reports/trial-balance | Trial balance
GET /accounting/reports/general-ledger | General ledger
GET /accounting/reports/cash-book | Cash book
GET /accounting/reports/income-expenditure | Income expenditure
GET /accounting/reports/balance-sheet | Balance sheet
GET /accounting/reports/budget-vs-actual | Budget actual
GET /accounting/reports/outstanding | Outstanding
GET /vendors | List vendors
POST /vendors | Create vendor
GET /vendors/{id} | Get vendor
PATCH /vendors/{id} | Update vendor
POST /vendors/{id}/status | Set vendor status
GET /purchase-requisitions | List requisitions
POST /purchase-requisitions | Create requisition
GET /purchase-requisitions/{id} | Get requisition
PATCH /purchase-requisitions/{id} | Update requisition
POST /purchase-requisitions/{id}/submit | Submit requisition
POST /purchase-requisitions/{id}/cancel | Cancel requisition
POST /purchase-requisitions/{id}/approve | Approve requisition
POST /purchase-requisitions/{id}/return | Return requisition
POST /purchase-requisitions/{id}/reject | Reject requisition
GET /purchase-orders | List orders
POST /purchase-orders | Create order
GET /purchase-orders/{id} | Get order
POST /purchase-orders/{id}/issue | Issue order
POST /purchase-orders/{id}/cancel | Cancel order
POST /purchase-orders/{id}/close | Close order
GET /goods-receipts | List receipts
POST /goods-receipts | Create receipt
GET /goods-receipts/{id} | Get receipt
POST /goods-receipts/{id}/retry-effects | Retry receipt effects
GET /vendor-invoices | List invoices
POST /vendor-invoices | Create invoice
GET /vendor-invoices/{id} | Get invoice
POST /vendor-invoices/{id}/rematch | Rematch invoice
POST /vendor-invoices/{id}/approve | Approve invoice
POST /vendor-invoices/{id}/reject | Reject invoice
POST /vendor-invoices/{id}/pay | Pay invoice
GET /procurement/settings | Get settings
PUT /procurement/settings | Update settings
GET /procurement/summary | Summary
GET /procurement/asset-depreciation | Asset depreciation
GET /meetings/events | List events
POST /meetings/events | Create event
GET /meetings/events/{id} | Get event
PATCH /meetings/events/{id} | Update event
POST /meetings/events/{id}/publish | Publish event
POST /meetings/events/{id}/close | Close event
POST /meetings/events/{id}/cancel | Cancel event
GET /meetings/events/{id}/slots | List slots
PUT /meetings/events/{id}/availability | Set availability
GET /meetings/bookings | List bookings
POST /meetings/bookings | Book on behalf
GET /meetings/bookings/{id} | Get booking
POST /meetings/bookings/{id}/cancel | Cancel booking staff
POST /meetings/bookings/{id}/outcome | Record outcome
POST /meetings/bookings/{id}/no-show | Mark no show
GET /compliance/dashboard | Dashboard
GET /compliance/students | List records
GET /compliance/students/{id} | Get record
PATCH /compliance/students/{id} | Update record
GET /compliance/students/{id}/consents | List consents
POST /compliance/students/{id}/consents | Record consent
GET /compliance/validation | Validate school
GET /compliance/export | Download export (csv or xlsx)
POST /compliance/ids/validate | Validate id import
POST /compliance/ids/commit | Commit id import
GET /compliance/submissions | List submissions
POST /compliance/submissions | Create submission
GET /compliance/submissions/{id} | Get submission
POST /compliance/submissions/{id}/validate | Validate submission
POST /compliance/submissions/{id}/submit | Mark submitted
POST /compliance/submissions/{id}/outcome | Record outcome
POST /compliance/submissions/{id}/reopen | Reopen submission
GET /meta/capabilities | Deployment capabilities (public). aiAssistant is COMING SOON, disabled
GET /portal/parent/children/{id}/meetings/events | Portal events
GET /portal/parent/children/{id}/meetings/events/{eventId} | Portal teachers
POST /portal/parent/children/{id}/meetings/events/{eventId}/bookings | Portal book
GET /portal/parent/children/{id}/meetings/bookings | Portal bookings
POST /portal/parent/children/{id}/meetings/bookings/{bookingId}/cancel | Portal cancel
`;
const PUBLIC = new Set(['GET /certificate-verification/{code}', 'GET /exports/download/{token}', 'GET /meta/capabilities']);
export function extraPaths(base = {}) {
  const paths = {};
  for (const line of LINES.trim().split('\n')) {
    const [op, summary] = line.split(' | '); const [method, path] = op.split(' ');
    const open = PUBLIC.has(op);
    paths[path] = { ...(base[path] ?? {}), ...(paths[path] ?? {}), [method.toLowerCase()]: { summary, responses: { 200: { description: 'OK' }, ...(open ? {} : { 401: { description: 'Unauthenticated' }, 403: { description: 'Forbidden' } }) }, ...(open ? {} : { security: [{ bearerAuth: [] }] }) } };
  }
  return paths;
}
