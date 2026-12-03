import type { LookupSource } from '../engine/types';
import { getId } from './format';
import { sectionLabel, withClassNames } from './lookups';

/** Reusable pickers (all are plain list endpoints that accept page/limit/q). */
export const classSource: LookupSource = { path: '/classes', query: { status: 'active' }, label: (r) => r?.name ?? 'Class' };
export const sectionSource: LookupSource = { path: '/sections', query: { status: 'active' }, label: sectionLabel, enrich: withClassNames, searchParam: false };
export const subjectSource: LookupSource = { path: '/subjects', label: (r) => [r?.name, r?.code ? `(${r.code})` : ''].filter(Boolean).join(' ') || 'Subject' };
export const academicSessionSource: LookupSource = { path: '/academic-sessions', label: (r) => r?.name ?? 'Session', searchParam: false };
export const gradingSchemeSource: LookupSource = { path: '/grading-schemes', label: (r) => r?.name ?? 'Grading scheme' };
export const studentSource: LookupSource = { path: '/students', query: { status: 'active' }, label: (r) => [[r?.firstName, r?.lastName].filter(Boolean).join(' '), r?.admissionNumber ? `· ${r.admissionNumber}` : ''].filter(Boolean).join(' ') || 'Student' };
export const staffSource: LookupSource = { path: '/staff', query: { status: 'active' }, label: (r) => [[r?.firstName, r?.lastName].filter(Boolean).join(' '), r?.employeeCode ? `· ${r.employeeCode}` : ''].filter(Boolean).join(' ') || 'Staff member' };
export const idOf = getId;
export const feeCategorySource: LookupSource = { path: '/fee-categories', query: { status: 'active' }, label: (r) => [r?.name, r?.code ? `(${r.code})` : ''].filter(Boolean).join(' ') || 'Fee category' };
