import mongoose from 'mongoose';
import { ACCOUNT_TYPES, VOUCHER_TYPES, VOUCHER_STATUSES, PARTY_TYPES } from './rules.js';

const { ObjectId } = mongoose.Schema.Types;
const base = { schoolId: { type: ObjectId, ref: 'School', required: true } };
const paise = { type: Number, min: 0, default: 0, validate: Number.isInteger };
const hist = { type: [{ _id: false, status: String, by: ObjectId, at: Date, note: String }], default: [] };

// ---- chart of accounts
const account = new mongoose.Schema({ ...base,
  code: { type: String, required: true, trim: true, uppercase: true, maxlength: 20 }, name: { type: String, required: true, trim: true, maxlength: 100 },
  type: { type: String, enum: ACCOUNT_TYPES, required: true }, parentId: { type: ObjectId, ref: 'Account', default: null }, isGroup: { type: Boolean, default: false },
  cashBank: { type: String, enum: ['cash', 'bank', null], default: null }, control: { type: String, enum: ['payable', 'receivable', null], default: null },
  description: { type: String, maxlength: 300 }, status: { type: String, enum: ['active', 'inactive'], default: 'active' }, createdBy: { type: ObjectId },
}, { timestamps: true, optimisticConcurrency: true });
account.index({ schoolId: 1, code: 1 }, { unique: true }); account.index({ schoolId: 1, type: 1, status: 1 });
export const Account = mongoose.models.Account || mongoose.model('Account', account);

// ---- financial years, periods, opening balances
const year = new mongoose.Schema({ ...base, name: { type: String, required: true, trim: true, maxlength: 20 }, startDate: { type: Date, required: true }, endDate: { type: Date, required: true },
  status: { type: String, enum: ['open', 'closed'], default: 'open' }, closedBy: ObjectId, closedAt: Date, createdBy: ObjectId,
}, { timestamps: true, optimisticConcurrency: true });
year.index({ schoolId: 1, name: 1 }, { unique: true }); year.index({ schoolId: 1, startDate: 1, endDate: 1 });
export const FinancialYear = mongoose.models.FinancialYear || mongoose.model('FinancialYear', year);

const period = new mongoose.Schema({ ...base, financialYearId: { type: ObjectId, ref: 'FinancialYear', required: true }, name: { type: String, required: true },
  startDate: { type: Date, required: true }, endDate: { type: Date, required: true }, status: { type: String, enum: ['open', 'locked'], default: 'open' },
  lockedBy: ObjectId, lockedAt: Date,
  history: { type: [{ _id: false, action: { type: String, enum: ['lock', 'reopen'] }, by: ObjectId, at: Date, reason: String }], default: [] },
}, { timestamps: true });
period.index({ schoolId: 1, financialYearId: 1, name: 1 }, { unique: true }); period.index({ schoolId: 1, startDate: 1, endDate: 1 });
export const AccountingPeriod = mongoose.models.AccountingPeriod || mongoose.model('AccountingPeriod', period);

const opening = new mongoose.Schema({ ...base, financialYearId: { type: ObjectId, required: true }, accountId: { type: ObjectId, ref: 'Account', required: true }, debitMinor: paise, creditMinor: paise }, { timestamps: true });
opening.index({ schoolId: 1, financialYearId: 1, accountId: 1 }, { unique: true });
export const OpeningBalance = mongoose.models.OpeningBalance || mongoose.model('OpeningBalance', opening);

// ---- vouchers (the journal). Lines are embedded so a voucher is written, and balanced, as ONE document.
const line = new mongoose.Schema({ accountId: { type: ObjectId, ref: 'Account', required: true }, debitMinor: paise, creditMinor: paise, memo: { type: String, maxlength: 200 },
  partyType: { type: String, enum: PARTY_TYPES }, partyId: ObjectId, reconciledLineId: { type: ObjectId, default: null } }, { _id: false });
