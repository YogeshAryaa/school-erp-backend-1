import mongoose from 'mongoose';
import { SCOPE_TYPES } from '../../shared/permissions/catalogue.js';

const { ObjectId } = mongoose.Schema.Types;

const assignmentSchema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  userId: { type: ObjectId, ref: 'User', required: true },
  roleId: { type: ObjectId, ref: 'Role', required: true },
  scope: {
    type: { type: String, enum: SCOPE_TYPES, default: 'school' },
    refs: { type: [ObjectId], default: [] }, // class/section/subject/department ids when scoped
  },
  effectiveFrom: { type: Date, default: () => new Date() },
  effectiveTo: { type: Date, default: null },
  grantedBy: { type: ObjectId, ref: 'User', required: true },
  revokedAt: { type: Date, default: null },
  revokedBy: { type: ObjectId, ref: 'User', default: null },
}, { timestamps: true });

assignmentSchema.index({ schoolId: 1, userId: 1, revokedAt: 1 });
assignmentSchema.index({ schoolId: 1, roleId: 1 });

export const RoleAssignment = mongoose.models.RoleAssignment || mongoose.model('RoleAssignment', assignmentSchema);
