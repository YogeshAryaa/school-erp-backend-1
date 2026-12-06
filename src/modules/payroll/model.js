import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const base = { schoolId: { type: ObjectId, ref: 'School', required: true } };
const minor = { type: Number, min: 0, validate: Number.isInteger };
const component = { _id: false, code: { type: String, required: true, uppercase: true, trim: true, maxlength: 20 }, name: { type: String, required: true, maxlength: 60 }, type: { type: String, enum: ['earning', 'deduction'], required: true },
  calc: { type: String, enum: ['basic', 'fixed', 'percent_of_basic'], required: true }, amountMinor: minor, percentBp: { type: Number, min: 0, max: 100000, validate: Number.isInteger } };

// Versioned salary structure: an active plan is never edited; changes are a new plan version with a later effective date.
const plan = new mongoose.Schema({ ...base, name: { type: String, required: true, trim: true, maxlength: 80 }, currency: { type: String, enum: ['INR'], default: 'INR' }, components: { type: [component], validate: [(a) => a.length >= 1 && a.length <= 30, '1 to 30 components'] },
  overtimeRateMinorPerHour: { ...minor, default: 0 }, effectiveFrom: { type: Date, required: true }, effectiveUntil: Date, status: { type: String, enum: ['draft', 'active', 'retired'], default: 'draft' }, createdBy: { type: ObjectId, required: true } }, { timestamps: true });
plan.index({ schoolId: 1, name: 1, effectiveFrom: 1 }, { unique: true });
export const SalaryPlan = mongoose.models.SalaryPlan || mongoose.model('SalaryPlan', plan);

const assign = new mongoose.Schema({ ...base, staffId: { type: ObjectId, required: true }, salaryPlanId: { type: ObjectId, required: true }, effectiveFrom: { type: Date, required: true }, assignedBy: { type: ObjectId, required: true } }, { timestamps: { createdAt: true, updatedAt: false } });
assign.index({ schoolId: 1, staffId: 1, effectiveFrom: -1 }); assign.index({ schoolId: 1, staffId: 1, effectiveFrom: 1 }, { unique: true });
export const StaffSalaryAssignment = mongoose.models.StaffSalaryAssignment || mongoose.model('StaffSalaryAssignment', assign);

const run = new mongoose.Schema({ ...base, period: { type: String, required: true, match: /^\d{4}-(0[1-9]|1[0-2])$/ }, runNumber: { type: String, required: true }, live: { type: Boolean, default: true },
  status: { type: String, enum: ['draft', 'calculated', 'underReview', 'approved', 'paid', 'cancelled'], default: 'draft' }, staffCount: { type: Number, default: 0 }, grossMinor: { ...minor, default: 0 }, deductionsMinor: { ...minor, default: 0 }, netMinor: { ...minor, default: 0 },
  workingDays: Number, skipped: { type: [{ _id: false, staffId: ObjectId, reason: String }], default: [] }, preparedBy: ObjectId, reviewedBy: ObjectId, approvedBy: ObjectId, approvedAt: Date, paidBy: ObjectId, paidAt: Date, paymentReference: String, cancelReason: String, createdBy: { type: ObjectId, required: true },
  history: { type: [{ _id: false, status: String, by: ObjectId, at: Date, note: String }], default: [] } }, { timestamps: true, optimisticConcurrency: true });
run.index({ schoolId: 1, period: 1 }, { unique: true, partialFilterExpression: { live: true }, name: 'one_live_run_per_period' }); run.index({ schoolId: 1, runNumber: 1 }, { unique: true });
export const PayrollRun = mongoose.models.PayrollRun || mongoose.model('PayrollRun', run);

const line = { _id: false, code: String, name: String, amountMinor: { type: Number, validate: Number.isInteger } };
const record = new mongoose.Schema({ ...base, payrollRunId: { type: ObjectId, required: true }, staffId: { type: ObjectId, required: true }, employeeCode: String, staffName: String, salaryPlanId: ObjectId, baseMinor: minor,
  earnings: [line], deductions: [line], attendanceInputs: { workingDays: Number, unpaidHalfDays: Number, overtimeMinutes: Number, absentDays: Number, unpaidLeaveDays: Number },
  grossMinor: minor, deductionsMinor: minor, netMinor: minor, status: { type: String, enum: ['calculated', 'paid'], default: 'calculated' }, paymentReference: String, paidAt: Date }, { timestamps: true });
record.index({ payrollRunId: 1, staffId: 1 }, { unique: true }); record.index({ schoolId: 1, staffId: 1, createdAt: -1 });
export const PayrollRecord = mongoose.models.PayrollRecord || mongoose.model('PayrollRecord', record);

const adj = new mongoose.Schema({ ...base, payrollRunId: { type: ObjectId, required: true }, staffId: { type: ObjectId, required: true }, type: { type: String, enum: ['earning', 'deduction'], required: true }, label: { type: String, required: true, maxlength: 60 }, amountMinor: { ...minor, required: true },
  reason: { type: String, required: true, maxlength: 300 }, createdBy: { type: ObjectId, required: true } }, { timestamps: { createdAt: true, updatedAt: false } });
adj.index({ payrollRunId: 1, staffId: 1 });
export const PayrollAdjustment = mongoose.models.PayrollAdjustment || mongoose.model('PayrollAdjustment', adj);
