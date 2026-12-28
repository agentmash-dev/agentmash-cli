// `npx agentmash meetings` (cli/meetings.mjs): connecting a note-taker, saying
// how it stands, and disconnecting it. The note-taker is a fake one on this
// machine, and so are the browser, the person's terminal and Claude Code.
// Every run has a home of its own.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AGENT_SHELL_MARKERS } from '../inbox.mjs';
import { ago, parseMeetingsArgs, whatHappens } from '../meetings.mjs';
import { NOTE_WORDS, meeting, startProvider } from '../../hooks/test/fixtures/meetings-fake-provider.mjs';
import { startAgentmash } from '../../hooks/test/fixtures/meetings-fake-agentmash.mjs';
import { run as runCli } from './fixtures/machine.mjs';
import { claudeOf } from '../../hooks/meetings.mjs';
import { tempDir } from './fixtures/tmp.mjs';
import { within } from '../../tools/test-timing.mjs';

const CLI_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const HOOKS = path.join(CLI_DIR, '..', 'hooks');
const MODULE = pathToFileURL(path.join(CLI_DIR, 'meetings.mjs')).href;

// The command as agentmash.mjs will call it. TYPED is what the person types at their terminal: 'none' for no
// terminal, 'nothing' for no answer. BROWSER is a file that gets the address the browser was sent to; the browser
// says yes there. What the terminal was shown goes to stderr after "shown:".
const RUNNER = `
  const fs = await import('node:fs');
  const m = await import(process.argv[1]);
  const typed = process.env.TYPED ?? 'none';
  const terminal = () => typed === 'none' ? null : {
    say: (text) => process.stderr.write('shown:' + text),
    line: async () => typed === 'nothing' ? null : typed,
    close: () => {},
  };
  const openBrowser = (url) => {
    fs.appendFileSync(process.env.BROWSER, url + '\\n');
    fetch(url, { redirect: 'manual' }).then((r) => fetch(r.headers.get('location')));
  };
  if (process.argv[2] === 'endMeetings') console.log(JSON.stringify(await m.endMeetings({ hookDir: process.env.HOOKS })));
  // what a login leaves: the sign-in and the hooks. SET_UP is a file that gets how it was asked for
  const setUp = process.env.SET_UP && (async (how) => {
    fs.appendFileSync(process.env.SET_UP, JSON.stringify(how) + '\\n');
    if (process.env.SET_UP_FAILS) return;
    const dir = process.env.AGENTMASH_HOME + '/.agentmash';
    if (how.signIn) fs.writeFileSync(dir + '/user.json', JSON.stringify({ url: process.env.SERVER, token: 'amu_testtesttesttesttesttest', login: 'dana' }));
    fs.writeFileSync(dir + '/hooks/meetings.mjs', '');
  });
  if (process.argv[2] !== 'endMeetings') await m.cmdMeetings(process.argv.slice(3), { hookDir: process.env.HOOKS, openBrowser, terminal, setUp, shown: !process.env.CAPTURED });
`;

const baseEnv = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith('AGENTMASH_') && k !== 'NO_COLOR' && !AGENT_SHELL_MARKERS.includes(k) && !claudeOf().names.includes(k))
);

const running = [];
after(() => Promise.all(running.map((p) => p.close())));

