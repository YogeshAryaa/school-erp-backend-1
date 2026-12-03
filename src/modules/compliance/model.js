import mongoose from 'mongoose';
import { APAAR_STATUSES, SOCIAL_CATEGORIES, RELIGIONS, CWSN_TYPES, SUBMISSION_STATUSES, CONSENT_KINDS, CONSENT_MODES } from './rules.js';

const { ObjectId } = mongoose.Schema.Types;
const base = { schoolId: { type: ObjectId, ref: 'School', required: true } };

// One compliance record per student. No Aadhaar number is stored anywhere: it is not needed for APAAR tracking and is legally restricted.
const record = new mongoose.Schema({ ...base, studentId: { type: ObjectId, ref: 'Student', required: true },
  socialCategory: { type: String, enum: SOCIAL_CATEGORIES }, religion: { type: String, enum: RELIGIONS }, motherTongue: { type: String, trim: true, maxlength: 40 },
  isBpl: Boolean, isEws: Boolean, isMinority: Boolean,
  cwsn: { type: { _id: false, is: Boolean, types: { type: [{ type: String, enum: CWSN_TYPES }], default: [] } }, default: undefined },
  apaar: { type: { _id: false, id: { type: String, match: /^\d{12}$/ }, status: { type: String, enum: APAAR_STATUSES, default: 'not_started' }, note: { type: String, maxlength: 300 }, updatedAt: Date, updatedBy: ObjectId }, default: undefined },
  pen: { type: { _id: false, number: { type: String, match: /^\d{11}$/ }, updatedAt: Date, updatedBy: ObjectId }, default: undefined },
  updatedBy: ObjectId,
}, { timestamps: true, optimisticConcurrency: true });
record.index({ schoolId: 1, studentId: 1 }, { unique: true });
record.index({ schoolId: 1, 'apaar.id': 1 }, { unique: true, partialFilterExpression: { 'apaar.id': { $type: 'string' } }, name: 'unique_apaar_per_school' });
record.index({ schoolId: 1, 'pen.number': 1 }, { unique: true, partialFilterExpression: { 'pen.number': { $type: 'string' } }, name: 'unique_pen_per_school' });
record.index({ schoolId: 1, 'apaar.status': 1 });
export const StudentCompliance = mongoose.models.StudentCompliance || mongoose.model('StudentCompliance', record);

// Consent is an append-only history: nothing is edited or deleted, a withdrawal is a new record.
const consent = new mongoose.Schema({ ...base, studentId: { type: ObjectId, required: true }, kind: { type: String, enum: CONSENT_KINDS, default: 'apaar' }, status: { type: String, enum: ['granted', 'withdrawn'], required: true },
  guardianId: { type: ObjectId, default: null }, givenByName: { type: String, trim: true, maxlength: 100, required: true }, relationship: { type: String, trim: true, maxlength: 30 }, mode: { type: String, enum: CONSENT_MODES, required: true },
  note: { type: String, maxlength: 300 }, recordedBy: { type: ObjectId, required: true }, recordedAt: { type: Date, required: true },
}, { timestamps: true });
consent.index({ schoolId: 1, studentId: 1, kind: 1, recordedAt: -1 });
export const ConsentRecord = mongoose.models.ConsentRecord || mongoose.model('ConsentRecord', consent);

const submission = new mongoose.Schema({ ...base, academicSessionId: { type: ObjectId, required: true }, title: { type: String, trim: true, maxlength: 100 },
  status: { type: String, enum: SUBMISSION_STATUSES, default: 'draft' },
  snapshot: { type: { _id: false, students: Number, withErrors: Number, ready: Number, readyPercent: Number, byCode: [{ _id: false, code: String, severity: String, count: Number }], validatedAt: Date, validatedBy: ObjectId }, default: undefined },
  referenceNo: { type: String, trim: true, maxlength: 60 }, submittedBy: ObjectId, submittedAt: Date, outcomeNote: { type: String, maxlength: 500 }, outcomeAt: Date,
  history: { type: [{ _id: false, status: String, by: ObjectId, at: Date, note: String }], default: [] }, createdBy: { type: ObjectId, required: true },
}, { timestamps: true, optimisticConcurrency: true });
submission.index({ schoolId: 1, academicSessionId: 1, createdAt: -1 });
export const UdiseSubmission = mongoose.models.UdiseSubmission || mongoose.model('UdiseSubmission', submission);
