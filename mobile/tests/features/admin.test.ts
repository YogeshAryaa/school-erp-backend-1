import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { BACKEND, backendAvailable } from '../helpers/backend';
import { MODULES as modules } from '../../src/registry';
import { buildBody, initialValues, setPath, validateFields } from '../../src/engine/formData';
import { audienceToBody } from '../../src/features/admin/admin';
import { portalToBody } from '../../src/features/admin/adminScreens';
import {
  EXPORT_FORMATS, EXPORT_TYPES, IMPORT_TYPES, PARENT_RULES, SESSION_NEXT, SETTINGS_GROUPS, bandProblems, exportBody, exportFilterProblem, gradingCheck, gradingFields, gradingToForm,
  importProblemsText, parentProblem, schoolFields, schoolInitial, sessionDatesProblem, settingsInitial,
} from '../../src/features/admin/adminLogic';

const url = (rel: string) => pathToFileURL(`${BACKEND}/src/modules/${rel}`).href;
const src = (rel: string) => fs.readFileSync(`${BACKEND}/src/modules/${rel}`, 'utf8');
const ID = '507f1f77bcf86cd799439011';
const screen = (mod: string, id: string): any => modules.find((m) => m.key === mod)!.screens.find((s) => s.id === id);

test('academic year dates follow the backend limits', { skip: !backendAvailable }, async () => {
  const { validateSessionDates, TRANSITIONS } = await import(url('academicSessions/rules.js'));
  const d = (s: string) => new Date(`${s}T00:00:00Z`);
  const cases: [string, string][] = [['2026-04-01', '2027-03-31'], ['2026-04-01', '2026-04-20'], ['2026-04-01', '2026-04-29'], ['2026-04-01', '2026-04-28'], ['2026-04-01', '2028-01-01'], ['2026-04-01', '2026-03-01'], ['2026-04-01', '2026-04-01']];
  for (const [a, b] of cases) {
    let server = true; try { validateSessionDates({ startDate: d(a), endDate: d(b) }); } catch { server = false; }
    assert.equal(sessionDatesProblem(a, b) === undefined, server, `${a} -> ${b}`);
  }
  assert.deepEqual(SESSION_NEXT, TRANSITIONS);
  assert.equal(sessionDatesProblem('', '2026-01-01'), undefined);
});

test('grading band check agrees with the backend', { skip: !backendAvailable }, async () => {
  const { validateBands } = await import(url('grading/rules.js'));
  const b = (grade: string, minPercent: number, maxPercent: number) => ({ grade, minPercent, maxPercent });
  const cases = [
    [b('A', 91, 100), b('B', 81, 90), b('C', 0, 80)], [b('A', 90, 100), b('B', 0, 89)], [b('A', 91, 100), b('B', 0, 80)], [b('A', 50, 100)], [b('A', 0, 60), b('B', 50, 100)],
    [b('A', 0, 49), b('A', 50, 100)], [b('A', 0, 100)], [], [b('A', 0, 50), b('B', 51, 40), b('C', 41, 100)],
  ];
  for (const bands of cases) assert.equal(bandProblems(bands).length === 0, validateBands(bands).length === 0, JSON.stringify(bands));
  assert.deepEqual(bandProblems(cases[1]), validateBands(cases[1]));
});

test('grading form: check, body and edit round trip match the schema', { skip: !backendAvailable }, async () => {
  const { createBody, updateBody } = await import(url('grading/validation.js'));
  const form = { fields: gradingFields() };
  const values = initialValues(form.fields, { name: 'CBSE 9-point', passPercentage: '33', isDefault: true, bands: [{ grade: 'A', minPercent: '51', maxPercent: '100', gradePoint: '9' }, { grade: 'B', minPercent: '0', maxPercent: '50', gradePoint: '' }] });
  assert.deepEqual(validateFields(form.fields, values), {});
  assert.equal(gradingCheck(values), undefined);
  const body = buildBody(form, values);
  assert.equal(createBody.safeParse(body).success, true, JSON.stringify(createBody.safeParse(body).error?.issues));
  assert.deepEqual(body.bands[1], { grade: 'B', minPercent: 0, maxPercent: 50 });
  // a gap is caught before submit
  assert.ok(gradingCheck({ ...values, bands: [{ grade: 'A', minPercent: '60', maxPercent: '100' }, { grade: 'B', minPercent: '0', maxPercent: '50' }] })?.includes('Gap'));
  assert.ok(gradingCheck({ ...values, bands: [{ grade: 'A', minPercent: '', maxPercent: '' }, { grade: 'B', minPercent: 'x', maxPercent: '5' }] }));
  const saved = { name: 'Simple', passPercentage: 40, isDefault: false, bands: [{ grade: 'P', minPercent: 0, maxPercent: 100, gradePoint: null }] };
  const edit = buildBody(form, initialValues(form.fields, gradingToForm(saved)));
  assert.equal(updateBody.safeParse(edit).success, true, JSON.stringify([edit, updateBody.safeParse(edit).error?.issues]));
});

