import { z } from 'zod';
import { dateOnly, objectId, listQueryShape, idParams, phone, nameStr, address, gender } from '../../shared/validation/common.js';

const contact = z.object({ phone: phone.optional(), email: z.string().trim().toLowerCase().email().max(254).optional() }).strict();
const blood = z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']);
const enrollTarget = z.object({ academicSessionId: objectId, classId: objectId, sectionId: objectId }).strict();
const reason = z.string().trim().min(3).max(500);

export const createBody = z.object({
  firstName: nameStr, middleName: nameStr.optional(), lastName: nameStr, dateOfBirth: dateOnly, gender, bloodGroup: blood.optional(),
  contact: contact.optional(), address: address.optional(), enrollment: enrollTarget.optional(), confirmNewIdentity: z.boolean().optional(),
}).strict();
export const updateBody = z.object({ firstName: nameStr.optional(), middleName: nameStr.optional(), lastName: nameStr.optional(), dateOfBirth: dateOnly.optional(), gender: gender.optional(), bloodGroup: blood.optional(), contact: contact.optional(), address: address.optional() })
  .strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const listQuery = z.object({ ...listQueryShape, status: z.enum(['active', 'withdrawn', 'transferred', 'graduated', 'archived']).optional(), classId: objectId.optional(), sectionId: objectId.optional(), academicSessionId: objectId.optional() }).strict();
export const enrollBody = enrollTarget.extend({ rollNumber: z.string().trim().max(10).optional() }).strict();
export const promoteBody = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('graduated') }).strict(),
  z.object({ outcome: z.enum(['promoted', 'repeated']), toAcademicSessionId: objectId, toClassId: objectId, toSectionId: objectId, rollNumber: z.string().trim().max(10).optional() }).strict(),
]);
export const transferBody = z.discriminatedUnion('type', [
  z.object({ type: z.literal('section_change'), toSectionId: objectId, rollNumber: z.string().trim().max(10).optional(), reason: reason.optional() }).strict(),
  z.object({ type: z.literal('school_exit'), dateOfLeaving: dateOnly, reason, tcNumber: z.string().trim().max(40).optional(), destinationSchool: z.string().trim().max(150).optional() }).strict(),
]);
export const withdrawBody = z.object({ effectiveDate: dateOnly, reason }).strict();
export const medicalBody = z.object({ note: z.string().trim().min(1).max(1000), severity: z.enum(['info', 'important', 'critical']) }).strict();
export const pickupBody = z.object({ name: z.string().trim().min(2).max(100), relationship: z.string().trim().min(2).max(40), phone, validTo: dateOnly.optional() }).strict();
export const studentLinkParams = z.object({ id: objectId, linkId: objectId }).strict();
export const pickupParams = z.object({ id: objectId, pickupId: objectId }).strict();
export const guardianListQuery = z.object({ includeRevoked: z.enum(['true', 'false']).optional() }).strict();
export { idParams };
