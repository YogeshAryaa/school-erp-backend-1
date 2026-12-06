import { z } from 'zod';
import { dateOnly, objectId, listQueryShape, idParams } from '../../shared/validation/common.js';
import { EXAM_TYPES } from './model.js';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
const name = z.string().trim().min(2).max(80);
const type = z.enum(EXAM_TYPES);
const marks = z.number().min(0).max(1000);
export const createBody = z.object({ academicSessionId: objectId, name, type, classIds: z.array(objectId).min(1).max(14), gradingSchemeId: objectId, startDate: dateOnly, endDate: dateOnly }).strict().refine((v) => v.endDate >= v.startDate, 'endDate must not be before startDate');
export const updateBody = z.object({ name: name.optional(), type: type.optional(), classIds: z.array(objectId).min(1).max(14).optional(), gradingSchemeId: objectId.optional(), startDate: dateOnly.optional(), endDate: dateOnly.optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const listQuery = z.object({ ...listQueryShape, academicSessionId: objectId.optional(), status: z.enum(['draft', 'scheduled', 'publishing', 'results_published']).optional(), type: type.optional() }).strict();
export const scheduleBody = z.object({ entries: z.array(z.object({ sectionId: objectId, subjectId: objectId, maxMarks: z.number().min(1).max(1000), passMarks: marks, examDate: dateOnly, startTime: hhmm.optional(), endTime: hhmm.optional(), roomId: objectId.optional() }).strict()
  .refine((e) => e.passMarks <= e.maxMarks, 'passMarks cannot exceed maxMarks').refine((e) => !e.startTime || !e.endTime || e.startTime < e.endTime, 'endTime must be after startTime')).min(1).max(200) }).strict();
export const subjectListQuery = z.object({ ...listQueryShape, examId: objectId.optional(), sectionId: objectId.optional(), subjectId: objectId.optional(), status: z.enum(['draft', 'submitted', 'approved']).optional() }).strict();
export const marksBody = z.object({ entries: z.array(z.object({ studentId: objectId, status: z.enum(['present', 'absent', 'exempt']), marks: marks.nullable().optional() }).strict()).min(1).max(200) }).strict();
export const reviewBody = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approve'), note: z.string().trim().max(300).optional() }).strict(),
  z.object({ decision: z.literal('return'), note: z.string().trim().min(3).max(300) }).strict(),
]);
export const remarkBody = z.object({ studentId: objectId, teacherRemark: z.string().trim().max(300).optional(), principalRemark: z.string().trim().max(300).optional() }).strict().refine((v) => v.teacherRemark !== undefined || v.principalRemark !== undefined, 'Provide a remark');
export const resultListQuery = z.object({ ...listQueryShape, examId: objectId, sectionId: objectId.optional(), studentId: objectId.optional() }).strict();
export const correctionBody = z.object({ subjectId: objectId, status: z.enum(['present', 'absent', 'exempt']), marks: marks.nullable().optional(), reason: z.string().trim().min(5).max(300) }).strict();
export const decisionBody = z.object({ note: z.string().trim().max(300).optional() }).strict();
export const correctionParams = z.object({ id: objectId, correctionId: objectId }).strict();
export const reportCardQuery = z.object({ examId: objectId, studentId: objectId }).strict();
export { idParams };
