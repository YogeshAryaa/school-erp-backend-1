import { z } from 'zod';
import { dateOnly, objectId, listQueryShape, idParams } from '../../shared/validation/common.js';
import { ACCOUNT_TYPES, VOUCHER_TYPES, VOUCHER_STATUSES, PARTY_TYPES, MAX_MINOR, MAX_LINES } from './rules.js';

export { idParams };
const minor = z.number().int().min(0).max(MAX_MINOR);
const signedMinor = z.number().int().min(-MAX_MINOR).max(MAX_MINOR);
const reason = z.string().trim().min(5).max(500);
const text = (n) => z.string().trim().min(1).max(n);
const code = z.string().trim().regex(/^[A-Za-z0-9.\-]{1,20}$/, 'Letters, digits, dot and dash only (max 20)').transform((s) => s.toUpperCase());

// ---- chart of accounts
export const accountBody = z.object({
  code, name: text(100), type: z.enum(ACCOUNT_TYPES), parentId: objectId.nullable().optional(), isGroup: z.boolean().optional(),
  cashBank: z.enum(['cash', 'bank']).nullable().optional(), control: z.enum(['payable', 'receivable']).nullable().optional(), description: z.string().trim().max(300).optional(),
}).strict();
export const accountPatch = z.object({ name: text(100).optional(), description: z.string().trim().max(300).optional(), status: z.enum(['active', 'inactive']).optional(),
  parentId: objectId.nullable().optional(), cashBank: z.enum(['cash', 'bank']).nullable().optional(), control: z.enum(['payable', 'receivable']).nullable().optional() }).strict()
  .refine((b) => Object.keys(b).length > 0, 'Nothing to update');
export const accountList = z.object({ ...listQueryShape, type: z.enum(ACCOUNT_TYPES).optional(), status: z.enum(['active', 'inactive']).optional(), postable: z.enum(['true', 'false']).optional(), cashBank: z.enum(['cash', 'bank']).optional(), control: z.enum(['payable', 'receivable']).optional() }).strict();

// ---- years and periods
export const yearBody = z.object({ name: text(20), startDate: dateOnly, endDate: dateOnly }).strict();
export const openingBody = z.object({ lines: z.array(z.object({ accountId: objectId, debitMinor: minor.optional(), creditMinor: minor.optional() }).strict()).max(300) }).strict();
export const carryBody = z.object({ nextFinancialYearId: objectId, surplusAccountId: objectId }).strict();
export const periodList = z.object({ financialYearId: objectId.optional() }).strict();
export const reasonBody = z.object({ reason }).strict();

// ---- vouchers
const lineBody = z.object({ accountId: objectId, debitMinor: minor.optional(), creditMinor: minor.optional(), memo: z.string().trim().max(200).optional(), partyType: z.enum(PARTY_TYPES).optional(), partyId: objectId.optional() }).strict();
export const voucherBody = z.object({ type: z.enum(VOUCHER_TYPES), date: dateOnly, narration: text(500), reference: z.string().trim().max(60).optional(), lines: z.array(lineBody).min(2).max(MAX_LINES) }).strict();
export const voucherPatch = z.object({ date: dateOnly.optional(), narration: text(500).optional(), reference: z.string().trim().max(60).optional(), lines: z.array(lineBody).min(2).max(MAX_LINES).optional() }).strict()
  .refine((b) => Object.keys(b).length > 0, 'Nothing to update');
export const voucherList = z.object({ ...listQueryShape, type: z.enum(VOUCHER_TYPES).optional(), status: z.enum(VOUCHER_STATUSES).optional(), from: dateOnly.optional(), to: dateOnly.optional(), accountId: objectId.optional(), mine: z.enum(['true']).optional() }).strict();
export const rejectBody = z.object({ reason }).strict();
export const reverseBody = z.object({ date: dateOnly, reason }).strict();
export const fileBody = z.object({ category: z.enum(['attachment', 'invoice', 'other']).default('attachment') }).strict();

// ---- budgets
export const budgetBody = z.object({ financialYearId: objectId, items: z.array(z.object({ accountId: objectId, amountMinor: minor }).strict()).min(1).max(300) }).strict();
export const budgetQuery = z.object({ financialYearId: objectId }).strict();

// ---- bank reconciliation
const statementLine = z.object({ date: dateOnly, description: z.string().trim().max(200).optional(), reference: z.string().trim().max(60).optional(), debitMinor: minor.optional(), creditMinor: minor.optional() }).strict();
export const statementBody = z.object({ accountId: objectId, name: z.string().trim().max(80).optional(), periodFrom: dateOnly, periodTo: dateOnly, openingBalanceMinor: signedMinor, closingBalanceMinor: signedMinor, lines: z.array(statementLine).min(1).max(2000) }).strict()
  .refine((b) => b.periodTo >= b.periodFrom, { message: 'periodTo cannot be before periodFrom', path: ['periodTo'] });
export const statementList = z.object({ ...listQueryShape, accountId: objectId.optional() }).strict();
export const stmtLineList = z.object({ ...listQueryShape, statementId: objectId.optional(), accountId: objectId.optional(), status: z.enum(['unmatched', 'matched', 'ignored']).optional(), duplicates: z.enum(['true']).optional() }).strict();
export const matchBody = z.object({ voucherId: objectId }).strict();
export const ignoreBody = z.object({ reason }).strict();
export const reconSummaryQuery = z.object({ accountId: objectId, asOf: dateOnly.optional(), statementId: objectId.optional() }).strict();

// ---- reports
const yearScope = { financialYearId: objectId.optional() };
export const trialQuery = z.object({ ...yearScope, asOf: dateOnly.optional(), rollup: z.enum(['true']).optional() }).strict();
export const ledgerQuery = z.object({ ...yearScope, accountId: objectId, from: dateOnly.optional(), to: dateOnly.optional() }).strict();
export const rangeQuery = z.object({ ...yearScope, from: dateOnly.optional(), to: dateOnly.optional() }).strict();
export const balanceSheetQuery = z.object({ ...yearScope, asOf: dateOnly.optional() }).strict();
export const outstandingQuery = z.object({ kind: z.enum(['payable', 'receivable']), asOf: dateOnly.optional() }).strict();
