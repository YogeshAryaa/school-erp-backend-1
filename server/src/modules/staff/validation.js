import { z } from 'zod';
import { dateOnly, objectId, listQueryShape, idParams, phone, nameStr, address, gender } from '../../shared/validation/common.js';
import { EMPLOYMENT_TYPES, STAFF_STATUSES } from './model.js';

const contact = z.object({ phone: phone.optional(), email: z.string().trim().toLowerCase().email().max(254).optional() }).strict();
const qualification = z.object({ degree: z.string().trim().min(2).max(80), institution: z.string().trim().max(120).optional(), year: z.number().int().min(1960).max(2100).optional() }).strict();
const emergency = z.object({ name: z.string().trim().min(2).max(80), relationship: z.string().trim().min(2).max(40), phone }).strict();
const empType = z.enum(EMPLOYMENT_TYPES);
const code = z.string().trim().regex(/^[A-Za-z0-9_-]{2,20}$/, 'Letters, digits, - and _ (2-20)');
const reason = z.string().trim().min(3).max(500);

const profile = {
  firstName: nameStr, lastName: nameStr, dateOfBirth: dateOnly, gender, contact, address,
  jobRoleId: objectId, departmentId: objectId.nullable(), locationId: objectId.nullable(), supervisorId: objectId.nullable(), employmentType: empType,
  joiningDate: dateOnly, probationEndDate: dateOnly.nullable(),
  qualifications: z.array(qualification).max(10), emergencyContacts: z.array(emergency).max(3),
};
export const createBody = z.object({
  employeeCode: code.optional(), firstName: profile.firstName, lastName: profile.lastName, dateOfBirth: profile.dateOfBirth.optional(), gender: gender.optional(),
  contact: contact.optional(), address: address.optional(), jobRoleId: profile.jobRoleId, departmentId: objectId.optional(), locationId: objectId.optional(), supervisorId: objectId.optional(),
  employmentType: empType, joiningDate: dateOnly, probationEndDate: dateOnly.optional(), qualifications: profile.qualifications.optional(), emergencyContacts: profile.emergencyContacts.optional(),
}).strict();
export const updateBody = z.object(Object.fromEntries(Object.entries(profile).map(([k, v]) => [k, v.optional()]))).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const listQuery = z.object({ ...listQueryShape, status: z.enum(STAFF_STATUSES).optional(), departmentId: objectId.optional(), jobRoleId: objectId.optional(), employmentType: empType.optional(), supervisorId: objectId.optional() }).strict();
export const statusBody = z.object({ status: z.enum(STAFF_STATUSES), reason, effectiveDate: dateOnly }).strict();
export const linkUserBody = z.object({ userId: objectId }).strict();

export const contractBody = z.object({ type: z.enum(['permanent', 'probation', 'fixed_term', 'part_time', 'contract', 'outsourced', 'substitute']), startDate: dateOnly, endDate: dateOnly.optional(), terms: z.string().trim().max(500).optional(), supersedePrevious: z.boolean().optional() }).strict();
export const terminateContractBody = z.object({ endDate: dateOnly, reason }).strict();
export const contractParams = z.object({ id: objectId, contractId: objectId }).strict();

const credType = z.enum(['teaching_license', 'driving_license', 'first_aid', 'police_verification', 'qualification', 'training', 'other']);
export const credentialBody = z.object({ type: credType, title: z.string().trim().min(2).max(100), reference: z.string().trim().max(40).optional(), issuer: z.string().trim().max(100).optional(), issuedOn: dateOnly.optional(), expiresOn: dateOnly.optional() }).strict()
  .refine((v) => !v.issuedOn || !v.expiresOn || v.expiresOn > v.issuedOn, 'expiresOn must be after issuedOn');
export const rejectCredentialBody = z.object({ reason: z.string().trim().min(3).max(300) }).strict();
export const credentialParams = z.object({ id: objectId, credentialId: objectId }).strict();
export const expiringQuery = z.object({ days: z.string().regex(/^\d{1,3}$/).optional() }).strict();

export const salaryBody = z.object({ amountPaise: z.number().int().min(0).max(100_000_000_00), effectiveFrom: dateOnly, reason: z.string().trim().min(3).max(200) }).strict();

export const assignmentBody = z.object({ staffId: objectId, type: z.enum(['department', 'location', 'duty', 'position']), title: z.string().trim().min(2).max(100), departmentId: objectId.optional(), locationId: objectId.optional(), startDate: dateOnly, notes: z.string().trim().max(300).optional() }).strict()
  .refine((v) => v.type !== 'department' || v.departmentId, 'departmentId is required for a department assignment')
  .refine((v) => v.type !== 'location' || v.locationId, 'locationId is required for a location assignment');
export const assignmentListQuery = z.object({ ...listQueryShape, staffId: objectId.optional(), status: z.enum(['active', 'ended']).optional(), type: z.enum(['department', 'location', 'duty', 'position']).optional() }).strict();
export const endAssignmentBody = z.object({ endDate: dateOnly.optional() }).strict();
export { idParams };
