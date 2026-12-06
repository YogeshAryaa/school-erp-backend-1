import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const schema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  code: { type: String, required: true, uppercase: true, trim: true, maxlength: 20 },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  category: { type: String, enum: ['core', 'language', 'elective', 'co_scholastic', 'activity'], default: 'core' },
  status: { type: String, enum: ['active', 'archived'], default: 'active' },
}, { timestamps: true, optimisticConcurrency: true });
schema.index({ schoolId: 1, code: 1 }, { unique: true });

export const Subject = mongoose.models.Subject || mongoose.model('Subject', schema);
