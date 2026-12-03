import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const base = { schoolId: { type: ObjectId, ref: 'School', required: true }, staffId: { type: ObjectId, ref: 'Staff', required: true }, createdBy: { type: ObjectId, ref: 'User', required: true } };

const contract = new mongoose.Schema({
  ...base,
  type: { type: String, enum: ['permanent', 'probation', 'fixed_term', 'part_time', 'contract', 'outsourced', 'substitute'], required: true },
  startDate: { type: Date, required: true }, endDate: { type: Date, default: null },
  status: { type: String, enum: ['active', 'ended', 'terminated'], default: 'active' },
  terms: { type: String, maxlength: 500 }, endReason: String, endedBy: { type: ObjectId, ref: 'User' },
}, { timestamps: true });
contract.index({ schoolId: 1, staffId: 1, startDate: -1 });
contract.index({ schoolId: 1, staffId: 1 }, { unique: true, partialFilterExpression: { status: 'active' }, name: 'one_active_contract_per_staff' });
export const StaffContract = mongoose.models.StaffContract || mongoose.model('StaffContract', contract);

const credential = new mongoose.Schema({
  ...base,
  type: { type: String, enum: ['teaching_license', 'driving_license', 'first_aid', 'police_verification', 'qualification', 'training', 'other'], required: true },
  title: { type: String, required: true, maxlength: 100 },
  reference: { type: String, maxlength: 40 }, // credential/licence number; only returned to staff.credentials.read holders
  issuer: { type: String, maxlength: 100 },
  issuedOn: Date, expiresOn: Date,
  status: { type: String, enum: ['pending', 'verified', 'rejected'], default: 'pending' },
  verifiedBy: { type: ObjectId, ref: 'User' }, verifiedAt: Date, rejectionReason: String,
}, { timestamps: true });
credential.index({ schoolId: 1, staffId: 1, type: 1 });
credential.index({ schoolId: 1, expiresOn: 1 });
export const StaffCredential = mongoose.models.StaffCredential || mongoose.model('StaffCredential', credential);

// Append-only salary history in its own collection and permission area.
const salary = new mongoose.Schema({
  ...base, amountPaise: { type: Number, required: true, min: 0, validate: Number.isInteger }, currency: { type: String, enum: ['INR'], default: 'INR' },
  effectiveFrom: { type: Date, required: true }, reason: { type: String, required: true, maxlength: 200 },
}, { timestamps: { createdAt: true, updatedAt: false } });
salary.index({ schoolId: 1, staffId: 1, effectiveFrom: -1 });
export const StaffSalaryRecord = mongoose.models.StaffSalaryRecord || mongoose.model('StaffSalaryRecord', salary);

const assignment = new mongoose.Schema({
  ...base,
  type: { type: String, enum: ['department', 'location', 'duty', 'position'], required: true },
  title: { type: String, required: true, maxlength: 100 },
  departmentId: { type: ObjectId, ref: 'Department', default: null }, locationId: { type: ObjectId, ref: 'Location', default: null },
  startDate: { type: Date, required: true }, endDate: { type: Date, default: null },
  status: { type: String, enum: ['active', 'ended'], default: 'active' }, notes: { type: String, maxlength: 300 }, endedBy: { type: ObjectId, ref: 'User' },
}, { timestamps: true });
assignment.index({ schoolId: 1, staffId: 1, status: 1, startDate: -1 });
export const StaffAssignment = mongoose.models.StaffAssignment || mongoose.model('StaffAssignment', assignment);
