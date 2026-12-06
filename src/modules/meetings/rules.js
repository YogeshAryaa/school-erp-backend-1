// Pure rules for parent-teacher meetings. No database, no clock of its own: callers pass `now`.
import { zonedToUtc } from '../hr/rules.js';

export const EVENT_STATUSES = ['draft', 'published', 'closed', 'cancelled'];
export const EVENT_TRANSITIONS = { draft: ['published', 'cancelled'], published: ['closed', 'cancelled'], closed: ['published'], cancelled: [] };
export const BOOKING_STATUSES = ['booked', 'completed', 'no_show', 'cancelled'];
export const BOOKING_TRANSITIONS = { booked: ['completed', 'no_show', 'cancelled'], completed: [], no_show: [], cancelled: [] };
export const MODES = ['in_person', 'online', 'phone'];
export const MIN_SLOT = 5; export const MAX_SLOT = 60; export const MAX_SLOTS_PER_WINDOW = 48;

export const canMoveEvent = (from, to) => (EVENT_TRANSITIONS[from] ?? []).includes(to);
export const canMoveBooking = (from, to) => (BOOKING_TRANSITIONS[from] ?? []).includes(to);

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const ymd = (d) => d.toISOString().slice(0, 10);

/** Slots (UTC instants) for one availability window on one date, in the school's timezone. */
export function slotsForWindow(date, from, to, slotMinutes, tz) {
  const out = [];
  for (let t = mins(from); t + slotMinutes <= mins(to); t += slotMinutes) {
    const hh = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    out.push({ startsAt: zonedToUtc(date, hh(t), tz), endsAt: zonedToUtc(date, hh(t + slotMinutes), tz) });
  }
  return out;
}

/** Problems with a set of availability windows ({date: 'YYYY-MM-DD', from, to}) for an event. Returns [{ path, message }]. */
export function windowProblems(windows, event) {
  const problems = []; const byDate = new Map();
  windows.forEach((w, i) => {
    const at = (f) => `windows.${i}.${f}`;
    if (!HHMM.test(w.from)) problems.push({ path: at('from'), message: 'Use HH:mm (24-hour)' });
    if (!HHMM.test(w.to)) problems.push({ path: at('to'), message: 'Use HH:mm (24-hour)' });
    if (!HHMM.test(w.from) || !HHMM.test(w.to)) return;
    if (mins(w.to) <= mins(w.from)) { problems.push({ path: at('to'), message: 'End must be after start' }); return; }
    if (Math.floor((mins(w.to) - mins(w.from)) / event.slotMinutes) < 1) problems.push({ path: at('to'), message: `Window is shorter than one ${event.slotMinutes}-minute slot` });
    if (Math.floor((mins(w.to) - mins(w.from)) / event.slotMinutes) > MAX_SLOTS_PER_WINDOW) problems.push({ path: at('to'), message: `A window can hold at most ${MAX_SLOTS_PER_WINDOW} slots` });
    if (w.date < ymd(event.startDate) || w.date > ymd(event.endDate)) problems.push({ path: at('date'), message: 'Date is outside the meeting event dates' });
    if (!byDate.has(w.date)) byDate.set(w.date, []);
    for (const o of byDate.get(w.date)) if (mins(w.from) < mins(o.to) && mins(o.from) < mins(w.to)) problems.push({ path: at('from'), message: 'Windows on the same date overlap' });
    byDate.get(w.date).push(w);
  });
  return problems;
}

/** Is booking open for parents at `now`? */
export function bookingOpen(event, now) {
  if (event.status !== 'published') return { open: false, reason: `Booking is not open (event is ${event.status}).` };
  if (event.bookingOpensAt && now < event.bookingOpensAt) return { open: false, reason: 'Booking has not opened yet.' };
  if (event.bookingClosesAt && now > event.bookingClosesAt) return { open: false, reason: 'Booking has closed.' };
  return { open: true };
}
/** A parent may cancel until `cutoffHours` before the slot starts; staff are not bound by this. */
export const parentMayCancel = (slotStart, now, cutoffHours) => slotStart.getTime() - now.getTime() >= cutoffHours * 3600000;
/** Outcome / no-show can only be recorded once the slot has started. */
export const outcomeAllowed = (slotStart, now) => now >= slotStart;
export const overlaps = (a, b) => a.startsAt < b.endsAt && b.startsAt < a.endsAt;
/** Existing bookings of the same student that clash in time with a candidate slot. */
export const clashes = (existing, slot) => existing.filter((b) => overlaps(b, slot));
