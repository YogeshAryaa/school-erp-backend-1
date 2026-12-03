import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const schema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  studentId: { type: ObjectId, ref: 'Student', required: true },
  academicSessionId: { type: ObjectId, ref: 'AcademicSession', required: true },
  classId: { type: ObjectId, ref: 'SchoolClass', required: true },
  sectionId: { type: ObjectId, ref: 'Section', required: true },
  rollNumber: { type: String, trim: true, maxlength: 10 },
  status: { type: String, enum: ['active', 'promoted', 'repeated', 'completed', 'section_changed', 'transferred', 'withdrawn'], default: 'active' },
  startDate: { type: Date, default: () => new Date() },
  endDate: { type: Date, default: null },
  reason: { type: String, default: null },
  createdBy: { type: ObjectId, ref: 'User' },
}, { timestamps: true });

// History is append-only in practice: rows are closed (status/endDate), never edited or deleted.
schema.index({ schoolId: 1, studentId: 1, academicSessionId: 1 }, { unique: true, partialFilterExpression: { status: 'active' }, name: 'one_active_enrollment_per_student_session' });
schema.index({ schoolId: 1, sectionId: 1, status: 1 });
schema.index({ schoolId: 1, studentId: 1, startDate: -1 });

export const Enrollment = mongoose.models.Enrollment || mongoose.model('Enrollment', schema);
