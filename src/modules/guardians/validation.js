import { z } from 'zod';
import { listQueryShape, idParams, objectId, phone, nameStr, address, relationship } from '../../shared/validation/common.js';

const prefs = z.object({ language: z.enum(['en', 'hi']).optional(), sms: z.boolean().optional(), email: z.boolean().optional() }).strict();
const guardianShape = { firstName: nameStr, lastName: nameStr.optional(), phone, email: z.string().trim().toLowerCase().email().max(254).optional(), occupation: z.string().trim().max(80).optional(), address: address.optional(), notificationPreferences: prefs.optional() };
export const createBody = z.object(guardianShape).strict();
export const updateBody = z.object(Object.fromEntries(Object.entries(guardianShape).map(([k, v]) => [k, v.optional()]))).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const listQuery = z.object({ ...listQueryShape, status: z.enum(['active', 'archived']).optional() }).strict();
const linkFlags = { isPrimary: z.boolean().optional(), isEmergencyContact: z.boolean().optional(), canViewFees: z.boolean().optional(), canViewResults: z.boolean().optional() };
export const linkBody = z.object({ guardianId: objectId.optional(), guardian: z.object(guardianShape).strict().optional(), relationship, ...linkFlags }).strict()
  .refine((v) => Boolean(v.guardianId) !== Boolean(v.guardian), 'Provide exactly one of guardianId or guardian');
export const updateLinkBody = z.object({ relationship: relationship.optional(), ...linkFlags }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export { idParams };
