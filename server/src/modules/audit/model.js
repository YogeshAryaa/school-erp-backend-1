import mongoose from 'mongoose';

const { ObjectId, Mixed } = mongoose.Schema.Types;

const auditSchema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  actorId: { type: ObjectId, ref: 'User', default: null },
  action: { type: String, required: true },
  resourceType: { type: String, required: true },
  resourceId: { type: String, default: null },
  result: { type: String, enum: ['success', 'failure', 'denied'], required: true },
  requestId: { type: String, default: null },
  ip: { type: String, default: null },
  reason: { type: String, default: null },
  changes: { type: Mixed, default: null }, // allowlisted before/after only
}, { timestamps: { createdAt: true, updatedAt: false } });

auditSchema.index({ schoolId: 1, createdAt: -1 });
auditSchema.index({ schoolId: 1, resourceType: 1, resourceId: 1 });
auditSchema.index({ schoolId: 1, actorId: 1, createdAt: -1 });

// Append-only: block updates and deletes through the ODM.
for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndDelete', 'deleteOne', 'deleteMany', 'replaceOne']) {
  auditSchema.pre(op, function blocked() { throw new Error('Audit logs are append-only'); });
}

export const AuditLog = mongoose.models.AuditLog || mongoose.model('AuditLog', auditSchema);
