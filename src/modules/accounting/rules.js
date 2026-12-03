/**
 * Pure accounting rules: no database, no framework. Everything here works on integer paise.
 * Double entry: every posted voucher has debit total == credit total. Balances are never stored on accounts; they are always
 * computed from posted vouchers (plus the financial year's opening balances), so a counter can never drift from the ledger.
 */
import crypto from 'node:crypto';

export const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'income', 'expense'];
export const NORMAL_SIDE = { asset: 'debit', expense: 'debit', liability: 'credit', equity: 'credit', income: 'credit' };
export const VOUCHER_TYPES = ['receipt', 'payment', 'journal', 'contra', 'expense', 'bill', 'invoice'];
export const VOUCHER_PREFIX = { receipt: 'RCT', payment: 'PMT', journal: 'JV', contra: 'CNT', expense: 'EXP', bill: 'BILL', invoice: 'INV' };
export const VOUCHER_STATUSES = ['draft', 'submitted', 'approved', 'posted', 'rejected', 'cancelled', 'reversed'];
export const PARTY_TYPES = ['vendor', 'student', 'staff', 'other'];
export const MAX_MINOR = 100_000_000_000; // INR 100 crore in paise: a sanity ceiling per line, not a business limit
export const MAX_LINES = 50;

/** Moves a voucher may make. posted -> reversed happens only through the reversal service, never by a plain status change. */
export const VOUCHER_TRANSITIONS = {
  draft: ['submitted', 'cancelled'],
  submitted: ['approved', 'rejected', 'draft'], // draft = withdrawn by the maker
  approved: ['posted', 'rejected'],
  rejected: ['draft', 'cancelled'],
  posted: ['reversed'],
  cancelled: [],
  reversed: [],
};
export const canMoveVoucher = (from, to) => (VOUCHER_TRANSITIONS[from] ?? []).includes(to);
export const MAKER_EDITABLE = ['draft', 'rejected'];

/** Maker-checker: the person who prepared a voucher may not approve, reject, post or reverse it. */
export const separationOk = (makerId, actorId) => String(makerId) !== String(actorId);