/** A machine that is signed in to agentmash and to Claude Code, beside a fake note-taker of each kind. Nothing answers at the usual `server`. */
async function machine({ server = 'http://127.0.0.1:9', signedIn = true, hooks = true, claude = { loggedIn: true, email: 'claude-account@example.test' }, ...options } = {}) {
  const home = tempDir('agentmash-meetings-cli-');
  const dir = path.join(home, '.agentmash');
  fs.mkdirSync(path.join(dir, 'hooks'), { recursive: true });
  if (signedIn) fs.writeFileSync(path.join(dir, 'user.json'), JSON.stringify({ url: server, token: 'amu_testtesttesttesttesttest', login: 'dana' }));
  if (hooks) fs.writeFileSync(path.join(dir, 'hooks', 'meetings.mjs'), '');
  const asked = path.join(home, 'claude.json');
  const fake = path.join(home, 'claude.mjs');
  fs.writeFileSync(
    fake,
    `import fs from 'node:fs';
     fs.writeFileSync(${JSON.stringify(asked)}, JSON.stringify({ argv: process.argv.slice(2), disable: process.env.AGENTMASH_DISABLE, project: process.env.CLAUDE_PROJECT_DIR ?? null }));
     console.log(${JSON.stringify(typeof claude === 'string' ? claude : JSON.stringify(claude))});`
  );
  const [granola, wispr] = [await startProvider({ kind: 'granola', ...options }), await startProvider({ kind: 'wispr', ...options })];
  running.push(granola, wispr);
  const env = {
    ...baseEnv,
    AGENTMASH_HOME: home,
    HOME: home, // where Claude Code's own settings are
    USERPROFILE: home,
    AGENTMASH_MEETINGS_GRANOLA_URL: granola.url,
    AGENTMASH_MEETINGS_WISPR_URL: wispr.url,
    AGENTMASH_MEETINGS_CLAUDE_CMD: JSON.stringify([process.execPath, fake]),
    HOOKS,
    BROWSER: path.join(home, 'browser.txt'),
  };
  return {
    home,
    granola,
    wispr,
    dir: path.join(dir, 'meetings'),
    asked: () => (fs.existsSync(asked) ? JSON.parse(fs.readFileSync(asked, 'utf8')) : null),
    opened: () => (fs.existsSync(env.BROWSER) ? fs.readFileSync(env.BROWSER, 'utf8').trim().split('\n') : []),
    /** Runs `meetings ...words`. Resolves with { code, stdout, stderr }; `onOut` sees the output as it comes. */
    run(words, more = {}, { onOut, call = 'cmdMeetings' } = {}) {
      return new Promise((resolve) => {
        const child = spawn(process.execPath, ['--input-type=module', '-e', RUNNER, MODULE, call, ...words], { env: { ...env, ...more }, stdio: ['ignore', 'pipe', 'pipe'] });
        const out = { stdout: '', stderr: '' };
        const timer = setTimeout(() => child.kill('SIGKILL'), within(20_000));
        child.stdout.on('data', (d) => ((out.stdout += d), onOut?.(out.stdout)));
        child.stderr.on('data', (d) => (out.stderr += d));
        child.on('close', (code) => {
          clearTimeout(timer);
          resolve({ code, ...out });
        });
      });
    },
  };
}

const everything = (r) => `${r.stdout}\n${r.stderr}`;

test('the words after meetings', () => {
  assert.deepEqual(parseMeetingsArgs([]), { action: 'status', provider: null });
  assert.deepEqual(parseMeetingsArgs(['connect', 'Granola', '--yes']), { yes: true, action: 'connect', provider: 'granola' });
  for (const name of [['wispr'], ['wispr-flow'], ['wispr', 'flow'], ['wisprflow']]) assert.equal(parseMeetingsArgs(['connect', ...name]).provider, 'wispr');
  assert.deepEqual(parseMeetingsArgs(['disconnect']), { action: 'disconnect', provider: null });
  for (const bad of [['connect'], ['connect', 'fireflies'], ['conect', 'granola'], ['--force'], ['status', 'granola'], ['connect', 'constructor']]) {
    assert.throws(() => parseMeetingsArgs(bad), /[.]$/, bad.join(' '));
  }
});

test('how long ago, in words', () => {
  const now = Date.now();
  const before = (minutes) => ago(new Date(now - minutes * 60_000).toISOString(), now);
  assert.equal(before(0), 'just now');
  assert.equal(before(1), '1 minute ago');
  assert.equal(before(59), '59 minutes ago');
  assert.equal(before(60), '1 hour ago');
  assert.equal(before(60 * 47), '47 hours ago');
  assert.equal(before(60 * 72), '3 days ago');
  assert.equal(ago(undefined), null);
  assert.equal(ago('not a time'), null);
});

