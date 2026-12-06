import { z } from 'zod';
import { objectId, listQueryShape, idParams } from '../../shared/validation/common.js';

const type = z.enum(['campus', 'building', 'floor', 'room']);
const code = z.string().trim().regex(/^[A-Za-z0-9_-]{1,30}$/, 'Letters, digits, - and _ only');
export const createBody = z.object({ type, name: z.string().trim().min(1).max(80), code, parentId: objectId.nullable().optional(), capacity: z.number().int().min(0).max(5000).optional() }).strict();
export const updateBody = z.object({ name: z.string().trim().min(1).max(80).optional(), capacity: z.number().int().min(0).max(5000).nullable().optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const listQuery = z.object({ ...listQueryShape, type: type.optional(), parentId: objectId.optional(), status: z.enum(['active', 'archived']).optional() }).strict();
export { idParams };
