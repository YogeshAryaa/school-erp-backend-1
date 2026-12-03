import mongoose from 'mongoose';
import { AppError } from '../../shared/errors/AppError.js';
import { escapeRegex, getOr404, listScoped } from '../../shared/database/scoped.js';
import { nextSequence, pad } from '../../shared/database/counter.js';
import { recordAudit } from '../audit/service.js';
import { storeDocument } from '../documents/service.js';
import { Document, publicDoc } from '../documents/model.js';
import { Student } from '../students/model.js';
import { Staff } from '../staff/model.js';
import { Vendor } from '../procurement/model.js';
import { Account, FinancialYear, AccountingPeriod, OpeningBalance, Voucher, Budget } from './model.js';
import * as R from './rules.js';
import { closingNetsForYear } from './reports.service.js';

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const bad = (path, message) => AppError.validation([{ location: 'body', path, message }]);

// ====================================================================== chart of accounts
export async function listAccounts(schoolId, q) {
  const filter = { schoolId, ...(q.type && { type: q.type }), ...(q.status && { status: q.status }), ...(q.cashBank && { cashBank: q.cashBank }), ...(q.control && { control: q.control }), ...(q.postable && { isGroup: q.postable === 'false' }) };
  if (q.q) { const rx = new RegExp(escapeRegex(q.q), 'i'); filter.$or = [{ code: rx }, { name: rx }]; }
  const accounts = await Account.find(filter).sort({ code: 1 }).limit(1000).lean(); // a school chart is small; the UI builds the tree from parentId
  return { data: { accounts }, meta: { total: accounts.length } };
}
export async function getAccount(schoolId, id) { return { data: { account: (await getOr404(Account, schoolId, id, 'Account')).toObject() } }; }

async function parentOf(schoolId, parentId) {
  if (!parentId) return null;
  const p = await Account.findOne({ _id: parentId, schoolId }).lean();
  if (!p) throw bad('parentId', 'Parent account does not exist in this school');
  return p;
}
export async function createAccount(schoolId, actorId, body, ctx) {
  const parent = await parentOf(schoolId, body.parentId);
  const problems = R.accountProblems(body, parent);
  if (problems.length) throw AppError.validation(problems.map((message) => ({ location: 'body', path: 'type', message })));
  const a = await Account.create({ ...body, schoolId, parentId: body.parentId ?? null, createdBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'accounting.account.create', resourceType: 'account', resourceId: a._id, changes: { code: a.code, type: a.type } });
  return { data: { account: a.toObject() } };
}
export async function updateAccount(schoolId, actorId, id, body, ctx) {
  const a = await getOr404(Account, schoolId, id, 'Account');
  const structural = ['parentId', 'cashBank', 'control'].filter((k) => k in body && String(body[k] ?? null) !== String(a[k] ?? null));
  if (structural.length && await Voucher.exists({ schoolId, 'lines.accountId': a._id })) throw AppError.conflict('This account already has vouchers, so its parent, cash/bank and control settings cannot change.', 'ACCOUNT_IN_USE');
  const next = { ...a.toObject(), ...body };
  const problems = R.accountProblems(next, await parentOf(schoolId, next.parentId));
  if (problems.length) throw AppError.validation(problems.map((message) => ({ location: 'body', path: 'parentId', message })));
  if (body.status === 'inactive' && a.isGroup && await Account.exists({ schoolId, parentId: a._id, status: 'active' })) throw AppError.conflict('Deactivate the child accounts first.', 'HAS_ACTIVE_CHILDREN');
  Object.assign(a, body); await a.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'accounting.account.update', resourceType: 'account', resourceId: id, changes: body });
  return { data: { account: a.toObject() } };
}
/** Idempotent: creates only the default accounts whose code does not exist yet. */
export async function bootstrapChart(schoolId, actorId, ctx) {
  const byCode = new Map((await Account.find({ schoolId }).select('code').lean()).map((a) => [a.code, a._id]));
  let created = 0;
  for (const d of R.DEFAULT_CHART) { // parents are listed before their children
    if (byCode.has(d.code)) continue;
    const doc = await Account.create({ schoolId, code: d.code, name: d.name, type: d.type, isGroup: Boolean(d.isGroup), cashBank: d.cashBank ?? null, control: d.control ?? null, parentId: d.parent ? byCode.get(d.parent) ?? null : null, createdBy: actorId });
    byCode.set(d.code, doc._id); created += 1;
  }
  await recordAudit(ctx, { schoolId, actorId, action: 'accounting.account.bootstrap', resourceType: 'account', changes: { created } });
  return { data: { created, total: byCode.size } };
}

