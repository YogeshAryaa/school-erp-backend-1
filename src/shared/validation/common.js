import { z } from 'zod';

export const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier');
export const idParams = z.object({ id: objectId }).strict();
export const passwordRule = z.string().min(10, 'Password must be at least 10 characters').max(128)
  .refine((v) => /[a-zA-Z]/.test(v) && /\d/.test(v), 'Password must contain letters and digits');
export const language = z.enum(['en', 'hi']);

export const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), 'Invalid date')
  .transform((s) => new Date(`${s}T00:00:00.000Z`));

const digits = z.string().regex(/^\d{1,6}$/);
/** Base list query; resource schemas extend it. Strict, so unknown operators/keys are rejected. */
export const listQueryShape = { page: digits.optional(), limit: digits.optional(), sort: z.string().max(40).optional(), q: z.string().trim().max(100).optional() };
export const listQuery = z.object(listQueryShape).strict();
export const status = (values) => z.enum(values);

export const phone = z.string().trim().regex(/^\+?[0-9]{8,15}$/, 'Phone must be 8-15 digits');
export const pincode = z.string().regex(/^\d{6}$/, '6-digit PIN');
export const nameStr = z.string().trim().min(1).max(60);
export const address = z.object({ line1: z.string().trim().max(200).optional(), line2: z.string().trim().max(200).optional(), city: z.string().trim().max(80).optional(), state: z.string().trim().max(80).optional(), pincode: pincode.optional() }).strict();
export const gender = z.enum(['male', 'female', 'other']);
export const relationship = z.enum(['father', 'mother', 'guardian', 'grandparent', 'sibling', 'other']);
