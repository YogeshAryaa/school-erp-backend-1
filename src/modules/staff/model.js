import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
export const EMPLOYMENT_TYPES = ['permanent', 'probationary', 'temporary', 'part_time', 'contract', 'outsourced', 'substitute'];
export const STAFF_STATUSES = ['active', 'suspended', 'resigned', 'terminated', 'exited'];

const schema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  employeeCode: { type: String, required: true, uppercase: true, trim: true, maxlength: 20 },
  firstName: { type: String, required: true, trim: true, maxlength: 60 },
  lastName: { type: String, required: true, trim: true, maxlength: 60 },
  dateOfBirth: Date,
  gender: { type: String, enum: ['male', 'female', 'other'] },
  contact: { phone: String, email: { type: String, lowercase: true, trim: true } },
  address: { line1: String, line2: String, city: String, state: String, pincode: String },
  jobRoleId: { type: ObjectId, ref: 'JobRole', required: true },
  departmentId: { type: ObjectId, ref: 'Department', default: null },
  locationId: { type: ObjectId, ref: 'Location', default: null },
  supervisorId: { type: ObjectId, ref: 'Staff', default: null },
  employmentType: { type: String, enum: EMPLOYMENT_TYPES, required: true },
  status: { type: String, enum: STAFF_STATUSES, default: 'active' },
  joiningDate: { type: Date, required: true },
  probationEndDate: { type: Date, default: null },
  qualifications: { type: [{ _id: false, degree: String, institution: String, year: Number }], default: [] },
  emergencyContacts: { type: [{ _id: false, name: String, relationship: String, phone: String }], default: [] },
  userId: { type: ObjectId, ref: 'User', default: null }, // login account, if any
  accessDisabledByStatus: { type: Boolean, default: false }, // account was disabled by an employment-status change (not by an admin)
}, { timestamps: true, optimisticConcurrency: true });
// NOTE: salary lives in StaffSalaryRecord, never on this document, so ordinary reads cannot leak it.
schema.index({ schoolId: 1, employeeCode: 1 }, { unique: true });
schema.index({ schoolId: 1, userId: 1 }, { unique: true, partialFilterExpression: { userId: { $type: 'objectId' } }, name: 'one_staff_per_user' });
schema.index({ schoolId: 1, status: 1, departmentId: 1 });
schema.index({ schoolId: 1, supervisorId: 1 });

export const Staff = mongoose.models.Staff || mongoose.model('Staff', schema);

const eventSchema = new mongoose.Schema({
  schoolId: { type: ObjectId, required: true }, staffId: { type: ObjectId, ref: 'Staff', required: true },
  from: String, to: { type: String, required: true }, reason: { type: String, required: true }, effectiveDate: { type: Date, required: true },
  accessAction: { type: String, enum: ['none', 'disabled', 'enabled', 'sessions_revoked'], default: 'none' }, by: { type: ObjectId, ref: 'User', required: true },
}, { timestamps: { createdAt: true, updatedAt: false } });
eventSchema.index({ schoolId: 1, staffId: 1, createdAt: -1 });
export const StaffStatusEvent = mongoose.models.StaffStatusEvent || mongoose.model('StaffStatusEvent', eventSchema);
