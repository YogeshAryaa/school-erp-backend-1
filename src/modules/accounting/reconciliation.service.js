import mongoose from 'mongoose';
import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped } from '../../shared/database/scoped.js';
import { schoolToday } from '../../shared/utils/dates.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { recordAudit } from '../audit/service.js';
import { Account, Voucher, BankStatement, BankStatementLine } from './model.js';
import { bookBalance } from './reports.service.js';
import * as R from './rules.js';

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const bad = (path, message) => AppError.validation([{ location: 'body', path, message }]);

async function bankAccount(schoolId, id) {
  const a = await Account.findOne({ _id: id, schoolId, cashBank: 'bank', isGroup: false }).lean();
  if (!a) throw bad('accountId', 'Choose one of this school\'s bank accounts');
  return a;
}

/**
 * Imports a parsed bank statement (the frontend parses the CSV/XLSX and sends rows). The statement must add up:
 * opening + deposits - withdrawals = closing. Lines already imported before (same key) are kept but flagged as duplicates.
 */
export async function importStatement(schoolId, actorId, body, ctx) {
  await bankAccount(schoolId, body.accountId);
  const problem = R.statementProblems(body); if (problem) throw bad('lines', problem);
  const keys = body.lines.map((l) => R.statementLineKey(body.accountId, l));
  const existing = await BankStatementLine.find({ schoolId, accountId: body.accountId, dedupeKey: { $in: keys } }).select('dedupeKey').sort({ createdAt: 1 }).lean();
  const seen = new Map(existing.map((e) => [e.dedupeKey, e._id]));
  const st = await BankStatement.create({ schoolId, accountId: body.accountId, name: body.name, periodFrom: body.periodFrom, periodTo: body.periodTo, openingBalanceMinor: body.openingBalanceMinor, closingBalanceMinor: body.closingBalanceMinor, lineCount: body.lines.length, importedBy: actorId });
  const docs = body.lines.map((l, i) => {
    const _id = new mongoose.Types.ObjectId(); const duplicateOf = seen.get(keys[i]) ?? null; if (!seen.has(keys[i])) seen.set(keys[i], _id);
    return { _id, schoolId, statementId: st._id, accountId: body.accountId, date: l.date, description: l.description, reference: l.reference, debitMinor: l.debitMinor ?? 0, creditMinor: l.creditMinor ?? 0, dedupeKey: keys[i], duplicateOf };
  });
  try { await BankStatementLine.insertMany(docs, { ordered: true }); }
  catch (err) { await BankStatementLine.deleteMany({ schoolId, statementId: st._id }); await BankStatement.deleteOne({ _id: st._id, schoolId }); throw err; }
  const duplicates = docs.filter((d) => d.duplicateOf).length;
  await recordAudit(ctx, { schoolId, actorId, action: 'accounting.statement.import', resourceType: 'bank_statement', resourceId: st._id, changes: { lines: docs.length, duplicates } });
  return { data: { statement: st.toObject(), lines: docs.length, possibleDuplicates: duplicates } };
}

export async function listStatements(schoolId, q) {
  const { items, meta } = await listScoped(BankStatement, schoolId, q, { filterFields: ['accountId'], sortFields: ['periodTo', 'createdAt'], defaultSort: '-periodTo' });
  return { data: { statements: items }, meta };
}
export async function getStatement(schoolId, id) {
  const st = await getOr404(BankStatement, schoolId, id, 'Statement');
  const counts = await BankStatementLine.aggregate([{ $match: { schoolId: oid(schoolId), statementId: st._id } }, { $group: { _id: '$status', n: { $sum: 1 } } }]);
  return { data: { statement: st.toObject(), counts: Object.fromEntries(counts.map((c) => [c._id, c.n])) } };
}
export async function listLines(schoolId, q) {
  const extra = { ...(q.duplicates && { duplicateOf: { $ne: null } }), ...(q.statementId && { statementId: q.statementId }), ...(q.accountId && { accountId: q.accountId }) };
  const { items, meta } = await listScoped(BankStatementLine, schoolId, q, { filterFields: ['status'], searchFields: ['description', 'reference'], sortFields: ['date', 'createdAt'], defaultSort: 'date', extra });
  return { data: { lines: items }, meta };
}