// ------------------------------------------------------------------ chart of accounts
/** A standard chart for an Indian school. Parent is referenced by code; groups are not postable. */
export const DEFAULT_CHART = [
  { code: '1000', name: 'Assets', type: 'asset', isGroup: true },
  { code: '1100', name: 'Cash in hand', type: 'asset', parent: '1000', cashBank: 'cash' },
  { code: '1200', name: 'Bank - primary account', type: 'asset', parent: '1000', cashBank: 'bank' },
  { code: '1300', name: 'Fee receivable', type: 'asset', parent: '1000', control: 'receivable' },
  { code: '1310', name: 'Other receivables', type: 'asset', parent: '1000', control: 'receivable' },
  { code: '1400', name: 'Advances and prepayments', type: 'asset', parent: '1000' },
  { code: '1500', name: 'Fixed assets', type: 'asset', isGroup: true, parent: '1000' },
  { code: '1510', name: 'Land and buildings', type: 'asset', parent: '1500' },
  { code: '1520', name: 'Furniture and fittings', type: 'asset', parent: '1500' },
  { code: '1530', name: 'Computers and equipment', type: 'asset', parent: '1500' },
  { code: '1540', name: 'Vehicles', type: 'asset', parent: '1500' },
  { code: '1590', name: 'Accumulated depreciation', type: 'asset', parent: '1500' },
  { code: '2000', name: 'Liabilities', type: 'liability', isGroup: true },
  { code: '2100', name: 'Accounts payable (vendors)', type: 'liability', parent: '2000', control: 'payable' },
  { code: '2200', name: 'Fees received in advance', type: 'liability', parent: '2000' },
  { code: '2300', name: 'Statutory dues payable', type: 'liability', parent: '2000' },
  { code: '2400', name: 'Salaries payable', type: 'liability', parent: '2000' },
  { code: '2500', name: 'Security deposits held', type: 'liability', parent: '2000' },
  { code: '3000', name: 'Fund balance', type: 'equity', isGroup: true },
  { code: '3100', name: 'Accumulated surplus', type: 'equity', parent: '3000' },
  { code: '4000', name: 'Income', type: 'income', isGroup: true },
  { code: '4100', name: 'Tuition fee income', type: 'income', parent: '4000' },
  { code: '4200', name: 'Admission fee income', type: 'income', parent: '4000' },
  { code: '4300', name: 'Transport fee income', type: 'income', parent: '4000' },
  { code: '4400', name: 'Other fee income', type: 'income', parent: '4000' },
  { code: '4500', name: 'Donations and grants', type: 'income', parent: '4000' },
  { code: '4900', name: 'Other income', type: 'income', parent: '4000' },
  { code: '5000', name: 'Expenditure', type: 'expense', isGroup: true },
  { code: '5100', name: 'Salaries and wages', type: 'expense', parent: '5000' },
  { code: '5200', name: 'Utilities', type: 'expense', parent: '5000' },
  { code: '5300', name: 'Repairs and maintenance', type: 'expense', parent: '5000' },
  { code: '5400', name: 'Stationery and supplies', type: 'expense', parent: '5000' },
  { code: '5500', name: 'Transport running costs', type: 'expense', parent: '5000' },
  { code: '5600', name: 'Library and learning material', type: 'expense', parent: '5000' },
  { code: '5700', name: 'Events and activities', type: 'expense', parent: '5000' },
  { code: '5800', name: 'Professional fees', type: 'expense', parent: '5000' },
  { code: '5900', name: 'Depreciation', type: 'expense', parent: '5000' },
  { code: '5990', name: 'Other expenditure', type: 'expense', parent: '5000' },
];

/** Problems with one account definition against its parent. Returns [] when fine. */
export function accountProblems(def, parent) {
  const out = [];
  if (!ACCOUNT_TYPES.includes(def.type)) out.push('Unknown account type');
  if (def.isGroup && (def.cashBank || def.control)) out.push('A group account cannot be a cash/bank or control account');
  if (def.cashBank && def.type !== 'asset') out.push('Only asset accounts can be cash or bank accounts');
  if (def.control === 'payable' && def.type !== 'liability') out.push('A payables control account must be a liability');
  if (def.control === 'receivable' && def.type !== 'asset') out.push('A receivables control account must be an asset');
  if (def.cashBank && def.control) out.push('An account cannot be both cash/bank and a control account');
  if (parent) {
    if (!parent.isGroup) out.push('The parent must be a group account');
    if (parent.type !== def.type) out.push('A child account must have the same type as its parent');
  }
  return out;
}

// ------------------------------------------------------------------ vouchers
const isInt = (n) => Number.isInteger(n);

/**
 * Validates voucher lines. `accounts` is a Map(accountId string -> { type, isGroup, status, cashBank, control }).
 * Returns [{ path, message }]; an empty list means the voucher is acceptable for its type.
 */
