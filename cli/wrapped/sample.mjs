// The design's sample data as a WrappedData: `--sample`, the landing page's
// fan and tools/wrapped/glow-shot.mjs draw from it, and with it every glow
// story must look like its frame in Figma (nGuOvQ9y1lNMyiaXLX4GTv, page
// "wrapped · glow grid").
//
// The design's numbers do not add up across slides (its heatmap is not the
// sum behind its main number, its models out-count their agents), so this is
// a hand-made object, field by field, never computed: each field holds what
// the slide that shows it shows. The distributions (days, hours, months, the
// streak's days) are read off the templates in sample/*.mjs.

import { daily } from './sample/daily.mjs';
import { hourly } from './sample/hourly.mjs';
import { months } from './sample/months.mjs';
import { longest } from './sample/streak.mjs';

const tokens = (total) => ({
  total,
  input: Math.round(total * 0.08),
  output: Math.round(total * 0.03),
  cacheWrite: Math.round(total * 0.09),
  cacheRead: total - Math.round(total * 0.08) - Math.round(total * 0.03) - Math.round(total * 0.09) - Math.round(total * 0.01),
  reasoning: Math.round(total * 0.01),
});

/** @returns {import('./types').AgentStat} */
function agent(id, name, source, total, share, sessions, activeDays, monthsWon, extra = {}) {
  return {
    id,
    name,
    logo: id,
    source,
    tokens: total,
    share,
    breakdown: tokens(total),
    sessions,
    activeDays,
    firstDay: '2026-01-03',
    lastDay: '2026-12-05',
    longestSessionMs: 0,
    biggestSessionTokens: 0,
    monthsWon,
    ...extra,
  };
}

/** @returns {import('./types').ModelStat} */
function model(id, name, family, familyName, logo, total, topAgent, firstDay, lastDay = '2026-12-05') {
  return { id, name, family, familyName, logo, tokens: total, share: total / 48213906, topAgent, firstDay, lastDay };
}

