import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, changedFields } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { SchoolClass } from '../classes/model.js';
import { Section } from '../sections/model.js';
import { notifyUsers } from '../notifications/service.js';
import { userIdsForAllStudents, userIdsForClasses, userIdsForSections, staffUserIds } from '../notifications/recipients.js';
import { Announcement } from './model.js';
import { audiencePlan, canTransition, isEditable, preview } from './rules.js';

const invalid = (path, message) => AppError.validation([{ location: 'body', path, message }]);
async function validateAudience(schoolId, a) {
  if (a.classIds?.length && await SchoolClass.countDocuments({ _id: { $in: a.classIds }, schoolId }) !== new Set(a.classIds.map(String)).size) throw invalid('audience.classIds', 'One or more classes do not exist in this school');
  if (a.sectionIds?.length && await Section.countDocuments({ _id: { $in: a.sectionIds }, schoolId }) !== new Set(a.sectionIds.map(String)).size) throw invalid('audience.sectionIds', 'One or more sections do not exist in this school');
}

export const listAnnouncements = async (schoolId, q) => { const { items, meta } = await listScoped(Announcement, schoolId, q, { filterFields: ['status'], searchFields: ['title'], sortFields: ['createdAt', 'publishAt', 'publishedAt'], defaultSort: '-createdAt' }); return { data: { announcements: items }, meta }; };
export const getAnnouncement = async (schoolId, id) => ({ data: { announcement: (await getOr404(Announcement, schoolId, id, 'Announcement')).toObject() } });

export async function createAnnouncement(schoolId, actorId, body, ctx) {
  await validateAudience(schoolId, body.audience);
  const a = await Announcement.create({ ...body, schoolId, createdBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'announcements.create', resourceType: 'announcement', resourceId: a._id, changes: { groups: a.audience.groups } });
  return { data: { announcement: a.toObject() } };
}
export async function updateAnnouncement(schoolId, actorId, id, body, ctx) {
  const a = await getOr404(Announcement, schoolId, id, 'Announcement');
  if (!isEditable(a.status)) throw AppError.conflict('Published announcements cannot be edited.', 'ANNOUNCEMENT_LOCKED');
  if (body.audience) await validateAudience(schoolId, body.audience);
  const before = a.toObject(); a.set(body); await a.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'announcements.update', resourceType: 'announcement', resourceId: id, changes: changedFields(before, a.toObject(), ['title', 'body', 'audience']) });
  return { data: { announcement: a.toObject() } };
}
export async function scheduleAnnouncement(schoolId, actorId, id, { publishAt }, ctx) {
  if (publishAt <= new Date()) throw invalid('publishAt', 'Must be in the future');
  const a = await Announcement.findOneAndUpdate({ _id: id, schoolId, status: { $in: ['draft', 'scheduled'] } }, { $set: { status: 'scheduled', publishAt } }, { new: true });
  if (!a) { await getOr404(Announcement, schoolId, id, 'Announcement'); throw AppError.conflict('Only draft or scheduled announcements can be scheduled.', 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action: 'announcements.schedule', resourceType: 'announcement', resourceId: id, changes: { publishAt } });
  return { data: { announcement: a.toObject() } };
}

/** Resolves login ids for the audience. Students and parents come from ACTIVE enrollments; parents only via verified links. */
export async function resolveAudience(schoolId, audience) {
  const plan = audiencePlan(audience); const ids = new Set();
  if (plan.students || plan.parents) {
    const opts = { students: plan.students, parents: plan.parents };
    const found = plan.byScope === 'sections' ? await userIdsForSections(schoolId, audience.sectionIds, opts) : plan.byScope === 'classes' ? await userIdsForClasses(schoolId, audience.classIds, opts) : await userIdsForAllStudents(schoolId, opts);
    found.forEach((i) => ids.add(i));
  }
  if (plan.employees) (await staffUserIds(schoolId)).forEach((i) => ids.add(i));
  else if (plan.teachers) (await staffUserIds(schoolId, { teachersOnly: true })).forEach((i) => ids.add(i));
  return [...ids];
}

/** Fan-out is idempotent per (user, announcement), so resuming a half-finished publish never duplicates a notification. */
async function fanOut(a) {
  const userIds = await resolveAudience(a.schoolId, a.audience);
  const r = await notifyUsers({ schoolId: a.schoolId, userIds, templateKey: 'announcement', vars: { title: a.title, preview: preview(a.body) }, dedupeKey: `announcement:${a._id}`, data: { announcementId: String(a._id) }, type: 'announcement' });
  if (r.error) throw new Error(r.error);
  return userIds.length;
}

export async function publishAnnouncement(schoolId, actorId, id, ctx) {
  const current = await getOr404(Announcement, schoolId, id, 'Announcement');
  if (current.status === 'published') throw AppError.conflict('Already published.', 'ALREADY_PUBLISHED');
  if (current.status !== 'publishing' && !canTransition(current.status, 'publishing')) throw AppError.conflict(`A ${current.status} announcement cannot be published.`, 'INVALID_STATE_TRANSITION');
  const claimed = current.status === 'publishing' ? current : await Announcement.findOneAndUpdate({ _id: id, schoolId, status: { $in: ['draft', 'scheduled'] } }, { $set: { status: 'publishing', publishedBy: actorId } }, { new: true });
  if (!claimed) throw AppError.conflict('Another publication is in progress.', 'VERSION_CONFLICT');
  const recipients = await fanOut(claimed);
  const done = await Announcement.findOneAndUpdate({ _id: id, schoolId, status: 'publishing' }, { $set: { status: 'published', publishedAt: new Date(), recipientCount: recipients } }, { new: true });
  await recordAudit(ctx, { schoolId, actorId, action: 'announcements.publish', resourceType: 'announcement', resourceId: id, changes: { recipients } });
  return { data: { announcement: (done ?? claimed).toObject(), recipients } };
}
export async function archiveAnnouncement(schoolId, actorId, id, ctx) {
  const a = await Announcement.findOneAndUpdate({ _id: id, schoolId, status: { $in: ['draft', 'scheduled', 'published'] } }, { $set: { status: 'archived' } }, { new: true });
  if (!a) { await getOr404(Announcement, schoolId, id, 'Announcement'); throw AppError.conflict('Cannot archive this announcement.', 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action: 'announcements.archive', resourceType: 'announcement', resourceId: id });
  return { data: { announcement: a.toObject() } };
}

/** Job: publishes announcements whose time has come, and resumes any that were interrupted mid-publication. */
export async function publishDueAnnouncements(now = new Date()) {
  const due = await Announcement.find({ $or: [{ status: 'scheduled', publishAt: { $lte: now } }, { status: 'publishing', updatedAt: { $lte: new Date(now.getTime() - 5 * 60000) } }] }).limit(50).lean();
  let published = 0;
  for (const a of due) {
    const claimed = a.status === 'publishing' ? a : await Announcement.findOneAndUpdate({ _id: a._id, status: 'scheduled' }, { $set: { status: 'publishing' } }, { new: true }).lean();
    if (!claimed) continue;
    try {
      const recipients = await fanOut(claimed);
      await Announcement.updateOne({ _id: a._id, status: 'publishing' }, { $set: { status: 'published', publishedAt: new Date(), recipientCount: recipients } });
      published += 1;
    } catch { /* stays 'publishing' and is retried by the next run */ }
  }
  return { published };
}