for (const kind of ['granola', 'wispr']) {
  test(`${kind}, from the question at the terminal to disconnecting`, async () => {
    const m = await machine({ meetings: [meeting('m1', 4), meeting('m2', 30)] });
    const label = kind === 'granola' ? 'Granola' : 'Wispr Flow';
    const none = await m.run([]);
    assert.equal(none.code, 0);
    assert.match(none.stdout, /No note-taker is connected/);

    const r = await m.run(['connect', kind], { TYPED: 'yes' });
    assert.equal(r.code, 0, everything(r));
    for (const line of whatHappens(label)) assert.ok(r.stderr.includes(line), 'it says what will happen where it asks');
    assert.match(r.stdout, new RegExp(`${label} is connected as dana@example\\.test\\.`));
    assert.match(r.stdout, /2 finished meetings from the last 48 hours can be read/);
    assert.equal(m.opened().length, 1);
    assert.deepEqual(m.asked(), { argv: ['auth', 'status'], disable: '1', project: null });
    assert.ok(!everything(r).includes('claude-account'), 'nothing of what claude answered is said');
    assert.deepEqual(m[kind].faults, []);
    assert.equal(m[kind].to('get_meetings').length + m[kind].to('get_meeting').length, 0, 'no note is read by connecting');

    const status = await m.run([]);
    assert.match(status.stdout, new RegExp(`${label} is connected as dana@example\\.test\\. agentmash has not looked at it yet`));
    const json = JSON.parse((await m.run(['--json'])).stdout);
    assert.equal(json.connections[0].provider, kind);
    assert.doesNotMatch(JSON.stringify(json), /token|access_|refresh_/);

    const again = await m.run(['connect', kind], { TYPED: 'yes' });
    assert.equal(again.code, 0);
    assert.match(again.stdout, /is connected already, as dana@example\.test/);
    assert.equal(m.opened().length, 1);

    const over = await m.run(['disconnect', kind]);
    assert.equal(over.code, 0);
    assert.match(over.stdout, /is disconnected: the sign-in has ended, and nothing of it is left/);
    assert.equal(fs.existsSync(m.dir), false);
    assert.equal(m[kind].live(), 0);
    assert.match((await m.run(['disconnect', kind])).stdout, new RegExp(`${label} is not connected`));
  });
}

test('a no, or no answer, opens nothing and keeps nothing', async () => {
  const m = await machine();
  for (const TYPED of ['no', '', 'yes please', 'nothing']) {
    const r = await m.run(['connect', 'granola'], { TYPED });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /was not connected\./);
  }
  assert.deepEqual(m.opened(), []);
  assert.equal(m.granola.requests.length, 0);
  assert.equal(fs.existsSync(m.dir), false);
});

test("in an agent's shell it says the same, opens nothing, and asks the agent to ask", async () => {
  const m = await machine();
  // with a terminal that would say yes: an agent may have one
  for (const env of [{ CLAUDECODE: '1', TYPED: 'yes' }, { TYPED: 'none' }]) {
    const r = await m.run(['connect', 'granola'], env);
    assert.equal(r.code, 1);
    for (const line of whatHappens('Granola')) assert.ok(r.stdout.includes(line));
    assert.match(r.stdout, /Ask the person .* npx agentmash meetings connect granola --yes/);
    assert.ok(!r.stderr.includes('shown:'));
  }
  assert.deepEqual(m.opened(), []);
  assert.equal(m.granola.requests.length, 0);

  const yes = await m.run(['connect', 'granola', '--yes'], { CLAUDECODE: '1' });
  assert.equal(yes.code, 0, everything(yes));
  assert.match(yes.stdout, /Granola is connected/);
});

test('--no-open prints the address and opens nothing', async () => {
  const m = await machine();
  let gone = false;
  const r = await m.run(['connect', 'wispr', '--yes', '--no-open'], {}, {
    onOut(text) {
      const url = /http:\/\/127\.0\.0\.1:\d+\/oauth2\/authorize\S+(?=\n)/.exec(text)?.[0];
      if (url && !gone) {
        gone = true;
        m.wispr.browse(url);
      }
    },
  });
  assert.equal(r.code, 0, everything(r));
  assert.deepEqual(m.opened(), []);
  assert.match(r.stdout, /Wispr Flow is connected/);
});

test('without agentmash, its hooks or Claude Code signed in, it stops before anything is opened', async () => {
  const cases = [
    [{ signedIn: false }, /npx agentmash@latest login\./],
    [{ hooks: false }, /Run npx agentmash@latest login once/],
    [{ claude: { loggedIn: false } }, /needs Claude Code, signed in/],
    [{ claude: 'error: unknown command' }, /needs Claude Code, signed in/],
  ];
  for (const [options, words] of cases) {
    const m = await machine(options);
    const r = await m.run(['connect', 'granola', '--yes']);
    assert.equal(r.code, 1);
    assert.match(r.stderr, words);
    assert.deepEqual(m.opened(), []);
    assert.equal(m.granola.requests.length, 0);
    assert.equal(fs.existsSync(m.dir), false);
  }
  const m = await machine();
  const r = await m.run(['connect', 'granola', '--yes'], { AGENTMASH_MEETINGS_CLAUDE_CMD: JSON.stringify([path.join(m.dir, 'no-such-claude')]) });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /needs Claude Code/);
});

