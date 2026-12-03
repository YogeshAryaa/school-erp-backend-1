import { AppError } from '../../shared/errors/AppError.js';
import { Student } from '../students/model.js';
import { Guardian, StudentGuardian } from '../guardians/model.js';

/** Pure: 'all' for school-wide; for linked_children the verified fee-visible child ids; otherwise none. */
export function feeScopeFrom(grants, linkedIds = []) {
  if (grants.some((g) => g.scope?.type === 'school')) return { mode: 'all' };
  if (grants.some((g) => g.scope?.type === 'linked_children') && linkedIds.length) return { mode: 'students', studentIds: linkedIds.map(String) };
  return { mode: 'none' };
}

/** A guardian sees only children linked through an ACTIVE, staff-VERIFIED relationship that allows viewing fees. */
export async function linkedChildIds(schoolId, userId) {
  const guardians = await Guardian.find({ schoolId, userId, status: 'active' }).select('_id').lean();
  if (!guardians.length) return [];
  const links = await StudentGuardian.find({ schoolId, guardianId: { $in: guardians.map((g) => g._id) }, active: true, verifiedAt: { $ne: null }, canViewFees: true }).select('studentId').lean();
  return links.map((l) => l.studentId);
}

export async function feeScope(schoolId, grants) {
  const actor = grants[0]?.actorId;
  const needs = actor && !grants.some((g) => g.scope?.type === 'school') && grants.some((g) => g.scope?.type === 'linked_children');
  return feeScopeFrom(grants, needs ? await linkedChildIds(schoolId, actor) : []);
}
export const canSeeStudent = (scope, studentId) => scope.mode === 'all' || (scope.mode === 'students' && scope.studentIds.includes(String(studentId)));

/** Loads a student whose fees the caller may see; out-of-scope and missing are both 404. Withdrawn students still owe fees. */
export async function getFeeStudent(schoolId, grants, studentId) {
  const scope = await feeScope(schoolId, grants);
  if (!canSeeStudent(scope, studentId)) throw AppError.notFound('Student not found.');
  const s = await Student.findOne({ _id: studentId, schoolId }).select('firstName lastName admissionNumber status current').lean();
  if (!s) throw AppError.notFound('Student not found.');
  return s;
}
export const scopeFilter = (scope) => (scope.mode === 'students' ? { studentId: { $in: scope.studentIds } } : {});
