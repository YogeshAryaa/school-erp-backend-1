/**
 * Pure rules for running a bus trip. They mirror the server's passenger state machine (transport/rules.js); the server
 * remains the authority and the tests compare this file against it.
 */
export type Direction = 'pickup' | 'drop';
export type PassengerState = 'expected' | 'boarded' | 'absent' | 'dropped_pending_handover' | 'completed' | 'exception' | 'resolved';
export type EventType = 'boarded' | 'pickup_absent' | 'dropped_off' | 'handover_confirmed' | 'not_handed_over' | 'missed_pickup';
export type Passenger = { studentId: string; name?: string | null; stopId?: string | null; state: PassengerState | string; handoverRequired?: boolean; exception?: string | null };

export const NEEDS_NOTE: EventType[] = ['not_handed_over', 'missed_pickup'];
export const EVENT_LABEL: Record<EventType, string> = { boarded: 'Boarded', pickup_absent: 'Absent', dropped_off: 'Dropped off', handover_confirmed: 'Handed over', not_handed_over: 'Not handed over', missed_pickup: 'Missed pickup' };

/** Which events the conductor may record for a passenger in this state. */
export function allowedEvents(state: string): EventType[] {
  switch (state) {
    case 'expected': return ['boarded', 'pickup_absent', 'missed_pickup'];
    case 'boarded': return ['dropped_off', 'not_handed_over'];
    case 'dropped_pending_handover': return ['handover_confirmed', 'not_handed_over'];
    default: return [];
  }
}

export type HandoverTo = { toType: 'guardian'; guardianId: string } | { toType: 'authorized_pickup'; pickupAuthorizationId: string };

/** Builds the request body for one passenger event. Stop rules follow the trip direction. */
export function buildEventPayload(input: { direction: Direction; passenger: Pick<Passenger, 'studentId' | 'stopId'>; type: EventType; note?: string; handover?: HandoverTo; eventKey: string }) {
  const { direction, passenger, type, handover, eventKey } = input;
  const note = (input.note ?? '').trim();
  const body: Record<string, unknown> = { studentId: passenger.studentId, type, eventKey };
  const needsStop = (['boarded', 'pickup_absent', 'missed_pickup'].includes(type) && direction === 'pickup') || (type === 'dropped_off' && direction === 'drop');
  if (needsStop && passenger.stopId) body.stopId = passenger.stopId;
  if (type === 'handover_confirmed' && handover) { body.handover = handover; body.method = handover.toType === 'authorized_pickup' ? 'authorized_list_match' : 'guardian_known'; }
  if (note) body.note = note;
  return body;
}

export const eventProblem = (type: EventType, note: string, handover?: HandoverTo): string | undefined => {
  if (NEEDS_NOTE.includes(type) && note.trim().length < 3) return 'A short note is required';
  if (type === 'handover_confirmed' && !handover) return 'Choose who received the child';
  return undefined;
};

export const groupByStop = (passengers: Passenger[], stops: { id: string; name: string; sequence?: number }[]) => {
  const order = [...stops].sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
  const known = new Set(order.map((s) => String(s.id)));
  const groups = order.map((s) => ({ stop: s.name, items: passengers.filter((p) => String(p.stopId) === String(s.id)) })).filter((g) => g.items.length);
  const rest = passengers.filter((p) => !p.stopId || !known.has(String(p.stopId)));
  return rest.length ? [...groups, { stop: 'No stop', items: rest }] : groups;
};

/** Children still needing action once the trip is done (the server keeps them unresolved until someone records what happened). */
export const stillOpen = (passengers: Passenger[]) => passengers.filter((p) => !['completed', 'absent', 'resolved'].includes(String(p.state)));

export const SWEEP_ITEMS = [{ code: 'rear_seats', label: 'Back seats and rear of the bus' }, { code: 'empty_seats', label: 'Under and between all seats' }, { code: 'luggage_racks', label: 'Luggage racks and storage' }, { code: 'floor_aisles', label: 'Floor, aisle and steps' }];

export const sweepPayload = (answers: Record<string, boolean>, notes?: string) => ({ items: SWEEP_ITEMS.map((i) => ({ code: i.code, label: i.label, ok: answers[i.code] === true })), ...(notes?.trim() ? { notes: notes.trim() } : {}) });
export const sweepComplete = (answers: Record<string, boolean | undefined>) => SWEEP_ITEMS.every((i) => typeof answers[i.code] === 'boolean');

export const odometerProblem = (text: string, min = 0): string | undefined => {
  const n = Number(String(text).replace(/,/g, ''));
  if (!String(text).trim() || !Number.isFinite(n)) return 'Enter the odometer reading';
  if (n < min) return `The reading cannot be lower than ${min}`;
  if (n > 5_000_000) return 'That reading looks too high';
  return undefined;
};

