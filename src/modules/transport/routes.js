import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as veh from './vehicle.service.js';
import * as rt from './route.service.js';
import * as trip from './trip.service.js';
import * as insp from './inspection.service.js';
import * as inc from './incident.service.js';
import * as rep from './report.service.js';
import * as val from './validation.js';

const id = { params: val.idParams };
export const vehiclesRouter = Router();
const ve = vehiclesRouter;
ve.get('/', ...guard('transport.vehicles.read'), v({ query: val.vehicleList }), handler(({ schoolId, query }) => veh.listVehicles(schoolId, query)));
ve.post('/', ...guard('transport.vehicles.manage'), v({ body: val.vehicleBody }), handler(({ schoolId, actorId, body, ctx }) => veh.createVehicle(schoolId, actorId, body, ctx), { status: 201 }));
ve.get('/compliance', ...guard('transport.vehicles.read'), v({ query: val.complianceQuery }), handler(({ schoolId, query }) => veh.complianceReport(schoolId, query)));
ve.get('/:id', ...guard('transport.vehicles.read'), v(id), handler(({ schoolId, params }) => veh.getVehicle(schoolId, params.id)));
ve.patch('/:id', ...guard('transport.vehicles.manage'), v({ ...id, body: val.vehicleUpdate }), handler(({ schoolId, actorId, params, body, ctx }) => veh.updateVehicle(schoolId, actorId, params.id, body, ctx)));
ve.get('/:id/maintenance', ...guard('transport.vehicles.read'), v(id), handler(({ schoolId, params }) => veh.listMaintenance(schoolId, params.id)));
ve.post('/:id/maintenance', ...guard('transport.vehicles.manage'), v({ ...id, body: val.maintenanceBody }), handler(({ schoolId, actorId, params, body, ctx }) => veh.scheduleMaintenance(schoolId, actorId, params.id, body, ctx), { status: 201 }));
ve.post('/:id/maintenance/:maintenanceId/complete', ...guard('transport.vehicles.manage'), v({ params: val.maintenanceParams, body: val.maintenanceDone }), handler(({ schoolId, actorId, params, body, ctx }) => veh.completeMaintenance(schoolId, actorId, params.id, params.maintenanceId, body, ctx)));

export const routesRouter = Router();
const ro = routesRouter;
ro.get('/', ...guard('transport.routes.read'), v({ query: val.routeList }), handler(({ schoolId, query }) => rt.listRoutes(schoolId, query)));
ro.post('/', ...guard('transport.routes.manage'), v({ body: val.routeBody }), handler(({ schoolId, actorId, body, ctx }) => rt.createRoute(schoolId, actorId, body, ctx), { status: 201 }));
ro.get('/:id', ...guard('transport.routes.read'), v(id), handler(({ schoolId, params }) => rt.getRoute(schoolId, params.id)));
ro.patch('/:id', ...guard('transport.routes.manage'), v({ ...id, body: val.routeUpdate }), handler(({ schoolId, actorId, params, body, ctx }) => rt.updateRoute(schoolId, actorId, params.id, body, ctx)));
ro.delete('/:id', ...guard('transport.routes.manage'), v(id), handler(({ schoolId, actorId, params, ctx }) => rt.archiveRoute(schoolId, actorId, params.id, ctx)));

export const assignmentsRouter = Router();
assignmentsRouter.get('/', ...guard('transport.assignments.read'), v({ query: val.assignmentList }), handler(({ schoolId, query }) => rt.listAssignments(schoolId, query)));
assignmentsRouter.post('/', ...guard('transport.assignments.manage'), v({ body: val.assignmentBody }), handler(({ schoolId, actorId, body, ctx }) => rt.createAssignment(schoolId, actorId, body, ctx), { status: 201 }));
assignmentsRouter.post('/:id/end', ...guard('transport.assignments.manage'), v(id), handler(({ schoolId, actorId, params, ctx }) => rt.endAssignment(schoolId, actorId, params.id, ctx)));

