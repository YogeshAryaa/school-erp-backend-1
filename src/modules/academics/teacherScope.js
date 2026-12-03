import { Staff } from '../staff/model.js';
import { SubjectAssignment, ClassTeacherAssignment } from './model.js';

/** The caller's own staff record (by linked login), or null. */
export const ownStaffId = async (schoolId, userId) =>
  (await Staff.findOne({ schoolId, userId, status: { $in: ['active', 'resigned'] } }).select('_id').lean())?._id ?? null;

/** Sections a teacher is currently responsible for (subject teacher or class teacher). Drives the `assigned_classes` scope. */
export async function getTeacherSectionIds(schoolId, userId) {
  const staffId = await ownStaffId(schoolId, userId);
  if (!staffId) return [];
  const [a, b] = await Promise.all([
    SubjectAssignment.distinct('sectionId', { schoolId, teacherStaffId: staffId, status: 'active' }),
    ClassTeacherAssignment.distinct('sectionId', { schoolId, staffId, status: 'active' }),
  ]);
  return [...new Map([...a, ...b].map((id) => [String(id), id])).values()];
}

/**
 * Pure. Which sections the caller may act on: all (school-wide), or the sections a teacher is assigned to plus any
 * explicit section/class scope refs. Anything else is denied.
 */
export function sectionScopeFrom(grants, teacherSectionIds = []) {
  if (grants.some((g) => g.scope?.type === 'school')) return { mode: 'all' };
  const sectionIds = new Set(); const classIds = new Set();
  for (const g of grants) {
    if (g.scope?.type === 'assigned_classes') teacherSectionIds.forEach((id) => sectionIds.add(String(id)));
    if (g.scope?.type === 'section') (g.scope.refs ?? []).forEach((id) => sectionIds.add(String(id)));
    if (g.scope?.type === 'class') (g.scope.refs ?? []).forEach((id) => classIds.add(String(id)));
  }
  return sectionIds.size || classIds.size ? { mode: 'limited', sectionIds: [...sectionIds], classIds: [...classIds] } : { mode: 'none' };
}
export const canAccessSection = (scope, section) =>
  scope.mode === 'all' || (scope.mode === 'limited' && (scope.sectionIds.includes(String(section._id)) || scope.classIds.includes(String(section.classId))));

export async function resolveSectionScope(schoolId, grants) {
  const actorId = grants[0]?.actorId;
  const needs = actorId && grants.some((g) => g.scope?.type === 'assigned_classes');
  return sectionScopeFrom(grants, needs ? await getTeacherSectionIds(schoolId, actorId) : []);
}
