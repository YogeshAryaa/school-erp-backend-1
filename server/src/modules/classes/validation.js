import { z } from 'zod';
import { listQueryShape, idParams } from '../../shared/validation/common.js';

const name = z.string().trim().min(1).max(40);
const grade = z.number().int().min(0).max(12);
export const createBody = z.object({ name, gradeLevel: grade, displayOrder: z.number().int().min(0).max(100).optional() }).strict();
export const updateBody = z.object({ name: name.optional(), displayOrder: z.number().int().min(0).max(100).optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const listQuery = z.object({ ...listQueryShape, gradeLevel: z.string().regex(/^\d{1,2}$/).optional(), status: z.enum(['active', 'archived']).optional() }).strict();
export { idParams };
