import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;

const guardianSchema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  firstName: { type: String, required: true, trim: true, maxlength: 60 },
  lastName: { type: String, trim: true, maxlength: 60, default: '' },
  phone: { type: String, required: true, trim: true },
  email: { type: String, lowercase: true, trim: true },
  occupation: { type: String, trim: true, maxlength: 80 },
  address: { line1: String, line2: String, city: String, state: String, pincode: String },
  notificationPreferences: { language: { type: String, enum: ['en', 'hi'], default: 'en' }, sms: { type: Boolean, default: true }, email: { type: Boolean, default: true } },
  userId: { type: ObjectId, ref: 'User', default: null }, // portal account, linked in Phase H
  status: { type: String, enum: ['active', 'archived'], default: 'active' },
}, { timestamps: true, optimisticConcurrency: true });
guardianSchema.index({ schoolId: 1, phone: 1 }); // siblings share a guardian: lookup, not unique
guardianSchema.index({ schoolId: 1, userId: 1 }, { unique: true, partialFilterExpression: { userId: { $type: 'objectId' } }, name: 'one_guardian_per_login' });

const linkSchema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  studentId: { type: ObjectId, ref: 'Student', required: true },
  guardianId: { type: ObjectId, ref: 'Guardian', required: true },
  relationship: { type: String, enum: ['father', 'mother', 'guardian', 'grandparent', 'sibling', 'other'], required: true },
  isPrimary: { type: Boolean, default: false },
  isEmergencyContact: { type: Boolean, default: false },
  canViewFees: { type: Boolean, default: true },
  canViewResults: { type: Boolean, default: true },
  active: { type: Boolean, default: true },
  validFrom: { type: Date, default: () => new Date() },
  revokedAt: { type: Date, default: null },
  revokedBy: { type: ObjectId, ref: 'User', default: null },
  verifiedAt: { type: Date, default: null }, // portal access requires a staff-verified relationship
  verifiedBy: { type: ObjectId, ref: 'User', default: null },
}, { timestamps: true });
linkSchema.index({ schoolId: 1, studentId: 1, guardianId: 1 }, { unique: true, partialFilterExpression: { active: true }, name: 'one_active_link_per_pair' });
linkSchema.index({ schoolId: 1, studentId: 1 }, { unique: true, partialFilterExpression: { active: true, isPrimary: true }, name: 'one_primary_guardian_per_student' });
linkSchema.index({ schoolId: 1, guardianId: 1, active: 1 });

export const Guardian = mongoose.models.Guardian || mongoose.model('Guardian', guardianSchema);
export const StudentGuardian = mongoose.models.StudentGuardian || mongoose.model('StudentGuardian', linkSchema);
