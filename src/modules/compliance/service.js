import mongoose from 'mongoose';
import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped } from '../../shared/database/scoped.js';
import { toCsv } from '../../shared/utils/csv.js';
import { toXlsx } from '../../shared/utils/xlsx.js';
import { recordAudit } from '../audit/service.js';
import { Student } from '../students/model.js';
import { Guardian, StudentGuardian } from '../guardians/model.js';
import { SchoolClass } from '../classes/model.js';
import { Section } from '../sections/model.js';
import { AcademicSession } from '../academicSessions/model.js';
import { StudentCompliance, ConsentRecord, UdiseSubmission } from './model.js';
import * as R from './rules.js';

const bad = (path, message) => AppError.validation([{ location: 'body', path, message }]);
const oid = (id) => new mongoose.Types.ObjectId(String(id));
const stamp = (status, by, note) => ({ status, by, at: new Date(), ...(note && { note }) });
const MAX_STUDENTS = 20000;
const STUDENT_FIELDS = 'admissionNumber firstName middleName lastName dateOfBirth gender address current status';
const dupMessage = (err) => (err?.code === 11000 ? (String(err.message).includes('pen') ? 'This PEN is already recorded for another student.' : 'This APAAR ID is already recorded for another student.') : null);

async function loadStudent(schoolId, id) {
  const s = await Student.findOne({ _id: id, schoolId, status: { $ne: 'archived' } }).select(STUDENT_FIELDS).lean();
  if (!s) throw AppError.notFound('Student not found.');
  return s;
}
const consentsOf = (schoolId, studentIds) => ConsentRecord.find({ schoolId, studentId: { $in: studentIds }, kind: 'apaar' }).select('studentId status recordedAt').lean();
const groupBy = (rows, key) => { const m = new Map(); for (const r of rows) { const k = String(r[key]); if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return m; };
const studentFilter = (schoolId, q) => ({ schoolId, status: 'active', ...(q.classId && { 'current.classId': q.classId }), ...(q.sectionId && { 'current.sectionId': q.sectionId }) });

// ====================================================================== per-student records
export async function getRecord(schoolId, studentId) {
  const student = await loadStudent(schoolId, studentId);
  const [rec, consents] = await Promise.all([StudentCompliance.findOne({ schoolId, studentId }).lean(), ConsentRecord.find({ schoolId, studentId, kind: 'apaar' }).sort({ recordedAt: -1 }).lean()]);
  return { data: { student: { _id: student._id, admissionNumber: student.admissionNumber, name: [student.firstName, student.lastName].join(' '), dateOfBirth: student.dateOfBirth, gender: student.gender }, record: rec, consent: { granted: R.consentGranted(consents), latest: R.currentConsent(consents), history: consents }, problems: R.studentProblems(student, rec, consents) } };
}
export async function updateRecord(schoolId, actorId, studentId, body, ctx) {
  await loadStudent(schoolId, studentId);
  const cur = await StudentCompliance.findOne({ schoolId, studentId }).lean();
  const set = {}; const now = new Date();
  for (const k of ['socialCategory', 'religion', 'motherTongue', 'isBpl', 'isEws', 'isMinority']) if (body[k] !== undefined) set[k] = body[k];
  if (body.cwsn) { if (!body.cwsn.is && body.cwsn.types?.length) throw bad('cwsn.types', 'Remove the disability types or mark the child as having special needs'); set.cwsn = { is: body.cwsn.is, types: body.cwsn.is ? [...new Set(body.cwsn.types ?? [])] : [] }; }
  if (body.apaar) {
    const consents = await ConsentRecord.find({ schoolId, studentId, kind: 'apaar' }).select('status recordedAt').lean();
    const problems = R.apaarChangeProblems(cur?.apaar, body.apaar, consents); if (problems.length) throw AppError.validation(problems.map((p) => ({ location: 'body', ...p })));
    const id = body.apaar.id ? R.normaliseId(body.apaar.id) : cur?.apaar?.id;
    set.apaar = { ...(id && { id }), status: body.apaar.status ?? cur?.apaar?.status ?? 'not_started', note: body.apaar.note ?? cur?.apaar?.note, updatedAt: now, updatedBy: actorId };
  }
  if (body.pen) { const p = R.penProblem(body.pen.number); if (p) throw bad('pen.number', p); set.pen = { number: R.normaliseId(body.pen.number), updatedAt: now, updatedBy: actorId }; }
  try { await StudentCompliance.updateOne({ schoolId, studentId }, { $set: { ...set, updatedBy: actorId }, $setOnInsert: { schoolId, studentId } }, { upsert: true }); }
  catch (err) { const m = dupMessage(err); if (m) throw AppError.conflict(m, 'DUPLICATE_ID'); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'compliance.record.update', resourceType: 'student_compliance', resourceId: studentId, changes: { fields: Object.keys(body), apaarStatus: set.apaar?.status } }); // identifier values are not written to the audit log
  return getRecord(schoolId, studentId);
}

