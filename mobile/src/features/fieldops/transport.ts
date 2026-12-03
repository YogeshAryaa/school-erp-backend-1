import type { ActionDef, FieldDef, ModuleDef } from '../../engine/types';
import { opts } from '../../engine/types';
import { formatDate, humanize, statusTone } from '../../lib/format';
import { staffSource, studentSource } from '../../lib/sources';
import { routeSource, vehicleSource } from './sources';
import { AssignTransportScreen } from './assign';
import { MaintenanceJobsScreen } from './maintenance';
import { InspectionScreen, MyTripsScreen, TripReviewScreen, TripRunScreen, UnresolvedTripsScreen } from './trips';
import { maintenanceToBody, routeToBody } from './tripLogic';

const badge = (s: any) => (s ? { text: humanize(String(s)), tone: statusTone(s) } : undefined);
const idOf = (d: any) => d?._id ?? d?.id;
const d10 = (v: any) => (v ? String(v).slice(0, 10) : '');
const tStamp = (v?: string) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'; };
const WEEKDAYS = [{ value: '1', label: 'Monday' }, { value: '2', label: 'Tuesday' }, { value: '3', label: 'Wednesday' }, { value: '4', label: 'Thursday' }, { value: '5', label: 'Friday' }, { value: '6', label: 'Saturday' }, { value: '0', label: 'Sunday' }];

export { vehicleSource, routeSource };

const docFields: FieldDef[] = [
  { kind: 'date', name: 'registrationExpiry', label: 'Registration valid till' }, { kind: 'date', name: 'insuranceExpiry', label: 'Insurance valid till' },
  { kind: 'date', name: 'fitnessExpiry', label: 'Fitness certificate valid till' }, { kind: 'date', name: 'permitExpiry', label: 'Permit valid till' },
];
const vehicleTypes = opts(['bus', 'van', 'other']);

const vehicleActions: ActionDef[] = [
  { key: 'maintenance', label: 'Schedule maintenance', method: 'POST', path: (d) => `/vehicles/${idOf(d)}/maintenance`, permission: 'transport.vehicles.manage', tone: 'secondary',
    form: { title: 'Schedule maintenance', toBody: maintenanceToBody, fields: [{ kind: 'text', name: 'type', label: 'What needs doing', required: true, minLength: 3, maxLength: 60 }, { kind: 'date', name: 'dueDate', label: 'Due date', help: 'A due date or a due reading is needed' }, { kind: 'number', name: 'dueKm', label: 'Due at odometer (km)' }, { kind: 'textarea', name: 'notes', label: 'Notes', maxLength: 500 }] } },
];

