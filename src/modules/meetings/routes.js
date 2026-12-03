import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as s from './service.js';
import * as val from './validation.js';

const id = { params: val.idParams };
const has = (grants, code) => grants.some((g) => g.code === code);
export const meetingsRouter = Router();
const r = meetingsRouter;
// `grants` holds only the permissions the guard matched, so a decision on a code needs that code in the guard list.
const eventRead = ['meetings.events.read', 'meetings.events.manage', 'meetings.availability.manage', 'meetings.bookings.read'];
const bookRead = ['meetings.bookings.read', 'meetings.bookings.read_all'];
const bookAct = ['meetings.bookings.manage', 'meetings.events.manage']; // teachers act on their own bookings; event managers on all
const seeAll = (grants) => has(grants, 'meetings.bookings.read_all');
const actAll = (grants) => has(grants, 'meetings.events.manage');

r.get('/events', ...guard(...eventRead), v({ query: val.eventList }), handler(({ schoolId, query }) => s.listEvents(schoolId, query)));
r.post('/events', ...guard('meetings.events.manage'), v({ body: val.eventBody }), handler(({ schoolId, actorId, body, ctx }) => s.createEvent(schoolId, actorId, body, ctx), { status: 201 }));
r.get('/events/:id', ...guard(...eventRead), v(id), handler(({ schoolId, params }) => s.getEvent(schoolId, params.id)));
r.patch('/events/:id', ...guard('meetings.events.manage'), v({ ...id, body: val.eventPatch }), handler(({ schoolId, actorId, params, body, ctx }) => s.updateEvent(schoolId, actorId, params.id, body, ctx)));
r.post('/events/:id/publish', ...guard('meetings.events.manage'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.publishEvent(schoolId, actorId, params.id, ctx)));
r.post('/events/:id/close', ...guard('meetings.events.manage'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.closeEvent(schoolId, actorId, params.id, ctx)));
r.post('/events/:id/cancel', ...guard('meetings.events.manage'), v({ ...id, body: val.reasonBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.cancelEvent(schoolId, actorId, params.id, body, ctx)));
r.get('/events/:id/slots', ...guard(...eventRead), v({ ...id, query: val.slotList }), handler(({ schoolId, params, query }) => s.listSlots(schoolId, params.id, query)));
r.put('/events/:id/availability', ...guard('meetings.availability.manage', 'meetings.events.manage'), v({ ...id, body: val.availabilityBody }), handler(({ schoolId, actorId, grants, params, body, ctx }) => s.setAvailability(schoolId, actorId, has(grants, 'meetings.events.manage'), params.id, body, ctx)));

r.get('/bookings', ...guard(...bookRead), v({ query: val.bookingList }), handler(({ schoolId, actorId, grants, query }) => s.listBookings(schoolId, actorId, seeAll(grants), query)));
r.post('/bookings', ...guard('meetings.events.manage'), v({ body: val.onBehalfBody }), handler(({ schoolId, actorId, body, ctx }) => s.bookOnBehalf(schoolId, actorId, body, ctx), { status: 201 }));
r.get('/bookings/:id', ...guard(...bookRead), v(id), handler(({ schoolId, actorId, grants, params }) => s.getBooking(schoolId, actorId, seeAll(grants), params.id)));
r.post('/bookings/:id/cancel', ...guard(...bookAct), v({ ...id, body: val.reasonBody }), handler(({ schoolId, actorId, grants, params, body, ctx }) => s.cancelBookingStaff(schoolId, actorId, actAll(grants), params.id, body, ctx)));
r.post('/bookings/:id/outcome', ...guard(...bookAct), v({ ...id, body: val.outcomeBody }), handler(({ schoolId, actorId, grants, params, body, ctx }) => s.recordOutcome(schoolId, actorId, actAll(grants), params.id, body, ctx)));
r.post('/bookings/:id/no-show', ...guard(...bookAct), v(id), handler(({ schoolId, actorId, grants, params, ctx }) => s.markNoShow(schoolId, actorId, actAll(grants), params.id, ctx)));
