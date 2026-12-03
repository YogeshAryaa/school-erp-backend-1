import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, assertSameSchoolRef } from '../../shared/database/scoped.js';
import { nextSequence, pad } from '../../shared/database/counter.js';
import { recordAudit } from '../audit/service.js';
import { User } from '../users/model.js';
import { SchoolClass } from '../classes/model.js';
import { createApplication } from '../admissions/service.js';
import { AdmissionEnquiry } from './model.js';
import { canMoveEnquiry, normPhone } from './rules.js';

const hist = (status, by, note) => ({ status, by, at: new Date(), note });
export async function createEnquiry(schoolId, actorId, body, ctx) {
  if (body.classApplyingForId) await assertSameSchoolRef(SchoolClass, schoolId, body.classApplyingForId, 'classApplyingForId', { status: 'active' });
  if (body.assignedTo && !(await User.exists({ _id: body.assignedTo, schoolId, status: 'active' }))) throw AppError.validation([{ location: 'body', path: 'assignedTo', message: 'The assignee must be an active user of this school' }]);
  const dup = await AdmissionEnquiry.findOne({ schoolId, open: true, phone: { $regex: `${normPhone(body.phone)}$` }, childName: { $regex: `^${body.childName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' } }).select('enquiryNumber').lean();
  if (dup) throw AppError.conflict(`There is already an open enquiry for this child (${dup.enquiryNumber}).`, 'DUPLICATE_ENQUIRY');
  const e = await AdmissionEnquiry.create({ ...body, schoolId, enquiryNumber: `ENQ-${pad(await nextSequence(schoolId, 'enquiry'), 5)}`, createdBy: actorId, assignedTo: body.assignedTo ?? actorId, history: [hist('new', actorId)] });
  await recordAudit(ctx, { schoolId, actorId, action: 'enquiries.create', resourceType: 'admission_enquiry', resourceId: e._id, changes: { source: e.source } });
  return { data: { enquiry: e.toObject() } };
}
export async function listEnquiries(schoolId, q) { const { items, meta } = await listScoped(AdmissionEnquiry, schoolId, q, { filterFields: ['status', 'source', 'assignedTo'], searchFields: ['parentName', 'childName', 'enquiryNumber'], sortFields: ['createdAt'], defaultSort: '-createdAt' }); return { data: { enquiries: items }, meta }; }
export const getEnquiry = async (schoolId, id) => ({ data: { enquiry: (await getOr404(AdmissionEnquiry, schoolId, id, 'Enquiry')).toObject() } });
export async function updateEnquiry(schoolId, actorId, id, body, ctx) {
  const e = await getOr404(AdmissionEnquiry, schoolId, id, 'Enquiry'); if (!e.open) throw AppError.conflict('A closed enquiry is read-only.', 'INVALID_STATE_TRANSITION'); e.set(body); await e.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'enquiries.update', resourceType: 'admission_enquiry', resourceId: id }); return { data: { enquiry: e.toObject() } };
}
export async function setStatus(schoolId, actorId, id, { status, reason }, ctx) {
  const e = await getOr404(AdmissionEnquiry, schoolId, id, 'Enquiry'); if (!canMoveEnquiry(e.status, status)) throw AppError.conflict(`A ${e.status} enquiry cannot become ${status}.`, 'INVALID_STATE_TRANSITION');
  const upd = await AdmissionEnquiry.findOneAndUpdate({ _id: id, schoolId, status: e.status }, { $set: { status, ...(status === 'lost' && { lostReason: reason, open: false }) }, $push: { history: hist(status, actorId, reason) } }, { new: true });
  if (!upd) throw AppError.conflict('The enquiry changed concurrently.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action: 'enquiries.status', resourceType: 'admission_enquiry', resourceId: id, reason, changes: { from: e.status, to: status } }); return { data: { enquiry: upd.toObject() } };
}
export async function addFollowUp(schoolId, actorId, id, body, ctx) {
  const upd = await AdmissionEnquiry.findOneAndUpdate({ _id: id, schoolId, open: true }, { $push: { followUps: { ...body, by: actorId } } }, { new: true }); if (!upd) throw AppError.notFound('Open enquiry not found.');
  await recordAudit(ctx, { schoolId, actorId, action: 'enquiries.follow_up', resourceType: 'admission_enquiry', resourceId: id }); return { data: { enquiry: upd.toObject() } };
}
export async function doneFollowUp(schoolId, actorId, id, followUpId) {
  const upd = await AdmissionEnquiry.findOneAndUpdate({ _id: id, schoolId, followUps: { $elemMatch: { _id: followUpId, doneAt: { $exists: false } } } }, { $set: { 'followUps.$.doneAt': new Date(), 'followUps.$.doneBy': actorId } }, { new: true });
  if (!upd) throw AppError.conflict('That follow-up does not exist or is already done.', 'INVALID_STATE_TRANSITION'); return { data: { enquiry: upd.toObject() } };
}
/** Follow-ups that are due and not done, oldest first. */
export async function dueFollowUps(schoolId, actorId) {
  const rows = await AdmissionEnquiry.find({ schoolId, open: true, assignedTo: actorId, followUps: { $elemMatch: { dueAt: { $lte: new Date() }, doneAt: { $exists: false } } } }).select('enquiryNumber parentName childName phone followUps').limit(100).lean();
  return { data: { followUps: rows.flatMap((e) => e.followUps.filter((f) => !f.doneAt && f.dueAt <= new Date()).map((f) => ({ enquiryId: e._id, enquiryNumber: e.enquiryNumber, parentName: e.parentName, childName: e.childName, followUpId: f._id, dueAt: f.dueAt, note: f.note }))).sort((a, b) => a.dueAt - b.dueAt) } };
}
/** Converting links an enquiry to a real admission application (the full form comes from the caller); a failure undoes the claim. */
export async function convertEnquiry(schoolId, actorId, id, body, ctx) {
  const claimed = await AdmissionEnquiry.findOneAndUpdate({ _id: id, schoolId, open: true, status: { $in: ['contacted', 'visit_scheduled', 'visited', 'application_started'] } }, { $set: { status: 'converted', open: false }, $push: { history: hist('converted', actorId) } }, { new: true });
  if (!claimed) throw AppError.conflict('Only an open, contacted enquiry can be converted.', 'INVALID_STATE_TRANSITION');
  try { const { data } = await createApplication(schoolId, actorId, body, ctx); await AdmissionEnquiry.updateOne({ _id: id }, { $set: { convertedApplicationId: data.application._id } }); return { data: { enquiry: { ...claimed.toObject(), convertedApplicationId: data.application._id }, application: data.application } }; }
  catch (err) { await AdmissionEnquiry.updateOne({ _id: id, status: 'converted' }, { $set: { status: claimed.history.at(-2)?.status ?? 'contacted', open: true }, $pop: { history: 1 } }); throw err; }
}
