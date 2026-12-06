import { describe, it, expect } from 'vitest';
import { vehicleCompliance, tripWindow, windowsOverlap, inspectionResult, inspectionProblems, normaliseItems, DEFAULT_CHECKLIST, dispatchBlockers, handoverRequired, nextPassengerState, eventProblems, reconcileTrip, escalationLevelFor, buildTripFilter } from '../../src/modules/transport/rules.js';
import { renderTemplate } from '../../src/modules/notifications/templates.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { PERMISSION_SET } from '../../src/shared/permissions/catalogue.js';

const d = (s) => new Date(`${s}T00:00:00Z`);
const by = Object.fromEntries(ROLE_TEMPLATES.map((r) => [r.key, r]));

describe('vehicle paperwork', () => {
  const v = { registrationExpiry: d('2027-01-01'), insuranceExpiry: d('2026-12-31'), fitnessExpiry: d('2026-11-30'), permitExpiry: d('2027-06-01') };
  it('is valid through the expiry date inclusive; expired and missing documents invalidate', () => {
    expect(vehicleCompliance(v, d('2026-11-15')).valid).toBe(true);
    expect(vehicleCompliance(v, d('2026-11-30')).valid).toBe(true);
    const c = vehicleCompliance(v, d('2026-12-01')); expect([c.valid, c.expired]).toEqual([false, ['Fitness certificate']]);
    expect(vehicleCompliance({ ...v, insuranceExpiry: undefined }, d('2026-11-15'))).toMatchObject({ valid: false, missing: ['Insurance'] });
  });
  it('trip windows overlap only when they intersect', () => {
    const a = tripWindow(new Date('2026-11-04T01:00:00Z'), 60); const b = tripWindow(new Date('2026-11-04T02:00:00Z'), 60); const c = tripWindow(new Date('2026-11-04T01:30:00Z'), 60);
    expect(windowsOverlap(a, b)).toBe(false); expect(windowsOverlap(a, c)).toBe(true);
  });
});
describe('inspections', () => {
  const items = (o = {}) => DEFAULT_CHECKLIST.map((c) => ({ ...c, result: o[c.code] ?? 'pass' }));
  it('a failed safety-critical item is fail_critical; other failures are defects', () => {
    expect(inspectionResult(items())).toBe('pass'); expect(inspectionResult(items({ brakes: 'fail' }))).toBe('fail_critical'); expect(inspectionResult(items({ first_aid: 'fail' }))).toBe('pass_with_defects');
  });
  it('critical items cannot be skipped; the server decides what is critical', () => {
    expect(inspectionProblems(items({ brakes: 'na' }))).toEqual(['Brakes must be checked (pass or fail)']); expect(inspectionProblems(items({ first_aid: 'na' }))).toEqual([]);
    const n = normaliseItems([{ code: 'brakes', label: 'x', result: 'fail', safetyCritical: false }]); expect(n[0].safetyCritical).toBe(true); expect(inspectionResult(n)).toBe('fail_critical');
  });
});
describe('dispatch blockers', () => {
  const ok = () => ({ trip: { status: 'scheduled' }, vehicle: { status: 'active', capacity: 40, odometerKm: 1000, registrationExpiry: d('2027-01-01'), insuranceExpiry: d('2027-01-01'), fitnessExpiry: d('2027-01-01'), permitExpiry: d('2027-01-01') },
    onDate: d('2026-11-04'), driver: { active: true, licenseValid: true, onLeave: false }, conductor: { active: true, onLeave: false }, conductorRequired: true, inspection: { result: 'pass' }, sameLocalDay: true, passengerCount: 30, odometerStart: 1000 });
  const codes = (o) => dispatchBlockers({ ...ok(), ...o }).map((b) => b.code);
  it('a compliant trip has no blockers; every safety condition blocks', () => {
    expect(codes({})).toEqual([]);
    expect(codes({ vehicle: { ...ok().vehicle, insuranceExpiry: d('2026-11-01') } })).toContain('VEHICLE_DOCUMENTS'); expect(codes({ driver: { active: true, licenseValid: false } })).toContain('DRIVER_LICENSE');
    expect(codes({ conductor: null })).toContain('NO_CONDUCTOR'); expect(codes({ passengerCount: 41 })).toContain('OVER_CAPACITY'); expect(codes({ odometerStart: 999 })).toContain('ODOMETER_INVALID');
    expect(codes({ inspection: { result: 'fail_critical' } })).toEqual(['INSPECTION_FAILED']); expect(codes({ inspection: { result: 'fail_critical', clearedAt: new Date() } })).toEqual([]); expect(codes({ inspection: null })).toEqual(['INSPECTION_MISSING']);
  });
});
describe('passenger state machine (the safety core)', () => {
  const next = (state, type, o) => nextPassengerState(state, type, { direction: 'drop', handoverRequired: false, ...o });
  it('a drop trip with required handover: dropping off is NOT safe until the handover is confirmed', () => {
    expect(next('boarded', 'dropped_off', { handoverRequired: true })).toEqual({ state: 'dropped_pending_handover' }); expect(next('dropped_pending_handover', 'handover_confirmed')).toEqual({ state: 'completed' });
    expect(next('boarded', 'handover_confirmed')).toBeNull(); expect(next('boarded', 'dropped_off', { direction: 'pickup', handoverRequired: true })).toEqual({ state: 'completed' });
  });
  it('exceptions stay open; terminal states cannot be changed by ordinary events', () => {
    expect(next('boarded', 'not_handed_over')).toEqual({ state: 'exception', exception: 'not_handed_over' }); expect(next('expected', 'missed_pickup')).toEqual({ state: 'exception', exception: 'missed_pickup' });
    for (const st of ['absent', 'completed', 'resolved']) for (const t of ['boarded', 'pickup_absent', 'dropped_off', 'handover_confirmed', 'not_handed_over', 'missed_pickup', 'exception_resolved']) expect(next(st, t), `${st}:${t}`).toBeNull();
    expect(next('exception', 'exception_resolved')).toEqual({ state: 'resolved' }); expect(next('boarded', 'boarded')).toBeNull(); expect(next('expected', 'dropped_off')).toBeNull();
  });
  it('handover follows the grade rule; event payload rules', () => {
    expect([handoverRequired(1, 5), handoverRequired(6, 5), handoverRequired(undefined, 5)]).toEqual([true, false, false]);
    expect(eventProblems('boarded', { direction: 'pickup' })).toHaveLength(1); expect(eventProblems('dropped_off', { direction: 'drop' })).toHaveLength(1);
    expect(eventProblems('handover_confirmed', { direction: 'drop', method: 'manual', handover: { toType: 'guardian', personName: 'x' } })).toHaveLength(1); expect(eventProblems('not_handed_over', { direction: 'drop' })).toHaveLength(1);
  });
});
describe('trip reconciliation: nobody is assumed safe', () => {
  const pax = (...states) => states.map((s, i) => ({ studentId: `s${i}`, state: s, ...(s === 'exception' && { exception: { type: 'not_handed_over' } }) }));
  it('completed trips with every child accounted for are resolved; otherwise unresolved with reasons', () => {
    expect(reconcileTrip(pax('completed', 'absent', 'resolved'), { completed: true }).resolved).toBe(true);
    expect(reconcileTrip(pax('boarded', 'dropped_pending_handover', 'exception', 'expected'), { completed: true }).unresolved.map((u) => u.reason)).toEqual(['Boarded but drop-off not recorded', 'Dropped off but handover not confirmed', 'Not handed over', 'No boarding or absence recorded']);
    expect(reconcileTrip(pax('expected'), { completed: false }).resolved).toBe(true); expect(reconcileTrip(pax('boarded'), { completed: false }).resolved).toBe(false);
  });
  it('escalation ladder and trip visibility', () => {
    const since = new Date('2026-11-04T10:00:00Z'); const at = (m) => new Date(since.getTime() + m * 60000);
    expect([0, 9, 10, 29, 30].map((m) => escalationLevelFor(since, at(m), 10))).toEqual([0, 0, 1, 1, 2]);
    const g = (type) => ({ code: 'transport.trips.read', scope: { type } });
    expect(buildTripFilter([g('school')], {})).toEqual({ mode: 'all' }); expect(buildTripFilter([g('assigned_records')], { meId: 'sup', reportIds: ['d1'] }).filter.$or[1]).toEqual({ conductorStaffId: { $in: ['sup', 'd1'] } }); expect(buildTripFilter([g('linked_children')], { meId: 'me', reportIds: [] }).mode).toBe('none');
  });
});
describe('templates and roles', () => {
  it('transport notifications are generic and never name the child or place', () => {
    for (const key of ['child_boarded', 'child_dropped', 'child_not_handed_over', 'transport_alert']) for (const lang of ['en', 'hi']) { const m = renderTemplate(key, lang, { studentName: 'Asha', stop: 'Gate 4' }); expect(`${m.subject} ${m.body}`).not.toMatch(/Asha|Gate|\d{2,}/); }
  });
  it('drivers and conductors have minimal rights; only the transport supervisor (and school admin) clears inspections, assigns and reviews trips', () => {
    for (const p of ['transport.passengers.read', 'transport.passengers.record', 'transport.trips.manage', 'transport.trips.review', 'transport.inspections.clear', 'students.read']) expect(by.BUS_DRIVER.permissions, `driver:${p}`).not.toContain(p);
    for (const p of ['transport.trips.dispatch', 'transport.trips.manage', 'transport.inspections.clear', 'students.read']) expect(by.BUS_CONDUCTOR.permissions, `conductor:${p}`).not.toContain(p);
    for (const p of ['transport.inspections.clear', 'transport.trips.manage', 'transport.trips.review', 'transport.vehicles.manage']) expect(ROLE_TEMPLATES.filter((r) => r.permissions.includes(p)).map((r) => r.key).sort(), p).toEqual(['SCHOOL_ADMIN', 'TRANSPORT_SUPERVISOR']);
    for (const k of ['TEACHER', 'ACCOUNTANT', 'GATE_GUARD', 'PARENT', 'STUDENT']) expect(by[k].permissions.some((p) => p.startsWith('transport.')), k).toBe(false);
    for (const r of ROLE_TEMPLATES) for (const p of r.permissions) expect(PERMISSION_SET.has(p), `${r.key}:${p}`).toBe(true);
  });
});
