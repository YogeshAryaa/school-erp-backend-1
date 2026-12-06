import { z } from 'zod';
import { objectId, listQueryShape, idParams } from '../../shared/validation/common.js';

export const subjectAssignmentBody = z.object({ academicSessionId: objectId, sectionId: objectId, subjectId: objectId, teacherStaffId: objectId }).strict();
export const classTeacherBody = z.object({ academicSessionId: objectId, sectionId: objectId, staffId: objectId }).strict();
export const subjectListQuery = z.object({ ...listQueryShape, academicSessionId: objectId.optional(), classId: objectId.optional(), sectionId: objectId.optional(), subjectId: objectId.optional(), teacherStaffId: objectId.optional(), status: z.enum(['active', 'ended']).optional() }).strict();
export const classTeacherListQuery = z.object({ ...listQueryShape, academicSessionId: objectId.optional(), classId: objectId.optional(), sectionId: objectId.optional(), staffId: objectId.optional(), status: z.enum(['active', 'ended']).optional() }).strict();
export { idParams };