test('places follow the backend parent rules', { skip: !backendAvailable }, async () => {
  const { isValidParent, PARENT_RULES: server } = await import(url('locations/rules.js'));
  assert.deepEqual(PARENT_RULES, server);
  for (const type of ['campus', 'building', 'floor', 'room']) for (const parent of [null, 'campus', 'building', 'floor', 'room']) assert.equal(parentProblem(type, parent) === undefined, isValidParent(type, parent), `${type} in ${parent}`);
});

test('every settings section builds a body the backend accepts, with the same limits', { skip: !backendAvailable }, async () => {
  const { updateSettingsBody } = await import(url('schools/validation.js'));
  const { SchoolSettings } = await import(url('schools/settings.model.js'));
  // a school's saved settings: every form field filled in with a value inside its own limits
  const saved: any = {};
  for (const g of SETTINGS_GROUPS) for (const f of g.fields) {
    assert.ok(SchoolSettings.schema.path(f.name), `${f.name} is a real settings field`);
    const v = f.kind === 'integer' || f.kind === 'number' ? f.min : f.kind === 'switch' ? true : f.kind === 'money' ? 1000 : f.kind === 'multiselect' ? [0] : f.kind === 'lines' ? [] : undefined;
    if (v !== undefined) setPath(saved, f.name, v);
  }
  const keys = new Set<string>();
  for (const g of SETTINGS_GROUPS) {
    keys.add(g.key);
    const values = initialValues(g.fields, settingsInitial(g, saved));
    assert.deepEqual(validateFields(g.fields, values), {}, `${g.key}: saved values pass the form's own checks`);
    assert.equal(g.check?.(values), undefined, `${g.key}: saved values pass the section check`);
    const body = buildBody({ fields: g.fields, toBody: g.toBody }, values);
    const res = updateSettingsBody.safeParse(body);
    assert.equal(res.success, true, `${g.key}: ${JSON.stringify(res.error?.issues)} ${JSON.stringify(body)}`);
    assert.deepEqual(Object.keys(body), [g.key === 'security' ? 'security' : g.key], `${g.key}: only its own section is sent`);
    // limits stated in the form are accepted by the server at both ends, and refused just outside
    for (const f of g.fields) {
      if ((f.kind !== 'integer' && f.kind !== 'number') || f.min === undefined || f.max === undefined) continue;
      const send = (n: number) => updateSettingsBody.safeParse(buildBody({ fields: g.fields, toBody: g.toBody }, { ...values, [f.name]: String(n) })).success;
      assert.ok(send(f.min) && send(f.max), `${f.name} accepts ${f.min} and ${f.max}`);
      assert.ok(!send(f.min - 1) && !send(f.max + 1), `${f.name} refuses outside ${f.min}..${f.max}`);
    }
  }
  assert.equal(keys.size, 12);
});