test('a machine that is not signed in, or whose hooks are too old, is set up first at the person’s terminal, and then connected', async () => {
  const server = await startAgentmash();
  running.push(server);
  for (const [options, how, said] of [
    [{ signedIn: false, hooks: false }, { signIn: true }, /not signed in to agentmash yet, so that comes first/],
    [{ signedIn: false }, { signIn: true }, /not signed in to agentmash yet/],
    [{ hooks: false }, { signIn: false }, /hooks on this machine are from before it could read meetings, so they are brought up to date first/],
  ]) {
    const m = await machine({ server: server.url, ...options });
    const SET_UP = path.join(m.home, 'set-up.txt');
    const env = { SET_UP, SERVER: server.url };
    // an agent, one that sets no marker but reads what is printed, and a command with no terminal are told what to do instead
    for (const nobody of [{ TYPED: 'yes', CLAUDECODE: '1' }, { TYPED: 'yes', CAPTURED: '1' }, { TYPED: 'none' }]) {
      const r = await m.run(['connect', 'granola', '--yes'], { ...env, ...nobody });
      assert.equal(r.code, 1);
      assert.match(r.stderr, /npx agentmash@latest login/);
      assert.equal(fs.existsSync(SET_UP), false);
    }
    const failed = await m.run(['connect', 'granola'], { ...env, TYPED: 'yes', SET_UP_FAILS: '1' });
    assert.equal(failed.code, 1);
    assert.match(failed.stderr, /npx agentmash@latest login/);
    assert.deepEqual(m.opened(), []);
    fs.rmSync(SET_UP);

    const r = await m.run(['connect', 'granola'], { ...env, TYPED: 'yes' });
    assert.equal(r.code, 0, everything(r));
    assert.match(r.stdout, said);
    assert.match(r.stdout, /Granola is connected/);
    assert.equal(fs.readFileSync(SET_UP, 'utf8'), `${JSON.stringify(how)}\n`);
    assert.equal((await m.run(['connect', 'wispr'], { ...env, TYPED: 'yes' })).code, 0);
    assert.equal(fs.readFileSync(SET_UP, 'utf8').split('\n').length, 2, 'once');
  }
});

test('with no repository and no space on agentmash it is connected, and says where to connect one', async () => {
  const server = await startAgentmash();
  running.push(server);
  const connected = async (state) => {
    Object.assign(server.state, state);
    const m = await machine({ server: server.url });
    const r = await m.run(['connect', 'granola', '--yes']);
    assert.equal(r.code, 0, everything(r));
    assert.match(r.stdout, /Granola is connected/);
    return r.stdout.includes(`there is none on agentmash yet: connect one at ${server.url}/install.`);
  };
  const { spaces, repos } = server.state;
  assert.equal(await connected({}), false);
  assert.equal(await connected({ spaces: [] }), false, 'a repository of their own');
  assert.equal(await connected({ spaces, repos: [] }), false, 'a space');
  assert.equal(await connected({ spaces: [], repos: repos.filter((r) => r.repo !== 'acme/lone') }), true, 'the rest are another space’s or not connected');
  assert.equal(await connected({ broken: true }), false, 'a server that does not say');
});

test('a server that keeps no decisions is said before the question, and nobody else is asked anything', async () => {
  const server = await startAgentmash({ decisions: 'off' });
  running.push(server);
  const m = await machine({ server: server.url });
  for (const [words, env] of [[[], { TYPED: 'yes' }], [['--yes'], {}], [[], { CLAUDECODE: '1' }]]) {
    const r = await m.run(['connect', 'granola', ...words], env);
    assert.equal(r.code, 1);
    assert.equal(r.stderr.trim().replace(/^\S+ /, ''), 'This server does not keep decisions yet. Nothing was opened or stored.');
    assert.equal(r.stdout.trim(), '');
  }
  assert.deepEqual([m.opened(), m.granola.requests.length, m.asked(), fs.existsSync(m.dir)], [[], 0, null, false]);
  assert.equal(server.requests.length, 3);
  for (const { method, url, headers, body } of server.requests) {
    assert.deepEqual([method, url, headers['x-agentmash-user'], body], ['GET', '/api/v1/lobby/decisions', 'amu_testtesttesttesttesttest', '']);
  }

  // one that keeps them goes on, and so does one that cannot say: a pass finds out later
  for (const now of [{ decisions: 'on' }, { broken: true }]) {
    Object.assign(server.state, now);
    const r = await m.run(['connect', 'granola', '--yes']);
    assert.equal(r.code, 0, everything(r));
    await m.run(['disconnect']);
  }
});

