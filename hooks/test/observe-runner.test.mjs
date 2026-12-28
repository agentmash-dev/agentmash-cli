// What observe.mjs lends a worker of any kind: a lock that keeps it to one
// process a machine, and one run of a model's command, with what came of it
// read (takeLock, startRun, readRun). The observe worker's own use of them is
// observe-worker.test.mjs's and observe_hold.test.mjs's; here is what a second
// worker, with a folder and a command of its own, may count on.
//
// No test starts the real `claude`: the command is a few lines of node.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import * as observe from '../observe.mjs';
import { HOOKS_DIR, baseEnv, within } from './fixtures.mjs';
import { tempDir } from './tmp.mjs';

const posix = { skip: process.platform === 'win32' ? 'the workers are not built for Windows yet' : false };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(what, check, ms = within(5000)) {
  const until = Date.now() + ms;
  for (;;) {
    const got = check();
    if (got) return got;
    if (Date.now() > until) assert.fail(`waited ${ms} ms for ${what}`);
    await sleep(10);
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** A lock in a folder nobody made yet, as a worker's first run on a machine finds it. */
const freshLock = () => path.join(tempDir('runner-lock-'), 'meetings', 'worker.lock');

function heldBy(lock, pid) {
  fs.mkdirSync(lock, { recursive: true });
  if (pid !== null) fs.writeFileSync(path.join(lock, 'pid'), String(pid));
}

/** A pid nothing has any more. */
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;

/** Another process that is there until the test ends. */
function somebody(t) {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  t.after(() => child.kill('SIGKILL'));
  return child;
}

/** A command that runs `code`, as [program, ...arguments]. */
const node = (code) => [process.execPath, '-e', code];

/** Prints, as JSON, what a run was given: its folder and what is in it, its arguments, its environment and its stdin. */
const TELLS = node(`
  let stdin = '';
  process.stdin.on('data', (d) => (stdin += d)).on('end', () => {
    console.log(JSON.stringify({ cwd: process.cwd(), held: require('fs').readdirSync('.'), argv: process.argv.slice(1), stdin,
      env: { disable: process.env.AGENTMASH_DISABLE, project: process.env.CLAUDE_PROJECT_DIR, own: process.env.RUNNER_TEST } }));
  });
`);

// ── the lock ────────────────────────────────────────────────────────────────

test('a lock is taken in the folder it is given, names this process, and is gone when it is released', () => {
  const lock = freshLock();
  assert.equal(observe.holdsLock(lock), false);
  assert.equal(observe.lockHolder(lock), null, 'nobody holds a lock that is not there');

  assert.equal(observe.takeLock(lock), true);
  assert.equal(fs.readFileSync(path.join(lock, 'pid'), 'utf8'), String(process.pid));
  assert.equal(observe.holdsLock(lock), true);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(lock).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.dirname(lock)).mode & 0o777, 0o700, 'and so is the folder it had to make');
    assert.equal(fs.statSync(path.join(lock, 'pid')).mode & 0o777, 0o600);
  }

  observe.releaseLock(lock);
  assert.equal(fs.existsSync(lock), false);
  assert.equal(observe.holdsLock(lock), false);
});

test('two locks are two: a worker that holds its own is in nobody else\'s way', () => {
  const [one, other] = [freshLock(), freshLock()];
  assert.equal(observe.takeLock(one), true);
  assert.equal(observe.holdsLock(other), false);
  assert.equal(observe.takeLock(other), true);
  observe.releaseLock(one);
  assert.equal(observe.holdsLock(other), true, 'and releasing one leaves the other');
  observe.releaseLock(other);
});

test('a lock a live process holds is refused, and is not this process\'s to release', posix, (t) => {
  const lock = freshLock();
  const holder = somebody(t);
  heldBy(lock, holder.pid);
  assert.equal(observe.takeLock(lock), false);
  assert.equal(observe.lockHolder(lock), holder.pid);
  observe.releaseLock(lock);
  assert.equal(fs.readFileSync(path.join(lock, 'pid'), 'utf8'), String(holder.pid), 'left as it was');
});

