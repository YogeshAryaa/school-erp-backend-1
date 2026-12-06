import mongoose from 'mongoose';
import { isValidPermission, SCOPE_TYPES } from '../../shared/permissions/catalogue.js';

const { ObjectId } = mongoose.Schema.Types;

const roleSchema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  key: { type: String, required: true, uppercase: true, trim: true },
  name: { type: String, required: true, trim: true },
  status: { type: String, enum: ['active', 'archived'], default: 'active' },
  isSystem: { type: Boolean, default: false },
  defaultScope: { type: String, enum: SCOPE_TYPES, default: 'school' },
  permissions: { type: [String], default: [], validate: { validator: (arr) => arr.every(isValidPermission), message: 'Unknown permission code' } },
}, { timestamps: true, optimisticConcurrency: true });

roleSchema.index({ schoolId: 1, key: 1 }, { unique: true });

export const Role = mongoose.models.Role || mongoose.model('Role', roleSchema);