test('settings special cases: off days, admission documents, money limits', { skip: !backendAvailable }, async () => {
  const { updateSettingsBody } = await import(url('schools/validation.js'));
  const g = (k: string) => SETTINGS_GROUPS.find((x) => x.key === k)!;
  // no off days still sends the section (an empty body would be refused)
  const cal = g('calendar');
  const none = buildBody({ fields: cal.fields, toBody: cal.toBody }, initialValues(cal.fields, { 'calendar.weeklyOffDays': [] }));
  assert.deepEqual(none, { calendar: { weeklyOffDays: [] } });
  const sat = buildBody({ fields: cal.fields, toBody: cal.toBody }, initialValues(cal.fields, { 'calendar.weeklyOffDays': ['0', '6'] }));
  assert.deepEqual(sat, { calendar: { weeklyOffDays: [0, 6] } });
  assert.ok(updateSettingsBody.safeParse(sat).success);
  assert.ok(cal.check?.({ 'calendar.weeklyOffDays': ['0', '1', '2', '3', '4', '5', '6'] }));
  // clearing every document sends an empty list
  const docs = g('documents');
  assert.deepEqual(buildBody({ fields: docs.fields, toBody: docs.toBody }, initialValues(docs.fields, {})), { documents: { admissionRequired: [] } });
  const some = buildBody({ fields: docs.fields, toBody: docs.toBody }, initialValues(docs.fields, { 'documents.admissionRequired': [{ code: 'birth_certificate', label: 'Birth certificate', mandatory: true }] }));
  assert.ok(updateSettingsBody.safeParse(some).success);
  assert.ok(docs.check?.({ 'documents.admissionRequired': [{ code: 'a1', label: 'A' }, { code: 'a1', label: 'B' }] }));
  assert.ok(Object.keys(validateFields(docs.fields, initialValues(docs.fields, { 'documents.admissionRequired': [{ code: 'Bad Code', label: 'x', mandatory: false }] }))).length > 0);
  // rupee fields are sent as paise and capped like the server
  const fees = g('fees');
  const f = buildBody({ fields: fees.fields }, initialValues(fees.fields, { 'fees.dueDayOfMonth': '10', 'fees.lateFee.enabled': true, 'fees.lateFee.flatPaise': '250.50', 'fees.lateFee.graceDays': '3' }));
  assert.equal(f.fees.lateFee.flatPaise, 25050);
  assert.ok(updateSettingsBody.safeParse({ fees: f.fees }).success);
  assert.ok(fees.check?.({ 'fees.lateFee.flatPaise': '100001' }) && !fees.check?.({ 'fees.lateFee.flatPaise': '100000' }));
  assert.ok(g('library').check?.({ 'library.finePerDayMinor': '1001' }) && !g('library').check?.({ 'library.finePerDayMinor': '1000' }));
  const lib = g('library');
  const l = buildBody({ fields: lib.fields }, initialValues(lib.fields, { 'library.loanDaysStudent': '14', 'library.loanDaysStaff': '30', 'library.maxLoansStudent': '3', 'library.maxLoansStaff': '5', 'library.maxRenewals': '1', 'library.finePerDayMinor': '1000', 'library.blockOnPendingFines': true }));
  assert.equal(l.library.finePerDayMinor, 100000);
  assert.ok(updateSettingsBody.safeParse(l).success);
});

test('school profile form builds a body the backend accepts', { skip: !backendAvailable }, async () => {
  const { updateSchoolBody } = await import(url('schools/validation.js'));
  const saved = { name: 'Green Valley', timezone: 'Asia/Kolkata', defaultLanguage: 'en', multiCampusEnabled: false, address: { line1: '1 Main Rd', city: 'Pune', pincode: '411001' }, contact: { phone: '+912012345678', email: 'o@school.in', website: 'https://school.in' }, branding: { primaryColor: '#1E88E5', hasLogo: true, logoUrl: '/api/v1/school/logo' } };
  const fields = schoolFields();
  const values = initialValues(fields, schoolInitial(saved));
  assert.deepEqual(validateFields(fields, values), {});
  const body = buildBody({ fields }, values);
  const res = updateSchoolBody.safeParse(body);
  assert.equal(res.success, true, JSON.stringify(res.error?.issues));
  assert.equal(body.branding.hasLogo, undefined);
  const bad = validateFields(fields, { ...values, 'address.pincode': '12', 'branding.primaryColor': 'blue', 'contact.phone': 'abc' });
  assert.deepEqual(Object.keys(bad).sort(), ['address.pincode', 'branding.primaryColor', 'contact.phone']);
});

