import mongoose from 'mongoose';
import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, changedFields } from '../../shared/database/scoped.js';
import { nextSequence, pad } from '../../shared/database/counter.js';
import { recordAudit } from '../audit/service.js';
import { Staff } from '../staff/model.js';
import { StaffSalaryRecord } from '../staff/records.model.js';
import { StaffAttendance, LeaveRequest, LeaveType } from '../hr/model.js';
import { hrContext, workingDays } from '../hr/context.js';
import { assertStaffVisible, requireOwnStaff, visibleStaffIds } from '../hr/access.js';
import { SalaryPlan, StaffSalaryAssignment, PayrollRun, PayrollRecord, PayrollAdjustment } from './model.js';
import { PLAN_PROBLEMS, approverAllowed, canMoveRun, computePay, periodBounds, sumRecords } from './rules.js';

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const invalid = (path, message) => AppError.validation([{ location: 'body', path, message }]);
const hist = (status, by, note) => ({ status, by, at: new Date(), note });

export const listPlans = async (schoolId, q) => { const { items, meta } = await listScoped(SalaryPlan, schoolId, q, { filterFields: ['status'], searchFields: ['name'], sortFields: ['name', 'effectiveFrom'], defaultSort: '-effectiveFrom' }); return { data: { plans: items }, meta }; };
export const getPlan = async (schoolId, id) => ({ data: { plan: (await getOr404(SalaryPlan, schoolId, id, 'Salary plan')).toObject() } });
export async function createPlan(schoolId, actorId, body, ctx) {
  const problems = PLAN_PROBLEMS(body.components); if (problems.length) throw AppError.validation(problems.map((message) => ({ location: 'body', path: 'components', message })));
  let p; try { p = await SalaryPlan.create({ ...body, schoolId, createdBy: actorId }); } catch (err) { if (err.code === 11000) throw AppError.conflict('A plan with this name and effective date exists.', 'DUPLICATE'); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'salary_plans.create', resourceType: 'salary_plan', resourceId: p._id, changes: { name: p.name } });
  return { data: { plan: p.toObject() } };
}
/** Only a draft can be edited; an active plan is versioned by creating a new one. */
export async function updatePlan(schoolId, actorId, id, body, ctx) {
  const p = await getOr404(SalaryPlan, schoolId, id, 'Salary plan');
  if (p.status !== 'draft') throw AppError.conflict('An active or retired plan cannot be edited. Create a new version with a later effective date.', 'PLAN_LOCKED');
  if (body.components) { const pr = PLAN_PROBLEMS(body.components); if (pr.length) throw AppError.validation(pr.map((message) => ({ location: 'body', path: 'components', message }))); }
  const before = p.toObject(); p.set(body); await p.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'salary_plans.update', resourceType: 'salary_plan', resourceId: id, changes: changedFields(before, p.toObject(), ['name', 'effectiveFrom', 'effectiveUntil', 'overtimeRateMinorPerHour']) });
  return { data: { plan: p.toObject() } };
}
export async function activatePlan(schoolId, actorId, id, ctx) {
  const p = await getOr404(SalaryPlan, schoolId, id, 'Salary plan'); const pr = PLAN_PROBLEMS(p.components); if (pr.length) throw AppError.validation(pr.map((message) => ({ location: 'body', path: 'components', message })));
  const upd = await SalaryPlan.findOneAndUpdate({ _id: id, schoolId, status: 'draft' }, { $set: { status: 'active' } }, { new: true });
  if (!upd) throw AppError.conflict('Only a draft plan can be activated.', 'INVALID_STATE_TRANSITION');
  await recordAudit(ctx, { schoolId, actorId, action: 'salary_plans.activate', resourceType: 'salary_plan', resourceId: id });
  return { data: { plan: upd.toObject() } };
}
export async function retirePlan(schoolId, actorId, id, ctx) {
  const upd = await SalaryPlan.findOneAndUpdate({ _id: id, schoolId, status: 'active' }, { $set: { status: 'retired' } }, { new: true });
  if (!upd) throw AppError.conflict('Only an active plan can be retired.', 'INVALID_STATE_TRANSITION');
  await recordAudit(ctx, { schoolId, actorId, action: 'salary_plans.retire', resourceType: 'salary_plan', resourceId: id });
  return { data: { plan: upd.toObject() } };
}
/** Links staff to an ACTIVE plan from a date. History is appended, never rewritten; the run uses the one in force at period end. */
export async function assignPlan(schoolId, grants, actorId, id, { staffIds, effectiveFrom }, ctx) {
  const plan = await SalaryPlan.findOne({ _id: id, schoolId, status: 'active' }).lean(); if (!plan) throw AppError.conflict('Only an active plan can be assigned.', 'INVALID_STATE_TRANSITION');
  const unique = [...new Set(staffIds.map(String))]; const ids = await visibleStaffIds(schoolId, grants);
  if (ids && unique.some((s) => !ids.some((x) => String(x) === s))) throw AppError.notFound('Staff member not found.');
  if (await Staff.countDocuments({ _id: { $in: unique }, schoolId }) !== unique.length) throw invalid('staffIds', 'One or more staff do not exist in this school');
  let assigned = 0;
  for (const s of unique) { try { await StaffSalaryAssignment.create({ schoolId, staffId: s, salaryPlanId: plan._id, effectiveFrom, assignedBy: actorId }); assigned += 1; } catch (err) { if (err.code !== 11000) throw err; } }
  await recordAudit(ctx, { schoolId, actorId, action: 'salary_plans.assign', resourceType: 'salary_plan', resourceId: id, changes: { staff: unique.length, assigned } });
  return { data: { assigned, alreadyAssigned: unique.length - assigned } };
}

