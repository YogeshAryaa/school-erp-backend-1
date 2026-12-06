import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, assertSameSchoolRef } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { JobRole } from '../jobRoles/model.js';
import { Department } from '../departments/model.js';
import { Staff } from '../staff/model.js';
import { createStaff } from '../staff/service.js';
import { Vacancy, RecruitmentApplication } from './model.js';
import { canMoveApp, offerBlocker } from './rules.js';
import { startOnboarding } from './onboarding.service.js';

const invalid = (path, message) => AppError.validation([{ location: 'body', path, message }]);
const hist = (status, by, note) => ({ status, by, at: new Date(), note });

export const listVacancies = async (schoolId, q) => { const { items, meta } = await listScoped(Vacancy, schoolId, q, { filterFields: ['status'], searchFields: ['title'], sortFields: ['createdAt', 'closesOn'], defaultSort: '-createdAt' }); return { data: { vacancies: items }, meta }; };
export async function createVacancy(schoolId, actorId, body, ctx) {
  if (!(await JobRole.exists({ _id: body.jobRoleId, schoolId, status: 'active' }))) throw invalid('jobRoleId', 'Job role does not exist in this school');
  if (body.departmentId) await assertSameSchoolRef(Department, schoolId, body.departmentId, 'departmentId', { status: 'active' });
  const v = await Vacancy.create({ ...body, schoolId, createdBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'vacancies.create', resourceType: 'vacancy', resourceId: v._id, changes: { title: v.title, openings: v.openings } });
  return { data: { vacancy: v.toObject() } };
}
export async function updateVacancy(schoolId, actorId, id, body, ctx) {
  const v = await getOr404(Vacancy, schoolId, id, 'Vacancy');
  if (['closed', 'filled'].includes(v.status)) throw AppError.conflict('A closed or filled vacancy is read-only.', 'INVALID_STATE_TRANSITION');
  if (body.openings !== undefined && body.openings < v.filledCount) throw invalid('openings', 'Openings cannot be fewer than the people already hired');
  v.set(body); await v.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'vacancies.update', resourceType: 'vacancy', resourceId: id });
  return { data: { vacancy: v.toObject() } };
}
async function vacancyMove(schoolId, actorId, id, from, to, action, ctx) {
  const v = await Vacancy.findOneAndUpdate({ _id: id, schoolId, status: { $in: from } }, { $set: { status: to } }, { new: true });
  if (!v) { await getOr404(Vacancy, schoolId, id, 'Vacancy'); throw AppError.conflict(`This vacancy cannot become ${to}.`, 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action, resourceType: 'vacancy', resourceId: id });
  return { data: { vacancy: v.toObject() } };
}
export const openVacancy = (s, a, id, ctx) => vacancyMove(s, a, id, ['draft'], 'open', 'vacancies.open', ctx);
export const closeVacancy = (s, a, id, ctx) => vacancyMove(s, a, id, ['draft', 'open'], 'closed', 'vacancies.close', ctx);

