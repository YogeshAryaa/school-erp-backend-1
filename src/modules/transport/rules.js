import { DAY_MS } from '../../shared/utils/dates.js';

export const VEHICLE_DOCS = [['registrationExpiry', 'Registration'], ['insuranceExpiry', 'Insurance'], ['fitnessExpiry', 'Fitness certificate'], ['permitExpiry', 'Permit']];

/** A document is valid through its expiry date (inclusive). A missing date counts as NOT valid: no paperwork, no dispatch. */
export function vehicleCompliance(vehicle, onDate, soonDays = 30) {
  const expired = []; const missing = []; const expiringSoon = [];
  for (const [field, label] of VEHICLE_DOCS) {
    const d = vehicle[field];
    if (!d) { missing.push(label); continue; }
    if (d < onDate) { expired.push(label); continue; }
    const days = Math.round((d - onDate) / DAY_MS);
    if (days <= soonDays) expiringSoon.push({ label, daysLeft: days });
  }
  return { valid: !expired.length && !missing.length, expired, missing, expiringSoon };
}

export const tripWindow = (plannedStart, durationMinutes) => ({ start: plannedStart, end: new Date(plannedStart.getTime() + durationMinutes * 60000) });
export const windowsOverlap = (a, b) => a.start < b.end && b.start < a.end;
export const runsOn = (route, dayOfWeek) => route.weekdays.includes(dayOfWeek);

// ---------------------------------------------------------------- inspections
export const DEFAULT_CHECKLIST = [
  { code: 'tyres', label: 'Tyres and wheels', safetyCritical: true }, { code: 'brakes', label: 'Brakes', safetyCritical: true }, { code: 'steering', label: 'Steering', safetyCritical: true },
  { code: 'lights', label: 'Headlights, brake lights and indicators', safetyCritical: true }, { code: 'emergency_exit', label: 'Emergency exit and doors', safetyCritical: true }, { code: 'fire_extinguisher', label: 'Fire extinguisher', safetyCritical: true },
  { code: 'seat_belts', label: 'Seats and seat belts', safetyCritical: false }, { code: 'first_aid', label: 'First-aid kit', safetyCritical: false }, { code: 'mirrors', label: 'Mirrors and windscreen', safetyCritical: false },
  { code: 'horn', label: 'Horn and wipers', safetyCritical: false }, { code: 'fuel', label: 'Fuel level adequate', safetyCritical: false }, { code: 'cleanliness', label: 'Interior clean, no loose objects', safetyCritical: false },
];
/** fail_critical blocks dispatch until someone authorised clears it; ordinary defects are recorded but do not block. */
export function inspectionResult(items) {
  if (items.some((i) => i.safetyCritical && i.result === 'fail')) return 'fail_critical';
  return items.some((i) => i.result === 'fail') ? 'pass_with_defects' : 'pass';
}
/** Every safety-critical item must be explicitly answered (pass or fail): it cannot be skipped as "n/a". */
export function inspectionProblems(items) {
  const problems = []; const byCode = new Map(items.map((i) => [i.code, i]));
  for (const c of DEFAULT_CHECKLIST.filter((x) => x.safetyCritical)) { const it = byCode.get(c.code); if (!it || it.result === 'na') problems.push(`${c.label} must be checked (pass or fail)`); }
  return problems;
}
/** Applies the server's definition of "safety-critical" (never the client's) to submitted items. */
export function normaliseItems(submitted) {
  const critical = new Map(DEFAULT_CHECKLIST.map((c) => [c.code, c]));
  return submitted.map((i) => ({ code: i.code, label: critical.get(i.code)?.label ?? i.label ?? i.code, safetyCritical: critical.get(i.code)?.safetyCritical ?? false, result: i.result, note: i.note }));
}

/** End-of-trip bus sweep: every spot where a child could be left behind must be checked and reported clear. */
export const SWEEP_CHECKLIST = [{ code: 'rear_seats', label: 'Back seats and rear of the bus' }, { code: 'empty_seats', label: 'Under and between all seats' }, { code: 'luggage_racks', label: 'Luggage racks and storage' }, { code: 'floor_aisles', label: 'Floor, aisle and steps' }];