const loadRun = async (schoolId, id) => { const r = await PayrollRun.findOne({ _id: id, schoolId }); if (!r) throw AppError.notFound('Payroll run not found.'); return r; };
async function moveRun(schoolId, actorId, run, to, set, action, ctx, note) {
  if (!canMoveRun(run.status, to)) throw AppError.conflict(`A ${run.status} run cannot become ${to}.`, 'INVALID_STATE_TRANSITION');
  const upd = await PayrollRun.findOneAndUpdate({ _id: run._id, schoolId, status: run.status }, { $set: { status: to, ...set }, $push: { history: hist(to, actorId, note) } }, { new: true });
  if (!upd) throw AppError.conflict('The run changed concurrently.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action, resourceType: 'payroll_run', resourceId: run._id, reason: note, changes: { from: run.status, to } });
  return upd;
}
export const listRuns = async (schoolId, q) => { const { items, meta } = await listScoped(PayrollRun, schoolId, q, { filterFields: ['status', 'period'], sortFields: ['period', 'createdAt'], defaultSort: '-period' }); return { data: { runs: items }, meta }; };
export async function getRun(schoolId, id) { return { data: { run: (await loadRun(schoolId, id)).toObject() } }; }
export async function createRun(schoolId, actorId, { period }, ctx) {
  if (period > new Date().toISOString().slice(0, 7)) throw invalid('period', 'A future month cannot be paid yet');
  let run; const number = `PR-${period.replace('-', '')}-${pad(await nextSequence(schoolId, `payroll:${period}`), 2)}`;
  try { run = await PayrollRun.create({ schoolId, period, runNumber: number, createdBy: actorId, history: [hist('draft', actorId)] }); } catch (err) { if (err.code === 11000) throw AppError.conflict('There is already a live payroll run for this month.', 'RUN_EXISTS'); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'payroll_runs.create', resourceType: 'payroll_run', resourceId: run._id, changes: { period } });
  return { data: { run: run.toObject() } };
}
/**
 * (Re)calculates the whole run from current data: base salary and plan in force at period end, working days from the school calendar,
 * absences and unpaid leave from attendance and approved leave, overtime, and HR's recorded adjustments. Anyone who cannot be paid
 * correctly is listed under `skipped` with the reason instead of being guessed.
 */
