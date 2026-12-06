import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const schema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  type: { type: String, enum: ['campus', 'building', 'floor', 'room'], required: true },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  code: { type: String, required: true, uppercase: true, trim: true, maxlength: 30 },
  parentId: { type: ObjectId, ref: 'Location', default: null },
  capacity: { type: Number, min: 0, max: 5000, default: null },
  status: { type: String, enum: ['active', 'archived'], default: 'active' },
}, { timestamps: true, optimisticConcurrency: true });
schema.index({ schoolId: 1, code: 1 }, { unique: true });
schema.index({ schoolId: 1, parentId: 1 });

export const Location = mongoose.models.Location || mongoose.model('Location', schema);
