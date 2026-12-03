import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;

const schema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  name: { type: String, required: true, trim: true, maxlength: 40 },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  status: { type: String, enum: ['planned', 'active', 'closed', 'archived'], default: 'planned' },
  activatedAt: Date, closedAt: Date, closedBy: { type: ObjectId, ref: 'User' },
}, { timestamps: true, optimisticConcurrency: true });

schema.index({ schoolId: 1, name: 1 }, { unique: true });
schema.index({ schoolId: 1, startDate: 1 });
// Database-level guarantee: at most ONE active session per school.
schema.index({ schoolId: 1 }, { unique: true, partialFilterExpression: { status: 'active' }, name: 'one_active_session_per_school' });

export const AcademicSession = mongoose.models.AcademicSession || mongoose.model('AcademicSession', schema);
