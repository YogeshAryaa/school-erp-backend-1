import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, assertSameSchoolRef } from '../../shared/database/scoped.js';
import { nextSequence } from '../../shared/database/counter.js';
import { schoolToday, addDays } from '../../shared/utils/dates.js';
import { recordAudit } from '../audit/service.js';
import { requireOpenSession } from '../academicSessions/service.js';
import { AcademicSession } from '../academicSessions/model.js';
import { Section } from '../sections/model.js';
import { Subject } from '../subjects/model.js';
import { Staff } from '../staff/model.js';
import { Location } from '../locations/model.js';
import { SubjectAssignment } from '../academics/model.js';
import { canAccessSection, resolveSectionScope, ownStaffId } from '../academics/teacherScope.js';
import { SchoolSettings } from '../schools/settings.model.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { Period, Timetable, TimetableEntry } from './model.js';
import { evaluateTimetable, periodsOverlap } from './rules.js';

const empty = { page: 1, limit: 0, total: 0, totalPages: 0 };

// ---------------- periods
async function assertNoPeriodOverlap(schoolId, candidate, excludeId) {
  const others = await Period.find({ schoolId, status: 'active', ...(excludeId && { _id: { $ne: excludeId } }) }).lean();
  const clash = others.find((p) => periodsOverlap(candidate, p));
  if (clash) throw AppError.conflict(`Overlaps with period "${clash.name}".`, 'PERIOD_OVERLAP');
}
export const listPeriods = async (schoolId) => ({ data: { periods: await Period.find({ schoolId, status: 'active' }).sort({ order: 1 }).lean() } });
export async function createPeriod(schoolId, actorId, body, ctx) {
  await assertNoPeriodOverlap(schoolId, body);
  const p = await Period.create({ ...body, schoolId }).catch((e) => { if (e.code === 11000) throw AppError.conflict('A period with that order already exists.', 'DUPLICATE_KEY'); throw e; });
  await recordAudit(ctx, { schoolId, actorId, action: 'periods.create', resourceType: 'period', resourceId: p._id });
  return { data: { period: p.toObject() } };
}
export async function updatePeriod(schoolId, actorId, id, body, ctx) {
  const p = await getOr404(Period, schoolId, id, 'Period');
  const merged = { startTime: body.startTime ?? p.startTime, endTime: body.endTime ?? p.endTime };
  if (merged.startTime >= merged.endTime) throw AppError.validation([{ location: 'body', path: 'endTime', message: 'endTime must be after startTime' }]);
  await assertNoPeriodOverlap(schoolId, merged, p._id);
  p.set(body);
  await p.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'periods.update', resourceType: 'period', resourceId: id });
  return { data: { period: p.toObject() } };
}
export async function archivePeriod(schoolId, actorId, id, ctx) {
  const p = await getOr404(Period, schoolId, id, 'Period');
  if (await TimetableEntry.exists({ schoolId, periodId: p._id })) throw AppError.conflict('This period is used by timetables.', 'HAS_ACTIVE_CHILDREN');
  p.status = 'archived';
  await p.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'periods.archive', resourceType: 'period', resourceId: id });
  return { data: { period: p.toObject() } };
}

// ---------------- helpers
async function loadVisible(schoolId, grants, id) {
  const t = await Timetable.findOne({ _id: id, schoolId });
  if (!t) throw AppError.notFound('Timetable not found.');
  const scope = await resolveSectionScope(schoolId, grants);
  if (!canAccessSection(scope, { _id: t.sectionId, classId: t.classId })) throw AppError.notFound('Timetable not found.');
  return t;
}
const entryDocs = (schoolId, timetable, entries) => entries.map((e) => ({ ...e, roomId: e.roomId ?? null, schoolId, timetableId: timetable._id, sectionId: timetable.sectionId }));

async function overlappingOthers(schoolId, timetable) {
  const range = { effectiveFrom: timetable.effectiveFrom, effectiveTo: timetable.effectiveTo };
  const tts = await Timetable.find({ schoolId, status: 'published', sectionId: { $ne: timetable.sectionId }, effectiveFrom: { $lte: range.effectiveTo ?? new Date('9999-12-31') }, $or: [{ effectiveTo: null }, { effectiveTo: { $gte: range.effectiveFrom } }] }).select('_id').lean();
  if (!tts.length) return [];
  return TimetableEntry.find({ schoolId, timetableId: { $in: tts.map((t) => t._id) } }).lean();
}

