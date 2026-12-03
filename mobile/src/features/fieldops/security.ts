import type { ActionDef, FieldDef, ModuleDef } from '../../engine/types';
import { opts } from '../../engine/types';
import { humanize, statusTone } from '../../lib/format';
import { staffSource } from '../../lib/sources';
import { GatePickupScreen } from './gate';

const badge = (s: any) => (s ? { text: humanize(String(s)), tone: statusTone(s) } : undefined);
const idOf = (d: any) => d?._id ?? d?.id;
const ID_TYPES = opts(['aadhaar', 'driving_licence', 'voter_id', 'passport', 'school_id', 'other']);
const timeText = (v?: string) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'; };

/** Walk-in check-in needs the type of ID checked; an expected visitor does not. */
export const visitorToBody = (b: any) => { const out = { ...b }; if (!out.checkInNow) { delete out.checkInNow; delete out.idType; } return out; };

const incidentTypes = ['trespass', 'theft', 'fight', 'unauthorized_pickup_attempt', 'suspicious_person', 'safety_hazard', 'other'];
const incidentRow = { title: (r: any) => humanize(r?.incidentType ?? 'Incident'), subtitle: (r: any) => r?.incidentNumber, meta: (r: any) => timeText(r?.occurredAt), badge: (r: any) => badge(r?.status) };