// ====================================================================== financial years and periods
export async function listYears(schoolId) { return { data: { financialYears: await FinancialYear.find({ schoolId }).sort({ startDate: -1 }).lean() } }; }
export async function getYear(schoolId, id) {
  const fy = await getOr404(FinancialYear, schoolId, id, 'Financial year');
  const [periods, openingCount] = await Promise.all([AccountingPeriod.find({ schoolId, financialYearId: id }).sort({ startDate: 1 }).lean(), OpeningBalance.countDocuments({ schoolId, financialYearId: id })]);
  return { data: { financialYear: fy.toObject(), periods, openingBalanceLines: openingCount } };
}
export async function createYear(schoolId, actorId, body, ctx) {
  const problem = R.yearProblems(body.startDate, body.endDate);
  if (problem) throw bad('endDate', problem);
  const existing = await FinancialYear.find({ schoolId }).select('name startDate endDate').lean();
  if (existing.some((y) => R.yearsOverlap(y, body))) throw AppError.conflict('This financial year overlaps an existing one.', 'FINANCIAL_YEAR_OVERLAP');
  const fy = await FinancialYear.create({ ...body, schoolId, createdBy: actorId });
  let periods;
  try { periods = await AccountingPeriod.insertMany(R.monthlyPeriods(body.startDate, body.endDate).map((p) => ({ ...p, schoolId, financialYearId: fy._id }))); }
  catch (err) { await FinancialYear.deleteOne({ _id: fy._id, schoolId }); await AccountingPeriod.deleteMany({ schoolId, financialYearId: fy._id }); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'accounting.year.create', resourceType: 'financial_year', resourceId: fy._id, changes: { name: fy.name, periods: periods.length } });
  return { data: { financialYear: fy.toObject(), periods: periods.map((p) => p.toObject()) } };
}
export async function listPeriods(schoolId, q) {
  return { data: { periods: await AccountingPeriod.find({ schoolId, ...(q.financialYearId && { financialYearId: q.financialYearId }) }).sort({ startDate: 1 }).lean() } };
}

/** Opening balances: only while the year is open and no period has been locked. Replaces the whole set, which must balance. */
export async function setOpeningBalances(schoolId, actorId, yearId, { lines }, ctx) {
  const fy = await getOr404(FinancialYear, schoolId, yearId, 'Financial year');
  if (fy.status !== 'open') throw AppError.conflict('The financial year is closed.', 'FINANCIAL_YEAR_CLOSED');
  if (await AccountingPeriod.exists({ schoolId, financialYearId: yearId, status: 'locked' })) throw AppError.conflict('A period of this year is already locked.', 'PERIOD_LOCKED');
  const ids = lines.map((l) => String(l.accountId));
  if (new Set(ids).size !== ids.length) throw bad('lines', 'An account can appear only once');
  const problem = R.openingProblems(lines); if (problem) throw bad('lines', problem);
  const accounts = new Map((await Account.find({ schoolId, _id: { $in: ids } }).select('isGroup status').lean()).map((a) => [String(a._id), a]));
  lines.forEach((l, i) => { const a = accounts.get(String(l.accountId)); if (!a || a.isGroup || a.status !== 'active') throw bad(`lines.${i}.accountId`, 'Must be an active, postable account of this school'); });
  const ops = [{ deleteMany: { filter: { schoolId, financialYearId: fy._id, accountId: { $nin: ids.map(oid) } } } },
    ...lines.filter((l) => (l.debitMinor ?? 0) || (l.creditMinor ?? 0)).map((l) => ({ updateOne: { filter: { schoolId, financialYearId: fy._id, accountId: l.accountId }, update: { $set: { debitMinor: l.debitMinor ?? 0, creditMinor: l.creditMinor ?? 0 } }, upsert: true } }))];
  await OpeningBalance.bulkWrite(ops, { ordered: true });
  await OpeningBalance.deleteMany({ schoolId, financialYearId: fy._id, debitMinor: 0, creditMinor: 0 });
  await recordAudit(ctx, { schoolId, actorId, action: 'accounting.opening.set', resourceType: 'financial_year', resourceId: yearId, changes: { lines: lines.length } });
  return getOpeningBalances(schoolId, yearId);
}
export async function getOpeningBalances(schoolId, yearId) {
  await getOr404(FinancialYear, schoolId, yearId, 'Financial year');
  const lines = await OpeningBalance.find({ schoolId, financialYearId: yearId }).lean();
  return { data: { lines, totals: { debitMinor: lines.reduce((s, l) => s + l.debitMinor, 0), creditMinor: lines.reduce((s, l) => s + l.creditMinor, 0) } } };
}

