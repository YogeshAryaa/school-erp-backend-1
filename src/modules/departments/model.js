import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const schema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  code: { type: String, required: true, uppercase: true, trim: true, maxlength: 20 },
  headStaffId: { type: ObjectId, ref: 'Staff', default: null },
  status: { type: String, enum: ['active', 'archived'], default: 'active' },
}, { timestamps: true, optimisticConcurrency: true });
schema.index({ schoolId: 1, code: 1 }, { unique: true });
export const Department = mongoose.models.Department || mongoose.model('Department', schema);