export function voucherProblems(type, lines, accounts) {
  const out = []; const add = (path, message) => out.push({ path, message });
  if (!VOUCHER_TYPES.includes(type)) { add('type', 'Unknown voucher type'); return out; }
  if (!Array.isArray(lines) || lines.length < 2) { add('lines', 'A voucher needs at least two lines'); return out; }
  if (lines.length > MAX_LINES) { add('lines', `A voucher can have at most ${MAX_LINES} lines`); return out; }
  let debit = 0; let credit = 0;
  lines.forEach((l, i) => {
    const d = l.debitMinor ?? 0; const c = l.creditMinor ?? 0; const p = `lines.${i}`;
    if (!isInt(d) || !isInt(c) || d < 0 || c < 0) return add(p, 'Amounts must be whole paise, not negative');
    if ((d > 0) === (c > 0)) return add(p, 'Each line is either a debit or a credit, with one positive amount');
    if (d > MAX_MINOR || c > MAX_MINOR) return add(p, 'Amount is above the allowed maximum');
    debit += d; credit += c;
    const a = accounts.get(String(l.accountId));
    if (!a) return add(`${p}.accountId`, 'Account does not exist in this school');
    if (a.isGroup) add(`${p}.accountId`, 'A group account cannot be posted to');
    if (a.status !== 'active') add(`${p}.accountId`, 'The account is inactive');
    if (a.control && (!l.partyType || !l.partyId)) add(`${p}.partyId`, 'Lines on payable/receivable accounts must name the party');
    if (!a.control && (l.partyType || l.partyId) && !(l.partyType && l.partyId)) add(`${p}.partyId`, 'A party needs both a type and an id');
  });
  if (out.length) return out;
  if (debit !== credit) add('lines', `Debits (${debit}) and credits (${credit}) must be equal`);
  if (debit === 0) add('lines', 'The voucher total must be above zero');
  if (out.length) return out;

  const acc = (l) => accounts.get(String(l.accountId));
  const dl = lines.filter((l) => (l.debitMinor ?? 0) > 0); const cl = lines.filter((l) => (l.creditMinor ?? 0) > 0);
  const cashBank = (l) => Boolean(acc(l).cashBank);
  switch (type) {
    case 'receipt':
      if (dl.length !== 1 || !cashBank(dl[0])) add('lines', 'A receipt has exactly one debit line, on a cash or bank account');
      if (cl.some(cashBank)) add('lines', 'Credit lines of a receipt cannot be cash or bank accounts (use a contra voucher)');
      break;
    case 'payment':
      if (cl.length !== 1 || !cashBank(cl[0])) add('lines', 'A payment has exactly one credit line, on a cash or bank account');
      if (dl.some(cashBank)) add('lines', 'Debit lines of a payment cannot be cash or bank accounts (use a contra voucher)');
      break;
    case 'contra':
      if (lines.length !== 2 || !lines.every(cashBank) || dl.length !== 1) add('lines', 'A contra voucher moves money between exactly two cash/bank accounts');
      else if (String(dl[0].accountId) === String(cl[0].accountId)) add('lines', 'A contra voucher needs two different accounts');
      break;
    case 'journal':
      if (lines.some(cashBank)) add('lines', 'Journal vouchers cannot touch cash or bank accounts (use receipt, payment or contra)');
      break;
    case 'expense':
      if (dl.some((l) => acc(l).type !== 'expense')) add('lines', 'Debit lines of an expense voucher must be expenditure accounts');
      if (cl.some((l) => !cashBank(l) && acc(l).control !== 'payable')) add('lines', 'An expense is paid from cash/bank or booked to a payable account');
      break;
    case 'bill':
      if (dl.some((l) => !['expense', 'asset'].includes(acc(l).type) || acc(l).control || cashBank(l))) add('lines', 'A vendor bill debits expenditure or asset accounts');
      if (cl.length !== 1 || acc(cl[0]).control !== 'payable' || cl[0].partyType !== 'vendor') add('lines', 'A vendor bill has exactly one credit line, on a payables account, naming the vendor');
      break;
    case 'invoice':
      if (dl.length !== 1 || acc(dl[0]).control !== 'receivable') add('lines', 'A receivable invoice has exactly one debit line, on a receivables account');
      if (cl.some((l) => acc(l).type !== 'income')) add('lines', 'Credit lines of a receivable invoice must be income accounts');
      break;
    default: break;
  }
  return out;
}

export const voucherTotal = (lines) => lines.reduce((s, l) => s + (l.debitMinor ?? 0), 0);

/** Mirror image of a posted voucher. Used for reversal, so the original and its reversal always net to zero. */
export const mirrorLines = (lines) => lines.map((l) => ({ accountId: l.accountId, debitMinor: l.creditMinor ?? 0, creditMinor: l.debitMinor ?? 0, memo: l.memo, partyType: l.partyType, partyId: l.partyId }));

