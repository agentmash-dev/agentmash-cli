// Numbers, dates and words the way the slides write them. Shared by the
// slides, the terminal flow and the landing page, so a number reads the same
// everywhere it shows up.

const UNITS = [
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'K'],
];

/**
 * Three significant digits with K, M or B: 48.2M, 1.24B, 132K, 8.7M. Trailing
 * zeros go (8.70M reads 8.7M, as the design writes it). A value that rounds
 * up to the next unit is written in that unit (999,960 is 1M, not 1000K).
 */
export function short(n) {
  const v = Math.max(0, Math.round(Number(n) || 0));
  if (v < 1000) return String(v);
  for (let i = 0; i < UNITS.length; i++) {
    const [size, unit] = UNITS[i];
    if (v < size) continue;
    const digits = Number((v / size).toPrecision(3));
    if (digits >= 1000 && i > 0) {
      const [bigger, biggerUnit] = UNITS[i - 1];
      return `${trim(Number((v / bigger).toPrecision(3)))}${biggerUnit}`;
    }
    return `${trim(digits)}${unit}`;
  }
  return String(v);
}

const trim = (x) => String(x).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

/** 48,213,906 */
export function commas(n) {
  return Math.round(Number(n) || 0).toLocaleString('en-US');
}

/**
 * 0.612 -> '61%'. A share above zero that rounds to 0 is '<1%', and one short
 * of everything that rounds to 100 is '>99%': neither reads as nothing or all.
 */
export function pct(share) {
  const v = Number(share) || 0;
  if (v > 0 && v < 0.005) return '<1%';
  if (v < 1 && v >= 0.995) return '>99%';
  return `${Math.round(v * 100)}%`;
}

/** plural(1, 'day') -> '1 day'; plural(47, 'day') -> '47 days'; plural(2, 'switch', 'switches') */
export function plural(n, one, many = `${one}s`) {
  return `${commas(n)} ${Math.round(n) === 1 ? one : many}`;
}

/** The word alone, for copy that puts the number elsewhere. */
export function noun(n, one, many = `${one}s`) {
  return Math.round(n) === 1 ? one : many;
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

/** 'five' up to twelve, digits past it: the design writes "five agents", "seven models". */
export function word(n) {
  return WORDS[n] ?? commas(n);
}

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MONTHS_SHORT = MONTHS.map((m) => m.slice(0, 3));
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** 'YYYY-MM-DD' -> { y, m (0-11), d } */
export function parts(day) {
  const [y, m, d] = String(day).split('-').map(Number);
  return { y, m: m - 1, d };
}

/** 'Sep 2' */
export function dayLabel(day) {
  const { m, d } = parts(day);
  return `${MONTHS_SHORT[m]} ${d}`;
}

/** 'jan 1 - dec 5, 2026', the main slide's footer */
export function rangeLabel(start, end) {
  const a = parts(start);
  const b = parts(end);
  const from = `${MONTHS_SHORT[a.m].toLowerCase()} ${a.d}`;
  const to = `${MONTHS_SHORT[b.m].toLowerCase()} ${b.d}`;
  return a.y === b.y ? `${from} - ${to}, ${b.y}` : `${from}, ${a.y} - ${to}, ${b.y}`;
}

/** 'JAN 01 2026', the receipt's dates */
export function receiptDate(day) {
  const { y, m, d } = parts(day);
  return `${MONTHS_SHORT[m].toUpperCase()} ${String(d).padStart(2, '0')} ${y}`;
}

/** 3 -> '3 am', 15 -> '3 pm', 0 -> 'midnight', 12 -> 'noon' */
export function hourLabel(h) {
  if (h === 0) return 'midnight';
  if (h === 12) return 'noon';
  return h < 12 ? `${h} am` : `${h - 12} pm`;
}

/** 312 minutes after midnight -> '5:12 am' */
export function clockLabel(minutes) {
  const h = Math.floor(minutes / 60) % 24;
  const m = String(Math.floor(minutes % 60)).padStart(2, '0');
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m} ${h < 12 ? 'am' : 'pm'}`;
}

/** 22320000 ms -> '6h 12m', 11100000 -> '3h 05m' (the design pads minutes after hours); under an hour '42m' */
export function durationLabel(ms) {
  const minutes = Math.round((Number(ms) || 0) / 60000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

/** 'this year' when the period is a year, 'since Nov 6' when it is shorter. */
export function thisYear(period) {
  return period.short ? `since ${period.sinceLabel}` : 'this year';
}

/** HTML-escape a value for text or a double-quoted attribute. */
export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}
