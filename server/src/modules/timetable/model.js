import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const hhmm = { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/, required: true };

const period = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  name: { type: String, required: true, trim: true, maxlength: 40 }, order: { type: Number, required: true, min: 1, max: 20 },
  startTime: hhmm, endTime: hhmm, isBreak: { type: Boolean, default: false },
  status: { type: String, enum: ['active', 'archived'], default: 'active' },
}, { timestamps: true, optimisticConcurrency: true });
period.index({ schoolId: 1, order: 1 }, { unique: true, partialFilterExpression: { status: 'active' }, name: 'one_active_period_per_order' });
export const Period = mongoose.models.Period || mongoose.model('Period', period);

const timetable = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  academicSessionId: { type: ObjectId, ref: 'AcademicSession', required: true },
  classId: { type: ObjectId, ref: 'SchoolClass', required: true }, sectionId: { type: ObjectId, ref: 'Section', required: true },
  version: { type: Number, required: true },
  status: { type: String, enum: ['draft', 'published'], default: 'draft' },
  effectiveFrom: { type: Date, required: true }, effectiveTo: { type: Date, default: null },
  publishedAt: Date, publishedBy: { type: ObjectId, ref: 'User' }, createdBy: { type: ObjectId, ref: 'User', required: true },
}, { timestamps: true });
timetable.index({ schoolId: 1, sectionId: 1, version: 1 }, { unique: true });
timetable.index({ schoolId: 1, sectionId: 1 }, { unique: true, partialFilterExpression: { status: 'draft' }, name: 'one_draft_per_section' });
timetable.index({ schoolId: 1, status: 1, effectiveFrom: 1, effectiveTo: 1 });
export const Timetable = mongoose.models.Timetable || mongoose.model('Timetable', timetable);

const entry = new mongoose.Schema({
  schoolId: { type: ObjectId, required: true }, timetableId: { type: ObjectId, ref: 'Timetable', required: true }, sectionId: { type: ObjectId, required: true },
  dayOfWeek: { type: Number, min: 0, max: 6, required: true }, // 0 = Sunday (same convention as calendar.weeklyOffDays)
  periodId: { type: ObjectId, ref: 'Period', required: true }, subjectId: { type: ObjectId, ref: 'Subject', required: true },
  teacherStaffId: { type: ObjectId, ref: 'Staff', required: true }, roomId: { type: ObjectId, ref: 'Location', default: null },
});
entry.index({ timetableId: 1, dayOfWeek: 1, periodId: 1 }, { unique: true });
entry.index({ schoolId: 1, teacherStaffId: 1, dayOfWeek: 1, periodId: 1 });
entry.index({ schoolId: 1, roomId: 1, dayOfWeek: 1, periodId: 1 });
export const TimetableEntry = mongoose.models.TimetableEntry || mongoose.model('TimetableEntry', entry);
