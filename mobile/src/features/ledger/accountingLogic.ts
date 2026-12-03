import { formatMoney } from '../../lib/format';
import { rupeeText } from './procurementLogic';

/** Pure voucher helpers. Amounts are paise. The server re-checks every rule (voucherProblems in rules.js); these just stop obvious mistakes early. */
export const VOUCHER_TYPE_OPTIONS = [
  { value: 'receipt', label: 'Receipt: money received (debit cash/bank)' }, { value: 'payment', label: 'Payment: money paid out (credit cash/bank)' },
  { value: 'expense', label: 'Expense: spent from cash/bank or booked to a payable' }, { value: 'journal', label: 'Journal: adjustment, no cash or bank' },
  { value: 'contra', label: 'Contra: cash and bank transfer' }, { value: 'bill', label: 'Vendor bill' }, { value: 'invoice', label: 'Invoice raised on a receivable' },
];
export const PARTY_TYPES = [{ value: 'vendor', label: 'Vendor' }, { value: 'student', label: 'Student' }, { value: 'staff', label: 'Staff member' }];

type Row = Record<string, any>;
const amount = (v: unknown): number => { const s = String(v ?? '').trim(); if (s === '') return 0; return rupeeText(s) ?? NaN; };

export const voucherTotals = (rows: Row[] | undefined) => {
  let debit = 0; let credit = 0; let invalid = false;
  for (const r of rows ?? []) { const d = amount(r?.debitMinor); const c = amount(r?.creditMinor); if (Number.isNaN(d) || Number.isNaN(c)) { invalid = true; continue; } debit += d; credit += c; }
  return { debit, credit, difference: debit - credit, invalid };
};

/** One message to show while typing; tone tells the form how to colour it. */
export const voucherNote = (values: Row) => {
  const t = voucherTotals(values?.lines);
  if (t.invalid) return { text: 'Check the amounts: use rupees like 1250 or 1250.50', tone: 'danger' as const };
  if (!t.debit && !t.credit) return undefined;
  const base = `Debits ${formatMoney(t.debit)} · Credits ${formatMoney(t.credit)}`;
  return t.difference === 0 ? { text: `${base} · Balanced`, tone: 'success' as const } : { text: `${base} · Difference ${formatMoney(Math.abs(t.difference))}`, tone: 'danger' as const };
};

export const voucherCheck = (values: Row): string | undefined => {
  const rows: Row[] = values?.lines ?? [];
  if (rows.length < 2) return 'A voucher needs at least two lines';
  for (const [i, r] of rows.entries()) {
    const d = amount(r.debitMinor); const c = amount(r.creditMinor);
    if (Number.isNaN(d) || Number.isNaN(c)) return `Line ${i + 1}: check the amount`;
    if ((d > 0) === (c > 0)) return `Line ${i + 1}: enter either a debit or a credit, not both and not neither`;
    const partyTypeSet = Boolean(r.partyType); const id = r.partyType === 'vendor' ? r.partyVendorId : r.partyType === 'student' ? r.partyStudentId : r.partyType === 'staff' ? r.partyStaffId : undefined;
    if (partyTypeSet && !id) return `Line ${i + 1}: choose the ${r.partyType}`;
  }
  const t = voucherTotals(rows);
  if (t.difference !== 0) return `Debits and credits must be equal (difference ${formatMoney(Math.abs(t.difference))})`;
  return undefined;
};

/** Form rows -> the body's lines. The engine has already turned rupees into paise; party pickers collapse into partyType + partyId. */
export const voucherToBody = (b: any) => {
  const out = { ...b };
  if (Array.isArray(out.lines)) out.lines = out.lines.map((l: any) => {
    const { partyType, partyVendorId, partyStudentId, partyStaffId, ...rest } = l;
    const partyId = partyType === 'vendor' ? partyVendorId : partyType === 'student' ? partyStudentId : partyType === 'staff' ? partyStaffId : undefined;
    return { ...rest, ...(partyType && partyId ? { partyType, partyId } : {}) };
  });
  return out;
};

/** Saved voucher -> form rows (rupee text, the right party picker filled). */
export const voucherToForm = (v: any) => ({
  type: v?.type, date: v?.date ? String(v.date).slice(0, 10) : '', narration: v?.narration ?? '', reference: v?.reference ?? '',
  lines: (v?.lines ?? []).map((l: any) => ({ accountId: l.accountId ? String(l.accountId) : '', debitMinor: l.debitMinor ? (l.debitMinor / 100).toFixed(2) : '', creditMinor: l.creditMinor ? (l.creditMinor / 100).toFixed(2) : '', memo: l.memo ?? '',
    ...(l.partyType && l.partyId ? { partyType: l.partyType, [l.partyType === 'vendor' ? 'partyVendorId' : l.partyType === 'student' ? 'partyStudentId' : 'partyStaffId']: String(l.partyId) } : {}) })),
});

/** Which actions make sense for a voucher in a given state (mirrors VOUCHER_TRANSITIONS; the server also enforces who may do them). */
export const voucherCan = (status: string | undefined) => ({
  edit: status === 'draft' || status === 'rejected', submit: status === 'draft', withdraw: status === 'submitted', cancel: status === 'draft' || status === 'rejected',
  approve: status === 'submitted', reject: status === 'submitted' || status === 'approved', post: status === 'approved', reverse: status === 'posted',
});

/** Budgets: only changed, valid amounts are sent. Returns the body or the reason there is nothing to send. */
export const budgetBody = (financialYearId: string, edits: Record<string, string>): { financialYearId: string; items: { accountId: string; amountMinor: number }[] } | string => {
  const items: { accountId: string; amountMinor: number }[] = [];
  for (const [accountId, text] of Object.entries(edits)) { if (text.trim() === '') continue; const p = rupeeText(text); if (p === undefined) return 'Check the amounts: use rupees like 50000 or 50000.50'; items.push({ accountId, amountMinor: p }); }
  return items.length ? { financialYearId, items } : 'Enter at least one budget amount';
};

/** Account form: blank selects are left out; group accounts cannot be cash/bank or control accounts. */
export const accountToBody = (b: any) => { const out = { ...b }; for (const k of ['cashBank', 'control', 'parentId', 'description']) if (out[k] === '' || out[k] == null) delete out[k]; if (out.code) out.code = String(out.code).toUpperCase(); return out; };

/** A reconciliation line's signed amount: deposits positive, withdrawals negative. */
export const statementAmount = (l: { creditMinor?: number; debitMinor?: number } | undefined) => ((l?.creditMinor ?? 0) > 0 ? l!.creditMinor! : 0 - (l?.debitMinor ?? 0) || 0);
