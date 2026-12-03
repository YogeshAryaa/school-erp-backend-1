import type { FieldDef, FormDef } from '../../engine/types';
import { opts } from '../../engine/types';
import { locationSource } from '../people/staff';

export const reportProblemForm: FormDef = {
  title: 'Report a problem', submitLabel: 'Report',
  fields: [
    { kind: 'text', name: 'title', label: 'What is the problem?', required: true, minLength: 3, maxLength: 150 },
    { kind: 'select', name: 'category', label: 'Type', required: true, options: opts(['housekeeping', 'maintenance', 'hygiene', 'general']) },
    { kind: 'lookup', name: 'locationId', label: 'Where?', source: locationSource },
    { kind: 'select', name: 'priority', label: 'How urgent?', default: 'normal', options: opts(['low', 'normal', 'high']) },
    { kind: 'textarea', name: 'description', label: 'Details', maxLength: 2000 },
  ] as FieldDef[],
};
