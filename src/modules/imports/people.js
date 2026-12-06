import mongoose from 'mongoose';
import { z } from 'zod';
import { dateOnly, gender, phone, nameStr, pincode } from '../../shared/validation/common.js';
import { Student } from '../students/model.js';
import { Enrollment } from '../enrollments/model.js';
import { createEnrollment } from '../enrollments/service.js';
import { nextAdmissionNumber } from '../students/service.js';
import { dedupeKey, isAgeSane } from '../students/rules.js';
import { AcademicSession } from '../academicSessions/model.js';
import { SchoolClass } from '../classes/model.js';
import { Section } from '../sections/model.js';
import { Guardian, StudentGuardian } from '../guardians/model.js';
import { Staff, EMPLOYMENT_TYPES } from '../staff/model.js';
import { JobRole } from '../jobRoles/model.js';
import { Department } from '../departments/model.js';

/** Blank CSV cells mean "not given": they become undefined before the rule runs. */
const opt = (schema) => z.preprocess((v) => (v === '' ? undefined : v), schema.optional());
const yesNo = z.preprocess((v) => (typeof v === 'string' ? v.toLowerCase() : v), z.enum(['yes', 'no', '']).optional());
const low = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const email = z.string().trim().toLowerCase().email().max(254);
const BLOOD = z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']);
const years = (from, to) => (to - from) / (365.25 * 86400000);
const compact = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/* ---------------------------------------------------------------- students */
const studentRow = z.object({
  first_name: nameStr, middle_name: opt(nameStr), last_name: nameStr, date_of_birth: dateOnly, gender, blood_group: opt(BLOOD), phone: opt(phone), email: opt(email),
  address_line1: opt(z.string().max(200)), address_line2: opt(z.string().max(200)), city: opt(z.string().max(80)), state: opt(z.string().max(80)), pincode: opt(pincode),
  class: opt(z.string().max(40)), section: opt(z.string().max(20)),
}).strict();

export const studentsHandler = {
  permission: 'students.create',
  columns: ['first_name', 'middle_name', 'last_name', 'date_of_birth', 'gender', 'blood_group', 'phone', 'email', 'address_line1', 'address_line2', 'city', 'state', 'pincode', 'class', 'section'],
  row: studentRow,
  keys: (r) => ({ dedupe: dedupeKey({ firstName: r.first_name, lastName: r.last_name, dateOfBirth: r.date_of_birth }), cls: low(r.class), sec: low(r.section) }),
  extraChecks: (r) => [
    ...(!isAgeSane(r.date_of_birth) ? [{ field: 'date_of_birth', message: 'Date of birth implies an unrealistic age (2-25 years)' }] : []),
    ...(Boolean(r.class) !== Boolean(r.section) ? [{ field: r.class ? 'section' : 'class', message: 'Give both class and section, or leave both blank' }] : []),
  ],
  /** Everything the rows need from the database, read once. Also used again at commit time. */
  async prepare(schoolId, rows) {
    const existing = new Map((await Student.find({ schoolId, dedupeKey: { $in: rows.map((r) => r.k.dedupe) } }).select('dedupeKey').lean()).map((s) => [s.dedupeKey, s]));
    const wantsClass = rows.some((r) => r.k.cls);
    const session = wantsClass ? await AcademicSession.findOne({ schoolId, status: 'active' }).select('name').lean() : null;
    const classes = wantsClass ? new Map((await SchoolClass.find({ schoolId, status: 'active' }).select('name').lean()).map((c) => [low(c.name), c])) : new Map();
    const secDocs = session ? await Section.find({ schoolId, academicSessionId: session._id, status: 'active' }).select('name classId capacity').lean() : [];
    const sections = new Map(secDocs.map((s) => [`${s.classId}|${low(s.name)}`, s]));
    const taken = new Map();
    if (secDocs.length) for (const t of await Enrollment.aggregate([{ $match: { schoolId: new mongoose.Types.ObjectId(String(schoolId)), sectionId: { $in: secDocs.map((s) => s._id) }, status: 'active' } }, { $group: { _id: '$sectionId', n: { $sum: 1 } } }])) taken.set(String(t._id), t.n);
    return { existing, session, classes, sections, taken, used: new Map() };
  },
  conflicts(schoolId, rows) { return this.prepare(schoolId, rows); },
  /** Called once per row, in file order: rows that would overflow a section are reported individually. */
  rowConflicts(r, ex) {
    const out = [];
    if (ex.existing.has(r.k.dedupe)) out.push({ field: 'first_name', message: 'A student with this name and date of birth already exists. An import never confirms a new identity: add this student one by one if they are a different person' });
    if (r.k.cls) {
      const cls = ex.classes.get(r.k.cls); const sec = cls && ex.sections.get(`${cls._id}|${r.k.sec}`);
      if (!ex.session) out.push({ field: 'class', message: 'There is no active academic session to enrol into' });
      else if (!cls) out.push({ field: 'class', message: `Class "${r.v.class}" does not exist` });
      else if (!sec) out.push({ field: 'section', message: `Section "${r.v.section}" does not exist in ${cls.name} for the active session` });
      else { const used = (ex.used.get(String(sec._id)) ?? 0) + 1; ex.used.set(String(sec._id), used); if ((ex.taken.get(String(sec._id)) ?? 0) + used > sec.capacity) out.push({ field: 'section', message: `Section ${sec.name} would exceed its capacity of ${sec.capacity}` }); }
    }
    return out;
  },
  duplicateKeys: (r) => [`student:${r.k.dedupe}`],
  async create(schoolId, actorId, r, ex) {
    if (ex.existing.has(r.k.dedupe)) return 'skipped'; // created by an earlier, interrupted run
    const v = r.v; const cls = r.k.cls ? ex.classes.get(r.k.cls) : null; const sec = cls ? ex.sections.get(`${cls._id}|${r.k.sec}`) : null;
    const student = await Student.create({ schoolId, admissionNumber: await nextAdmissionNumber(schoolId), firstName: v.first_name, ...(v.middle_name && { middleName: v.middle_name }), lastName: v.last_name, dateOfBirth: v.date_of_birth, gender: v.gender,
      ...(v.blood_group && { bloodGroup: v.blood_group }), ...((v.phone || v.email) && { contact: compact({ phone: v.phone, email: v.email }) }),
      ...((v.address_line1 || v.address_line2 || v.city || v.state || v.pincode) && { address: compact({ line1: v.address_line1, line2: v.address_line2, city: v.city, state: v.state, pincode: v.pincode }) }), dedupeKey: r.k.dedupe });
    if (sec) {
      try { await createEnrollment({ schoolId, actorId, student, target: { academicSessionId: ex.session._id, classId: cls._id, sectionId: sec._id } }); }
      catch (err) { await Enrollment.deleteMany({ schoolId, studentId: student._id }); await Student.deleteOne({ _id: student._id, schoolId }); throw err; } // never leave a half-created student behind
    }
    return 'created';
  },
};

