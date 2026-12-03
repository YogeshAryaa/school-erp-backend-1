import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const schema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  academicSessionId: { type: ObjectId, ref: 'AcademicSession', required: true },
  classId: { type: ObjectId, ref: 'SchoolClass', required: true },
  name: { type: String, required: true, trim: true, maxlength: 20 },
  capacity: { type: Number, min: 1, max: 200, default: 40 },
  roomId: { type: ObjectId, ref: 'Location', default: null },
  status: { type: String, enum: ['active', 'archived'], default: 'active' },
}, { timestamps: true, optimisticConcurrency: true });
// Sections belong to a session, so closed sessions keep their historical structure.
schema.index({ schoolId: 1, academicSessionId: 1, classId: 1, name: 1 }, { unique: true });

export const Section = mongoose.models.Section || mongoose.model('Section', schema);
