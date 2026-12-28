// Where a report comes from (server/src/impact-contract.ts Surface): every report the hooks send says which kind of
// install sent it, as whoever installed them said it, and never guessed. What these pin: AGENTMASH_SURFACE (a plugin's
// or the desktop app's hooks) goes first; then the repository's config.json (npx agentmash init writes "cli"); then
// this machine's sign-in (npx agentmash login writes "cli"); an install that says none sends none; an odd value is
// never sent; and a report that says its own (the git hook's "git") keeps it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as lib from '../lib.mjs';
import { startServer } from './fixtures.mjs';
import { tempDir } from './tmp.mjs';

function repo(committed) {
  const dir = fs.realpathSync(tempDir('agentmash-surface-repo-'));
  if (committed !== undefined) {
    fs.mkdirSync(path.join(dir, '.claude', 'agentmash'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.claude', 'agentmash', 'config.json'), JSON.stringify({ url: 'http://127.0.0.1:1', room: 'mash_x', ...committed }));
  }
  return dir;
}

function withEnv(vars, fn) {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test('the surface is AGENTMASH_SURFACE, else the repository’s config.json, else the sign-in, else none, and never an odd value', () => {
  const cli = repo({ surface: 'cli' });
  withEnv({ AGENTMASH_SURFACE: undefined }, () => {
    assert.equal(lib.reportSurface({ projectDir: cli }), 'cli');
    assert.equal(lib.reportSurface({ projectDir: repo({}) }), null, 'a config from before says none');
    assert.equal(lib.reportSurface({ projectDir: repo() }), null, 'no config at all');
    assert.equal(lib.reportSurface({ projectDir: repo({ surface: 'Plugin:Claude Code' }) }), null, 'an odd one is none');
  });
  withEnv({ AGENTMASH_SURFACE: 'plugin:claude-code' }, () => assert.equal(lib.reportSurface({ projectDir: cli }), 'plugin:claude-code', 'a plugin’s own goes first'));
  withEnv({ AGENTMASH_SURFACE: 'harness' }, () => assert.equal(lib.reportSurface({ projectDir: repo() }), 'harness'));
  withEnv({ AGENTMASH_SURFACE: 'everything' }, () => assert.equal(lib.reportSurface({ projectDir: cli }), 'cli', 'an odd one in the environment is passed over'));
  // a machine signed in with login, its hooks installed globally
  const home = tempDir('agentmash-surface-home-');
  fs.mkdirSync(path.join(home, '.agentmash'), { recursive: true });
  fs.writeFileSync(path.join(home, '.agentmash', 'user.json'), JSON.stringify({ url: 'http://127.0.0.1:1', token: 'amu_x', login: 'bob', surface: 'cli' }));
  withEnv({ AGENTMASH_SURFACE: undefined, AGENTMASH_HOME: home }, () => {
    assert.equal(lib.reportSurface({ projectDir: repo(), global: true, user: 'amu_x' }), 'cli');
    assert.equal(lib.reportSurface({ projectDir: repo(), global: true, user: '' }), null, 'no sign-in, none');
  });
});

test('every report carries it, and one that says its own keeps it', async () => {
  const server = await startServer();
  try {
    const dir = repo({ surface: 'cli' });
    const config = { url: `http://127.0.0.1:${server.port}`, room: 'mash_aaaaaaaaaaaaaaaaaaaaaa', projectDir: dir, reportTimeoutMs: 2000 };
    await withEnv({ AGENTMASH_SURFACE: undefined }, async () => {
      await lib.reportEvent(config, { developer: 'bob', session_id: 's-1', event_type: 'prompt' }, { project: dir });
      await lib.reportEvent(config, { developer: 'bob', session_id: 's-1', event_type: 'session_end', surface: 'git' }, { project: dir });
    });
    const sent = server.requests.filter((r) => r.path === '/events').map((r) => r.body.surface);
    assert.deepEqual(sent, ['cli', 'git']);
  } finally {
    await server.close();
  }
});
