import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const base = { schoolId: { type: ObjectId, ref: 'School', required: true } };
const log = { type: [{ _id: false, status: String, by: ObjectId, at: Date, note: String }], default: [] };

// Certificates are snapshots: once issued the content never changes, whatever happens to the student record later.
const certificate = new mongoose.Schema({ ...base, studentId: { type: ObjectId, ref: 'Student', required: true }, certificateType: { type: String, enum: ['bonafide', 'character', 'transfer', 'study'], required: true }, purpose: { type: String, maxlength: 200 },
  status: { type: String, enum: ['requested', 'approved', 'issued', 'rejected', 'cancelled', 'revoked'], default: 'requested' }, certificateNumber: String, verificationCode: String, content: { type: Object }, issuedAt: Date, issuedBy: ObjectId,
  requestedBy: { type: ObjectId, required: true }, approvedBy: ObjectId, approvedAt: Date, decisionReason: String, revokedBy: ObjectId, revokedAt: Date, revokeReason: String, history: log }, { timestamps: true, optimisticConcurrency: true });
certificate.index({ schoolId: 1, certificateNumber: 1 }, { unique: true, partialFilterExpression: { certificateNumber: { $type: 'string' } } }); certificate.index({ verificationCode: 1 }, { unique: true, partialFilterExpression: { verificationCode: { $type: 'string' } } });
certificate.index({ schoolId: 1, studentId: 1, createdAt: -1 }); certificate.index({ schoolId: 1, status: 1, createdAt: -1 });
export const Certificate = mongoose.models.Certificate || mongoose.model('Certificate', certificate);

const enquiry = new mongoose.Schema({ ...base, enquiryNumber: { type: String, required: true }, parentName: { type: String, required: true, trim: true, maxlength: 100 }, phone: { type: String, required: true, maxlength: 20 }, email: { type: String, lowercase: true, maxlength: 254 }, childName: { type: String, required: true, trim: true, maxlength: 100 },
  childDob: Date, classApplyingForId: ObjectId, source: { type: String, enum: ['walk_in', 'phone', 'website', 'referral', 'campaign', 'other'], default: 'other' }, notes: { type: String, maxlength: 1000 },
  status: { type: String, enum: ['new', 'contacted', 'visit_scheduled', 'visited', 'application_started', 'converted', 'lost'], default: 'new' }, assignedTo: ObjectId, lostReason: String, convertedApplicationId: ObjectId,
  followUps: { type: [{ dueAt: Date, note: { type: String, maxlength: 300 }, doneAt: Date, doneBy: ObjectId, by: ObjectId }], default: [] }, history: log, createdBy: { type: ObjectId, required: true }, open: { type: Boolean, default: true } }, { timestamps: true, optimisticConcurrency: true });
enquiry.index({ schoolId: 1, enquiryNumber: 1 }, { unique: true }); enquiry.index({ schoolId: 1, status: 1, createdAt: -1 }); enquiry.index({ schoolId: 1, phone: 1, open: 1 }); enquiry.index({ schoolId: 1, 'followUps.dueAt': 1, assignedTo: 1 });
export const AdmissionEnquiry = mongoose.models.AdmissionEnquiry || mongoose.model('AdmissionEnquiry', enquiry);

const complaint = new mongoose.Schema({ ...base, caseNumber: { type: String, required: true }, category: { type: String, enum: ['harassment', 'safeguarding', 'discrimination', 'misconduct', 'workplace', 'financial', 'other'], required: true }, restrictedDescription: { type: String, required: true, maxlength: 5000 },
  reportedBy: { type: ObjectId, required: true }, anonymous: { type: Boolean, default: false }, subjectStaffIds: { type: [ObjectId], default: [] }, assignedInvestigatorStaffId: ObjectId, assignedInvestigatorUserId: ObjectId, accessGrantedTo: { type: [ObjectId], default: [] },
  evidenceDocumentIds: { type: [ObjectId], default: [] }, restrictedResolution: String, priority: { type: String, enum: ['normal', 'high', 'urgent'], default: 'normal' }, status: { type: String, enum: ['received', 'triaged', 'investigating', 'escalated', 'resolved', 'closed'], default: 'received' }, history: log }, { timestamps: true, optimisticConcurrency: true });
complaint.index({ schoolId: 1, caseNumber: 1 }, { unique: true }); complaint.index({ schoolId: 1, status: 1, createdAt: -1 }); complaint.index({ schoolId: 1, reportedBy: 1, createdAt: -1 }); complaint.index({ schoolId: 1, assignedInvestigatorUserId: 1, status: 1 });
export const Complaint = mongoose.models.Complaint || mongoose.model('Complaint', complaint);
