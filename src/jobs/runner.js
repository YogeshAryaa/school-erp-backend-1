import crypto from 'node:crypto';
import { logger } from '../config/logger.js';
import { JobLock, JobState } from './model.js';
import { publishDueAnnouncements } from '../modules/announcements/service.js';
import { processDeliveries } from '../modules/notifications/service.js';
import { lockExpiredSessions } from '../modules/attendance/service.js';
import { markAbsences } from '../modules/hr/attendance.service.js';
import { purgeExpiredExports } from '../modules/exports/service.js';
import { remindExpiringTraining } from '../modules/workforce/people.service.js';
import { markOverdueLoans } from '../modules/library/service.js';
import { markOverdueVisitors } from '../modules/security/service.js';
import { escalateUnresolvedTrips } from '../modules/transport/trip.service.js';
import { generateRecurringTasks, escalateOverdueTasks } from '../modules/tasks/schedule.service.js';

const HOLDER = crypto.randomUUID();

/** Single-runner lock across instances: only one process runs the job cycle at a time; an expired lock is taken over. */
export async function acquireLock(name, ttlSec, now = new Date()) {
  const until = new Date(now.getTime() + ttlSec * 1000);
  const taken = await JobLock.findOneAndUpdate({ name, lockedUntil: { $lte: now } }, { $set: { lockedUntil: until, holder: HOLDER } }, { new: true });
  if (taken) return true;
  try { await JobLock.create({ name, lockedUntil: until, holder: HOLDER }); return true; }
  catch (err) { if (err.code === 11000) return false; throw err; }
}
export const releaseLock = (name) => JobLock.updateOne({ name, holder: HOLDER }, { $set: { lockedUntil: new Date(0) } });

export const TASKS = [
  { name: 'announcements', everySec: 60, run: (now) => publishDueAnnouncements(now) },
  { name: 'deliveries', everySec: 0, run: (now) => processDeliveries({ now }) }, // every cycle
  { name: 'attendance-lock', everySec: 600, run: (now) => lockExpiredSessions(now) },
  { name: 'staff-absences', everySec: 600, run: (now) => markAbsences(now) },
  { name: 'exports-cleanup', everySec: 3600, run: (now) => purgeExpiredExports(now) },
  { name: 'training-expiry', everySec: 21600, run: (now) => remindExpiringTraining(now) },
  { name: 'library-overdue', everySec: 3600, run: (now) => markOverdueLoans(now) },
  { name: 'visitors-overdue', everySec: 600, run: (now) => markOverdueVisitors(now) },
  { name: 'transport-escalation', everySec: 60, run: (now) => escalateUnresolvedTrips(now) },
  { name: 'tasks-recurring', everySec: 300, run: (now) => generateRecurringTasks(now) },
  { name: 'tasks-escalation', everySec: 300, run: (now) => escalateOverdueTasks(now) },
];

/** Pure scheduling decision. */
export const isDue = (task, lastRunAt, now) => !task.everySec || !lastRunAt || now - lastRunAt >= task.everySec * 1000;

/** One job cycle. A failing task never blocks the others; results and errors are recorded per task. */
export async function runDueJobs({ now = new Date(), tasks = TASKS } = {}) {
  if (!(await acquireLock('job-runner', 55, now))) return { skipped: 'locked' };
  const results = {};
  try {
    for (const task of tasks) {
      const st = await JobState.findOne({ name: task.name }).lean();
      if (!isDue(task, st?.lastRunAt, now)) continue;
      try {
        results[task.name] = await task.run(now);
        await JobState.updateOne({ name: task.name }, { $set: { lastRunAt: now, lastResult: results[task.name], lastError: null } }, { upsert: true });
      } catch (err) {
        results[task.name] = { error: err.message };
        logger.error({ err, task: task.name }, 'job failed');
        await JobState.updateOne({ name: task.name }, { $set: { lastError: String(err.message).slice(0, 300) } }, { upsert: true });
      }
    }
  } finally { await releaseLock('job-runner'); }
  return results;
}

export function startScheduler(intervalSec) {
  const timer = setInterval(() => { runDueJobs().catch((err) => logger.error({ err }, 'job cycle failed')); }, intervalSec * 1000);
  timer.unref();
  return () => clearInterval(timer);
}
