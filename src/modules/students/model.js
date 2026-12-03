import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const schema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  admissionNumber: { type: String, required: true, trim: true },
  firstName: { type: String, required: true, trim: true, maxlength: 60 },
  middleName: { type: String, trim: true, maxlength: 60 },
  lastName: { type: String, required: true, trim: true, maxlength: 60 },
  dateOfBirth: { type: Date, required: true },
  gender: { type: String, enum: ['male', 'female', 'other'], required: true },
  photoMediaId: { type: ObjectId, ref: 'MediaAsset', default: null },
  bloodGroup: { type: String, enum: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] },
  contact: { phone: String, email: String },
  address: { line1: String, line2: String, city: String, state: String, pincode: String },
  userId: { type: ObjectId, ref: 'User', default: undefined }, // student portal login
  status: { type: String, enum: ['active', 'withdrawn', 'transferred', 'graduated', 'archived'], default: 'active' },
  admissionDate: { type: Date, default: () => new Date() },
  sourceApplicationId: { type: ObjectId, ref: 'AdmissionApplication' },
  dedupeKey: { type: String, required: true },
  // Denormalised pointer to the active enrollment (history lives in the Enrollment collection).
  current: { academicSessionId: ObjectId, classId: ObjectId, sectionId: ObjectId, enrollmentId: ObjectId },
  // Restricted field: only returned to holders of students.medical.read.
  medicalAlert: { type: { note: String, severity: { type: String, enum: ['info', 'important', 'critical'] }, updatedAt: Date, updatedBy: ObjectId }, select: false },
  exit: { type: { date: Date, reason: String, tcNumber: String, destinationSchool: String }, default: undefined },
}, { timestamps: true, optimisticConcurrency: true });

schema.index({ schoolId: 1, admissionNumber: 1 }, { unique: true });
schema.index({ schoolId: 1, sourceApplicationId: 1 }, { unique: true, partialFilterExpression: { sourceApplicationId: { $exists: true } } });
schema.index({ schoolId: 1, dedupeKey: 1 });
schema.index({ schoolId: 1, userId: 1 }, { unique: true, partialFilterExpression: { userId: { $type: 'objectId' } }, name: 'one_student_per_login' });
schema.index({ schoolId: 1, status: 1, 'current.classId': 1, 'current.sectionId': 1 });

export const Student = mongoose.models.Student || mongoose.model('Student', schema);
