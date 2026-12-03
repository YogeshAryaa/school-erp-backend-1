import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;

const schema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  userId: { type: ObjectId, ref: 'User', required: true },
  tokenHash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date, default: null },
}, { timestamps: true });

schema.index({ userId: 1, usedAt: 1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 3600 });

export const PasswordResetToken = mongoose.models.PasswordResetToken || mongoose.model('PasswordResetToken', schema);
