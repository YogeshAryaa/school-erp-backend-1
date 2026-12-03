import { z } from 'zod';
import { language, listQueryShape, idParams } from '../../shared/validation/common.js';

const nm = z.string().trim().min(1).max(120);
const email = z.string().trim().toLowerCase().email().max(254);
const phone = z.string().trim().regex(/^\+?[0-9]{8,15}$/, 'Phone must be 8-15 digits');
const username = z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,40}$/, '3-40 chars: letters, digits . _ -');

export const createUserBody = z.object({ name: nm, email: email.optional(), phone: phone.optional(), username: username.optional(), preferredLanguage: language.optional() })
  .strict().refine((v) => v.email || v.phone || v.username, 'Provide at least one of email, phone or username');
export const updateUserBody = z.object({ name: nm.optional(), email: email.optional(), phone: phone.optional(), username: username.optional(), preferredLanguage: language.optional() })
  .strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const listUsersQuery = z.object({ ...listQueryShape, status: z.enum(['active', 'disabled', 'invited']).optional() }).strict();
export { idParams };
