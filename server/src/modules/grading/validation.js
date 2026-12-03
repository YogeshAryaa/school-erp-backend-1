import { z } from 'zod';
import { listQueryShape, idParams } from '../../shared/validation/common.js';

const band = z.object({ grade: z.string().trim().min(1).max(5), minPercent: z.number().int().min(0).max(100), maxPercent: z.number().int().min(0).max(100), gradePoint: z.number().min(0).max(10).nullable().optional() }).strict();
const base = { name: z.string().trim().min(2).max(60), bands: z.array(band).min(1).max(15), passPercentage: z.number().min(0).max(100), isDefault: z.boolean().optional() };
export const createBody = z.object(base).strict();
export const updateBody = z.object({ name: base.name.optional(), bands: base.bands.optional(), passPercentage: base.passPercentage.optional(), isDefault: z.boolean().optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const listQuery = z.object({ ...listQueryShape, status: z.enum(['active', 'archived']).optional() }).strict();
export { idParams };