// A sub-schema (not an inline object): the inner field is literally named `type`, which Mongoose cannot tell apart from a type declaration inline.
const voucherSource = new mongoose.Schema({ type: { type: String, maxlength: 40 }, id: ObjectId }, { _id: false });
const voucher = new mongoose.Schema({ ...base,
  type: { type: String, enum: VOUCHER_TYPES, required: true }, voucherNumber: { type: String }, date: { type: Date, required: true },
  narration: { type: String, required: true, trim: true, maxlength: 500 }, reference: { type: String, trim: true, maxlength: 60 },
  lines: { type: [line], default: [] }, totalMinor: { type: Number, required: true, min: 1, validate: Number.isInteger },
  status: { type: String, enum: VOUCHER_STATUSES, default: 'draft' }, history: hist,
  createdBy: { type: ObjectId, required: true }, submittedBy: ObjectId, submittedAt: Date, approvedBy: ObjectId, approvedAt: Date, postedBy: ObjectId, postedAt: Date,
  rejectedBy: ObjectId, rejectedAt: Date, rejectionReason: String,
  periodId: ObjectId, financialYearId: ObjectId,
  reversalOf: { type: ObjectId, default: null }, reversedBy: { type: ObjectId, default: null }, reversalReason: String,
  source: { type: voucherSource, default: undefined },
}, { timestamps: true, optimisticConcurrency: true });
voucher.index({ schoolId: 1, voucherNumber: 1 }, { unique: true, partialFilterExpression: { voucherNumber: { $type: 'string' } } });
voucher.index({ schoolId: 1, status: 1, date: -1 }); voucher.index({ schoolId: 1, 'lines.accountId': 1, date: 1, status: 1 });
voucher.index({ schoolId: 1, 'lines.reconciledLineId': 1 }, { sparse: true }); voucher.index({ schoolId: 1, 'source.type': 1, 'source.id': 1 });
export const Voucher = mongoose.models.Voucher || mongoose.model('Voucher', voucher);

// ---- budgets
const budget = new mongoose.Schema({ ...base, financialYearId: { type: ObjectId, required: true }, accountId: { type: ObjectId, required: true }, amountMinor: { type: Number, required: true, min: 0, validate: Number.isInteger }, updatedBy: ObjectId }, { timestamps: true });
budget.index({ schoolId: 1, financialYearId: 1, accountId: 1 }, { unique: true });
export const Budget = mongoose.models.Budget || mongoose.model('Budget', budget);

// ---- bank statements and their lines
const statement = new mongoose.Schema({ ...base, accountId: { type: ObjectId, required: true }, name: { type: String, trim: true, maxlength: 80 }, periodFrom: { type: Date, required: true }, periodTo: { type: Date, required: true },
  openingBalanceMinor: { type: Number, required: true, validate: Number.isInteger }, closingBalanceMinor: { type: Number, required: true, validate: Number.isInteger }, lineCount: { type: Number, default: 0 }, importedBy: ObjectId }, { timestamps: true });
statement.index({ schoolId: 1, accountId: 1, periodTo: -1 });
export const BankStatement = mongoose.models.BankStatement || mongoose.model('BankStatement', statement);

const sline = new mongoose.Schema({ ...base, statementId: { type: ObjectId, required: true }, accountId: { type: ObjectId, required: true }, date: { type: Date, required: true },
  description: { type: String, trim: true, maxlength: 200 }, reference: { type: String, trim: true, maxlength: 60 }, debitMinor: paise, creditMinor: paise, // debit = withdrawal, credit = deposit (as printed by the bank)
  status: { type: String, enum: ['unmatched', 'matched', 'ignored'], default: 'unmatched' }, dedupeKey: { type: String, required: true }, duplicateOf: { type: ObjectId, default: null },
  matchedVoucherId: { type: ObjectId, default: null }, matchedBy: ObjectId, matchedAt: Date, ignoreReason: String }, { timestamps: true });
sline.index({ schoolId: 1, statementId: 1, status: 1, date: 1 }); sline.index({ schoolId: 1, accountId: 1, dedupeKey: 1 }); sline.index({ schoolId: 1, accountId: 1, status: 1, date: 1 });
export const BankStatementLine = mongoose.models.BankStatementLine || mongoose.model('BankStatementLine', sline);