// ------------------------------------------------------------------ years and periods
const ymd = (d) => d.toISOString().slice(0, 10);
const lastOfMonth = (y, m) => new Date(Date.UTC(y, m + 1, 0));
/** Calendar-month periods covering [start, end]. The first/last may be partial when a year does not start on the 1st. */
export function monthlyPeriods(start, end) {
  const out = []; let cur = new Date(start);
  while (cur <= end) {
    const eom = lastOfMonth(cur.getUTCFullYear(), cur.getUTCMonth());
    const to = eom < end ? eom : new Date(end);
    out.push({ name: ymd(cur).slice(0, 7), startDate: new Date(cur), endDate: to });
    cur = new Date(to.getTime() + 86400000);
  }
  return out;
}
export const yearProblems = (start, end) => {
  const days = Math.round((end - start) / 86400000) + 1;
  if (end <= start) return 'The end date must be after the start date';
  if (days < 28 || days > 366) return 'A financial year is between 28 and 366 days';
  return null;
};
export const periodForDate = (periods, date) => periods.find((p) => p.startDate <= date && date <= p.endDate) ?? null;
export const yearsOverlap = (a, b) => a.startDate <= b.endDate && b.startDate <= a.endDate;

// ------------------------------------------------------------------ balances and reports
/** Debit minus credit. Positive = debit balance. */
export const netOf = (debit, credit) => debit - credit;
/** Balance expressed on the account's normal side (so a healthy asset or income account is positive). */
export const naturalBalance = (type, net) => (NORMAL_SIDE[type] === 'debit' ? net : -net);

export function sumByAccount(rows) {
  const m = new Map();
  for (const r of rows) { const k = String(r.accountId); const cur = m.get(k) ?? { debitMinor: 0, creditMinor: 0 }; cur.debitMinor += r.debitMinor ?? 0; cur.creditMinor += r.creditMinor ?? 0; m.set(k, cur); }
  return m;
}
/** opening and movement are Maps from sumByAccount. */
export function trialBalance(accounts, opening, movement) {
  const rows = []; let tDebit = 0; let tCredit = 0;
  for (const a of accounts.filter((x) => !x.isGroup)) {
    const o = opening.get(String(a._id)) ?? { debitMinor: 0, creditMinor: 0 }; const m = movement.get(String(a._id)) ?? { debitMinor: 0, creditMinor: 0 };
    const openingNet = netOf(o.debitMinor, o.creditMinor); const closingNet = openingNet + netOf(m.debitMinor, m.creditMinor);
    if (!openingNet && !m.debitMinor && !m.creditMinor) continue;
    const row = { accountId: String(a._id), code: a.code, name: a.name, type: a.type, openingMinor: openingNet, debitMinor: m.debitMinor, creditMinor: m.creditMinor, closingDebitMinor: Math.max(closingNet, 0), closingCreditMinor: Math.max(-closingNet, 0) };
    tDebit += row.closingDebitMinor; tCredit += row.closingCreditMinor; rows.push(row);
  }
  rows.sort((x, y) => x.code.localeCompare(y.code));
  return { rows, totals: { debitMinor: tDebit, creditMinor: tCredit }, balanced: tDebit === tCredit };
}

/** Ledger lines for one account with a running balance (debit positive). */
export function ledgerWithRunning(openingNet, entries) {
  let run = openingNet;
  const lines = entries.map((e) => { run += netOf(e.debitMinor, e.creditMinor); return { ...e, runningMinor: run }; });
  return { openingMinor: openingNet, lines, closingMinor: run, totals: { debitMinor: entries.reduce((s, e) => s + e.debitMinor, 0), creditMinor: entries.reduce((s, e) => s + e.creditMinor, 0) } };
}
/** Day-by-day totals for a cash/bank book. `lines` come from ledgerWithRunning. */
export function dailySummary(openingNet, lines) {
  const days = new Map();
  for (const l of lines) { const k = ymd(l.date); const d = days.get(k) ?? { date: k, debitMinor: 0, creditMinor: 0, closingMinor: 0 }; d.debitMinor += l.debitMinor; d.creditMinor += l.creditMinor; d.closingMinor = l.runningMinor; days.set(k, d); }
  return { openingMinor: openingNet, days: [...days.values()] };
}

