import { z } from 'zod';
import { dateOnly, objectId, listQueryShape, idParams } from '../../shared/validation/common.js';
import { EVENT_STATUSES, BOOKING_STATUSES, MODES, MIN_SLOT, MAX_SLOT } from './rules.js';

export { idParams };
const reason = z.string().trim().min(5).max(500);
const dt = z.string().datetime({ offset: true }).transform((s) => new Date(s));
const shape = {
  title: z.string().trim().min(3).max(120), description: z.string().trim().max(1000).optional(), academicSessionId: objectId.optional(), classIds: z.array(objectId).max(50).optional(),
  startDate: dateOnly, endDate: dateOnly, slotMinutes: z.number().int().min(MIN_SLOT).max(MAX_SLOT), mode: z.enum(MODES).optional(), location: z.string().trim().max(120).optional(), meetingLink: z.string().trim().url().max(300).optional(),
  bookingOpensAt: dt.optional(), bookingClosesAt: dt.optional(), maxBookingsPerStudent: z.number().int().min(1).max(20).optional(), cancelCutoffHours: z.number().int().min(0).max(168).optional(),
};
const datesOk = (b) => (!b.startDate || !b.endDate || b.endDate >= b.startDate);
const bookingWindowOk = (b) => !b.bookingOpensAt || !b.bookingClosesAt || b.bookingClosesAt > b.bookingOpensAt;
export const eventBody = z.object(shape).strict().refine(datesOk, { message: 'endDate cannot be before startDate', path: ['endDate'] }).refine(bookingWindowOk, { message: 'bookingClosesAt must be after bookingOpensAt', path: ['bookingClosesAt'] });
export const eventPatch = z.object(Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, v.optional()]))).strict().refine((b) => Object.keys(b).length > 0, 'Nothing to update').refine(datesOk, { message: 'endDate cannot be before startDate', path: ['endDate'] });
export const eventList = z.object({ ...listQueryShape, status: z.enum(EVENT_STATUSES).optional() }).strict();
export const reasonBody = z.object({ reason }).strict();

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm');
export const availabilityBody = z.object({ staffId: objectId.optional(), windows: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'), from: hhmm, to: hhmm }).strict()).max(60) }).strict();
export const slotList = z.object({ staffId: objectId.optional(), status: z.enum(['open', 'booked']).optional() }).strict();

export const bookingList = z.object({ ...listQueryShape, eventId: objectId.optional(), staffId: objectId.optional(), studentId: objectId.optional(), status: z.enum(BOOKING_STATUSES).optional(), upcoming: z.enum(['true']).optional() }).strict();
export const onBehalfBody = z.object({ studentId: objectId, slotId: objectId, topic: z.string().trim().max(300).optional() }).strict();
export const outcomeBody = z.object({ summary: z.string().trim().min(3).max(2000), actionItems: z.array(z.object({ text: z.string().trim().min(1).max(300), owner: z.enum(['parent', 'teacher', 'school']) }).strict()).max(10).optional() }).strict();

// ---- parent portal
export const portalBookBody = z.object({ slotId: objectId, topic: z.string().trim().max(300).optional() }).strict();
export const portalEventParams = z.object({ id: objectId, eventId: objectId }).strict();
export const portalBookingParams = z.object({ id: objectId, bookingId: objectId }).strict();
export const portalCancelBody = z.object({ reason: z.string().trim().max(500).optional() }).strict();
