// The run wrapped tells agentmash.dev when a story is made (wrapped/ping.mjs):
// {v, id, version, agents} and nothing else, a random id kept on the machine,
// off with AGENTMASH_TELEMETRY=0 or DO_NOT_TRACK=1, and never for --sample.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { idFile, machineId, sendRun, telemetryOff } from '../wrapped/ping.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(HERE, '..', 'agentmash.mjs');
const FIXTURE_HOME = path.join(HERE, 'fixtures', 'wrapped', 'home');
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

test('off with AGENTMASH_TELEMETRY=0 or DO_NOT_TRACK=1, on otherwise', () => {
  assert.equal(telemetryOff({}), false);
  assert.equal(telemetryOff({ AGENTMASH_TELEMETRY: '0' }), true);
  assert.equal(telemetryOff({ AGENTMASH_TELEMETRY: '1' }), false);
  assert.equal(telemetryOff({ DO_NOT_TRACK: '1' }), true);
  assert.equal(telemetryOff({ DO_NOT_TRACK: 'true' }), true);
  assert.equal(telemetryOff({ DO_NOT_TRACK: '0' }), false);
});

test('the id is random, made once and kept in ~/.agentmash/wrapped/id for the owner only', () => {
  const env = { home: tmp('wrapped-ping-home-'), vars: {} };
  const id = machineId(env);
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.equal(machineId(env), id, 'the same machine, the same id');
  assert.equal(idFile(env), path.join(env.home, '.agentmash', 'wrapped', 'id'));
  if (process.platform !== 'win32') assert.equal(fs.statSync(idFile(env)).mode & 0o777, 0o600);
  assert.notEqual(machineId({ home: tmp('wrapped-ping-home-'), vars: {} }), id, 'another machine, another id');
});

test('the request: one POST with v, id, version and agents, nothing else; false when off or refused', async () => {
  const env = { home: tmp('wrapped-ping-home-'), vars: {} };
  const calls = [];
  const fake = (status) => async (url, init) => {
    calls.push({ url, init });
    return new Response(null, { status });
  };
  assert.equal(await sendRun({ env, server: 'https://agentmash.dev/', version: '0.20.7', agents: 3, fetchImpl: fake(204) }), true);
  assert.equal(calls[0].url, 'https://agentmash.dev/api/wrapped/run');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.redirect, 'manual');
  assert.deepEqual(JSON.parse(calls[0].init.body), { v: 1, id: machineId(env), version: '0.20.7', agents: 3 });
  assert.equal(await sendRun({ env, server: 'https://agentmash.dev', version: '0.20.7', agents: 99, fetchImpl: fake(429) }), false);
  assert.equal(JSON.parse(calls[1].init.body).agents, 20, 'agents held to what the server takes');

  const before = calls.length;
  assert.equal(await sendRun({ env: { ...env, vars: { AGENTMASH_TELEMETRY: '0' } }, server: 'x', version: '0.20.7', agents: 1, fetchImpl: fake(204) }), false);
  assert.equal(await sendRun({ env, server: 'x', version: 'unknown', agents: 1, fetchImpl: fake(204) }), false);
  assert.equal(calls.length, before, 'nothing sent when off or without a version');
  const broken = async () => {
    throw new Error('offline');
  };
  assert.equal(await sendRun({ env, server: 'x', version: '0.20.7', agents: 1, fetchImpl: broken }), false, 'never throws');
});

/** A server that keeps what POST /api/wrapped/run gets. */
async function listen() {
  const got = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      got.push({ method: req.method, url: req.url, body });
      res.statusCode = 204;
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { got, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

function run(args, vars) {
  const env = { ...process.env, HOME: FIXTURE_HOME, USERPROFILE: FIXTURE_HOME, NO_COLOR: '1', ...vars };
  for (const k of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'XDG_CONFIG_HOME', 'AGENTMASH_TELEMETRY', 'DO_NOT_TRACK']) if (!(k in vars)) delete env[k];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BIN, 'wrapped', ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (c) => (out += c));
    child.stderr.on('data', (c) => (out += c));
    child.on('close', (code) => resolve({ code, out }));
  });
}

test('a story made: one run told to the server, the same id each time; --sample and AGENTMASH_TELEMETRY=0 tell nothing', async () => {
  const server = await listen();
  const home = tmp('wrapped-ping-am-');
  const out = tmp('wrapped-ping-out-');
  const vars = { AGENTMASH_HOME: home, AGENTMASH_SERVER: server.url };
  try {
    const args = ['--yes', '--no-open', '--no-words', '--since', '2026-01-01', '--out', out];
    assert.equal((await run(args, vars)).code, 0);
    assert.equal((await run(args, vars)).code, 0);
    assert.equal(server.got.length, 2);
    const id = fs.readFileSync(path.join(home, '.agentmash', 'wrapped', 'id'), 'utf8').trim();
    const version = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'package.json'), 'utf8')).version;
    for (const g of server.got) {
      assert.equal(g.method, 'POST');
      assert.equal(g.url, '/api/wrapped/run');
      const body = JSON.parse(g.body);
      assert.deepEqual(Object.keys(body).sort(), ['agents', 'id', 'v', 'version']);
      assert.deepEqual({ ...body, agents: 0 }, { v: 1, id, version, agents: 0 });
      assert.ok(body.agents >= 1, 'the fixture has agents');
    }
    assert.equal((await run(args, { ...vars, AGENTMASH_TELEMETRY: '0' })).code, 0);
    assert.equal((await run(args, { ...vars, DO_NOT_TRACK: '1' })).code, 0);
    assert.equal((await run(['--sample', '--yes', '--no-open', '--out', out], vars)).code, 0);
    assert.equal(server.got.length, 2, 'nothing more');
  } finally {
    await server.close();
  }
});
