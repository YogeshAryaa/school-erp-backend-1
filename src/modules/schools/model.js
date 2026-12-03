import mongoose from 'mongoose';

const schoolSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  code: { type: String, required: true, lowercase: true, trim: true, unique: true, immutable: true },
  status: { type: String, enum: ['active', 'suspended', 'archived'], default: 'active' },
  timezone: { type: String, default: 'Asia/Kolkata' },
  currency: { type: String, enum: ['INR'], default: 'INR' },
  defaultLanguage: { type: String, enum: ['en', 'hi'], default: 'en' },
  address: { line1: String, line2: String, city: String, state: String, pincode: String },
  contact: { phone: String, email: String, website: String },
  branding: { primaryColor: { type: String, default: '#1d4ed8' }, logoDocumentId: { type: mongoose.Schema.Types.ObjectId, default: null }, logoMediaId: { type: mongoose.Schema.Types.ObjectId, ref: 'MediaAsset', default: null } },
  multiCampusEnabled: { type: Boolean, default: false },
}, { timestamps: true, optimisticConcurrency: true });

export const School = mongoose.models.School || mongoose.model('School', schoolSchema);
