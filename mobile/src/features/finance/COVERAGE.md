# Finance coverage (fees, payroll, reimbursements, expenses)

| Routes | Covered by |
|---|---|
| POST /payments/manual (Idempotency-Key), GET /payments, /{id}, /{id}/receipt (JSON) | `CollectFeeScreen`, `fees/payments`, `ReceiptPanel` |
| POST /payments/checkout (online) | portal `FeesScreen`; hidden unless a payment launcher is registered |
| /fee-invoices list, get, adjust, void | `fees/invoices` |
| POST /fee-invoices/generate, /apply-late-fees | `fees/invoice-jobs` (`InvoiceJobsScreen`; installments are numbered from 1 on screen, the API counts from 0) |
| /refund-requests list, create, approve, reject, process (Idempotency-Key) | `fees/refunds` (`fromList`, there is no get-one route) |
| /fee-concessions list, create, approve, reject, revoke | `fees/concessions` (`fromList`) |
| /fee-structures list, get, activate, archive | `fees/structures` |
| POST/PATCH /fee-structures | create on `fees/structures`; edit on its detail (drafts only; shares typed as %, sent as basis points, must total 100%) |
| /fee-categories list, create, edit, archive (DELETE) | `fees/categories` (`fromList`, there is no get-one route) |
| /fee-assignments list, create (section or chosen students), cancel | `fees/assignments` (rows get student and structure names looked up on screen, because the API returns bare ids) |
| fees dues, collections, reconciliation reports | report screens |
| /payroll-runs list, create, get, calculate, adjust, submit, approve, send-back, mark-paid, cancel | `payroll/runs` |
| /salary-plans list, get, activate, retire, assign | `payroll/plans` |
| POST/PATCH /salary-plans | create on `payroll/plans`; edit on its detail (drafts only) |
| /payroll-records | not covered: bulk record listing, desktop |
| my payslips | `MyPayslipsScreen` |
| /reimbursements (mine, all, create with receipt upload, approve/reject/pay) | `reimbursements` |
| /expenses | `expenses` |

Online payment: the app never shows "paid" until the server confirms. The Pay button appears only after
`registerPaymentLauncher()` is called (Razorpay native SDK is not bundled).

Known limits of the setup screens: a lookup preset by an edit form shows "Selected" instead of the name; an optional field cleared on a plan edit
(effective-until, overtime rate) is dropped rather than sent as empty, so it cannot be cleared from the phone; assignment results show counts
only in the server response, the create form just returns to the list.
