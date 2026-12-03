import mongoose from 'mongoose';
import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { SchoolClass } from '../classes/model.js';
import { Staff } from '../staff/model.js';
import { Student } from '../students/model.js';
import { SubjectAssignment, ClassTeacherAssignment } from '../academics/model.js';
import { ownStaffId } from '../academics/teacherScope.js';
import { notifyUsers, notifyStudentsAudience } from '../notifications/service.js';
import { userIdsForStudents, userIdsForClasses, userIdsForAllStudents } from '../notifications/recipients.js';
import { MeetingEvent, MeetingSlot, MeetingBooking } from './model.js';
import * as R from './rules.js';

const bad = (path, message) => AppError.validation([{ location: 'body', path, message }]);
const stamp = (status, by, note) => ({ status, by, at: new Date(), ...(note && { note }) });
const ymd = (d) => d.toISOString().slice(0, 10);
const oid = (id) => new mongoose.Types.ObjectId(String(id));

// ====================================================================== events
async function checkEventRefs(schoolId, body) {
  if (body.classIds?.length && await SchoolClass.countDocuments({ schoolId, _id: { $in: body.classIds } }) !== new Set(body.classIds.map(String)).size) throw bad('classIds', 'A class does not exist in this school');
}
export async function createEvent(schoolId, actorId, body, ctx) {
  await checkEventRefs(schoolId, body);
  const e = await MeetingEvent.create({ ...body, schoolId, createdBy: actorId, history: [stamp('draft', actorId)] });
  await recordAudit(ctx, { schoolId, actorId, action: 'meetings.event.create', resourceType: 'meeting_event', resourceId: e._id, changes: { title: e.title } });
  return { data: { event: e.toObject() } };
}
export async function updateEvent(schoolId, actorId, id, body, ctx) {
  const e = await getOr404(MeetingEvent, schoolId, id, 'Meeting event');
  if (['closed', 'cancelled'].includes(e.status)) throw AppError.conflict(`A ${e.status} event cannot be edited.`, 'INVALID_STATE_TRANSITION');
  await checkEventRefs(schoolId, body);
  const structural = ['startDate', 'endDate', 'slotMinutes'].some((k) => body[k] !== undefined && String(body[k]) !== String(e[k]));
  if (structural && (e.status !== 'draft' || await MeetingSlot.exists({ schoolId, eventId: id }))) throw AppError.conflict('Dates and slot length cannot change once slots exist. Cancel the event and create a new one.', 'EVENT_HAS_SLOTS');
  const next = { startDate: body.startDate ?? e.startDate, endDate: body.endDate ?? e.endDate, bookingOpensAt: body.bookingOpensAt ?? e.bookingOpensAt, bookingClosesAt: body.bookingClosesAt ?? e.bookingClosesAt };
  if (next.endDate < next.startDate) throw bad('endDate', 'endDate cannot be before startDate');
  if (next.bookingOpensAt && next.bookingClosesAt && next.bookingClosesAt <= next.bookingOpensAt) throw bad('bookingClosesAt', 'bookingClosesAt must be after bookingOpensAt');
  Object.assign(e, body); await e.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'meetings.event.update', resourceType: 'meeting_event', resourceId: id, changes: { fields: Object.keys(body) } });
  return { data: { event: e.toObject() } };
}
export async function listEvents(schoolId, q) {
  const { items, meta } = await listScoped(MeetingEvent, schoolId, q, { filterFields: ['status'], searchFields: ['title'], sortFields: ['startDate', 'createdAt'], defaultSort: '-startDate' });
  return { data: { events: items }, meta };
}
export async function getEvent(schoolId, id) {
  const e = await MeetingEvent.findOne({ _id: id, schoolId }).lean(); if (!e) throw AppError.notFound('Meeting event not found.');
  const [slots, bookings] = await Promise.all([
    MeetingSlot.aggregate([{ $match: { schoolId: oid(schoolId), eventId: e._id } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    MeetingBooking.aggregate([{ $match: { schoolId: oid(schoolId), eventId: e._id } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
  ]);
  const by = (rows) => Object.fromEntries(rows.map((r) => [r._id, r.n]));
  return { data: { event: e, stats: { slots: by(slots), bookings: by(bookings) } } };
}
async function audienceUserIds(schoolId, e) {
  return e.classIds?.length ? userIdsForClasses(schoolId, e.classIds, { students: false, parents: true }) : userIdsForAllStudents(schoolId, { students: false, parents: true });
}
async function moveEvent(schoolId, id, to, actorId, ctx, action, { note, filter } = {}) {
  const from = Object.entries(R.EVENT_TRANSITIONS).filter(([, t]) => t.includes(to)).map(([f]) => f);
  const upd = await MeetingEvent.findOneAndUpdate({ _id: id, schoolId, status: { $in: from }, ...filter }, { $set: { status: to }, $push: { history: stamp(to, actorId, note) } }, { new: true });
  if (!upd) { const e = await MeetingEvent.findOne({ _id: id, schoolId }).select('status').lean(); if (!e) throw AppError.notFound('Meeting event not found.'); throw AppError.conflict(`A ${e.status} event cannot become ${to}.`, 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action, resourceType: 'meeting_event', resourceId: id, reason: note, changes: { to } });
  return upd;
}
export async function publishEvent(schoolId, actorId, id, ctx) {
  if (!(await MeetingSlot.exists({ schoolId, eventId: id }))) throw AppError.conflict('Add teacher availability before publishing, so there is something to book.', 'NO_SLOTS');
  const e = await moveEvent(schoolId, id, 'published', actorId, ctx, 'meetings.event.publish');
  const userIds = await audienceUserIds(schoolId, e);
  await notifyUsers({ schoolId, userIds, templateKey: 'ptm_published', vars: { title: e.title }, dedupeKey: `ptm:${e._id}:published`, data: { eventId: e._id } });
  return { data: { event: e.toObject(), notified: userIds.length } };
}
export async function closeEvent(schoolId, actorId, id, ctx) { return { data: { event: (await moveEvent(schoolId, id, 'closed', actorId, ctx, 'meetings.event.close')).toObject() } }; }
export async function cancelEvent(schoolId, actorId, id, { reason }, ctx) {
  const e = await moveEvent(schoolId, id, 'cancelled', actorId, ctx, 'meetings.event.cancel', { note: reason });
  const live = await MeetingBooking.find({ schoolId, eventId: id, status: 'booked' }).select('_id studentId staffId').lean();
  if (live.length) await MeetingBooking.updateMany({ schoolId, eventId: id, status: 'booked' }, { $set: { status: 'cancelled', cancelledBy: actorId, cancelReason: `Event cancelled: ${reason}`, cancelledAt: new Date() }, $push: { history: stamp('cancelled', actorId, 'event cancelled') } });
  await MeetingSlot.deleteMany({ schoolId, eventId: id });
  if (live.length) {
    await notifyStudentsAudience({ schoolId, studentIds: [...new Set(live.map((b) => b.studentId))], templateKey: 'ptm_cancelled', vars: { title: e.title }, dedupeKey: `ptm:${id}:event-cancelled`, data: { eventId: id }, students: false });
    const staff = await Staff.find({ schoolId, _id: { $in: [...new Set(live.map((b) => b.staffId))] }, userId: { $type: 'objectId' } }).select('userId').lean();
    await notifyUsers({ schoolId, userIds: staff.map((s) => s.userId), templateKey: 'ptm_cancelled', vars: { title: e.title }, dedupeKey: `ptm:${id}:event-cancelled`, data: { eventId: id } });
  }
  return { data: { event: e.toObject(), cancelledBookings: live.length } };
}

// ====================================================================== availability and slots
/**
 * Replaces a teacher's availability for an event. New slots are inserted idempotently (unique index); open slots outside the new
 * windows are removed; slots that are already booked are never touched, so a booking can't be orphaned by editing availability.
 */
export async function setAvailability(schoolId, actorId, canManageAll, eventId, { staffId: bodyStaffId, windows }, ctx) {
  const event = await getOr404(MeetingEvent, schoolId, eventId, 'Meeting event');
  if (!['draft', 'published'].includes(event.status)) throw AppError.conflict(`Availability cannot change on a ${event.status} event.`, 'INVALID_STATE_TRANSITION');
  const own = await ownStaffId(schoolId, actorId);
  const staffId = bodyStaffId ?? own;
  if (!staffId) throw AppError.forbidden('Your login is not linked to a staff record.', 'NO_STAFF_RECORD');
  if (String(staffId) !== String(own) && !canManageAll) throw AppError.forbidden('You can only set your own availability.', 'NOT_OWN_AVAILABILITY');
  const staff = await Staff.findOne({ _id: staffId, schoolId, status: 'active' }).select('_id').lean();
  if (!staff) throw bad('staffId', 'Staff member does not exist or is not active');
  const problems = R.windowProblems(windows, event); if (problems.length) throw AppError.validation(problems.map((p) => ({ location: 'body', ...p })));
  const tz = await getSchoolTimezone(schoolId); const wanted = new Map();
  for (const w of windows) for (const s of R.slotsForWindow(w.date, w.from, w.to, event.slotMinutes, tz)) wanted.set(s.startsAt.getTime(), s);
  const existing = await MeetingSlot.find({ schoolId, eventId, staffId }).select('startsAt status').lean();
  const have = new Set(existing.map((s) => s.startsAt.getTime()));
  const toAdd = [...wanted.values()].filter((s) => !have.has(s.startsAt.getTime()));
  const toRemove = existing.filter((s) => s.status === 'open' && !wanted.has(s.startsAt.getTime())).map((s) => s._id);
  if (toAdd.length) await MeetingSlot.bulkWrite(toAdd.map((s) => ({ updateOne: { filter: { schoolId, eventId, staffId, startsAt: s.startsAt }, update: { $setOnInsert: { endsAt: s.endsAt, status: 'open', bookingId: null } }, upsert: true } })), { ordered: false });
  if (toRemove.length) await MeetingSlot.deleteMany({ _id: { $in: toRemove }, schoolId, eventId, status: 'open' });
  const keptBooked = existing.filter((s) => s.status === 'booked' && !wanted.has(s.startsAt.getTime())).length;
  await recordAudit(ctx, { schoolId, actorId, action: 'meetings.availability.set', resourceType: 'meeting_event', resourceId: eventId, changes: { staffId, added: toAdd.length, removed: toRemove.length } });
  return { data: { added: toAdd.length, removed: toRemove.length, keptBookedOutsideWindows: keptBooked, totalSlots: await MeetingSlot.countDocuments({ schoolId, eventId, staffId }) } };
}
export async function listSlots(schoolId, eventId, q) {
  await getOr404(MeetingEvent, schoolId, eventId, 'Meeting event');
  const slots = await MeetingSlot.find({ schoolId, eventId, ...(q.staffId && { staffId: q.staffId }), ...(q.status && { status: q.status }) }).sort({ startsAt: 1 }).limit(2000).lean();
  const staff = await Staff.find({ schoolId, _id: { $in: [...new Set(slots.map((s) => String(s.staffId)))] } }).select('firstName lastName').lean();
  const names = new Map(staff.map((s) => [String(s._id), `${s.firstName} ${s.lastName}`]));
  return { data: { slots: slots.map((s) => ({ ...s, staffName: names.get(String(s.staffId)) })) } };
}

// ====================================================================== bookings (shared core)
/** Teachers responsible for a student: the class teacher and the subject teachers of the student's current section. */
export async function teachersOfStudent(schoolId, student) {
  const sectionId = student.current?.sectionId; if (!sectionId) return [];
  const [subj, cls] = await Promise.all([
    SubjectAssignment.find({ schoolId, sectionId, status: 'active' }).select('teacherStaffId').lean(),
    ClassTeacherAssignment.find({ schoolId, sectionId, status: 'active' }).select('staffId').lean(),
  ]);
  const ids = [...new Set([...subj.map((a) => String(a.teacherStaffId)), ...cls.map((a) => String(a.staffId))])];
  const staff = await Staff.find({ schoolId, _id: { $in: ids }, status: 'active' }).select('firstName lastName').lean();
  const classTeachers = new Set(cls.map((a) => String(a.staffId)));
  return staff.map((s) => ({ staffId: s._id, name: `${s.firstName} ${s.lastName}`, isClassTeacher: classTeachers.has(String(s._id)) }));
}
const eventCoversStudent = (event, student) => !event.classIds?.length || event.classIds.some((c) => String(c) === String(student.current?.classId));

/** The one place a booking is made. Claims the slot atomically, then writes the booking; the claim is released if the booking can't be written. */
async function book(schoolId, actorId, { eventId, slotId, studentId, topic, onBehalf }, ctx, now = new Date()) {
  const [event, slot, student] = await Promise.all([MeetingEvent.findOne({ _id: eventId, schoolId }).lean(), MeetingSlot.findOne({ _id: slotId, schoolId, eventId }).lean(), Student.findOne({ _id: studentId, schoolId, status: 'active' }).select('current firstName lastName').lean()]);
  if (!event) throw AppError.notFound('Meeting event not found.');
  if (!slot) throw AppError.notFound('Slot not found for this event.');
  if (!student) throw AppError.notFound('Student not found.');
  const open = R.bookingOpen(event, now); if (!open.open && !onBehalf) throw AppError.conflict(open.reason, 'BOOKING_CLOSED');
  if (onBehalf && event.status !== 'published') throw AppError.conflict(`The event is ${event.status}.`, 'BOOKING_CLOSED');
  if (!eventCoversStudent(event, student)) throw AppError.forbidden('This meeting is not open to your child\'s class.', 'NOT_IN_AUDIENCE');
  if (slot.startsAt <= now) throw AppError.conflict('That time has already passed.', 'SLOT_IN_PAST');
  const teachers = await teachersOfStudent(schoolId, student);
  if (!teachers.some((t) => String(t.staffId) === String(slot.staffId))) throw AppError.forbidden('That teacher does not teach this student.', 'TEACHER_NOT_ASSIGNED');
  const mine = await MeetingBooking.find({ schoolId, eventId, studentId, status: 'booked' }).select('startsAt endsAt staffId').lean();
  if (mine.length >= event.maxBookingsPerStudent) throw AppError.conflict(`At most ${event.maxBookingsPerStudent} meetings can be booked for one student in this event.`, 'BOOKING_LIMIT');
  if (mine.some((b) => String(b.staffId) === String(slot.staffId))) throw AppError.conflict('A meeting with this teacher is already booked. Cancel it first to choose another time.', 'ALREADY_BOOKED_WITH_TEACHER');
  if (R.clashes(mine, slot).length) throw AppError.conflict('This overlaps another meeting already booked for this student.', 'TIME_CLASH');
  const bookingId = new mongoose.Types.ObjectId();
  const claimed = await MeetingSlot.findOneAndUpdate({ _id: slotId, schoolId, eventId, status: 'open', startsAt: { $gt: now } }, { $set: { status: 'booked', bookingId } }, { new: true });
  if (!claimed) throw AppError.conflict('Someone just booked that slot. Please pick another.', 'SLOT_TAKEN');
  let b;
  try { b = await MeetingBooking.create({ _id: bookingId, schoolId, eventId, slotId, staffId: slot.staffId, studentId, startsAt: slot.startsAt, endsAt: slot.endsAt, bookedBy: actorId, onBehalf: Boolean(onBehalf), topic, history: [stamp('booked', actorId)] }); }
  catch (err) {
    await MeetingSlot.updateOne({ _id: slotId, schoolId, bookingId }, { $set: { status: 'open', bookingId: null } });
    if (err?.code === 11000) throw AppError.conflict('A meeting with this teacher is already booked.', 'ALREADY_BOOKED_WITH_TEACHER');
    throw err;
  }
  await recordAudit(ctx, { schoolId, actorId, action: 'meetings.booking.create', resourceType: 'meeting_booking', resourceId: b._id, changes: { eventId, staffId: slot.staffId, studentId, startsAt: slot.startsAt, onBehalf: Boolean(onBehalf) } });
  const staff = await Staff.findOne({ _id: slot.staffId, schoolId }).select('userId').lean();
  if (staff?.userId) await notifyUsers({ schoolId, userIds: [staff.userId], templateKey: 'ptm_booked', vars: { title: event.title }, dedupeKey: `ptm:${b._id}:booked:teacher`, data: { bookingId: b._id, eventId } });
  if (onBehalf) await notifyStudentsAudience({ schoolId, studentIds: [studentId], templateKey: 'ptm_booked', vars: { title: event.title }, dedupeKey: `ptm:${b._id}:booked:parent`, data: { bookingId: b._id, eventId }, students: false });
  return { booking: b.toObject(), event, student };
}
/** Frees the slot and marks the booking cancelled. Both steps are guarded, so a double click or a race cancels once. */
async function cancel(schoolId, actorId, bookingId, reason, ctx, { notifyParent, notifyTeacher }) {
  const b = await MeetingBooking.findOneAndUpdate({ _id: bookingId, schoolId, status: 'booked' }, { $set: { status: 'cancelled', cancelledBy: actorId, cancelReason: reason, cancelledAt: new Date() }, $push: { history: stamp('cancelled', actorId, reason) } }, { new: true });
  if (!b) { const e = await MeetingBooking.findOne({ _id: bookingId, schoolId }).select('status').lean(); if (!e) throw AppError.notFound('Booking not found.'); throw AppError.conflict(`A ${e.status} booking cannot be cancelled.`, 'INVALID_STATE_TRANSITION'); }
  await MeetingSlot.updateOne({ _id: b.slotId, schoolId, bookingId: b._id }, { $set: { status: 'open', bookingId: null } });
  await recordAudit(ctx, { schoolId, actorId, action: 'meetings.booking.cancel', resourceType: 'meeting_booking', resourceId: bookingId, reason, changes: { eventId: b.eventId } });
  const event = await MeetingEvent.findOne({ _id: b.eventId, schoolId }).select('title').lean();
  if (notifyParent) await notifyStudentsAudience({ schoolId, studentIds: [b.studentId], templateKey: 'ptm_cancelled', vars: { title: event?.title }, dedupeKey: `ptm:${b._id}:cancelled:parent`, data: { bookingId: b._id }, students: false });
  if (notifyTeacher) { const staff = await Staff.findOne({ _id: b.staffId, schoolId }).select('userId').lean(); if (staff?.userId) await notifyUsers({ schoolId, userIds: [staff.userId], templateKey: 'ptm_cancelled', vars: { title: event?.title }, dedupeKey: `ptm:${b._id}:cancelled:teacher`, data: { bookingId: b._id } }); }
  return b;
}
async function decorate(schoolId, bookings) {
  const [staff, students, events] = await Promise.all([
    Staff.find({ schoolId, _id: { $in: [...new Set(bookings.map((b) => String(b.staffId)))] } }).select('firstName lastName').lean(),
    Student.find({ schoolId, _id: { $in: [...new Set(bookings.map((b) => String(b.studentId)))] } }).select('firstName lastName admissionNumber').lean(),
    MeetingEvent.find({ schoolId, _id: { $in: [...new Set(bookings.map((b) => String(b.eventId)))] } }).select('title mode location meetingLink').lean(),
  ]);
  const sn = new Map(staff.map((s) => [String(s._id), `${s.firstName} ${s.lastName}`])); const st = new Map(students.map((s) => [String(s._id), s])); const ev = new Map(events.map((e) => [String(e._id), e]));
  return bookings.map((b) => ({ ...b, teacherName: sn.get(String(b.staffId)), student: st.get(String(b.studentId)) ? { _id: b.studentId, name: `${st.get(String(b.studentId)).firstName} ${st.get(String(b.studentId)).lastName}`, admissionNumber: st.get(String(b.studentId)).admissionNumber } : undefined, event: ev.get(String(b.eventId)) }));
}

// ====================================================================== staff-side bookings
export async function bookOnBehalf(schoolId, actorId, body, ctx) {
  const slot = await MeetingSlot.findOne({ _id: body.slotId, schoolId }).select('eventId').lean(); if (!slot) throw AppError.notFound('Slot not found.');
  const { booking } = await book(schoolId, actorId, { eventId: slot.eventId, slotId: body.slotId, studentId: body.studentId, topic: body.topic, onBehalf: true }, ctx);
  return { data: { booking } };
}
export async function listBookings(schoolId, actorId, canSeeAll, q, now = new Date()) {
  const own = canSeeAll ? null : await ownStaffId(schoolId, actorId);
  if (!canSeeAll && !own) return { data: { bookings: [] }, meta: { page: 1, limit: 0, total: 0 } };
  const extra = { ...(own && { staffId: own }), ...(q.eventId && { eventId: q.eventId }), ...(canSeeAll && q.staffId && { staffId: q.staffId }), ...(q.studentId && { studentId: q.studentId }), ...(q.upcoming && { startsAt: { $gte: now }, status: 'booked' }) };
  const { items, meta } = await listScoped(MeetingBooking, schoolId, q, { filterFields: q.upcoming ? [] : ['status'], sortFields: ['startsAt', 'createdAt'], defaultSort: 'startsAt', extra });
  return { data: { bookings: await decorate(schoolId, items) }, meta };
}
async function loadForStaff(schoolId, actorId, canSeeAll, id) {
  const b = await MeetingBooking.findOne({ _id: id, schoolId }).lean(); if (!b) throw AppError.notFound('Booking not found.');
  if (!canSeeAll && String(b.staffId) !== String(await ownStaffId(schoolId, actorId))) throw AppError.notFound('Booking not found.'); // not theirs: don't reveal it exists
  return b;
}
export async function getBooking(schoolId, actorId, canSeeAll, id) { const b = await loadForStaff(schoolId, actorId, canSeeAll, id); return { data: { booking: (await decorate(schoolId, [b]))[0] } }; }
export async function cancelBookingStaff(schoolId, actorId, canSeeAll, id, { reason }, ctx) {
  await loadForStaff(schoolId, actorId, canSeeAll, id);
  return { data: { booking: (await cancel(schoolId, actorId, id, reason, ctx, { notifyParent: true, notifyTeacher: false })).toObject() } };
}
async function finish(schoolId, actorId, canSeeAll, id, to, set, ctx, now) {
  const b = await loadForStaff(schoolId, actorId, canSeeAll, id);
  if (!R.outcomeAllowed(b.startsAt, now)) throw AppError.conflict('This can only be recorded once the meeting time has started.', 'MEETING_NOT_STARTED');
  const upd = await MeetingBooking.findOneAndUpdate({ _id: id, schoolId, status: 'booked' }, { $set: { status: to, ...set }, $push: { history: stamp(to, actorId) } }, { new: true });
  if (!upd) throw AppError.conflict(`A ${b.status} booking cannot become ${to}.`, 'INVALID_STATE_TRANSITION');
  await recordAudit(ctx, { schoolId, actorId, action: `meetings.booking.${to}`, resourceType: 'meeting_booking', resourceId: id, changes: { eventId: b.eventId } });
  return upd;
}
export async function recordOutcome(schoolId, actorId, canSeeAll, id, body, ctx, now = new Date()) {
  const upd = await finish(schoolId, actorId, canSeeAll, id, 'completed', { outcome: { summary: body.summary, actionItems: body.actionItems ?? [], by: actorId, at: now } }, ctx, now);
  const event = await MeetingEvent.findOne({ _id: upd.eventId, schoolId }).select('title').lean();
  await notifyStudentsAudience({ schoolId, studentIds: [upd.studentId], templateKey: 'ptm_outcome', vars: { title: event?.title }, dedupeKey: `ptm:${id}:outcome`, data: { bookingId: id }, students: false });
  return { data: { booking: upd.toObject() } };
}
export async function markNoShow(schoolId, actorId, canSeeAll, id, ctx, now = new Date()) { return { data: { booking: (await finish(schoolId, actorId, canSeeAll, id, 'no_show', {}, ctx, now)).toObject() } }; }

// ====================================================================== parent portal (student comes from the verified guardian link, never the client)
const portalView = (b) => { const { history, cancelledBy, bookedBy, ...rest } = b; return rest; };
export async function portalEvents(schoolId, student, now = new Date()) {
  const events = await MeetingEvent.find({ schoolId, status: 'published', endDate: { $gte: new Date(now.getTime() - 86400000) }, $or: [{ classIds: { $size: 0 } }, { classIds: student.current?.classId }] }).sort({ startDate: 1 }).select('-history -createdBy').lean();
  return { data: { events: events.map((e) => ({ ...e, bookingOpen: R.bookingOpen(e, now).open })) } };
}
export async function portalTeachers(schoolId, student, eventId, now = new Date()) {
  const event = await MeetingEvent.findOne({ _id: eventId, schoolId, status: 'published' }).select('-history -createdBy').lean();
  if (!event || !eventCoversStudent(event, student)) throw AppError.notFound('Meeting event not found.');
  const teachers = await teachersOfStudent(schoolId, student);
  const slots = await MeetingSlot.find({ schoolId, eventId, staffId: { $in: teachers.map((t) => t.staffId) }, startsAt: { $gt: now } }).sort({ startsAt: 1 }).select('staffId startsAt endsAt status').lean();
  const mine = await MeetingBooking.find({ schoolId, eventId, studentId: student._id, status: 'booked' }).select('staffId slotId').lean();
  const booked = new Map(mine.map((b) => [String(b.staffId), String(b.slotId)]));
  return { data: { event: { ...event, bookingOpen: R.bookingOpen(event, now).open }, teachers: teachers.map((t) => ({ ...t, myBookingSlotId: booked.get(String(t.staffId)) ?? null, slots: slots.filter((s) => String(s.staffId) === String(t.staffId)).map((s) => ({ slotId: s._id, startsAt: s.startsAt, endsAt: s.endsAt, available: s.status === 'open' })) })) } };
}
export async function portalBook(schoolId, actorId, student, eventId, { slotId, topic }, ctx) {
  const { booking, event } = await book(schoolId, actorId, { eventId, slotId, studentId: student._id, topic }, ctx);
  return { data: { booking: portalView(booking), event: { title: event.title, mode: event.mode, location: event.location, meetingLink: event.meetingLink } } };
}
export async function portalBookings(schoolId, student) {
  const items = await MeetingBooking.find({ schoolId, studentId: student._id }).sort({ startsAt: -1 }).limit(200).lean();
  return { data: { bookings: (await decorate(schoolId, items)).map(portalView) } };
}
export async function portalCancel(schoolId, actorId, student, bookingId, { reason }, ctx, now = new Date()) {
  const b = await MeetingBooking.findOne({ _id: bookingId, schoolId, studentId: student._id }).lean(); if (!b) throw AppError.notFound('Booking not found.');
  const event = await MeetingEvent.findOne({ _id: b.eventId, schoolId }).select('cancelCutoffHours').lean();
  if (!R.parentMayCancel(b.startsAt, now, event?.cancelCutoffHours ?? 2)) throw AppError.conflict(`Meetings can be cancelled up to ${event?.cancelCutoffHours ?? 2} hour(s) before they start. Please contact the school.`, 'CANCEL_CUTOFF_PASSED');
  const upd = await cancel(schoolId, actorId, bookingId, reason ?? 'Cancelled by parent', ctx, { notifyParent: false, notifyTeacher: true });
  return { data: { booking: portalView(upd.toObject()) } };
}
export { userIdsForStudents };
