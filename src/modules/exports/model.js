import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
// The file lives in private storage; this row records who asked for what, when it expires, and how often it was downloaded.
const job = new mongoose.Schema({ schoolId: { type: ObjectId, ref: 'School', required: true }, exportType: { type: String, required: true }, format: { type: String, enum: ['csv', 'xlsx', 'pdf'], default: 'csv' }, filters: { type: Object, default: {} },
  rowCount: { type: Number, default: 0 }, sizeBytes: { type: Number, default: 0 }, storageKey: String, status: { type: String, enum: ['ready', 'expired', 'failed'], default: 'ready' }, requestedBy: { type: ObjectId, required: true },
  expiresAt: { type: Date, required: true }, downloadCount: { type: Number, default: 0 }, lastDownloadedAt: Date, failureReason: String }, { timestamps: true });
job.index({ schoolId: 1, requestedBy: 1, createdAt: -1 }); job.index({ status: 1, expiresAt: 1 });
export const ExportJob = mongoose.models.ExportJob || mongoose.model('ExportJob', job);
