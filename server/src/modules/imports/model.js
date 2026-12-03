import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const job = new mongoose.Schema({ schoolId: { type: ObjectId, ref: 'School', required: true }, importType: { type: String, required: true }, originalName: { type: String, maxlength: 200 }, sizeBytes: Number, storageKey: String,
  status: { type: String, enum: ['uploaded', 'ready', 'processing', 'completed', 'failed', 'cancelled'], default: 'uploaded' }, totalRows: { type: Number, default: 0 }, errorCount: { type: Number, default: 0 },
  rowErrors: { type: [{ _id: false, line: Number, field: String, message: String }], default: [] }, result: { created: Number, skipped: Number }, failureReason: String,
  validatedAt: Date, startedAt: Date, completedAt: Date, createdBy: { type: ObjectId, required: true } }, { timestamps: true });
job.index({ schoolId: 1, createdBy: 1, createdAt: -1 }); job.index({ schoolId: 1, status: 1 });
export const ImportJob = mongoose.models.ImportJob || mongoose.model('ImportJob', job);