test('a lock whose process died is taken over and leaves nothing behind', posix, () => {
  const lock = freshLock();
  heldBy(lock, deadPid());
  assert.equal(observe.lockHolder(lock), null, 'a dead process holds nothing');
  assert.equal(observe.takeLock(lock), true);
  assert.deepEqual(fs.readdirSync(path.dirname(lock)), ['worker.lock']);
  observe.releaseLock(lock);
});

test('a lock with no pid in it yet is somebody taking it, for five seconds', posix, () => {
  const lock = freshLock();
  heldBy(lock, null);
  assert.equal(observe.takeLock(lock), false);
  const before = new Date(Date.now() - 6000);
  fs.utimesSync(lock, before, before);
  assert.equal(observe.takeLock(lock), true, 'after that it is one that died there');
  observe.releaseLock(lock);
});

test('of several processes that find the same dead lock at once, one gets it, every time', posix, async (t) => {
  // Thirty dead locks, and four processes that reach for each at the same moment of the clock. Taken by moving the
  // dead lock aside, about every second one ended with two holders, each told it was the only one.
  const rounds = 30;
  const root = tempDir('runner-race-');
  const gone = deadPid();
  const lockOf = (round) => path.join(root, String(round), 'worker.lock');
  for (let round = 0; round < rounds; round++) heldBy(lockOf(round), gone);
  const code = `
    import { takeLock } from ${JSON.stringify(pathToFileURL(path.join(HOOKS_DIR, 'observe.mjs')).href)};
    const [at, ...locks] = process.argv.slice(1);
    const said = locks.map((lock, round) => {
      while (Date.now() < Number(at) + round * 20);
      try {
        return takeLock(lock) ? 'mine' : 'taken';
      } catch (err) {
        return err.code;
      }
    });
    process.stdout.write(JSON.stringify({ pid: process.pid, said }) + '\\n');
    setInterval(() => {}, 1000); // a holder stays alive until every other one has said what it got
  `;
  const at = Date.now() + within(1000);
  const children = Array.from({ length: 4 }, () => spawn(process.execPath, ['--input-type=module', '-e', code, String(at), ...Array.from({ length: rounds }, (_, round) => lockOf(round))], { env: baseEnv, stdio: ['ignore', 'pipe', 'inherit'] }));
  t.after(() => children.forEach((child) => child.kill('SIGKILL')));
  const all = await Promise.all(
    children.map((child) => new Promise((resolve, reject) => {
      let out = '';
      child.on('error', reject);
      child.on('close', () => reject(new Error(`gone before it said anything: ${out}`)));
      child.stdout.on('data', (d) => {
        out += d;
        if (out.endsWith('\n')) resolve(JSON.parse(out));
      });
    }))
  );
  for (let round = 0; round < rounds; round++) {
    const got = all.map(({ said }) => said[round]).sort();
    assert.deepEqual(got, ['mine', 'taken', 'taken', 'taken'], `lock ${round}`);
    const winner = all.find(({ said }) => said[round] === 'mine').pid;
    assert.equal(observe.lockHolder(lockOf(round)), winner, 'and it is the one the lock names');
    assert.deepEqual(fs.readdirSync(path.dirname(lockOf(round))), ['worker.lock']);
    assert.deepEqual(fs.readdirSync(lockOf(round)), ['pid'], 'nothing of the taking is left');
  }
});

test('a process that died while it was taking a dead lock over does not keep it for good', posix, () => {
  const lock = freshLock();
  const gone = deadPid();
  heldBy(lock, gone);
  const claim = path.join(lock, `over-${gone}`);
  fs.mkdirSync(claim);
  assert.equal(observe.takeLock(lock), false, 'somebody is at it');
  const before = new Date(Date.now() - 6000);
  fs.utimesSync(claim, before, before);
  assert.equal(observe.takeLock(lock), true, 'nobody is, five seconds on');
  assert.deepEqual(fs.readdirSync(lock), ['pid']);
  observe.releaseLock(lock);
});

// ── one run ─────────────────────────────────────────────────────────────────

