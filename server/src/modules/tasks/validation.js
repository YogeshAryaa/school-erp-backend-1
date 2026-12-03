import { z } from 'zod';
import { dateOnly, objectId, listQueryShape, idParams } from '../../shared/validation/common.js';
import { CATEGORIES, PRIORITIES } from './model.js';

const category = z.enum(CATEGORIES); const priority = z.enum(PRIORITIES);
const title = z.string().trim().min(3).max(150); const text = z.string().trim().max(2000);
const dueAt = z.coerce.date().refine((d) => !Number.isNaN(d.getTime()), 'Invalid date');
const checklist = z.array(z.object({ label: z.string().trim().min(2).max(150), required: z.boolean().default(true) }).strict()).max(30);
const note = z.string().trim().min(3).max(1000);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24h)');

export const templateBody = z.object({ name: z.string().trim().min(3).max(100), category, description: text.optional(), checklist: checklist.optional(), defaultPriority: priority.optional(), estimatedMinutes: z.number().int().min(1).max(1440).optional(), requiresVerification: z.boolean().optional(), evidenceRequired: z.boolean().optional() }).strict();
export const templateUpdate = z.object({ name: z.string().trim().min(3).max(100).optional(), description: text.optional(), checklist: checklist.optional(), defaultPriority: priority.optional(), estimatedMinutes: z.number().int().min(1).max(1440).optional(), requiresVerification: z.boolean().optional(), evidenceRequired: z.boolean().optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const templateList = z.object({ ...listQueryShape, category: category.optional(), status: z.enum(['active', 'archived']).optional() }).strict();

const assignee = (v) => !(v.assigneeStaffId && v.assigneeDepartmentId);
export const createBody = z.object({ templateId: objectId.optional(), title: title.optional(), description: text.optional(), category: category.optional(), priority: priority.optional(), locationId: objectId.optional(), assigneeStaffId: objectId.optional(), assigneeDepartmentId: objectId.optional(), dueAt, requiresVerification: z.boolean().optional(), evidenceRequired: z.boolean().optional(), checklist: checklist.optional() }).strict()
  .refine(assignee, 'Assign to a person OR a department pool, not both').refine((v) => v.templateId || (v.title && v.category), 'Provide a template, or a title and category');
export const reportBody = z.object({ title, description: text.optional(), category: z.enum(['housekeeping', 'maintenance', 'hygiene', 'general']), locationId: objectId.optional(), priority: z.enum(['low', 'normal', 'high']).optional() }).strict();
export const assignBody = z.object({ assigneeStaffId: objectId.optional(), assigneeDepartmentId: objectId.optional(), note: note.optional() }).strict().refine((v) => Boolean(v.assigneeStaffId) !== Boolean(v.assigneeDepartmentId), 'Provide exactly one of assigneeStaffId or assigneeDepartmentId');
export const listQuery = z.object({ ...listQueryShape, status: z.enum(['open', 'in_progress', 'paused', 'completed', 'verified', 'cancelled']).optional(), priority: priority.optional(), category: category.optional(), assigneeStaffId: objectId.optional(), locationId: objectId.optional(), overdue: z.enum(['true']).optional(), dueBefore: dueAt.optional(), dueAfter: dueAt.optional() }).strict();
export const pauseBody = z.object({ note: note.optional() }).strict();
export const checklistBody = z.object({ items: z.array(z.object({ index: z.number().int().min(0).max(29), done: z.boolean() }).strict()).min(1).max(30) }).strict();
export const completeBody = z.object({ notes: z.string().trim().max(1000).optional() }).strict();
export const verifyBody = z.discriminatedUnion('result', [z.object({ result: z.literal('pass'), notes: z.string().trim().max(1000).optional() }).strict(), z.object({ result: z.literal('fail'), notes: note }).strict()]);
export const cancelBody = z.object({ reason: note }).strict();
export const docParams = z.object({ id: objectId, docId: objectId }).strict();

const recurrence = z.object({ freq: z.enum(['daily', 'weekly', 'monthly']), interval: z.number().int().min(1).max(12).default(1), weekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]), dayOfMonth: z.number().int().min(1).max(31).optional(), timeOfDay: hhmm }).strict()
  .refine((r) => r.freq !== 'weekly' || r.weekdays.length > 0, 'Choose at least one weekday').refine((r) => r.freq !== 'monthly' || r.dayOfMonth, 'Choose a day of the month');
export const scheduleBody = z.object({ templateId: objectId.optional(), title: title.optional(), description: text.optional(), category: category.optional(), priority: priority.optional(), locationId: objectId.optional(), assigneeStaffId: objectId.optional(), assigneeDepartmentId: objectId.optional(), recurrence, startDate: dateOnly, endDate: dateOnly.optional(), skipNonWorkingDays: z.boolean().optional(), requiresVerification: z.boolean().optional(), evidenceRequired: z.boolean().optional() }).strict()
  .refine((v) => Boolean(v.assigneeStaffId) !== Boolean(v.assigneeDepartmentId), 'Provide exactly one of assigneeStaffId or assigneeDepartmentId').refine((v) => v.templateId || (v.title && v.category), 'Provide a template, or a title and category').refine((v) => !v.endDate || v.endDate >= v.startDate, 'endDate must not be before startDate');
export { idParams };
