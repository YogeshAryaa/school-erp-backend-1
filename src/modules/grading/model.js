import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const schema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  bands: [{ _id: false, grade: { type: String, required: true }, minPercent: { type: Number, required: true }, maxPercent: { type: Number, required: true }, gradePoint: { type: Number, default: null } }],
  passPercentage: { type: Number, required: true, min: 0, max: 100 },
  isDefault: { type: Boolean, default: false },
  status: { type: String, enum: ['active', 'archived'], default: 'active' },
}, { timestamps: true, optimisticConcurrency: true });
schema.index({ schoolId: 1, name: 1 }, { unique: true });
schema.index({ schoolId: 1 }, { unique: true, partialFilterExpression: { isDefault: true, status: 'active' }, name: 'one_default_scheme_per_school' });

export const GradingScheme = mongoose.models.GradingScheme || mongoose.model('GradingScheme', schema);
