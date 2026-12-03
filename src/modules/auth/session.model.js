import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;

const sessionSchema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  userId: { type: ObjectId, ref: 'User', required: true },
  refreshTokenHash: { type: String, required: true },
  previousRefreshTokenHash: { type: String, default: null }, // reuse detection
  userAgent: { type: String, default: '' },
  ip: { type: String, default: '' },
  expiresAt: { type: Date, required: true },
  lastUsedAt: { type: Date, default: () => new Date() },
  revokedAt: { type: Date, default: null },
  revokedReason: { type: String, default: null },
}, { timestamps: true });

sessionSchema.index({ refreshTokenHash: 1 }, { unique: true });
sessionSchema.index({ previousRefreshTokenHash: 1 }, { sparse: true });
sessionSchema.index({ schoolId: 1, userId: 1, revokedAt: 1 });
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });

export const Session = mongoose.models.Session || mongoose.model('Session', sessionSchema);
