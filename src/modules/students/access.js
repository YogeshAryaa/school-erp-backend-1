import { AppError } from '../../shared/errors/AppError.js';
import { getTeacherSectionIds } from '../academics/teacherScope.js';
import { Student } from './model.js';
import { scopeToFilter } from './rules.js';

/** Resolves what the caller may see: { mode: 'all' } | { mode: 'filter', filter } | { mode: 'none' }. */
export async function studentScope(schoolId, grants) {
  const actorId = grants[0]?.actorId;
  const needsTeacher = actorId && grants.some((g) => g.scope?.type === 'assigned_classes');
  return scopeToFilter(grants, { teacherSectionIds: needsTeacher ? await getTeacherSectionIds(schoolId, actorId) : [] });
}

/** Loads a student the caller may see. Out-of-scope and missing are indistinguishable (404) to avoid ID probing. */
export async function getVisibleStudent(schoolId, grants, id, select) {
  const scope = await studentScope(schoolId, grants);
  if (scope.mode === 'none') throw AppError.notFound('Student not found.');
  const student = await Student.findOne({ _id: id, schoolId, ...(scope.mode === 'filter' && scope.filter) }).select(select);
  if (!student) throw AppError.notFound('Student not found.');
  return student;
}
export const grantsFor = (access, code) => access.grants.filter((g) => g.code === code);
