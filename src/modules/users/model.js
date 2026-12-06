import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const lower = { type: String, lowercase: true, trim: true };

const userSchema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  email: { ...lower },
  phone: { type: String, trim: true },
  username: { ...lower },
  passwordHash: { type: String, required: true, select: false },
  status: { type: String, enum: ['active', 'disabled', 'invited'], default: 'active' },
  preferredLanguage: { type: String, enum: ['en', 'hi'], default: 'en' },
  failedLoginCount: { type: Number, default: 0 },
  lockUntil: { type: Date, default: null },
  passwordChangedAt: { type: Date, default: null },
  lastLoginAt: { type: Date, default: null },
  notificationPreferences: { inApp: { type: Boolean, default: true }, email: { type: Boolean, default: true }, sms: { type: Boolean, default: false } },
  mfa: { enabled: { type: Boolean, default: false } }, // extension point for future MFA
}, { timestamps: true, optimisticConcurrency: true });

userSchema.pre('validate', function requireIdentifier(next) {
  if (!this.email && !this.phone && !this.username) this.invalidate('email', 'One of email, phone or username is required');
  next();
});

const unique = (field) => [{ schoolId: 1, [field]: 1 }, { unique: true, partialFilterExpression: { [field]: { $type: 'string' } } }];
userSchema.index(...unique('email'));
userSchema.index(...unique('phone'));
userSchema.index(...unique('username'));

export const publicUser = (u) => ({
  id: String(u._id), name: u.name, email: u.email ?? null, phone: u.phone ?? null, username: u.username ?? null,
  preferredLanguage: u.preferredLanguage, status: u.status,
});

export const User = mongoose.models.User || mongoose.model('User', userSchema);
