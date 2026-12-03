import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, changedFields } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { AcademicSession } from '../academicSessions/model.js';
import { requireOpenSession } from '../academicSessions/service.js';
import { SchoolSettings } from '../schools/settings.model.js';
import { CalendarEvent } from './model.js';
import { computeWorkingDays } from './rules.js';

function assertInside(session, { startDate, endDate }) {
  if (startDate < session.startDate || endDate > session.endDate) {
    throw AppError.validation([{ location: 'body', path: 'startDate', message: 'Event must fall within the academic session dates' }]);
  }
}

export const listEvents = async (schoolId, query) => {
  const { items, meta } = await listScoped(CalendarEvent, schoolId, query, { filterFields: ['academicSessionId', 'type', 'status'], searchFields: ['title'], sortFields: ['startDate', 'createdAt'], defaultSort: 'startDate' });
  return { data: { events: items }, meta };
};

export async function createEvent(schoolId, actorId, body, ctx) {
  const session = await requireOpenSession(schoolId, body.academicSessionId);
  assertInside(session, body);
  const ev = await CalendarEvent.create({ ...body, schoolId });
  await recordAudit(ctx, { schoolId, actorId, action: 'calendar.create', resourceType: 'calendar_event', resourceId: ev._id, changes: { type: ev.type, title: ev.title } });
  return { data: { event: ev.toObject() } };
}

export async function updateEvent(schoolId, actorId, id, body, ctx) {
  const ev = await getOr404(CalendarEvent, schoolId, id, 'Calendar event');
  const session = await requireOpenSession(schoolId, ev.academicSessionId);
  const before = ev.toObject();
  const merged = { startDate: body.startDate ?? ev.startDate, endDate: body.endDate ?? ev.endDate };
  if (merged.endDate < merged.startDate) throw AppError.validation([{ location: 'body', path: 'endDate', message: 'endDate must not be before startDate' }]);
  assertInside(session, merged);
  ev.set(body);
  await ev.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'calendar.update', resourceType: 'calendar_event', resourceId: id, changes: changedFields(before, ev.toObject(), ['type', 'title', 'startDate', 'endDate']) });
  return { data: { event: ev.toObject() } };
}

export async function archiveEvent(schoolId, actorId, id, ctx) {
  const ev = await getOr404(CalendarEvent, schoolId, id, 'Calendar event');
  await requireOpenSession(schoolId, ev.academicSessionId);
  ev.status = 'archived';
  await ev.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'calendar.archive', resourceType: 'calendar_event', resourceId: id });
  return { data: { event: ev.toObject() } };
}

export async function workingDays(schoolId, { academicSessionId, from, to }) {
  const session = await AcademicSession.findOne({ _id: academicSessionId, schoolId }).lean();
  if (!session) throw AppError.notFound('Academic session not found.');
  const start = from ?? session.startDate;
  const end = to ?? session.endDate;
  if (end < start) throw AppError.validation([{ location: 'query', path: 'to', message: 'to must not be before from' }]);
  if (start < session.startDate || end > session.endDate) throw AppError.validation([{ location: 'query', path: 'from', message: 'Range must be within the session' }]);
  const [settings, events] = await Promise.all([
    SchoolSettings.findOne({ schoolId }).lean(),
    CalendarEvent.find({ schoolId, academicSessionId, status: 'active', startDate: { $lte: end }, endDate: { $gte: start } }).lean(),
  ]);
  const days = computeWorkingDays({ from: start, to: end, weeklyOffDays: settings?.calendar?.weeklyOffDays ?? [0], events });
  return { data: { academicSessionId, from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10), count: days.length, days } };
}