/** Sums children into group rows (natural-side balances). Returns the same rows plus `totalMinor` on every row. */
export function rollup(accounts, naturalByAccount) {
  const byId = new Map(accounts.map((a) => [String(a._id), { ...a, id: String(a._id), selfMinor: naturalByAccount.get(String(a._id)) ?? 0, children: [] }]));
  const roots = [];
  for (const n of byId.values()) { const p = n.parentId && byId.get(String(n.parentId)); if (p) p.children.push(n); else roots.push(n); }
  const total = (n) => { n.totalMinor = n.selfMinor + n.children.reduce((s, c) => s + total(c), 0); return n.totalMinor; };
  roots.forEach(total);
  const strip = (n) => ({ accountId: n.id, code: n.code, name: n.name, type: n.type, isGroup: Boolean(n.isGroup), totalMinor: n.totalMinor, children: n.children.sort((a, b) => a.code.localeCompare(b.code)).map(strip) });
  return roots.sort((a, b) => a.code.localeCompare(b.code)).map(strip);
}

/** Income and expenditure for a period: movements only. */
export function incomeExpenditure(accounts, movement) {
  const lines = (type) => accounts.filter((a) => a.type === type && !a.isGroup).map((a) => { const m = movement.get(String(a._id)) ?? { debitMinor: 0, creditMinor: 0 }; return { accountId: String(a._id), code: a.code, name: a.name, amountMinor: naturalBalance(type, netOf(m.debitMinor, m.creditMinor)) }; }).filter((l) => l.amountMinor !== 0).sort((x, y) => x.code.localeCompare(y.code));
  const income = lines('income'); const expenditure = lines('expense');
  const incomeMinor = income.reduce((s, l) => s + l.amountMinor, 0); const expenditureMinor = expenditure.reduce((s, l) => s + l.amountMinor, 0);
  return { income, expenditure, totals: { incomeMinor, expenditureMinor, surplusMinor: incomeMinor - expenditureMinor } };
}

/** Balance sheet from cumulative net balances (opening + movement). The year's surplus is shown inside equity. */
export function balanceSheet(accounts, closingNets) {
  const section = (type) => accounts.filter((a) => a.type === type && !a.isGroup).map((a) => ({ accountId: String(a._id), code: a.code, name: a.name, amountMinor: naturalBalance(type, closingNets.get(String(a._id)) ?? 0) })).filter((l) => l.amountMinor !== 0).sort((x, y) => x.code.localeCompare(y.code));
  const assets = section('asset'); const liabilities = section('liability'); const equity = section('equity');
  const sum = (l) => l.reduce((s, x) => s + x.amountMinor, 0);
  const surplusMinor = accounts.filter((a) => a.type === 'income' && !a.isGroup).reduce((s, a) => s + naturalBalance('income', closingNets.get(String(a._id)) ?? 0), 0)
    - accounts.filter((a) => a.type === 'expense' && !a.isGroup).reduce((s, a) => s + naturalBalance('expense', closingNets.get(String(a._id)) ?? 0), 0);
  const totals = { assetsMinor: sum(assets), liabilitiesMinor: sum(liabilities), equityMinor: sum(equity) + surplusMinor, surplusMinor };
  return { assets, liabilities, equity, surplusMinor, totals, balanced: totals.assetsMinor === totals.liabilitiesMinor + totals.equityMinor, differenceMinor: totals.assetsMinor - (totals.liabilitiesMinor + totals.equityMinor) };
}

