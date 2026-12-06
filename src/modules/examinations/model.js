import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
export const EXAM_TYPES = ['unit_test', 'term', 'midterm', 'final', 'practical', 'other'];

const exam = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true }, academicSessionId: { type: ObjectId, ref: 'AcademicSession', required: true },
  name: { type: String, required: true, trim: true, maxlength: 80 }, type: { type: String, enum: EXAM_TYPES, required: true },
  classIds: { type: [{ type: ObjectId, ref: 'SchoolClass' }], validate: [(a) => a.length >= 1 && a.length <= 14, '1 to 14 classes'] },
  gradingSchemeId: { type: ObjectId, ref: 'GradingScheme', required: true },
  startDate: { type: Date, required: true }, endDate: { type: Date, required: true },
  status: { type: String, enum: ['draft', 'scheduled', 'publishing', 'results_published'], default: 'draft' },
  publishedAt: Date, publishedBy: { type: ObjectId, ref: 'User' }, createdBy: { type: ObjectId, ref: 'User', required: true },
}, { timestamps: true, optimisticConcurrency: true });
exam.index({ schoolId: 1, academicSessionId: 1, name: 1 }, { unique: true });
export const Exam = mongoose.models.Exam || mongoose.model('Exam', exam);

const examSubject = new mongoose.Schema({
  schoolId: { type: ObjectId, required: true }, examId: { type: ObjectId, ref: 'Exam', required: true }, academicSessionId: { type: ObjectId, required: true },
  classId: { type: ObjectId, required: true }, sectionId: { type: ObjectId, ref: 'Section', required: true }, subjectId: { type: ObjectId, ref: 'Subject', required: true },
  maxMarks: { type: Number, required: true, min: 1, max: 1000 }, passMarks: { type: Number, required: true, min: 0 },
  examDate: { type: Date, required: true }, startTime: String, endTime: String, roomId: { type: ObjectId, ref: 'Location', default: null },
  status: { type: String, enum: ['draft', 'submitted', 'approved'], default: 'draft' },
  submittedBy: { type: ObjectId, ref: 'User' }, submittedAt: Date, reviewedBy: { type: ObjectId, ref: 'User' }, reviewedAt: Date, reviewNote: String,
}, { timestamps: true });
examSubject.index({ examId: 1, sectionId: 1, subjectId: 1 }, { unique: true });
examSubject.index({ schoolId: 1, sectionId: 1, status: 1 });
export const ExamSubject = mongoose.models.ExamSubject || mongoose.model('ExamSubject', examSubject);

const mark = new mongoose.Schema({
  schoolId: { type: ObjectId, required: true }, examSubjectId: { type: ObjectId, ref: 'ExamSubject', required: true }, examId: { type: ObjectId, required: true },
  studentId: { type: ObjectId, ref: 'Student', required: true }, enrollmentId: { type: ObjectId, required: true },
  status: { type: String, enum: ['present', 'absent', 'exempt'], required: true }, marks: { type: Number, default: null, min: 0 }, enteredBy: { type: ObjectId, ref: 'User', required: true },
}, { timestamps: true });
mark.index({ examSubjectId: 1, studentId: 1 }, { unique: true });
mark.index({ schoolId: 1, examId: 1, studentId: 1 });
export const ExamMark = mongoose.models.ExamMark || mongoose.model('ExamMark', mark);

const remark = new mongoose.Schema({
  schoolId: { type: ObjectId, required: true }, examId: { type: ObjectId, required: true }, studentId: { type: ObjectId, required: true },
  teacherRemark: { type: String, maxlength: 300 }, principalRemark: { type: String, maxlength: 300 },
}, { timestamps: true });
remark.index({ examId: 1, studentId: 1 }, { unique: true });
export const ExamRemark = mongoose.models.ExamRemark || mongoose.model('ExamRemark', remark);

const subjectResult = new mongoose.Schema({ _id: false, subjectId: ObjectId, examSubjectId: ObjectId, maxMarks: Number, passMarks: Number, status: String, marks: Number, percentage: Number, grade: String, passed: Boolean, counted: Boolean });
const result = new mongoose.Schema({
  schoolId: { type: ObjectId, required: true }, examId: { type: ObjectId, ref: 'Exam', required: true }, studentId: { type: ObjectId, ref: 'Student', required: true },
  enrollmentId: ObjectId, sectionId: { type: ObjectId, required: true }, classId: { type: ObjectId, required: true },
  subjects: [subjectResult], totalObtained: Number, totalMax: Number, percentage: Number, grade: String, resultStatus: { type: String, enum: ['pass', 'fail', 'not_applicable'] },
  teacherRemark: String, principalRemark: String, version: { type: Number, default: 1 }, status: { type: String, enum: ['published'], default: 'published' }, publishedAt: Date,
}, { timestamps: true });
result.index({ examId: 1, studentId: 1 }, { unique: true }); // makes publication idempotent
result.index({ schoolId: 1, sectionId: 1, examId: 1 });
export const ExamResult = mongoose.models.ExamResult || mongoose.model('ExamResult', result);

// Previous states of a result, written (append-only) every time a correction is applied.
const version = new mongoose.Schema({ schoolId: ObjectId, resultId: ObjectId, version: Number, snapshot: mongoose.Schema.Types.Mixed, reason: String, by: ObjectId }, { timestamps: { createdAt: true, updatedAt: false } });
version.index({ resultId: 1, version: 1 }, { unique: true });
export const ExamResultVersion = mongoose.models.ExamResultVersion || mongoose.model('ExamResultVersion', version);

const correction = new mongoose.Schema({
  schoolId: { type: ObjectId, required: true }, resultId: { type: ObjectId, required: true }, examId: ObjectId, studentId: ObjectId, subjectId: { type: ObjectId, required: true },
  before: { status: String, marks: Number }, after: { status: String, marks: Number }, reason: { type: String, required: true, maxlength: 300 },
  status: { type: String, enum: ['pending', 'applied', 'rejected'], default: 'pending' },
  requestedBy: { type: ObjectId, required: true }, decidedBy: ObjectId, decidedAt: Date, decisionNote: String,
}, { timestamps: true });
correction.index({ schoolId: 1, resultId: 1, createdAt: -1 });
export const ExamResultCorrection = mongoose.models.ExamResultCorrection || mongoose.model('ExamResultCorrection', correction);
