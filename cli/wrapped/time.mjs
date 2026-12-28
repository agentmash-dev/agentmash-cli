// Local calendar days without daylight-saving traps. A day is the string
// 'YYYY-MM-DD' of the machine's local date; arithmetic on days goes through a
// day number computed with Date.UTC from those three fields, so a 23-hour or
// 25-hour local day never shifts a count, and a week is always seven days.

const pad = (n) => String(n).padStart(2, '0');

/** Epoch ms -> local 'YYYY-MM-DD'. */
export function dayOf(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 'YYYY-MM-DD' -> whole days since 1970-01-01 of that calendar date. */
export function dayNumber(day) {
  const [y, m, d] = day.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

/** The inverse of dayNumber. */
export function dayFromNumber(n) {
  const d = new Date(n * 86400000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export const addDays = (day, n) => dayFromNumber(dayNumber(day) + n);

/** Days from a to b, both included. */
export const daysBetween = (a, b) => dayNumber(b) - dayNumber(a) + 1;

/** 0 = Sunday, for a calendar day (no timezone involved). */
export const weekday = (day) => (dayNumber(day) + 4) % 7;

/** The day number of the Monday that starts this day's week. */
export const weekOf = (day) => {
  const n = dayNumber(day);
  return n - ((weekday(day) + 6) % 7);
};

/** Local start of a calendar day, in epoch ms (the first instant of that date here). */
export function startOfDay(day) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}

/** Local end of a calendar day: the first instant of the next one, exclusive. */
export const endOfDay = (day) => startOfDay(addDays(day, 1));

/** 'YYYY-MM' of a day */
export const monthOf = (day) => day.slice(0, 7);
