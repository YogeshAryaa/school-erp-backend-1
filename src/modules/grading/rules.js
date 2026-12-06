/** Bands must tile 0-100 exactly: sorted by min, first starts at 0, last ends at 100, each next min = previous max + 0.01-free integer step. Returns list of problems. */
export function validateBands(bands) {
  const problems = [];
  if (!bands.length) return ['At least one band is required'];
  const sorted = [...bands].sort((a, b) => a.minPercent - b.minPercent);
  if (sorted[0].minPercent !== 0) problems.push('Lowest band must start at 0');
  if (sorted.at(-1).maxPercent !== 100) problems.push('Highest band must end at 100');
  for (const b of sorted) if (b.maxPercent < b.minPercent) problems.push(`Band ${b.grade}: max is below min`);
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]; const cur = sorted[i];
    if (cur.minPercent <= prev.maxPercent) problems.push(`Bands ${prev.grade} and ${cur.grade} overlap`);
    else if (cur.minPercent !== prev.maxPercent + 1) problems.push(`Gap between ${prev.grade} and ${cur.grade}`);
  }
  if (new Set(bands.map((b) => b.grade)).size !== bands.length) problems.push('Duplicate grade labels');
  return problems;
}

/** Whole-percent bands (e.g. 91-100, 81-90). Percent is rounded DOWN before lookup so 90.9 stays in 81-90. */
export const gradeFor = (bands, percent) => bands.find((b) => Math.floor(percent) >= b.minPercent && Math.floor(percent) <= b.maxPercent)?.grade ?? null;
