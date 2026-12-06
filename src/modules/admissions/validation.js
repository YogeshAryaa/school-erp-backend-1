import { z } from 'zod';
import { dateOnly, objectId, listQueryShape, idParams, phone, nameStr, gender, relationship } from '../../shared/validation/common.js';

const guardian = z.object({ firstName: nameStr, lastName: nameStr.optional(), relationship, phone, email: z.string().trim().toLowerCase().email().max(254).optional(), isPrimary: z.boolean().optional() }).strict();
const applicant = z.object({ firstName: nameStr, lastName: nameStr, dateOfBirth: dateOnly, gender }).strict();
export const createBody = z.object({ academicSessionId: objectId, requestedClassId: objectId, applicant, guardians: z.array(guardian).min(1).max(4), previousSchool: z.string().trim().max(150).optional() }).strict();
export const updateBody = z.object({ requestedClassId: objectId.optional(), applicant: applicant.partial().strict().optional(), guardians: z.array(guardian).min(1).max(4).optional(), previousSchool: z.string().trim().max(150).optional() })
  .strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const listQuery = z.object({ ...listQueryShape, status: z.enum(['submitted', 'under_review', 'documents_requested', 'accepted', 'enrolling', 'enrolled', 'rejected', 'withdrawn']).optional(), academicSessionId: objectId.optional(), requestedClassId: objectId.optional() }).strict();
export const reasonBody = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
export const requestDocsBody = z.object({ codes: z.array(z.string().regex(/^[a-z0-9_]{2,40}$/)).min(1).max(20), message: z.string().trim().min(3).max(500) }).strict();
export const enrollBody = z.object({ sectionId: objectId, rollNumber: z.string().trim().max(10).optional(), confirmNewIdentity: z.boolean().optional() }).strict();
export { idParams };
