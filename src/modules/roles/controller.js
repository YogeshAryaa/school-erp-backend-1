import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { ok } from '../../shared/utils/response.js';
import { auditContext } from '../../middleware/requestContext.js';
import * as service from './service.js';

const base = (req) => ({ schoolId: req.schoolId, actorId: req.auth.userId, access: req.access });

export const list = asyncHandler(async (req, res) => ok(res, { roles: await service.listRoles(req.schoolId) }));
export const permissions = asyncHandler(async (req, res) => ok(res, { permissions: service.listPermissions() }));
export const setPermissions = asyncHandler(async (req, res) =>
  ok(res, { role: await service.setRolePermissions({ ...base(req), roleId: req.params.id, ...req.body }, auditContext(req)) }));
export const assign = asyncHandler(async (req, res) =>
  ok(res, { assignment: await service.assignRole({ ...base(req), targetUserId: req.params.id, body: req.body }, auditContext(req)) }, { status: 201 }));
export const revoke = asyncHandler(async (req, res) =>
  ok(res, await service.revokeAssignment({ ...base(req), targetUserId: req.params.id, assignmentId: req.params.assignmentId }, auditContext(req))));