test('user, role, portal and announcement forms match the schemas', { skip: !backendAvailable }, async () => {
  const users = await import(url('users/validation.js'));
  const roles = await import(url('roles/validation.js'));
  const portal = await import(url('portal/validation.js'));
  const ann = await import(url('announcements/validation.js'));
  const us = screen('administration', 'users');
  const create = buildBody(us.create.form, initialValues(us.create.form.fields, { name: 'Asha Rao', email: 'Asha@School.in', preferredLanguage: 'en' }));
  assert.equal(users.createUserBody.safeParse(create).success, true);
  assert.ok(us.create.form.check({ name: 'X' }) && !us.create.form.check({ name: 'X', phone: '9876543210' }));
  const editForm = us.detail.edit.form;
  assert.equal(users.updateUserBody.safeParse(buildBody(editForm, initialValues(editForm.fields, editForm.initial({ name: 'A B', email: 'a@b.in', phone: '+919876543210', username: 'ab.c', preferredLanguage: 'hi' })))).success, true);
  const assign = us.detail.actions.find((a: any) => a.key === 'assign').form;
  const a1 = buildBody(assign, initialValues(assign.fields, { roleId: ID, 'scope.type': 'assigned_classes', effectiveFrom: '2026-04-01', effectiveTo: '2027-03-31' }));
  assert.deepEqual(a1.scope, { type: 'assigned_classes' });
  assert.equal(roles.assignBody.safeParse(a1).success, true, JSON.stringify(roles.assignBody.safeParse(a1).error?.issues));
  assert.equal(roles.assignBody.safeParse(buildBody(assign, initialValues(assign.fields, { roleId: ID }))).success, true);
  assert.ok(assign.check({ effectiveFrom: '2026-04-01', effectiveTo: '2026-04-01' }) && !assign.check({ effectiveFrom: '2026-04-01', effectiveTo: '2026-04-02' }));
  // portal accounts
  assert.equal(portal.provisionBody.safeParse(portalToBody({ kind: 'student', studentId: ID, email: 'Kid@Home.in' })).success, true);
  assert.deepEqual(portalToBody({ kind: 'guardian', guardianId: ID }), { kind: 'guardian', targetId: ID });
  assert.equal(portal.revokeBody.safeParse(portalToBody({ kind: 'guardian', guardianId: ID })).success, true);
  // announcements
  const as = screen('announcements', 'announcements');
  const f = as.create.form;
  const make = (vals: any) => buildBody(f, initialValues(f.fields, vals));
  const body = f.toBody(make({ title: 'Holiday', body: 'School is closed on Friday', 'audience.groups': ['parents', 'teachers'] }));
  assert.equal(ann.createBody.safeParse(body).success, true, JSON.stringify(ann.createBody.safeParse(body).error?.issues));
  assert.deepEqual(body.audience.classIds, []);
  assert.ok(f.check({ 'audience.groups': [] }) && !f.check({ 'audience.groups': ['parents'] }));
  const kept = audienceToBody({ audience: { groups: ['parents'] } }, { audience: { sectionIds: [ID] } });
  assert.deepEqual(kept.audience.sectionIds, [ID]);
  const sched = as.detail.actions.find((a: any) => a.key === 'schedule').form;
  assert.equal(ann.scheduleBody.safeParse(buildBody(sched, initialValues(sched.fields, { publishAt: '2026-12-01 09:30' }))).success, true);
});

