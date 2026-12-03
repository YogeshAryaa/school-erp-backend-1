import mongoose from 'mongoose';
import { AppError } from '../../shared/errors/AppError.js';
import { getOr404 } from '../../shared/database/scoped.js';
import { schoolToday } from '../../shared/utils/dates.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { Student } from '../students/model.js';
import { Staff } from '../staff/model.js';
import { Vendor } from '../procurement/model.js';
import { Account, FinancialYear, OpeningBalance, Voucher, Budget } from './model.js';
import * as R from './rules.js';

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const LEDGER_STATUSES = ['posted', 'reversed']; // a reversed original stays in the ledger; its mirror entry cancels it
const LEDGER_CAP = 5000;
const earlier = (a, b) => (a < b ? a : b);
const later = (a, b) => (a > b ? a : b);

/** The year asked for, else the one containing today, else the newest open one. */
export async function resolveYear(schoolId, financialYearId) {
  if (financialYearId) return getOr404(FinancialYear, schoolId, financialYearId, 'Financial year').then((y) => y.toObject());
  const today = schoolToday(await getSchoolTimezone(schoolId));
  const fy = (await FinancialYear.findOne({ schoolId, startDate: { $lte: today }, endDate: { $gte: today } }).lean()) ?? (await FinancialYear.findOne({ schoolId, status: 'open' }).sort({ startDate: -1 }).lean());
  if (!fy) throw AppError.conflict('No financial year has been set up yet.', 'NO_FINANCIAL_YEAR');
  return fy;
}
const clampDate = (d, fy) => later(fy.startDate, earlier(d, fy.endDate));
async function todayFor(schoolId) { return schoolToday(await getSchoolTimezone(schoolId)); }

/** Debit and credit totals per account for posted vouchers dated in [from, to]. */
export async function movementMap(schoolId, from, to, accountIds) {
  const match = { schoolId: oid(schoolId), status: { $in: LEDGER_STATUSES }, date: { $gte: from, $lte: to } };
  const pipeline = [{ $match: match }, { $unwind: '$lines' }, ...(accountIds ? [{ $match: { 'lines.accountId': { $in: accountIds.map(oid) } } }] : []),
    { $group: { _id: '$lines.accountId', debitMinor: { $sum: '$lines.debitMinor' }, creditMinor: { $sum: '$lines.creditMinor' } } }];
  return R.sumByAccount((await Voucher.aggregate(pipeline)).map((r) => ({ accountId: r._id, debitMinor: r.debitMinor, creditMinor: r.creditMinor })));
}
export async function openingMap(schoolId, fy) {
  return R.sumByAccount((await OpeningBalance.find({ schoolId, financialYearId: fy._id }).lean()).map((o) => ({ accountId: o.accountId, debitMinor: o.debitMinor, creditMinor: o.creditMinor })));
}
/** Net (debit - credit) per account at the end of `asOf`: year opening plus movement from the year start. */
export async function closingNets(schoolId, fy, asOf, accountIds) {
  const [opening, movement] = await Promise.all([openingMap(schoolId, fy), movementMap(schoolId, fy.startDate, asOf, accountIds)]);
  const nets = new Map();
  for (const [k, v] of opening) nets.set(k, R.netOf(v.debitMinor, v.creditMinor));
  for (const [k, v] of movement) nets.set(k, (nets.get(k) ?? 0) + R.netOf(v.debitMinor, v.creditMinor));
  return nets;
}
export const closingNetsForYear = (schoolId, fy) => closingNets(schoolId, fy, fy.endDate);
/** Book balance of one account (debit positive) at the end of a date inside its financial year. */
export async function bookBalance(schoolId, accountId, asOf) {
  const fy = (await FinancialYear.findOne({ schoolId, startDate: { $lte: asOf }, endDate: { $gte: asOf } }).lean());
  if (!fy) throw AppError.conflict('No financial year covers this date.', 'NO_FINANCIAL_YEAR');
  return (await closingNets(schoolId, fy, asOf, [accountId])).get(String(accountId)) ?? 0;
}

const yearInfo = (fy) => ({ id: String(fy._id), name: fy.name, startDate: fy.startDate, endDate: fy.endDate, status: fy.status });
const stamp = () => ({ generatedAt: new Date() });

export async function trialBalance(schoolId, q) {
  const fy = await resolveYear(schoolId, q.financialYearId); const asOf = clampDate(q.asOf ?? await todayFor(schoolId), fy);
  const [accounts, opening, movement] = await Promise.all([Account.find({ schoolId }).lean(), openingMap(schoolId, fy), movementMap(schoolId, fy.startDate, asOf)]);
  const tb = R.trialBalance(accounts, opening, movement);
  const data = { financialYear: yearInfo(fy), asOf, ...tb, ...stamp() };
  if (q.rollup) { const nets = await closingNets(schoolId, fy, asOf); data.tree = R.rollup(accounts, new Map(accounts.map((a) => [String(a._id), R.naturalBalance(a.type, nets.get(String(a._id)) ?? 0)]))); }
  return { data };
}