test('where Claude Code does not say it is signed in, one short question settles it, before anything is opened', async () => {
  const answers = [
    [{ type: 'result', is_error: false, result: 'Yes.' }, 0, true],
    [{ type: 'result', is_error: true, result: 'Claude AI usage limit reached' }, 1, true],
    [{ type: 'result', is_error: true, result: 'Invalid API key. Please run /login' }, 1, false],
    [{ type: 'result', is_error: true, result: 'Something else went wrong' }, 1, false],
  ];
  for (const [reply, code, signedIn] of answers) {
    const m = await machine();
    const claude = path.join(m.dir, '..', '..', 'asked.mjs');
    const asked = `${claude}.json`;
    fs.writeFileSync(
      claude,
      `import fs from 'node:fs';
       const args = process.argv.slice(2);
       if (args[0] === 'auth') { console.log('{"loggedIn": false}'); process.exit(1); }
       let text = '';
       for await (const chunk of process.stdin) text += chunk;
       fs.writeFileSync(${JSON.stringify(asked)}, JSON.stringify({ args, text, disabled: process.env.AGENTMASH_DISABLE }));
       console.log(${JSON.stringify(JSON.stringify(reply))});
       process.exitCode = ${code};`
    );
    const r = await m.run(['connect', 'granola', '--yes'], { AGENTMASH_MEETINGS_CLAUDE_CMD: JSON.stringify([process.execPath, claude]) });
    assert.equal(r.code, signedIn ? 0 : 1, `${reply.result}: ${r.stdout}${r.stderr}`);
    assert.equal(m.opened().length, signedIn ? 1 : 0);
    if (!signedIn) assert.match(r.stderr, /needs Claude Code, signed in/);
    const { args, text, disabled } = JSON.parse(fs.readFileSync(asked, 'utf8'));
    assert.deepEqual([args[0], args[args.indexOf('--tools') + 1], text, disabled], ['-p', '', 'Say yes.', '1']);
  }
});

test('what waits for a yes is counted, and nothing of it is shown', async () => {
  const m = await machine();
  await m.run(['connect', 'granola', '--yes']);
  const read = path.join(m.dir, 'granola', 'read');
  fs.mkdirSync(read);
  const item = (n, kind) => ({ item: `i${n}`, kind, title: 'A title of the note', text: '', quote: 'words of the note', place: null, found_at: new Date().toISOString() });
  const keep = (...items) => fs.writeFileSync(path.join(read, 'm1.json'), JSON.stringify({ id: 'm1', at: new Date().toISOString(), meeting: { title: 'Sync', at: new Date().toISOString() }, items, left_out: 0 }));
  keep(item(1, 'decision'), item(2, 'decision'), item(3, 'next_step'));
  const r = await m.run([]);
  assert.match(r.stdout, /2 decisions and one next step from your meetings wait for your yes\. Look at them with npx agentmash meetings review, or ask your agent\./);
  assert.doesNotMatch(r.stdout, /of the note/);
  assert.deepEqual(JSON.parse((await m.run(['--json'])).stdout).waiting, { decisions: 2, next_steps: 1 });
  keep(item(1, 'decision'));
  assert.match((await m.run([])).stdout, /One decision from your meetings waits for your yes\./);
  keep();
  assert.doesNotMatch((await m.run([])).stdout, /your yes/);
});

test('a plan or an admin that says no is said in one sentence, and the sign-in is taken back', async () => {
  const says = [
    ["MCP access has been disabled by your organization's administrator.", 'An admin of your Granola workspace has turned off access through MCP.'],
    ['Please upgrade your plan.', 'Your Granola plan does not include access through MCP.'],
  ];
  for (const [text, sentence] of says) {
    const m = await machine();
    m.granola.play('search_meetings', 'say', { text });
    const r = await m.run(['connect', 'granola', '--yes']);
    assert.equal(r.code, 1);
    assert.equal(r.stderr.trim().replace(/^\S+ /, ''), sentence);
    assert.equal(m.granola.live(), 0);
    assert.equal(fs.existsSync(m.dir), false);
  }
});

