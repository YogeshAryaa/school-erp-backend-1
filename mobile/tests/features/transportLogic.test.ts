import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { BACKEND, backendAvailable, contractIssues } from '../helpers/backend';
import { newEventKey } from '../../src/features/fieldops/gateLogic';
import { allowedEvents, assignmentBody, assignmentProblem, buildEventPayload, eventProblem, groupByStop, inspectionPayload, maintenanceDoneBody, maintenanceToBody, odometerProblem, resolveBody, resolveProblem, reviewBody, reviewProblem, routeToBody, stillOpen, sweepComplete, sweepPayload, unansweredCritical, type EventType } from '../../src/features/fieldops/tripLogic';

const ID = '507f1f77bcf86cd799439011';
const TYPES: EventType[] = ['boarded', 'pickup_absent', 'dropped_off', 'handover_confirmed', 'not_handed_over', 'missed_pickup'];
const STATES = ['expected', 'boarded', 'absent', 'dropped_pending_handover', 'completed', 'exception', 'resolved'];

test('events offered per state are exactly the ones the server accepts', { skip: !backendAvailable }, async () => {
  const { nextPassengerState } = await import(pathToFileURL(`${BACKEND}/src/modules/transport/rules.js`).href);
  for (const direction of ['pickup', 'drop']) for (const handoverRequired of [true, false]) for (const state of STATES) {
    const accepted = TYPES.filter((t) => nextPassengerState(state, t, { direction, handoverRequired }) !== null).sort();
    assert.deepEqual([...allowedEvents(state)].sort(), accepted, `${state} (${direction}, handover ${handoverRequired})`);
  }
});

test('event payloads pass the server rules and schema for every direction and type', { skip: !backendAvailable }, async () => {
  const { eventProblems } = await import(pathToFileURL(`${BACKEND}/src/modules/transport/rules.js`).href);
  const { eventBody } = await import(pathToFileURL(`${BACKEND}/src/modules/transport/validation.js`).href);
  const handovers = [{ toType: 'guardian' as const, guardianId: ID }, { toType: 'authorized_pickup' as const, pickupAuthorizationId: ID }];
  for (const direction of ['pickup', 'drop'] as const) for (const type of TYPES) for (const handover of type === 'handover_confirmed' ? handovers : [undefined]) {
    const payload: any = buildEventPayload({ direction, passenger: { studentId: ID, stopId: ID }, type, note: ' went home sick ', handover, eventKey: newEventKey() });
    assert.deepEqual(contractIssues(eventBody, payload), [], JSON.stringify(payload));
    assert.deepEqual(eventProblems(type, { direction, stopId: payload.stopId, handover: payload.handover, method: payload.method, note: payload.note }), [], `${direction} ${type}`);
  }
});

test('notes and receivers are required where the server requires them', () => {
  assert.ok(eventProblem('not_handed_over', ' '));
  assert.ok(eventProblem('missed_pickup', 'ab'));
  assert.equal(eventProblem('missed_pickup', 'child was not at the stop'), undefined);
  assert.ok(eventProblem('handover_confirmed', '', undefined));
  assert.equal(eventProblem('boarded', ''), undefined);
});

test('stops follow the trip direction', () => {
  const p = { studentId: ID, stopId: 'S1' };
  assert.equal((buildEventPayload({ direction: 'pickup', passenger: p, type: 'boarded', eventKey: 'k1234567' }) as any).stopId, 'S1');
  assert.equal((buildEventPayload({ direction: 'drop', passenger: p, type: 'boarded', eventKey: 'k1234567' }) as any).stopId, undefined);
  assert.equal((buildEventPayload({ direction: 'drop', passenger: p, type: 'dropped_off', eventKey: 'k1234567' }) as any).stopId, 'S1');
  assert.equal((buildEventPayload({ direction: 'pickup', passenger: p, type: 'dropped_off', eventKey: 'k1234567' }) as any).stopId, undefined);
});

test('sweep payload covers every required item and matches the schema', { skip: !backendAvailable }, async () => {
  const { sweepBody } = await import(pathToFileURL(`${BACKEND}/src/modules/transport/validation.js`).href);
  const all = { rear_seats: true, empty_seats: true, luggage_racks: true, floor_aisles: false };
  assert.ok(sweepComplete(all)); assert.ok(!sweepComplete({ rear_seats: true }));
  assert.deepEqual(contractIssues(sweepBody, sweepPayload(all, ' ok ')), []);
  assert.equal(sweepPayload(all).items.find((i) => i.code === 'floor_aisles')?.ok, false);
  const src = await import(pathToFileURL(`${BACKEND}/src/modules/transport/rules.js`).href);
  if (src.SWEEP_CHECKLIST) assert.deepEqual(sweepPayload(all).items.map((i) => i.code).sort(), src.SWEEP_CHECKLIST.map((c: any) => c.code ?? c).sort());
});

