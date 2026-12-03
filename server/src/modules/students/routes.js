import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import { docGuard, upload, uploadHandler, listHandler } from '../documents/routes.js';
import { ownerUploadBody } from '../documents/validation.js';
import * as s from './service.js';
import * as l from './lifecycle.js';
import * as pk from './pickup.service.js';
import * as g from '../guardians/service.js';
import * as val from './validation.js';

const r = Router();
const id = { params: val.idParams };

r.get('/', ...guard('students.read'), v({ query: val.listQuery }), handler(({ schoolId, grants, query }) => s.listStudents(schoolId, grants, query)));
r.post('/', ...guard('students.create'), v({ body: val.createBody }), handler(({ schoolId, actorId, body, ctx }) => s.createStudent(schoolId, actorId, body, ctx), { status: 201 }));
r.get('/:id', ...guard('students.read'), v(id), handler(({ schoolId, grants, params }) => s.getStudent(schoolId, grants, params.id)));
r.patch('/:id', ...guard('students.update'), v({ ...id, body: val.updateBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.updateStudent(schoolId, grants, actorId, params.id, body, ctx)));
r.delete('/:id', ...guard('students.archive'), v(id), handler(({ schoolId, grants, actorId, params, ctx }) => s.archiveStudent(schoolId, grants, actorId, params.id, ctx)));

// lifecycle (history is preserved: enrollments are closed, never rewritten)
r.get('/:id/enrollments', ...guard('students.read'), v(id), handler(({ schoolId, grants, params }) => l.listEnrollments(schoolId, grants, params.id)));
r.post('/:id/enrollments', ...guard('students.update'), v({ ...id, body: val.enrollBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => l.enroll(schoolId, grants, actorId, params.id, body, ctx), { status: 201 }));
r.post('/:id/promotions', ...guard('students.promote'), v({ ...id, body: val.promoteBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => l.promote(schoolId, grants, actorId, params.id, body, ctx)));
r.post('/:id/transfers', ...guard('students.transfer'), v({ ...id, body: val.transferBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => l.transfer(schoolId, grants, actorId, params.id, body, ctx)));
r.post('/:id/withdraw', ...guard('students.withdraw'), v({ ...id, body: val.withdrawBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => l.withdraw(schoolId, grants, actorId, params.id, body, ctx)));

// restricted medical alert
r.get('/:id/medical', ...guard('students.medical.read'), v(id), handler(({ schoolId, grants, actorId, params, ctx }) => s.getMedical(schoolId, grants, actorId, params.id, ctx)));
r.put('/:id/medical', ...guard('students.medical.update'), v({ ...id, body: val.medicalBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.setMedical(schoolId, grants, actorId, params.id, body, ctx)));

// guardians
r.get('/:id/guardians', ...guard('guardians.read'), v({ ...id, query: val.guardianListQuery }), handler(({ schoolId, grants, params, query }) => g.listStudentGuardians(schoolId, grants, params.id, { includeRevoked: query.includeRevoked === 'true' })));
r.post('/:id/guardians', ...guard('guardians.update'), v({ ...id, body: g.linkBodySchema }), handler(({ schoolId, grants, actorId, params, body, ctx }) => g.linkGuardian(schoolId, grants, actorId, params.id, body, ctx), { status: 201 }));
r.patch('/:id/guardians/:linkId', ...guard('guardians.update'), v({ params: val.studentLinkParams, body: g.updateLinkSchema }), handler(({ schoolId, grants, actorId, params, body, ctx }) => g.updateLink(schoolId, grants, actorId, params.id, params.linkId, body, ctx)));
r.delete('/:id/guardians/:linkId', ...guard('guardians.update'), v({ params: val.studentLinkParams }), handler(({ schoolId, grants, actorId, params, ctx }) => g.revokeLink(schoolId, grants, actorId, params.id, params.linkId, ctx)));
r.post('/:id/guardians/:linkId/verify', ...guard('guardians.verify'), v({ params: val.studentLinkParams }), handler(({ schoolId, grants, actorId, params, ctx }) => g.verifyLink(schoolId, grants, actorId, params.id, params.linkId, ctx)));

// pickup authorizations
r.get('/:id/pickup-authorizations', ...guard('students.pickup.read'), v(id), handler(({ schoolId, grants, params }) => pk.listPickups(schoolId, grants, params.id)));
r.post('/:id/pickup-authorizations', ...guard('students.pickup.manage'), v({ ...id, body: val.pickupBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => pk.addPickup(schoolId, grants, actorId, params.id, body, ctx), { status: 201 }));
r.delete('/:id/pickup-authorizations/:pickupId', ...guard('students.pickup.manage'), v({ params: val.pickupParams }), handler(({ schoolId, grants, actorId, params, ctx }) => pk.revokePickup(schoolId, grants, actorId, params.id, params.pickupId, ctx)));

// documents (permission depends on owner type; checked in the service)
r.get('/:id/documents', ...docGuard, v(id), listHandler('student'));
r.post('/:id/documents', ...docGuard, upload.single('file'), v({ ...id, body: ownerUploadBody }), uploadHandler('student'));
export default r;