export const security: ModuleDef = {
  key: 'security', title: 'Security', icon: 'shield-checkmark-outline', blurb: 'Gate pickup, visitors, vehicles and incidents.', featured: true,
  screens: [
    { kind: 'custom', id: 'gate', title: 'Gate pickup', icon: 'walk-outline', blurb: 'Release a child to an authorised person', permission: 'security.pickups.verify', component: GatePickupScreen },
    {
      kind: 'resource', id: 'releases', title: 'Pickup log', icon: 'list-outline', permission: 'security.pickups.read',
      list: { path: '/gate/pickup-releases', filters: [{ kind: 'select', name: 'result', label: 'Result', options: opts(['released', 'denied']) }, { kind: 'date', name: 'from', label: 'From' }, { kind: 'date', name: 'to', label: 'To' }], row: { title: (r) => (r?.result === 'denied' ? 'Refused' : 'Released'), subtitle: (r) => (r?.receiver?.personName ? `To ${r.receiver.personName}` : humanize(r?.receiver?.type ?? '')), meta: (r) => timeText(r?.at), badge: (r) => badge(r?.result) } },
    },
    {
      kind: 'resource', id: 'visitors', title: 'Visitors', icon: 'people-outline', permission: 'security.visitors.read',
      list: { path: '/visitor-logs', filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['expected', 'checkedIn', 'checkedOut', 'denied', 'overdue']) }, { kind: 'date', name: 'from', label: 'From' }, { kind: 'date', name: 'to', label: 'To' }], row: { title: (r) => r?.visitorName ?? 'Visitor', subtitle: (r) => r?.visitPurpose, meta: (r) => r?.passNumber, badge: (r) => badge(r?.status) } },
      create: { path: '/visitor-logs', permission: 'security.visitors.create', label: 'New visitor', form: { title: 'New visitor', toBody: visitorToBody, fields: [
        { kind: 'text', name: 'visitorName', label: 'Name', required: true, minLength: 2, maxLength: 100 }, { kind: 'phone', name: 'phone', label: 'Phone' }, { kind: 'text', name: 'organization', label: 'Organisation', maxLength: 100 },
        { kind: 'text', name: 'visitPurpose', label: 'Purpose of visit', required: true, minLength: 3, maxLength: 200 }, { kind: 'lookup', name: 'hostStaffId', label: 'Whom to meet', required: true, source: staffSource },
        { kind: 'text', name: 'visitArea', label: 'Area to visit', maxLength: 80 }, { kind: 'date', name: 'expectedOn', label: 'Expected on', default: 'today' },
        { kind: 'switch', name: 'checkInNow', label: 'Walk-in: check in now' }, { kind: 'select', name: 'idType', label: 'ID checked', required: true, options: ID_TYPES, showWhen: (v) => !!v.checkInNow },
      ] as FieldDef[] } },
      detail: { path: (id) => `/visitor-logs/${id}`, fromList: true, select: (d) => d?.visitor ?? d, title: (d) => d?.visitorName ?? 'Visitor', subtitle: (d) => d?.passNumber, badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Purpose', value: (d) => d?.visitPurpose }, { label: 'Phone', value: (d) => d?.phone }, { label: 'Organisation', value: (d) => d?.organization }, { label: 'Area', value: (d) => d?.visitArea }, { label: 'Expected', value: (d) => d?.expectedOn, format: 'date' }, { label: 'In', value: (d) => timeText(d?.checkInAt) }, { label: 'Out', value: (d) => timeText(d?.checkOutAt) }, { label: 'ID checked', value: (d) => humanize(d?.idType ?? '') }, { label: 'Denied because', value: (d) => d?.deniedReason }] }],
        actions: [
          { key: 'in', label: 'Check in', method: 'POST', path: (d) => `/visitor-logs/${idOf(d)}/check-in`, permission: 'security.visitors.check_in', when: (d) => ['expected', 'overdue'].includes(d?.status), form: { title: 'Check in', fields: [{ kind: 'select', name: 'idType', label: 'ID checked', required: true, options: ID_TYPES }] } },
          { key: 'out', label: 'Check out', method: 'POST', path: (d) => `/visitor-logs/${idOf(d)}/check-out`, permission: 'security.visitors.check_out', when: (d) => d?.status === 'checkedIn', confirm: 'Check this visitor out?' },
          { key: 'deny', label: 'Deny entry', method: 'POST', path: (d) => `/visitor-logs/${idOf(d)}/deny-entry`, permission: 'security.visitors.deny', tone: 'danger', when: (d) => ['expected', 'overdue'].includes(d?.status), form: { title: 'Deny entry', submitLabel: 'Deny', fields: [{ kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 3, maxLength: 500 }] } },
        ] as ActionDef[] },
    },
    {
      kind: 'resource', id: 'vehicles', title: 'Vehicle entries', icon: 'car-outline', permission: 'security.vehicles.read',
      list: { path: '/vehicle-entry-logs', filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['inside', 'exited']) }, { kind: 'text', name: 'vehicleNumber', label: 'Vehicle number' }, { kind: 'date', name: 'from', label: 'From' }, { kind: 'date', name: 'to', label: 'To' }], row: { title: (r) => r?.vehicleNumber ?? 'Vehicle', subtitle: (r) => `${humanize(r?.vehicleType ?? '')} · ${r?.purpose ?? ''}`, meta: (r) => `In ${timeText(r?.entryAt)}`, badge: (r) => badge(r?.status) } },
      create: { path: '/vehicle-entry-logs', permission: 'security.vehicles.record', label: 'Record entry', form: { title: 'Vehicle entry', fields: [{ kind: 'text', name: 'vehicleNumber', label: 'Vehicle number', required: true, minLength: 4, maxLength: 20 }, { kind: 'select', name: 'vehicleType', label: 'Type', options: opts(['car', 'two_wheeler', 'van', 'bus', 'truck', 'other']) }, { kind: 'text', name: 'driverName', label: 'Driver', maxLength: 100 }, { kind: 'text', name: 'purpose', label: 'Purpose', required: true, minLength: 3, maxLength: 200 }] } },
      detail: { path: (id) => `/vehicle-entry-logs/${id}`, fromList: true, select: (d) => d?.entry ?? d, title: (d) => d?.vehicleNumber ?? 'Vehicle', subtitle: (d) => d?.purpose, badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Driver', value: (d) => d?.driverName }, { label: 'In', value: (d) => timeText(d?.entryAt) }, { label: 'Out', value: (d) => timeText(d?.exitAt) }] }],
        actions: [{ key: 'exit', label: 'Record exit', method: 'POST', path: (d) => `/vehicle-entry-logs/${idOf(d)}/exit`, permission: 'security.vehicles.record', when: (d) => d?.status === 'inside', confirm: 'Record this vehicle leaving?' }] },
    },
    {
      kind: 'resource', id: 'incidents', title: 'Incidents', icon: 'warning-outline', permission: 'security.incidents.report',
      list: { path: '/security-incidents', filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['reported', 'assigned', 'underInvestigation', 'escalated', 'resolved', 'closed']) }, { kind: 'select', name: 'incidentType', label: 'Type', options: opts(incidentTypes) }], row: incidentRow },
      create: { path: '/security-incidents', permission: 'security.incidents.report', label: 'Report', form: { title: 'Report an incident', submitLabel: 'Report', fields: [{ kind: 'select', name: 'incidentType', label: 'Type', required: true, options: opts(incidentTypes) }, { kind: 'text', name: 'location', label: 'Where', maxLength: 120 }, { kind: 'datetime', name: 'occurredAt', label: 'When (YYYY-MM-DD HH:MM, blank = now)' }, { kind: 'textarea', name: 'restrictedDescription', label: 'What happened (restricted)', required: true, minLength: 10, maxLength: 4000 }] } },
      detail: { path: (id) => `/security-incidents/${id}`, select: (d) => d?.incident ?? d, title: (d) => humanize(d?.incidentType ?? 'Incident'), subtitle: (d) => d?.incidentNumber, badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Where', value: (d) => d?.location }, { label: 'When', value: (d) => timeText(d?.occurredAt) }, { label: 'Description', value: (d) => d?.restrictedDescription }, { label: 'Resolution', value: (d) => d?.resolution }] }],
        actions: [
          { key: 'assign', label: 'Assign reviewer', method: 'POST', path: (d) => `/security-incidents/${idOf(d)}/assign`, permission: 'security.incidents.assign', when: (d) => ['reported', 'assigned'].includes(d?.status), form: { title: 'Assign', fields: [{ kind: 'lookup', name: 'reviewerStaffId', label: 'Reviewer', required: true, source: staffSource }] } },
          { key: 'investigate', label: 'Start investigation', method: 'POST', path: (d) => `/security-incidents/${idOf(d)}/investigate`, permission: 'security.incidents.resolve', tone: 'secondary', when: (d) => ['assigned', 'escalated'].includes(d?.status), form: { title: 'Start investigation', fields: [{ kind: 'textarea', name: 'note', label: 'Note', required: true, minLength: 3, maxLength: 500 }] } },
          { key: 'escalate', label: 'Escalate', method: 'POST', path: (d) => `/security-incidents/${idOf(d)}/escalate`, permission: 'security.incidents.escalate', tone: 'secondary', when: (d) => ['assigned', 'underInvestigation'].includes(d?.status), form: { title: 'Escalate', fields: [{ kind: 'textarea', name: 'note', label: 'Why', required: true, minLength: 3, maxLength: 500 }] } },
          { key: 'resolve', label: 'Resolve', method: 'POST', path: (d) => `/security-incidents/${idOf(d)}/resolve`, permission: 'security.incidents.resolve', when: (d) => ['assigned', 'underInvestigation', 'escalated'].includes(d?.status), form: { title: 'Resolve', fields: [{ kind: 'textarea', name: 'resolution', label: 'What was found and done', required: true, minLength: 10, maxLength: 2000 }] } },
          { key: 'close', label: 'Close', method: 'POST', path: (d) => `/security-incidents/${idOf(d)}/close`, permission: 'security.incidents.resolve', tone: 'secondary', when: (d) => d?.status === 'resolved', confirm: 'Close this incident?' },
        ] as ActionDef[] },
    },
  ],
};
