import { z } from 'zod';
import { objectId, listQueryShape, idParams } from '../../shared/validation/common.js';
import { APAAR_STATUSES, SOCIAL_CATEGORIES, RELIGIONS, CWSN_TYPES, SUBMISSION_STATUSES, CONSENT_MODES } from './rules.js';

export { idParams };
const idText = z.string().trim().max(20);
export const recordPatch = z.object({
  socialCategory: z.enum(SOCIAL_CATEGORIES).optional(), religion: z.enum(RELIGIONS).optional(), motherTongue: z.string().trim().min(1).max(40).optional(),
  isBpl: z.boolean().optional(), isEws: z.boolean().optional(), isMinority: z.boolean().optional(),
  cwsn: z.object({ is: z.boolean(), types: z.array(z.enum(CWSN_TYPES)).max(21).optional() }).strict().optional(),
  apaar: z.object({ id: idText.optional(), status: z.enum(APAAR_STATUSES).optional(), note: z.string().trim().max(300).optional() }).strict().optional(),
  pen: z.object({ number: idText }).strict().optional(),
}).strict().refine((b) => Object.keys(b).length > 0, 'Nothing to update');

export const recordList = z.object({ ...listQueryShape, classId: objectId.optional(), sectionId: objectId.optional(), apaarStatus: z.enum(APAAR_STATUSES).optional() }).strict();
export const consentBody = z.object({ status: z.enum(['granted', 'withdrawn']), guardianId: objectId.optional(), givenByName: z.string().trim().min(2).max(100), relationship: z.string().trim().max(30).optional(), mode: z.enum(CONSENT_MODES), note: z.string().trim().max(300).optional() }).strict();
export const validationQuery = z.object({ classId: objectId.optional(), sectionId: objectId.optional(), severity: z.enum(['error', 'warning']).optional(), page: z.string().regex(/^\d{1,4}$/).optional(), limit: z.string().regex(/^\d{1,3}$/).optional() }).strict();
export const exportQuery = z.object({ format: z.enum(['csv', 'xlsx']).default('csv'), classId: objectId.optional(), sectionId: objectId.optional(), onlyReady: z.enum(['true']).optional() }).strict();

const idRow = z.object({ admissionNumber: z.string().trim().min(1).max(40), apaarId: idText.optional(), penNumber: idText.optional() }).strict();
export const idImportBody = z.object({ rows: z.array(idRow).min(1).max(2000) }).strict();

export const submissionBody = z.object({ academicSessionId: objectId, title: z.string().trim().max(100).optional() }).strict();
export const submissionList = z.object({ ...listQueryShape, status: z.enum(SUBMISSION_STATUSES).optional(), academicSessionId: objectId.optional() }).strict();
export const submitBody = z.object({ referenceNo: z.string().trim().min(3).max(60) }).strict();
export const outcomeBody = z.object({ outcome: z.enum(['accepted', 'rejected']), note: z.string().trim().max(500).optional() }).strict()
  .refine((b) => b.outcome === 'accepted' || (b.note && b.note.length >= 5), { message: 'Say why it was rejected', path: ['note'] });