test('inspection payload matches the schema and the server will accept it', { skip: !backendAvailable }, async () => {
  const { inspectionBody } = await import(pathToFileURL(`${BACKEND}/src/modules/transport/validation.js`).href);
  const { DEFAULT_CHECKLIST, inspectionProblems } = await import(pathToFileURL(`${BACKEND}/src/modules/transport/rules.js`).href);
  const answers = Object.fromEntries(DEFAULT_CHECKLIST.map((c: any) => [c.code, 'pass'])) as any;
  const p = inspectionPayload({ vehicleId: ID, tripId: ID, type: 'pre_trip', items: DEFAULT_CHECKLIST, answers, odometerKm: '1,200', notes: ' fine ' });
  assert.deepEqual(contractIssues(inspectionBody, p), []);
  assert.deepEqual(inspectionProblems(p.items), []);
  assert.deepEqual(unansweredCritical(DEFAULT_CHECKLIST, {}).length, DEFAULT_CHECKLIST.filter((c: any) => c.safetyCritical).length);
  assert.deepEqual(unansweredCritical(DEFAULT_CHECKLIST, answers), []);
  // an unanswered critical item is reported by the client AND refused by the server
  const gap = inspectionPayload({ vehicleId: ID, tripId: ID, type: 'pre_trip', items: DEFAULT_CHECKLIST, answers: { ...answers, brakes: undefined } });
  assert.ok(inspectionProblems(gap.items).length > 0);
});

test('resolve, review, assignment, route and maintenance bodies match the schemas', { skip: !backendAvailable }, async () => {
  const v = await import(pathToFileURL(`${BACKEND}/src/modules/transport/validation.js`).href);
  assert.deepEqual(contractIssues(v.resolveBody, resolveBody('guardian_collected', ' collected at gate ', ' Mrs Rao ')), []);
  assert.deepEqual(contractIssues(v.resolveBody, resolveBody('located_safe', 'found at the library', 'ignored')), []);
  assert.equal((resolveBody('located_safe', 'found', 'x') as any).personName, undefined);
  assert.ok(resolveProblem('guardian_collected', 'long enough note', ''));
  assert.ok(resolveProblem(undefined, 'long enough note', ''));
  assert.ok(resolveProblem('located_safe', 'abc', ''));
  assert.deepEqual(contractIssues(v.reviewBody, reviewBody('approved', '')), []);
  assert.deepEqual(contractIssues(v.reviewBody, reviewBody('flagged', ' late ')), []);
  assert.ok(reviewProblem('flagged', ' ')); assert.equal(reviewProblem('approved', ''), undefined);
  const leg = { routeId: ID, stopId: ID };
  assert.deepEqual(contractIssues(v.assignmentBody, assignmentBody({ studentId: ID, academicSessionId: ID, pickup: leg, drop: {} })), []);
  assert.ok(assignmentProblem({ studentId: ID, academicSessionId: ID, pickup: {}, drop: {} }));
  assert.ok(assignmentProblem({ studentId: ID, academicSessionId: ID, pickup: { routeId: ID }, drop: {} }));
  assert.equal(assignmentProblem({ studentId: ID, academicSessionId: ID, pickup: leg, drop: {} }), undefined);
  const route = routeToBody({ name: 'North', code: 'N-1', direction: 'pickup', startTime: '07:00', durationMinutes: 45, weekdays: ['1', '2', '0'], stops: [{ name: 'Gate', offsetMinutes: 5 }, { name: 'Park' }] });
  assert.deepEqual(contractIssues(v.routeBody, route), []);
  assert.deepEqual(route.weekdays, [1, 2, 0]); assert.equal(route.stops[1].offsetMinutes, undefined);
  assert.deepEqual(contractIssues(v.maintenanceBody, maintenanceToBody({ type: 'Oil change', dueDate: '2026-12-01', dueKm: '', notes: '' })), []);
  assert.deepEqual(contractIssues(v.maintenanceDone, maintenanceDoneBody('52,000', ' ok ') as any), []);
  assert.equal(typeof maintenanceDoneBody('abc', ''), 'string');
});

test('odometer, grouping and open-children helpers', () => {
  assert.ok(odometerProblem('')); assert.ok(odometerProblem('abc')); assert.ok(odometerProblem('50', 100)); assert.equal(odometerProblem('150', 100), undefined);
  const stops = [{ id: 'b', name: 'Park', sequence: 2 }, { id: 'a', name: 'Gate', sequence: 1 }];
  const g = groupByStop([{ studentId: '1', stopId: 'b', state: 'expected' }, { studentId: '2', stopId: 'a', state: 'expected' }, { studentId: '3', stopId: null, state: 'expected' }], stops);
  assert.deepEqual(g.map((x) => x.stop), ['Gate', 'Park', 'No stop']);
  assert.deepEqual(stillOpen([{ studentId: '1', state: 'completed' }, { studentId: '2', state: 'exception' }, { studentId: '3', state: 'boarded' }, { studentId: '4', state: 'absent' }, { studentId: '5', state: 'resolved' }]).map((p) => p.studentId), ['2', '3']);
});
