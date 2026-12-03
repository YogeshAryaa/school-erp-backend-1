import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
export const ATTENDANCE_STATUSES = ['present', 'absent', 'late', 'excused', 'on_leave'];
const summary = { total: Number, present: Number, late: Number, absent: Number, excused: Number, onLeave: Number };

const session = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  academicSessionId: { type: ObjectId, ref: 'AcademicSession', required: true },
  classId: { type: ObjectId, ref: 'SchoolClass', required: true }, sectionId: { type: ObjectId, ref: 'Section', required: true },
  date: { type: Date, required: true }, // school-local calendar date stored as UTC midnight
  status: { type: String, enum: ['draft', 'submitted', 'locked'], default: 'draft' },
  submittedBy: { type: ObjectId, ref: 'User' }, submittedAt: Date, lockedBy: { type: ObjectId, ref: 'User' }, lockedAt: Date, lockReason: { type: String, enum: ['manual', 'auto'] },
  summary,
}, { timestamps: true });
session.index({ schoolId: 1, sectionId: 1, date: 1 }, { unique: true }); // duplicate sessions are impossible
session.index({ schoolId: 1, status: 1, submittedAt: 1 });
export const AttendanceSession = mongoose.models.AttendanceSession || mongoose.model('AttendanceSession', session);

const record = new mongoose.Schema({
  schoolId: { type: ObjectId, required: true }, sessionId: { type: ObjectId, ref: 'AttendanceSession', required: true }, sectionId: { type: ObjectId, required: true },
  studentId: { type: ObjectId, ref: 'Student', required: true }, enrollmentId: { type: ObjectId, ref: 'Enrollment', required: true },
  date: { type: Date, required: true }, status: { type: String, enum: ATTENDANCE_STATUSES, required: true },
  arrivalTime: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/ }, remarks: { type: String, maxlength: 200 }, markedBy: { type: ObjectId, ref: 'User', required: true },
}, { timestamps: true });
record.index({ sessionId: 1, studentId: 1 }, { unique: true }); // one record per student per session
record.index({ schoolId: 1, studentId: 1, date: -1 });
export const AttendanceRecord = mongoose.models.AttendanceRecord || mongoose.model('AttendanceRecord', record);

const correction = new mongoose.Schema({
  schoolId: { type: ObjectId, required: true }, recordId: { type: ObjectId, required: true }, sessionId: { type: ObjectId, required: true }, studentId: { type: ObjectId, required: true },
  before: { status: String, arrivalTime: String, remarks: String }, after: { status: String, arrivalTime: String, remarks: String },
  reason: { type: String, required: true, maxlength: 300 }, actorId: { type: ObjectId, ref: 'User', required: true },
}, { timestamps: { createdAt: true, updatedAt: false } });
correction.index({ schoolId: 1, recordId: 1, createdAt: -1 });
export const AttendanceCorrection = mongoose.models.AttendanceCorrection || mongoose.model('AttendanceCorrection', correction);
