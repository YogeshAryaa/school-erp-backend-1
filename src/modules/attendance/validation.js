import { z } from 'zod';
import { dateOnly, objectId, listQueryShape, idParams } from '../../shared/validation/common.js';
import { ATTENDANCE_STATUSES } from './model.js';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
const status = z.enum(ATTENDANCE_STATUSES);
export const sessionBody = z.object({ sectionId: objectId, date: dateOnly.optional() }).strict();
export const markBody = z.object({ records: z.array(z.object({ studentId: objectId, status, arrivalTime: hhmm.optional(), remarks: z.string().trim().max(200).optional() }).strict()).min(1).max(200) }).strict();
export const correctionBody = z.object({ status, arrivalTime: hhmm.optional(), remarks: z.string().trim().max(200).optional(), reason: z.string().trim().min(5).max(300) }).strict();
export const listQuery = z.object({ ...listQueryShape, sectionId: objectId.optional(), status: z.enum(['draft', 'submitted', 'locked']).optional(), from: dateOnly.optional(), to: dateOnly.optional() }).strict();
export const reportQuery = z.object({ studentId: objectId.optional(), sectionId: objectId.optional(), from: dateOnly, to: dateOnly }).strict()
  .refine((v) => Boolean(v.studentId) !== Boolean(v.sectionId), 'Provide exactly one of studentId or sectionId')
  .refine((v) => v.to >= v.from, 'to must not be before from')
  .refine((v) => (v.to - v.from) / 86400000 <= 366, 'Range cannot exceed 366 days');
export { idParams };
