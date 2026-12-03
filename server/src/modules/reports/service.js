import mongoose from 'mongoose';
import { AppError } from '../../shared/errors/AppError.js';
import { schoolToday } from '../../shared/utils/dates.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { Student } from '../students/model.js';
import { SchoolClass } from '../classes/model.js';
import { Staff } from '../staff/model.js';
import { Department } from '../departments/model.js';
import { LeaveRequest } from '../hr/model.js';
import { WorkOrder, InventoryItem } from '../facilities/model.js';
import { TripAssignment } from '../transport/model.js';
import { LibraryLoan } from '../library/model.js';
import { schoolWide } from '../exports/rules.js';

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const need = (access, code) => { if (!schoolWide(access.grants, code)) throw AppError.forbidden(`This report needs school-wide access (${code}).`); };
const tally = (rows, key = '_id') => Object.fromEntries(rows.map((r) => [r[key] ?? 'unknown', r.n]));

/** Reports are aggregates over the whole school, so each needs school-wide read access to the underlying data: a report can never widen someone's view. */
export async function students(schoolId, access) {
  need(access, 'students.read'); const sid = oid(schoolId);
  const [byStatus, byGender, byClass, classes] = await Promise.all([Student.aggregate([{ $match: { schoolId: sid } }, { $group: { _id: '$status', n: { $sum: 1 } } }]), Student.aggregate([{ $match: { schoolId: sid, status: 'active' } }, { $group: { _id: '$gender', n: { $sum: 1 } } }]),
    Student.aggregate([{ $match: { schoolId: sid, status: 'active' } }, { $group: { _id: '$current.classId', n: { $sum: 1 } } }]), SchoolClass.find({ schoolId }).select('name gradeLevel').lean()]);
  return { data: { byStatus: tally(byStatus), activeByGender: tally(byGender), activeByClass: byClass.map((c) => ({ classId: c._id, className: classes.find((x) => String(x._id) === String(c._id))?.name ?? 'Unassigned', students: c.n })).sort((a, b) => (classes.find((x) => String(x._id) === String(a.classId))?.gradeLevel ?? 99) - (classes.find((x) => String(x._id) === String(b.classId))?.gradeLevel ?? 99)) } };
}
export async function staff(schoolId, access) {
  need(access, 'staff.read'); const sid = oid(schoolId);
  const [byStatus, byType, byDept, deps] = await Promise.all([Staff.aggregate([{ $match: { schoolId: sid } }, { $group: { _id: '$status', n: { $sum: 1 } } }]), Staff.aggregate([{ $match: { schoolId: sid, status: 'active' } }, { $group: { _id: '$employmentType', n: { $sum: 1 } } }]),
    Staff.aggregate([{ $match: { schoolId: sid, status: 'active' } }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }]), Department.find({ schoolId }).select('name').lean()]);
  return { data: { byStatus: tally(byStatus), activeByEmploymentType: tally(byType), activeByDepartment: byDept.map((d) => ({ departmentId: d._id, department: deps.find((x) => String(x._id) === String(d._id))?.name ?? 'None', staff: d.n })) } };
}
/** A dashboard of cards: each appears only if the caller may see that area school-wide. */
export async function overview(schoolId, access) {
  const today = schoolToday(await getSchoolTimezone(schoolId)); const cards = {};
  const can = (code) => schoolWide(access.grants, code);
  await Promise.all([
    can('students.read') && Student.countDocuments({ schoolId, status: 'active' }).then((n) => { cards.activeStudents = n; }),
    can('staff.read') && Staff.countDocuments({ schoolId, status: 'active' }).then((n) => { cards.activeStaff = n; }),
    can('hr.leave.read') && LeaveRequest.countDocuments({ schoolId, status: 'pending' }).then((n) => { cards.pendingLeaveRequests = n; }),
    can('maintenance.work_orders.read') && WorkOrder.countDocuments({ schoolId, status: { $in: ['reported', 'triaged', 'assigned', 'inProgress', 'awaitingParts'] } }).then((n) => { cards.openWorkOrders = n; }),
    can('inventory.items.read') && InventoryItem.countDocuments({ schoolId, status: 'active', $expr: { $lte: ['$stock', '$reorderLevel'] } }).then((n) => { cards.lowStockItems = n; }),
    can('transport.trips.review') && TripAssignment.countDocuments({ schoolId, reconciliation: 'unresolved' }).then((n) => { cards.tripsWithUnresolvedPassengers = n; }),
    can('library.loans.read') && LibraryLoan.countDocuments({ schoolId, status: 'overdue' }).then((n) => { cards.overdueLibraryLoans = n; }),
  ].filter(Boolean));
  return { data: { asOf: today.toISOString().slice(0, 10), cards } };
}
