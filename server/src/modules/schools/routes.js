import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as s from './service.js';
import * as val from './validation.js';

const r = Router();
r.get('/', ...guard('schools.read'), handler(({ schoolId }) => s.getSchool(schoolId)));
r.patch('/', ...guard('schools.update'), v({ body: val.updateSchoolBody }), handler(({ schoolId, actorId, body, ctx }) => s.updateSchool(schoolId, actorId, body, ctx)));
r.get('/settings', ...guard('schools.read'), handler(({ schoolId }) => s.getSettings(schoolId)));
r.patch('/settings', ...guard('schools.update'), v({ body: val.updateSettingsBody }), handler(({ schoolId, actorId, body, ctx }) => s.updateSettings(schoolId, actorId, body, ctx)));
export default r;