/* ------------------------------------------------------------------- staff */
const staffRow = z.object({
  employee_code: z.string().trim().regex(/^[A-Za-z0-9_-]{2,20}$/, 'Letters, digits, - and _ (2-20)'), first_name: nameStr, last_name: nameStr, date_of_birth: opt(dateOnly), gender: opt(gender),
  phone: opt(phone), email: opt(email), job_role: z.string().trim().min(2).max(80), department: opt(z.string().max(80)),
  employment_type: z.enum(EMPLOYMENT_TYPES), joining_date: dateOnly, probation_end_date: opt(dateOnly),
}).strict();

export const staffHandler = {
  permission: 'staff.create',
  columns: ['employee_code', 'first_name', 'last_name', 'date_of_birth', 'gender', 'phone', 'email', 'job_role', 'department', 'employment_type', 'joining_date', 'probation_end_date'],
  row: staffRow,
  keys: (r) => ({ code: r.employee_code.toUpperCase(), role: low(r.job_role), dept: low(r.department) }),
  extraChecks: (r) => [
    ...(r.date_of_birth && (years(r.date_of_birth, r.joining_date) < 14 || years(r.date_of_birth, r.joining_date) > 80) ? [{ field: 'date_of_birth', message: 'Date of birth implies an unrealistic age at joining (14-80 years)' }] : []),
    ...(r.probation_end_date && r.probation_end_date < r.joining_date ? [{ field: 'probation_end_date', message: 'Probation cannot end before the joining date' }] : []),
    ...(r.joining_date > new Date(Date.now() + 366 * 86400000) ? [{ field: 'joining_date', message: 'Joining date is more than a year away' }] : []),
  ],
  async prepare(schoolId, rows) {
    const [found, roles, depts] = await Promise.all([Staff.find({ schoolId, employeeCode: { $in: rows.map((r) => r.k.code) } }).select('employeeCode').lean(), JobRole.find({ schoolId, status: 'active' }).select('name code').lean(), Department.find({ schoolId, status: 'active' }).select('name code').lean()]);
    const index = (list) => new Map(list.flatMap((d) => [[low(d.name), d], [low(d.code), d]]));
    return { codes: new Set(found.map((s) => s.employeeCode)), roles: index(roles), depts: index(depts) };
  },
  conflicts(schoolId, rows) { return this.prepare(schoolId, rows); },
  rowConflicts: (r, ex) => [
    ...(ex.codes.has(r.k.code) ? [{ field: 'employee_code', message: 'This employee code already exists' }] : []),
    ...(!ex.roles.has(r.k.role) ? [{ field: 'job_role', message: `Job role "${r.v.job_role}" was not found (use its name or code)` }] : []),
    ...(r.k.dept && !ex.depts.has(r.k.dept) ? [{ field: 'department', message: `Department "${r.v.department}" was not found (use its name or code)` }] : []),
  ],
  duplicateKeys: (r) => [`code:${r.k.code}`],
  async create(schoolId, actorId, r, ex) { // no login, salary or supervisor is ever imported: those have their own guarded workflows
    const v = r.v;
    try {
      await Staff.create({ schoolId, employeeCode: r.k.code, firstName: v.first_name, lastName: v.last_name, ...(v.date_of_birth && { dateOfBirth: v.date_of_birth }), ...(v.gender && { gender: v.gender }), ...((v.phone || v.email) && { contact: compact({ phone: v.phone, email: v.email }) }),
        jobRoleId: ex.roles.get(r.k.role)._id, ...(r.k.dept && { departmentId: ex.depts.get(r.k.dept)._id }), employmentType: v.employment_type, joiningDate: v.joining_date, ...(v.probation_end_date && { probationEndDate: v.probation_end_date }) });
      return 'created';
    } catch (err) { if (err.code === 11000) return 'skipped'; throw err; }
  },
};