/** Voucher lines on this bank account that are not yet matched, dated up to a day or so around the statement line. */
async function candidateLines(schoolId, line, spanDays = 30) {
  const from = new Date(line.date.getTime() - spanDays * 86400000); const to = new Date(line.date.getTime() + spanDays * 86400000);
  return Voucher.aggregate([{ $match: { schoolId: oid(schoolId), status: 'posted', date: { $gte: from, $lte: to }, 'lines.accountId': oid(line.accountId) } }, { $unwind: '$lines' },
    { $match: { 'lines.accountId': oid(line.accountId), 'lines.reconciledLineId': null } }, { $limit: 500 },
    { $project: { _id: 0, voucherId: '$_id', voucherNumber: 1, date: 1, narration: 1, reference: 1, type: 1, debitMinor: '$lines.debitMinor', creditMinor: '$lines.creditMinor' } }]);
}
export async function suggestions(schoolId, lineId) {
  const line = await getOr404(BankStatementLine, schoolId, lineId, 'Statement line');
  if (line.status !== 'unmatched') throw AppError.conflict(`A ${line.status} line has no suggestions.`, 'INVALID_STATE_TRANSITION');
  return { data: { line: line.toObject(), suggestions: R.suggestMatches(line, await candidateLines(schoolId, line)).slice(0, 10) } };
}

/** Matches a statement line to a posted voucher's bank line. Two guarded updates, undone if the second fails. */
export async function matchLine(schoolId, actorId, lineId, { voucherId }, ctx) {
  const line = await getOr404(BankStatementLine, schoolId, lineId, 'Statement line');
  const deposit = line.creditMinor > 0; const amount = deposit ? line.creditMinor : line.debitMinor;
  const claimed = await BankStatementLine.findOneAndUpdate({ _id: lineId, schoolId, status: 'unmatched' }, { $set: { status: 'matched', matchedVoucherId: voucherId, matchedBy: actorId, matchedAt: new Date() } }, { new: true });
  if (!claimed) throw AppError.conflict(`A ${line.status} line cannot be matched.`, 'INVALID_STATE_TRANSITION');
  const res = await Voucher.updateOne({ _id: voucherId, schoolId, status: 'posted', lines: { $elemMatch: { accountId: line.accountId, [deposit ? 'debitMinor' : 'creditMinor']: amount, reconciledLineId: null } } }, { $set: { 'lines.$.reconciledLineId': line._id } });
  if (!res.modifiedCount) {
    await BankStatementLine.updateOne({ _id: lineId, schoolId, status: 'matched' }, { $set: { status: 'unmatched', matchedVoucherId: null, matchedBy: null, matchedAt: null } });
    throw AppError.conflict('That voucher has no unmatched line on this bank account for the same amount and direction.', 'NO_MATCHING_VOUCHER_LINE');
  }
  await recordAudit(ctx, { schoolId, actorId, action: 'accounting.statement.match', resourceType: 'bank_statement_line', resourceId: lineId, changes: { voucherId: String(voucherId), amountMinor: amount } });
  return { data: { line: claimed.toObject() } };
}
export async function unmatchLine(schoolId, actorId, lineId, ctx) {
  const line = await getOr404(BankStatementLine, schoolId, lineId, 'Statement line');
  if (line.status !== 'matched') throw AppError.conflict(`A ${line.status} line is not matched.`, 'INVALID_STATE_TRANSITION');
  await Voucher.updateOne({ schoolId, 'lines.reconciledLineId': line._id }, { $set: { 'lines.$.reconciledLineId': null } });
  const upd = await BankStatementLine.findOneAndUpdate({ _id: lineId, schoolId, status: 'matched' }, { $set: { status: 'unmatched', matchedVoucherId: null, matchedBy: null, matchedAt: null } }, { new: true });
  await recordAudit(ctx, { schoolId, actorId, action: 'accounting.statement.unmatch', resourceType: 'bank_statement_line', resourceId: lineId });
  return { data: { line: upd.toObject() } };
}
export async function ignoreLine(schoolId, actorId, lineId, { reason }, ctx) {
  const upd = await BankStatementLine.findOneAndUpdate({ _id: lineId, schoolId, status: 'unmatched' }, { $set: { status: 'ignored', ignoreReason: reason, matchedBy: actorId, matchedAt: new Date() } }, { new: true });
  if (!upd) { const e = await BankStatementLine.findOne({ _id: lineId, schoolId }).select('status').lean(); if (!e) throw AppError.notFound('Statement line not found.'); throw AppError.conflict(`A ${e.status} line cannot be ignored.`, 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action: 'accounting.statement.ignore', resourceType: 'bank_statement_line', resourceId: lineId, reason });
  return { data: { line: upd.toObject() } };
}

