import mongoose from 'mongoose';
import { AppError } from '../../shared/errors/AppError.js';
import { listScoped } from '../../shared/database/scoped.js';
import { logger } from '../../config/logger.js';
import { User } from '../users/model.js';
import { SchoolSettings } from '../schools/settings.model.js';
import { Notification, NotificationDelivery } from './model.js';
import { renderTemplate, nextAttemptAfter, MAX_ATTEMPTS } from './templates.js';
import { sendEmail, sendSms } from './providers.js';
import { userIdsForStudents } from './recipients.js';

export const dbReady = () => mongoose.connection.readyState === 1;

const CHUNK = 500;

/** Pure: which channels a user wants, given their preferences and the school's channel switches. */
export function channelsFor(user, schoolNotifications = {}) {
  const prefs = user.notificationPreferences ?? {};
  return {
    inApp: schoolNotifications.inApp !== false && prefs.inApp !== false,
    email: Boolean(user.email) && schoolNotifications.email !== false && prefs.email !== false,
    sms: Boolean(user.phone) && schoolNotifications.sms === true && prefs.sms === true,
  };
}

/**
 * Best-effort fan-out. NEVER throws: a failure here must not roll back or fail the business action that triggered it.
 * Idempotent per (user, dedupeKey): calling it again for the same event creates nothing new.
 * Email/SMS are queued in the outbox and sent by the job runner with retries; in-app rows are written immediately.
 */
export async function notifyUsers({ schoolId, userIds, templateKey, vars = {}, dedupeKey, data, type = templateKey }) {
  const result = { inApp: 0, queued: 0, error: null };
  if (!dbReady()) return { ...result, skipped: 'db_not_ready' };
  try {
    const ids = [...new Set((userIds ?? []).map(String))];
    if (!ids.length) return result;
    const settings = (await SchoolSettings.findOne({ schoolId }).lean())?.notifications ?? {};
    for (let i = 0; i < ids.length; i += CHUNK) {
      const users = await User.find({ schoolId, _id: { $in: ids.slice(i, i + CHUNK) }, status: 'active' }).select('preferredLanguage email phone notificationPreferences').lean();
      const inApp = []; const outbox = [];
      for (const u of users) {
        const lang = u.preferredLanguage ?? 'en'; const msg = renderTemplate(templateKey, lang, vars); const ch = channelsFor(u, settings);
        if (ch.inApp) inApp.push({ updateOne: { filter: { userId: u._id, dedupeKey }, update: { $setOnInsert: { schoolId, userId: u._id, type, templateKey, title: msg.subject, body: msg.body, data, dedupeKey } }, upsert: true } });
        if (ch.email) outbox.push({ updateOne: { filter: { userId: u._id, channel: 'email', dedupeKey }, update: { $setOnInsert: { schoolId, userId: u._id, channel: 'email', to: u.email, templateKey, subject: msg.subject, body: msg.body, dedupeKey } }, upsert: true } });
        if (ch.sms) outbox.push({ updateOne: { filter: { userId: u._id, channel: 'sms', dedupeKey }, update: { $setOnInsert: { schoolId, userId: u._id, channel: 'sms', to: u.phone, templateKey, subject: msg.subject, body: msg.body, dedupeKey } }, upsert: true } });
      }
      if (inApp.length) { const r = await Notification.bulkWrite(inApp, { ordered: false }); result.inApp += r.upsertedCount ?? 0; }
      if (outbox.length) { const r = await NotificationDelivery.bulkWrite(outbox, { ordered: false }); result.queued += r.upsertedCount ?? 0; }
    }
  } catch (err) {
    result.error = err.message;
    logger.error({ err, templateKey, dedupeKey }, 'notifyUsers failed (business action unaffected)');
  }
  return result;
}

/** Sends due deliveries. Claims each row atomically (safe with several workers), retries with backoff, dead-letters after the last attempt. */
export async function processDeliveries({ now = new Date(), limit = 100 } = {}) {
  await NotificationDelivery.updateMany({ status: 'sending', claimedAt: { $lt: new Date(now.getTime() - 10 * 60000) } }, { $set: { status: 'pending' } }); // recover crashed workers
  const stats = { sent: 0, retried: 0, dead: 0 };
  for (let n = 0; n < limit; n++) {
    const d = await NotificationDelivery.findOneAndUpdate({ status: 'pending', nextAttemptAt: { $lte: now } }, { $set: { status: 'sending', claimedAt: now } }, { sort: { nextAttemptAt: 1 }, new: true });
    if (!d) break;
    try {
      await (d.channel === 'email' ? sendEmail(d) : sendSms(d));
      await NotificationDelivery.updateOne({ _id: d._id }, { $set: { status: 'sent', sentAt: new Date() }, $inc: { attempts: 1 } }); stats.sent += 1;
    } catch (err) {
      const attempts = d.attempts + 1; const next = nextAttemptAfter(attempts, now);
      await NotificationDelivery.updateOne({ _id: d._id }, { $set: { status: next ? 'pending' : 'dead', nextAttemptAt: next ?? undefined, lastError: String(err.message).slice(0, 200), attempts } });
      if (next) stats.retried += 1; else stats.dead += 1;
    }
  }
  return stats;
}

// ---------------- inbox (own notifications only)
export async function listMine(schoolId, userId, query) {
  const { items, meta } = await listScoped(Notification, schoolId, query, { sortFields: ['createdAt'], defaultSort: '-createdAt', extra: { userId, ...(query.unread === 'true' && { readAt: null }) } });
  return { data: { notifications: items, unreadCount: await Notification.countDocuments({ schoolId, userId, readAt: null }) }, meta };
}
export async function markRead(schoolId, userId, id) {
  const n = await Notification.findOneAndUpdate({ _id: id, schoolId, userId }, { $set: { readAt: new Date() } }, { new: true }).lean();
  if (!n) throw AppError.notFound('Notification not found.');
  return { data: { notification: n } };
}
export async function markAllRead(schoolId, userId) {
  const r = await Notification.updateMany({ schoolId, userId, readAt: null }, { $set: { readAt: new Date() } });
  return { data: { marked: r.modifiedCount } };
}
export const getPreferences = async (schoolId, userId) => ({ data: { preferences: { inApp: true, email: true, sms: false, ...((await User.findOne({ _id: userId, schoolId }).select('notificationPreferences').lean())?.notificationPreferences ?? {}) } } });
export async function setPreferences(schoolId, userId, body) {
  const set = Object.fromEntries(Object.entries(body).map(([k, v]) => [`notificationPreferences.${k}`, v]));
  await User.updateOne({ _id: userId, schoolId }, { $set: set });
  return getPreferences(schoolId, userId);
}
export { MAX_ATTEMPTS };

/** Best-effort notification to the logins connected to some students (their own account + verified guardians). Never throws. */
export async function notifyStudentsAudience({ schoolId, studentIds, templateKey, vars, dedupeKey, data, students = true, parents = true }) {
  if (!dbReady()) return { skipped: 'db_not_ready' };
  try {
    const userIds = await userIdsForStudents(schoolId, studentIds, { students, parents });
    return await notifyUsers({ schoolId, userIds, templateKey, vars, dedupeKey, data });
  } catch (err) { logger.error({ err, templateKey, dedupeKey }, 'notifyStudentsAudience failed (business action unaffected)'); return { error: err.message }; }
}
