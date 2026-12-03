import { gradeFor } from '../grading/rules.js';

const h = (n) => Math.round(n * 100);          // marks -> integer hundredths (no float drift in totals)
const pct = (num, den) => Math.round((num * 10000) / den) / 100; // num/den in hundredths -> percent with 2 dp
export const hasAtMost2Decimals = (n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

export const EXAM_SUBJECT_TRANSITIONS = { draft: ['submitted'], submitted: ['approved', 'draft'], approved: [] };
export const canMoveExamSubject = (from, to) => EXAM_SUBJECT_TRANSITIONS[from]?.includes(to) ?? false;

/** Validates one marks-entry payload against the exam subject. Returns problems (empty = ok). */
export function validateMarkEntries(entries, { maxMarks, rosterIds }) {
  const problems = []; const seen = new Set();
  entries.forEach((e, i) => {
    const at = (path, message) => problems.push({ index: i, path, message });
    const sid = String(e.studentId);
    if (seen.has(sid)) at('studentId', 'Duplicate student in payload'); seen.add(sid);
    if (!rosterIds.has(sid)) at('studentId', 'Student is not enrolled in this section');
    if (e.status === 'present') {
      if (e.marks === undefined || e.marks === null) at('marks', 'Marks are required for a present student');
      else if (e.marks < 0) at('marks', 'Marks cannot be negative');
      else if (e.marks > maxMarks) at('marks', `Marks cannot exceed the maximum (${maxMarks})`);
      else if (!hasAtMost2Decimals(e.marks)) at('marks', 'At most 2 decimal places');
    } else if (e.marks !== undefined && e.marks !== null) at('marks', `Marks must be empty for ${e.status} students`);
  });
  return problems;
}

/**
 * Pure result calculation. subjects: [{ subjectId, maxMarks, passMarks, status, marks }]; scheme: { bands, passPercentage }.
 * absent  -> scores 0 and fails the subject; exempt -> excluded from totals and from the pass decision.
 * Overall pass = every counted subject passed AND overall percentage >= scheme.passPercentage.
 */
export function computeResult(subjects, scheme) {
  let obtained = 0; let max = 0; let allPassed = true; let counted = 0;
  const rows = subjects.map((s) => {
    if (s.status === 'exempt') return { ...s, marks: null, percentage: null, grade: null, passed: null, counted: false };
    const m = s.status === 'absent' ? 0 : s.marks;
    const passed = s.status === 'present' && h(m) >= h(s.passMarks);
    obtained += h(m); max += h(s.maxMarks); counted += 1;
    if (!passed) allPassed = false;
    const p = pct(h(m), h(s.maxMarks));
    return { ...s, marks: m, percentage: p, grade: gradeFor(scheme.bands, p), passed, counted: true };
  });
  if (!counted) return { subjects: rows, totalObtained: 0, totalMax: 0, percentage: null, grade: null, resultStatus: 'not_applicable' };
  const percentage = pct(obtained, max);
  return { subjects: rows, totalObtained: obtained / 100, totalMax: max / 100, percentage, grade: gradeFor(scheme.bands, percentage), resultStatus: allPassed && percentage >= scheme.passPercentage ? 'pass' : 'fail' };
}

/** Ordinary roster/marks problems that block submission: every roster student needs a row. */
export const missingMarkRows = (rosterIds, markedIds) => [...rosterIds].filter((id) => !markedIds.has(id));
