import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
export const JOB_CATEGORIES = ['teaching', 'administrative', 'finance', 'hr', 'transport', 'security', 'housekeeping', 'maintenance', 'library', 'canteen', 'health', 'it', 'support', 'other'];
const schema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  code: { type: String, required: true, uppercase: true, trim: true, maxlength: 30 },
  category: { type: String, enum: JOB_CATEGORIES, required: true },
  canTeach: { type: Boolean, default: false }, // only these roles may receive subject / class-teacher assignments
  status: { type: String, enum: ['active', 'archived'], default: 'active' },
}, { timestamps: true, optimisticConcurrency: true });
schema.index({ schoolId: 1, code: 1 }, { unique: true });
export const JobRole = mongoose.models.JobRole || mongoose.model('JobRole', schema);

export const DEFAULT_JOB_ROLES = [
  ['PRINCIPAL', 'Principal', 'administrative', false], ['VICE_PRINCIPAL', 'Vice Principal', 'administrative', true], ['TEACHER', 'Teacher', 'teaching', true],
  ['COORDINATOR', 'Academic Coordinator', 'teaching', true], ['OFFICE_MANAGER', 'Office Manager', 'administrative', false], ['RECEPTIONIST', 'Receptionist', 'administrative', false],
  ['ACCOUNTANT', 'Accountant', 'finance', false], ['HR_OFFICER', 'HR Officer', 'hr', false], ['LIBRARIAN', 'Librarian', 'library', false],
  ['DRIVER', 'Bus Driver', 'transport', false], ['CONDUCTOR', 'Bus Conductor', 'transport', false], ['TRANSPORT_SUPERVISOR', 'Transport Supervisor', 'transport', false],
  ['GUARD', 'Security Guard', 'security', false], ['SECURITY_SUPERVISOR', 'Security Supervisor', 'security', false],
  ['HOUSEKEEPER', 'Housekeeping Worker', 'housekeeping', false], ['PEON', 'Peon / Attendant', 'support', false], ['TECHNICIAN', 'Maintenance Technician', 'maintenance', false],
  ['INVENTORY_OFFICER', 'Inventory Officer', 'administrative', false], ['COOK', 'Canteen / Kitchen Staff', 'canteen', false], ['NURSE', 'Nurse', 'health', false], ['IT_SUPPORT', 'IT Support', 'it', false],
].map(([code, name, category, canTeach]) => ({ code, name, category, canTeach }));