test('academic setup forms build bodies the backend accepts', { skip: !backendAvailable }, async () => {
  const v = async (m: string) => import(url(`${m}/validation.js`));
  const build = (form: any, vals: any) => buildBody(form, initialValues(form.fields, vals));
  const ac = screen('academics', 'academic-sessions'); const s = await v('academicSessions');
  assert.equal(s.createBody.safeParse(build(ac.create.form, { name: '2026-27', startDate: '2026-04-01', endDate: '2027-03-31' })).success, true);
  assert.ok(ac.create.form.check({ startDate: '2026-04-01', endDate: '2026-04-10' }));
  const ed = ac.detail.edit.form;
  assert.equal(s.updateBody.safeParse(build(ed, ed.initial({ name: '2026-27', startDate: '2026-04-01T00:00:00.000Z', endDate: '2027-03-31T00:00:00.000Z' }))).success, true);
  const cal = screen('academics', 'calendar'); const c = await v('calendar');
  assert.equal(c.createBody.safeParse(build(cal.create.form, { academicSessionId: ID, type: 'holiday', title: 'Diwali', startDate: '2026-11-08', endDate: '2026-11-10' })).success, true);
  assert.equal(c.updateBody.safeParse(build(cal.detail.edit.form, cal.detail.edit.form.initial({ type: 'event', title: 'Sports day', startDate: '2026-12-01T00:00:00.000Z', endDate: '2026-12-01T00:00:00.000Z' }))).success, true);
  assert.ok(cal.create.form.check({ startDate: '2026-11-10', endDate: '2026-11-08' }));
  const cl = screen('academics', 'classes'); const k = await v('classes');
  const cb = cl.create.form.toBody(build(cl.create.form, { name: 'Nursery', gradeLevel: '0' }));
  assert.equal(cb.gradeLevel, 0); assert.equal(k.createBody.safeParse(cb).success, true);
  assert.equal(k.updateBody.safeParse(build(cl.detail.edit.form, cl.detail.edit.form.initial({ name: 'Class 3', displayOrder: 3 }))).success, true);
  const se = screen('academics', 'sections'); const sv = await v('sections');
  assert.equal(sv.createBody.safeParse(build(se.create.form, { academicSessionId: ID, classId: ID, name: 'A', capacity: '40', roomId: ID })).success, true);
  assert.equal(sv.updateBody.safeParse(build(se.detail.edit.form, se.detail.edit.form.initial({ name: 'B', capacity: 35 }))).success, true);
  const su = screen('academics', 'subjects'); const sb = await v('subjects');
  assert.equal(sb.createBody.safeParse(build(su.create.form, { code: 'math', name: 'Mathematics', category: 'core' })).success, true);
  assert.equal(sb.updateBody.safeParse(build(su.detail.edit.form, su.detail.edit.form.initial({ name: 'Maths', category: 'elective' }))).success, true);
  const lo = screen('administration', 'locations'); const lv = await v('locations');
  assert.equal(lv.createBody.safeParse(build(lo.create.form, { type: 'room', name: 'Room 101', code: 'R-101', parentId: ID, capacity: '40' })).success, true);
  assert.equal(lv.updateBody.safeParse(build(lo.detail.edit.form, lo.detail.edit.form.initial({ name: 'Lab', capacity: null }))).success, true);
  const ph = screen('administration', 'gallery-videos'); const md = await v('media');
  assert.equal(md.videoBody.safeParse(build(ph.create.form, { url: 'https://youtu.be/abc', title: 'Annual day' })).success, true);
});

test('export and import lists match the backend', { skip: !backendAvailable }, () => {
  const routes = src('exports/routes.js');
  const enumOf = (text: string, key: string) => [...(text.match(new RegExp(`${key}: z\\.enum\\(\\[([^\\]]+)\\]`))?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(EXPORT_TYPES.map((t) => t.value).sort(), enumOf(routes, 'exportType').sort());
  assert.deepEqual([...EXPORT_FORMATS].sort(), enumOf(routes, 'format').sort());
  const rules = src('exports/rules.js');
  for (const t of EXPORT_TYPES) assert.ok(new RegExp(`${t.value}: \\{ permission: '${t.permission.replace(/\./g, '\\.')}'`).test(rules), `${t.value} permission`);
  const imp = src('imports/routes.js');
  assert.deepEqual(IMPORT_TYPES.map((t) => t.value).sort(), enumOf(imp, 'importType').sort());
  const all = src('imports/handlers.js') + src('imports/people.js');
  for (const t of IMPORT_TYPES) assert.ok(all.includes(`permission: '${t.permission}'`), `${t.value} permission ${t.permission}`);
  // the body matches the route's own inline schema keys
  assert.deepEqual(exportBody('students', 'csv'), { exportType: 'students', format: 'csv' });
  assert.deepEqual(exportBody('audit_logs', 'pdf', { status: ' failure ', from: '2026-04-01', to: '' }), { exportType: 'audit_logs', format: 'pdf', filters: { status: 'failure', from: '2026-04-01' } });
  assert.equal(exportFilterProblem({ from: '01-04-2026' }) !== undefined, true);
  assert.equal(exportFilterProblem({ from: '2026-04-01', to: '2026-04-30' }), undefined);
});

test('import problems are listed plainly', () => {
  assert.equal(importProblemsText(undefined), '');
  assert.equal(importProblemsText([{ line: 3, field: 'phone', message: 'Invalid phone' }, { line: 0, message: 'Missing column' }]), 'Row 3 (phone): Invalid phone\nFile: Missing column');
  const many = Array.from({ length: 15 }, (_, i) => ({ line: i + 2, message: 'x' }));
  assert.ok(importProblemsText(many).endsWith('… and 3 more'));
});

test('the audit log filters are keys the backend accepts', { skip: !backendAvailable }, () => {
  const text = src('audit/routes.js');
  const list = screen('audit', 'audit-logs').list;
  for (const f of list.filters) assert.ok(new RegExp(`\\b${f.name}:`).test(text), `audit filter ${f.name}`);
});
