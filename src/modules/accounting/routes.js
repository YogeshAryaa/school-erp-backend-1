import { Router } from 'express';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { ok } from '../../shared/utils/response.js';
import { auditContext } from '../../middleware/requestContext.js';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import { upload } from '../documents/routes.js';
import * as s from './service.js';
import * as rec from './reconciliation.service.js';
import * as rep from './reports.service.js';
import * as val from './validation.js';

const id = { params: val.idParams };
const seesAll = (grants) => grants.some((g) => g.code === 'accounting.vouchers.read');
export const accountingRouter = Router();
const r = accountingRouter;

// ---- chart of accounts (makers need to read it to prepare vouchers)
r.get('/accounts', ...guard('accounting.accounts.read', 'accounting.vouchers.create'), v({ query: val.accountList }), handler(({ schoolId, query }) => s.listAccounts(schoolId, query)));
r.post('/accounts/bootstrap-defaults', ...guard('accounting.accounts.manage'), handler(({ schoolId, actorId, ctx }) => s.bootstrapChart(schoolId, actorId, ctx), { status: 201 }));
r.post('/accounts', ...guard('accounting.accounts.manage'), v({ body: val.accountBody }), handler(({ schoolId, actorId, body, ctx }) => s.createAccount(schoolId, actorId, body, ctx), { status: 201 }));
r.get('/accounts/:id', ...guard('accounting.accounts.read', 'accounting.vouchers.create'), v(id), handler(({ schoolId, params }) => s.getAccount(schoolId, params.id)));
r.patch('/accounts/:id', ...guard('accounting.accounts.manage'), v({ ...id, body: val.accountPatch }), handler(({ schoolId, actorId, params, body, ctx }) => s.updateAccount(schoolId, actorId, params.id, body, ctx)));

