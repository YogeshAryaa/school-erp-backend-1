import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, changedFields } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { AcademicSession } from './model.js';
import { assertTransition, rangesOverlap, validateSessionDates } from './rules.js';

async function assertNoOverlap(schoolId, candidate, excludeId) {
  const others = await AcademicSession.find({ schoolId, status: { $ne: 'archived' }, ...(excludeId && { _id: { $ne: excludeId } }),
    startDate: { $lte: candidate.endDate }, endDate: { $gte: candidate.startDate } }).lean();
  const clash = others.find((o) => rangesOverlap(candidate, o));
  if (clash) throw AppError.conflict(`Dates overlap with session "${clash.name}".`, 'SESSION_OVERLAP');
}

export const listSessions = async (schoolId, query) => {
  const { items, meta } = await listScoped(AcademicSession, schoolId, query, { filterFields: ['status'], searchFields: ['name'], sortFields: ['startDate', 'name', 'createdAt'], defaultSort: '-startDate' });
  return { data: { sessions: items }, meta };
};
export const getSession = async (schoolId, id) => ({ data: { session: (await getOr404(AcademicSession, schoolId, id, 'Academic session')).toObject() } });

export async function createSession(schoolId, actorId, body, ctx) {
  validateSessionDates(body);
  await assertNoOverlap(schoolId, body);
  const session = await AcademicSession.create({ ...body, schoolId });
  await recordAudit(ctx, { schoolId, actorId, action: 'academic_sessions.create', resourceType: 'academic_session', resourceId: session._id, changes: { name: session.name } });
  return { data: { session: session.toObject() } };
}

export async function updateSession(schoolId, actorId, id, body, ctx) {
  const session = await getOr404(AcademicSession, schoolId, id, 'Academic session');
  if (['closed', 'archived'].includes(session.status)) throw AppError.conflict('Closed or archived sessions are read-only.', 'SESSION_CLOSED');
  if (session.status === 'active' && (body.startDate || body.name)) throw AppError.conflict('An active session may only have its end date extended.', 'INVALID_STATE_TRANSITION');
  const before = session.toObject();
  const candidate = { startDate: body.startDate ?? session.startDate, endDate: body.endDate ?? session.endDate };
  validateSessionDates(candidate);
  await assertNoOverlap(schoolId, candidate, session._id);
  session.set(body);
  await session.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'academic_sessions.update', resourceType: 'academic_session', resourceId: id, changes: changedFields(before, session.toObject(), ['name', 'startDate', 'endDate']) });
  return { data: { session: session.toObject() } };
}

async function transition(schoolId, actorId, id, to, ctx, extra = {}) {
  const session = await getOr404(AcademicSession, schoolId, id, 'Academic session');
  assertTransition(session.status, to);
  if (to === 'active') {
    const active = await AcademicSession.findOne({ schoolId, status: 'active' }).lean();
    if (active) throw AppError.conflict(`Session "${active.name}" is already active. Close it first.`, 'SESSION_ALREADY_ACTIVE');
  }
  // Atomic guard on the previous status protects against concurrent transitions.
  let updated;
  try {
    updated = await AcademicSession.findOneAndUpdate({ _id: id, schoolId, status: session.status }, { $set: { status: to, ...extra } }, { new: true }).lean();
  } catch (err) {
    if (err.code === 11000) throw AppError.conflict('Another session is already active.', 'SESSION_ALREADY_ACTIVE');
    throw err;
  }
  if (!updated) throw AppError.conflict('Session changed concurrently. Reload and retry.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action: `academic_sessions.${to === 'active' ? 'activate' : to === 'closed' ? 'close' : 'archive'}`, resourceType: 'academic_session', resourceId: id, changes: { from: session.status, to } });
  return { data: { session: updated } };
}
export const activateSession = (s, a, id, ctx) => transition(s, a, id, 'active', ctx, { activatedAt: new Date() });
export const closeSession = (s, a, id, ctx) => transition(s, a, id, 'closed', ctx, { closedAt: new Date(), closedBy: a });
export const archiveSession = (s, a, id, ctx) => transition(s, a, id, 'archived', ctx);

/** Shared by sections/calendar: the session must exist in this school and still accept changes. */
export async function requireOpenSession(schoolId, sessionId, path = 'academicSessionId') {
  const s = await AcademicSession.findOne({ _id: sessionId, schoolId }).lean();
  if (!s) throw AppError.validation([{ location: 'body', path, message: 'Referenced record does not exist in this school' }]);
  if (['closed', 'archived'].includes(s.status)) throw AppError.conflict('This academic session is closed; its records are read-only.', 'SESSION_CLOSED');
  return s;
}