/** List active students with their compliance status. Filtering by APAAR status uses the compliance collection. */
export async function listRecords(schoolId, q) {
  const extra = { status: 'active', ...(q.classId && { 'current.classId': q.classId }), ...(q.sectionId && { 'current.sectionId': q.sectionId }) };
  if (q.apaarStatus) {
    if (q.apaarStatus === 'not_started') extra._id = { $nin: await StudentCompliance.distinct('studentId', { schoolId, 'apaar.status': { $ne: 'not_started' } }) };
    else extra._id = { $in: await StudentCompliance.distinct('studentId', { schoolId, 'apaar.status': q.apaarStatus }) };
  }
  const { items, meta } = await listScoped(Student, schoolId, q, { searchFields: ['firstName', 'lastName', 'admissionNumber'], sortFields: ['admissionNumber', 'firstName'], defaultSort: 'admissionNumber', extra, select: STUDENT_FIELDS });
  const ids = items.map((s) => s._id);
  const [recs, consents] = await Promise.all([StudentCompliance.find({ schoolId, studentId: { $in: ids } }).lean(), consentsOf(schoolId, ids)]);
  const rm = new Map(recs.map((r) => [String(r.studentId), r])); const cm = groupBy(consents, 'studentId');
  return { data: { students: items.map((s) => { const rec = rm.get(String(s._id)); const probs = R.studentProblems(s, rec, cm.get(String(s._id)) ?? []);
    return { _id: s._id, admissionNumber: s.admissionNumber, name: [s.firstName, s.lastName].join(' '), classId: s.current?.classId, sectionId: s.current?.sectionId, apaarStatus: rec?.apaar?.status ?? 'not_started', hasApaarId: Boolean(rec?.apaar?.id), hasPen: Boolean(rec?.pen?.number), consentGranted: R.consentGranted(cm.get(String(s._id)) ?? []), errors: probs.filter((p) => p.severity === 'error').length, warnings: probs.filter((p) => p.severity === 'warning').length }; }) }, meta };
}

// ====================================================================== consent (append-only)
export async function recordConsent(schoolId, actorId, studentId, body, ctx) {
  await loadStudent(schoolId, studentId);
  if (body.guardianId) {
    const link = await StudentGuardian.findOne({ schoolId, studentId, guardianId: body.guardianId, active: true }).select('_id').lean();
    if (!link || !(await Guardian.exists({ _id: body.guardianId, schoolId }))) throw bad('guardianId', 'This guardian is not linked to the student');
  }
  const latest = R.currentConsent(await ConsentRecord.find({ schoolId, studentId, kind: 'apaar' }).select('status recordedAt').lean());
  if (latest?.status === body.status) throw AppError.conflict(`Consent is already recorded as ${body.status}.`, 'CONSENT_UNCHANGED');
  const c = await ConsentRecord.create({ ...body, schoolId, studentId, kind: 'apaar', recordedBy: actorId, recordedAt: new Date() });
  if (body.status === 'withdrawn') await StudentCompliance.updateOne({ schoolId, studentId, 'apaar.status': { $in: ['consent_pending', 'submitted'] } }, { $set: { 'apaar.status': 'consent_withdrawn', 'apaar.updatedAt': new Date(), 'apaar.updatedBy': actorId } });
  else await StudentCompliance.updateOne({ schoolId, studentId, 'apaar.status': 'consent_withdrawn' }, { $set: { 'apaar.status': 'consent_pending', 'apaar.updatedAt': new Date(), 'apaar.updatedBy': actorId } });
  await recordAudit(ctx, { schoolId, actorId, action: `compliance.consent.${body.status}`, resourceType: 'student_compliance', resourceId: studentId, changes: { mode: body.mode } });
  return { data: { consent: c.toObject() } };
}
export async function listConsents(schoolId, studentId) {
  await loadStudent(schoolId, studentId);
  return { data: { consents: await ConsentRecord.find({ schoolId, studentId, kind: 'apaar' }).sort({ recordedAt: -1 }).lean() } };
}

