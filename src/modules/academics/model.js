import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const common = {
  schoolId: { type: ObjectId, ref: 'School', required: true },
  academicSessionId: { type: ObjectId, ref: 'AcademicSession', required: true },
  classId: { type: ObjectId, ref: 'SchoolClass', required: true }, // derived from the section, never from the client
  sectionId: { type: ObjectId, ref: 'Section', required: true },
  status: { type: String, enum: ['active', 'ended'], default: 'active' },
  startDate: { type: Date, default: () => new Date() }, endDate: { type: Date, default: null },
  createdBy: { type: ObjectId, ref: 'User', required: true }, endedBy: { type: ObjectId, ref: 'User' },
};

const subjectAssignment = new mongoose.Schema({ ...common, subjectId: { type: ObjectId, ref: 'Subject', required: true }, teacherStaffId: { type: ObjectId, ref: 'Staff', required: true } }, { timestamps: true });
subjectAssignment.index({ schoolId: 1, sectionId: 1, subjectId: 1 }, { unique: true, partialFilterExpression: { status: 'active' }, name: 'one_teacher_per_section_subject' });
subjectAssignment.index({ schoolId: 1, teacherStaffId: 1, status: 1 });
subjectAssignment.index({ schoolId: 1, academicSessionId: 1, classId: 1 });
export const SubjectAssignment = mongoose.models.SubjectAssignment || mongoose.model('SubjectAssignment', subjectAssignment);

const classTeacher = new mongoose.Schema({ ...common, staffId: { type: ObjectId, ref: 'Staff', required: true } }, { timestamps: true });
classTeacher.index({ schoolId: 1, sectionId: 1 }, { unique: true, partialFilterExpression: { status: 'active' }, name: 'one_class_teacher_per_section' });
classTeacher.index({ schoolId: 1, staffId: 1, status: 1 });
export const ClassTeacherAssignment = mongoose.models.ClassTeacherAssignment || mongoose.model('ClassTeacherAssignment', classTeacher);
