/** Pure rules for the academic reports: no database, so they are cheap to test and cannot widen anyone's view. */
const round2 = (n) => Math.round(n * 100) / 100;
export const percent = (part, whole) => (whole > 0 ? round2((part / whole) * 100) : null);

/** Same definition as the attendance module: (present + late) / (present + late + absent); excused and on-leave days are not counted. */
export function attendanceFigures({ present = 0, late = 0, absent = 0, excused = 0, onLeave = 0 } = {}) {
  const countedDays = present + late + absent;
  return { present, late, absent, excused, onLeave, countedDays, percentage: percent(present + late, countedDays) };
}
export const sumFigures = (list) => attendanceFigures(list.reduce((t, f) => ({ present: t.present + f.present, late: t.late + f.late, absent: t.absent + f.absent, excused: t.excused + f.excused, onLeave: t.onLeave + f.onLeave }), { present: 0, late: 0, absent: 0, excused: 0, onLeave: 0 }));

/** Students whose percentage is below the threshold. A student with too few counted days is left out, never flagged on thin evidence. */
export function belowThreshold(rows, threshold, minDays) {
  return rows.filter((r) => r.percentage !== null && r.countedDays >= minDays && r.percentage < threshold).sort((a, b) => a.percentage - b.percentage || (a.name ?? '').localeCompare(b.name ?? ''));
}

/** Overall analysis of published results. Not-applicable results (every subject exempt) are counted separately and never as pass or fail. */
export function analyseResults(results) {
  const graded = results.filter((r) => r.resultStatus === 'pass' || r.resultStatus === 'fail');
  const passed = graded.filter((r) => r.resultStatus === 'pass').length;
  const pcts = graded.map((r) => r.percentage).filter((p) => typeof p === 'number');
  const grades = {};
  for (const r of graded) if (r.grade) grades[r.grade] = (grades[r.grade] ?? 0) + 1;
  return {
    students: results.length, appeared: graded.length, notApplicable: results.length - graded.length, passed, failed: graded.length - passed, passPercentage: percent(passed, graded.length),
    averagePercentage: pcts.length ? round2(pcts.reduce((a, b) => a + b, 0) / pcts.length) : null, highestPercentage: pcts.length ? Math.max(...pcts) : null, lowestPercentage: pcts.length ? Math.min(...pcts) : null, grades,
  };
}

/** Per-subject analysis from the subject rows stored on results. Exempt rows (counted false) are excluded; absent students count as failed with 0. */
export function analyseSubjects(results) {
  const by = new Map();
  for (const r of results) for (const s of r.subjects ?? []) {
    if (!s.counted) continue;
    const key = String(s.subjectId); const e = by.get(key) ?? { subjectId: s.subjectId, counted: 0, passed: 0, absent: 0, pcts: [] };
    e.counted += 1; if (s.passed) e.passed += 1; if (s.status === 'absent') e.absent += 1; if (typeof s.percentage === 'number') e.pcts.push(s.percentage); by.set(key, e);
  }
  return [...by.values()].map((e) => ({ subjectId: e.subjectId, students: e.counted, passed: e.passed, failed: e.counted - e.passed, absent: e.absent, passPercentage: percent(e.passed, e.counted),
    averagePercentage: e.pcts.length ? round2(e.pcts.reduce((a, b) => a + b, 0) / e.pcts.length) : null, highestPercentage: e.pcts.length ? Math.max(...e.pcts) : null, lowestPercentage: e.pcts.length ? Math.min(...e.pcts) : null }));
}
export const LOW_ATTENDANCE_DEFAULT = 75; export const MIN_COUNTED_DAYS_DEFAULT = 5;
