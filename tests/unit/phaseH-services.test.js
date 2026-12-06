import { describe, it, expect, afterEach, vi } from 'vitest';
import mongoose from 'mongoose';
import { fluent } from '../helpers/fluent.js';
import { notifyUsers, processDeliveries, notifyStudentsAudience } from '../../src/modules/notifications/service.js';
import { Notification, NotificationDelivery } from '../../src/modules/notifications/model.js';
import { User } from '../../src/modules/users/model.js';
import { SchoolSettings } from '../../src/modules/schools/settings.model.js';
import * as providers from '../../src/modules/notifications/providers.js';
import { JobLock, JobState } from '../../src/jobs/model.js';
import { acquireLock, runDueJobs } from '../../src/jobs/runner.js';

afterEach(() => vi.restoreAllMocks());
const SCHOOL = '64b7f0c2a1b2c3d4e5f60001';
const ready = (v = true) => vi.spyOn(mongoose.connection, 'readyState', 'get').mockReturnValue(v ? 1 : 0);
const user = (o = {}) => ({ _id: `u${Math.random()}`, preferredLanguage: 'en', email: 'p@x.in', phone: '9876543210', notificationPreferences: {}, ...o });

describe('notifyUsers (best effort, idempotent, private)', () => {
  it('does nothing and never throws when the database is not ready', async () => {
    ready(false); const find = vi.spyOn(User, 'find');
    expect(await notifyUsers({ schoolId: SCHOOL, userIds: ['a'], templateKey: 'results_published', dedupeKey: 'k' })).toMatchObject({ skipped: 'db_not_ready' });
    expect(find).not.toHaveBeenCalled();
  });
  it('never throws when something fails: the business action is unaffected', async () => {
    ready(); vi.spyOn(SchoolSettings, 'findOne').mockImplementation(() => { throw new Error('db exploded'); });
    const r = await notifyUsers({ schoolId: SCHOOL, userIds: ['a'], templateKey: 'results_published', dedupeKey: 'k' });
    expect(r.error).toBe('db exploded');
  });
  it('writes in-app rows and outbox rows idempotently ($setOnInsert on a (user, dedupeKey) filter), in each user\'s language', async () => {
    ready(); vi.spyOn(SchoolSettings, 'findOne').mockReturnValue(fluent({ notifications: { sms: true } }));
    const en = user({ _id: 'en1' }); const hi = user({ _id: 'hi1', preferredLanguage: 'hi', notificationPreferences: { sms: true } });
    vi.spyOn(User, 'find').mockReturnValue(fluent([en, hi]));
    const inApp = vi.spyOn(Notification, 'bulkWrite').mockResolvedValue({ upsertedCount: 2 }); const out = vi.spyOn(NotificationDelivery, 'bulkWrite').mockResolvedValue({ upsertedCount: 3 });
    const r = await notifyUsers({ schoolId: SCHOOL, userIds: ['en1', 'hi1', 'en1'], templateKey: 'homework_published', vars: { subject: 'Maths' }, dedupeKey: 'homework:1:published', data: { homeworkId: '1' } });
    expect(r).toMatchObject({ inApp: 2, queued: 3, error: null });
    const ops = inApp.mock.calls[0][0];
    expect(ops).toHaveLength(2);
    for (const op of ops) { expect(op.updateOne.filter.dedupeKey).toBe('homework:1:published'); expect(op.updateOne.upsert).toBe(true); expect(Object.keys(op.updateOne.update)).toEqual(['$setOnInsert']); }
    expect(ops.find((o) => String(o.updateOne.filter.userId) === 'hi1').updateOne.update.$setOnInsert.title).toBe('नया गृहकार्य: Maths');
    expect(ops.find((o) => String(o.updateOne.filter.userId) === 'en1').updateOne.update.$setOnInsert.title).toBe('New homework: Maths');
    const queued = out.mock.calls[0][0].map((o) => `${o.updateOne.filter.userId}:${o.updateOne.filter.channel}`).sort();
    expect(queued).toEqual(['en1:email', 'hi1:email', 'hi1:sms']); // sms only where BOTH school and user opted in
  });
  it('skips users with notifications switched off and queues nothing for them', async () => {
    ready(); vi.spyOn(SchoolSettings, 'findOne').mockReturnValue(fluent(null));
    vi.spyOn(User, 'find').mockReturnValue(fluent([user({ _id: 'quiet', email: undefined, notificationPreferences: { inApp: false } })]));
    const inApp = vi.spyOn(Notification, 'bulkWrite'); const out = vi.spyOn(NotificationDelivery, 'bulkWrite');
    await notifyUsers({ schoolId: SCHOOL, userIds: ['quiet'], templateKey: 'results_published', dedupeKey: 'k' });
    expect(inApp).not.toHaveBeenCalled(); expect(out).not.toHaveBeenCalled();
  });
  it('only active users of THIS school are looked up', async () => {
    ready(); vi.spyOn(SchoolSettings, 'findOne').mockReturnValue(fluent(null)); const find = vi.spyOn(User, 'find').mockReturnValue(fluent([]));
    await notifyUsers({ schoolId: SCHOOL, userIds: ['a'], templateKey: 'results_published', dedupeKey: 'k' });
    expect(find.mock.calls[0][0]).toMatchObject({ schoolId: SCHOOL, status: 'active' });
  });
  it('notifyStudentsAudience is also best effort', async () => {
    ready(false); expect(await notifyStudentsAudience({ schoolId: SCHOOL, studentIds: ['s'], templateKey: 'results_published', dedupeKey: 'k' })).toMatchObject({ skipped: 'db_not_ready' });
  });
});

