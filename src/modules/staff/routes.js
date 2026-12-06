import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as s from './service.js';
import * as rec from './records.service.js';
import * as val from './validation.js';

const r = Router();
const id = { params: val.idParams };

r.get('/', ...guard('staff.read'), v({ query: val.listQuery }), handler(({ schoolId, grants, query }) => s.listStaff(schoolId, grants, query)));
r.post('/', ...guard('staff.create'), v({ body: val.createBody }), handler(({ schoolId, actorId, body, ctx }) => s.createStaff(schoolId, actorId, body, ctx), { status: 201 }));
r.get('/credentials/expiring', ...guard('staff.credentials.read'), v({ query: val.expiringQuery }), handler(({ schoolId, grants, query }) => rec.expiringCredentials(schoolId, grants, query)));
r.get('/:id', ...guard('staff.read'), v(id), handler(({ schoolId, grants, params }) => s.getStaff(schoolId, grants, params.id)));
r.patch('/:id', ...guard('staff.update'), v({ ...id, body: val.updateBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.updateStaff(schoolId, grants, actorId, params.id, body, ctx)));
r.post('/:id/status', ...guard('staff.status.change'), v({ ...id, body: val.statusBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.changeStatus(schoolId, grants, actorId, params.id, body, ctx)));
r.get('/:id/status-history', ...guard('staff.read'), v(id), handler(({ schoolId, grants, params }) => s.statusHistory(schoolId, grants, params.id)));
r.post('/:id/link-user', ...guard('staff.update'), v({ ...id, body: val.linkUserBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.linkUser(schoolId, grants, actorId, params.id, body, ctx)));

r.get('/:id/contracts', ...guard('staff.contracts.read'), v(id), handler(({ schoolId, grants, params }) => rec.listContracts(schoolId, grants, params.id)));
r.post('/:id/contracts', ...guard('staff.contracts.manage'), v({ ...id, body: val.contractBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => rec.addContract(schoolId, grants, actorId, params.id, body, ctx), { status: 201 }));
r.post('/:id/contracts/:contractId/terminate', ...guard('staff.contracts.manage'), v({ params: val.contractParams, body: val.terminateContractBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => rec.terminateContract(schoolId, grants, actorId, params.id, params.contractId, body, ctx)));

r.get('/:id/credentials', ...guard('staff.credentials.read'), v(id), handler(({ schoolId, grants, params }) => rec.listCredentials(schoolId, grants, params.id)));
r.post('/:id/credentials', ...guard('staff.credentials.manage'), v({ ...id, body: val.credentialBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => rec.addCredential(schoolId, grants, actorId, params.id, body, ctx), { status: 201 }));
r.post('/:id/credentials/:credentialId/verify', ...guard('staff.credentials.verify'), v({ params: val.credentialParams }), handler(({ schoolId, grants, actorId, params, ctx }) => rec.decideCredential(schoolId, grants, actorId, params.id, params.credentialId, 'verified', null, ctx)));
r.post('/:id/credentials/:credentialId/reject', ...guard('staff.credentials.verify'), v({ params: val.credentialParams, body: val.rejectCredentialBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => rec.decideCredential(schoolId, grants, actorId, params.id, params.credentialId, 'rejected', body.reason, ctx)));

r.get('/:id/salary', ...guard('staff.salary.read'), v(id), handler(({ schoolId, grants, actorId, params, ctx }) => rec.getSalary(schoolId, grants, actorId, params.id, ctx)));
r.put('/:id/salary', ...guard('staff.salary.update'), v({ ...id, body: val.salaryBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => rec.setSalary(schoolId, grants, actorId, params.id, body, ctx), { status: 201 }));
export default r;

export const staffAssignmentsRouter = Router();
const a = staffAssignmentsRouter;
a.get('/', ...guard('staff.assignments.read'), v({ query: val.assignmentListQuery }), handler(({ schoolId, grants, query }) => rec.listAssignments(schoolId, grants, query)));
a.post('/', ...guard('staff.assignments.manage'), v({ body: val.assignmentBody }), handler(({ schoolId, grants, actorId, body, ctx }) => rec.createAssignment(schoolId, grants, actorId, body, ctx), { status: 201 }));
a.post('/:id/end', ...guard('staff.assignments.manage'), v({ params: val.idParams, body: val.endAssignmentBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => rec.endAssignment(schoolId, grants, actorId, params.id, body, ctx)));
