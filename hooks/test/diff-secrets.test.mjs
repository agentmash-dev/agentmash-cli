// A room that streams diffs gets the text an edit changed. That text is
// whatever the agent had in front of it: a key in a config, a password in a
// connection string, a value out of the repository's .env. So each side has
// its secrets masked before it leaves the machine, the machine's own by their
// value and the rest by their shape, line by line and at the cut too. And a
// file that holds secrets by what it is (.env, a private key, credentials) is
// never reported at all, by name or by text, gitignored or not, in a
// repository or not. The secrets here are put together from parts, so no
// scanner reads one as a key.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { KEY, baseEnv, runHook, session, startServer } from './fixtures.mjs';
import * as lib from '../lib.mjs';
import { tempDir } from './tmp.mjs';

const EMPTY_GITCONFIG = path.join(tempDir('agentmash-diffsecrets-git-'), 'gitconfig');
fs.writeFileSync(EMPTY_GITCONFIG, '');
const gitEnv = { GIT_CONFIG_GLOBAL: EMPTY_GITCONFIG, GIT_CONFIG_NOSYSTEM: '1' };
Object.assign(process.env, gitEnv);

const GITHUB = ['ghp', '_', 'Gh7'.repeat(12)].join('');
const STRIPE = ['sk', '_live_', 'Zx8'.repeat(10)].join('');
// a value in no known shape, and not random enough to be masked as a run: only the .env says it is a secret
const OWN = ['plum', '-tree-', '42-', 'orchard'].join('');

function writeFile(dir, rel, content) {
  const target = path.join(dir, ...rel.split('/'));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  return target;
}

