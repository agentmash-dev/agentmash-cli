// Codex's thread index: a conversation whose rollout file is gone still
// counts, from the token total Codex keeps for it; one whose rollout is on
// disk is left to the rollout reader, so nothing is counted twice.
process.env.TZ = 'America/New_York';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readThreads, detect } from '../wrapped/sources/codex.mjs';

const at = (y, mo, d, h = 12) => new Date(y, mo - 1, d, h).getTime();
const range = { start: at(2026, 1, 1, 0), end: at(2027, 1, 1, 0) };

test('threads whose rollout is gone count once, at the time they began; none of their text is read', async (t) => {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    return t.skip('node:sqlite is not here');
  }
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapped-codex-'));
  try {
    const codex = path.join(home, '.codex');
    fs.mkdirSync(path.join(codex, 'archived_sessions'), { recursive: true });
    const kept = path.join(codex, 'archived_sessions', 'rollout-2026-07-11T10-00-00-b.jsonl');
    fs.writeFileSync(kept, '');
    const db = new DatabaseSync(path.join(codex, 'state_5.sqlite'));
    db.exec('CREATE TABLE threads (id TEXT, rollout_path TEXT, created_at INTEGER, created_at_ms INTEGER, tokens_used INTEGER, model TEXT, title TEXT, first_user_message TEXT)');
    const add = db.prepare('INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    add.run('a', path.join(codex, 'sessions', 'gone.jsonl'), Math.floor(at(2026, 7, 10) / 1000), at(2026, 7, 10), 20000000, 'gpt-6-astra', 'secret title', 'secret prompt');
    add.run('b', kept, Math.floor(at(2026, 7, 11) / 1000), at(2026, 7, 11), 500, 'gpt-6-astra', 't', 'p');
    add.run('c', '', Math.floor(at(2025, 12, 1) / 1000), at(2025, 12, 1), 900, 'gpt-5.5', 't', 'p');
    add.run('d', '', Math.floor(at(2026, 8, 1) / 1000), at(2026, 8, 1), 0, 'gpt-5.5', 't', 'p');
    db.close();
    fs.writeFileSync(path.join(codex, 'state_4.sqlite'), 'an older index, not read');
    const events = await readThreads({ home, platform: 'darwin', vars: {} }, range);
    assert.equal(events.length, 1);
    assert.equal(events[0].t, at(2026, 7, 10));
    assert.equal(events[0].tokens.input, 20000000);
    assert.equal(events[0].model, 'gpt-6-astra');
    assert.equal(events[0].session, 'codex-thread-a');
    assert.ok(!JSON.stringify(events).includes('secret'));
    // the line the person sees counts them too: the kept rollout and the gone conversation
    const found = await detect({ home, platform: 'darwin', vars: {} }, range);
    assert.equal(found.sessions, 2);
    assert.equal(found.since, at(2026, 7, 10));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
