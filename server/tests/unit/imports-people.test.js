import { describe, it, expect, afterEach, vi } from 'vitest';
import request from 'supertest';
import app from '../../src/app.js';
import { actAs } from '../helpers/actAs.js';
import { parseCsv } from '../../src/shared/utils/csv.js';
import { HANDLERS, validateRows } from '../../src/modules/imports/handlers.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { storage } from '../../src/modules/documents/storage.js';
import { ImportJob } from '../../src/modules/imports/model.js';

afterEach(() => vi.restoreAllMocks());
const run = (type, text) => validateRows(HANDLERS[type], parseCsv(text));
const S = 'first_name,middle_name,last_name,date_of_birth,gender,blood_group,phone,email,address_line1,address_line2,city,state,pincode,class,section\n';
const T = 'employee_code,first_name,last_name,date_of_birth,gender,phone,email,job_role,department,employment_type,joining_date,probation_end_date\n';
const G = 'admission_number,relationship,first_name,last_name,phone,email,occupation,is_primary,is_emergency_contact\n';

describe('people imports validate every row before anything is created', () => {
  it('students: good rows pass, with optional enrolment; bad dates, ages, blood groups and half-given class/section are reported by line', () => {
    const ok = run('students', `${S}Asha,,Verma,2014-05-02,female,B+,9876543210,a@x.in,1 Main Rd,,Indore,MP,452001,Class 5,A\nRavi,K,Singh,2012-01-30,male,,,,,,,,,,`);
    expect(ok.errors).toEqual([]); expect(ok.rows).toHaveLength(2); expect(ok.rows[0].k).toMatchObject({ cls: 'class 5', sec: 'a' });
    const bad = run('students', `${S}Old,,Man,1950-01-01,male,,,,,,,,,,\nBad,,Date,2014-13-40,male,,,,,,,,,,\nBlood,,Group,2014-05-02,male,Z+,,,,,,,,,\nHalf,,Given,2014-05-02,male,,,,,,,,,Class 5,`);
    expect(bad.errors.map((e) => [e.line, e.field])).toEqual(expect.arrayContaining([[2, 'date_of_birth'], [3, 'date_of_birth'], [4, 'blood_group'], [5, 'section']]));
  });
  it('students: the same name and date of birth twice in a file is rejected, because an import can never confirm a new identity', () => {
    const out = run('students', `${S}Asha,,Verma,2014-05-02,female,,,,,,,,,,\n asha ,,VERMA,2014-05-02,female,,,,,,,,,,`);
    expect(out.errors[0].message).toMatch(/Repeated/);
    const h = HANDLERS.students; const r = out.rows[0];
    expect(h.rowConflicts(r, { existing: new Map([[r.k.dedupe, {}]]), classes: new Map(), sections: new Map(), taken: new Map(), used: new Map() }).map((e) => e.field)).toEqual(['first_name']);
  });
  it('students: unknown class or section, no active session and a full section are errors on the right rows', () => {
    const h = HANDLERS.students; const rows = run('students', `${S}A,,One,2014-01-01,male,,,,,,,,,Class 5,A\nB,,Two,2014-01-02,male,,,,,,,,,Class 5,A\nC,,Three,2014-01-03,male,,,,,,,,,Class 9,A`).rows;
    const cls = { _id: 'c5', name: 'Class 5' }; const sec = { _id: 's1', name: 'A', capacity: 1 };
    const ex = { existing: new Map(), session: { _id: 'ses' }, classes: new Map([['class 5', cls]]), sections: new Map([['c5|a', sec]]), taken: new Map(), used: new Map() };
    expect(rows.map((r) => h.rowConflicts(r, ex).map((e) => e.field))).toEqual([[], ['section'], ['class']]);
    expect(h.rowConflicts(rows[0], { ...ex, session: null, used: new Map() }).map((e) => e.field)).toEqual(['class']);
  });
  it('staff: employee code is required (so a retry cannot duplicate), dates must make sense, roles and departments must exist', () => {
    const ok = run('staff', `${T}t-001,Meera,Joshi,1990-02-03,female,9876500000,m@x.in,Teacher,Science,permanent,2024-04-01,`);
    expect(ok.errors).toEqual([]); expect(ok.rows[0].k).toEqual({ code: 'T-001', role: 'teacher', dept: 'science' });
    const bad = run('staff', `${T},A,B,,,,,Teacher,,permanent,2024-04-01,\nT-2,A,B,2015-01-01,,,,Teacher,,permanent,2024-04-01,\nT-3,A,B,,,,,Teacher,,permanent,2024-04-01,2024-01-01\nT-4,A,B,,,,,Teacher,,intern,2024-04-01,`);
    expect(bad.errors.map((e) => [e.line, e.field])).toEqual(expect.arrayContaining([[2, 'employee_code'], [3, 'date_of_birth'], [4, 'probation_end_date'], [5, 'employment_type']]));
    const h = HANDLERS.staff; const r = ok.rows[0]; const ex = { codes: new Set(['T-001']), roles: new Map(), depts: new Map() };
    expect(h.rowConflicts(r, ex).map((e) => e.field)).toEqual(['employee_code', 'job_role', 'department']);
  });
  it('guardians: unknown or archived students are errors, repeats and a second primary are rejected, existing links are never overwritten', () => {
    const h = HANDLERS.guardians;
    const out = run('guardians', `${G}ADM-2026-00001,mother,Sita,Verma,9876543210,,,yes,\nadm-2026-00001,father,Ram,Verma,9876543211,,,yes,\nADM-2026-00001,mother,Sita,Verma,9876543210,,,,`);
    expect(out.errors.map((e) => [e.line, e.field])).toEqual([[3, 'primary'], [4, 'guardian']]);
    const rows = run('guardians', `${G}ADM-2026-00001,mother,Sita,Verma,9876543210,,,yes,\nADM-2026-00002,father,Ram,Verma,9876543211,,,,\nADM-2026-00003,father,Om,Verma,9876543212,,,,`).rows;
    const ex = { byAdm: new Map([['ADM-2026-00001', { _id: 's1', status: 'active' }], ['ADM-2026-00003', { _id: 's3', status: 'archived' }]]), linked: new Set(['s1|9876543210|sita|verma']), hasPrimary: new Set(['s1']) };
    expect(rows.map((r) => h.rowConflicts(r, ex).map((e) => e.field))).toEqual([['phone', 'is_primary'], ['admission_number'], ['admission_number']]);
  });
});

