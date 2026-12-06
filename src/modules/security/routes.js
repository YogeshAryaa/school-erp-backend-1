import { Router } from 'express';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { ok } from '../../shared/utils/response.js';
import { auditContext } from '../../middleware/requestContext.js';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import { upload } from '../documents/routes.js';
import * as s from './service.js';
import * as val from './validation.js';

const id = { params: val.idParams };
export const visitorsRouter = Router();
const vr = visitorsRouter;
vr.get('/', ...guard('security.visitors.read'), v({ query: val.visitorList }), handler(({ schoolId, access, query }) => s.listVisitors(schoolId, access, query)));
vr.post('/', ...guard('security.visitors.create'), v({ body: val.visitorBody }), handler(({ schoolId, access, actorId, body, ctx }) => s.registerVisitor(schoolId, access, actorId, body, ctx), { status: 201 }));
vr.post('/:id/check-in', ...guard('security.visitors.check_in'), v({ ...id, body: val.checkInBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.checkIn(schoolId, actorId, params.id, body, ctx)));
vr.post('/:id/check-out', ...guard('security.visitors.check_out'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.checkOut(schoolId, actorId, params.id, ctx)));
vr.post('/:id/deny-entry', ...guard('security.visitors.deny'), v({ ...id, body: val.denyBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.denyEntry(schoolId, actorId, params.id, body, ctx)));

export const vehicleLogsRouter = Router();
vehicleLogsRouter.get('/', ...guard('security.vehicles.read'), v({ query: val.vehicleLogList }), handler(({ schoolId, query }) => s.listVehicleLogs(schoolId, query)));
vehicleLogsRouter.post('/', ...guard('security.vehicles.record'), v({ body: val.vehicleEntryBody }), handler(({ schoolId, actorId, body, ctx }) => s.recordVehicleEntry(schoolId, actorId, body, ctx), { status: 201 }));
vehicleLogsRouter.post('/:id/exit', ...guard('security.vehicles.record'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.recordVehicleExit(schoolId, actorId, params.id, ctx)));

export const incidentsRouter = Router();
const ir = incidentsRouter;
ir.get('/', ...guard('security.incidents.report', 'security.incidents.read'), v({ query: val.incidentList }), handler(({ schoolId, access, actorId, query }) => s.listIncidents(schoolId, access, actorId, query)));
ir.post('/', ...guard('security.incidents.report'), v({ body: val.incidentBody }), handler(({ schoolId, actorId, body, ctx }) => s.reportIncident(schoolId, actorId, body, ctx), { status: 201 }));
ir.get('/:id', ...guard('security.incidents.report', 'security.incidents.read'), v(id), handler(({ schoolId, access, actorId, params }) => s.getIncident(schoolId, access, actorId, params.id)));
ir.post('/:id/assign', ...guard('security.incidents.assign'), v({ ...id, body: val.assignBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.assignIncident(schoolId, actorId, params.id, body, ctx)));
ir.post('/:id/investigate', ...guard('security.incidents.resolve'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.startInvestigation(schoolId, actorId, params.id, ctx)));
ir.post('/:id/escalate', ...guard('security.incidents.escalate'), v({ ...id, body: val.noteBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.escalateIncident(schoolId, actorId, params.id, body, ctx)));
ir.post('/:id/resolve', ...guard('security.incidents.resolve'), v({ ...id, body: val.resolveBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.resolveIncident(schoolId, grants, actorId, params.id, body, ctx)));
ir.post('/:id/close', ...guard('security.incidents.resolve'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.closeIncident(schoolId, actorId, params.id, ctx)));
ir.post('/:id/evidence', ...guard('security.incidents.report'), upload.single('file'), v(id), asyncHandler(async (req, res) => { const { data } = await s.uploadIncidentEvidence(req.schoolId, req.auth.userId, req.params.id, req.file, auditContext(req)); return ok(res, data, { status: 201 }); }));
ir.post('/:id/evidence/:docId/download-link', ...guard('security.incidents.read_restricted'), v({ params: val.docParams }), handler(({ schoolId, actorId, params, ctx }) => s.incidentEvidenceLink(schoolId, actorId, params.id, params.docId, ctx)));

export const gateRouter = Router();
const g = gateRouter;
g.get('/students/search', ...guard('security.pickups.verify'), v({ query: val.gateSearch }), handler(({ schoolId, query }) => s.gateSearch(schoolId, query)));
g.get('/students/:id/receivers', ...guard('security.pickups.verify'), v(id), handler(({ schoolId, params }) => s.gateReceivers(schoolId, params.id)));
g.post('/pickup-releases', ...guard('security.pickups.verify'), v({ body: val.releaseBody }), handler(({ schoolId, actorId, body, ctx }) => s.releaseStudent(schoolId, actorId, body, ctx), { status: 201 }));
g.get('/pickup-releases', ...guard('security.pickups.read'), v({ query: val.releaseList }), handler(({ schoolId, query }) => s.listReleases(schoolId, query)));
