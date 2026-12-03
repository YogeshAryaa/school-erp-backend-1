import { z } from 'zod';
import { dateOnly, objectId, listQueryShape, idParams } from '../../shared/validation/common.js';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24h)');
export const periodBody = z.object({ name: z.string().trim().min(1).max(40), order: z.number().int().min(1).max(20), startTime: hhmm, endTime: hhmm, isBreak: z.boolean().optional() }).strict()
  .refine((v) => v.startTime < v.endTime, 'endTime must be after startTime');
export const periodUpdate = z.object({ name: z.string().trim().min(1).max(40).optional(), startTime: hhmm.optional(), endTime: hhmm.optional(), isBreak: z.boolean().optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const createBody = z.object({ academicSessionId: objectId, sectionId: objectId, effectiveFrom: dateOnly }).strict();
const entry = z.object({ dayOfWeek: z.number().int().min(0).max(6), periodId: objectId, subjectId: objectId, teacherStaffId: objectId, roomId: objectId.nullable().optional() }).strict();
export const entriesBody = z.object({ entries: z.array(entry).max(100) }).strict();
export const listQuery = z.object({ ...listQueryShape, academicSessionId: objectId.optional(), sectionId: objectId.optional(), status: z.enum(['draft', 'published']).optional(), effectiveOn: dateOnly.optional() }).strict();
export const validateBody = z.object({ timetableId: objectId }).strict();
export const publishBody = z.object({ effectiveFrom: dateOnly.optional() }).strict();
export const mineQuery = z.object({ date: dateOnly.optional() }).strict();
export { idParams };