async function evaluate(schoolId, timetable) {
  const [entries, periods, settings, asg, others] = await Promise.all([
    TimetableEntry.find({ schoolId, timetableId: timetable._id }).lean(),
    Period.find({ schoolId }).lean(),
    SchoolSettings.findOne({ schoolId }).lean(),
    SubjectAssignment.find({ schoolId, sectionId: timetable.sectionId, academicSessionId: timetable.academicSessionId, status: 'active' }).select('subjectId teacherStaffId').lean(),
    overlappingOthers(schoolId, timetable),
  ]);
  const result = evaluateTimetable(entries, {
    weeklyOffDays: settings?.calendar?.weeklyOffDays ?? [0],
    periods: new Map(periods.map((p) => [String(p._id), p])),
    assignments: new Set(asg.map((a) => `${a.subjectId}|${a.teacherStaffId}`)),
    others,
  });
  return { ...result, entryCount: entries.length };
}

// ---------------- timetables
export async function listTimetables(schoolId, grants, query) {
  const scope = await resolveSectionScope(schoolId, grants);
  if (scope.mode === 'none') return { data: { timetables: [] }, meta: empty };
  const extra = {};
  if (scope.mode === 'limited') extra.$and = [{ $or: [{ sectionId: { $in: scope.sectionIds } }, { classId: { $in: scope.classIds } }] }];
  if (query.effectiveOn) { extra.status = 'published'; extra.effectiveFrom = { $lte: query.effectiveOn }; (extra.$and ??= []).push({ $or: [{ effectiveTo: null }, { effectiveTo: { $gte: query.effectiveOn } }] }); }
  const { items, meta } = await listScoped(Timetable, schoolId, query, { filterFields: ['academicSessionId', 'sectionId', 'status'], sortFields: ['effectiveFrom', 'version', 'createdAt'], defaultSort: '-effectiveFrom', extra });
  return { data: { timetables: items }, meta };
}

export async function getTimetable(schoolId, grants, id) {
  const t = await loadVisible(schoolId, grants, id);
  return { data: { timetable: t.toObject(), entries: await TimetableEntry.find({ schoolId, timetableId: t._id }).sort({ dayOfWeek: 1 }).lean() } };
}

export async function createDraft(schoolId, actorId, body, ctx) {
  const session = await requireOpenSession(schoolId, body.academicSessionId);
  const section = await Section.findOne({ _id: body.sectionId, schoolId, academicSessionId: body.academicSessionId, status: 'active' }).lean();
  if (!section) throw AppError.validation([{ location: 'body', path: 'sectionId', message: 'Section does not exist in this session' }]);
  if (body.effectiveFrom < session.startDate || body.effectiveFrom > session.endDate) throw AppError.validation([{ location: 'body', path: 'effectiveFrom', message: 'Must fall within the academic session' }]);
  let t;
  try { t = await Timetable.create({ schoolId, academicSessionId: body.academicSessionId, classId: section.classId, sectionId: section._id, effectiveFrom: body.effectiveFrom, version: await nextSequence(schoolId, `timetable:${section._id}`), createdBy: actorId }); }
  catch (err) { if (err.code === 11000) throw AppError.conflict('This section already has a draft timetable.', 'DRAFT_EXISTS'); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'timetable.create', resourceType: 'timetable', resourceId: t._id, changes: { sectionId: String(section._id), version: t.version } });
  return { data: { timetable: t.toObject() } };
}

async function assertRefsExist(schoolId, entries) {
  const uniq = (f) => [...new Set(entries.map((e) => e[f]).filter(Boolean).map(String))];
  const check = async (Model, ids, path, extra = {}) => { if (ids.length && await Model.countDocuments({ _id: { $in: ids }, schoolId, ...extra }) !== ids.length) throw AppError.validation([{ location: 'body', path, message: 'One or more referenced records do not exist in this school' }]); };
  await check(Period, uniq('periodId'), 'entries.periodId', { status: 'active' });
  await check(Subject, uniq('subjectId'), 'entries.subjectId', { status: 'active' });
  await check(Staff, uniq('teacherStaffId'), 'entries.teacherStaffId', { status: 'active' });
  await check(Location, uniq('roomId'), 'entries.roomId', { type: 'room', status: 'active' });
}

/** Only drafts are editable. Published timetables are immutable; change them by creating a new version. */
export async function setEntries(schoolId, grants, actorId, id, { entries }, ctx) {
  const t = await loadVisible(schoolId, grants, id);
  if (t.status !== 'draft') throw AppError.conflict('Published timetables cannot be edited. Create a new version.', 'TIMETABLE_PUBLISHED');
  await assertRefsExist(schoolId, entries);
  const keys = new Set();
  for (const e of entries) { const k = `${e.dayOfWeek}|${e.periodId}`; if (keys.has(k)) throw AppError.validation([{ location: 'body', path: 'entries', message: 'Two classes in the same day and period' }]); keys.add(k); }
  await TimetableEntry.deleteMany({ schoolId, timetableId: t._id });
  if (entries.length) await TimetableEntry.insertMany(entryDocs(schoolId, t, entries));
  await recordAudit(ctx, { schoolId, actorId, action: 'timetable.set_entries', resourceType: 'timetable', resourceId: id, changes: { entries: entries.length } });
  return { data: { entryCount: entries.length } };
}

