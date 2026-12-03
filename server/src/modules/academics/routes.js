import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as s from './service.js';
import * as val from './validation.js';

export const subjectAssignmentsRouter = Router();
const sa = subjectAssignmentsRouter;
sa.get('/', ...guard('subject_assignments.read'), v({ query: val.subjectListQuery }), handler(({ schoolId, grants, query }) => s.listSubjectAssignments(schoolId, grants, query)));
sa.post('/', ...guard('subject_assignments.manage'), v({ body: val.subjectAssignmentBody }), handler(({ schoolId, actorId, body, ctx }) => s.createSubjectAssignment(schoolId, actorId, body, ctx), { status: 201 }));
sa.post('/:id/end', ...guard('subject_assignments.manage'), v({ params: val.idParams }), handler(({ schoolId, actorId, params, ctx }) => s.endSubjectAssignment(schoolId, actorId, params.id, ctx)));

export const classTeachersRouter = Router();
const ct = classTeachersRouter;
ct.get('/', ...guard('subject_assignments.read'), v({ query: val.classTeacherListQuery }), handler(({ schoolId, grants, query }) => s.listClassTeachers(schoolId, grants, query)));
ct.post('/', ...guard('subject_assignments.manage'), v({ body: val.classTeacherBody }), handler(({ schoolId, actorId, body, ctx }) => s.createClassTeacher(schoolId, actorId, body, ctx), { status: 201 }));
ct.post('/:id/end', ...guard('subject_assignments.manage'), v({ params: val.idParams }), handler(({ schoolId, actorId, params, ctx }) => s.endClassTeacher(schoolId, actorId, params.id, ctx)));
