import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const guardianEntry = new mongoose.Schema({
  firstName: { type: String, required: true, trim: true, maxlength: 60 },
  lastName: { type: String, trim: true, maxlength: 60, default: '' },
  relationship: { type: String, enum: ['father', 'mother', 'guardian', 'grandparent', 'sibling', 'other'], required: true },
  phone: { type: String, required: true, trim: true },
  email: { type: String, lowercase: true, trim: true },
  isPrimary: { type: Boolean, default: false },
}, { _id: false });

const schema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  applicationNumber: { type: String, required: true },
  academicSessionId: { type: ObjectId, ref: 'AcademicSession', required: true },
  requestedClassId: { type: ObjectId, ref: 'SchoolClass', required: true },
  applicant: {
    firstName: { type: String, required: true, trim: true, maxlength: 60 },
    lastName: { type: String, required: true, trim: true, maxlength: 60 },
    dateOfBirth: { type: Date, required: true },
    gender: { type: String, enum: ['male', 'female', 'other'], required: true },
  },
  guardians: { type: [guardianEntry], validate: [(a) => a.length >= 1 && a.length <= 4, '1 to 4 guardians required'] },
  previousSchool: { type: String, trim: true, maxlength: 150 },
  status: { type: String, enum: ['submitted', 'under_review', 'documents_requested', 'accepted', 'enrolling', 'enrolled', 'rejected', 'withdrawn'], default: 'submitted' },
  requestedDocuments: { codes: [String], message: String, requestedAt: Date },
  decisionReason: { type: String, default: null },
  enrolledStudentId: { type: ObjectId, ref: 'Student', default: null },
  history: { type: [{ _id: false, from: String, to: String, at: Date, by: ObjectId, reason: String }], default: [] }, // bounded by the state machine
  createdBy: { type: ObjectId, ref: 'User', required: true },
}, { timestamps: true, optimisticConcurrency: true });
schema.index({ schoolId: 1, applicationNumber: 1 }, { unique: true });
schema.index({ schoolId: 1, status: 1, academicSessionId: 1 });
schema.index({ schoolId: 1, 'applicant.lastName': 1, 'applicant.firstName': 1 });

export const AdmissionApplication = mongoose.models.AdmissionApplication || mongoose.model('AdmissionApplication', schema);
