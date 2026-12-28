// The clock's sample hours, read off the design's clock template. Each
// hour's tokens give its spoke's logo count, round(6 x tokens / the peak
// hour's): 5 5 5 6 4 2 1 0 1 1 2 2 2 3 3 2 2 3 3 3 4 4 4 5 from midnight on.
// Each hour's split between agents gives how many of those logos each agent
// gets (the peak story draws them). Night hours (0-5) sit a little above their
// count and day hours a little below, so 41% of the tokens fall before 6 am
// as the copy says. Antigravity has no hours: the design's clock never shows it.

/** @type {import('../types').Hourly} */
export const hourly = {
  tokens: [3684013, 3646736, 3677158, 4172574, 2997989, 1589233, 645742, 0, 403349, 685636, 1134548, 1129453, 1379621, 1794206, 1884563, 1098777, 1098777, 1975198, 2053536, 2017725, 2691762, 2489635, 2653238, 3310437],
  byAgent: {
    'claude-code': [2128853, 2396914, 1450901, 2905919, 1394467, 814561, 0, 0, 403349, 0, 628118, 583710, 713978, 1153171, 1187743, 580276, 493949, 1217044, 696743, 1420261, 1280319, 1913217, 1333814, 1263426],
    'codex': [959586, 650979, 705629, 0, 0, 0, 0, 0, 0, 685636, 0, 0, 0, 0, 696820, 518501, 604828, 0, 0, 0, 574390, 576418, 795727, 635866],
    'cursor': [595574, 598843, 770373, 780684, 729844, 0, 0, 0, 0, 0, 506430, 545743, 0, 0, 0, 0, 0, 758154, 725641, 0, 0, 0, 523697, 695914],
    'gemini': [0, 0, 750255, 485971, 873678, 774672, 645742, 0, 0, 0, 0, 0, 665643, 641035, 0, 0, 0, 0, 631152, 597464, 837053, 0, 0, 715231],
  },
  top: ['claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'gemini', null, 'claude-code', 'codex', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'codex', 'claude-code', 'cursor', 'claude-code', 'claude-code', 'claude-code', 'claude-code', 'claude-code'],
  peak: 3,
  quietest: 7,
  nightShare: 0.41,
  latestNightMinute: 312,
};