// ---------------------------------------------------------------- dispatch
/**
 * Everything that must be true before a bus leaves. Returns the list of blockers (empty = may dispatch).
 * ctx: { trip, vehicle, onDate, driver, conductor, conductorRequired, inspection, passengerCount, odometerStart, sameLocalDay }
 * driver/conductor: { active, licenseValid (driver), onLeave }
 */
export function dispatchBlockers(ctx) {
  const b = []; const add = (code, message) => b.push({ code, message });
  if (ctx.trip.status !== 'scheduled') add('TRIP_NOT_SCHEDULED', `The trip is ${ctx.trip.status}.`);
  if (ctx.vehicle.status !== 'active') add('VEHICLE_NOT_ACTIVE', `The vehicle is ${ctx.vehicle.status}.`);
  const comp = vehicleCompliance(ctx.vehicle, ctx.onDate);
  if (!comp.valid) add('VEHICLE_DOCUMENTS', `Vehicle paperwork is not valid: ${[...comp.expired.map((x) => `${x} expired`), ...comp.missing.map((x) => `${x} missing`)].join(', ')}.`);
  if (!ctx.driver?.active) add('DRIVER_INACTIVE', 'The driver is not an active employee.');
  else { if (!ctx.driver.licenseValid) add('DRIVER_LICENSE', 'The driver has no verified, unexpired driving licence on record.'); if (ctx.driver.onLeave) add('DRIVER_ON_LEAVE', 'The driver is on approved leave.'); }
  if (!ctx.conductor) { if (ctx.conductorRequired) add('NO_CONDUCTOR', 'A conductor must be assigned.'); }
  else { if (!ctx.conductor.active) add('CONDUCTOR_INACTIVE', 'The conductor is not an active employee.'); else if (ctx.conductor.onLeave) add('CONDUCTOR_ON_LEAVE', 'The conductor is on approved leave.'); }
  if (!ctx.inspection) add('INSPECTION_MISSING', 'A pre-trip inspection is required.');
  else {
    if (!ctx.sameLocalDay) add('INSPECTION_STALE', 'The pre-trip inspection is not from the day of the trip.');
    if (ctx.inspection.result === 'fail_critical' && !ctx.inspection.clearedAt) add('INSPECTION_FAILED', 'A safety-critical inspection item failed. An authorised person must clear it before dispatch.');
  }
  if (ctx.passengerCount > ctx.vehicle.capacity) add('OVER_CAPACITY', `${ctx.passengerCount} passengers exceed the vehicle capacity of ${ctx.vehicle.capacity}.`);
  if (typeof ctx.odometerStart !== 'number' || ctx.odometerStart < ctx.vehicle.odometerKm) add('ODOMETER_INVALID', 'The starting odometer reading cannot be lower than the vehicle\'s last recorded reading.');
  return b;
}

// ---------------------------------------------------------------- passengers
export const handoverRequired = (gradeLevel, maxGrade) => gradeLevel !== undefined && gradeLevel !== null && gradeLevel <= maxGrade;
export const TERMINAL = ['absent', 'completed', 'resolved'];

/**
 * The passenger state machine. Returns { state, exception? } or null when the event is not allowed from the current state.
 * Boarding and drop-off are separate facts, and a trip finishing never moves anyone to a safe state.
 */
