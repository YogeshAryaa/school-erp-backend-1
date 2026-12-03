import { AppError } from '../../shared/errors/AppError.js';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { Student } from '../students/model.js';
import { Guardian, StudentGuardian } from '../guardians/model.js';
import { SchoolSettings } from '../schools/settings.model.js';

/** Pure: which parts of a child's record a guardian link allows. Profile, attendance, timetable, homework and pickup need only a verified link. */
export function linkAllows(link, feature) {
  if (feature === 'results') return link.canViewResults === true;
  if (feature === 'fees') return link.canViewFees === true;
  return true;
}

/** ACTIVE, staff-VERIFIED links of the logged-in guardian(s). The client-supplied student id is never proof of anything. */
export async function parentLinks(schoolId, userId) {
  const guardians = await Guardian.find({ schoolId, userId, status: 'active' }).select('_id').lean();
  if (!guardians.length) return [];
  return StudentGuardian.find({ schoolId, guardianId: { $in: guardians.map((g) => g._id) }, active: true, verifiedAt: { $ne: null } }).select('studentId relationship canViewFees canViewResults isPrimary').lean();
}

/** Loads req.child = { student, link } for /children/:id routes: unlinked, unverified or revoked is 404; a link without the permission is 403. */
export const requireChild = (feature = 'profile') => asyncHandler(async (req, res, next) => {
  const links = await parentLinks(req.schoolId, req.auth.userId);
  const link = links.find((l) => String(l.studentId) === String(req.params.id));
  if (!link) throw AppError.notFound('Child not found.');
  if (!linkAllows(link, feature)) throw AppError.forbidden('Your relationship with this student does not allow this information.');
  const student = await Student.findOne({ _id: req.params.id, schoolId: req.schoolId, status: { $ne: 'archived' } }).select('firstName lastName admissionNumber dateOfBirth gender status current userId').lean();
  if (!student) throw AppError.notFound('Child not found.');
  req.child = { student, link };
  next();
});

/** Student portal: the student is whoever is logged in. There is no student id in the URL to tamper with. */
export const requireSelf = asyncHandler(async (req, res, next) => {
  const student = await Student.findOne({ schoolId: req.schoolId, userId: req.auth.userId, status: 'active' }).select('firstName lastName admissionNumber dateOfBirth gender status current userId').lean();
  if (!student) throw AppError.notFound('No active student record is linked to this account.');
  req.student = student;
  next();
});

export async function studentMayViewFees(schoolId) {
  return (await SchoolSettings.findOne({ schoolId }).lean())?.portal?.studentCanViewFees === true;
}
export const portalGrants = (req, code) => [{ code, scope: { type: 'linked_children' }, actorId: req.auth.userId, schoolId: req.schoolId }];