/* --------------------------------------------------------------- guardians */
const guardianRow = z.object({
  admission_number: z.string().trim().min(3).max(30), relationship: z.enum(['father', 'mother', 'guardian', 'grandparent', 'sibling', 'other']), first_name: nameStr, last_name: opt(z.string().trim().max(60)),
  phone, email: opt(email), occupation: opt(z.string().max(80)), is_primary: yesNo, is_emergency_contact: yesNo,
}).strict();
const gKey = (phoneNo, first, last) => `${phoneNo}|${low(first)}|${low(last)}`;

export const guardiansHandler = {
  permission: 'guardians.create',
  columns: ['admission_number', 'relationship', 'first_name', 'last_name', 'phone', 'email', 'occupation', 'is_primary', 'is_emergency_contact'],
  row: guardianRow,
  keys: (r) => ({ adm: r.admission_number.toUpperCase(), guardian: gKey(r.phone, r.first_name, r.last_name), primary: r.is_primary === 'yes' }),
  extraChecks: () => [],
  async prepare(schoolId, rows) {
    const students = await Student.find({ schoolId, admissionNumber: { $in: rows.map((r) => r.k.adm) } }).select('admissionNumber status').lean();
    const byAdm = new Map(students.map((s) => [s.admissionNumber, s]));
    const ids = students.map((s) => s._id);
    const links = ids.length ? await StudentGuardian.find({ schoolId, studentId: { $in: ids }, active: true }).select('studentId guardianId isPrimary').lean() : [];
    const gs = links.length ? await Guardian.find({ schoolId, _id: { $in: links.map((l) => l.guardianId) } }).select('phone firstName lastName').lean() : [];
    const gById = new Map(gs.map((g) => [String(g._id), g]));
    const linked = new Set(links.map((l) => { const g = gById.get(String(l.guardianId)); return g ? `${l.studentId}|${gKey(g.phone, g.firstName, g.lastName)}` : null; }).filter(Boolean));
    return { byAdm, linked, hasPrimary: new Set(links.filter((l) => l.isPrimary).map((l) => String(l.studentId))) };
  },
  conflicts(schoolId, rows) { return this.prepare(schoolId, rows); },
  rowConflicts(r, ex) {
    const st = ex.byAdm.get(r.k.adm);
    if (!st) return [{ field: 'admission_number', message: `No student has admission number ${r.v.admission_number}` }];
    if (st.status === 'archived') return [{ field: 'admission_number', message: 'This student is archived, so their guardians cannot change' }];
    return [
      ...(ex.linked.has(`${st._id}|${r.k.guardian}`) ? [{ field: 'phone', message: 'This guardian is already linked to the student' }] : []),
      ...(r.k.primary && ex.hasPrimary.has(String(st._id)) ? [{ field: 'is_primary', message: 'This student already has a primary guardian; change it from the student record' }] : []),
    ];
  },
  duplicateKeys: (r) => [`guardian:${r.k.adm}|${r.k.guardian}`, ...(r.k.primary ? [`primary:${r.k.adm}`] : [])],
  /** Siblings share one guardian record (same phone and name). Links start UNVERIFIED: portal access still needs a staff verification. */
  async create(schoolId, actorId, r, ex) {
    const st = ex.byAdm.get(r.k.adm); const v = r.v;
    const candidates = await Guardian.find({ schoolId, phone: v.phone, status: 'active' });
    let guardian = candidates.find((g) => gKey(g.phone, g.firstName, g.lastName) === r.k.guardian);
    if (!guardian) guardian = await Guardian.create({ schoolId, firstName: v.first_name, lastName: v.last_name ?? '', phone: v.phone, ...(v.email && { email: v.email }), ...(v.occupation && { occupation: v.occupation }) });
    if (await StudentGuardian.exists({ schoolId, studentId: st._id, guardianId: guardian._id, active: true })) return 'skipped';
    const hasPrimary = await StudentGuardian.exists({ schoolId, studentId: st._id, active: true, isPrimary: true });
    const make = (isPrimary) => StudentGuardian.create({ schoolId, studentId: st._id, guardianId: guardian._id, relationship: v.relationship, isPrimary, isEmergencyContact: v.is_emergency_contact === 'yes' });
    try { await make(!hasPrimary); } catch (err) {
      if (err.code !== 11000) throw err;
      if (await StudentGuardian.exists({ schoolId, studentId: st._id, guardianId: guardian._id, active: true })) return 'skipped';
      await make(false); // someone set a primary guardian meanwhile
    }
    return 'created';
  },
};
