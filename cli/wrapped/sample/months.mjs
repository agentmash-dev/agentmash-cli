// The eras slide's sample months, read off the design's eras template: each
// month's ten logo cells are the template's, in its order. The tokens are made
// up to agree with them: every byAgent share rounds (largest remainder, out of
// ten) to that month's cells, the biggest agent first, and the months add up to
// the sample's 48,213,906 total, October the busiest and December five days.

/** @type {import('../types').MonthStat[]} */
export const months = [
  {
    month: 0,
    tokens: 2104615,
    byAgent: { cursor: 1688954, gemini: 415661 },
    top: 'cursor',
    cells: ['cursor', 'cursor', 'cursor', 'cursor', 'cursor', 'cursor', 'cursor', 'cursor', 'gemini', 'gemini'],
  },
  {
    month: 1,
    tokens: 2388940,
    byAgent: { cursor: 1946986, 'claude-code': 226949, gemini: 215005 },
    top: 'cursor',
    cells: ['cursor', 'cursor', 'cursor', 'cursor', 'cursor', 'cursor', 'cursor', 'cursor', 'claude-code', 'gemini'],
  },
  {
    month: 2,
    tokens: 2861207,
    byAgent: { cursor: 2060069, 'claude-code': 572241, gemini: 228897 },
    top: 'cursor',
    cells: ['cursor', 'cursor', 'cursor', 'cursor', 'cursor', 'cursor', 'cursor', 'claude-code', 'claude-code', 'gemini'],
  },
  {
    month: 3,
    tokens: 3240566,
    byAgent: { cursor: 1976745, 'claude-code': 988373, codex: 275448 },
    top: 'cursor',
    cells: ['cursor', 'cursor', 'cursor', 'cursor', 'cursor', 'cursor', 'claude-code', 'claude-code', 'claude-code', 'codex'],
  },
  {
    month: 4,
    tokens: 3915082,
    byAgent: { 'claude-code': 2016267, cursor: 1546457, codex: 352358 },
    top: 'claude-code',
    cells: ['claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'cursor', 'cursor', 'cursor', 'cursor', 'codex'],
  },
  {
    month: 5,
    tokens: 4463319,
    byAgent: { 'claude-code': 3168956, cursor: 914980, codex: 379383 },
    top: 'claude-code',
    cells: ['claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'cursor', 'cursor', 'codex'],
  },
  {
    month: 6,
    tokens: 4870154,
    byAgent: { 'claude-code': 3482160, codex: 949680, antigravity: 438314 },
    top: 'claude-code',
    cells: ['claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'codex', 'codex', 'antigravity'],
  },
  {
    month: 7,
    tokens: 4652708,
    byAgent: { 'claude-code': 2884679, codex: 1395812, antigravity: 372217 },
    top: 'claude-code',
    cells: ['claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'codex', 'codex', 'codex', 'antigravity'],
  },
  {
    month: 8,
    tokens: 5527931,
    byAgent: { 'claude-code': 3924831, codex: 1133226, gemini: 469874 },
    top: 'claude-code',
    cells: ['claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'codex', 'codex', 'gemini'],
  },
  {
    month: 9,
    tokens: 7214460,
    byAgent: { 'claude-code': 5843713, codex: 1370747 },
    top: 'claude-code',
    cells: ['claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'codex', 'codex'],
  },
  {
    month: 10,
    tokens: 5935176,
    byAgent: { 'claude-code': 3620457, codex: 1810229, antigravity: 504490 },
    top: 'claude-code',
    cells: ['claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'codex', 'codex', 'codex', 'antigravity'],
  },
  {
    month: 11,
    tokens: 1039748,
    byAgent: { 'claude-code': 743420, codex: 202751, cursor: 93577 },
    top: 'claude-code',
    cells: ['claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'codex', 'codex', 'cursor'],
  },
];
