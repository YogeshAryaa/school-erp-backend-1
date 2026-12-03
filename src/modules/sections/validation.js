import { z } from 'zod';
import { objectId, listQueryShape, idParams } from '../../shared/validation/common.js';

const name = z.string().trim().min(1).max(20);
export const createBody = z.object({ academicSessionId: objectId, classId: objectId, name, capacity: z.number().int().min(1).max(200).optional(), roomId: objectId.nullable().optional() }).strict();
export const updateBody = z.object({ name: name.optional(), capacity: z.number().int().min(1).max(200).optional(), roomId: objectId.nullable().optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const listQuery = z.object({ ...listQueryShape, academicSessionId: objectId.optional(), classId: objectId.optional(), status: z.enum(['active', 'archived']).optional() }).strict();
export { idParams };
