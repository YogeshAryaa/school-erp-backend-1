import { AppError } from '../../shared/errors/AppError.js';
import { listScoped } from '../../shared/database/scoped.js';
import { schoolToday, addDays } from '../../shared/utils/dates.js';
import { recordAudit } from '../audit/service.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { School } from '../schools/model.js';
import { Staff } from '../staff/model.js';
import { notifyUsers, dbReady } from '../notifications/service.js';
import { assertStaffVisible, requireOwnStaff, visibleStaffIds } from '../hr/access.js';
import { StaffReview, TrainingRecord } from './model.js';
import { trainingStatus } from './rules.js';

const emptyPage = { page: 1, limit: 0, total: 0, totalPages: 0 };
// Performance reviews are confidential and never automated.
export async function createReview(schoolId, grants, actorId, body, ctx) {
  await assertStaffVisible(schoolId, grants, body.staffId, 'userId status');
  const reviewer = await requireOwnStaff(schoolId, actorId, '_id');
  if (String(reviewer._id) === String(body.staffId)) throw AppError.forbidden('You cannot review yourself.', 'SEPARATION_OF_DUTIES');
  let r; try { r = await StaffReview.create({ ...body, schoolId, reviewerStaffId: reviewer._id, createdBy: actorId }); } catch (err) { if (err.code === 11000) throw AppError.conflict('A review for this person and period already exists.', 'ALREADY_EXISTS'); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'reviews.create', resourceType: 'staff_review', resourceId: r._id, changes: { staffId: String(body.staffId), period: body.reviewPeriod } });
  return { data: { review: r.toObject() } };
}
export async function listReviews(schoolId, grants, q) {
  const ids = await visibleStaffIds(schoolId, grants); if (ids && !ids.length) return { data: { reviews: [] }, meta: emptyPage };
  const { items, meta } = await listScoped(StaffReview, schoolId, q, { filterFields: ['staffId', 'status'], sortFields: ['createdAt'], defaultSort: '-createdAt', extra: ids ? { staffId: { $in: ids } } : {} });
  return { data: { reviews: items }, meta };
}
export async function myReviews(schoolId, actorId) { const me = await requireOwnStaff(schoolId, actorId, '_id'); return { data: { reviews: await StaffReview.find({ schoolId, staffId: me._id, status: { $in: ['submitted', 'acknowledged'] } }).sort({ createdAt: -1 }).lean() } }; }
async function loadReview(schoolId, grants, id) { const r = await StaffReview.findOne({ _id: id, schoolId }); if (!r) throw AppError.notFound('Review not found.'); await assertStaffVisible(schoolId, grants, r.staffId); return r; }
export async function updateReview(schoolId, grants, actorId, id, body, ctx) {
  const r = await loadReview(schoolId, grants, id); if (r.status !== 'draft') throw AppError.conflict('A submitted review cannot be edited.', 'INVALID_STATE_TRANSITION');
  const me = await requireOwnStaff(schoolId, actorId, '_id'); if (String(r.reviewerStaffId) !== String(me._id)) throw AppError.forbidden('Only the reviewer can edit this review.');
  r.set(body); await r.save(); await recordAudit(ctx, { schoolId, actorId, action: 'reviews.update', resourceType: 'staff_review', resourceId: id });
  return { data: { review: r.toObject() } };
}
export async function submitReview(schoolId, grants, actorId, id, ctx) {
  const r = await loadReview(schoolId, grants, id); const me = await requireOwnStaff(schoolId, actorId, '_id'); if (String(r.reviewerStaffId) !== String(me._id)) throw AppError.forbidden('Only the reviewer can submit this review.');
  if (!r.feedback) throw AppError.conflict('Add written feedback before submitting.', 'INCOMPLETE');
  const upd = await StaffReview.findOneAndUpdate({ _id: id, schoolId, status: 'draft' }, { $set: { status: 'submitted', submittedAt: new Date() } }, { new: true }); if (!upd) throw AppError.conflict('The review was already submitted.', 'INVALID_STATE_TRANSITION');
  await recordAudit(ctx, { schoolId, actorId, action: 'reviews.submit', resourceType: 'staff_review', resourceId: id });
  return { data: { review: upd.toObject() } };
}
/** The person being reviewed acknowledges having SEEN it (not agreement). */
export async function acknowledgeReview(schoolId, actorId, id, ctx) {
  const me = await requireOwnStaff(schoolId, actorId, '_id');
  const upd = await StaffReview.findOneAndUpdate({ _id: id, schoolId, staffId: me._id, status: 'submitted' }, { $set: { status: 'acknowledged', acknowledgedAt: new Date() } }, { new: true }); if (!upd) throw AppError.notFound('A submitted review for you was not found.');
  await recordAudit(ctx, { schoolId, actorId, action: 'reviews.acknowledge', resourceType: 'staff_review', resourceId: id });
  return { data: { review: upd.toObject() } };
}
export async function addTraining(schoolId, grants, actorId, body, ctx) {
  await assertStaffVisible(schoolId, grants, body.staffId);
  const t = await TrainingRecord.create({ ...body, schoolId, recordedBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'training.add', resourceType: 'training_record', resourceId: t._id, changes: { staffId: String(body.staffId), course: body.courseName } });
  return { data: { training: t.toObject() } };
}
export async function listTraining(schoolId, grants, q) {
  const ids = await visibleStaffIds(schoolId, grants); if (ids && !ids.length) return { data: { training: [] }, meta: emptyPage };
  const today = schoolToday(await getSchoolTimezone(schoolId));
  const extra = { ...(ids && { staffId: { $in: ids } }), ...(q.expiring && { expiresAt: { $lte: addDays(today, 30) } }) };
  const { items, meta } = await listScoped(TrainingRecord, schoolId, q, { filterFields: ['staffId'], sortFields: ['completedAt', 'expiresAt'], defaultSort: '-completedAt', extra });
  return { data: { training: items.map((t) => ({ ...t, status: trainingStatus(t, today) })) }, meta };
}
export async function myTraining(schoolId, actorId) {
  const me = await requireOwnStaff(schoolId, actorId, '_id'); const today = schoolToday(await getSchoolTimezone(schoolId));
  return { data: { training: (await TrainingRecord.find({ schoolId, staffId: me._id }).sort({ completedAt: -1 }).limit(100).lean()).map((t) => ({ ...t, status: trainingStatus(t, today) })) } };
}
export async function removeTraining(schoolId, actorId, id, ctx) {
  const r = await TrainingRecord.deleteOne({ _id: id, schoolId }); if (!r.deletedCount) throw AppError.notFound('Training record not found.');
  await recordAudit(ctx, { schoolId, actorId, action: 'training.remove', resourceType: 'training_record', resourceId: id });
  return { data: { removed: true } };
}
/** Job: staff whose training expires within 30 days get one generic reminder per record. */
export async function remindExpiringTraining(now = new Date()) {
  let reminded = 0;
  for (const school of await School.find({ status: 'active' }).select('_id').lean()) {
    const rows = await TrainingRecord.find({ schoolId: school._id, expiresAt: { $gte: now, $lte: addDays(now, 30) }, expiryReminderAt: { $exists: false } }).limit(500).lean();
    for (const t of rows) {
      const claimed = await TrainingRecord.updateOne({ _id: t._id, expiryReminderAt: { $exists: false } }, { $set: { expiryReminderAt: now } }); if (!claimed.modifiedCount) continue; reminded += 1;
      if (!dbReady()) continue; const s = await Staff.findOne({ _id: t.staffId, schoolId: school._id }).select('userId').lean();
      if (s?.userId) await notifyUsers({ schoolId: school._id, userIds: [String(s.userId)], templateKey: 'training_expiring', dedupeKey: `training:${t._id}:expiring` });
    }
  }
  return { reminded };
}
