import { z } from 'zod';
import { objectId, listQueryShape, idParams } from '../../shared/validation/common.js';
import { AUDIENCE_GROUPS } from './model.js';

const audience = z.object({ groups: z.array(z.enum(AUDIENCE_GROUPS)).min(1).max(4).refine((a) => new Set(a).size === a.length, 'Duplicate groups'), classIds: z.array(objectId).max(14).optional(), sectionIds: z.array(objectId).max(100).optional() }).strict();
const title = z.string().trim().min(3).max(150); const body = z.string().trim().min(3).max(5000);
export const createBody = z.object({ title, body, audience }).strict();
export const updateBody = z.object({ title: title.optional(), body: body.optional(), audience: audience.optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const scheduleBody = z.object({ publishAt: z.coerce.date() }).strict();
export const listQuery = z.object({ ...listQueryShape, status: z.enum(['draft', 'scheduled', 'publishing', 'published', 'archived']).optional() }).strict();
export { idParams };
