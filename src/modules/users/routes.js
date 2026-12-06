import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as s from './service.js';
import * as val from './validation.js';

const r = Router();
r.get('/', ...guard('users.read'), v({ query: val.listUsersQuery }), handler(({ schoolId, query }) => s.listUsers(schoolId, query)));
r.post('/', ...guard('users.create'), v({ body: val.createUserBody }), handler(({ schoolId, actorId, body, ctx }) => s.createUser(schoolId, actorId, body, ctx), { status: 201 }));
r.get('/:id', ...guard('users.read'), v({ params: val.idParams }), handler(({ schoolId, params }) => s.getUser(schoolId, params.id)));
r.patch('/:id', ...guard('users.update'), v({ params: val.idParams, body: val.updateUserBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.updateUser(schoolId, actorId, params.id, body, ctx)));
r.post('/:id/disable', ...guard('users.disable'), v({ params: val.idParams }), handler(({ schoolId, actorId, params, ctx }) => s.disableUser(schoolId, actorId, params.id, ctx)));
r.post('/:id/enable', ...guard('users.disable'), v({ params: val.idParams }), handler(({ schoolId, actorId, params, ctx }) => s.enableUser(schoolId, actorId, params.id, ctx)));
export default r;