async function ledgerFor(schoolId, accountId, fy, from, to) {
  const account = await getOr404(Account, schoolId, accountId, 'Account');
  if (account.isGroup) throw AppError.validation([{ location: 'query', path: 'accountId', message: 'A group account has no ledger; choose a postable account' }]);
  const priorEnd = new Date(from.getTime() - 86400000);
  const opening = (await openingMap(schoolId, fy)).get(String(accountId)) ?? { debitMinor: 0, creditMinor: 0 };
  const before = priorEnd >= fy.startDate ? (await movementMap(schoolId, fy.startDate, priorEnd, [accountId])).get(String(accountId)) ?? { debitMinor: 0, creditMinor: 0 } : { debitMinor: 0, creditMinor: 0 };
  const openingNet = R.netOf(opening.debitMinor, opening.creditMinor) + R.netOf(before.debitMinor, before.creditMinor);
  const rows = await Voucher.aggregate([{ $match: { schoolId: oid(schoolId), status: { $in: LEDGER_STATUSES }, date: { $gte: from, $lte: to }, 'lines.accountId': oid(accountId) } }, { $unwind: '$lines' }, { $match: { 'lines.accountId': oid(accountId) } },
    { $sort: { date: 1, voucherNumber: 1, _id: 1 } }, { $limit: LEDGER_CAP + 1 },
    { $project: { _id: 0, voucherId: '$_id', date: 1, voucherNumber: 1, type: 1, narration: 1, reference: 1, debitMinor: '$lines.debitMinor', creditMinor: '$lines.creditMinor', memo: '$lines.memo', partyType: '$lines.partyType', partyId: '$lines.partyId', reconciled: { $gt: ['$lines.reconciledLineId', null] } } }]);
  const truncated = rows.length > LEDGER_CAP; const entries = truncated ? rows.slice(0, LEDGER_CAP) : rows;
  return { account, openingNet, ledger: R.ledgerWithRunning(openingNet, entries), truncated };
}
export async function generalLedger(schoolId, q) {
  const fy = await resolveYear(schoolId, q.financialYearId); const from = clampDate(q.from ?? fy.startDate, fy); const to = clampDate(q.to ?? fy.endDate, fy);
  const { account, ledger, truncated } = await ledgerFor(schoolId, q.accountId, fy, from, to);
  return { data: { financialYear: yearInfo(fy), account: { id: String(account._id), code: account.code, name: account.name, type: account.type }, from, to, ...ledger, truncated, ...stamp() } };
}
export async function cashBook(schoolId, q) {
  const fy = await resolveYear(schoolId, q.financialYearId); const from = clampDate(q.from ?? fy.startDate, fy); const to = clampDate(q.to ?? fy.endDate, fy);
  const acc = await getOr404(Account, schoolId, q.accountId, 'Account');
  if (!acc.cashBank) throw AppError.validation([{ location: 'query', path: 'accountId', message: 'The cash/bank book is only available for cash or bank accounts' }]);
  const { account, ledger, truncated } = await ledgerFor(schoolId, q.accountId, fy, from, to);
  return { data: { financialYear: yearInfo(fy), account: { id: String(account._id), code: account.code, name: account.name, kind: account.cashBank }, from, to, ...ledger, daily: R.dailySummary(ledger.openingMinor, ledger.lines).days, truncated, ...stamp() } };
}
export async function incomeExpenditure(schoolId, q) {
  const fy = await resolveYear(schoolId, q.financialYearId); const from = clampDate(q.from ?? fy.startDate, fy); const to = clampDate(q.to ?? earlier(fy.endDate, await todayFor(schoolId)), fy);
  const [accounts, movement] = await Promise.all([Account.find({ schoolId }).lean(), movementMap(schoolId, from, to)]);
  return { data: { financialYear: yearInfo(fy), from, to, ...R.incomeExpenditure(accounts, movement), ...stamp() } };
}
export async function balanceSheet(schoolId, q) {
  const fy = await resolveYear(schoolId, q.financialYearId); const asOf = clampDate(q.asOf ?? await todayFor(schoolId), fy);
  const [accounts, nets] = await Promise.all([Account.find({ schoolId }).lean(), closingNets(schoolId, fy, asOf)]);
  return { data: { financialYear: yearInfo(fy), asOf, ...R.balanceSheet(accounts, nets), ...stamp() } };
}
export async function budgetActual(schoolId, q) {
  const fy = await resolveYear(schoolId, q.financialYearId); const from = clampDate(q.from ?? fy.startDate, fy); const to = clampDate(q.to ?? earlier(fy.endDate, await todayFor(schoolId)), fy);
  const [accounts, budgets, actuals] = await Promise.all([Account.find({ schoolId }).lean(), Budget.find({ schoolId, financialYearId: fy._id }).lean(), movementMap(schoolId, from, to)]);
  const rows = R.budgetVsActual(accounts, new Map(budgets.map((b) => [String(b.accountId), b.amountMinor])), actuals);
  const sum = (type, key) => rows.filter((r) => r.type === type).reduce((s, r) => s + r[key], 0);
  return { data: { financialYear: yearInfo(fy), from, to, rows, totals: { incomeBudgetMinor: sum('income', 'budgetMinor'), incomeActualMinor: sum('income', 'actualMinor'), expenditureBudgetMinor: sum('expense', 'budgetMinor'), expenditureActualMinor: sum('expense', 'actualMinor') }, note: 'Budgets are for the whole year; the actuals are for the dates shown.', ...stamp() } };
}

