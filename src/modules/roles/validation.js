import { z } from 'zod';
import { objectId, idParams } from '../../shared/validation/common.js';
import { SCOPE_TYPES } from '../../shared/permissions/catalogue.js';

export const setPermissionsBody = z.object({ permissions: z.array(z.string().min(1).max(80)).max(300), version: z.number().int().min(0).optional() }).strict();
export const assignBody = z.object({
  roleId: objectId,
  scope: z.object({ type: z.enum(SCOPE_TYPES), refs: z.array(objectId).max(100).optional() }).strict().optional(),
  effectiveFrom: z.coerce.date().optional(),
  effectiveTo: z.coerce.date().optional(),
}).strict().refine((v) => !v.effectiveTo || !v.effectiveFrom || v.effectiveTo > v.effectiveFrom, 'effectiveTo must be after effectiveFrom');
export const assignmentParams = z.object({ id: objectId, assignmentId: objectId }).strict();
export { idParams };
