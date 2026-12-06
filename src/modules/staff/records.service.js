import { AppError } from '../../shared/errors/AppError.js';
import { assertSameSchoolRef, listScoped } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { Department } from '../departments/model.js';
import { Location } from '../locations/model.js';
import { getVisibleStaff, staffScope } from './service.js';
import { Staff } from './model.js';
import { StaffContract, StaffCredential, StaffSalaryRecord, StaffAssignment } from './records.model.js';
import { contractsOverlap, credentialState, expiresWithin, validateContractShape } from './rules.js';

const DAY = 86400000;

// ---------------- contracts (append-only; ended, never edited or deleted)
export async function listContracts(schoolId, grants, id) {
  const staff = await getVisibleStaff(schoolId, grants, id, '_id');
  return { data: { contracts: await StaffContract.find({ schoolId, staffId: staff._id }).sort({ startDate: -1 }).lean() } };
}

export async function addContract(schoolId, grants, actorId, id, body, ctx) {
  validateContractShape(body); // cheap input validation before any lookup
  const staff = await getVisibleStaff(schoolId, grants, id);
  if (['terminated', 'exited'].includes(staff.status)) throw AppError.conflict('Exited staff cannot receive new contracts.', 'INVALID_STATE_TRANSITION');
  const active = await StaffContract.findOne({ schoolId, staffId: staff._id, status: 'active' });
  if (active && contractsOverlap(body, active)) {
    if (!body.supersedePrevious) throw AppError.conflict('An active contract overlaps. Set supersedePrevious to end it the day before.', 'CONTRACT_OVERLAP');
    if (body.startDate <= active.startDate) throw AppError.validation([{ location: 'body', path: 'startDate', message: 'New contract must start after the current one started' }]);
    active.status = 'ended';
    active.endDate = new Date(body.startDate.getTime() - DAY);
    active.endReason = 'superseded';
    active.endedBy = actorId;
    await active.save();
  }
  let c;
  try { c = await StaffContract.create({ schoolId, staffId: staff._id, type: body.type, startDate: body.startDate, endDate: body.endDate ?? null, terms: body.terms, createdBy: actorId }); }
  catch (err) { if (err.code === 11000) throw AppError.conflict('Another active contract exists.', 'CONTRACT_OVERLAP'); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'staff.contract_add', resourceType: 'staff_contract', resourceId: c._id, changes: { staffId: id, type: c.type, superseded: Boolean(active && body.supersedePrevious) } });
  return { data: { contract: c.toObject() } };
}

export async function terminateContract(schoolId, grants, actorId, id, contractId, body, ctx) {
  const staff = await getVisibleStaff(schoolId, grants, id, '_id');
  const c = await StaffContract.findOne({ _id: contractId, schoolId, staffId: staff._id, status: 'active' });
  if (!c) throw AppError.notFound('Active contract not found.');
  if (body.endDate < c.startDate) throw AppError.validation([{ location: 'body', path: 'endDate', message: 'endDate cannot be before the contract started' }]);
  c.status = 'terminated'; c.endDate = body.endDate; c.endReason = body.reason; c.endedBy = actorId;
  await c.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'staff.contract_terminate', resourceType: 'staff_contract', resourceId: contractId, reason: body.reason, changes: { staffId: id } });
  return { data: { contract: c.toObject() } };
}

// ---------------- credentials
const credView = (c, today = new Date()) => ({ ...c, effectiveStatus: credentialState(c, today) });

export async function listCredentials(schoolId, grants, id) {
  const staff = await getVisibleStaff(schoolId, grants, id, '_id');
  const rows = await StaffCredential.find({ schoolId, staffId: staff._id }).sort({ createdAt: -1 }).lean();
  return { data: { credentials: rows.map((c) => credView(c)) } };
}

export async function addCredential(schoolId, grants, actorId, id, body, ctx) {
  const staff = await getVisibleStaff(schoolId, grants, id, '_id');
  const c = await StaffCredential.create({ ...body, schoolId, staffId: staff._id, createdBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'staff.credential_add', resourceType: 'staff_credential', resourceId: c._id, changes: { staffId: id, type: c.type } });
  return { data: { credential: credView(c.toObject()) } };
}

/** Verification is a separate permission, and nobody may verify a credential on their own staff record. */
export async function decideCredential(schoolId, grants, actorId, id, credentialId, decision, reason, ctx) {
  const staff = await getVisibleStaff(schoolId, grants, id, 'userId');
  if (staff.userId && String(staff.userId) === String(actorId)) throw AppError.forbidden('You cannot verify your own credentials.');
  const updated = await StaffCredential.findOneAndUpdate({ _id: credentialId, schoolId, staffId: staff._id, status: 'pending' },
    { $set: { status: decision, verifiedBy: actorId, verifiedAt: new Date(), rejectionReason: decision === 'rejected' ? reason : null } }, { new: true }).lean();
  if (!updated) throw AppError.conflict('Only pending credentials can be reviewed.', 'INVALID_STATE_TRANSITION');
  await recordAudit(ctx, { schoolId, actorId, action: `staff.credential_${decision === 'verified' ? 'verify' : 'reject'}`, resourceType: 'staff_credential', resourceId: credentialId, reason, changes: { staffId: id, type: updated.type } });
  return { data: { credential: credView(updated) } };
}