// ====================================================================== school-wide validation
async function validateAll(schoolId, q) {
  const students = await Student.find(studentFilter(schoolId, q)).select(STUDENT_FIELDS).sort({ admissionNumber: 1 }).limit(MAX_STUDENTS + 1).lean();
  if (students.length > MAX_STUDENTS) throw AppError.conflict(`More than ${MAX_STUDENTS} students match. Narrow by class or section.`, 'TOO_MANY_ROWS');
  const ids = students.map((s) => s._id);
  const [recs, consents] = await Promise.all([StudentCompliance.find({ schoolId, studentId: { $in: ids } }).lean(), consentsOf(schoolId, ids)]);
  const rm = new Map(recs.map((r) => [String(r.studentId), r])); const cm = groupBy(consents, 'studentId');
  const rows = students.map((s) => ({ student: s, problems: R.studentProblems(s, rm.get(String(s._id)), cm.get(String(s._id)) ?? []) }));
  // The same ID on two students is an error for both (the unique index stops new ones; this catches anything older)
  for (const field of ['apaar', 'pen']) {
    const dups = R.duplicates(recs.map((r) => ({ key: String(r.studentId), value: field === 'apaar' ? r.apaar?.id : r.pen?.number })));
    for (const [, keys] of dups) for (const k of keys) rows.find((r) => String(r.student._id) === k)?.problems.push({ severity: 'error', code: `${field.toUpperCase()}_DUPLICATE`, field: field === 'apaar' ? 'apaar.id' : 'pen.number', message: `This ${field === 'apaar' ? 'APAAR ID' : 'PEN'} is recorded for more than one student` });
  }
  return rows;
}
const tally = (rows) => { const m = new Map(); for (const { problems } of rows) for (const p of problems) { const k = `${p.code}|${p.severity}`; m.set(k, (m.get(k) ?? 0) + 1); } return [...m].map(([k, count]) => { const [code, severity] = k.split('|'); return { code, severity, count }; }).sort((a, b) => (a.severity === b.severity ? b.count - a.count : a.severity === 'error' ? -1 : 1)); };
export async function validateSchool(schoolId, q) {
  const rows = await validateAll(schoolId, q); const page = Math.max(1, Number(q.page ?? 1)); const limit = Math.min(200, Number(q.limit ?? 50));
  const flagged = rows.map((r) => ({ studentId: r.student._id, admissionNumber: r.student.admissionNumber, name: [r.student.firstName, r.student.lastName].join(' '), problems: r.problems.filter((p) => !q.severity || p.severity === q.severity) })).filter((r) => r.problems.length);
  return { data: { summary: R.readiness(rows.map((r) => r.problems)), byCode: tally(rows), students: flagged.slice((page - 1) * limit, page * limit) }, meta: { page, limit, total: flagged.length } };
}
export async function dashboard(schoolId) {
  const total = await Student.countDocuments({ schoolId, status: 'active' });
  const statuses = await StudentCompliance.aggregate([{ $match: { schoolId: oid(schoolId) } }, { $group: { _id: { $ifNull: ['$apaar.status', 'not_started'] }, n: { $sum: 1 } } }]);
  const by = Object.fromEntries(statuses.map((s) => [s._id, s.n])); const touched = Object.values(by).reduce((a, b) => a + b, 0);
  by.not_started = (by.not_started ?? 0) + Math.max(0, total - touched);
  const [consentRows, withPen, withCategory] = await Promise.all([
    ConsentRecord.aggregate([{ $match: { schoolId: oid(schoolId), kind: 'apaar' } }, { $sort: { recordedAt: -1 } }, { $group: { _id: '$studentId', status: { $first: '$status' } } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    StudentCompliance.countDocuments({ schoolId, 'pen.number': { $type: 'string' } }), StudentCompliance.countDocuments({ schoolId, socialCategory: { $exists: true } }),
  ]);
  const cons = Object.fromEntries(consentRows.map((c) => [c._id, c.n]));
  const [latest] = await UdiseSubmission.find({ schoolId }).sort({ createdAt: -1 }).limit(1).select('academicSessionId status referenceNo submittedAt snapshot.readyPercent').lean();
  return { data: { activeStudents: total, apaar: by, consent: { granted: cons.granted ?? 0, withdrawn: cons.withdrawn ?? 0, notRecorded: Math.max(0, total - (cons.granted ?? 0) - (cons.withdrawn ?? 0)) }, withPen, withSocialCategory: withCategory, latestSubmission: latest ?? null, generatedAt: new Date() } };
}

// ====================================================================== export (CSV / XLSX template)
export async function exportData(schoolId, actorId, q, ctx) {
  const rows = await validateAll(schoolId, q);
  const chosen = q.onlyReady ? rows.filter((r) => !R.hasErrors(r.problems)) : rows;
  const ids = chosen.map((r) => r.student._id);
  const [recs, classes, sections] = await Promise.all([StudentCompliance.find({ schoolId, studentId: { $in: ids } }).lean(), SchoolClass.find({ schoolId }).select('name').lean(), Section.find({ schoolId }).select('name').lean()]);
  const rm = new Map(recs.map((r) => [String(r.studentId), r])); const cn = new Map(classes.map((c) => [String(c._id), c.name])); const sn = new Map(sections.map((c) => [String(c._id), c.name]));
  const body = chosen.map((r) => R.exportRow(r.student, rm.get(String(r.student._id)), { className: cn.get(String(r.student.current?.classId)), sectionName: sn.get(String(r.student.current?.sectionId)) }));
  await recordAudit(ctx, { schoolId, actorId, action: 'compliance.export', resourceType: 'student_compliance', changes: { rows: body.length, format: q.format, onlyReady: Boolean(q.onlyReady) } });
  const stamp10 = new Date().toISOString().slice(0, 10);
  return q.format === 'xlsx' ? { buffer: await toXlsx('UDISE+ students', R.EXPORT_COLUMNS, body), filename: `udise-students-${stamp10}.xlsx`, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
    : { buffer: Buffer.from(toCsv(R.EXPORT_COLUMNS, body), 'utf8'), filename: `udise-students-${stamp10}.csv`, type: 'text/csv; charset=utf-8' };
}

// ====================================================================== bulk ID import (JSON rows; the front end parses the sheet)
async function checkIdRows(schoolId, rows) {
  const adm = rows.map((r) => r.admissionNumber).filter(Boolean);
  const students = await Student.find({ schoolId, admissionNumber: { $in: adm }, status: { $ne: 'archived' } }).select('admissionNumber status').lean();
  const byAdm = new Map(students.map((s) => [s.admissionNumber, s]));
  const consents = groupBy(await consentsOf(schoolId, students.map((s) => s._id)), 'studentId');
  const parsed = rows.map((row, i) => ({ index: i, row, ...R.importRowProblems(row), student: byAdm.get(row.admissionNumber) }));
  const inFile = { apaar: R.duplicates(parsed.map((p) => ({ key: p.index, value: p.apaarId }))), pen: R.duplicates(parsed.map((p) => ({ key: p.index, value: p.penNumber }))), adm: R.duplicates(parsed.map((p) => ({ key: p.index, value: p.row.admissionNumber }))) };
  const taken = async (field, vals) => { const found = await StudentCompliance.find({ schoolId, [field]: { $in: vals } }).select(`studentId ${field}`).lean(); return new Map(found.map((f) => [String(field === 'apaar.id' ? f.apaar.id : f.pen.number), String(f.studentId)])); };
  const apaarTaken = await taken('apaar.id', parsed.map((p) => p.apaarId).filter(Boolean)); const penTaken = await taken('pen.number', parsed.map((p) => p.penNumber).filter(Boolean));
  for (const p of parsed) {
    if (!p.student && p.row.admissionNumber) p.problems.push({ field: 'admissionNumber', message: 'No student with this admission number' });
    if (p.student && p.student.status !== 'active') p.problems.push({ field: 'admissionNumber', message: `Student is ${p.student.status}` });
    if (inFile.adm.has(p.row.admissionNumber)) p.problems.push({ field: 'admissionNumber', message: 'Admission number appears more than once in the file' });
    if (p.apaarId && inFile.apaar.has(p.apaarId)) p.problems.push({ field: 'apaarId', message: 'This APAAR ID appears more than once in the file' });
    if (p.penNumber && inFile.pen.has(p.penNumber)) p.problems.push({ field: 'penNumber', message: 'This PEN appears more than once in the file' });
    if (p.apaarId && p.student && apaarTaken.has(p.apaarId) && apaarTaken.get(p.apaarId) !== String(p.student._id)) p.problems.push({ field: 'apaarId', message: 'This APAAR ID belongs to another student' });
    if (p.penNumber && p.student && penTaken.has(p.penNumber) && penTaken.get(p.penNumber) !== String(p.student._id)) p.problems.push({ field: 'penNumber', message: 'This PEN belongs to another student' });
    if (p.apaarId && p.student && !R.consentGranted(consents.get(String(p.student._id)) ?? [])) p.problems.push({ field: 'apaarId', message: 'Parent/guardian consent is not recorded for this student' });
  }
  return parsed;
}
const importResult = (parsed) => ({ total: parsed.length, valid: parsed.filter((p) => !p.problems.length).length, rows: parsed.map((p) => ({ row: p.index + 1, admissionNumber: p.row.admissionNumber, ok: !p.problems.length, problems: p.problems })) });
export async function validateIdImport(schoolId, { rows }) { return { data: importResult(await checkIdRows(schoolId, rows)) }; }
/** Applies only the rows that pass; failed rows are reported and nothing about them is written. Safe to retry: the same rows set the same values. */
export async function commitIdImport(schoolId, actorId, { rows }, ctx) {
  const parsed = await checkIdRows(schoolId, rows); const good = parsed.filter((p) => !p.problems.length); const now = new Date();
  const ops = good.map((p) => ({ updateOne: { filter: { schoolId, studentId: p.student._id }, update: { $set: { updatedBy: actorId, ...(p.apaarId && { apaar: { id: p.apaarId, status: 'generated', updatedAt: now, updatedBy: actorId, note: 'Imported' } }), ...(p.penNumber && { pen: { number: p.penNumber, updatedAt: now, updatedBy: actorId } }) }, $setOnInsert: { schoolId, studentId: p.student._id } }, upsert: true } }));
  let written = ops.length;
  if (ops.length) { try { await StudentCompliance.bulkWrite(ops, { ordered: false }); } catch (err) { if (!err?.writeErrors && err?.code !== 11000) throw err; written = ops.length - (err.writeErrors?.length ?? ops.length); } }
  await recordAudit(ctx, { schoolId, actorId, action: 'compliance.ids.import', resourceType: 'student_compliance', changes: { submitted: rows.length, applied: written, rejected: rows.length - good.length } });
  return { data: { ...importResult(parsed), applied: written } };
}

// ====================================================================== submissions (tracking only; no call is made to the UDISE+ portal)
export async function createSubmission(schoolId, actorId, body, ctx) {
  if (!(await AcademicSession.exists({ _id: body.academicSessionId, schoolId }))) throw bad('academicSessionId', 'Academic session does not exist in this school');
  const sub = await UdiseSubmission.create({ ...body, schoolId, createdBy: actorId, history: [stamp('draft', actorId)] });
  await recordAudit(ctx, { schoolId, actorId, action: 'compliance.submission.create', resourceType: 'udise_submission', resourceId: sub._id });
  return { data: { submission: sub.toObject() } };
}
export async function listSubmissions(schoolId, q) { const { items, meta } = await listScoped(UdiseSubmission, schoolId, q, { filterFields: ['status', 'academicSessionId'], sortFields: ['createdAt'], defaultSort: '-createdAt', searchFields: ['title', 'referenceNo'] }); return { data: { submissions: items }, meta }; }
export async function getSubmission(schoolId, id) { return { data: { submission: (await getOr404(UdiseSubmission, schoolId, id, 'Submission')).toObject() } }; }
async function snapshotNow(schoolId, actorId) { const rows = await validateAll(schoolId, {}); return { ...R.readiness(rows.map((r) => r.problems)), byCode: tally(rows), validatedAt: new Date(), validatedBy: actorId }; }
/** Re-runs the school-wide checks and stores the result. The submission becomes "validated" only when no student has a blocking error. */
export async function validateSubmission(schoolId, actorId, id, ctx) {
  const sub = await UdiseSubmission.findOne({ _id: id, schoolId }).lean(); if (!sub) throw AppError.notFound('Submission not found.');
  if (!['draft', 'validated'].includes(sub.status)) throw AppError.conflict(`A ${sub.status} submission cannot be validated again.`, 'INVALID_STATE_TRANSITION');
  const snapshot = await snapshotNow(schoolId, actorId); const to = snapshot.withErrors === 0 ? 'validated' : 'draft';
  const upd = await UdiseSubmission.findOneAndUpdate({ _id: id, schoolId, status: sub.status }, { $set: { snapshot, status: to }, $push: { history: stamp(to, actorId, `${snapshot.withErrors} student(s) with errors`) } }, { new: true });
  if (!upd) throw AppError.conflict('The submission changed. Reload it.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action: 'compliance.submission.validate', resourceType: 'udise_submission', resourceId: id, changes: { withErrors: snapshot.withErrors, status: to } });
  return { data: { submission: upd.toObject() } };
}
/** Marking as submitted re-checks the data first, so a stale "validated" result cannot be used to submit data that has since broken. */
export async function markSubmitted(schoolId, actorId, id, { referenceNo }, ctx) {
  const sub = await UdiseSubmission.findOne({ _id: id, schoolId }).lean(); if (!sub) throw AppError.notFound('Submission not found.');
  if (sub.status !== 'validated') throw AppError.conflict('Validate the data with no errors before marking it submitted.', 'NOT_VALIDATED');
  const snapshot = await snapshotNow(schoolId, actorId);
  if (snapshot.withErrors > 0) { await UdiseSubmission.updateOne({ _id: id, schoolId, status: 'validated' }, { $set: { snapshot, status: 'draft' }, $push: { history: stamp('draft', actorId, 'data changed since validation') } }); throw AppError.conflict(`${snapshot.withErrors} student(s) now have errors. Fix them and validate again.`, 'DATA_CHANGED'); }
  const upd = await UdiseSubmission.findOneAndUpdate({ _id: id, schoolId, status: 'validated' }, { $set: { status: 'submitted', referenceNo, snapshot, submittedBy: actorId, submittedAt: new Date() }, $push: { history: stamp('submitted', actorId, referenceNo) } }, { new: true });
  if (!upd) throw AppError.conflict('The submission changed. Reload it.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action: 'compliance.submission.submit', resourceType: 'udise_submission', resourceId: id, changes: { referenceNo } });
  return { data: { submission: upd.toObject() } };
}
export async function recordOutcome(schoolId, actorId, id, { outcome, note }, ctx) {
  const upd = await UdiseSubmission.findOneAndUpdate({ _id: id, schoolId, status: 'submitted' }, { $set: { status: outcome, outcomeNote: note, outcomeAt: new Date() }, $push: { history: stamp(outcome, actorId, note) } }, { new: true });
  if (!upd) { const e = await UdiseSubmission.findOne({ _id: id, schoolId }).select('status').lean(); if (!e) throw AppError.notFound('Submission not found.'); throw AppError.conflict(`A ${e.status} submission has no outcome to record.`, 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action: `compliance.submission.${outcome}`, resourceType: 'udise_submission', resourceId: id, reason: note });
  return { data: { submission: upd.toObject() } };
}
export async function reopenSubmission(schoolId, actorId, id, ctx) {
  const upd = await UdiseSubmission.findOneAndUpdate({ _id: id, schoolId, status: 'rejected' }, { $set: { status: 'draft' }, $push: { history: stamp('draft', actorId, 'reopened after rejection') } }, { new: true });
  if (!upd) throw AppError.conflict('Only a rejected submission can be reopened.', 'INVALID_STATE_TRANSITION');
  await recordAudit(ctx, { schoolId, actorId, action: 'compliance.submission.reopen', resourceType: 'udise_submission', resourceId: id });
  return { data: { submission: upd.toObject() } };
}
