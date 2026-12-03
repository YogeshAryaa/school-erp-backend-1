/** Round-half-up integer proration: amount * payableUnits / totalUnits, with no floating point. */
export const prorate = (amount, payable, total) => (total <= 0 ? amount : Math.floor((2 * amount * payable + total) / (2 * total)));
export const percentOf = (amount, bp) => Math.floor((2 * amount * bp + 10000) / 20000); // bp = basis points, half-up
export const PLAN_PROBLEMS = (components) => {
  const p = []; const basic = components.filter((c) => c.calc === 'basic');
  if (basic.length !== 1) p.push('Exactly one component must be the basic salary');
  else if (basic[0].type !== 'earning') p.push('The basic salary must be an earning');
  const codes = components.map((c) => c.code); if (new Set(codes).size !== codes.length) p.push('Component codes must be unique');
  for (const c of components) { if (c.calc === 'fixed' && c.amountMinor === undefined) p.push(`${c.code}: a fixed component needs an amount`); if (c.calc === 'percent_of_basic' && c.percentBp === undefined) p.push(`${c.code}: a percentage component needs a percentage`); }
  return p;
};
/**
 * One employee's pay for a period, in paise, integer-only.
 * Earnings are prorated by paid half-days; percentage deductions follow the PRORATED basic; fixed deductions are not prorated.
 * Overtime (only when enabled) and approved adjustments are added after proration.
 */
export function computePay({ baseMinor, plan, workingDays, unpaidHalfDays = 0, overtimeMinutes = 0, overtimeEnabled = false, adjustments = [] }) {
  const total = workingDays * 2; const payable = total === 0 ? 1 : Math.max(0, total - unpaidHalfDays); const denom = total === 0 ? 1 : total;
  const earnings = []; const deductions = []; let proratedBasic = 0;
  for (const c of plan.components.filter((x) => x.type === 'earning')) {
    const raw = c.calc === 'basic' ? baseMinor : c.calc === 'fixed' ? c.amountMinor : percentOf(baseMinor, c.percentBp);
    const amount = prorate(raw, payable, denom); if (c.calc === 'basic') proratedBasic = amount; earnings.push({ code: c.code, name: c.name, amountMinor: amount });
  }
  for (const c of plan.components.filter((x) => x.type === 'deduction')) deductions.push({ code: c.code, name: c.name, amountMinor: c.calc === 'fixed' ? c.amountMinor : percentOf(proratedBasic, c.percentBp ?? 0) });
  if (overtimeEnabled && overtimeMinutes > 0 && plan.overtimeRateMinorPerHour > 0) earnings.push({ code: 'OT', name: 'Overtime', amountMinor: Math.floor((2 * overtimeMinutes * plan.overtimeRateMinorPerHour + 60) / 120) });
  for (const a of adjustments) (a.type === 'earning' ? earnings : deductions).push({ code: 'ADJ', name: a.label, amountMinor: a.amountMinor });
  const grossMinor = earnings.reduce((s, e) => s + e.amountMinor, 0); const deductionsMinor = deductions.reduce((s, d) => s + d.amountMinor, 0);
  return { earnings, deductions, grossMinor, deductionsMinor, netMinor: grossMinor - deductionsMinor };
}
export const sumRecords = (records) => records.reduce((a, r) => ({ staffCount: a.staffCount + 1, grossMinor: a.grossMinor + r.grossMinor, deductionsMinor: a.deductionsMinor + r.deductionsMinor, netMinor: a.netMinor + r.netMinor }), { staffCount: 0, grossMinor: 0, deductionsMinor: 0, netMinor: 0 });
export const RUN_TRANSITIONS = { draft: ['calculated', 'cancelled'], calculated: ['calculated', 'underReview', 'cancelled'], underReview: ['approved', 'calculated', 'cancelled'], approved: ['paid', 'cancelled'], paid: [], cancelled: [] };
export const canMoveRun = (a, b) => RUN_TRANSITIONS[a]?.includes(b) ?? false;
export const periodBounds = (period) => { const [y, m] = period.split('-').map(Number); return { from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 0)) }; };
/** The preparer cannot approve their own run unless the school has explicitly turned approval off. */
export const approverAllowed = ({ preparedBy, actorId, approvalRequired }) => !approvalRequired || String(preparedBy) !== String(actorId);
