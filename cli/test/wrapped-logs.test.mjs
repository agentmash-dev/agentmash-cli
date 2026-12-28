// The agents' prompt logs: activity for the months the transcripts no longer
// cover, read as times only, never counted twice, never as tokens.
process.env.TZ = 'America/New_York';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promptTimes, logEvents } from '../wrapped/sources/logs.mjs';
import { computeWrapped } from '../wrapped/metrics.mjs';

const at = (y, mo, d, h = 12, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const range = { start: at(2026, 1, 1, 0), end: at(2027, 1, 1, 0) };

function home() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-logs-'));
  fs.mkdirSync(path.join(dir, '.claude', 'projects'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.codex'), { recursive: true });
  const claude = [
    { display: 'secret prompt one', pastedContents: {}, timestamp: at(2026, 4, 17, 10), project: '/x' },
    { display: 'secret prompt two', pastedContents: {}, timestamp: at(2026, 4, 17, 10, 20), project: '/x' },
    { display: 'next session', pastedContents: {}, timestamp: at(2026, 4, 17, 14), project: '/x' },
    { display: 'last year', pastedContents: {}, timestamp: at(2025, 12, 30, 9), project: '/x' },
    { display: 'covered by a transcript', pastedContents: {}, timestamp: at(2026, 9, 22, 9), project: '/x' },
  ];
  fs.writeFileSync(path.join(dir, '.claude', 'history.jsonl'), claude.map((l) => JSON.stringify(l)).join('\n') + '\nnot json\n');
  fs.writeFileSync(path.join(dir, '.codex', 'history.jsonl'), JSON.stringify({ session_id: 'a', ts: Math.floor(at(2026, 10, 17, 9) / 1000), text: 'yo' }) + '\n');
  return dir;
}

test('prompt logs give times only, inside the range, for Claude Code and Codex', () => {
  const dir = home();
  try {
    const got = promptTimes({ home: dir, platform: 'darwin', vars: {} }, range);
    assert.deepEqual(Object.keys(got).sort(), ['claude-code', 'codex']);
    assert.equal(got['claude-code'].length, 4, 'last year is left out');
    assert.ok(got['claude-code'].every((t) => typeof t === 'number'));
    assert.equal(got.codex[0], at(2026, 10, 17, 9));
    assert.ok(!JSON.stringify(got).includes('secret'), 'no prompt text leaves the reader');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('log events stop where the transcripts begin and split sessions at a 30 minute gap', () => {
  const times = [at(2026, 4, 17, 10), at(2026, 4, 17, 10, 20), at(2026, 4, 17, 14), at(2026, 9, 22, 9)];
  const events = logEvents('claude-code', times, at(2026, 9, 21, 0));
  assert.equal(events.length, 3, 'the prompt a transcript covers is not counted again');
  assert.deepEqual(events.map((e) => e.session), ['claude-code-log-1', 'claude-code-log-1', 'claude-code-log-2']);
  assert.ok(events.every((e) => e.tokens === null));
});

test('the story reaches back to the first prompt; tokens keep their own start and no model comes from a log', () => {
  const tok = (n) => ({ input: n, output: 0, cacheWrite: 0, cacheRead: 0, reasoning: 0 });
  const logged = logEvents('claude-code', [at(2026, 4, 17, 10), at(2026, 4, 18, 10)], at(2026, 9, 21, 0));
  const d = computeWrapped({
    events: [...logged, { agent: 'claude-code', t: at(2026, 9, 21, 10), session: 's', model: 'claude-opus-5-5', tokens: tok(500) }],
    startDay: '2026-01-01',
    endDay: '2026-12-05',
    now: at(2026, 12, 5),
    seed: 'x',
  });
  assert.equal(d.period.start, '2026-04-17');
  assert.equal(d.period.tokensSince, '2026-09-21');
  assert.equal(d.activeDays, 3);
  assert.equal(d.total.total, 500);
  assert.deepEqual(d.models.map((m) => m.id), ['claude-opus-5-5']);
  assert.equal(d.agents[0].sessions, 3);
});
