import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const schema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  studentId: { type: ObjectId, ref: 'Student', required: true },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  relationship: { type: String, required: true, trim: true, maxlength: 40 },
  phone: { type: String, required: true, trim: true },
  validFrom: { type: Date, default: () => new Date() },
  validTo: { type: Date, default: null },
  active: { type: Boolean, default: true },
  createdBy: { type: ObjectId, ref: 'User', required: true },
  revokedAt: { type: Date, default: null },
  revokedBy: { type: ObjectId, ref: 'User', default: null },
}, { timestamps: true });
schema.index({ schoolId: 1, studentId: 1, active: 1 });

export const PickupAuthorization = mongoose.models.PickupAuthorization || mongoose.model('PickupAuthorization', schema);