describe('processDeliveries (outbox worker)', () => {
  const row = (o = {}) => ({ _id: 'd1', channel: 'email', to: 'p@x.in', subject: 's', body: 'b', attempts: 0, ...o });
  const queue = (rows) => { const q = [...rows]; vi.spyOn(NotificationDelivery, 'findOneAndUpdate').mockImplementation(async () => q.shift() ?? null); };
  it('recovers rows stuck in "sending" from a crashed worker, then sends and marks them sent', async () => {
    const recover = vi.spyOn(NotificationDelivery, 'updateMany').mockResolvedValue({}); const upd = vi.spyOn(NotificationDelivery, 'updateOne').mockResolvedValue({});
    queue([row(), row({ _id: 'd2', channel: 'sms' })]); const mail = vi.spyOn(providers, 'sendEmail').mockResolvedValue(); const sms = vi.spyOn(providers, 'sendSms').mockResolvedValue();
    const stats = await processDeliveries({ now: new Date('2026-11-01T00:00:00Z') });
    expect(stats).toEqual({ sent: 2, retried: 0, dead: 0 }); expect(recover.mock.calls[0][0].status).toBe('sending');
    expect(mail).toHaveBeenCalledTimes(1); expect(sms).toHaveBeenCalledTimes(1);
    expect(upd.mock.calls[0][1].$set.status).toBe('sent');
  });
  it('a failing provider schedules a retry with backoff; the claim only takes due pending rows', async () => {
    vi.spyOn(NotificationDelivery, 'updateMany').mockResolvedValue({}); const upd = vi.spyOn(NotificationDelivery, 'updateOne').mockResolvedValue({});
    queue([row({ attempts: 1 })]); vi.spyOn(providers, 'sendEmail').mockRejectedValue(new Error('smtp down'));
    const now = new Date('2026-11-01T00:00:00Z'); const stats = await processDeliveries({ now });
    expect(stats.retried).toBe(1);
    const set = upd.mock.calls[0][1].$set;
    expect([set.status, set.attempts, set.lastError]).toEqual(['pending', 2, 'smtp down']); expect(set.nextAttemptAt - now).toBe(5 * 60000);
    const claim = NotificationDelivery.findOneAndUpdate.mock.calls[0][0];
    expect(claim).toMatchObject({ status: 'pending' }); expect(claim.nextAttemptAt.$lte).toEqual(now);
  });
  it('after the last attempt a delivery is dead-lettered, not retried forever', async () => {
    vi.spyOn(NotificationDelivery, 'updateMany').mockResolvedValue({}); const upd = vi.spyOn(NotificationDelivery, 'updateOne').mockResolvedValue({});
    queue([row({ attempts: 5 })]); vi.spyOn(providers, 'sendEmail').mockRejectedValue(new Error('still down'));
    expect((await processDeliveries({})).dead).toBe(1); expect(upd.mock.calls[0][1].$set.status).toBe('dead');
  });
});

describe('job runner', () => {
  it('lock: take over an expired lock, create the first one, or lose to another instance', async () => {
    vi.spyOn(JobLock, 'findOneAndUpdate').mockResolvedValueOnce({ name: 'x' });
    expect(await acquireLock('x', 55)).toBe(true);
    JobLock.findOneAndUpdate.mockResolvedValueOnce(null); vi.spyOn(JobLock, 'create').mockResolvedValueOnce({});
    expect(await acquireLock('x', 55)).toBe(true);
    JobLock.findOneAndUpdate.mockResolvedValueOnce(null); JobLock.create.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 11000 }));
    expect(await acquireLock('x', 55)).toBe(false);
  });
  it('does nothing while another instance holds the lock', async () => {
    vi.spyOn(JobLock, 'findOneAndUpdate').mockResolvedValue(null); vi.spyOn(JobLock, 'create').mockRejectedValue(Object.assign(new Error('dup'), { code: 11000 }));
    const run = vi.fn();
    expect(await runDueJobs({ tasks: [{ name: 't', everySec: 0, run }] })).toEqual({ skipped: 'locked' }); expect(run).not.toHaveBeenCalled();
  });
  it('a failing task is recorded and does not stop the other tasks; not-yet-due tasks are skipped; the lock is always released', async () => {
    vi.spyOn(JobLock, 'findOneAndUpdate').mockResolvedValue({ name: 'job-runner' }); const rel = vi.spyOn(JobLock, 'updateOne').mockResolvedValue({});
    const now = new Date('2026-11-01T10:00:00Z');
    vi.spyOn(JobState, 'findOne').mockImplementation((f) => fluent(f.name === 'recent' ? { lastRunAt: new Date(now.getTime() - 10_000) } : null));
    const state = vi.spyOn(JobState, 'updateOne').mockResolvedValue({});
    const ok = vi.fn(async () => ({ done: 1 })); const bad = vi.fn(async () => { throw new Error('boom'); }); const skipped = vi.fn();
    const out = await runDueJobs({ now, tasks: [{ name: 'bad', everySec: 0, run: bad }, { name: 'ok', everySec: 0, run: ok }, { name: 'recent', everySec: 60, run: skipped }] });
    expect(out).toEqual({ bad: { error: 'boom' }, ok: { done: 1 } }); expect(skipped).not.toHaveBeenCalled();
    expect(state.mock.calls.some(([f, u]) => f.name === 'bad' && u.$set.lastError === 'boom')).toBe(true);
    expect(rel).toHaveBeenCalledWith({ name: 'job-runner', holder: expect.any(String) }, { $set: { lockedUntil: new Date(0) } });
  });
});
