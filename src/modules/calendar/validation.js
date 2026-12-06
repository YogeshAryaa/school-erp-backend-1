import { z } from 'zod';
import { dateOnly, objectId, listQueryShape, idParams } from '../../shared/validation/common.js';

const type = z.enum(['holiday', 'vacation', 'working_day', 'event', 'exam_period']);
const title = z.string().trim().min(2).max(120);
const ordered = (v) => !v.startDate || !v.endDate || v.endDate >= v.startDate;
export const createBody = z.object({ academicSessionId: objectId, type, title, startDate: dateOnly, endDate: dateOnly }).strict().refine(ordered, 'endDate must not be before startDate');
export const updateBody = z.object({ type: type.optional(), title: title.optional(), startDate: dateOnly.optional(), endDate: dateOnly.optional() }).strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field').refine(ordered, 'endDate must not be before startDate');
export const listQuery = z.object({ ...listQueryShape, academicSessionId: objectId.optional(), type: type.optional(), status: z.enum(['active', 'archived']).optional() }).strict();
export const workingDaysQuery = z.object({ academicSessionId: objectId, from: dateOnly.optional(), to: dateOnly.optional() }).strict();
export { idParams };