/**
 * Bank reconciliation statement for one bank account at a date:
 * book balance should equal statement closing + deposits in transit - uncleared payments - unmatched bank deposits + unmatched bank withdrawals.
 * Lines marked "ignored" (for example repeats from overlapping statements) are left out.
 */
export async function reconciliation(schoolId, q) {
  await bankAccount(schoolId, q.accountId);
  const st = q.statementId ? await getOr404(BankStatement, schoolId, q.statementId, 'Statement')
    : await BankStatement.findOne({ schoolId, accountId: q.accountId, ...(q.asOf && { periodTo: { $lte: q.asOf } }) }).sort({ periodTo: -1 }).lean();
  if (!st) throw AppError.conflict('Import a bank statement for this account first.', 'NO_STATEMENT');
  if (String(st.accountId) !== String(q.accountId)) throw bad('statementId', 'That statement belongs to another account');
  const asOf = q.asOf ?? st.periodTo ?? schoolToday(await getSchoolTimezone(schoolId));
  const [book, unreconciled, unmatched] = await Promise.all([
    bookBalance(schoolId, q.accountId, asOf),
    Voucher.aggregate([{ $match: { schoolId: oid(schoolId), status: 'posted', date: { $lte: asOf }, 'lines.accountId': oid(q.accountId) } }, { $unwind: '$lines' }, { $match: { 'lines.accountId': oid(q.accountId), 'lines.reconciledLineId': null } },
      { $group: { _id: null, debit: { $sum: '$lines.debitMinor' }, credit: { $sum: '$lines.creditMinor' }, n: { $sum: 1 } } }]),
    BankStatementLine.aggregate([{ $match: { schoolId: oid(schoolId), accountId: oid(q.accountId), status: 'unmatched', date: { $lte: asOf } } }, { $group: { _id: null, deposits: { $sum: '$creditMinor' }, withdrawals: { $sum: '$debitMinor' }, n: { $sum: 1 } } }]),
  ]);
  const u = unreconciled[0] ?? { debit: 0, credit: 0, n: 0 }; const m = unmatched[0] ?? { deposits: 0, withdrawals: 0, n: 0 };
  const summary = R.reconciliationSummary({ bookBalanceMinor: book, statementClosingMinor: st.closingBalanceMinor, depositsInTransitMinor: u.debit, outstandingPaymentsMinor: u.credit, unmatchedDepositsMinor: m.deposits, unmatchedWithdrawalsMinor: m.withdrawals });
  return { data: { accountId: String(q.accountId), statementId: String(st._id), asOf, ...summary, unreconciledBookLines: u.n, unmatchedStatementLines: m.n, generatedAt: new Date() } };
}