/** Inspection answers -> body. Items the driver did not answer are sent as "na"; the server insists the safety-critical ones are answered. */
export type InspectionItem = { code: string; label?: string; safetyCritical?: boolean };
export const inspectionPayload = (input: { vehicleId: string; tripId?: string; type: 'pre_trip' | 'post_trip' | 'periodic'; items: InspectionItem[]; answers: Record<string, 'pass' | 'fail' | 'na' | undefined>; notes?: string; odometerKm?: string }) => {
  const notes = (input.notes ?? '').trim();
  const odo = Number(String(input.odometerKm ?? '').replace(/,/g, ''));
  return { vehicleId: input.vehicleId, ...(input.tripId ? { tripId: input.tripId } : {}), type: input.type, items: input.items.map((i) => ({ code: i.code, label: i.label ?? i.code, result: input.answers[i.code] ?? 'na' })), ...(String(input.odometerKm ?? '').trim() && Number.isFinite(odo) ? { odometerKm: odo } : {}), ...(notes ? { notes } : {}) };
};
export const unansweredCritical = (items: InspectionItem[], answers: Record<string, string | undefined>) => items.filter((i) => i.safetyCritical && (!answers[i.code] || answers[i.code] === 'na')).map((i) => i.label ?? i.code);

/** Server error details (e.g. why a dispatch is blocked) as readable lines. */
export const detailLines = (e: any): string[] => (Array.isArray(e?.details) ? e.details.map((d: any) => d?.message).filter(Boolean) : []);

export const RESOLUTIONS = [{ value: 'guardian_collected', label: 'A guardian collected the child' }, { value: 'returned_to_school', label: 'Returned to school' }, { value: 'located_safe', label: 'Located safe' }, { value: 'absent_confirmed', label: 'Confirmed absent' }];
export const resolveProblem = (resolution: string | undefined, note: string, personName: string): string | undefined => {
  if (!resolution) return 'Choose what happened';
  if (note.trim().length < 5) return 'Describe what happened (at least 5 characters)';
  if (resolution === 'guardian_collected' && personName.trim().length < 2) return 'Name the person who collected the child';
  return undefined;
};
export const resolveBody = (resolution: string, note: string, personName: string) => ({ resolution, note: note.trim(), ...(resolution === 'guardian_collected' ? { personName: personName.trim() } : {}) });
export const reviewProblem = (outcome: 'approved' | 'flagged', notes: string): string | undefined => (outcome === 'flagged' && !notes.trim() ? 'Explain why the trip is flagged' : undefined);
export const reviewBody = (outcome: 'approved' | 'flagged', notes: string) => ({ outcome, ...(notes.trim() ? { notes: notes.trim() } : {}) });

export type Leg = { routeId?: string; stopId?: string };
/** A child's bus assignment: at least one leg, and a leg needs both a route and one of its stops. */
export const assignmentProblem = (v: { studentId?: string; academicSessionId?: string; pickup: Leg; drop: Leg }): string | undefined => {
  if (!v.studentId) return 'Choose the student';
  if (!v.academicSessionId) return 'Choose the academic session';
  for (const [name, leg] of [['pickup', v.pickup], ['drop', v.drop]] as const) if ((leg.routeId && !leg.stopId) || (!leg.routeId && leg.stopId)) return `Choose both the ${name} route and its stop`;
  if (!v.pickup.routeId && !v.drop.routeId) return 'Choose a pickup and/or a drop route';
  return undefined;
};
export const assignmentBody = (v: { studentId: string; academicSessionId: string; pickup: Leg; drop: Leg }) => ({
  studentId: v.studentId, academicSessionId: v.academicSessionId,
  ...(v.pickup.routeId && v.pickup.stopId ? { pickup: { routeId: v.pickup.routeId, stopId: v.pickup.stopId } } : {}),
  ...(v.drop.routeId && v.drop.stopId ? { drop: { routeId: v.drop.routeId, stopId: v.drop.stopId } } : {}),
});

/** Route form: weekdays arrive as strings from the picker, stops as rows. Blank offsets are left out so the server default applies. */
export const routeToBody = (b: any) => {
  const out: any = { ...b };
  if (Array.isArray(out.weekdays)) { out.weekdays = out.weekdays.map((d: string | number) => Number(d)).filter((n: number) => Number.isInteger(n) && n >= 0 && n <= 6); if (!out.weekdays.length) delete out.weekdays; }
  if (Array.isArray(out.stops)) out.stops = out.stops.map((s: any) => { const r: any = { name: String(s.name ?? '').trim() }; if (s.offsetMinutes !== undefined && s.offsetMinutes !== '' && s.offsetMinutes !== null) r.offsetMinutes = s.offsetMinutes; if (s.id) r.id = s.id; return r; });
  return out;
};
/** Maintenance needs a due date or a due odometer reading; send only what was filled. */
export const maintenanceToBody = (b: any) => { const out = { ...b }; for (const k of ['dueDate', 'dueKm', 'notes']) if (out[k] === '' || out[k] === undefined || out[k] === null) delete out[k]; return out; };

/** Body for completing a maintenance job, or the reason it cannot be sent yet. */
export const maintenanceDoneBody = (odometer: string, notes: string): Record<string, unknown> | string => {
  const out: Record<string, unknown> = {};
  if (odometer.trim()) { const n = Number(odometer.replace(/,/g, '')); if (!Number.isFinite(n) || n < 0) return 'Enter a valid odometer reading'; out.odometerKm = n; }
  if (notes.trim()) out.notes = notes.trim().slice(0, 500);
  return out;
};
