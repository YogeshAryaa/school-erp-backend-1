import { z } from 'zod';
import { dateOnly, objectId, listQueryShape, idParams } from '../../shared/validation/common.js';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24h)');
const code = z.string().trim().regex(/^[A-Za-z0-9_-]{2,20}$/, 'Letters, digits, - and _ (2-20)');
export const shiftBody = z.object({ name: z.string().trim().min(2).max(60), code, startTime: hhmm, endTime: hhmm, breakMinutes: z.number().int().min(0).max(240).optional() }).strict().refine((v) => v.startTime !== v.endTime, 'A shift cannot start and end at the same time');
export const shiftUpdate = z.object({ name: z.string().trim().min(2).max(60).optional(), startTime: hhmm.optional(), endTime: hhmm.optional(), breakMinutes: z.number().int().min(0).max(240).optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');

const range = (v) => (v.to - v.from) / 86400000 <= 92;
export const rosterBody = z.object({ staffIds: z.array(objectId).min(1).max(200), shiftId: objectId, from: dateOnly, to: dateOnly, skipNonWorkingDays: z.boolean().default(true), locationId: objectId.optional() }).strict()
  .refine((v) => v.to >= v.from, 'to must not be before from').refine(range, 'A roster batch cannot span more than 92 days');
export const rosterList = z.object({ ...listQueryShape, staffId: objectId.optional(), shiftId: objectId.optional(), from: dateOnly.optional(), to: dateOnly.optional(), status: z.enum(['scheduled', 'covered', 'cancelled']).optional() }).strict();
export const substituteBody = z.object({ substituteStaffId: objectId, reason: z.string().trim().min(3).max(300) }).strict();

const at = z.coerce.date();
export const checkBody = z.object({ staffId: objectId.optional(), at: at.optional() }).strict();
export const attendanceList = z.object({ ...listQueryShape, staffId: objectId.optional(), from: dateOnly.optional(), to: dateOnly.optional(), status: z.enum(['present', 'late', 'half_day', 'absent', 'on_leave']).optional() }).strict();
export const mineQuery = z.object({ from: dateOnly.optional(), to: dateOnly.optional() }).strict();
export const correctionBody = z.object({ checkInAt: at.optional(), checkOutAt: at.optional(), status: z.enum(['present', 'late', 'half_day', 'absent', 'on_leave']).optional(), reason: z.string().trim().min(5).max(300) }).strict()
  .refine((v) => v.checkInAt || v.checkOutAt || v.status, 'Provide at least one change');
export const summaryQuery = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM'), staffId: objectId.optional() }).strict();

export const leaveTypeBody = z.object({ code, name: z.string().trim().min(2).max(60), paid: z.boolean().optional(), annualAllowanceDays: z.number().min(0).max(366).multipleOf(0.5).nullable().optional(), halfDayAllowed: z.boolean().optional() }).strict();
export const leaveTypeUpdate = z.object({ name: z.string().trim().min(2).max(60).optional(), paid: z.boolean().optional(), annualAllowanceDays: z.number().min(0).max(366).multipleOf(0.5).nullable().optional(), halfDayAllowed: z.boolean().optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const leaveRequestBody = z.object({ staffId: objectId.optional(), leaveTypeId: objectId, startDate: dateOnly, endDate: dateOnly, halfDay: z.enum(['none', 'first', 'second']).default('none'), reason: z.string().trim().max(500).optional() }).strict()
  .refine((v) => v.endDate >= v.startDate, 'endDate must not be before startDate').refine((v) => (v.endDate - v.startDate) / 86400000 <= 60, 'A leave request cannot exceed 60 days');
export const leaveList = z.object({ ...listQueryShape, staffId: objectId.optional(), status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional(), from: dateOnly.optional(), to: dateOnly.optional() }).strict();
export const decisionBody = z.object({ note: z.string().trim().min(3).max(300).optional() }).strict();
export const balanceQuery = z.object({ staffId: objectId.optional(), year: z.string().regex(/^\d{4}$/).optional() }).strict();
export const adjustBody = z.object({ staffId: objectId, leaveTypeId: objectId, year: z.number().int().min(2020).max(2100), halfDays: z.number().int().min(-732).max(732).refine((n) => n !== 0, 'Must not be zero'), reason: z.string().trim().min(5).max(300) }).strict();
export { idParams };
