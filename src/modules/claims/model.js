import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const base = { schoolId: { type: ObjectId, ref: 'School', required: true } };
const minor = { type: Number, required: true, min: 1, max: 100_000_000_00, validate: Number.isInteger };
const money = { status: { type: String, enum: ['submitted', 'approved', 'rejected', 'paid', 'cancelled'], default: 'submitted' }, decisionReason: String, reviewedBy: ObjectId, reviewedAt: Date, approvedBy: ObjectId, approvedAt: Date, paidBy: ObjectId, paidAt: Date, paymentReference: String, createdBy: { type: ObjectId, required: true } };

const reimb = new mongoose.Schema({ ...base, claimNumber: { type: String, required: true }, staffId: { type: ObjectId, ref: 'Staff', required: true }, expenseDate: { type: Date, required: true }, amountMinor: minor, currency: { type: String, default: 'INR' },
  category: { type: String, required: true, trim: true, maxlength: 40 }, reason: { type: String, required: true, maxlength: 500 }, receiptDocumentId: ObjectId, ...money }, { timestamps: true, optimisticConcurrency: true });
reimb.index({ schoolId: 1, claimNumber: 1 }, { unique: true }); reimb.index({ schoolId: 1, staffId: 1, createdAt: -1 }); reimb.index({ schoolId: 1, status: 1, createdAt: -1 });
export const Reimbursement = mongoose.models.Reimbursement || mongoose.model('Reimbursement', reimb);

const exp = new mongoose.Schema({ ...base, expenseNumber: { type: String, required: true }, expenseDate: { type: Date, required: true }, amountMinor: minor, category: { type: String, required: true, trim: true, maxlength: 40 }, vendorName: { type: String, trim: true, maxlength: 100 },
  description: { type: String, required: true, maxlength: 500 }, paymentMode: { type: String, enum: ['cash', 'bank', 'upi', 'cheque'] }, ...money }, { timestamps: true, optimisticConcurrency: true });
exp.index({ schoolId: 1, expenseNumber: 1 }, { unique: true }); exp.index({ schoolId: 1, status: 1, createdAt: -1 }); exp.index({ schoolId: 1, category: 1, expenseDate: -1 });
export const Expense = mongoose.models.Expense || mongoose.model('Expense', exp);
