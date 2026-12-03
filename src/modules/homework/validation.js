import { z } from 'zod';
import { objectId, listQueryShape, idParams } from '../../shared/validation/common.js';

const dueAt = z.coerce.date().refine((d) => !Number.isNaN(d.getTime()), 'Invalid date');
const title = z.string().trim().min(3).max(150);
const description = z.string().trim().max(5000);
export const createBody = z.object({ academicSessionId: objectId, sectionId: objectId, subjectId: objectId, title, description: description.optional(), dueAt, maxMarks: z.number().min(1).max(1000).nullable().optional(), allowLate: z.boolean().optional() }).strict();
export const updateBody = z.object({ title: title.optional(), description: description.optional(), dueAt: dueAt.optional(), maxMarks: z.number().min(1).max(1000).nullable().optional(), allowLate: z.boolean().optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const listQuery = z.object({ ...listQueryShape, academicSessionId: objectId.optional(), sectionId: objectId.optional(), subjectId: objectId.optional(), status: z.enum(['draft', 'published', 'closed', 'archived']).optional(), dueBefore: dueAt.optional(), dueAfter: dueAt.optional() }).strict();
export const submissionText = z.object({ text: description.min(1) }).strict();
export const feedbackBody = z.object({ feedback: z.string().trim().min(2).max(1000), marks: z.number().min(0).max(1000).nullable().optional() }).strict();
export const feedbackParams = z.object({ id: objectId, submissionId: objectId }).strict();
export const docCategory = z.object({ category: z.enum(['resource', 'other']).default('resource') }).strict();
export { idParams };