export function nextPassengerState(state, type, { direction, handoverRequired: needsHandover = false } = {}) {
  switch (type) {
    case 'boarded': return state === 'expected' ? { state: 'boarded' } : null;
    case 'pickup_absent': return state === 'expected' ? { state: 'absent' } : null;
    case 'missed_pickup': return state === 'expected' ? { state: 'exception', exception: 'missed_pickup' } : null;
    case 'dropped_off': return state === 'boarded' ? { state: direction === 'drop' && needsHandover ? 'dropped_pending_handover' : 'completed' } : null;
    case 'handover_confirmed': return state === 'dropped_pending_handover' ? { state: 'completed' } : null;
    case 'not_handed_over': return ['boarded', 'dropped_pending_handover'].includes(state) ? { state: 'exception', exception: 'not_handed_over' } : null;
    case 'exception_resolved': return ['expected', 'boarded', 'dropped_pending_handover', 'exception'].includes(state) ? { state: 'resolved' } : null;
    default: return null;
  }
}

/** Per-event payload rules. Returns problems (empty = ok). */
export function eventProblems(type, { direction, stopId, handover, method, note }) {
  const p = [];
  if (['boarded', 'pickup_absent', 'missed_pickup'].includes(type)) { if (direction === 'pickup' && !stopId) p.push('A stop is required for a pickup trip'); }
  if (type === 'boarded' && direction === 'drop' && stopId) p.push('Boarding on a drop trip happens at school: do not send a stop');
  if (type === 'dropped_off') { if (direction === 'drop' && !stopId) p.push('A stop is required for a drop-off'); if (direction === 'pickup' && stopId) p.push('Drop-off on a pickup trip happens at school: do not send a stop'); }
  if (type === 'handover_confirmed') {
    if (!handover || !['guardian', 'authorized_pickup'].includes(handover.toType)) p.push('Handover must be to a guardian or an authorised pickup person');
    else if (handover.toType === 'authorized_pickup' && !handover.pickupAuthorizationId) p.push('Choose the authorised pickup person');
    else if (handover.toType === 'guardian' && !handover.guardianId && !handover.personName) p.push('Name the guardian who received the child');
    if (!['authorized_list_match', 'guardian_known', 'otp'].includes(method)) p.push('State how the receiver was verified');
  }
  if (['not_handed_over', 'missed_pickup'].includes(type) && !note) p.push('A note is required');
  return p;
}

/** Trip reconciliation. After completion an "expected" passenger with no record is unresolved too: nobody is assumed safe. */
export function reconcileTrip(passengers, { completed }) {
  const unresolved = [];
  for (const p of passengers) {
    if (p.state === 'boarded') unresolved.push({ studentId: p.studentId, state: p.state, reason: 'Boarded but drop-off not recorded' });
    else if (p.state === 'dropped_pending_handover') unresolved.push({ studentId: p.studentId, state: p.state, reason: 'Dropped off but handover not confirmed' });
    else if (p.state === 'exception') unresolved.push({ studentId: p.studentId, state: p.state, reason: p.exception?.type === 'missed_pickup' ? 'Missed pickup' : 'Not handed over' });
    else if (p.state === 'expected' && completed) unresolved.push({ studentId: p.studentId, state: p.state, reason: 'No boarding or absence recorded' });
  }
  return { resolved: unresolved.length === 0, unresolved };
}

/** Escalation ladder for unresolved passengers after completion: level 1 after N minutes, level 2 after 3N. */
export function escalationLevelFor(since, now, minutes) {
  if (!since) return 0; const elapsed = (now - since) / 60000;
  return elapsed >= minutes * 3 ? 2 : elapsed >= minutes ? 1 : 0;
}

/** Trip visibility: school-wide sees all; otherwise trips where the caller (or one of their direct reports) is driver or conductor. */
export function buildTripFilter(grants, ctx) {
  if (grants.some((g) => g.scope?.type === 'school')) return { mode: 'all' };
  const ids = [];
  for (const g of grants) {
    if (['assigned_records', 'own_records'].includes(g.scope?.type) && ctx.meId) ids.push(ctx.meId);
    if (g.scope?.type === 'assigned_records') ids.push(...ctx.reportIds);
  }
  const uniq = [...new Set(ids.map(String))];
  return uniq.length ? { mode: 'filter', filter: { $or: [{ driverStaffId: { $in: uniq } }, { conductorStaffId: { $in: uniq } }] } } : { mode: 'none' };
}
