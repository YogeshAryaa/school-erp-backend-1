import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as shift from './shift.service.js';
import * as roster from './roster.service.js';
import * as att from './attendance.service.js';
import * as leave from './leave.service.js';
import * as val from './validation.js';

const id = { params: val.idParams };

export const shiftsRouter = Router();
const sh = shiftsRouter;
sh.get('/', ...guard('hr.shifts.read', 'hr.attendance.mark'), handler(({ schoolId }) => shift.listShifts(schoolId)));
sh.post('/', ...guard('hr.shifts.manage'), v({ body: val.shiftBody }), handler(({ schoolId, actorId, body, ctx }) => shift.createShift(schoolId, actorId, body, ctx), { status: 201 }));
sh.patch('/:id', ...guard('hr.shifts.manage'), v({ ...id, body: val.shiftUpdate }), handler(({ schoolId, actorId, params, body, ctx }) => shift.updateShift(schoolId, actorId, params.id, body, ctx)));
sh.delete('/:id', ...guard('hr.shifts.manage'), v(id), handler(({ schoolId, actorId, params, ctx }) => shift.archiveShift(schoolId, actorId, params.id, ctx)));

export const rostersRouter = Router();
const ro = rostersRouter;
ro.get('/', ...guard('hr.rosters.read'), v({ query: val.rosterList }), handler(({ schoolId, grants, query }) => roster.listRosters(schoolId, grants, query)));
ro.get('/mine', ...guard('hr.attendance.mark'), v({ query: val.mineQuery }), handler(({ schoolId, actorId, query }) => roster.myRosters(schoolId, actorId, query)));
ro.post('/', ...guard('hr.rosters.manage'), v({ body: val.rosterBody }), handler(({ schoolId, grants, actorId, body, ctx }) => roster.createRosters(schoolId, grants, actorId, body, ctx), { status: 201 }));
ro.delete('/:id', ...guard('hr.rosters.manage'), v(id), handler(({ schoolId, grants, actorId, params, ctx }) => roster.cancelRoster(schoolId, grants, actorId, params.id, ctx)));
ro.post('/:id/substitute', ...guard('hr.rosters.manage'), v({ ...id, body: val.substituteBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => roster.substitute(schoolId, grants, actorId, params.id, body, ctx), { status: 201 }));

export const staffAttendanceRouter = Router();
const sa = staffAttendanceRouter;
sa.get('/', ...guard('hr.attendance.read'), v({ query: val.attendanceList }), handler(({ schoolId, grants, query }) => att.listAttendance(schoolId, grants, query)));
sa.get('/mine', ...guard('hr.attendance.mark'), v({ query: val.mineQuery }), handler(({ schoolId, actorId, query }) => att.myAttendance(schoolId, actorId, query)));
sa.get('/summary', ...guard('hr.attendance.read'), v({ query: val.summaryQuery }), handler(({ schoolId, grants, query }) => att.monthlySummary(schoolId, grants, query)));
sa.post('/check-in', ...guard('hr.attendance.mark'), v({ body: val.checkBody }), handler(({ schoolId, grants, access, actorId, body, ctx }) => att.checkIn(schoolId, grants, access, actorId, body, ctx), { status: 201 }));
sa.post('/check-out', ...guard('hr.attendance.mark'), v({ body: val.checkBody }), handler(({ schoolId, grants, access, actorId, body, ctx }) => att.checkOut(schoolId, grants, access, actorId, body, ctx)));
sa.get('/:id/corrections', ...guard('hr.attendance.read'), v(id), handler(({ schoolId, grants, params }) => att.listCorrections(schoolId, grants, params.id)));
sa.post('/:id/corrections', ...guard('hr.attendance.correct'), v({ ...id, body: val.correctionBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => att.correct(schoolId, grants, actorId, params.id, body, ctx), { status: 201 }));

export const leaveTypesRouter = Router();
const lt = leaveTypesRouter;
lt.get('/', ...guard('hr.leave.read', 'hr.leave.request'), handler(({ schoolId }) => leave.listLeaveTypes(schoolId)));
lt.post('/', ...guard('hr.leave.manage'), v({ body: val.leaveTypeBody }), handler(({ schoolId, actorId, body, ctx }) => leave.createLeaveType(schoolId, actorId, body, ctx), { status: 201 }));
lt.patch('/:id', ...guard('hr.leave.manage'), v({ ...id, body: val.leaveTypeUpdate }), handler(({ schoolId, actorId, params, body, ctx }) => leave.updateLeaveType(schoolId, actorId, params.id, body, ctx)));
lt.delete('/:id', ...guard('hr.leave.manage'), v(id), handler(({ schoolId, actorId, params, ctx }) => leave.archiveLeaveType(schoolId, actorId, params.id, ctx)));

export const leaveBalancesRouter = Router();
leaveBalancesRouter.get('/', ...guard('hr.leave.read', 'hr.leave.request'), v({ query: val.balanceQuery }), handler(({ schoolId, grants, access, actorId, query }) => leave.getBalances(schoolId, grants, access, actorId, query)));
leaveBalancesRouter.post('/adjust', ...guard('hr.leave.manage'), v({ body: val.adjustBody }), handler(({ schoolId, grants, actorId, body, ctx }) => leave.adjustBalance(schoolId, grants, actorId, body, ctx)));

export const leaveRequestsRouter = Router();
const lr = leaveRequestsRouter;
lr.get('/', ...guard('hr.leave.read'), v({ query: val.leaveList }), handler(({ schoolId, grants, query }) => leave.listRequests(schoolId, grants, query)));
lr.get('/mine', ...guard('hr.leave.request'), handler(({ schoolId, actorId }) => leave.myRequests(schoolId, actorId)));
lr.post('/', ...guard('hr.leave.request'), v({ body: val.leaveRequestBody }), handler(({ schoolId, grants, access, actorId, body, ctx }) => leave.createRequest(schoolId, grants, access, actorId, body, ctx), { status: 201 }));
lr.post('/:id/approve', ...guard('hr.leave.approve'), v({ ...id, body: val.decisionBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => leave.decide(schoolId, grants, actorId, params.id, 'approve', body.note, ctx)));
lr.post('/:id/reject', ...guard('hr.leave.approve'), v({ ...id, body: val.decisionBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => leave.decide(schoolId, grants, actorId, params.id, 'reject', body.note, ctx)));
lr.post('/:id/cancel', ...guard('hr.leave.request', 'hr.leave.manage'), v(id), handler(({ schoolId, grants, access, actorId, params, ctx }) => leave.cancel(schoolId, grants, access, actorId, params.id, ctx)));