export const transport: ModuleDef = {
  key: 'transport', title: 'Transport', icon: 'bus-outline', blurb: 'Buses, routes, trips and safety checks.', featured: true,
  screens: [
    { kind: 'custom', id: 'my-trips', title: 'My trips', icon: 'navigate-outline', blurb: 'Trips you drive or conduct', permission: 'transport.trips.read', component: MyTripsScreen },
    { kind: 'custom', id: 'trip', title: 'Trip', hidden: true, permission: 'transport.trips.read', component: TripRunScreen },
    { kind: 'custom', id: 'inspect', title: 'Vehicle inspection', hidden: true, anyPermission: ['transport.inspections.submit'], component: InspectionScreen },
    { kind: 'custom', id: 'unresolved', title: 'Unresolved trips', icon: 'alert-circle-outline', blurb: 'Children not accounted for', permission: 'transport.trips.review', component: UnresolvedTripsScreen },
    { kind: 'custom', id: 'trip-review', title: 'Review trip', hidden: true, permission: 'transport.trips.review', component: TripReviewScreen },
    {
      kind: 'resource', id: 'trips', title: 'All trips', icon: 'calendar-outline', permission: 'transport.trips.read',
      list: { path: '/trip-assignments', select: (d) => d?.trips ?? [], filters: [{ kind: 'date', name: 'tripDate', label: 'Date' }, { kind: 'select', name: 'status', label: 'Status', options: opts(['scheduled', 'dispatched', 'completed', 'cancelled']) }, { kind: 'select', name: 'reconciliation', label: 'Children', options: opts(['pending', 'unresolved', 'resolved']) }, { kind: 'lookup', name: 'routeId', label: 'Route', source: routeSource }],
        row: { title: (r) => `${humanize(r?.direction ?? 'Trip')} · ${formatDate(r?.tripDate)}`, subtitle: (r) => `Starts ${tStamp(r?.plannedStart)}`, badge: (r) => badge(r?.status) } },
      create: { path: '/trip-assignments', permission: 'transport.trips.manage', label: 'Schedule trip', form: { title: 'Schedule a trip', fields: [
        { kind: 'lookup', name: 'routeId', label: 'Route', required: true, source: routeSource }, { kind: 'lookup', name: 'vehicleId', label: 'Bus', required: true, source: vehicleSource },
        { kind: 'lookup', name: 'driverStaffId', label: 'Driver', required: true, source: staffSource }, { kind: 'lookup', name: 'conductorStaffId', label: 'Conductor', source: staffSource }, { kind: 'date', name: 'tripDate', label: 'Date', required: true, default: 'today' }] } },
      detail: { path: (id) => `/trip-assignments/${id}`, select: (d) => ({ ...(d?.trip ?? {}), routeName: d?.route?.name, vehicleNumber: d?.vehicle?.registrationNumber, counts: d?.counts, total: d?.total }),
        title: (d) => `${humanize(d?.direction ?? 'Trip')} · ${formatDate(d?.tripDate)}`, subtitle: (d) => d?.routeName, badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Route', value: (d) => d?.routeName }, { label: 'Bus', value: (d) => d?.vehicleNumber }, { label: 'Driver', value: (d) => d?.driverName }, { label: 'Conductor', value: (d) => d?.conductorName }, { label: 'Planned start', value: (d) => d?.plannedStart, format: 'datetime' }, { label: 'Dispatched', value: (d) => d?.dispatchedAt, format: 'datetime' }, { label: 'Completed', value: (d) => d?.completedAt, format: 'datetime' }, { label: 'Children', value: (d) => d?.total }, { label: 'Children status', value: (d) => humanize(d?.reconciliation ?? '') }, { label: 'Cancelled because', value: (d) => d?.cancelReason }] }],
        actions: [
          { key: 'roster', label: 'Refresh roster', method: 'POST', path: (d) => `/trip-assignments/${idOf(d)}/roster/refresh`, permission: 'transport.trips.manage', tone: 'secondary', when: (d) => d?.status === 'scheduled', confirm: 'Rebuild the list of children from current assignments?' },
          { key: 'add', label: 'Add a child', method: 'POST', path: (d) => `/trip-assignments/${idOf(d)}/passengers`, permission: 'transport.trips.manage', tone: 'secondary', when: (d) => ['scheduled', 'dispatched'].includes(d?.status), form: { title: 'Add a child to this trip', fields: [{ kind: 'lookup', name: 'studentId', label: 'Student', required: true, source: studentSource }] } },
          { key: 'sub', label: 'Substitute conductor', method: 'POST', path: (d) => `/trip-assignments/${idOf(d)}/substitute-conductor`, permission: 'transport.trips.manage', tone: 'secondary', when: (d) => ['scheduled', 'dispatched'].includes(d?.status), form: { title: 'Substitute conductor', fields: [{ kind: 'lookup', name: 'staffId', label: 'New conductor', required: true, source: staffSource }, { kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 3, maxLength: 500 }] } },
          { key: 'cancel', label: 'Cancel trip', method: 'POST', path: (d) => `/trip-assignments/${idOf(d)}/cancel`, permission: 'transport.trips.manage', tone: 'danger', when: (d) => d?.status === 'scheduled', form: { title: 'Cancel trip', submitLabel: 'Cancel trip', fields: [{ kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 3, maxLength: 500 }] } },
        ] as ActionDef[] },
    },
    {
      kind: 'resource', id: 'vehicles', title: 'Vehicles', icon: 'car-outline', permission: 'transport.vehicles.read',
      list: { path: '/vehicles', select: (d) => d?.vehicles ?? [], filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['active', 'maintenance', 'retired']) }], row: { title: (r) => r?.registrationNumber ?? 'Vehicle', subtitle: (r) => `${humanize(r?.type ?? '')} · ${r?.capacity ?? '—'} seats`, meta: (r) => [r?.make, r?.model].filter(Boolean).join(' '), badge: (r) => badge(r?.status) } },
      create: { path: '/vehicles', permission: 'transport.vehicles.manage', label: 'Add vehicle', form: { title: 'Add a vehicle', fields: [
        { kind: 'text', name: 'registrationNumber', label: 'Registration number', required: true, minLength: 4, maxLength: 20 }, { kind: 'select', name: 'type', label: 'Type', options: vehicleTypes }, { kind: 'integer', name: 'capacity', label: 'Seats', required: true, min: 1, max: 100 },
        { kind: 'text', name: 'make', label: 'Make', maxLength: 40 }, { kind: 'text', name: 'model', label: 'Model', maxLength: 40 }, ...docFields, { kind: 'number', name: 'odometerKm', label: 'Odometer now (km)' }] } },
      detail: { path: (id) => `/vehicles/${id}`, select: (d) => ({ ...(d?.vehicle ?? {}), compliance: d?.compliance }), title: (d) => d?.registrationNumber ?? 'Vehicle', subtitle: (d) => `${humanize(d?.type ?? '')} · ${d?.capacity ?? '—'} seats`, badge: (d) => badge(d?.status),
        sections: [
          { title: 'Paperwork', fields: [{ label: 'Registration', value: (d) => d?.registrationExpiry, format: 'date' }, { label: 'Insurance', value: (d) => d?.insuranceExpiry, format: 'date' }, { label: 'Fitness', value: (d) => d?.fitnessExpiry, format: 'date' }, { label: 'Permit', value: (d) => d?.permitExpiry, format: 'date' }, { label: 'Can be dispatched', value: (d) => d?.compliance?.valid, format: 'bool' }, { label: 'Expired', value: (d) => d?.compliance?.expired, format: 'list' }, { label: 'Missing', value: (d) => d?.compliance?.missing, format: 'list' }] },
          { title: 'Details', fields: [{ label: 'Make', value: (d) => d?.make }, { label: 'Model', value: (d) => d?.model }, { label: 'Odometer (km)', value: (d) => d?.odometerKm }] },
        ],
        edit: { permission: 'transport.vehicles.manage', path: (d) => `/vehicles/${idOf(d)}`, form: { title: 'Edit vehicle', initial: (d) => ({ type: d?.type, capacity: d?.capacity != null ? String(d.capacity) : '', make: d?.make ?? '', model: d?.model ?? '', registrationExpiry: d10(d?.registrationExpiry), insuranceExpiry: d10(d?.insuranceExpiry), fitnessExpiry: d10(d?.fitnessExpiry), permitExpiry: d10(d?.permitExpiry), status: d?.status }), fields: [
          { kind: 'select', name: 'type', label: 'Type', options: vehicleTypes }, { kind: 'integer', name: 'capacity', label: 'Seats', min: 1, max: 100 }, { kind: 'text', name: 'make', label: 'Make', maxLength: 40 }, { kind: 'text', name: 'model', label: 'Model', maxLength: 40 }, ...docFields, { kind: 'select', name: 'status', label: 'Status', options: opts(['active', 'maintenance', 'retired']) }] } },
        actions: vehicleActions,
        related: [{ title: 'Maintenance', permission: 'transport.vehicles.read', list: { path: (c) => `/vehicles/${idOf(c.item)}/maintenance`, unpaged: true, select: (d) => d?.maintenance ?? [], emptyText: 'No maintenance scheduled', row: { title: (r) => r?.type ?? 'Maintenance', subtitle: (r) => [r?.dueDate ? `Due ${formatDate(r.dueDate)}` : '', r?.dueKm != null ? `at ${r.dueKm} km` : ''].filter(Boolean).join(' '), badge: (r) => badge(r?.status) } } }],
      },
    },
    { kind: 'custom', id: 'maintenance', title: 'Maintenance jobs', icon: 'construct-outline', blurb: 'Mark scheduled servicing as done', permission: 'transport.vehicles.manage', component: MaintenanceJobsScreen },
    {
      kind: 'report', id: 'compliance', title: 'Paperwork due', icon: 'document-text-outline', blurb: 'Vehicles with expired or expiring documents', permission: 'transport.vehicles.read', path: '/vehicles/compliance',
      params: [{ kind: 'integer', name: 'days', label: 'Look ahead (days)', default: 30, min: 1, max: 999 }], manual: false,
      tables: [{ title: 'Vehicles needing attention', rows: (d) => d?.vehicles ?? [], columns: [{ label: 'Vehicle', value: (r) => r?.registrationNumber }, { label: 'Expired', value: (r) => (r?.expired ?? []).join(', ') || '—' }, { label: 'Missing', value: (r) => (r?.missing ?? []).join(', ') || '—' }, { label: 'Expiring soon', value: (r) => (r?.expiringSoon ?? []).map((x: any) => `${x.label} (${x.daysLeft}d)`).join(', ') || '—' }] }],
    },
    {
      kind: 'resource', id: 'routes', title: 'Routes', icon: 'git-branch-outline', permission: 'transport.routes.read',
      list: { path: '/transport-routes', select: (d) => d?.routes ?? [], filters: [{ kind: 'select', name: 'direction', label: 'Direction', options: opts(['pickup', 'drop']) }, { kind: 'select', name: 'status', label: 'Status', options: opts(['active', 'archived']) }], row: { title: (r) => r?.name ?? 'Route', subtitle: (r) => `${humanize(r?.direction ?? '')} · starts ${r?.startTime ?? '—'}`, meta: (r) => `${(r?.stops ?? []).length} stops · ${r?.code ?? ''}`, badge: (r) => badge(r?.status) } },
      create: { path: '/transport-routes', permission: 'transport.routes.manage', label: 'Add route', form: { title: 'Add a route', toBody: routeToBody, fields: [
        { kind: 'text', name: 'name', label: 'Name', required: true, minLength: 2, maxLength: 80 }, { kind: 'text', name: 'code', label: 'Code (letters, digits, - _)', required: true, minLength: 2, maxLength: 20 }, { kind: 'select', name: 'direction', label: 'Direction', required: true, options: [{ value: 'pickup', label: 'Pickup (homes to school)' }, { value: 'drop', label: 'Drop (school to homes)' }] },
        { kind: 'time', name: 'startTime', label: 'Starts at', required: true }, { kind: 'integer', name: 'durationMinutes', label: 'Duration (minutes)', required: true, min: 5, max: 240 }, { kind: 'multiselect', name: 'weekdays', label: 'Runs on', options: WEEKDAYS, default: ['1', '2', '3', '4', '5', '6'] },
        { kind: 'lines', name: 'stops', label: 'Stops, in order', minItems: 1, itemLabel: 'Stop', item: [{ kind: 'text', name: 'name', label: 'Stop name', required: true, minLength: 2, maxLength: 80 }, { kind: 'integer', name: 'offsetMinutes', label: 'Minutes after start', min: 0, max: 240 }] }] } },
      detail: { path: (id) => `/transport-routes/${id}`, select: (d) => d?.route ?? d, title: (d) => d?.name ?? 'Route', subtitle: (d) => `${humanize(d?.direction ?? '')} · ${d?.code ?? ''}`, badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Starts at', value: (d) => d?.startTime }, { label: 'Duration (min)', value: (d) => d?.durationMinutes }, { label: 'Runs on', value: (d) => (d?.weekdays ?? []).map((n: number) => WEEKDAYS.find((w) => w.value === String(n))?.label).filter(Boolean), format: 'list' }, { label: 'Stops', value: (d) => [...(d?.stops ?? [])].sort((a: any, b: any) => (a.sequence ?? 0) - (b.sequence ?? 0)).map((s: any) => `${s.sequence ?? ''}. ${s.name}${s.offsetMinutes ? ` (+${s.offsetMinutes} min)` : ''}`), format: 'list' }] }],
        edit: { permission: 'transport.routes.manage', path: (d) => `/transport-routes/${idOf(d)}`, form: { title: 'Edit route (stops are not changed here)', toBody: routeToBody, initial: (d) => ({ name: d?.name ?? '', startTime: d?.startTime ?? '', durationMinutes: d?.durationMinutes != null ? String(d.durationMinutes) : '', weekdays: (d?.weekdays ?? []).map((n: number) => String(n)) }), fields: [
          { kind: 'text', name: 'name', label: 'Name', minLength: 2, maxLength: 80 }, { kind: 'time', name: 'startTime', label: 'Starts at' }, { kind: 'integer', name: 'durationMinutes', label: 'Duration (minutes)', min: 5, max: 240 }, { kind: 'multiselect', name: 'weekdays', label: 'Runs on', options: WEEKDAYS }] } },
        actions: [{ key: 'archive', label: 'Archive route', method: 'DELETE', path: (d) => `/transport-routes/${idOf(d)}`, permission: 'transport.routes.manage', tone: 'danger', when: (d) => d?.status === 'active', confirm: 'Archive this route? Children assigned to it keep their history.', after: 'back' }] },
    },
    { kind: 'custom', id: 'assign', title: 'Put a child on the bus', icon: 'person-add-outline', blurb: 'Pickup and drop route with stop', permission: 'transport.assignments.manage', component: AssignTransportScreen },
    {
      kind: 'resource', id: 'assignments', title: 'Bus assignments', icon: 'people-circle-outline', permission: 'transport.assignments.read',
      list: { path: '/student-transport-assignments', select: (d) => d?.assignments ?? [], filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['active', 'ended']) }, { kind: 'lookup', name: 'studentId', label: 'Student', source: studentSource }, { kind: 'lookup', name: 'routeId', label: 'Route', source: routeSource }],
        row: { title: (r) => r?.studentName ?? `Student ${String(r?.studentId ?? '').slice(-6)}`, subtitle: (r) => [r?.pickupRouteId ? 'Pickup' : '', r?.dropRouteId ? 'Drop' : ''].filter(Boolean).join(' + '), meta: (r) => `Since ${formatDate(r?.startDate)}`, badge: (r) => badge(r?.status) } },
      detail: { path: (id) => `/student-transport-assignments/${id}`, fromList: true, select: (d) => d, title: (d) => d?.studentName ?? 'Bus assignment', subtitle: (d) => [d?.pickupRouteId ? 'Pickup' : '', d?.dropRouteId ? 'Drop' : ''].filter(Boolean).join(' + '), badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Since', value: (d) => d?.startDate, format: 'date' }, { label: 'Ended', value: (d) => d?.endDate, format: 'date' }] }],
        actions: [{ key: 'end', label: 'End assignment', method: 'POST', path: (d) => `/student-transport-assignments/${idOf(d)}/end`, permission: 'transport.assignments.manage', tone: 'danger', when: (d) => d?.status === 'active', confirm: 'End this child\'s bus assignment?' }] },
    },
    {
      kind: 'resource', id: 'inspections', title: 'Inspections', icon: 'clipboard-outline', permission: 'transport.inspections.read',
      list: { path: '/vehicle-inspections', select: (d) => d?.inspections ?? [], filters: [{ kind: 'lookup', name: 'vehicleId', label: 'Vehicle', source: vehicleSource }, { kind: 'select', name: 'result', label: 'Result', options: opts(['pass', 'pass_with_defects', 'fail_critical']) }], row: { title: (r) => `${humanize(r?.type ?? 'Inspection')} · ${formatDate(r?.inspectedOn)}`, subtitle: (r) => (r?.items ?? []).filter((i: any) => i.result === 'fail').map((i: any) => i.label ?? i.code).join(', ') || 'No faults', badge: (r) => badge(r?.result) } },
      detail: { path: (id) => `/vehicle-inspections/${id}`, fromList: true, select: (d) => d, title: (d) => `${humanize(d?.type ?? 'Inspection')} · ${formatDate(d?.inspectedOn)}`, subtitle: (d) => d?.notes, badge: (d) => badge(d?.result),
        sections: [{ title: 'Checks', fields: [{ label: 'Faults', value: (d) => (d?.items ?? []).filter((i: any) => i.result === 'fail').map((i: any) => `${i.label ?? i.code}${i.safetyCritical ? ' (safety critical)' : ''}`), format: 'list' }, { label: 'Passed', value: (d) => (d?.items ?? []).filter((i: any) => i.result === 'pass').length }, { label: 'Odometer (km)', value: (d) => d?.odometerKm }, { label: 'Cleared', value: (d) => d?.clearedAt, format: 'datetime' }, { label: 'Clearance note', value: (d) => d?.clearanceNote }] }],
        actions: [{ key: 'clear', label: 'Clear for dispatch', method: 'POST', path: (d) => `/vehicle-inspections/${idOf(d)}/clear`, permission: 'transport.inspections.clear', when: (d) => d?.result === 'fail_critical' && !d?.clearedAt, form: { title: 'Clear a critical fault', submitLabel: 'Clear', fields: [{ kind: 'textarea', name: 'note', label: 'What was fixed or checked', required: true, minLength: 5, maxLength: 500 }] } }] },
    },
    {
      kind: 'resource', id: 'incidents', title: 'Transport incidents', icon: 'warning-outline', permission: 'transport.incidents.read',
      list: { path: '/transport-incidents', select: (d) => d?.incidents ?? [], filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['open', 'acknowledged', 'resolved']) }, { kind: 'select', name: 'severity', label: 'Severity', options: opts(['low', 'medium', 'high', 'emergency']) }], row: { title: (r) => humanize(r?.type ?? 'Incident'), subtitle: (r) => r?.description, meta: (r) => tStamp(r?.createdAt), badge: (r) => badge(r?.severity === 'emergency' || r?.severity === 'high' ? r.severity : r?.status) } },
      create: { path: '/transport-incidents', permission: 'transport.incidents.report', label: 'Report', form: { title: 'Report a transport incident', submitLabel: 'Report', fields: [{ kind: 'select', name: 'type', label: 'What happened', required: true, options: opts(['breakdown', 'defect', 'accident', 'behaviour', 'medical', 'delay', 'safety', 'other']) }, { kind: 'select', name: 'severity', label: 'How serious', required: true, options: opts(['low', 'medium', 'high', 'emergency']) }, { kind: 'lookup', name: 'vehicleId', label: 'Bus', source: vehicleSource }, { kind: 'textarea', name: 'description', label: 'Details', required: true, minLength: 5, maxLength: 2000 }] } },
      detail: { path: (id) => `/transport-incidents/${id}`, fromList: true, select: (d) => d, title: (d) => humanize(d?.type ?? 'Incident'), subtitle: (d) => `${humanize(d?.severity ?? '')} severity`, badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Details', value: (d) => d?.description }, { label: 'Reported', value: (d) => d?.createdAt, format: 'datetime' }, { label: 'Acknowledged', value: (d) => d?.acknowledgedAt, format: 'datetime' }, { label: 'Resolved', value: (d) => d?.resolvedAt, format: 'datetime' }, { label: 'Resolution', value: (d) => d?.resolution }] }],
        actions: [
          { key: 'ack', label: 'Acknowledge', method: 'POST', path: (d) => `/transport-incidents/${idOf(d)}/acknowledge`, permission: 'transport.incidents.manage', when: (d) => d?.status === 'open', confirm: 'Acknowledge this incident?' },
          { key: 'resolve', label: 'Resolve', method: 'POST', path: (d) => `/transport-incidents/${idOf(d)}/resolve`, permission: 'transport.incidents.manage', when: (d) => ['open', 'acknowledged'].includes(d?.status), form: { title: 'Resolve incident', fields: [{ kind: 'textarea', name: 'resolution', label: 'What was done', required: true, minLength: 5, maxLength: 500 }] } },
        ] as ActionDef[] },
    },
    {
      kind: 'report', id: 'summary', title: 'Transport summary', icon: 'stats-chart-outline', blurb: 'Trips, safety and incidents for a period (max 92 days)', permission: 'transport.trips.review', path: '/transport-reports/summary',
      params: [{ kind: 'date', name: 'from', label: 'From', required: true }, { kind: 'date', name: 'to', label: 'To', required: true }],
      summary: (d) => [{ label: 'Trips', value: d?.trips?.total ?? 0, format: 'number' }, { label: 'Incidents', value: d?.incidents?.total ?? 0, format: 'number' }, { label: 'Open incidents', value: d?.incidents?.open ?? 0, format: 'number' }, { label: 'Uncleared critical inspections', value: d?.safety?.uncleared_critical_inspections ?? 0, format: 'number' }, { label: 'Trips with open children', value: d?.safety?.trips_with_unresolved_passengers ?? 0, format: 'number' }, { label: 'Vehicles with paperwork problems', value: d?.vehicles?.paperwork_problems ?? 0, format: 'number' }],
      tables: [{ title: 'Trips by status', rows: (d) => Object.entries(d?.trips?.byStatus ?? {}).map(([status, n]) => ({ status, n })), columns: [{ label: 'Status', value: (r) => humanize(r.status) }, { label: 'Trips', value: (r) => r.n, format: 'number' }] }, { title: 'Completed trips by route', rows: (d) => d?.routes ?? [], columns: [{ label: 'Route', value: (r) => String(r?.routeId ?? '').slice(-6) }, { label: 'Trips', value: (r) => r?.completedTrips, format: 'number' }, { label: 'Distance (km)', value: (r) => r?.distanceKm, format: 'number' }] }],
    },
  ],
};