/** @returns {import('./types').WrappedData} */
export function sampleData() {
  return {
    year: 2026,
    hours: 1847,
    subagents: {
      total: 9384,
      types: [
        { type: 'general-purpose', count: 3911 },
        { type: 'Explore', count: 2140 },
        { type: 'agentmash-crew:snag-debugger', count: 1204 },
        { type: 'agentmash-crew:gavel-reviewer', count: 873 },
        { type: 'Plan', count: 512 },
        { type: 'agentmash-crew:scout-explorer', count: 389 },
        { type: 'agentmash-crew:flex-frontend', count: 231 },
        { type: 'claude-code-guide', count: 124 },
      ],
      crewTop: { id: 'snag-debugger', name: 'snag', count: 1204 },
    },
    words: {
      top: { word: 'please', count: 6203 },
      phrases: [
        { text: 'redo it', count: 2047 },
        { text: 'make it pretty', count: 1284 },
        { text: 'nah, i hate it', count: 612 },
      ],
      prompts: 41802,
    },
    agentmash: { collisions: 312, chatMentions: 1206 },
    style: ['bars', 'bands', 'cards'],
    period: { start: '2026-01-01', end: '2026-12-05', days: 339, short: false, sinceLabel: 'Jan 1', tokensSince: '2026-01-01', tokensSinceLabel: 'Jan 1', firstUse: null, firstUseLabel: null, allYear: false },
    total: tokens(48213906),
    sessions: 1446,
    activeDays: 214,
    agents: [
      agent('claude-code', 'Claude Code', '~/.claude/projects', 29409874, 0.61, 1204, 188, 9, {
        longestSessionMs: (6 * 60 + 12) * 60000,
        biggestSessionTokens: 640000,
      }),
      agent('codex', 'Codex', '~/.codex/sessions', 8701233, 0.18, 118, 96, 3),
      agent('cursor', 'Cursor', 'cursor.com, your session', 5298417, 0.11, 71, 64, 0),
      agent('gemini', 'Gemini CLI', '~/.gemini/tmp', 2903118, 0.06, 31, 27, 0),
      agent('antigravity', 'Antigravity', 'antigravity, local db', 1901264, 0.04, 22, 19, 0),
    ],
    models: [
      model('claude-fable-5-2', 'Claude Fable 5.2', 'claude', 'Claude', 'claude', 22600000, 'claude-code', '2026-01-08'),
      model('gpt-5.5', 'GPT-5.5', 'gpt', 'GPT', 'chatgpt', 10100000, 'codex', '2026-02-11'),
      model('claude-sonnet-5-5', 'Claude Sonnet 5.5', 'claude', 'Claude', 'claude', 7300000, 'claude-code', '2026-01-05'),
      model('gemini-pro', 'Gemini Pro', 'gemini', 'Gemini', 'gemini', 5300000, 'gemini', '2026-01-03'),
      model('composer-2', 'Composer 2', 'composer', 'Composer', 'cursor', 2900000, 'cursor', '2026-11-14'),
      model('claude-haiku-5-5', 'Claude Haiku 5.5', 'claude', 'Claude', 'claude', 900000, 'claude-code', '2026-03-02'),
      model('o5-mini', 'o5-mini', 'gpt', 'GPT', 'chatgpt', 400000, 'codex', '2026-04-20'),
    ],
    families: [
      { id: 'claude', name: 'Claude', logo: 'claude', tokens: 29900000, share: 0.62, weeks: 52 },
      { id: 'gpt', name: 'GPT', logo: 'chatgpt', tokens: 10100000, share: 0.21, weeks: 31 },
      { id: 'gemini', name: 'Gemini', logo: 'gemini', tokens: 5300000, share: 0.11, weeks: 18 },
      { id: 'composer', name: 'Composer', logo: 'cursor', tokens: 2900000, share: 0.06, weeks: 3 },
    ],
    daily,
    // the design's orbit says 52 weeks; Jan 1 to Dec 5 really touches 49
    weeks: 52,
    busiestMonth: 9,
    restWeekday: 0,
    // Wednesday peaks: the design's "peak day Wednesday"
    weekdays: [3104000, 7012000, 7688000, 9417000, 8240000, 7395000, 5357906],
    nightSessions: 318,
    hourly,
    streaks: {
      longest,
      current: { days: 6, start: '2026-11-30', end: '2026-12-05', perDay: [] },
      runnerUp: { days: 19, start: '2026-06-08', end: '2026-06-26', perDay: [] },
    },
    switches: {
      total: 590,
      pairs: [
        { a: 'claude-code', b: 'codex', count: 312 },
        { a: 'claude-code', b: 'cursor', count: 141 },
        { a: 'codex', b: 'cursor', count: 64 },
        { a: 'claude-code', b: 'gemini', count: 38 },
        { a: 'cursor', b: 'gemini', count: 17 },
        { a: 'claude-code', b: 'antigravity', count: 12 },
        { a: 'gemini', b: 'antigravity', count: 6 },
      ],
    },
    months,
    eras: [
      { agent: 'cursor', from: 0, to: 3 },
      { agent: 'claude-code', from: 4, to: 11 },
    ],
    flipDay: '2026-05-14',
    personality: {
      type: 'polyglot',
      stats: {
        topAgent: 'claude-code',
        topAgentShare: 0.38,
        switchDays: 4,
        favoriteFamily: 'Claude',
        nightShare: 0.41,
        peakHour: 3,
        latestNightMinute: 312,
        longestStreak: 47,
        activeDays: 214,
        busiestVsAverage: 1.6,
        agentsUsed: 5,
        modelsTried: 7,
        biggestShare: 0.38,
      },
    },
    // the sample's Claude Code is 29M tokens over the year: far from the top, so no "top n%" (rank.mjs)
    rank: null,
    records: {
      avgDayTokens: 132000,
      biggestDay: { date: '2026-10-14', tokens: 2100000 },
      biggestSessionTokens: 640000,
    },
    meta: { user: null, generatedAt: '2026-12-05T12:00:00.000Z', sample: true },
  };
}