test('a provider that is only busy at that moment is connected all the same', async () => {
  const m = await machine();
  m.granola.play('get_account_info', 'busy');
  const r = await m.run(['connect', 'granola', '--yes']);
  assert.equal(r.code, 0, everything(r));
  assert.match(r.stdout, /Granola is connected\.\n.*too many requests.*The sign-in is kept/);
  assert.match((await m.run([])).stdout, /Granola is connected\. agentmash has not looked/);
});

test('a sign-in that was renewed while connecting is the one that is kept, and the one that is taken back', async () => {
  // an access token this short is renewed before each of connect's own calls
  const m = await machine({ accessSeconds: 45 });
  const r = await m.run(['connect', 'granola', '--yes']);
  assert.equal(r.code, 0, everything(r));
  const kept = JSON.parse(fs.readFileSync(path.join(m.dir, 'granola', 'signin.json'), 'utf8'));
  const [grant] = m.granola.grants;
  assert.ok(grant.spent.size > 0, 'it was renewed');
  assert.equal(grant.spent.has(kept.refresh_token), false, 'and the refresh token that is kept is still good');
  await m.run(['disconnect']);
  assert.deepEqual([m.granola.live(), m.granola.faults], [0, []]);

  m.granola.play('search_meetings', 'say', { text: 'Please upgrade your plan.' });
  assert.equal((await m.run(['connect', 'granola', '--yes'])).code, 1);
  assert.deepEqual([m.granola.live(), m.granola.faults], [0, []], 'a plan that says no leaves no live sign-in there');
});

test('a no in the browser', async () => {
  const m = await machine();
  m.granola.callback = { error: 'access_denied' };
  const r = await m.run(['connect', 'granola', '--yes']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /You said no to Granola in the browser, so nothing was connected\./);
  assert.equal(fs.existsSync(m.dir), false);
});

test('a sign-in that ended is said, and can be made again', async () => {
  const m = await machine();
  await m.run(['connect', 'granola', '--yes']);
  const file = path.join(m.dir, 'granola', 'signin.json');
  const { access_token, refresh_token, ...rest } = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...rest, ended_at: new Date().toISOString() }));
  assert.match((await m.run([])).stdout, /The sign-in to Granola has ended\. Connect it again with npx agentmash meetings connect granola\./);
  assert.match((await m.run(['connect', 'granola', '--yes'])).stdout, /Granola is connected as/);
});

test('the notes are read with the account Claude Code has here, and it is said where a variable chooses it', async () => {
  const m = await machine();
  const kept = () => JSON.parse(fs.readFileSync(path.join(m.dir, 'granola', 'state.json'), 'utf8')).claude;
  const key = (env) => claudeOf(env).key;
  assert.doesNotMatch((await m.run(['connect', 'granola'], { ANTHROPIC_BASE_URL: 'https://api.anthropic.com' })).stdout, /ANTHROPIC/);
  await m.run(['connect', 'granola', '--yes'], { ANTHROPIC_BASE_URL: 'https://api.anthropic.com' });
  assert.deepEqual(kept(), [key({})], 'the usual address is no choice');
  await m.run(['disconnect']);

  // Claude Code lays the env of its own settings over the shell's, and so a session has them
  fs.mkdirSync(path.join(m.home, '.claude'));
  fs.writeFileSync(path.join(m.home, '.claude', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_AUTH_TOKEN: 'token-of-the-settings' } }));
  const shell = { ANTHROPIC_AUTH_TOKEN: 'token-of-the-shell', ANTHROPIC_BASE_URL: 'https://gateway.example' };
  const asked = await m.run(['connect', 'granola'], { ...shell, TYPED: 'no' });
  assert.match(asked.stderr, /Claude Code here uses the account or address set in ANTHROPIC_AUTH_TOKEN and ANTHROPIC_BASE_URL, and your notes go to that one\./);
  const r = await m.run(['connect', 'granola', '--yes'], shell);
  assert.equal(r.code, 0, everything(r));
  assert.deepEqual(kept(), [key({ ...shell, ANTHROPIC_AUTH_TOKEN: 'token-of-the-settings' })]);
  assert.doesNotMatch(everything(asked) + everything(r) + JSON.stringify(kept()), /token-of-the|gateway\.example/);
  fs.writeFileSync(path.join(m.home, '.claude', 'settings.json'), '{ broken');
  await m.run(['disconnect']);
  await m.run(['connect', 'granola', '--yes'], shell);
  assert.deepEqual(kept(), [key(shell)]);
});