export async function calculateRun(schoolId, actorId, id, ctx) {
  const run = await loadRun(schoolId, id);
  if (!['draft', 'calculated'].includes(run.status)) throw AppError.conflict('Only a draft or calculated run can be recalculated. Send it back from review first.', 'INVALID_STATE_TRANSITION');
  const hr = await hrContext(schoolId); const { from, to } = periodBounds(run.period);
  const days = await workingDays(schoolId, hr, from, to); const daySet = new Set(days);
  const staff = await Staff.find({ schoolId, status: { $in: ['active', 'resigned'] }, joiningDate: { $lte: to } }).select('employeeCode firstName lastName').limit(5000).lean();
  const ids = staff.map((s) => s._id);
  const [salaries, assigns, absences, leaves, adjustments, types] = await Promise.all([
    StaffSalaryRecord.find({ schoolId, staffId: { $in: ids }, effectiveFrom: { $lte: to } }).sort({ effectiveFrom: -1 }).lean(), StaffSalaryAssignment.find({ schoolId, staffId: { $in: ids }, effectiveFrom: { $lte: to } }).sort({ effectiveFrom: -1 }).lean(),
    StaffAttendance.aggregate([{ $match: { schoolId: oid(schoolId), staffId: { $in: ids.map(oid) }, workDate: { $gte: from, $lte: to } } }, { $group: { _id: '$staffId', absent: { $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 1, 0] } }, halfDays: { $sum: { $cond: [{ $eq: ['$status', 'half_day'] }, 1, 0] } }, ot: { $sum: '$overtimeMinutes' } } }]),
    LeaveRequest.find({ schoolId, staffId: { $in: ids }, status: 'approved', startDate: { $lte: to }, endDate: { $gte: from } }).lean(), PayrollAdjustment.find({ schoolId, payrollRunId: run._id }).lean(), LeaveType.find({ schoolId }).select('paid').lean(),
  ]);
  const unpaidTypes = new Set(types.filter((t) => t.paid === false).map((t) => String(t._id)));
  const planIds = [...new Set(assigns.map((a) => String(a.salaryPlanId)))]; const plans = new Map((await SalaryPlan.find({ schoolId, _id: { $in: planIds } }).lean()).map((p) => [String(p._id), p]));
  const records = []; const skipped = [];
  for (const s of staff) {
    const sid = String(s._id); const base = salaries.find((x) => String(x.staffId) === sid); const a = assigns.find((x) => String(x.staffId) === sid); const plan = a && plans.get(String(a.salaryPlanId));
    if (!base) { skipped.push({ staffId: s._id, reason: 'NO_SALARY_RECORD' }); continue; } if (!plan || !['active', 'retired'].includes(plan.status)) { skipped.push({ staffId: s._id, reason: 'NO_SALARY_PLAN' }); continue; }
    const att = absences.find((x) => String(x._id) === sid) ?? { absent: 0, halfDays: 0, ot: 0 };
    let unpaidLeaveHalf = 0; for (const l of leaves.filter((x) => String(x.staffId) === sid && unpaidTypes.has(String(x.leaveTypeId)))) { const lo = l.startDate > from ? l.startDate : from; const hi = l.endDate < to ? l.endDate : to; const inMonth = [...daySet].filter((d) => d >= lo.toISOString().slice(0, 10) && d <= hi.toISOString().slice(0, 10)).length; unpaidLeaveHalf += l.halfDay === 'none' ? inMonth * 2 : Math.min(l.halfDays, inMonth * 2); }
    const unpaidHalf = att.absent * 2 + att.halfDays + unpaidLeaveHalf;
    const pay = computePay({ baseMinor: base.amountPaise, plan, workingDays: days.length, unpaidHalfDays: unpaidHalf, overtimeMinutes: att.ot, overtimeEnabled: Boolean(hr.policy.overtimeEnabled), adjustments: adjustments.filter((x) => String(x.staffId) === sid) });
    if (pay.netMinor < 0) { skipped.push({ staffId: s._id, reason: 'NEGATIVE_NET_PAY' }); continue; }
    records.push({ schoolId, payrollRunId: run._id, staffId: s._id, employeeCode: s.employeeCode, staffName: `${s.firstName} ${s.lastName}`.trim(), salaryPlanId: plan._id, baseMinor: base.amountPaise, ...pay,
      attendanceInputs: { workingDays: days.length, unpaidHalfDays: unpaidHalf, overtimeMinutes: att.ot, absentDays: att.absent, unpaidLeaveDays: unpaidLeaveHalf / 2 } });
  }
  await PayrollRecord.deleteMany({ payrollRunId: run._id, status: 'calculated' }); // recalculation replaces the previous result wholesale
  if (records.length) await PayrollRecord.insertMany(records, { ordered: true });
  const totals = sumRecords(records);
  const upd = await moveRun(schoolId, actorId, run, 'calculated', { ...totals, workingDays: days.length, skipped, preparedBy: actorId }, 'payroll_runs.calculate', ctx);
  return { data: { run: upd.toObject(), skipped } };
}
export async function submitRun(schoolId, actorId, id, { note }, ctx) {
  const run = await loadRun(schoolId, id); if (run.status !== 'calculated') throw AppError.conflict('Calculate the run before sending it for review.', 'INVALID_STATE_TRANSITION');
  if (!run.staffCount) throw AppError.conflict('The run has no records to review.', 'EMPTY_RUN');
  return { data: { run: (await moveRun(schoolId, actorId, run, 'underReview', { reviewedBy: actorId }, 'payroll_runs.submit', ctx, note)).toObject() } };
}
export async function sendBack(schoolId, actorId, id, { note }, ctx) { const run = await loadRun(schoolId, id); return { data: { run: (await moveRun(schoolId, actorId, run, 'calculated', {}, 'payroll_runs.send_back', ctx, note)).toObject() } }; }
/**
 * Approval re-checks the records against the run totals (integrity), requires someone other than the preparer (unless the school
 * switched approval off), and freezes the month's attendance for payroll so it can no longer be corrected.
 */