/** Budget against actual. For income, actual above budget is favourable; for expenditure, actual below budget is favourable. */
export function budgetVsActual(accounts, budgets, actuals) {
  const rows = [];
  for (const a of accounts.filter((x) => ['income', 'expense'].includes(x.type) && !x.isGroup)) {
    const budgetMinor = budgets.get(String(a._id)) ?? 0; const act = actuals.get(String(a._id)) ?? { debitMinor: 0, creditMinor: 0 };
    const actualMinor = naturalBalance(a.type, netOf(act.debitMinor, act.creditMinor));
    if (!budgetMinor && !actualMinor) continue;
    const varianceMinor = a.type === 'income' ? actualMinor - budgetMinor : budgetMinor - actualMinor;
    rows.push({ accountId: String(a._id), code: a.code, name: a.name, type: a.type, budgetMinor, actualMinor, varianceMinor, favourable: varianceMinor >= 0, utilisationBp: budgetMinor ? Math.round((actualMinor * 10000) / budgetMinor) : null });
  }
  return rows.sort((x, y) => x.code.localeCompare(y.code));
}

/** Year-end: balance-sheet accounts carry forward; the surplus goes to one equity account. Returns opening lines for the next year. */
export function carryForward(accounts, closingNets, surplusAccountId) {
  const lines = []; let surplus = 0;
  for (const a of accounts.filter((x) => !x.isGroup)) {
    const net = closingNets.get(String(a._id)) ?? 0;
    if (['income', 'expense'].includes(a.type)) { surplus += -net; continue; } // credit-positive surplus
    if (net) lines.push({ accountId: String(a._id), debitMinor: Math.max(net, 0), creditMinor: Math.max(-net, 0) });
  }
  if (surplus) {
    const i = lines.findIndex((l) => l.accountId === String(surplusAccountId));
    const base = i >= 0 ? lines.splice(i, 1)[0] : { accountId: String(surplusAccountId), debitMinor: 0, creditMinor: 0 };
    const net = base.debitMinor - base.creditMinor - surplus;
    lines.push({ accountId: base.accountId, debitMinor: Math.max(net, 0), creditMinor: Math.max(-net, 0) });
  }
  const d = lines.reduce((s, l) => s + l.debitMinor, 0); const c = lines.reduce((s, l) => s + l.creditMinor, 0);
  return { lines, surplusMinor: surplus, balanced: d === c };
}

export function openingProblems(lines) {
  if (lines.some((l) => !isInt(l.debitMinor ?? 0) || !isInt(l.creditMinor ?? 0) || (l.debitMinor ?? 0) < 0 || (l.creditMinor ?? 0) < 0)) return 'Amounts must be whole paise, not negative';
  if (lines.some((l) => (l.debitMinor ?? 0) > 0 && (l.creditMinor ?? 0) > 0)) return 'An opening line is either a debit or a credit';
  const d = lines.reduce((s, l) => s + (l.debitMinor ?? 0), 0); const c = lines.reduce((s, l) => s + (l.creditMinor ?? 0), 0);
  return d === c ? null : `Opening debits (${d}) and credits (${c}) must be equal`;
}

// ------------------------------------------------------------------ payables, receivables ageing
export const AGEING_BUCKETS = [{ key: 'current', from: 0, to: 30 }, { key: 'd31_60', from: 31, to: 60 }, { key: 'd61_90', from: 61, to: 90 }, { key: 'over90', from: 91, to: Infinity }];
/**
 * First-in-first-out ageing for one party. `entries` are { date, amountMinor } with POSITIVE = money owed rose (a bill or invoice),
 * NEGATIVE = money settled (a payment or receipt). Settlements clear the oldest items first. Returns the outstanding total and buckets.
 */