/** A committed repository whose .gitignore ignores nothing a secret file is called. */
function repository() {
  const dir = fs.realpathSync(tempDir('agentmash-diffsecrets-repo-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, env: { ...baseEnv, ...gitEnv }, stdio: 'ignore' });
  git('init', '-q');
  git('config', 'user.email', 'bob@example.com');
  git('config', 'user.name', 'bob');
  git('config', 'core.autocrlf', 'false');
  writeFile(dir, 'src/config.ts', 'export const config = {};\n');
  writeFile(dir, '.gitignore', 'node_modules/\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  return { dir, git };
}

function env(repo, port) {
  return {
    AGENTMASH_HOME: tempDir('agentmash-diffsecrets-home-'),
    AGENTMASH_URL: `http://127.0.0.1:${port}`,
    AGENTMASH_ROOM: KEY,
    AGENTMASH_DEV: 'bob',
    CLAUDE_PROJECT_DIR: repo,
    ...gitEnv,
  };
}

const edit = (repo, sessionId, event, rel, before, after) => ({
  session_id: sessionId,
  cwd: repo,
  hook_event_name: event,
  tool_name: 'Edit',
  tool_input: { file_path: path.join(repo, ...rel.split('/')), old_string: before, new_string: after },
});

const write = (repo, sessionId, event, rel, content) => ({
  session_id: sessionId,
  cwd: repo,
  hook_event_name: event,
  tool_name: 'Write',
  tool_input: { file_path: path.join(repo, ...rel.split('/')), content },
});

const events = (room) => room.requests.filter((r) => r.path === '/events').map((r) => r.body);
const checked = (room) => room.requests.filter((r) => r.path === '/check').map((r) => r.query.file_path);

test('each side of a diff has its secrets masked on every line, and the code around them stays', () => {
  const before = ['const stripe = new Stripe(process.env.STRIPE_KEY);', 'const url = "postgres://app:s3cr3tpw@db:5432/app";'].join('\n');
  const after = [`const stripe = new Stripe('${STRIPE}');`, `const gh = "${GITHUB}";`, 'const API_SECRET = "abcd1234efgh";', 'export default stripe;'].join('\n');
  const diff = lib.diffForEdit('Edit', { file_path: 'a.ts', old_string: before, new_string: after });
  assert.equal(diff.before, ['const stripe = new Stripe(process.env.STRIPE_KEY);', 'const url = "postgres://app:[hidden]@db:5432/app";'].join('\n'));
  assert.equal(diff.after, ["const stripe = new Stripe('[hidden]');", 'const gh = "[hidden]";', 'const API_SECRET = "[hidden]";', 'export default stripe;'].join('\n'));
  assert.equal(diff.truncated, false);

  const written = lib.diffForEdit('Write', { file_path: 'b.ts', content: `a\nb ${GITHUB}\nc` });
  assert.equal(written.after, 'a\nb [hidden]\nc');
  const multi = lib.diffForEdit('MultiEdit', { file_path: 'c.ts', edits: [{ old_string: 'x', new_string: STRIPE }, { old_string: 'y', new_string: 'z' }] });
  assert.equal(multi.after, '[hidden]');
});

test("a diff has this machine's own secrets masked by their value, whatever their shape", () => {
  const { dir } = repository();
  writeFile(dir, '.env.local', `ORCHARD_TOKEN=${OWN}\n`);
  lib.ownSecretsIn(dir);
  const diff = lib.diffForEdit('Edit', { file_path: 'a.ts', old_string: 'token: process.env.ORCHARD_TOKEN', new_string: `token: '${OWN}'` });
  assert.equal(diff.before, 'token: process.env.ORCHARD_TOKEN');
  assert.equal(diff.after, "token: '[hidden]'");
});

test('a key where a diff is cut is masked whole, not sent as a piece of itself', () => {
  for (const offset of [5, 15, 30]) {
    const content = 'x '.repeat((lib.DIFF_CHARS - offset) / 2) + GITHUB + ' tail';
    const diff = lib.diffForEdit('Write', { file_path: 'a.ts', content });
    assert.ok(diff.after.length <= lib.DIFF_CHARS, `${offset}: within the bound`);
    assert.ok(!diff.after.includes('ghp_'), `${offset}: no piece of the key`);
    assert.ok(!diff.after.includes('Gh7'), `${offset}: no piece of the key`);
  }
  // a side far past the bound: what stood where it was first cut is dropped, and a key
  // that a long masked one before it would pull inside the bound is not sent as a piece
  const jwt = ['eyJ', 'a'.repeat(600), '.', 'b'.repeat(20), '.', 'c'.repeat(20)].join('');
  const long = 'x '.repeat(1800) + jwt + ' ' + 'y '.repeat(200) + GITHUB + 'z'.repeat(5000);
  const diff = lib.diffForEdit('Write', { file_path: 'a.ts', content: long });
  assert.ok(!diff.after.includes('Gh7') && !diff.after.includes('ghp_'), 'no piece of the key');
  assert.ok(diff.after.includes('[hidden]'));
});

test('a file that holds secrets by what it is is known by its name, and an ordinary one is not', () => {
  const secret = [
    '.env', '.env.local', '.env.production.local', '.env.example', '.envrc', 'apps/web/.env',
    'certs/server.pem', 'tls/private.key', 'id_rsa', 'id_ed25519.pub', 'deploy/id_ecdsa',
    'credentials', 'credentials.json', 'config/credentials.yml.enc', '.aws/credentials', '.aws/config',
    '.npmrc', '.netrc', '_netrc', '.pypirc', '.pgpass', '.git-credentials',
    'secrets.yml', 'config/secrets.json', 'keystore.p12', 'android/app/release.jks', 'cert.pfx',
    'infra/terraform.tfstate', 'infra/terraform.tfstate.backup', 'gcp/service-account-prod.json',
    '.ssh/config', '.git/config', 'sub/.git/hooks/post-commit',
  ];
  const ordinary = [
    'src/config.ts', 'src/env.ts', 'src/environment.ts', 'docs/env.md', 'src/secret-santa.ts', 'src/keys.ts',
    'src/keyboard.ts', 'README.md', 'src/credential-form.tsx', 'src/auth/token.ts', '.github/workflows/ci.yml',
    '.gitignore', '.gitattributes', 'docker-compose.yml', 'src/monkey.ts', 'package.json', 'src/pem.ts',
    'src/secrets.ts', 'app/credentials.py', 'lib/secrets/index.js', 'src/credentials.service.ts',
  ];
  for (const rel of secret) assert.equal(lib.secretFile(rel), true, rel);
  for (const rel of ordinary) assert.equal(lib.secretFile(rel), false, rel);
});

test('an edit to a .env, a key or a credentials file git does not ignore is neither asked about nor reported, by name or by text', async () => {
  const room = await startServer({ holders: [], streamDiffs: true });
  const { dir } = repository();
  try {
    const sessionId = session();
    for (const rel of ['.env', '.env.example', 'certs/server.pem', '.npmrc', 'config/credentials.json', 'secrets.yml']) {
      writeFile(dir, rel, 'x\n');
      const pre = await runHook('pre_tool_use.mjs', write(dir, sessionId, 'PreToolUse', rel, `TOKEN=${OWN}\n`), env(dir, room.port));
      const post = await runHook('post_tool_use.mjs', write(dir, sessionId, 'PostToolUse', rel, `TOKEN=${OWN}\n`), env(dir, room.port));
      assert.deepEqual([pre.code, pre.stdout, post.code, post.stdout, post.stderr], [0, '', 0, '', ''], rel);
    }
    assert.deepEqual(checked(room), []);
    assert.deepEqual(events(room), []);

    // an ordinary file is still asked about and reported, its text masked
    const rel = 'src/config.ts';
    const call = (event) => edit(dir, sessionId, event, rel, 'export const config = {};', `export const config = { stripe: '${STRIPE}' };`);
    await runHook('pre_tool_use.mjs', call('PreToolUse'), env(dir, room.port));
    await runHook('post_tool_use.mjs', call('PostToolUse'), env(dir, room.port));
    assert.deepEqual(checked(room), [rel]);
    const [event] = events(room);
    assert.equal(event.file_path, rel);
    assert.equal(event.diff.after, "export const config = { stripe: '[hidden]' };");
    assert.ok(!JSON.stringify(room.requests).includes(STRIPE.slice(8)), 'no piece of the key went anywhere');
  } finally {
    await room.close();
  }
});

test('in a folder that is no repository, a .env is still not reported, and an ordinary file is', async () => {
  const room = await startServer({ holders: [], streamDiffs: true });
  const dir = fs.realpathSync(tempDir('agentmash-diffsecrets-norepo-'));
  try {
    const sessionId = session();
    for (const rel of ['.env', 'src/app.ts']) {
      writeFile(dir, rel, 'x\n');
      await runHook('pre_tool_use.mjs', write(dir, sessionId, 'PreToolUse', rel, `KEY=${GITHUB}\n`), env(dir, room.port));
      await runHook('post_tool_use.mjs', write(dir, sessionId, 'PostToolUse', rel, `KEY=${GITHUB}\n`), env(dir, room.port));
    }
    assert.deepEqual(events(room).map((e) => e.file_path), ['src/app.ts']);
    assert.ok(!JSON.stringify(room.requests).includes(GITHUB), 'and its key masked');
  } finally {
    await room.close();
  }
});

test('the look at the working tree leaves out a .env or a key git does not ignore, tracked or not', async () => {
  const { dir, git } = repository();
  writeFile(dir, '.env', 'A=1\n');
  git('add', '-f', '.env');
  git('commit', '-q', '-m', 'oops');
  const sessionId = session();
  const first = await lib.worktreeLook(sessionId, dir);
  assert.ok(first);
  writeFile(dir, '.env', 'A=2\n');
  writeFile(dir, 'id_rsa', 'x\n');
  writeFile(dir, 'src/new.ts', 'export const n = 1;\n');
  writeFile(dir, 'src/config.ts', 'export const config = { a: 1 };\n');
  const look = await lib.worktreeLook(sessionId, dir);
  assert.deepEqual([...look.changed].sort(), ['src/config.ts', 'src/new.ts']);
  assert.deepEqual(look.uncommitted, ['src/config.ts']);
});

test('a report made some other way has its free text masked before it is sent', async () => {
  const room = await startServer({ holders: [] });
  try {
    const config = { url: `http://127.0.0.1:${room.port}`, room: KEY, reportTimeoutMs: 2000 };
    await lib.reportEvent(config, {
      developer: 'bob',
      session_id: session(),
      event_type: 'edit',
      file_path: 'src/a.ts',
      change_summary: `set ${STRIPE}`,
      diff: { before: null, after: `k = "${GITHUB}"`, truncated: false, edits: 1 },
    });
    const [event] = events(room);
    assert.equal(event.change_summary, 'set [hidden]');
    assert.equal(event.diff.after, 'k = "[hidden]"');
  } finally {
    await room.close();
  }
});
