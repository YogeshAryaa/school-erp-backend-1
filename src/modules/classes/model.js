import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const schema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  name: { type: String, required: true, trim: true, maxlength: 40 },
  gradeLevel: { type: Number, required: true, min: 0, max: 12 }, // 0 = pre-primary; 1-12 = Classes 1-12
  displayOrder: { type: Number, default: 0 },
  status: { type: String, enum: ['active', 'archived'], default: 'active' },
}, { timestamps: true, optimisticConcurrency: true });
schema.index({ schoolId: 1, name: 1 }, { unique: true });
schema.index({ schoolId: 1, gradeLevel: 1 });

export const SchoolClass = mongoose.models.SchoolClass || mongoose.model('SchoolClass', schema);