export async function expiringCredentials(schoolId, grants, { days = '30' }) {
  const scope = staffScope(grants);
  if (scope.mode === 'none') return { data: { credentials: [] } };
  const visible = scope.mode === 'all' ? null : await Staff.find({ schoolId, ...scope.filter }).distinct('_id');
  const n = Math.min(365, Number(days));
  const rows = await StaffCredential.find({ schoolId, status: 'verified', expiresOn: { $gte: new Date(), $lte: new Date(Date.now() + n * DAY) }, ...(visible && { staffId: { $in: visible } }) }).sort({ expiresOn: 1 }).limit(200).lean();
  return { data: { credentials: rows.filter((c) => expiresWithin(c, n)).map((c) => credView(c)), withinDays: n } };
}

// ---------------- salary (separate collection + permission; amounts never written to the audit log)
const salaryView = (r) => ({ id: String(r._id), amountPaise: r.amountPaise, currency: r.currency, effectiveFrom: r.effectiveFrom, reason: r.reason, createdAt: r.createdAt });

export async function getSalary(schoolId, grants, actorId, id, ctx) {
  const staff = await getVisibleStaff(schoolId, grants, id, '_id');
  const history = await StaffSalaryRecord.find({ schoolId, staffId: staff._id }).sort({ effectiveFrom: -1, createdAt: -1 }).lean();
  await recordAudit(ctx, { schoolId, actorId, action: 'staff.salary_read', resourceType: 'staff', resourceId: id });
  const now = new Date();
  const current = history.find((r) => r.effectiveFrom <= now) ?? null;
  return { data: { current: current && salaryView(current), history: history.map(salaryView) } };
}

export async function setSalary(schoolId, grants, actorId, id, body, ctx) {
  const staff = await getVisibleStaff(schoolId, grants, id, '_id');
  const latest = await StaffSalaryRecord.findOne({ schoolId, staffId: staff._id }).sort({ effectiveFrom: -1 }).lean();
  if (latest && body.effectiveFrom < latest.effectiveFrom) throw AppError.validation([{ location: 'body', path: 'effectiveFrom', message: 'Must not be earlier than the latest salary record' }]);
  const rec = await StaffSalaryRecord.create({ ...body, schoolId, staffId: staff._id, createdBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'staff.salary_set', resourceType: 'staff', resourceId: id, reason: body.reason, changes: { recorded: true } });
  return { data: { salary: salaryView(rec) } };
}

// ---------------- operational assignments (effective-dated, append-only history)
export async function listAssignments(schoolId, grants, query) {
  const scope = staffScope(grants);
  if (scope.mode === 'none') return { data: { assignments: [] }, meta: { page: 1, limit: 0, total: 0, totalPages: 0 } };
  const extra = {};
  if (scope.mode === 'filter') extra.staffId = { $in: await Staff.find({ schoolId, ...scope.filter }).distinct('_id') };
  const { items, meta } = await listScoped(StaffAssignment, schoolId, query, { filterFields: ['staffId', 'status', 'type'], sortFields: ['startDate', 'createdAt'], defaultSort: '-startDate', extra });
  return { data: { assignments: items }, meta };
}

export async function createAssignment(schoolId, grants, actorId, body, ctx) {
  const staff = await getVisibleStaff(schoolId, grants, body.staffId, 'status');
  if (!['active', 'suspended'].includes(staff.status)) throw AppError.conflict('Assignments can only be created for current staff.', 'INVALID_STATE_TRANSITION');
  if (body.departmentId) await assertSameSchoolRef(Department, schoolId, body.departmentId, 'departmentId', { status: 'active' });
  if (body.locationId) await assertSameSchoolRef(Location, schoolId, body.locationId, 'locationId', { status: 'active' });
  const a = await StaffAssignment.create({ ...body, schoolId, createdBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'staff.assignment_create', resourceType: 'staff_assignment', resourceId: a._id, changes: { staffId: String(body.staffId), type: a.type } });
  return { data: { assignment: a.toObject() } };
}

export async function endAssignment(schoolId, grants, actorId, id, body, ctx) {
  const existing = await StaffAssignment.findOne({ _id: id, schoolId }).lean();
  if (!existing) throw AppError.notFound('Assignment not found.');
  await getVisibleStaff(schoolId, grants, existing.staffId, '_id'); // scope check; hides out-of-scope as 404
  const endDate = body.endDate ?? new Date();
  if (endDate < existing.startDate) throw AppError.validation([{ location: 'body', path: 'endDate', message: 'endDate cannot be before startDate' }]);
  const a = await StaffAssignment.findOneAndUpdate({ _id: id, schoolId, status: 'active' }, { $set: { status: 'ended', endDate, endedBy: actorId } }, { new: true }).lean();
  if (!a) throw AppError.conflict('Assignment is already ended.', 'INVALID_STATE_TRANSITION');
  await recordAudit(ctx, { schoolId, actorId, action: 'staff.assignment_end', resourceType: 'staff_assignment', resourceId: id });
  return { data: { assignment: a } };
}