test('it is said when only sessions with another Claude account have been there for a while', async () => {
  const m = await machine();
  await m.run(['connect', 'granola', '--yes']);
  const mark = path.join(m.dir, 'granola', 'elsewhere');
  const since = (minutes) => {
    fs.writeFileSync(mark, '');
    fs.utimesSync(mark, new Date(), new Date(Date.now() - minutes * 60_000));
  };
  const line = /  Your sessions use another Claude account or address than the one Granola was connected with, so no notes are read in them\. To use this one, ask your agent there to disconnect Granola and connect it again\.\n/;
  since(20);
  assert.doesNotMatch((await m.run([])).stdout, /another Claude account/, 'twenty minutes in another project are nothing yet');
  since(70);
  assert.match((await m.run([])).stdout, line);
  const [json] = JSON.parse((await m.run(['--json'])).stdout).connections;
  assert.ok(Date.now() - Date.parse(json.elsewhere_since) > 60 * 60_000);
  assert.equal('claude' in json, false);
});

test('signing out of agentmash ends every note-taker', async () => {
  const m = await machine();
  await m.run(['connect', 'granola', '--yes']);
  await m.run(['connect', 'wispr', '--yes']);
  m.wispr.play('revoke', 'fail');
  const [first, second, ...rest] = JSON.parse((await m.run([], {}, { call: 'endMeetings' })).stdout);
  assert.match(first, /^Granola is disconnected: the sign-in has ended/);
  assert.match(second, /^Wispr Flow is disconnected, .* did not confirm/);
  assert.deepEqual(rest, []);
  assert.equal(fs.existsSync(m.dir), false);
  assert.deepEqual(JSON.parse((await m.run([], {}, { call: 'endMeetings' })).stdout), []);
});

test('nothing it prints holds a word of a note or of a sign-in', async () => {
  const m = await machine({ meetings: [meeting('m1')] });
  let said = '';
  for (const words of [['connect', 'granola', '--yes'], [], ['--json'], ['connect', 'granola'], ['disconnect']]) {
    const before = fs.existsSync(path.join(m.dir, 'granola', 'signin.json')) ? JSON.parse(fs.readFileSync(path.join(m.dir, 'granola', 'signin.json'), 'utf8')) : {};
    said += everything(await m.run(words));
    for (const secret of [before.access_token, before.refresh_token]) if (secret) assert.ok(!said.includes(secret));
  }
  for (const word of [...NOTE_WORDS, 'Landing sync']) assert.ok(!said.includes(word), word);
});

test('an unknown word says how it is used', async () => {
  const m = await machine();
  const r = await m.run(['connect', 'fireflies']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /agentmash can read Granola and Wispr Flow, and not fireflies\./);
  assert.match(r.stderr, /npx agentmash meetings connect granola/);
  assert.match((await m.run(['--help'])).stdout, /npx agentmash meetings disconnect/);
});

test('meetings review is there where the person types it, and not for an agent', async () => {
  const env = { AGENTMASH_HOME: tempDir('agentmash-meetings-review-') };
  for (const words of [[], ['--cancel', 'D-14'], ['--reopen', 'D-9']]) {
    const r = await runCli(['meetings', 'review', ...words], { ...env, CLAUDECODE: '1' });
    assert.equal(r.code, 1, everything(r));
    assert.match(r.stderr, /review_decisions/);
    assert.doesNotMatch(everything(r), /no such command|no option/);
  }
  const help = await runCli(['meetings', 'review', '--help'], env);
  assert.equal(help.code, 0, everything(help));
  assert.match(help.stdout, /--replacement keep\|cancel/);
  assert.doesNotMatch(help.stdout, /meetings connect/, 'its own usage');
  assert.match((await runCli(['meetings', '--help'], env)).stdout, /npx agentmash meetings review \[--cancel D-14\|--reopen D-9\]/);
});
