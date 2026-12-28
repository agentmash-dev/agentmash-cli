// "top n%" on the share card: an estimate of where the person's Claude Code
// use sits among developers, from the only public numbers there are.
//
// Anthropic publishes Claude Code's spend across enterprise deployments
// (code.claude.com/docs/en/costs, read 2026-12-06): "around $13 per developer
// per active day ... below $30 per active day for 90% of users". Spend per
// active day is taken as log-normal. No log-normal has a mean of exactly $13
// and a 90th percentile of exactly $30; the one with sigma = z(0.90) = 1.2816
// keeps the $30 and comes closest on the mean ($13.2, the most any log-normal
// with that 90th percentile reaches), so that is the curve: median $5.8.
//
// The person's side is Claude Code's own tokens priced at Anthropic's API
// list prices (platform pricing page, read 2026-12-06; cache writes at the
// 5-minute rate), divided by the days with Claude Code tokens. Someone on a
// Pro or Max plan pays a flat price, so this is what their use would cost at
// API prices, compared with what enterprise developers' use costs: an
// estimate, and the card's ~ says so. The figures are Anthropic's across its
// deployments, with no region, hence "worldwide" on the card; the people
// compared are developers using Claude Code, not every developer. Only Claude Code: the published numbers are
// about it alone. A model with no list price here is left out of the dollars,
// and so are its days; fewer than 7 priced days give no rank.

/** $ per million tokens: base input, 5-minute cache write, cache read, output. */
const PRICES = {
  'Claude Fable 5.2': [8, 10, 0.2, 40],
  'Claude Mythos 5.2': [8, 10, 0.2, 40],
  'Claude Fable 5.1': [10, 12.5, 0.25, 50],
  'Claude Mythos 5.1': [10, 12.5, 0.25, 50],
  'Claude Fable 5': [10, 12.5, 1, 50],
  'Claude Mythos 5': [10, 12.5, 1, 50],
  'Claude Opus 5.5': [4, 5, 0.2, 20],
  'Claude Opus 5': [5, 6.25, 0.5, 25],
  'Claude Opus 4.8': [5, 6.25, 0.5, 25],
  'Claude Opus 4.7': [5, 6.25, 0.5, 25],
  'Claude Opus 4.6': [5, 6.25, 0.5, 25],
  'Claude Opus 4.5': [5, 6.25, 0.5, 25],
  'Claude Opus 4.1': [15, 18.75, 1.5, 75],
  'Claude Opus 4': [15, 18.75, 1.5, 75],
  'Claude Sonnet 5.5': [2, 2.5, 0.1, 10],
  'Claude Sonnet 5': [2, 2.5, 0.2, 10],
  'Claude Sonnet 4.6': [3, 3.75, 0.3, 15],
  'Claude Sonnet 4.5': [3, 3.75, 0.3, 15],
  'Claude Sonnet 4': [3, 3.75, 0.3, 15],
  // its rate for prompts up to 100,000 tokens, the lower one
  'Claude Haiku 5.5': [0.1, 0.125, 0.01, 0.5],
  'Claude Haiku 4.5': [1, 1.25, 0.1, 5],
};

const Z90 = 1.2815515655446004;
const SIGMA = Z90;
const MU = Math.log(30) - SIGMA * Z90;
const MIN_DAYS = 7;

/** The price row for a model's display name ('Claude Opus 5.5'; a dated id's name such as 'Claude Haiku 4.5 20251001' too). */
export function priceOf(name) {
  const n = String(name ?? '');
  if (PRICES[n]) return PRICES[n];
  // the longest known name the display name starts with, followed by a space (a date or a suffix)
  const known = Object.keys(PRICES)
    .filter((k) => n.startsWith(`${k} `))
    .sort((a, b) => b.length - a.length)[0];
  return known ? PRICES[known] : null;
}

/** The standard normal's cumulative distribution (Abramowitz and Stegun 7.1.26 through erf, error under 1.5e-7). */
function phi(z) {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** The share of developers who spend more per active day than `usd`, as a percentage (0-100). */
export function shareAbove(usd) {
  if (!(usd > 0)) return 100;
  return 100 * (1 - phi((Math.log(usd) - MU) / SIGMA));
}

/** The card's number for a share above: 0.422 -> 0.5, 3.2 -> 4, null over 50. */
export function topOf(above) {
  if (!(above >= 0) || above > 50) return null;
  // the 1e-9 keeps a float such as 0.3 * 10 = 3.0000000000000004 from rounding up a tenth
  if (above < 1) return Math.max(0.1, Math.ceil(above * 10 - 1e-9) / 10);
  return Math.ceil(above - 1e-9);
}

/**
 * The estimate from the period's events (each with agent, day, model and
 * tokens): Claude Code's dollars at list prices per day it had priced tokens,
 * and the share of developers above that. null without 7 such days.
 * @param {{ agent: string, day: string, model: string, tokens: { input: number, output: number, cacheWrite: number, cacheRead: number } | null }[]} events
 * @param {(raw: string, agent: string) => { name: string }} nameOf
 */
export function rankOf(events, nameOf) {
  let usd = 0;
  const days = new Set();
  for (const e of events) {
    if (e.agent !== 'claude-code' || !e.tokens) continue;
    const p = priceOf(nameOf(e.model, e.agent).name);
    if (!p) continue;
    const t = e.tokens;
    const cost = (t.input * p[0] + t.cacheWrite * p[1] + t.cacheRead * p[2] + t.output * p[3]) / 1e6;
    if (!(cost > 0)) continue;
    usd += cost;
    days.add(e.day);
  }
  if (days.size < MIN_DAYS) return null;
  const usdPerDay = usd / days.size;
  const above = shareAbove(usdPerDay);
  return {
    basis: 'claude-code-usd-per-active-day',
    usdPerDay: Math.round(usdPerDay * 100) / 100,
    days: days.size,
    sharePercent: Math.round(above * 1000) / 1000,
    // what the card says, rounded up so it never claims more than the curve gives: tenths under 1%
    // (0.1 at the least), whole percents up to 50, null past the middle, where "top" means nothing
    top: topOf(above),
  };
}
