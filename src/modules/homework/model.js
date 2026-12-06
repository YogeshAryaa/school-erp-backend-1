import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;

const homework = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true }, academicSessionId: { type: ObjectId, required: true },
  classId: { type: ObjectId, required: true }, sectionId: { type: ObjectId, ref: 'Section', required: true }, subjectId: { type: ObjectId, ref: 'Subject', required: true },
  teacherStaffId: { type: ObjectId, ref: 'Staff', required: true }, // always the ASSIGNED subject teacher of that section
  title: { type: String, required: true, trim: true, maxlength: 150 }, description: { type: String, trim: true, maxlength: 5000, default: '' },
  dueAt: { type: Date, required: true }, maxMarks: { type: Number, min: 1, max: 1000, default: null }, allowLate: { type: Boolean, default: true },
  status: { type: String, enum: ['draft', 'published', 'closed', 'archived'], default: 'draft' },
  publishedAt: Date, closedAt: Date, createdBy: { type: ObjectId, ref: 'User', required: true },
}, { timestamps: true, optimisticConcurrency: true });
homework.index({ schoolId: 1, sectionId: 1, status: 1, dueAt: 1 });
homework.index({ schoolId: 1, teacherStaffId: 1, status: 1 });
export const Homework = mongoose.models.Homework || mongoose.model('Homework', homework);

const submission = new mongoose.Schema({
  schoolId: { type: ObjectId, required: true }, homeworkId: { type: ObjectId, ref: 'Homework', required: true }, studentId: { type: ObjectId, ref: 'Student', required: true }, enrollmentId: { type: ObjectId, required: true },
  text: { type: String, maxlength: 5000, default: '' }, status: { type: String, enum: ['submitted', 'graded'], default: 'submitted' },
  submittedAt: { type: Date, required: true }, lastSubmittedAt: { type: Date, required: true }, late: { type: Boolean, default: false }, revision: { type: Number, default: 1 },
  feedback: { type: String, maxlength: 1000 }, marks: { type: Number, min: 0, default: null }, gradedBy: { type: ObjectId, ref: 'User' }, gradedAt: Date,
}, { timestamps: true });
submission.index({ homeworkId: 1, studentId: 1 }, { unique: true }); // one submission per student; resubmitting revises it
submission.index({ schoolId: 1, studentId: 1, submittedAt: -1 });
export const HomeworkSubmission = mongoose.models.HomeworkSubmission || mongoose.model('HomeworkSubmission', submission);
