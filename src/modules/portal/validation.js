import { z } from 'zod';
import { dateOnly, objectId, idParams } from '../../shared/validation/common.js';

export const provisionBody = z.object({ kind: z.enum(['guardian', 'student']), targetId: objectId, email: z.string().trim().toLowerCase().email().max(254) }).strict();
export const revokeBody = z.object({ kind: z.enum(['guardian', 'student']), targetId: objectId }).strict();
export const attendanceQuery = z.object({ from: dateOnly.optional(), to: dateOnly.optional() }).strict();
export const childParams = idParams;
export const childHomework = z.object({ id: objectId, homeworkId: objectId }).strict();
export const childHomeworkDoc = z.object({ id: objectId, homeworkId: objectId, docId: objectId }).strict();
export const childPayment = z.object({ id: objectId, paymentId: objectId }).strict();
export const childExam = z.object({ id: objectId, examId: objectId }).strict();
export const childCert = z.object({ id: objectId, certId: objectId }).strict();
export const examParams = z.object({ examId: objectId }).strict();
export const hwParams = z.object({ homeworkId: objectId }).strict();
export const hwDocParams = z.object({ homeworkId: objectId, docId: objectId }).strict();
export const fileCategory = z.object({}).strict();

export const hwSubmissionBody = z.object({ text: z.string().trim().min(1).max(5000) }).strict();
export { portalCertRequest } from '../casework/validation.js';