test('a run gets its text on stdin alone, in an empty folder of its own away from the home and any repository, with agentmash switched off', posix, async (t) => {
  const saved = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = '/somewhere/a/session/works';
  t.after(() => (saved === undefined ? delete process.env.CLAUDE_PROJECT_DIR : (process.env.CLAUDE_PROJECT_DIR = saved)));

  const text = 'the note: we ship on Friday\n';
  // a caller cannot switch agentmash back on in it by mistake
  const run = observe.startRun([...TELLS, '--', 'an argument'], text, { env: { RUNNER_TEST: 'yes', AGENTMASH_DISABLE: '0' }, limitMs: within(5000) });
  const result = await run.done;
  assert.deepEqual([result.code, result.signal, result.stderr, result.timedOut], [0, null, '', false]);
  const saw = JSON.parse(result.stdout);
  assert.deepEqual(saw.held, [], 'nothing in it');
  assert.equal(saw.stdin, text);
  assert.ok(!saw.argv.some((arg) => arg.includes('Friday')), 'a process list shows arguments to everybody on the machine');
  assert.deepEqual(saw.env, { disable: '1', own: 'yes' });
  assert.equal(observe.findTop(saw.cwd), null);
  assert.ok(path.relative(fs.realpathSync(os.homedir()), saw.cwd).startsWith('..'));
  assert.equal(fs.existsSync(saw.cwd), false, 'the folder goes with the run');
});

test('a run past its time is killed with what it started, and says so', posix, async () => {
  const pids = path.join(tempDir('runner-pids-'), 'pids');
  const code = `
    const child = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
    require('fs').writeFileSync(${JSON.stringify(pids)}, process.pid + ' ' + child.pid);
    process.stdout.write('half an ans');
    setInterval(() => {}, 1000);
  `;
  const limitMs = within(1500);
  const result = await observe.startRun(node(code), 'x', { limitMs }).done;
  assert.equal(result.timedOut, true);
  assert.equal(result.stdout, 'half an ans');
  const [own, started] = fs.readFileSync(pids, 'utf8').split(' ').map(Number);
  await waitFor('both to be gone', () => !alive(own) && !alive(started));
  assert.deepEqual(observe.readRun(result), { bad: `no answer in ${Math.round(limitMs / 100) / 10} s` });
});

test('stop ends a run at once and takes its folder, may be called twice, and does nothing to a run that is over', posix, async () => {
  const code = "require('fs').writeSync(1, JSON.stringify({ pid: process.pid, cwd: process.cwd() })); setInterval(() => {}, 1000);";
  const said = path.join(tempDir('runner-stop-'), 'said');
  const run = observe.startRun(node(code.replace('writeSync(1, ', `writeFileSync(${JSON.stringify(said)}, `)), '', { limitMs: within(20_000) });
  const saw = await waitFor('the run to start', () => {
    try {
      return JSON.parse(fs.readFileSync(said, 'utf8'));
    } catch {
      return null;
    }
  });
  run.stop();
  assert.equal(fs.existsSync(saw.cwd), false, 'the folder is gone as stop returns: a worker calls it on its way out');
  run.stop();
  const result = await run.done;
  assert.deepEqual([result.code, result.signal, result.timedOut], [null, 'SIGKILL', false]);
  assert.equal(alive(saw.pid), false);
  run.stop();
});

test('two runs at once know nothing of each other', posix, async () => {
  const waits = observe.startRun(node('setTimeout(() => console.log("first"), 300)'), '', { limitMs: within(5000) });
  const other = observe.startRun(node('setInterval(() => {}, 1000)'), '', { limitMs: within(20_000) });
  other.stop();
  assert.equal((await other.done).signal, 'SIGKILL');
  assert.equal((await waits.done).stdout, 'first\n', 'the one that was not stopped went on');
});

test('a command that is not there is no run, and does not reject', posix, async () => {
  const gone = path.join(tempDir('runner-gone-'), 'no-such-claude');
  const result = await observe.startRun([gone, '-p'], 'x', { limitMs: within(5000) }).done;
  assert.match(result.unstarted, /no-such-claude could not be started: ENOENT/);
  assert.deepEqual(observe.readRun(result), { hold: result.unstarted, unstarted: true });
});

// ── what a run came to ──────────────────────────────────────────────────────

const printed = (more) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '', api_error_status: null, ...more });
const ran = (more) => ({ code: 0, signal: null, stdout: '', stderr: '', timedOut: false, limitMs: 60_000, ...more });

