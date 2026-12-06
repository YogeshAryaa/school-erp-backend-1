import { z } from 'zod';
import { dateOnly, objectId, listQueryShape, idParams } from '../../shared/validation/common.js';
import { ID_TYPES } from './model.js';

const phone = z.string().trim().regex(/^[0-9+\- ]{7,20}$/, 'Invalid phone number');
const note = z.string().trim().min(3).max(500);
export const visitorBody = z.object({ visitorName: z.string().trim().min(2).max(100), phone: phone.optional(), organization: z.string().trim().max(100).optional(), visitPurpose: z.string().trim().min(3).max(200), hostStaffId: objectId, visitArea: z.string().trim().max(80).optional(), expectedOn: dateOnly.optional(), checkInNow: z.boolean().optional(), idType: z.enum(ID_TYPES).optional() }).strict()
  .refine((v) => !v.checkInNow || v.idType, 'Walk-in check-in needs the type of ID that was checked');
export const visitorList = z.object({ ...listQueryShape, status: z.enum(['expected', 'checkedIn', 'checkedOut', 'denied', 'overdue']).optional(), from: dateOnly.optional(), to: dateOnly.optional() }).strict();
export const checkInBody = z.object({ idType: z.enum(ID_TYPES) }).strict();
export const denyBody = z.object({ reason: note }).strict();
export const vehicleEntryBody = z.object({ vehicleNumber: z.string().trim().min(4).max(20), vehicleType: z.enum(['car', 'two_wheeler', 'van', 'bus', 'truck', 'other']).optional(), driverName: z.string().trim().max(100).optional(), purpose: z.string().trim().min(3).max(200) }).strict();
export const vehicleLogList = z.object({ ...listQueryShape, status: z.enum(['inside', 'exited']).optional(), vehicleNumber: z.string().trim().max(20).optional(), from: dateOnly.optional(), to: dateOnly.optional() }).strict();
const people = z.array(z.object({ kind: z.enum(['student', 'staff', 'visitor', 'other']), refId: objectId.optional(), label: z.string().trim().max(100).optional() }).strict()).max(20);
export const incidentBody = z.object({ incidentType: z.enum(['trespass', 'theft', 'fight', 'unauthorized_pickup_attempt', 'suspicious_person', 'safety_hazard', 'other']), location: z.string().trim().max(120).optional(), occurredAt: z.coerce.date().optional(), restrictedDescription: z.string().trim().min(10).max(4000), involvedPeople: people.optional() }).strict();
export const incidentList = z.object({ ...listQueryShape, status: z.enum(['reported', 'assigned', 'underInvestigation', 'escalated', 'resolved', 'closed']).optional(), incidentType: z.string().max(40).optional() }).strict();
export const assignBody = z.object({ reviewerStaffId: objectId }).strict();
export const noteBody = z.object({ note: note }).strict();
export const resolveBody = z.object({ resolution: z.string().trim().min(10).max(2000) }).strict();
export const docParams = z.object({ id: objectId, docId: objectId }).strict();
export const gateSearch = z.object({ q: z.string().trim().min(3).max(60) }).strict();
export const releaseBody = z.object({ studentId: objectId, receiver: z.object({ type: z.enum(['authorized_pickup', 'guardian', 'other']), pickupAuthorizationId: objectId.optional(), guardianId: objectId.optional(), personName: z.string().trim().min(2).max(100).optional() }).strict(),
  method: z.enum(['authorized_list_match', 'guardian_known', 'otp']).optional(), note: z.string().trim().max(300).optional(), eventKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional() }).strict()
  .refine((v) => v.receiver.type !== 'authorized_pickup' || v.receiver.pickupAuthorizationId, 'Choose the authorised pickup person').refine((v) => v.receiver.type !== 'guardian' || v.receiver.guardianId, 'Choose the guardian')
  .refine((v) => v.receiver.type === 'other' ? v.receiver.personName : v.method, 'State how the receiver was verified');
export const releaseList = z.object({ ...listQueryShape, studentId: objectId.optional(), result: z.enum(['released', 'denied']).optional(), from: dateOnly.optional(), to: dateOnly.optional() }).strict();
export { idParams };