export function fifoAgeing(entries, asOf) {
  const open = []; let credit = 0;
  for (const e of [...entries].sort((a, b) => a.date - b.date)) {
    if (e.amountMinor > 0) open.push({ date: e.date, left: e.amountMinor }); else credit += -e.amountMinor;
    while (credit > 0 && open.length && open[0].left <= credit) { credit -= open[0].left; open.shift(); }
    if (credit > 0 && open.length) { open[0].left -= credit; credit = 0; }
  }
  const buckets = Object.fromEntries(AGEING_BUCKETS.map((b) => [b.key, 0]));
  for (const o of open) { const age = Math.max(0, Math.floor((asOf - o.date) / 86400000)); buckets[AGEING_BUCKETS.find((b) => age >= b.from && age <= b.to).key] += o.left; }
  const outstandingMinor = open.reduce((s, o) => s + o.left, 0);
  return { outstandingMinor, unappliedCreditMinor: credit, buckets };
}

// ------------------------------------------------------------------ bank reconciliation
/** Same bank line imported twice (same account, date, reference, amounts, text) produces the same key. */
export const statementLineKey = (accountId, l) => crypto.createHash('sha256')
  .update([accountId, new Date(l.date).toISOString().slice(0, 10), (l.reference ?? '').trim().toLowerCase(), l.debitMinor ?? 0, l.creditMinor ?? 0, (l.description ?? '').trim().toLowerCase().replace(/\s+/g, ' ')].join('|')).digest('hex');

export function statementProblems({ openingBalanceMinor, closingBalanceMinor, lines }) {
  for (const [i, l] of lines.entries()) {
    const d = l.debitMinor ?? 0; const c = l.creditMinor ?? 0;
    if (!isInt(d) || !isInt(c) || d < 0 || c < 0 || (d > 0) === (c > 0)) return `Line ${i + 1}: each line is either a withdrawal or a deposit with one positive whole-paise amount`;
  }
  const net = lines.reduce((s, l) => s + (l.creditMinor ?? 0) - (l.debitMinor ?? 0), 0);
  return openingBalanceMinor + net === closingBalanceMinor ? null : `Opening balance plus deposits minus withdrawals is ${openingBalanceMinor + net}, but the closing balance given is ${closingBalanceMinor}`;
}

/**
 * Which unreconciled book lines could match a statement line: a bank deposit (credit on the statement) equals a book DEBIT to the bank
 * account, a withdrawal equals a book CREDIT. Same amount, nearest date first, within `windowDays`.
 */
export function suggestMatches(line, candidates, windowDays = 7) {
  const deposit = (line.creditMinor ?? 0) > 0; const amount = deposit ? line.creditMinor : line.debitMinor;
  return candidates
    .filter((c) => (deposit ? c.debitMinor : c.creditMinor) === amount)
    .map((c) => ({ ...c, daysApart: Math.abs(Math.round((new Date(c.date) - new Date(line.date)) / 86400000)) }))
    .filter((c) => c.daysApart <= windowDays)
    .sort((a, b) => a.daysApart - b.daysApart);
}

/** Bank reconciliation statement. All amounts are integer paise; debit-positive book balance. */
export function reconciliationSummary({ bookBalanceMinor, statementClosingMinor, depositsInTransitMinor, outstandingPaymentsMinor, unmatchedDepositsMinor, unmatchedWithdrawalsMinor }) {
  const expectedBookMinor = statementClosingMinor + depositsInTransitMinor - outstandingPaymentsMinor - unmatchedDepositsMinor + unmatchedWithdrawalsMinor;
  const differenceMinor = bookBalanceMinor - expectedBookMinor;
  return { bookBalanceMinor, statementClosingMinor, depositsInTransitMinor, outstandingPaymentsMinor, unmatchedDepositsMinor, unmatchedWithdrawalsMinor, expectedBookMinor, differenceMinor, reconciled: differenceMinor === 0 && unmatchedDepositsMinor === 0 && unmatchedWithdrawalsMinor === 0 };
}
