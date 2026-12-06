/** 'YYYY-MM-DD' for `now` in the school's timezone (attendance dates must never use server time). */
export const localDateString = (now, timeZone) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
export const toUtcMidnight = (ymd) => new Date(`${ymd}T00:00:00.000Z`);
export const schoolToday = (timeZone, now = new Date()) => toUtcMidnight(localDateString(now, timeZone));
export const DAY_MS = 86400000;
export const addDays = (d, n) => new Date(d.getTime() + n * DAY_MS);
export const hhmmToMinutes = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