/** Lock a period after review. Submitted or approved vouchers dated in it must be dealt with first. */
export async function lockPeriod(schoolId, actorId, id, ctx) {
  const p = await getOr404(AccountingPeriod, schoolId, id, 'Period');
  const pending = await Voucher.countDocuments({ schoolId, status: { $in: ['submitted', 'approved'] }, date: { $gte: p.startDate, $lte: p.endDate } });
  if (pending) throw AppError.conflict(`${pending} voucher(s) in this period are still waiting for approval or posting.`, 'PENDING_VOUCHERS');
  const upd = await AccountingPeriod.findOneAndUpdate({ _id: id, schoolId, status: 'open' }, { $set: { status: 'locked', lockedBy: actorId, lockedAt: new Date() }, $push: { history: { action: 'lock', by: actorId, at: new Date() } } }, { new: true });
  if (!upd) throw AppError.conflict('The period is already locked.', 'INVALID_STATE_TRANSITION');
  const drafts = await Voucher.countDocuments({ schoolId, status: 'draft', date: { $gte: p.startDate, $lte: p.endDate } });
  await recordAudit(ctx, { schoolId, actorId, action: 'accounting.period.lock', resourceType: 'accounting_period', resourceId: id, changes: { name: p.name, draftsLeft: drafts } });
  return { data: { period: upd.toObject(), draftVouchersInPeriod: drafts } };
}
export async function reopenPeriod(schoolId, actorId, id, { reason }, ctx) {
  const p = await getOr404(AccountingPeriod, schoolId, id, 'Period');
  if (await FinancialYear.exists({ _id: p.financialYearId, schoolId, status: 'closed' })) throw AppError.conflict('The financial year is closed. Reopen the year first.', 'FINANCIAL_YEAR_CLOSED');
  const upd = await AccountingPeriod.findOneAndUpdate({ _id: id, schoolId, status: 'locked' }, { $set: { status: 'open', lockedBy: null, lockedAt: null }, $push: { history: { action: 'reopen', by: actorId, at: new Date(), reason } } }, { new: true });
  if (!upd) throw AppError.conflict('The period is not locked.', 'INVALID_STATE_TRANSITION');
  await recordAudit(ctx, { schoolId, actorId, action: 'accounting.period.reopen', resourceType: 'accounting_period', resourceId: id, reason, changes: { name: p.name } });
  return { data: { period: upd.toObject() } };
}
export async function closeYear(schoolId, actorId, id, ctx) {
  await getOr404(FinancialYear, schoolId, id, 'Financial year');
  if (await AccountingPeriod.exists({ schoolId, financialYearId: id, status: 'open' })) throw AppError.conflict('Lock every period of the year before closing it.', 'PERIODS_NOT_LOCKED');
  const upd = await FinancialYear.findOneAndUpdate({ _id: id, schoolId, status: 'open' }, { $set: { status: 'closed', closedBy: actorId, closedAt: new Date() } }, { new: true });
  if (!upd) throw AppError.conflict('The financial year is already closed.', 'INVALID_STATE_TRANSITION');
  await recordAudit(ctx, { schoolId, actorId, action: 'accounting.year.close', resourceType: 'financial_year', resourceId: id });
  return { data: { financialYear: upd.toObject() } };
}
export async function reopenYear(schoolId, actorId, id, { reason }, ctx) {
  const fy = await getOr404(FinancialYear, schoolId, id, 'Financial year');
  if (await Voucher.exists({ schoolId, status: { $in: ['posted', 'reversed'] }, date: { $gt: fy.endDate } })) throw AppError.conflict('Later years already have posted vouchers; the earlier year cannot be reopened.', 'LATER_YEAR_IN_USE');
  const upd = await FinancialYear.findOneAndUpdate({ _id: id, schoolId, status: 'closed' }, { $set: { status: 'open', closedBy: null, closedAt: null } }, { new: true });
  if (!upd) throw AppError.conflict('The financial year is not closed.', 'INVALID_STATE_TRANSITION');
  await recordAudit(ctx, { schoolId, actorId, action: 'accounting.year.reopen', resourceType: 'financial_year', resourceId: id, reason });
  return { data: { financialYear: upd.toObject() } };
}