export async function approveRun(schoolId, actorId, id, ctx) {
  const run = await loadRun(schoolId, id); const hr = await hrContext(schoolId);
  if (run.status !== 'underReview') throw AppError.conflict('Only a run under review can be approved.', 'INVALID_STATE_TRANSITION');
  if (!approverAllowed({ preparedBy: run.preparedBy, actorId, approvalRequired: hr.approvals.payrollRun?.required ?? true })) throw AppError.forbidden('The person who prepared the run cannot approve it.', 'SEPARATION_OF_DUTIES');
  const totals = sumRecords(await PayrollRecord.find({ payrollRunId: run._id }).select('grossMinor deductionsMinor netMinor').lean());
  if (totals.staffCount !== run.staffCount || totals.netMinor !== run.netMinor || totals.grossMinor !== run.grossMinor) throw AppError.conflict('The records no longer match the run totals. Recalculate.', 'TOTALS_MISMATCH');
  const upd = await moveRun(schoolId, actorId, run, 'approved', { approvedBy: actorId, approvedAt: new Date() }, 'payroll_runs.approve', ctx);
  const { from, to } = periodBounds(run.period); await StaffAttendance.updateMany({ schoolId, workDate: { $gte: from, $lte: to } }, { $set: { lockedForPayroll: true } });
  return { data: { run: upd.toObject() } };
}
export async function markPaid(schoolId, actorId, id, { paymentReference }, ctx) {
  const run = await loadRun(schoolId, id); if (run.status !== 'approved') throw AppError.conflict('Only an approved run can be marked paid.', 'INVALID_STATE_TRANSITION');
  const upd = await moveRun(schoolId, actorId, run, 'paid', { paidBy: actorId, paidAt: new Date(), paymentReference }, 'payroll_runs.mark_paid', ctx);
  await PayrollRecord.updateMany({ payrollRunId: run._id }, { $set: { status: 'paid', paymentReference, paidAt: new Date() } });
  return { data: { run: upd.toObject() } };
}
/** An approved (not yet paid) run can still be cancelled, which unfreezes the month's attendance. A paid run can never be changed. */
export async function cancelRun(schoolId, actorId, id, { reason }, ctx) {
  const run = await loadRun(schoolId, id);
  const upd = await moveRun(schoolId, actorId, run, 'cancelled', { live: false, cancelReason: reason }, 'payroll_runs.cancel', ctx, reason);
  if (run.status === 'approved') { const { from, to } = periodBounds(run.period); await StaffAttendance.updateMany({ schoolId, workDate: { $gte: from, $lte: to } }, { $set: { lockedForPayroll: false } }); }
  return { data: { run: upd.toObject() } };
}
export async function addAdjustment(schoolId, grants, actorId, id, body, ctx) {
  const run = await loadRun(schoolId, id); if (!['draft', 'calculated'].includes(run.status)) throw AppError.conflict('Adjustments can only be added before the run is sent for review.', 'RUN_LOCKED');
  await assertStaffVisible(schoolId, grants, body.staffId);
  const a = await PayrollAdjustment.create({ ...body, schoolId, payrollRunId: run._id, createdBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'payroll_adjustments.create', resourceType: 'payroll_run', resourceId: id, reason: body.reason, changes: { staffId: String(body.staffId), type: body.type, amountMinor: body.amountMinor } });
  return { data: { adjustment: a.toObject(), note: 'Recalculate the run to apply it.' } };
}
export async function removeAdjustment(schoolId, actorId, id, adjustmentId, ctx) {
  const run = await loadRun(schoolId, id); if (!['draft', 'calculated'].includes(run.status)) throw AppError.conflict('Adjustments can only be removed before the run is sent for review.', 'RUN_LOCKED');
  const r = await PayrollAdjustment.deleteOne({ _id: adjustmentId, schoolId, payrollRunId: run._id }); if (!r.deletedCount) throw AppError.notFound('Adjustment not found.');
  await recordAudit(ctx, { schoolId, actorId, action: 'payroll_adjustments.delete', resourceType: 'payroll_run', resourceId: id });
  return { data: { removed: true } };
}
/** Salary records are sensitive: every read is audited. */
export async function listRecords(schoolId, grants, actorId, q, ctx) {
  const ids = await visibleStaffIds(schoolId, grants);
  const { items, meta } = await listScoped(PayrollRecord, schoolId, q, { filterFields: ['payrollRunId', 'staffId'], sortFields: ['createdAt', 'staffName'], defaultSort: '-createdAt', extra: ids ? { staffId: { $in: ids } } : {} });
  await recordAudit(ctx, { schoolId, actorId, action: 'payroll_records.read', resourceType: 'payroll_record', changes: { count: items.length, runId: q.payrollRunId ? String(q.payrollRunId) : undefined } });
  return { data: { records: items }, meta };
}
const payslip = (r, run) => ({ period: run.period, runNumber: run.runNumber, staff: { employeeCode: r.employeeCode, name: r.staffName }, earnings: r.earnings, deductions: r.deductions, grossMinor: r.grossMinor, deductionsMinor: r.deductionsMinor, netMinor: r.netMinor, attendance: r.attendanceInputs, paidAt: r.paidAt, paymentReference: r.paymentReference });
async function paidPayslips(schoolId, staffId, year) {
  const records = await PayrollRecord.find({ schoolId, staffId, status: 'paid' }).sort({ createdAt: -1 }).limit(60).lean();
  const runs = new Map((await PayrollRun.find({ schoolId, _id: { $in: records.map((r) => r.payrollRunId) }, status: 'paid', ...(year && { period: { $regex: `^${year}-` } }) }).lean()).map((r) => [String(r._id), r]));
  return records.filter((r) => runs.has(String(r.payrollRunId))).map((r) => payslip(r, runs.get(String(r.payrollRunId))));
}
/** Own payslips only, and only once the run is paid. */
export async function myPayslips(schoolId, actorId, { year }, ctx) {
  const me = await requireOwnStaff(schoolId, actorId, '_id');
  await recordAudit(ctx, { schoolId, actorId, action: 'payslips.read_own', resourceType: 'staff', resourceId: me._id });
  return { data: { payslips: await paidPayslips(schoolId, me._id, year) } };
}
export async function staffPayslips(schoolId, grants, actorId, staffId, { year }, ctx) {
  await assertStaffVisible(schoolId, grants, staffId);
  await recordAudit(ctx, { schoolId, actorId, action: 'payslips.read', resourceType: 'staff', resourceId: staffId });
  return { data: { payslips: await paidPayslips(schoolId, staffId, year) } };
}
