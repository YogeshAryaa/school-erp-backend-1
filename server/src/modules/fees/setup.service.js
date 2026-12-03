import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, assertSameSchoolRef, changedFields } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { AcademicSession } from '../academicSessions/model.js';
import { SchoolClass } from '../classes/model.js';
import { Enrollment } from '../enrollments/model.js';
import { Student } from '../students/model.js';
import { SchoolSettings } from '../schools/settings.model.js';
import { FeeCategory, FeeStructure, FeeAssignment, FeeConcession, FeeInvoice } from './model.js';

const invalid = (path, message) => AppError.validation([{ location: 'body', path, message }]);

// ---------------- categories
export const listCategories = async (schoolId, q) => { const { items, meta } = await listScoped(FeeCategory, schoolId, q, { filterFields: ['type', 'status'], searchFields: ['name', 'code'], sortFields: ['name', 'code'], defaultSort: 'name' }); return { data: { categories: items }, meta }; };
export async function createCategory(schoolId, actorId, body, ctx) {
  const c = await FeeCategory.create({ ...body, schoolId });
  await recordAudit(ctx, { schoolId, actorId, action: 'fee_categories.create', resourceType: 'fee_category', resourceId: c._id, changes: { code: c.code } });
  return { data: { category: c.toObject() } };
}
export async function updateCategory(schoolId, actorId, id, body, ctx) {
  const c = await getOr404(FeeCategory, schoolId, id, 'Fee category'); const before = c.toObject(); c.set(body); await c.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'fee_categories.update', resourceType: 'fee_category', resourceId: id, changes: changedFields(before, c.toObject(), ['name', 'type']) });
  return { data: { category: c.toObject() } };
}
export async function archiveCategory(schoolId, actorId, id, ctx) {
  const c = await getOr404(FeeCategory, schoolId, id, 'Fee category');
  if (await FeeStructure.exists({ schoolId, status: { $in: ['draft', 'active'] }, 'items.categoryId': c._id })) throw AppError.conflict('Used by a live fee structure.', 'HAS_ACTIVE_CHILDREN');
  c.status = 'archived'; await c.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'fee_categories.archive', resourceType: 'fee_category', resourceId: id });
  return { data: { category: c.toObject() } };
}

// ---------------- structures (active structures are immutable: archive and replace)
async function validateStructure(schoolId, body) {
  const session = await AcademicSession.findOne({ _id: body.academicSessionId, schoolId }).lean();
  if (!session) throw invalid('academicSessionId', 'Academic session does not exist in this school');
  if (['closed', 'archived'].includes(session.status)) throw AppError.conflict('This academic session is closed.', 'SESSION_CLOSED');
  const ids = [...new Set(body.items.map((i) => String(i.categoryId)))];
  if (await FeeCategory.countDocuments({ _id: { $in: ids }, schoolId, status: 'active' }) !== ids.length) throw invalid('items.categoryId', 'One or more fee categories do not exist in this school');
  for (const [i, inst] of body.installments.entries()) if (inst.dueDate < session.startDate || inst.dueDate > session.endDate) throw invalid(`installments.${i}.dueDate`, 'Due date must fall within the academic session');
}
export const listStructures = async (schoolId, q) => { const { items, meta } = await listScoped(FeeStructure, schoolId, q, { filterFields: ['academicSessionId', 'classId', 'status'], searchFields: ['name'], sortFields: ['name', 'createdAt'], defaultSort: '-createdAt' }); return { data: { structures: items }, meta }; };
export const getStructure = async (schoolId, id) => ({ data: { structure: (await getOr404(FeeStructure, schoolId, id, 'Fee structure')).toObject() } });
export async function createStructure(schoolId, actorId, body, ctx) {
  await assertSameSchoolRef(SchoolClass, schoolId, body.classId, 'classId', { status: 'active' });
  await validateStructure(schoolId, body);
  const s = await FeeStructure.create({ ...body, schoolId, createdBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'fee_structures.create', resourceType: 'fee_structure', resourceId: s._id, changes: { name: s.name } });
  return { data: { structure: s.toObject() } };
}
export async function updateStructure(schoolId, actorId, id, body, ctx) {
  const s = await getOr404(FeeStructure, schoolId, id, 'Fee structure');
  if (s.status !== 'draft') throw AppError.conflict('Only draft fee structures can be edited. Archive this one and create a replacement.', 'STRUCTURE_LOCKED');
  await validateStructure(schoolId, { academicSessionId: s.academicSessionId, items: body.items ?? s.items, installments: body.installments ?? s.installments });
  s.set(body); await s.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'fee_structures.update', resourceType: 'fee_structure', resourceId: id, changes: { fields: Object.keys(body) } });
  return { data: { structure: s.toObject() } };
}
async function setStructureStatus(schoolId, actorId, id, from, to, ctx) {
  const s = await FeeStructure.findOneAndUpdate({ _id: id, schoolId, status: { $in: from } }, { $set: { status: to } }, { new: true });
  if (!s) { await getOr404(FeeStructure, schoolId, id, 'Fee structure'); throw AppError.conflict(`Cannot change this structure to ${to}.`, 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action: `fee_structures.${to}`, resourceType: 'fee_structure', resourceId: id });
  return { data: { structure: s.toObject() } };
}
export const activateStructure = (s, a, id, ctx) => setStructureStatus(s, a, id, ['draft'], 'active', ctx);
export const archiveStructure = (s, a, id, ctx) => setStructureStatus(s, a, id, ['draft', 'active'], 'archived', ctx);

