# Ledger group: coverage

Modules: **accounting** and **procurement** ("Purchasing"). Every backend route is covered except those listed under "Not covered".

## Purchasing
| Screen | Backend | Notes |
| --- | --- | --- |
| Purchase requests | list, create, edit, submit, cancel, approve, return, reject | Approve/return/reject appear for submitted requests; the server decides who may (approval level by amount, and the maker cannot approve their own). "Waiting for my approval" uses the server's `awaiting=me` filter. |
| Vendors | list, create, edit, status, attach document | Bank details are shown only if the server returns them (needs the bank-read permission). |
| New purchase order | `GET /purchase-requisitions` (approved), `GET /purchase-requisitions/:id`, `POST /purchase-orders` | Custom screen: copies the approved request's items; price and GST editable per line. The server refuses orders above the approved amount plus tolerance. |
| Purchase orders | list, detail, issue, close, cancel | |
| Receive goods | `GET /purchase-orders/:id`, `POST /goods-receipts` | Custom screen. Accepted = received − rejected. Stock/asset side-effects failures are shown, and "Retry stock and asset records" is on the receipt. |
| Enter a vendor bill | `POST /vendor-invoices` | Custom screen, prefilled with accepted-not-billed quantities. The server does the three-way match; a mismatch puts the bill on hold. |
| Vendor bills | list, detail, re-match, approve, approve-despite-mismatch (needs the override permission), reject, pay, attach bill copy | Payment sends an idempotency key. |
| Reports and settings | summary, asset depreciation, settings view and tolerance edit | Approval tiers are shown but **not editable on the phone**. |

## Accounting
| Screen | Backend | Notes |
| --- | --- | --- |
| Vouchers | list, create (draft), edit (draft or rejected), submit, withdraw, cancel, approve, reject, post, reverse, attach file | A live "Debits / Credits / Difference" line and a pre-submit balance check (the server re-checks everything). Party pickers cover vendor, student and staff. |
| To approve / Ready to post | the same list with a status filter | |
| Chart of accounts | list, create, edit, set up standard chart | |
| Financial years and months | list, create, detail, close, reopen, carry forward; lock/reopen months | |
| Budgets | `GET/PUT /accounting/budgets` | Custom screen. The server only adds or changes budgets, never removes one. |
| Bank statements and matching | statements, statement lines, suggestions, match, unmatch, ignore, reconciliation summary | |
| Reports | trial balance, account ledger, cash book, income and expenditure, balance sheet, budget against actual, money owed (ageing) | Long ledgers are truncated by the server and the screen says so. |

## Not covered (and why)
- **Opening balances** (`GET/PUT /accounting/financial-years/:id/opening-balances`): a once-a-year bulk entry of every account, impractical on a phone. Use the web app.
- **Bank statement import** (`POST /accounting/bank-statements`): needs a whole statement as lines (up to thousands). Use the web app.
- **Listing/downloading attachments** on vouchers, vendors and bills (the three `GET .../documents|attachments`): files can be attached but not yet browsed.
- Party type "other" on voucher lines (no way to pick a person for it).
- Editing the approval tiers in purchasing settings.

## Verified
Contract tests check every path, permission gate, form body, query key and lookup against the real routes and Zod schemas. Unit tests compare the app's maths and rules with the backend's `rules.js`: GST/line totals, receipt rules, three-way match, approval levels, voucher balance and shape rules, voucher state transitions. Nothing was run on a device.
