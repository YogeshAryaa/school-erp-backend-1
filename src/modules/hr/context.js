import { SchoolSettings } from '../schools/settings.model.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { CalendarEvent } from '../calendar/model.js';
import { computeWorkingDays } from '../calendar/rules.js';

/** School timezone, HR policy and weekly-off pattern in one lookup. */
export async function hrContext(schoolId) {
  const [tz, settings] = await Promise.all([getSchoolTimezone(schoolId), SchoolSettings.findOne({ schoolId }).lean()]);
  return { tz, policy: settings?.hr ?? {}, weeklyOffDays: settings?.calendar?.weeklyOffDays ?? [0], approvals: settings?.approvals ?? {}, tasks: settings?.tasks ?? {}, transport: settings?.transport ?? {}, security: settings?.security ?? {}, library: settings?.library ?? {} };
}
/** Working days (ymd strings) in a range, honouring weekly offs and active calendar holidays/vacations. */
export async function workingDays(schoolId, ctx, from, to) {
  const events = await CalendarEvent.find({ schoolId, status: 'active', startDate: { $lte: to }, endDate: { $gte: from } }).lean();
  return computeWorkingDays({ from, to, weeklyOffDays: ctx.weeklyOffDays, events });
}
export const ymd = (d) => d.toISOString().slice(0, 10);