// ====================================================================== vouchers
async function accountMap(schoolId, ids) {
  const rows = await Account.find({ schoolId, _id: { $in: [...new Set(ids.map(String))] } }).select('code name type isGroup status cashBank control').lean();
  return new Map(rows.map((a) => [String(a._id), a]));
}
/** Same-school check for every party named on a line. */
async function assertParties(schoolId, lines) {
  const models = { vendor: Vendor, student: Student, staff: Staff };
  for (const [type, Model] of Object.entries(models)) {
    const ids = [...new Set(lines.filter((l) => l.partyType === type && l.partyId).map((l) => String(l.partyId)))];
    if (ids.length && await Model.countDocuments({ schoolId, _id: { $in: ids } }) !== ids.length) throw bad('lines', `A ${type} named on a line does not exist in this school`);
  }
}
async function checkedLines(schoolId, type, lines) {
  const accounts = await accountMap(schoolId, lines.map((l) => l.accountId));
  const problems = R.voucherProblems(type, lines, accounts);
  if (problems.length) throw AppError.validation(problems.map((p) => ({ location: 'body', ...p })));
  await assertParties(schoolId, lines);
  return accounts;
}
const cleanLines = (lines) => lines.map((l) => ({ accountId: l.accountId, debitMinor: l.debitMinor ?? 0, creditMinor: l.creditMinor ?? 0, ...(l.memo && { memo: l.memo }), ...(l.partyType && { partyType: l.partyType, partyId: l.partyId }) }));
const stamp = (status, by, note) => ({ status, by, at: new Date(), ...(note && { note }) });

async function periodFor(schoolId, date) {
  return AccountingPeriod.findOne({ schoolId, startDate: { $lte: date }, endDate: { $gte: date } }).lean();
}
async function assertPostablePeriod(schoolId, date) {
  const p = await periodFor(schoolId, date);
  if (!p) throw AppError.conflict('No accounting period covers this date. Create the financial year first.', 'NO_ACCOUNTING_PERIOD');
  if (p.status === 'locked') throw AppError.conflict(`The period ${p.name} is locked.`, 'PERIOD_LOCKED');
  if (await FinancialYear.exists({ _id: p.financialYearId, schoolId, status: 'closed' })) throw AppError.conflict('The financial year is closed.', 'FINANCIAL_YEAR_CLOSED');
  return p;
}

/** Creates a draft. Also used by other modules (for example procurement) so every entry still goes through maker-checker. */
export async function createVoucher(schoolId, actorId, body, ctx, { source } = {}) {
  await checkedLines(schoolId, body.type, body.lines);
  const v = await Voucher.create({ type: body.type, date: body.date, narration: body.narration, reference: body.reference, schoolId, lines: cleanLines(body.lines), totalMinor: R.voucherTotal(body.lines), createdBy: actorId, status: 'draft', history: [stamp('draft', actorId)], ...(source && { source }) });
  await recordAudit(ctx, { schoolId, actorId, action: 'accounting.voucher.create', resourceType: 'voucher', resourceId: v._id, changes: { type: v.type, totalMinor: v.totalMinor } });
  return { data: { voucher: v.toObject() } };
}