// ---- financial years, periods, opening balances
const periodsRead = ['accounting.periods.read', 'accounting.vouchers.create'];
r.get('/financial-years', ...guard(...periodsRead), handler(({ schoolId }) => s.listYears(schoolId)));
r.post('/financial-years', ...guard('accounting.periods.manage'), v({ body: val.yearBody }), handler(({ schoolId, actorId, body, ctx }) => s.createYear(schoolId, actorId, body, ctx), { status: 201 }));
r.get('/financial-years/:id', ...guard(...periodsRead), v(id), handler(({ schoolId, params }) => s.getYear(schoolId, params.id)));
r.get('/financial-years/:id/opening-balances', ...guard('accounting.periods.read'), v(id), handler(({ schoolId, params }) => s.getOpeningBalances(schoolId, params.id)));
r.put('/financial-years/:id/opening-balances', ...guard('accounting.periods.manage'), v({ ...id, body: val.openingBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.setOpeningBalances(schoolId, actorId, params.id, body, ctx)));
r.post('/financial-years/:id/close', ...guard('accounting.periods.lock'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.closeYear(schoolId, actorId, params.id, ctx)));
r.post('/financial-years/:id/reopen', ...guard('accounting.periods.reopen'), v({ ...id, body: val.reasonBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.reopenYear(schoolId, actorId, params.id, body, ctx)));
r.post('/financial-years/:id/carry-forward', ...guard('accounting.periods.manage'), v({ ...id, body: val.carryBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.carryForwardYear(schoolId, actorId, params.id, body, ctx)));
r.get('/periods', ...guard(...periodsRead), v({ query: val.periodList }), handler(({ schoolId, query }) => s.listPeriods(schoolId, query)));
r.post('/periods/:id/lock', ...guard('accounting.periods.lock'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.lockPeriod(schoolId, actorId, params.id, ctx)));
r.post('/periods/:id/reopen', ...guard('accounting.periods.reopen'), v({ ...id, body: val.reasonBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.reopenPeriod(schoolId, actorId, params.id, body, ctx)));

// ---- vouchers: prepare (create) -> submit -> approve -> post; reverse instead of edit once posted
const vRead = ['accounting.vouchers.read', 'accounting.vouchers.create'];
r.get('/vouchers', ...guard(...vRead), v({ query: val.voucherList }), handler(({ schoolId, actorId, grants, query }) => s.listVouchers(schoolId, actorId, seesAll(grants), query)));
r.post('/vouchers', ...guard('accounting.vouchers.create'), v({ body: val.voucherBody }), handler(({ schoolId, actorId, body, ctx }) => s.createVoucher(schoolId, actorId, body, ctx), { status: 201 }));
r.get('/vouchers/:id', ...guard(...vRead), v(id), handler(({ schoolId, actorId, grants, params }) => s.getVoucher(schoolId, actorId, seesAll(grants), params.id)));
r.patch('/vouchers/:id', ...guard('accounting.vouchers.create'), v({ ...id, body: val.voucherPatch }), handler(({ schoolId, actorId, params, body, ctx }) => s.updateVoucher(schoolId, actorId, params.id, body, ctx)));
r.post('/vouchers/:id/submit', ...guard('accounting.vouchers.create'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.submitVoucher(schoolId, actorId, params.id, ctx)));
r.post('/vouchers/:id/withdraw', ...guard('accounting.vouchers.create'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.withdrawVoucher(schoolId, actorId, params.id, ctx)));
r.post('/vouchers/:id/cancel', ...guard('accounting.vouchers.create'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.cancelVoucher(schoolId, actorId, params.id, ctx)));
r.post('/vouchers/:id/approve', ...guard('accounting.vouchers.approve'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.approveVoucher(schoolId, actorId, params.id, ctx)));
r.post('/vouchers/:id/reject', ...guard('accounting.vouchers.approve'), v({ ...id, body: val.rejectBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.rejectVoucher(schoolId, actorId, params.id, body, ctx)));
r.post('/vouchers/:id/post', ...guard('accounting.vouchers.post'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.postVoucher(schoolId, actorId, params.id, ctx)));
r.post('/vouchers/:id/reverse', ...guard('accounting.vouchers.reverse'), v({ ...id, body: val.reverseBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.reverseVoucher(schoolId, actorId, params.id, body, ctx), { status: 201 }));
r.get('/vouchers/:id/attachments', ...guard(...vRead), v(id), handler(({ schoolId, actorId, grants, params }) => s.listAttachments(schoolId, actorId, seesAll(grants), params.id)));
r.post('/vouchers/:id/attachments', ...guard('accounting.vouchers.create'), upload.single('file'), v({ ...id, body: val.fileBody }),
  asyncHandler(async (req, res) => { const { data } = await s.addAttachment(req.schoolId, req.auth.userId, req.params.id, req.file, req.body.category, auditContext(req)); return ok(res, data, { status: 201 }); }));

// ---- budgets
r.get('/budgets', ...guard('accounting.budgets.read'), v({ query: val.budgetQuery }), handler(({ schoolId, query }) => s.getBudgets(schoolId, query.financialYearId)));
r.put('/budgets', ...guard('accounting.budgets.manage'), v({ body: val.budgetBody }), handler(({ schoolId, actorId, body, ctx }) => s.setBudgets(schoolId, actorId, body, ctx)));

// ---- bank reconciliation
const recRead = guard('accounting.reconciliation.read'); const recManage = guard('accounting.reconciliation.manage');
r.get('/bank-statements', ...recRead, v({ query: val.statementList }), handler(({ schoolId, query }) => rec.listStatements(schoolId, query)));
r.post('/bank-statements', ...recManage, v({ body: val.statementBody }), handler(({ schoolId, actorId, body, ctx }) => rec.importStatement(schoolId, actorId, body, ctx), { status: 201 }));
r.get('/bank-statements/:id', ...recRead, v(id), handler(({ schoolId, params }) => rec.getStatement(schoolId, params.id)));
r.get('/bank-statement-lines', ...recRead, v({ query: val.stmtLineList }), handler(({ schoolId, query }) => rec.listLines(schoolId, query)));
r.get('/bank-statement-lines/:id/suggestions', ...recRead, v(id), handler(({ schoolId, params }) => rec.suggestions(schoolId, params.id)));
r.post('/bank-statement-lines/:id/match', ...recManage, v({ ...id, body: val.matchBody }), handler(({ schoolId, actorId, params, body, ctx }) => rec.matchLine(schoolId, actorId, params.id, body, ctx)));
r.post('/bank-statement-lines/:id/unmatch', ...recManage, v(id), handler(({ schoolId, actorId, params, ctx }) => rec.unmatchLine(schoolId, actorId, params.id, ctx)));
r.post('/bank-statement-lines/:id/ignore', ...recManage, v({ ...id, body: val.ignoreBody }), handler(({ schoolId, actorId, params, body, ctx }) => rec.ignoreLine(schoolId, actorId, params.id, body, ctx)));
r.get('/bank-reconciliation', ...recRead, v({ query: val.reconSummaryQuery }), handler(({ schoolId, query }) => rec.reconciliation(schoolId, query)));

// ---- reports (read-only; each carries the financial year, the dates used and when it was generated)
const reports = guard('accounting.reports.read');
r.get('/reports/trial-balance', ...reports, v({ query: val.trialQuery }), handler(({ schoolId, query }) => rep.trialBalance(schoolId, query)));
r.get('/reports/general-ledger', ...reports, v({ query: val.ledgerQuery }), handler(({ schoolId, query }) => rep.generalLedger(schoolId, query)));
r.get('/reports/cash-book', ...reports, v({ query: val.ledgerQuery }), handler(({ schoolId, query }) => rep.cashBook(schoolId, query)));
r.get('/reports/income-expenditure', ...reports, v({ query: val.rangeQuery }), handler(({ schoolId, query }) => rep.incomeExpenditure(schoolId, query)));
r.get('/reports/balance-sheet', ...reports, v({ query: val.balanceSheetQuery }), handler(({ schoolId, query }) => rep.balanceSheet(schoolId, query)));
r.get('/reports/budget-vs-actual', ...reports, v({ query: val.rangeQuery }), handler(({ schoolId, query }) => rep.budgetActual(schoolId, query)));
r.get('/reports/outstanding', ...reports, v({ query: val.outstandingQuery }), handler(({ schoolId, query }) => rep.outstanding(schoolId, query)));
