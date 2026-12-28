// A secret pasted into a prompt, or written into a commit subject, stays on
// this machine: what goes to the room as the task hint has it masked as
// [hidden]. One list does it (SECRET_PATTERNS in lib.mjs), the lobby app's
// own and what it missed, and every pattern on it is held to an example here.
// The examples are put together from parts, so no scanner reads one as a key.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as lib from '../lib.mjs';
import { eventsOf, machine, runHook, session, startServer, timed } from './fixtures.mjs';
import { KEPT_LINES, MASKED_LINES } from './secret-lines.mjs';
import { tempDir } from './tmp.mjs';

// a home of its own, for what lib.mjs keeps there, and git with no config but the repository's
process.env.AGENTMASH_HOME = tempDir('agentmash-secrets-home-');
const EMPTY_GITCONFIG = path.join(process.env.AGENTMASH_HOME, 'gitconfig');
fs.writeFileSync(EMPTY_GITCONFIG, '');
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: EMPTY_GITCONFIG, GIT_CONFIG_NOSYSTEM: '1' };

const { SECRET_PATTERNS, redactSecrets } = lib;

/** One made-up secret of each kind the list masks. */
const SECRETS = {
  'an OpenAI or Anthropic key': ['sk', '-proj-', 'A1b2C3d4E5f6G7h8I9j0'].join(''),
  'a GitHub token': ['ghp', '_', 'A'.repeat(36)].join(''),
  'a GitHub fine-grained token': ['github', '_pat_', '11ABCDEFG0', 'x'.repeat(30)].join(''),
  "an agentmash machine's sign-in": ['amu', '_', 'machinetokenmachinetokenxx'].join(''),
  'an agentmash room key': ['mash', '_', 'roomkeyroomkeyroomkey'].join(''),
  'an AWS access key id': ['AKIA', 'ABCDEFGHIJKLMNOP'].join(''),
  'a Google API key': ['AIza', 'Sy', 'B'.repeat(33)].join(''),
  'a Slack token': ['xoxb', '-', '123456789012-abcdefghij'].join(''),
  'a JWT': ['eyJ', 'hbGciOiJIUzI1NiJ9', '.', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', '.', 'abcdefghijklmnopqrstuv'].join(''),
  'a Stripe live key': ['sk', '_live_', '51H', 'c'.repeat(30)].join(''),
  'a Stripe restricted key': ['rk', '_live_', 'd'.repeat(30)].join(''),
  'a GitLab token': ['glpat', '-', 'abcdefghij0123456789'].join(''),
  'an npm token': ['npm', '_', 'e'.repeat(36)].join(''),
  'a bearer token': ['Bearer ', 'abc.def-ghi_jkl~mno+pqr/stu='].join(''),
  'a password': ['password', '=', 'hunter2hunter2'].join(''),
  'a password said with a colon': ['PASSWORD', ': ', 'correct-horse'].join(''),
  'a PEM private key': ['-----BEGIN ', 'RSA PRIVATE KEY-----\n', 'MIIEowIBAAKCAQEA\nqwerty\n', '-----END RSA PRIVATE KEY-----'].join(''),
  'a PEM certificate': ['-----BEGIN ', 'CERTIFICATE-----\n', 'MIIDdzCCAl+gAwIBAgIE\n', '-----END CERTIFICATE-----'].join(''),
  // the server's, which this list had not
  'a Stripe test key': ['sk', '_test_', 'Zx8'.repeat(8)].join(''),
  'a webhook secret': ['whsec', '_', 'Mn4'.repeat(10)].join(''),
  'an agentmash developer token': ['amt', '_', 'Dt5'.repeat(10)].join(''),
  'an AWS session key id': ['ASIA', 'ABCDEFGHIJKLMNOP'].join(''),
  // and the newer shapes
  'an Anthropic admin key': ['sk', '-ant-admin01-', 'Ad7'.repeat(20)].join(''),
  'an OpenAI service account key': ['sk', '-svcacct-', 'Sv4'.repeat(20)].join(''),
  'a Google OAuth token': ['ya29', '.', 'a0AfH6SMBx'.repeat(6)].join(''),
  'a Google OAuth client secret': ['GOCSPX', '-', 'Gc3'.repeat(10)].join(''),
  'a Hugging Face token': ['hf', '_', 'AbCdEfGhIjKlmnOp'.repeat(2), 'Qr'].join(''),
  'a Replicate token': ['r8', '_', 'Rp5'.repeat(12), 'x'].join(''),
  'a Groq key': ['gsk', '_', 'Gq7'.repeat(17), 'x'].join(''),
  'an xAI key': ['xai', '-', 'Xa1'.repeat(26), 'xy'].join(''),
  'a Twilio API key': ['SK', '0123456789abcdef'.repeat(2)].join(''),
  'a SendGrid key': ['SG', '.', 'Sg8'.repeat(7), 'x', '.', 'Sd9'.repeat(14), 'x'].join(''),
  'a Mailgun key': ['key', '-', 'fedcba9876543210'.repeat(2)].join(''),
  'a DigitalOcean token': ['dop', '_v1_', '0123456789abcdef'.repeat(4)].join(''),
  'a Supabase access token': ['sbp', '_', '0123456789abcdef'.repeat(2), '01234567'].join(''),
  'a Supabase secret key': ['sb', '_secret_', 'Sb4'.repeat(10)].join(''),
  'a Databricks token': ['dapi', '0123456789abcdef'.repeat(2)].join(''),
  'a Shopify token': ['shpat', '_', '0123456789abcdef'.repeat(2)].join(''),
  'a Linear key': ['lin', '_api_', 'Ln5'.repeat(13), 'x'].join(''),
  'a Notion token': ['secret', '_', 'Nt6'.repeat(14), 'x'].join(''),
  'a Doppler token': ['dp', '.pt.', 'Dp7'.repeat(14), 'x'].join(''),
  'a PyPI token': ['pypi', '-AgE', 'IcHlwaS5vcmc', 'Py8'.repeat(20)].join(''),
  'a Discord bot token': ['M', 'TIzNDU2Nzg5'.repeat(2), 'MDE', '.', 'GhIjKl', '.', 'Ds2'.repeat(12), 'xy'].join(''),
  'a Telegram bot token': ['123456789', ':', 'AAH', 'Tg9'.repeat(10), 'xy'].join(''),
};

test('an Azure connection string keeps its names and loses its account key', () => {
  const key = 'Az0+bC1/dE2'.repeat(8);
  assert.equal(
    redactSecrets(`DefaultEndpointsProtocol=https;AccountName=acme;AccountKey=${key}==;EndpointSuffix=core.windows.net`),
    'DefaultEndpointsProtocol=https;AccountName=acme;AccountKey=[hidden];EndpointSuffix=core.windows.net'
  );
});

test("a value under a secret's name loses the value and keeps the name, as the server does", () => {
  assert.equal(redactSecrets('DB_SECRET=abcd1234efgh npm start'), 'DB_SECRET=[hidden] npm start');
  assert.equal(redactSecrets(`set client_secret = 'abcd1234efgh' there`), `set client_secret = '[hidden]' there`);
  assert.equal(redactSecrets('{ "api_key": "abcd1234efgh" }'), '{ "api_key": "[hidden]" }');
  // code and types stay
  assert.equal(redactSecrets('make token: string optional, and token = getAuthToken()'), 'make token: string optional, and token = getAuthToken()');
});

test('a value on the line of its name goes and the name stays, and no line takes the one below it for its value', () => {
  for (const [kind, text, want] of MASKED_LINES) assert.equal(redactSecrets(text), want, kind);
});

test('a type, a reference and a word under such a name stay', () => {
  for (const text of KEPT_LINES) assert.equal(redactSecrets(text), text);
});

test('what this list alone masked before, it masks still: any word after password, and one alone under it', () => {
  assert.equal(redactSecrets('the password: swordfish works'), 'the [hidden] works');
  assert.equal(redactSecrets('the password:\nswordfish\nworks'), 'the [hidden]\nworks');
  assert.equal(redactSecrets('passwd = swordfish'), '[hidden]');
  assert.equal(redactSecrets('password: "correct horse battery 9", said ana'), '[hidden] said ana', 'and all that stands in quotes');
  assert.equal(redactSecrets('password:\n  user: bob'), 'password:\n  user: bob', 'but not the name on the line below');
});

test('names and words that only start like one of the newer shapes stay', () => {
  for (const text of [
    'store it in a key-value store, keyed by key-0123',
    'call hf_hub_download(repo_id) then hf_HubDownloadHelper',
    'clear the r8_cache folder and gsk_config.yaml',
    'npm i xai-sdk, and the xai-grok-client-for-node-and-the-browser package',
    'SKIP_THIS and AC/DC and SK8 boards',
    'read SG.length and SG.items.first',
    'secret_name, secret_access_key and secret_ThisIsAVeryLongCamelCaseNameWithNoDigitsInIt',
    'ntn_config and lin_api_client and dapi_version and sbp_check',
    'dp.st.value and pypi-publish and dop_v1 docs',
    'AccountKey is required, see AccountKey=<your key>',
    'ya29.short and GOCSPX docs',
    'meet at 12:30 or 1700000000:done',
    'com.example.app.Main and Mozilla.Firefox.v1',
  ]) {
    assert.equal(redactSecrets(text), text);
  }
});

test('a long text is read once, not again from each place in it, by every shape', () => {
  const units = ['sk-', 'eyJ-', 'amp_-', 'amt_-', 'hf_a', 'r8_a', 'gsk_', 'SG.a', `M${'a'.repeat(24)}.`, '1234567890:', 'dp.pt.', 'secret_a', 'AccountKey=', 'a.', '_-', 'password-', 'token='];
  for (const unit of units) {
    const text = unit.repeat(Math.ceil(100_000 / unit.length));
    const { ms, limit } = timed(500, () => redactSecrets(text));
    assert.ok(ms < limit, `${JSON.stringify(unit)} x ${text.length / unit.length} took ${Math.round(ms)} ms`);
  }
  // blanks after a name that waits for its value
  for (const name of ['otp', 'code is', 'login code:', 'password', 'password:', 'token =', '"token":', 'Bearer', 'AccountKey=', 'token: &a']) {
    for (const blank of [' ', '\n', '\t', '\r\n', '\n- ']) {
      const text = `${name}${blank.repeat(100_000 / blank.length)}(`;
      const { ms, limit } = timed(500, () => redactSecrets(text));
      assert.ok(ms < limit, `${name} and ${JSON.stringify(blank)} took ${Math.round(ms)} ms`);
    }
  }
});

test('each kind of secret is masked where it stands, and the words around it stay', () => {
  for (const [kind, secret] of Object.entries(SECRETS)) {
    assert.equal(redactSecrets(`deploy with ${secret} please`), 'deploy with [hidden] please', kind);
  }
});

test('every pattern on the list masks a secret of its own here', () => {
  for (const pattern of SECRET_PATTERNS) {
    assert.ok(pattern.global, `${pattern} masks every match, not the first`);
    const covered = Object.values(SECRETS).some((secret) => new RegExp(pattern.source, pattern.flags).test(secret));
    assert.ok(covered, `${pattern} has an example`);
  }
});

test('ordinary words that only start like a secret are left alone', () => {
  for (const text of [
    'add a Bearer token check to the auth header',
    'the password reset flow sends two emails',
    'a mash_up of the two lists',
    'npm_config_cache is read from the environment',
    'sk-learn is not a key',
    'set ghp_ as the prefix the scanner looks for',
    'the -----BEGIN line of a file',
  ]) {
    assert.equal(redactSecrets(text), text);
  }
});

test('a private key cut off before its end is masked to the end of the text', () => {
  const cut = `here it is ${['-----BEGIN ', 'OPENSSH PRIVATE KEY-----\n', 'b3BlbnNzaC1rZXktdjEAAAAA\n'].join('')}`;
  assert.equal(redactSecrets(cut), 'here it is [hidden]');
  assert.equal(redactSecrets(undefined), '');
});

test('the prompt this machine keeps has a pasted secret masked, and the room hears none of it', async () => {
  const server = await startServer();
  const { env, project } = machine(server.port);
  const sessionId = session();
  const pasted = `use ${SECRETS['a Stripe live key']} and ${SECRETS['a GitHub token']} to\n${SECRETS['a PEM private key']}\nfix billing`;
  try {
    const res = await runHook('user_prompt_submit.mjs', { session_id: sessionId, cwd: project, hook_event_name: 'UserPromptSubmit', prompt: pasted }, env, ['--global']);
    assert.equal(res.code, 0, res.stderr);
    const [reported] = await eventsOf(server, 1);
    assert.equal(reported.body.event_type, 'prompt');
    assert.equal(reported.body.task_hint, null, 'never the prompt\'s words');
    // kept here, masked, for this session's own hooks
    assert.equal(lib.readPrompt(sessionId).task_hint, 'use [hidden] and [hidden] to [hidden] fix billing');

    // and the edits after it carry none of it either
    await runHook(
      'post_tool_use.mjs',
      {
        session_id: sessionId,
        cwd: project,
        hook_event_name: 'PostToolUse',
        tool_name: 'Edit',
        tool_input: { file_path: path.join(project, 'src', 'models', 'user.ts'), old_string: 'id', new_string: 'uid' },
      },
      env,
      ['--global']
    );
    const events = await eventsOf(server, 2);
    const edit = events.find((e) => e.body.event_type === 'edit');
    assert.ok(edit, JSON.stringify(events.map((e) => e.body)));
    assert.equal(edit.body.task_hint, null);
    for (const e of events) {
      for (const secret of [SECRETS['a Stripe live key'], SECRETS['a GitHub token'], 'MIIEowIBAAKCAQEA']) {
        assert.ok(!JSON.stringify(e.body).includes(secret), 'no secret in any request');
      }
    }
  } finally {
    lib.clearSessionCache(sessionId);
    await server.close();
  }
});

test('a secret right where the prompt is cut is masked whole, not cut to a piece of itself', async () => {
  const server = await startServer();
  const { env, project } = machine(server.port);
  const sessionId = session();
  const token = SECRETS['a GitHub token'];
  // the token starts 10 characters before the 500 the room is sent
  const pasted = `${'x'.repeat(lib.PROMPT_CHARS - 10)} ${token}`;
  try {
    await runHook('user_prompt_submit.mjs', { session_id: sessionId, cwd: project, hook_event_name: 'UserPromptSubmit', prompt: pasted }, env, ['--global']);
    const [reported] = await eventsOf(server, 1);
    assert.equal(reported.body.task_hint, null, 'the room hears none of it');
    const kept = lib.readPrompt(sessionId).task_hint;
    assert.ok(!kept.includes('ghp_'), kept.slice(-40));
    assert.ok(kept.endsWith('[hidden]'), kept.slice(-40));
  } finally {
    lib.clearSessionCache(sessionId);
    await server.close();
  }
});

test('a commit made in a session goes to the room with a secret in its subject masked', async () => {
  // reportCommits sends a commit's subject as the git client does (clients/git/post_commit.mjs)
  const server = await startServer();
  const dir = fs.realpathSync(tempDir('agentmash-secret-commit-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, env: gitEnv, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  try {
    git('init', '-q');
    git('config', 'user.email', 'bob@example.com');
    git('config', 'user.name', 'bob');
    fs.writeFileSync(path.join(dir, 'billing.ts'), 'export const key = 1;\n');
    git('add', 'billing.ts');
    git('commit', '-q', '-m', `rotate ${SECRETS['a Stripe live key']} in billing`);
    const sha = git('rev-parse', 'HEAD');
    const config = { url: server.url, room: 'mash_x', shareHints: true, reportTimeoutMs: 2000 };
    assert.ok((await lib.reportCommits(config, dir, [sha], { developer: 'bob' })) > 0, 'the commit is reported');
    const events = await eventsOf(server, 2);
    assert.ok(events.length >= 2, JSON.stringify(events));
    for (const e of events) assert.equal(e.body.task_hint, 'rotate [hidden] in billing', e.body.event_type);
  } finally {
    await server.close();
  }
});

// ── a key in no known shape, and this machine's own secrets ──

/** Random runs of no known shape, put together from parts; none is anyone's key. */
const RANDOM_KEYS = {
  'both cases and digits': ['k9Xv2', 'QpL7m', 'Zt4Rw', '8YbN3', 'cJ6Hd', 'F1sG'].join(''),
  'small letters and digits': ['x7k2q', '9m4vz', '1p8wj', '3n6rt', '5c0bh', 'g2d'].join(''),
  'hex, not a commit': ['9f8e7d6c', '5b4a3f2e', '1d0c9b8a', '7f6e5d4c'].join(''),
  base32: ['KRUGS4ZA', 'NFZSAYJA', 'ON2HE2LO', 'M4QGC3TE'].join(''),
  'a key with a name before it': ['myservice', '_live_', 'k9Xv2QpL', '7mZt4Rw8'].join(''),
  'base64 with its padding': `${['Qk9WX3J4', 'N2tMOXZa', 'cDRUeTFt', 'SGc2Q2Y4', 'ZA'].join('')}==`,
};

const KEPT_RUNS = [
  // a name with an id on it: a temp folder, a pod, a session
  'agentmash-observe-sync-Xk3J9z',
  'billing-api-7d9f8b6c54-x2k4q',
  'session-123e4567-e89b-12d3-a456-426614174000',
  '160a007c8e937321126d989022bb0e6318314298',
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  '123e4567-e89b-12d3-a456-426614174000',
  '20241125103000_add_users_table_and_index',
  'feature-add-user-login-with-github-oauth',
  'AWS_S3_BUCKET_NAME_FOR_UPLOADS',
  'getUserById2FromCacheOrDatabaseV2',
  'sha256_base64url_encode_helper',
  'handleUserLoginCallbackForOAuth2Provider',
  'release-2026-11-27-hotfix-billing-page',
  '123456789012345678901234567890',
  'convertBase64ToUint8ArrayAndBack',
];

test('a long random run of no known shape is masked', () => {
  for (const [kind, key] of Object.entries(RANDOM_KEYS)) {
    assert.equal(redactSecrets(`call the api with ${key} and go`), 'call the api with [hidden] and go', kind);
  }
});

test('a hash, a uuid, a number and a long name are not random runs, and stay', () => {
  for (const run of KEPT_RUNS) {
    assert.equal(lib.looksRandom(run), false, run);
    assert.equal(redactSecrets(`look at ${run} first`), `look at ${run} first`, run);
  }
});

test('the password in an address is masked, and the address stays', () => {
  const password = ['s3cr', '3t-pa', 'ss'].join('');
  assert.equal(redactSecrets(`connect to postgres://app:${password}@db.internal:5432/main now`), 'connect to postgres://app:[hidden]@db.internal:5432/main now');
  assert.equal(redactSecrets('open https://agentmash.dev/docs and read'), 'open https://agentmash.dev/docs and read');
});

test("a repository's own secrets are found by name, in its .env files and the environment, and nothing else is", () => {
  const dir = fs.realpathSync(tempDir('agentmash-own-secrets-'));
  const short = ['Zq', '7!', 'x9', 'Lm'].join('');
  const inAddress = ['Wv', '8#', 'k2', 'Rt', '5n'].join('');
  const local = ['int', '-', 'J3x9Q', '.', 'p7Bv2k'].join('');
  const exported = ['Hk4', '$', 'mN8', '$', 'tY1'].join('');
  const fromEnv = ['Gd6', '^', 'wS0', '^', 'zC7'].join('');
  fs.writeFileSync(
    path.join(dir, '.env'),
    [
      `INTERNAL_API_KEY=${short}`,
      `DATABASE_URL=postgres://app:${inAddress}@db.internal:5432/main`,
      `export SESSION_SECRET="${exported}"`,
      // none of these is a secret to mask by value
      'DB_PASSWORD=postgres',
      'SORT_KEY=created_at',
      'CACHE_KEY=user-profile-v2',
      'SSH_KEY_PATH=~/.ssh/id_ed25519',
      'TOKEN_LIMIT=100000',
      'MAX_TOKENS=4096abcdef',
      'APP_NAME=billing-service-2',
      'PUBLIC_URL=https://example.com/app',
      '',
    ].join('\n')
  );
  fs.writeFileSync(path.join(dir, '.env.local'), `WEBHOOK_TOKEN=${local}\n`);
  // an example a repository commits holds no secret
  fs.writeFileSync(path.join(dir, '.env.example'), 'INTERNAL_API_KEY=Example-Value-1234\n');
  const found = lib.ownSecretValues([dir], { PAYMENTS_PRIVATE_KEY: fromEnv, HOME: '/home/someone', EDITOR: 'code --wait' });
  assert.deepEqual([...found].sort(), [short, inAddress, local, exported, fromEnv].sort());
  // longest first, so one secret that holds another is masked whole
  assert.deepEqual(found, [...found].sort((a, b) => b.length - a.length));
  assert.deepEqual(lib.ownSecretValues([path.join(dir, 'nowhere')], {}), []);
});

test("a prompt that carries one of the repository's own secrets is kept with it masked, and goes to the room not at all", async () => {
  const server = await startServer();
  const { env, project } = machine(server.port);
  const sessionId = session();
  // too short and too plain for any shape: only its place in .env says it is a secret
  const own = ['Zq', '7!', 'x9', 'Lm'].join('');
  const fromEnv = ['Gd6', '^', 'wS0', '^', 'zC7'].join('');
  fs.writeFileSync(path.join(project, '.env'), `INTERNAL_API_KEY=${own}\nDB_PASSWORD=postgres\n`);
  try {
    const prompt = `call billing with ${own} and ${fromEnv}, then fix the postgres migration`;
    const res = await runHook(
      'user_prompt_submit.mjs',
      { session_id: sessionId, cwd: project, hook_event_name: 'UserPromptSubmit', prompt },
      { ...env, PAYMENTS_PRIVATE_KEY: fromEnv },
      ['--global']
    );
    assert.equal(res.code, 0, res.stderr);
    const [reported] = await eventsOf(server, 1);
    assert.equal(reported.body.task_hint, null);
    assert.equal(lib.readPrompt(sessionId).task_hint, 'call billing with [hidden] and [hidden], then fix the postgres migration');
    assert.ok(!JSON.stringify(reported.body).includes(own) && !JSON.stringify(reported.body).includes(fromEnv), 'neither secret in the request');
  } finally {
    lib.clearSessionCache(sessionId);
    await server.close();
  }
});