/** Outstanding payables (money owed to vendors) or receivables, aged first-in-first-out per party. */
export async function outstanding(schoolId, q) {
  const asOf = q.asOf ?? await todayFor(schoolId);
  const accounts = await Account.find({ schoolId, control: q.kind }).select('_id').lean();
  if (!accounts.length) return { data: { kind: q.kind, asOf, parties: [], totals: { outstandingMinor: 0 }, ...stamp() } };
  const rows = await Voucher.aggregate([{ $match: { schoolId: oid(schoolId), status: { $in: LEDGER_STATUSES }, date: { $lte: asOf }, 'lines.accountId': { $in: accounts.map((a) => a._id) } } }, { $unwind: '$lines' },
    { $match: { 'lines.accountId': { $in: accounts.map((a) => a._id) }, 'lines.partyId': { $ne: null } } }, { $sort: { date: 1 } }, { $limit: 50000 },
    { $project: { _id: 0, date: 1, partyType: '$lines.partyType', partyId: '$lines.partyId', debitMinor: '$lines.debitMinor', creditMinor: '$lines.creditMinor' } }]);
  const sign = q.kind === 'payable' ? 1 : -1; // payable: a credit raises what we owe; receivable: a debit raises what is owed to us
  const byParty = new Map();
  for (const r of rows) { const k = `${r.partyType}:${r.partyId}`; const e = byParty.get(k) ?? { partyType: r.partyType, partyId: String(r.partyId), entries: [] }; e.entries.push({ date: r.date, amountMinor: sign * (r.creditMinor - r.debitMinor) }); byParty.set(k, e); }
  const parties = [...byParty.values()].map((p) => ({ partyType: p.partyType, partyId: p.partyId, ...R.fifoAgeing(p.entries, asOf) })).filter((p) => p.outstandingMinor || p.unappliedCreditMinor);
  const names = await partyNames(schoolId, parties);
  const out = parties.map((p) => ({ ...p, partyName: names.get(`${p.partyType}:${p.partyId}`) ?? null })).sort((a, b) => b.outstandingMinor - a.outstandingMinor);
  const buckets = Object.fromEntries(R.AGEING_BUCKETS.map((b) => [b.key, out.reduce((s, p) => s + p.buckets[b.key], 0)]));
  return { data: { kind: q.kind, asOf, parties: out, totals: { outstandingMinor: out.reduce((s, p) => s + p.outstandingMinor, 0), buckets }, note: 'Opening balances carried into a year have no party and are not included here.', ...stamp() } };
}
async function partyNames(schoolId, parties) {
  const names = new Map();
  const ids = (t) => parties.filter((p) => p.partyType === t).map((p) => p.partyId);
  const [vendors, students, staff] = await Promise.all([ids('vendor').length ? Vendor.find({ schoolId, _id: { $in: ids('vendor') } }).select('name').lean() : [], ids('student').length ? Student.find({ schoolId, _id: { $in: ids('student') } }).select('firstName lastName').lean() : [], ids('staff').length ? Staff.find({ schoolId, _id: { $in: ids('staff') } }).select('firstName lastName').lean() : []]);
  vendors.forEach((v) => names.set(`vendor:${v._id}`, v.name)); students.forEach((s) => names.set(`student:${s._id}`, `${s.firstName} ${s.lastName}`)); staff.forEach((s) => names.set(`staff:${s._id}`, `${s.firstName} ${s.lastName}`));
  return names;
}