export async function validateTimetable(schoolId, grants, id) {
  const t = await loadVisible(schoolId, grants, id);
  return { data: await evaluate(schoolId, t) };
}

export async function publish(schoolId, grants, actorId, id, body, ctx) {
  const t = await loadVisible(schoolId, grants, id);
  if (t.status !== 'draft') throw AppError.conflict('Only drafts can be published.', 'INVALID_STATE_TRANSITION');
  if (body.effectiveFrom) {
    const s = await AcademicSession.findOne({ _id: t.academicSessionId, schoolId }).lean();
    if (body.effectiveFrom < s.startDate || body.effectiveFrom > s.endDate) throw AppError.validation([{ location: 'body', path: 'effectiveFrom', message: 'Must fall within the academic session' }]);
    t.effectiveFrom = body.effectiveFrom;
  }
  await requireOpenSession(schoolId, t.academicSessionId);
  const result = await evaluate(schoolId, t);
  if (!result.entryCount) throw AppError.conflict('Add at least one entry before publishing.', 'TIMETABLE_EMPTY');
  if (!result.valid) { const e = AppError.conflict('Timetable has errors or conflicts.', 'TIMETABLE_INVALID'); e.details = [...result.errors, ...result.conflicts]; throw e; }
  const current = await Timetable.findOne({ schoolId, sectionId: t.sectionId, status: 'published', effectiveTo: null });
  if (current && t.effectiveFrom <= current.effectiveFrom) throw AppError.validation([{ location: 'body', path: 'effectiveFrom', message: 'Must be after the current timetable starts' }]);
  const claimed = await Timetable.findOneAndUpdate({ _id: id, schoolId, status: 'draft' }, { $set: { status: 'published', effectiveFrom: t.effectiveFrom, publishedAt: new Date(), publishedBy: actorId } }, { new: true });
  if (!claimed) throw AppError.conflict('Timetable changed concurrently.', 'VERSION_CONFLICT');
  if (current) await Timetable.updateOne({ _id: current._id, schoolId }, { $set: { effectiveTo: addDays(t.effectiveFrom, -1) } }); // history preserved; old version keeps its own dates
  await recordAudit(ctx, { schoolId, actorId, action: 'timetable.publish', resourceType: 'timetable', resourceId: id, changes: { version: claimed.version, supersedes: current ? String(current._id) : null } });
  return { data: { timetable: claimed.toObject() } };
}

export async function newVersion(schoolId, grants, actorId, id, ctx) {
  const src = await loadVisible(schoolId, grants, id);
  if (src.status !== 'published') throw AppError.conflict('Only a published timetable can be copied into a new version.', 'INVALID_STATE_TRANSITION');
  const tz = await getSchoolTimezone(schoolId);
  const from = new Date(Math.max(addDays(src.effectiveFrom, 1).getTime(), addDays(schoolToday(tz), 1).getTime()));
  let draft;
  try { draft = await Timetable.create({ schoolId, academicSessionId: src.academicSessionId, classId: src.classId, sectionId: src.sectionId, effectiveFrom: from, version: await nextSequence(schoolId, `timetable:${src.sectionId}`), createdBy: actorId }); }
  catch (err) { if (err.code === 11000) throw AppError.conflict('This section already has a draft timetable.', 'DRAFT_EXISTS'); throw err; }
  const entries = await TimetableEntry.find({ schoolId, timetableId: src._id }).lean();
  if (entries.length) await TimetableEntry.insertMany(entries.map(({ _id, timetableId, ...e }) => ({ ...e, timetableId: draft._id })));
  await recordAudit(ctx, { schoolId, actorId, action: 'timetable.new_version', resourceType: 'timetable', resourceId: draft._id, changes: { from: String(src._id), entries: entries.length } });
  return { data: { timetable: draft.toObject(), entryCount: entries.length } };
}

/** The caller's own teaching schedule from published timetables effective on a date (default: school-local today). */
export async function myTimetable(schoolId, grants, { date }) {
  const me = await ownStaffId(schoolId, grants[0]?.actorId);
  if (!me) return { data: { entries: [] } };
  const tz = await getSchoolTimezone(schoolId);
  const day = date ?? schoolToday(tz);
  const tts = await Timetable.find({ schoolId, status: 'published', effectiveFrom: { $lte: day }, $or: [{ effectiveTo: null }, { effectiveTo: { $gte: day } }] }).select('_id sectionId').lean();
  const entries = await TimetableEntry.find({ schoolId, teacherStaffId: me, timetableId: { $in: tts.map((t) => t._id) }, ...(date && { dayOfWeek: date.getUTCDay() }) }).sort({ dayOfWeek: 1 }).lean();
  return { data: { date: day.toISOString().slice(0, 10), entries } };
}
