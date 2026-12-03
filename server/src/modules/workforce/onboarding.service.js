import { AppError } from '../../shared/errors/AppError.js';
import { recordAudit } from '../audit/service.js';
import { assertStaffVisible } from '../hr/access.js';
import { Staff } from '../staff/model.js';
import { OnboardingCase } from './model.js';
import { DEFAULT_ONBOARDING, onboardingProblem } from './rules.js';

/** One active onboarding case per person. Called by HR, and automatically when a candidate is hired. */
export async function startOnboarding(schoolId, actorId, staffId, { assignedTo, dueDate }, ctx) {
  if (!(await Staff.exists({ _id: staffId, schoolId }))) throw AppError.notFound('Staff member not found.');
  let c; try { c = await OnboardingCase.create({ schoolId, staffId, checklist: DEFAULT_ONBOARDING.map((i) => ({ ...i, required: i.required ?? true, done: false })), assignedTo, dueDate, createdBy: actorId }); } catch (err) { if (err.code === 11000) throw AppError.conflict('This person already has an active onboarding case.', 'ALREADY_EXISTS'); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'onboarding.start', resourceType: 'onboarding_case', resourceId: c._id, changes: { staffId: String(staffId) } });
  return { data: { onboarding: c.toObject() } };
}
export async function getOnboarding(schoolId, grants, staffId) {
  await assertStaffVisible(schoolId, grants, staffId);
  return { data: { onboarding: await OnboardingCase.findOne({ schoolId, staffId, active: true }).lean() ?? (await OnboardingCase.findOne({ schoolId, staffId }).sort({ createdAt: -1 }).lean()) } };
}
export async function setItem(schoolId, actorId, id, code, { done }, ctx) {
  const c = await OnboardingCase.findOne({ _id: id, schoolId, active: true }); if (!c) throw AppError.notFound('Onboarding case not found.');
  if (c.status === 'completed') throw AppError.conflict('A completed onboarding case is read-only.', 'INVALID_STATE_TRANSITION');
  const upd = await OnboardingCase.findOneAndUpdate({ _id: id, schoolId, active: true, status: { $ne: 'completed' }, 'checklist.code': code }, { $set: { 'checklist.$.done': done, 'checklist.$.doneAt': done ? new Date() : null, 'checklist.$.doneBy': done ? actorId : null, status: 'inProgress' } }, { new: true });
  if (!upd) throw AppError.notFound('Checklist item not found.');
  await recordAudit(ctx, { schoolId, actorId, action: 'onboarding.item', resourceType: 'onboarding_case', resourceId: id, changes: { code, done } });
  return { data: { onboarding: upd.toObject() } };
}
export async function completeOnboarding(schoolId, actorId, id, ctx) {
  const c = await OnboardingCase.findOne({ _id: id, schoolId, active: true }).lean(); if (!c) throw AppError.notFound('Onboarding case not found.');
  const p = onboardingProblem(c.checklist); if (p) throw AppError.conflict(p, 'CHECKLIST_INCOMPLETE');
  const upd = await OnboardingCase.findOneAndUpdate({ _id: id, schoolId, status: { $in: ['pending', 'inProgress', 'blocked'] } }, { $set: { status: 'completed', completedAt: new Date(), active: false } }, { new: true });
  if (!upd) throw AppError.conflict('The case changed concurrently.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action: 'onboarding.complete', resourceType: 'onboarding_case', resourceId: id });
  return { data: { onboarding: upd.toObject() } };
}
export async function blockOnboarding(schoolId, actorId, id, { reason }, ctx) {
  const upd = await OnboardingCase.findOneAndUpdate({ _id: id, schoolId, active: true, status: { $in: ['pending', 'inProgress'] } }, { $set: { status: 'blocked', blockedReason: reason } }, { new: true });
  if (!upd) throw AppError.conflict('Only an open onboarding case can be blocked.', 'INVALID_STATE_TRANSITION');
  await recordAudit(ctx, { schoolId, actorId, action: 'onboarding.block', resourceType: 'onboarding_case', resourceId: id, reason });
  return { data: { onboarding: upd.toObject() } };
}