describe('importing people needs the right to create that kind of record, not just the right to import', () => {
  const post = (token, importType) => request(app).post('/api/v1/imports').set('authorization', token).field('importType', importType).attach('file', Buffer.from('a\n1'), 'x.csv');
  it.each([['students', 'students.create'], ['staff', 'staff.create'], ['guardians', 'guardians.create']])('%s needs %s', async (type, needed) => {
    const denied = await post(actAs(['imports.create']), type);
    expect([denied.status, denied.body.error?.code]).toEqual([403, 'FORBIDDEN']);
    vi.restoreAllMocks();
    const token = actAs(['imports.create', needed]); // stubs below keep this test off the database: it only proves the permission gate opens
    vi.spyOn(storage, 'put').mockResolvedValue('key'); vi.spyOn(ImportJob, 'create').mockResolvedValue({ toObject: () => ({ _id: 'j1', importType: type, storageKey: 'key', status: 'uploaded' }), _id: 'j1' });
    const allowed = await post(token, type);
    expect(allowed.status).toBe(201);
  });
  it('the school admin template holds every right the people imports need', () => {
    expect(ROLE_TEMPLATES.find((r) => r.key === 'SCHOOL_ADMIN').permissions).toEqual(expect.arrayContaining(['imports.create', 'imports.validate', 'imports.commit', 'students.create', 'staff.create', 'guardians.create']));
  });
});