test('readRun tells an answer from a limit, a refused sign-in, a model that is not there and a reply that cannot be used', () => {
  const answer = observe.readRun(ran({ stdout: printed({ structured_output: { items: [] }, result: 'the rate limit lives in src/limit.ts' }) }));
  assert.deepEqual(answer.out.structured_output, { items: [] }, 'words about a limit in a good answer are no limit');
  assert.match(observe.readRun(ran({ code: 1, stderr: 'Claude AI usage limit reached|1' })).hold, /^usage or rate limit: /);
  assert.deepEqual(
    (({ failed, access, model }) => ({ failed, access, model }))(observe.readRun(ran({ code: 1, stderr: 'Please run /login' }))),
    { failed: 'the observer exited with 1: Please run /login', access: true, model: false }
  );
  const noModel = "There's an issue with the selected model (claude-haiku-5-5). It may not exist or you may not have access to it.";
  assert.equal(observe.readRun(ran({ code: 1, stderr: noModel }), { asked: 'claude-haiku-5-5' }).model, true);
  assert.equal(observe.readRun(ran({ stdout: 'Done!' })).bad, "the observer's output is not JSON: Done!");
});

test('readRun names whose run it was, so a second worker\'s log does not speak of the observer', () => {
  const who = 'the reader';
  assert.equal(observe.readRun(ran({ code: 3, stderr: 'boom' }), { who }).failed, 'the reader exited with 3: boom');
  assert.equal(observe.readRun(ran({ stdout: 'Done!' }), { who }).bad, "the reader's output is not JSON: Done!");
  assert.equal(observe.readRun(ran({ stdout: printed({ is_error: true, result: 'Execution error' }) }), { who }).bad.trim(), 'the reader answered with an error: Execution error');
});

test('usageOf reads what a run cost, and nothing where the reply says nothing', () => {
  const cli = { usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 2 }, total_cost_usd: 0.5, modelUsage: { 'claude-haiku-5-5': {} } };
  assert.deepEqual(observe.usageOf(cli), { tokens_in: 10, tokens_out: 5, cache_read: 2, cache_write: 0, cost_usd: 0.5, model: 'claude-haiku-5-5' });
  assert.deepEqual(observe.usageOf(null), { tokens_in: 0, tokens_out: 0, cache_read: 0, cache_write: 0, cost_usd: 0, model: null });
});

// ── the worker, half way through an update ──────────────────────────────────

test('a worker beside an observe.mjs from before it held the lock leaves at once, and what is spooled waits for the next one', posix, async () => {
  const dir = fs.realpathSync(tempDir('observe-runner-old-'));
  for (const name of ['observe_worker.mjs', 'observe_sync.mjs', 'lib.mjs']) fs.copyFileSync(path.join(HOOKS_DIR, name), path.join(dir, name));
  fs.copyFileSync(path.join(HOOKS_DIR, 'observe.mjs'), path.join(dir, 'observe_today.mjs'));
  const added = ['takeLock', 'holdsLock', 'releaseLock', 'lockHolder', 'emptyFolder', 'startRun', 'readRun', 'usageOf'];
  for (const name of added) assert.ok(name in observe, `observe.mjs exports ${name}`);
  fs.writeFileSync(path.join(dir, 'observe.mjs'), ["export * from './observe_today.mjs';", ...added.map((name) => `export const ${name} = undefined;`), ''].join('\n'));

  const home = fs.realpathSync(tempDir('observe-runner-home-'));
  const saved = process.env.AGENTMASH_HOME;
  process.env.AGENTMASH_HOME = home;
  try {
    observe.writeConfig({ enabled: true });
    observe.writeSpool(observe.spoolEvent('stop', { session_id: 's1', cwd: home, last_assistant_message: 'done' }));
    const result = spawnSync(process.execPath, [path.join(dir, 'observe_worker.mjs')], { env: { ...baseEnv, AGENTMASH_HOME: home, AGENTMASH_OBSERVER_CMD: JSON.stringify(node('')) }, encoding: 'utf8', timeout: within(20_000) });
    assert.deepEqual([result.status, result.stdout, result.stderr], [0, '', '']);
    assert.equal(observe.readSpool().length, 1);
    assert.equal(fs.existsSync(path.join(observe.observePaths().dir, 'worker.log')), false, 'and it is no error to write down');
  } finally {
    if (saved === undefined) delete process.env.AGENTMASH_HOME;
    else process.env.AGENTMASH_HOME = saved;
  }
});
