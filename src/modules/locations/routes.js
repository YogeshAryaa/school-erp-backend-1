import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as s from './service.js';
import * as val from './validation.js';

const r = Router();
r.get('/', ...guard('locations.read'), v({ query: val.listQuery }), handler(({ schoolId, query }) => s.listLocations(schoolId, query)));
r.post('/', ...guard('locations.manage'), v({ body: val.createBody }), handler(({ schoolId, actorId, body, ctx }) => s.createLocation(schoolId, actorId, body, ctx), { status: 201 }));
r.patch('/:id', ...guard('locations.manage'), v({ params: val.idParams, body: val.updateBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.updateLocation(schoolId, actorId, params.id, body, ctx)));
r.delete('/:id', ...guard('locations.manage'), v({ params: val.idParams }), handler(({ schoolId, actorId, params, ctx }) => s.archiveLocation(schoolId, actorId, params.id, ctx)));
export default r;
