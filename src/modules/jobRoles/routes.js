import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as s from './service.js';
import * as val from './validation.js';

const r = Router();
r.get('/', ...guard('job_roles.read'), v({ query: val.listQuery }), handler(({ schoolId, query }) => s.listJobRoles(schoolId, query)));
r.post('/', ...guard('job_roles.manage'), v({ body: val.createBody }), handler(({ schoolId, actorId, body, ctx }) => s.createJobRole(schoolId, actorId, body, ctx), { status: 201 }));
r.post('/bootstrap-defaults', ...guard('job_roles.manage'), handler(({ schoolId, actorId, ctx }) => s.bootstrapDefaults(schoolId, actorId, ctx)));
r.patch('/:id', ...guard('job_roles.manage'), v({ params: val.idParams, body: val.updateBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.updateJobRole(schoolId, actorId, params.id, body, ctx)));
r.delete('/:id', ...guard('job_roles.manage'), v({ params: val.idParams }), handler(({ schoolId, actorId, params, ctx }) => s.archiveJobRole(schoolId, actorId, params.id, ctx)));
export default r;
