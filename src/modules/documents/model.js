import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const schema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  ownerType: { type: String, enum: ['student', 'admission', 'homework', 'homework_submission', 'task', 'security_incident', 'reimbursement', 'complaint', 'voucher', 'vendor', 'vendor_invoice'], required: true },
  ownerId: { type: ObjectId, required: true },
  category: { type: String, required: true, maxlength: 40 },
  originalName: { type: String, required: true, maxlength: 200 },
  mimeType: { type: String, enum: ['application/pdf', 'image/jpeg', 'image/png'], required: true },
  sizeBytes: { type: Number, required: true },
  sha256: { type: String, required: true },
  storageKey: { type: String, required: true, select: false },
  restricted: { type: Boolean, default: false },
  status: { type: String, enum: ['uploaded', 'verified', 'rejected'], default: 'uploaded' },
  uploadedBy: { type: ObjectId, ref: 'User', required: true },
  reviewedBy: { type: ObjectId, ref: 'User', default: null },
  reviewedAt: { type: Date, default: null },
  rejectionReason: { type: String, default: null },
}, { timestamps: true });
schema.index({ schoolId: 1, ownerType: 1, ownerId: 1, createdAt: -1 });

export const Document = mongoose.models.Document || mongoose.model('Document', schema);
export const publicDoc = (d) => ({ id: String(d._id), ownerType: d.ownerType, ownerId: String(d.ownerId), category: d.category, originalName: d.originalName, mimeType: d.mimeType,
  sizeBytes: d.sizeBytes, status: d.status, restricted: d.restricted, rejectionReason: d.rejectionReason ?? null, createdAt: d.createdAt, reviewedAt: d.reviewedAt ?? null });
