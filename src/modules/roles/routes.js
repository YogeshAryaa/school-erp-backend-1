import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveSchoolScope } from '../../middleware/resolveSchoolScope.js';
import { requirePermission } from '../../middleware/authorize.js';
import { validateRequest } from '../../middleware/validateRequest.js';
import * as c from './controller.js';
import * as v from './validation.js';

const guard = [authenticate, resolveSchoolScope];

export const rolesRouter = Router();
rolesRouter.get('/', ...guard, requirePermission('roles.read'), c.list);
rolesRouter.put('/:id/permissions', ...guard, requirePermission('roles.permissions.update'),
  validateRequest({ params: v.idParams, body: v.setPermissionsBody }), c.setPermissions);

export const permissionsRouter = Router();
permissionsRouter.get('/', ...guard, requirePermission('roles.read'), c.permissions);

export const userRolesRouter = Router();
userRolesRouter.post('/:id/role-assignments', ...guard, requirePermission('users.roles.assign'),
  validateRequest({ params: v.idParams, body: v.assignBody }), c.assign);
userRolesRouter.delete('/:id/role-assignments/:assignmentId', ...guard, requirePermission('users.roles.assign'),
  validateRequest({ params: v.assignmentParams }), c.revoke);