// ---------------- assignments
export const listAssignments = async (schoolId, q) => { const { items, meta } = await listScoped(FeeAssignment, schoolId, q, { filterFields: ['feeStructureId', 'studentId', 'status'], sortFields: ['createdAt'], defaultSort: '-createdAt' }); return { data: { assignments: items }, meta }; };

export async function assign(schoolId, actorId, { feeStructureId, studentIds, sectionId }, ctx) {
  const structure = await FeeStructure.findOne({ _id: feeStructureId, schoolId, status: 'active' }).lean();
  if (!structure) throw invalid('feeStructureId', 'Fee structure not found or not active');
  const base = { schoolId, academicSessionId: structure.academicSessionId, classId: structure.classId, status: 'active' };
  const enrollments = await Enrollment.find(sectionId ? { ...base, sectionId } : { ...base, studentId: { $in: studentIds } }).select('studentId').lean();
  const eligible = new Set(enrollments.map((e) => String(e.studentId)));
  if (studentIds) { const missing = studentIds.filter((id) => !eligible.has(String(id))); if (missing.length) { const e = AppError.validation([{ location: 'body', path: 'studentIds', message: `${missing.length} student(s) are not enrolled in this structure's class and session` }]); e.details.push(...missing.map((m) => ({ path: 'studentId', message: m }))); throw e; } }
  const docs = [...eligible].map((studentId) => ({ schoolId, studentId, academicSessionId: structure.academicSessionId, feeStructureId, createdBy: actorId }));
  let created = 0;
  if (docs.length) await FeeAssignment.insertMany(docs, { ordered: false }).then((r) => { created = r.length; }).catch((err) => { if (err.code !== 11000 && !err.writeErrors?.every((w) => (w.err?.code ?? w.code) === 11000)) throw err; created = err.insertedDocs?.length ?? err.result?.insertedCount ?? 0; });
  await recordAudit(ctx, { schoolId, actorId, action: 'fee_assignments.assign', resourceType: 'fee_structure', resourceId: feeStructureId, changes: { requested: docs.length } });
  return { data: { requested: docs.length, created, alreadyAssigned: docs.length - created } };
}
export async function cancelAssignment(schoolId, actorId, id, ctx) {
  const a = await getOr404(FeeAssignment, schoolId, id, 'Fee assignment');
  if (await FeeInvoice.exists({ schoolId, studentId: a.studentId, feeStructureId: a.feeStructureId })) throw AppError.conflict('Invoices already exist for this assignment. Void them instead.', 'HAS_ACTIVE_CHILDREN');
  a.status = 'cancelled'; await a.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'fee_assignments.cancel', resourceType: 'fee_assignment', resourceId: id });
  return { data: { assignment: a.toObject() } };
}

// ---------------- concessions (approval per school policy; applied at invoice generation, never retroactively)
export const listConcessions = async (schoolId, q) => { const { items, meta } = await listScoped(FeeConcession, schoolId, q, { filterFields: ['studentId', 'academicSessionId', 'status'], sortFields: ['createdAt'], defaultSort: '-createdAt' }); return { data: { concessions: items }, meta }; };
export async function requestConcession(schoolId, actorId, body, ctx) {
  await assertSameSchoolRef(Student, schoolId, body.studentId, 'studentId');
  await assertSameSchoolRef(AcademicSession, schoolId, body.academicSessionId, 'academicSessionId');
  if (body.categoryId) await assertSameSchoolRef(FeeCategory, schoolId, body.categoryId, 'categoryId');
  const settings = await SchoolSettings.findOne({ schoolId }).lean();
  const needsApproval = settings?.approvals?.feeConcession?.required ?? true;
  const c = await FeeConcession.create({ ...body, schoolId, requestedBy: actorId, status: needsApproval ? 'pending' : 'approved', ...(needsApproval ? {} : { decidedBy: actorId, decidedAt: new Date() }) });
  await recordAudit(ctx, { schoolId, actorId, action: 'fee_concessions.request', resourceType: 'fee_concession', resourceId: c._id, reason: body.reason, changes: { type: c.type, status: c.status } });
  return { data: { concession: c.toObject() } };
}
export async function decideConcession(schoolId, actorId, id, decision, note, ctx) {
  const c = await getOr404(FeeConcession, schoolId, id, 'Concession');
  if (decision !== 'revoked' && String(c.requestedBy) === String(actorId)) throw AppError.forbidden('A concession must be decided by someone other than the requester.', 'SEPARATION_OF_DUTIES');
  const from = decision === 'revoked' ? 'approved' : 'pending';
  const updated = await FeeConcession.findOneAndUpdate({ _id: id, schoolId, status: from }, { $set: { status: decision, decidedBy: actorId, decidedAt: new Date(), decisionNote: note } }, { new: true });
  if (!updated) throw AppError.conflict(`Only ${from} concessions can be ${decision}.`, 'INVALID_STATE_TRANSITION');
  await recordAudit(ctx, { schoolId, actorId, action: `fee_concessions.${decision}`, resourceType: 'fee_concession', resourceId: id, reason: note });
  return { data: { concession: updated.toObject() } };
}
