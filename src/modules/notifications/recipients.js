import { Enrollment } from '../enrollments/model.js';
import { Student } from '../students/model.js';
import { Guardian, StudentGuardian } from '../guardians/model.js';
import { Staff } from '../staff/model.js';
import { JobRole } from '../jobRoles/model.js';

const hasLogin = { $type: 'objectId' };

/** Login ids of the students' own accounts and of guardians linked through an ACTIVE, staff-VERIFIED relationship. */
export async function userIdsForStudents(schoolId, studentIds, { students = true, parents = true } = {}) {
  const out = new Set();
  if (students) for (const s of await Student.find({ schoolId, _id: { $in: studentIds }, status: 'active', userId: hasLogin }).select('userId').lean()) out.add(String(s.userId));
  if (parents) {
    const links = await StudentGuardian.find({ schoolId, studentId: { $in: studentIds }, active: true, verifiedAt: { $ne: null } }).select('guardianId').lean();
    for (const g of await Guardian.find({ schoolId, _id: { $in: links.map((l) => l.guardianId) }, status: 'active', userId: hasLogin }).select('userId').lean()) out.add(String(g.userId));
  }
  return [...out];
}
export async function userIdsForSections(schoolId, sectionIds, opts) {
  const ids = await Enrollment.distinct('studentId', { schoolId, sectionId: { $in: sectionIds }, status: 'active' });
  return userIdsForStudents(schoolId, ids, opts);
}
export async function userIdsForClasses(schoolId, classIds, opts) {
  const ids = await Enrollment.distinct('studentId', { schoolId, classId: { $in: classIds }, status: 'active' });
  return userIdsForStudents(schoolId, ids, opts);
}
export async function userIdsForAllStudents(schoolId, opts) {
  const ids = await Student.distinct('_id', { schoolId, status: 'active' });
  return userIdsForStudents(schoolId, ids, opts);
}
/** Staff logins; teachersOnly narrows to job roles flagged canTeach. */
export async function staffUserIds(schoolId, { teachersOnly = false } = {}) {
  const filter = { schoolId, status: { $in: ['active', 'resigned'] }, userId: hasLogin };
  if (teachersOnly) filter.jobRoleId = { $in: await JobRole.distinct('_id', { schoolId, canTeach: true }) };
  return (await Staff.find(filter).select('userId').lean()).map((s) => String(s.userId));
}