export const tripsRouter = Router();
const t = tripsRouter;
t.get('/', ...guard('transport.trips.read'), v({ query: val.tripList }), handler(({ schoolId, grants, query }) => trip.listTrips(schoolId, grants, query)));
t.get('/mine', ...guard('transport.trips.read'), handler(({ schoolId, actorId }) => trip.myTrips(schoolId, actorId)));
t.get('/unresolved', ...guard('transport.trips.review'), handler(({ schoolId, grants }) => trip.unresolvedTrips(schoolId, grants)));
t.post('/', ...guard('transport.trips.manage'), v({ body: val.tripBody }), handler(({ schoolId, actorId, body, ctx }) => trip.createTrip(schoolId, actorId, body, ctx), { status: 201 }));
t.get('/:id', ...guard('transport.trips.read'), v(id), handler(({ schoolId, grants, access, params }) => trip.getTrip(schoolId, grants, access, params.id)));
t.post('/:id/roster/refresh', ...guard('transport.trips.manage'), v(id), handler(({ schoolId, grants, actorId, params, ctx }) => trip.refreshRoster(schoolId, grants, actorId, params.id, ctx)));
t.post('/:id/passengers', ...guard('transport.trips.manage'), v({ ...id, body: val.addPassengerBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => trip.addPassenger(schoolId, grants, actorId, params.id, body, ctx), { status: 201 }));
t.get('/:id/passengers/:studentId/receivers', ...guard('transport.passengers.record'), v({ params: val.passengerParams }), handler(({ schoolId, grants, params }) => trip.authorizedReceivers(schoolId, grants, params.id, params.studentId)));
t.post('/:id/passengers/:studentId/resolve', ...guard('transport.trips.review'), v({ params: val.passengerParams, body: val.resolveBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => trip.resolvePassenger(schoolId, grants, actorId, params.id, params.studentId, body, ctx)));
t.post('/:id/dispatch', ...guard('transport.trips.dispatch'), v({ ...id, body: val.dispatchBody }), handler(({ schoolId, grants, access, actorId, params, body, ctx }) => trip.dispatch(schoolId, grants, access, actorId, params.id, body, ctx)));
t.post('/:id/passenger-events', ...guard('transport.passengers.record'), v({ ...id, body: val.eventBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => trip.recordEvent(schoolId, grants, actorId, params.id, body, ctx), { status: 201 }));
t.post('/:id/sweep', ...guard('transport.passengers.record', 'transport.inspections.submit'), v({ ...id, body: val.sweepBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => trip.recordSweep(schoolId, grants, actorId, params.id, body, ctx), { status: 201 }));
t.post('/:id/complete', ...guard('transport.trips.dispatch'), v({ ...id, body: val.completeBody }), handler(({ schoolId, grants, access, actorId, params, body, ctx }) => trip.completeTrip(schoolId, grants, access, actorId, params.id, body, ctx)));
t.post('/:id/substitute-conductor', ...guard('transport.trips.manage'), v({ ...id, body: val.substituteBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => trip.substituteConductor(schoolId, grants, actorId, params.id, body, ctx)));
t.post('/:id/review', ...guard('transport.trips.review'), v({ ...id, body: val.reviewBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => trip.reviewTrip(schoolId, grants, actorId, params.id, body, ctx)));
t.post('/:id/cancel', ...guard('transport.trips.manage'), v({ ...id, body: val.cancelBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => trip.cancelTrip(schoolId, grants, actorId, params.id, body, ctx)));

export const inspectionsRouter = Router();
const is = inspectionsRouter;
is.get('/checklist', ...guard('transport.inspections.submit', 'transport.inspections.read'), handler(() => insp.checklistTemplate()));
is.get('/', ...guard('transport.inspections.read'), v({ query: val.inspectionList }), handler(({ schoolId, query }) => insp.listInspections(schoolId, query)));
is.post('/', ...guard('transport.inspections.submit'), v({ body: val.inspectionBody }), handler(({ schoolId, grants, access, actorId, body, ctx }) => insp.submitInspection(schoolId, grants, access, actorId, body, ctx), { status: 201 }));
is.post('/:id/clear', ...guard('transport.inspections.clear'), v({ ...id, body: val.clearBody }), handler(({ schoolId, actorId, params, body, ctx }) => insp.clearInspection(schoolId, actorId, params.id, body, ctx)));

export const incidentsRouter = Router();
const ic = incidentsRouter;
ic.get('/', ...guard('transport.incidents.read'), v({ query: val.incidentList }), handler(({ schoolId, grants, access, query }) => inc.listIncidents(schoolId, grants, access, query)));
ic.post('/', ...guard('transport.incidents.report'), v({ body: val.incidentBody }), handler(({ schoolId, grants, access, actorId, body, ctx }) => inc.reportIncident(schoolId, grants, access, actorId, body, ctx), { status: 201 }));
ic.post('/:id/acknowledge', ...guard('transport.incidents.manage'), v(id), handler(({ schoolId, actorId, params, ctx }) => inc.acknowledgeIncident(schoolId, actorId, params.id, ctx)));
ic.post('/:id/resolve', ...guard('transport.incidents.manage'), v({ ...id, body: val.resolveIncidentBody }), handler(({ schoolId, actorId, params, body, ctx }) => inc.resolveIncident(schoolId, actorId, params.id, body, ctx)));

export const reportsRouter = Router();
reportsRouter.get('/summary', ...guard('transport.trips.review', 'transport.vehicles.read'), v({ query: val.reportQuery }), handler(({ schoolId, query }) => rep.summary(schoolId, query)));