// Candidate data is restricted to recruitment roles; the list shows names and status only, and every read is audited.
export async function createApplication(schoolId, actorId, body, ctx) {
  const v = await Vacancy.findOne({ _id: body.vacancyId, schoolId, status: 'open' }).lean(); if (!v) throw invalid('vacancyId', 'The vacancy does not exist or is not open');
  let a; try { a = await RecruitmentApplication.create({ ...body, schoolId, createdBy: actorId, history: [hist('received', actorId)] }); } catch (err) { if (err.code === 11000) throw AppError.conflict('This candidate has already applied for this vacancy.', 'DUPLICATE_APPLICATION'); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'applications.create', resourceType: 'recruitment_application', resourceId: a._id, changes: { vacancyId: String(v._id) } });
  return { data: { application: a.toObject() } };
}
export async function listApplications(schoolId, actorId, q, ctx) {
  const { items, meta } = await listScoped(RecruitmentApplication, schoolId, q, { filterFields: ['vacancyId', 'status'], searchFields: ['candidate.firstName', 'candidate.lastName'], sortFields: ['createdAt'], defaultSort: '-createdAt', select: 'vacancyId status candidate.firstName candidate.lastName createdAt' });
  await recordAudit(ctx, { schoolId, actorId, action: 'applications.list', resourceType: 'recruitment_application', changes: { count: items.length } });
  return { data: { applications: items }, meta };
}
export async function getApplication(schoolId, actorId, id, ctx) {
  const a = await getOr404(RecruitmentApplication, schoolId, id, 'Application');
  await recordAudit(ctx, { schoolId, actorId, action: 'applications.read', resourceType: 'recruitment_application', resourceId: id });
  return { data: { application: a.toObject() } };
}
async function appMove(schoolId, actorId, id, to, set, action, ctx, note) {
  const a = await RecruitmentApplication.findOne({ _id: id, schoolId }).lean(); if (!a) throw AppError.notFound('Application not found.');
  if (!canMoveApp(a.status, to)) throw AppError.conflict(`A ${a.status} application cannot become ${to}.`, 'INVALID_STATE_TRANSITION');
  const upd = await RecruitmentApplication.findOneAndUpdate({ _id: id, schoolId, status: a.status }, { $set: { status: to, ...set }, $push: { history: hist(to, actorId, note) } }, { new: true });
  if (!upd) throw AppError.conflict('The application changed concurrently.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action, resourceType: 'recruitment_application', resourceId: id, reason: note, changes: { from: a.status, to } });
  return { before: a, after: upd };
}
export const screen = async (s, a, id, ctx) => ({ data: { application: (await appMove(s, a, id, 'screening', {}, 'applications.screen', ctx)).after.toObject() } });
/** Scheduling the first interview moves the application to "interview". */
export async function scheduleInterview(schoolId, actorId, id, body, ctx) {
  const staff = await Staff.countDocuments({ schoolId, _id: { $in: body.panelStaffIds }, status: 'active' }); if (staff !== new Set(body.panelStaffIds.map(String)).size) throw invalid('panelStaffIds', 'Panel members must be active staff of this school');
  if (body.scheduledAt < new Date(Date.now() - 3600000)) throw invalid('scheduledAt', 'An interview cannot be scheduled in the past');
  const a = await RecruitmentApplication.findOne({ _id: id, schoolId }).lean(); if (!a) throw AppError.notFound('Application not found.');
  if (!['screening', 'interview'].includes(a.status)) throw AppError.conflict('Screen the application before scheduling an interview.', 'INVALID_STATE_TRANSITION');
  const upd = await RecruitmentApplication.findOneAndUpdate({ _id: id, schoolId, status: { $in: ['screening', 'interview'] } }, { $set: { status: 'interview' }, $push: { interviews: body, history: hist('interview', actorId, 'interview scheduled') } }, { new: true });
  if (!upd) throw AppError.conflict('The application changed concurrently.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action: 'applications.schedule_interview', resourceType: 'recruitment_application', resourceId: id });
  return { data: { application: upd.toObject() } };
}
/** Only a panel member records the result of an interview, and only once. */
export async function recordInterviewResult(schoolId, actorId, id, interviewId, body, ctx) {
  const me = await Staff.findOne({ schoolId, userId: actorId }).select('_id').lean();
  const a = await RecruitmentApplication.findOne({ _id: id, schoolId }).lean(); const iv = a?.interviews.find((i) => String(i._id) === String(interviewId)); if (!iv) throw AppError.notFound('Interview not found.');
  if (!me || !iv.panelStaffIds.some((p) => String(p) === String(me._id))) throw AppError.forbidden('Only a member of the interview panel can record its result.');
  const upd = await RecruitmentApplication.findOneAndUpdate({ _id: id, schoolId, interviews: { $elemMatch: { _id: interviewId, result: { $exists: false } } } }, { $set: { 'interviews.$.result': body.result, 'interviews.$.notes': body.notes, 'interviews.$.recordedBy': actorId, 'interviews.$.recordedAt': new Date() } }, { new: true });
  if (!upd) throw AppError.conflict('The result of this interview was already recorded.', 'ALREADY_RECORDED');
  await recordAudit(ctx, { schoolId, actorId, action: 'applications.interview_result', resourceType: 'recruitment_application', resourceId: id, changes: { result: body.result } });
  return { data: { application: upd.toObject() } };
}
export async function makeOffer(schoolId, actorId, id, ctx) {
  const a = await getOr404(RecruitmentApplication, schoolId, id, 'Application'); const blocker = offerBlocker(a.interviews); if (blocker) throw AppError.conflict(blocker, 'OFFER_BLOCKED');
  return { data: { application: (await appMove(schoolId, actorId, id, 'offered', { decision: { outcome: 'offer', by: actorId, at: new Date() } }, 'applications.offer', ctx)).after.toObject() } };
}
export const rejectApplication = async (s, a, id, { reason }, ctx) => ({ data: { application: (await appMove(s, a, id, 'rejected', { decision: { outcome: 'reject', reason, by: a, at: new Date() } }, 'applications.reject', ctx, reason)).after.toObject() } });
export const withdrawApplication = async (s, a, id, { reason }, ctx) => ({ data: { application: (await appMove(s, a, id, 'withdrawn', {}, 'applications.withdraw', ctx, reason)).after.toObject() } });
/**
 * Hire: the application is claimed (offered -> hired) and a vacancy slot is taken atomically (never more hires than openings), then the staff
 * record and onboarding checklist are created. If staff creation fails both claims are undone.
 */
export async function hire(schoolId, actorId, id, body, ctx) {
  const a = await RecruitmentApplication.findOne({ _id: id, schoolId }).lean(); if (!a) throw AppError.notFound('Application not found.');
  if (a.status !== 'offered') throw AppError.conflict('Only a candidate who has been made an offer can be hired.', 'INVALID_STATE_TRANSITION');
  const v = await Vacancy.findOne({ _id: a.vacancyId, schoolId }).lean();
  const slot = await Vacancy.findOneAndUpdate({ _id: a.vacancyId, schoolId, status: 'open', $expr: { $lt: ['$filledCount', '$openings'] } }, { $inc: { filledCount: 1 } }, { new: true });
  if (!slot) throw AppError.conflict('All openings for this vacancy are already filled (or it is closed).', 'VACANCY_FULL');
  const claimed = await RecruitmentApplication.findOneAndUpdate({ _id: id, schoolId, status: 'offered' }, { $set: { status: 'hired' }, $push: { history: hist('hired', actorId) } }, { new: true });
  if (!claimed) { await Vacancy.updateOne({ _id: slot._id }, { $inc: { filledCount: -1 } }); throw AppError.conflict('The application changed concurrently.', 'VERSION_CONFLICT'); }
  try {
    const { data } = await createStaff(schoolId, actorId, { ...(body.employeeCode && { employeeCode: body.employeeCode }), firstName: a.candidate.firstName, lastName: a.candidate.lastName, ...(body.dateOfBirth && { dateOfBirth: body.dateOfBirth }), contact: { ...(a.candidate.email && { email: a.candidate.email }), ...(a.candidate.phone && { phone: a.candidate.phone }) },
      jobRoleId: v.jobRoleId, ...(v.departmentId && { departmentId: v.departmentId }), employmentType: body.employmentType, joiningDate: body.joiningDate }, ctx);
    await RecruitmentApplication.updateOne({ _id: id }, { $set: { hiredStaffId: data.staff._id } });
    if (slot.filledCount >= slot.openings) await Vacancy.updateOne({ _id: slot._id, status: 'open' }, { $set: { status: 'filled' } });
    const onboarding = await startOnboarding(schoolId, actorId, data.staff._id, {}, ctx);
    await recordAudit(ctx, { schoolId, actorId, action: 'applications.hire', resourceType: 'recruitment_application', resourceId: id, changes: { staffId: String(data.staff._id) } });
    return { data: { application: { ...claimed.toObject(), hiredStaffId: data.staff._id }, staff: data.staff, onboarding: onboarding.data.onboarding } };
  } catch (err) {
    await RecruitmentApplication.updateOne({ _id: id, status: 'hired' }, { $set: { status: 'offered' }, $unset: { hiredStaffId: 1 } }); await Vacancy.updateOne({ _id: slot._id }, { $inc: { filledCount: -1 } }); throw err;
  }
}