async function loadMine(schoolId, actorId, id) {
  const v = await Voucher.findOne({ _id: id, schoolId }).lean();
  if (!v) throw AppError.notFound('Voucher not found.');
  if (String(v.createdBy) !== String(actorId)) throw AppError.forbidden('Only the person who prepared the voucher can change it.', 'NOT_VOUCHER_MAKER');
  return v;
}
export async function updateVoucher(schoolId, actorId, id, body, ctx) {
  const v = await loadMine(schoolId, actorId, id);
  if (!R.MAKER_EDITABLE.includes(v.status)) throw AppError.conflict(`A ${v.status} voucher cannot be edited.`, 'INVALID_STATE_TRANSITION');
  const next = { ...v, ...body, lines: body.lines ?? v.lines };
  await checkedLines(schoolId, next.type, next.lines);
  const set = { ...(body.date && { date: body.date }), ...(body.narration && { narration: body.narration }), ...(body.reference !== undefined && { reference: body.reference }), ...(body.lines && { lines: cleanLines(body.lines), totalMinor: R.voucherTotal(body.lines) }), status: 'draft', rejectionReason: null };
  const upd = await Voucher.findOneAndUpdate({ _id: id, schoolId, createdBy: actorId, status: { $in: R.MAKER_EDITABLE } }, { $set: set, ...(v.status === 'rejected' && { $push: { history: stamp('draft', actorId, 'edited after rejection') } }) }, { new: true });
  if (!upd) throw AppError.conflict('The voucher changed while you were editing it. Reload and try again.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action: 'accounting.voucher.update', resourceType: 'voucher', resourceId: id, changes: { fields: Object.keys(body) } });
  return { data: { voucher: upd.toObject() } };
}

/** One guarded move from any state that allows it. */
async function move(schoolId, id, to, set, actorId, ctx, action, { note, filter } = {}) {
  const from = Object.entries(R.VOUCHER_TRANSITIONS).filter(([, t]) => t.includes(to)).map(([f]) => f);
  const upd = await Voucher.findOneAndUpdate({ _id: id, schoolId, status: { $in: from }, ...filter }, { $set: { status: to, ...set }, $push: { history: stamp(to, actorId, note) } }, { new: true });
  if (!upd) {
    const e = await Voucher.findOne({ _id: id, schoolId }).select('status').lean();
    if (!e) throw AppError.notFound('Voucher not found.');
    throw AppError.conflict(`A ${e.status} voucher cannot become ${to}.`, 'INVALID_STATE_TRANSITION');
  }
  await recordAudit(ctx, { schoolId, actorId, action, resourceType: 'voucher', resourceId: id, reason: note, changes: { to, totalMinor: upd.totalMinor, number: upd.voucherNumber } });
  return upd;
}
export async function submitVoucher(schoolId, actorId, id, ctx) {
  const v = await loadMine(schoolId, actorId, id);
  await checkedLines(schoolId, v.type, v.lines); await assertPostablePeriod(schoolId, v.date); // fail early, not at posting time
  const upd = await move(schoolId, id, 'submitted', { submittedBy: actorId, submittedAt: new Date() }, actorId, ctx, 'accounting.voucher.submit', { filter: { createdBy: actorId } });
  return { data: { voucher: upd.toObject() } };
}
export async function withdrawVoucher(schoolId, actorId, id, ctx) { await loadMine(schoolId, actorId, id); return { data: { voucher: (await move(schoolId, id, 'draft', {}, actorId, ctx, 'accounting.voucher.withdraw', { filter: { createdBy: actorId, status: 'submitted' } })).toObject() } }; }
export async function cancelVoucher(schoolId, actorId, id, ctx) { await loadMine(schoolId, actorId, id); return { data: { voucher: (await move(schoolId, id, 'cancelled', {}, actorId, ctx, 'accounting.voucher.cancel', { filter: { createdBy: actorId } })).toObject() } }; }

async function notMaker(schoolId, actorId, id, what) {
  const v = await Voucher.findOne({ _id: id, schoolId }).select('createdBy').lean();
  if (!v) throw AppError.notFound('Voucher not found.');
  if (!R.separationOk(v.createdBy, actorId)) throw AppError.forbidden(`You cannot ${what} a voucher you prepared.`, 'SEPARATION_OF_DUTIES');
}
export async function approveVoucher(schoolId, actorId, id, ctx) {
  await notMaker(schoolId, actorId, id, 'approve');
  return { data: { voucher: (await move(schoolId, id, 'approved', { approvedBy: actorId, approvedAt: new Date() }, actorId, ctx, 'accounting.voucher.approve', { filter: { status: 'submitted' } })).toObject() } };
}
export async function rejectVoucher(schoolId, actorId, id, { reason }, ctx) {
  await notMaker(schoolId, actorId, id, 'reject');
  return { data: { voucher: (await move(schoolId, id, 'rejected', { rejectedBy: actorId, rejectedAt: new Date(), rejectionReason: reason }, actorId, ctx, 'accounting.voucher.reject', { note: reason, filter: { status: { $in: ['submitted', 'approved'] } } })).toObject() } };
}

/**
 * Posting assigns the gapless-per-type voucher number and makes the entry part of the ledger. It re-validates everything against the
 * CURRENT chart and period state, claims the voucher atomically (approved -> posted), then re-checks the period and undoes the claim
 * if the period was locked in the meantime.
 */
export async function postVoucher(schoolId, actorId, id, ctx) {
  await notMaker(schoolId, actorId, id, 'post');
  const v = await Voucher.findOne({ _id: id, schoolId }).lean();
  if (v.status !== 'approved') throw AppError.conflict(`A ${v.status} voucher cannot be posted.`, 'INVALID_STATE_TRANSITION');
  await checkedLines(schoolId, v.type, v.lines);
  const period = await assertPostablePeriod(schoolId, v.date);
  const fy = await FinancialYear.findOne({ _id: period.financialYearId, schoolId }).select('name').lean();
  const voucherNumber = `${R.VOUCHER_PREFIX[v.type]}/${fy.name}/${pad(await nextSequence(schoolId, `voucher:${v.type}:${fy.name}`))}`;
  const upd = await Voucher.findOneAndUpdate({ _id: id, schoolId, status: 'approved' }, { $set: { status: 'posted', voucherNumber, postedBy: actorId, postedAt: new Date(), periodId: period._id, financialYearId: period.financialYearId }, $push: { history: stamp('posted', actorId) } }, { new: true });
  if (!upd) throw AppError.conflict('The voucher is no longer approved.', 'INVALID_STATE_TRANSITION');
  if (await AccountingPeriod.exists({ _id: period._id, schoolId, status: 'locked' })) {
    await Voucher.updateOne({ _id: id, schoolId, status: 'posted' }, { $set: { status: 'approved', voucherNumber: null, postedBy: null, postedAt: null }, $push: { history: stamp('approved', actorId, 'posting undone: period was locked') } });
    throw AppError.conflict(`The period ${period.name} was locked while posting.`, 'PERIOD_LOCKED');
  }
  await recordAudit(ctx, { schoolId, actorId, action: 'accounting.voucher.post', resourceType: 'voucher', resourceId: id, changes: { number: voucherNumber, totalMinor: upd.totalMinor } });
  return { data: { voucher: upd.toObject() } };
}

/**
 * A posted voucher is never edited or deleted. It is reversed: a mirror voucher is posted (dated in an open period) and the original
 * is marked reversed. Needs a reason, someone other than the preparer, and no bank-reconciled line.
 */
export async function reverseVoucher(schoolId, actorId, id, { date, reason }, ctx) {
  const v = await Voucher.findOne({ _id: id, schoolId }).lean();
  if (!v) throw AppError.notFound('Voucher not found.');
  if (v.status !== 'posted') throw AppError.conflict(`A ${v.status} voucher cannot be reversed.`, 'INVALID_STATE_TRANSITION');
  if (v.reversalOf) throw AppError.conflict('A reversal entry cannot itself be reversed; post a new voucher instead.', 'INVALID_STATE_TRANSITION');
  if (!R.separationOk(v.createdBy, actorId)) throw AppError.forbidden('You cannot reverse a voucher you prepared.', 'SEPARATION_OF_DUTIES');
  if (v.lines.some((l) => l.reconciledLineId)) throw AppError.conflict('A line of this voucher is matched to a bank statement. Unmatch it first.', 'BANK_RECONCILED');
  if (date < v.date) throw bad('date', 'The reversal cannot be dated before the original voucher');
  const period = await assertPostablePeriod(schoolId, date);
  const fy = await FinancialYear.findOne({ _id: period.financialYearId, schoolId }).select('name').lean();
  const claimed = await Voucher.findOneAndUpdate({ _id: id, schoolId, status: 'posted', reversedBy: null }, { $set: { status: 'reversed', reversalReason: reason }, $push: { history: stamp('reversed', actorId, reason) } }, { new: true });
  if (!claimed) throw AppError.conflict('The voucher was already reversed.', 'INVALID_STATE_TRANSITION');
  let rev;
  try {
    const voucherNumber = `${R.VOUCHER_PREFIX[v.type]}/${fy.name}/${pad(await nextSequence(schoolId, `voucher:${v.type}:${fy.name}`))}`;
    rev = await Voucher.create({ schoolId, type: v.type, date, narration: `Reversal of ${v.voucherNumber}: ${reason}`.slice(0, 500), lines: R.mirrorLines(v.lines), totalMinor: v.totalMinor, status: 'posted', voucherNumber,
      createdBy: actorId, postedBy: actorId, postedAt: new Date(), periodId: period._id, financialYearId: period.financialYearId, reversalOf: v._id, history: [stamp('posted', actorId, `reversal of ${v.voucherNumber}`)] });
    await Voucher.updateOne({ _id: id, schoolId }, { $set: { reversedBy: rev._id } });
  } catch (err) {
    await Voucher.updateOne({ _id: id, schoolId, status: 'reversed' }, { $set: { status: 'posted', reversalReason: null }, $push: { history: stamp('posted', actorId, 'reversal failed and was undone') } });
    throw err;
  }
  await recordAudit(ctx, { schoolId, actorId, action: 'accounting.voucher.reverse', resourceType: 'voucher', resourceId: id, reason, changes: { reversalId: String(rev._id), number: rev.voucherNumber } });
  return { data: { original: { ...claimed.toObject(), reversedBy: rev._id }, reversal: rev.toObject() } };
}

export async function listVouchers(schoolId, actorId, canSeeAll, q) {
  const extra = { ...(!canSeeAll || q.mine ? { createdBy: actorId } : {}), ...(q.type && { type: q.type }), ...(q.accountId && { 'lines.accountId': q.accountId }), ...((q.from || q.to) && { date: { ...(q.from && { $gte: q.from }), ...(q.to && { $lte: q.to }) } }) };
  const { items, meta } = await listScoped(Voucher, schoolId, q, { filterFields: ['status'], searchFields: ['voucherNumber', 'narration', 'reference'], sortFields: ['date', 'createdAt', 'totalMinor', 'voucherNumber'], defaultSort: '-date', extra, select: '-lines -history' });
  return { data: { vouchers: items }, meta };
}
export async function getVoucher(schoolId, actorId, canSeeAll, id) {
  const v = await Voucher.findOne({ _id: id, schoolId }).lean();
  if (!v || (!canSeeAll && String(v.createdBy) !== String(actorId))) throw AppError.notFound('Voucher not found.');
  const accounts = await accountMap(schoolId, v.lines.map((l) => l.accountId));
  return { data: { voucher: { ...v, lines: v.lines.map((l) => ({ ...l, accountCode: accounts.get(String(l.accountId))?.code, accountName: accounts.get(String(l.accountId))?.name })) } } };
}

export async function addAttachment(schoolId, actorId, id, file, category, ctx) {
  const v = await loadMine(schoolId, actorId, id);
  if (!['draft', 'submitted', 'rejected'].includes(v.status)) throw AppError.conflict('Attachments can only be added before approval.', 'INVALID_STATE_TRANSITION');
  return storeDocument({ schoolId, actorId, ownerType: 'voucher', ownerId: id, category, file }, ctx);
}
export async function listAttachments(schoolId, actorId, canSeeAll, id) {
  await getVoucher(schoolId, actorId, canSeeAll, id); // same visibility as the voucher
  return { data: { documents: (await Document.find({ schoolId, ownerType: 'voucher', ownerId: id }).sort({ createdAt: -1 }).lean()).map(publicDoc) } };
}

// ====================================================================== budgets
export async function setBudgets(schoolId, actorId, { financialYearId, items }, ctx) {
  const fy = await getOr404(FinancialYear, schoolId, financialYearId, 'Financial year');
  if (fy.status !== 'open') throw AppError.conflict('The financial year is closed.', 'FINANCIAL_YEAR_CLOSED');
  const ids = items.map((i) => String(i.accountId));
  if (new Set(ids).size !== ids.length) throw bad('items', 'An account can appear only once');
  const accounts = await accountMap(schoolId, ids);
  items.forEach((i, n) => { const a = accounts.get(String(i.accountId)); if (!a || a.isGroup || !['income', 'expense'].includes(a.type)) throw bad(`items.${n}.accountId`, 'Budgets are set on income or expenditure accounts that can be posted to'); });
  await Budget.bulkWrite(items.map((i) => ({ updateOne: { filter: { schoolId, financialYearId, accountId: i.accountId }, update: { $set: { amountMinor: i.amountMinor, updatedBy: actorId } }, upsert: true } })));
  await recordAudit(ctx, { schoolId, actorId, action: 'accounting.budget.set', resourceType: 'financial_year', resourceId: financialYearId, changes: { items: items.length } });
  return getBudgets(schoolId, financialYearId);
}
export async function getBudgets(schoolId, financialYearId) {
  await getOr404(FinancialYear, schoolId, financialYearId, 'Financial year');
  const budgets = await Budget.find({ schoolId, financialYearId }).lean();
  return { data: { budgets, totalMinor: budgets.reduce((s, b) => s + b.amountMinor, 0) } };
}

// ====================================================================== carry-forward
export async function carryForwardYear(schoolId, actorId, yearId, { nextFinancialYearId, surplusAccountId }, ctx) {
  const fy = await getOr404(FinancialYear, schoolId, yearId, 'Financial year');
  const next = await getOr404(FinancialYear, schoolId, nextFinancialYearId, 'Next financial year');
  if (fy.status !== 'closed') throw AppError.conflict('Close the year before carrying its balances forward.', 'FINANCIAL_YEAR_NOT_CLOSED');
  if (next.status !== 'open' || next.startDate <= fy.endDate || next.startDate - fy.endDate > 2 * 86400000) throw AppError.conflict('The next year must be open and start the day after this one ends.', 'YEAR_NOT_CONSECUTIVE');
  if (await AccountingPeriod.exists({ schoolId, financialYearId: next._id, status: 'locked' })) throw AppError.conflict('A period of the next year is already locked.', 'PERIOD_LOCKED');
  const surplusAccount = await Account.findOne({ _id: surplusAccountId, schoolId, type: 'equity', isGroup: false, status: 'active' }).lean();
  if (!surplusAccount) throw bad('surplusAccountId', 'Choose an active, postable equity account');
  const accounts = await Account.find({ schoolId }).lean();
  const cf = R.carryForward(accounts, await closingNetsForYear(schoolId, fy), surplusAccountId);
  if (!cf.balanced) throw AppError.conflict('The closing balances of the year do not balance, so nothing was carried forward. Run the trial balance and fix the entries first.', 'LEDGER_NOT_BALANCED');
  await OpeningBalance.bulkWrite([{ deleteMany: { filter: { schoolId, financialYearId: next._id } } }, ...cf.lines.map((l) => ({ insertOne: { document: { schoolId, financialYearId: next._id, accountId: l.accountId, debitMinor: l.debitMinor, creditMinor: l.creditMinor } } }))], { ordered: true });
  await recordAudit(ctx, { schoolId, actorId, action: 'accounting.year.carry_forward', resourceType: 'financial_year', resourceId: nextFinancialYearId, changes: { from: String(yearId), lines: cf.lines.length, surplusMinor: cf.surplusMinor } });
  return { data: { lines: cf.lines, surplusMinor: cf.surplusMinor } };
}
