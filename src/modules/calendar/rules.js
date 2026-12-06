const DAY = 86400000;
const iso = (d) => d.toISOString().slice(0, 10);

/**
 * Pure. Day is a working day when: not a weekly off OR covered by a `working_day` override, AND not covered by a holiday/vacation.
 * (A holiday always wins; a working_day override only cancels the weekly off.)
 */
export function computeWorkingDays({ from, to, weeklyOffDays = [0], events = [] }) {
  const off = new Set(weeklyOffDays);
  const covers = (e, t) => e.startDate.getTime() <= t && t <= e.endDate.getTime();
  const days = [];
  for (let t = from.getTime(); t <= to.getTime(); t += DAY) {
    const d = new Date(t);
    const blocked = events.some((e) => ['holiday', 'vacation'].includes(e.type) && covers(e, t));
    const override = events.some((e) => e.type === 'working_day' && covers(e, t));
    if (!blocked && (!off.has(d.getUTCDay()) || override)) days.push(iso(d));
  }
  return days;
}
