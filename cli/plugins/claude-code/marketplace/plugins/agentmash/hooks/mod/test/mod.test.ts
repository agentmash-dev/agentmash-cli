// The mod as Claude Code runs it, through `claude plugin test` (test.md): the
// band appearing and clearing, the pane for an empty room and an unreachable
// server, the collision hold with each button and with no answer, the instant
// commands, and what happens where nothing draws (`claude -p`). Every answer
// of the server here is a fixture: no network, no number of anyone's.

import { expect, mock, test } from 'claude-code/testing'

const HOME = '/home/u'
const CWD = '/work/app'
const SERVER = 'https://agentmash.test'
const NOW = Date.parse('2026-12-03T15:00:00Z')

type Answer = { status: number; text: string } | 'offline'

/** A lobby snapshot (GET /api/v1/lobby) with the people given. */
function lobby({ alone = false, alimFile = 'src/api/auth.ts', waiting = 0 } = {}) {
  const developers = [{ name: 'bob', presence: 'active', live_sessions: 1, is_you: true }]
  const sessions: object[] = [{ id: 's-bob', owner: 'bob', agent: 'claude-code', presence: 'active' }]
  const activity: object[] = []
  const claims: object[] = []
  if (!alone) {
    developers.push({ name: 'alim', presence: 'active', live_sessions: 1, is_you: false })
    sessions.push({ id: 's-alim', owner: 'alim', agent: 'codex', presence: 'active' })
    activity.push({ id: 'a1', at: new Date(NOW - 60_000).toISOString(), kind: 'edit', actor: 'alim', session_id: 's-alim', file_path: alimFile, branch: 'feat/auth' })
    claims.push({ id: 'c1', developer: 'alim', paths: ['src/api'], expires_at: new Date(NOW + 3_600_000).toISOString() })
  }
  return { room_ref: 'rm_1', repo: 'acme/app', label: 'app', you: 'bob', developers, sessions, activity, claims, inbox: { waiting_for_you: waiting, open_from_you: 0 } }
}

/**
 * The stubs every test starts from: the person's home with a sign-in, a
 * checkout of acme/app connected to rm_1, the clock, and the server answering
 * `answers` by path (a path missing is a 404). Returns the requests made and the mock clock.
 */
function machine(on: any, answers: Record<string, Answer>, { files = {} as Record<string, string>, interactive = true, placed = true, fetch = null as any } = {}) {
  const clock = mock.clock(on, { now: NOW })
  mock.env(on, { HOME })
  const disk: Record<string, string> = {
    [`${HOME}/.agentmash/user.json`]: JSON.stringify({ url: SERVER, token: 'amu_test', login: 'bob' }),
    [`${HOME}/.agentmash/rooms.json`]: JSON.stringify({ [`${SERVER}|acme/app`]: { ref: 'rm_1', at: NOW } }),
    [`${CWD}/.git/config`]: '[remote "origin"]\n\turl = git@github.com:acme/app.git\n',
    ...files,
  }
  const requests: { url: string; init: any }[] = []
  const toasts: string[] = []
  const logs: string[] = []
  const prompts: string[] = []
  on('fs.read', ($: any, e: any) => (disk[e.path] !== undefined ? { value: disk[e.path] } : { deny: 'no such file' }))
  on('http.fetch', fetch ?? (($: any, e: any) => {
    requests.push({ url: e.url, init: e.init })
    const path = new URL(e.url).pathname
    const answer = answers[path]
    if (answer === 'offline') return { deny: 'connect ECONNREFUSED' }
    if (!answer) return { value: { status: 404, ok: false, headers: {}, text: JSON.stringify({ error: 'not found', code: 'not_found' }) } }
    return { value: { status: answer.status, ok: answer.status < 300, headers: {}, text: answer.text } }
  }))
  on('session.start', ($: any, e: any) => ({ cwd: e.cwd }))
  on('session.end', ($: any, e: any) => ({ sessionId: e.sessionId }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('command.register', () => ({ value: undefined }))
  on('ui.open', () => ({ value: placed ? { isPlaced: true } : { isPlaced: false, reason: 'no-surface' } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.toast', ($: any, e: any) => (toasts.push(e.text), { value: undefined }))
  on('ui.log', ($: any, e: any) => (logs.push(e.text), { value: undefined }))
  on('prompt.submit', ($: any, e: any) => (prompts.push(e.text), { text: e.text }))
  on('tool.call', () => ({ result: 'ok' }))
  // the plugin's skill of the same name, which answers when the mod passes a command on
  on('command.run', ($: any, e: any) => ({ text: `the ${e.command} skill ran` }))
  on('tool.check', () => ({ decision: 'allow' }))
  const start = () => $start(interactive)
  let $start: (interactive: boolean) => Promise<unknown> = async () => {}
  return {
    clock,
    requests,
    toasts,
    logs,
    prompts,
    bind: ($: any) => {
      $start = (i: boolean) => $.session.start({ cwd: CWD, surface: i ? 'terminal' : null, isInteractive: i })
    },
    start,
  }
}

const json = (value: unknown, status = 200): Answer => ({ status, text: JSON.stringify(value) })

/** Let the promises the mod left running (a refresh, a redraw) settle. */
async function settle(clock: any) {
  for (let i = 0; i < 30; i++) await clock.settle()
}

const BAND = {
  plugin: 'agentmash',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 10, bodyColumns: 100, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const

const PANE = {
  plugin: 'agentmash',
  component: 'Pane',
  requestId: 'agentmash',
  props: { title: 'agentmash', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

test('the band says when a teammate is in a file this session edited, and clears once it is stale', async ($, on) => {
  const m = machine(on, { '/api/v1/lobby': json(lobby()) })
  m.bind($)
  await m.start()
  await settle(m.clock)
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/src/api/auth.ts`, old_string: 'a', new_string: 'b' })
  // the next poll (a minute on, as nothing shows yet) sees alim's Codex in that file
  await m.clock.advance(60_000)
  await settle(m.clock)
  for (const surface of ['terminal', 'desktop', 'vscode'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const row = await ui.find({ type: 'Text', text: /alim's Codex is in src\/api\/auth\.ts, claimed until/ })
    expect(row).toBeDefined()
    await ui.unmount()
  }
  // two minutes later it is stale, and said once only
  await m.clock.advance(140_000)
  await settle(m.clock)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /alim's Codex/ })).toBeUndefined()
  await ui.unmount()
})

test('the band stays empty when nothing concerns this session', async ($, on) => {
  const m = machine(on, { '/api/v1/lobby': json(lobby({ alimFile: 'src/other.ts' })) })
  m.bind($)
  await m.start()
  await $.tool.call({ tool: 'Edit', file_path: `${CWD}/web/app.tsx`, old_string: 'a', new_string: 'b' })
  await m.clock.advance(60_000)
  await settle(m.clock)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text' })).toBeUndefined()
  await ui.unmount()
})

test('/mash opens the pane, and an empty room reads as an empty room', async ($, on) => {
  const m = machine(on, { '/api/v1/lobby': json(lobby({ alone: true })) })
  m.bind($)
  await m.start()
  expect(await $.command.run({ command: 'mash', args: '' } as any)).toEqual({})
  await settle(m.clock)
  for (const surface of ['terminal', 'desktop', 'vscode'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: 'You are the only one here so far.' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /reach agentmash/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('an unreachable server reads as unknown in the pane, never as an empty room', async ($, on) => {
  const m = machine(on, { '/api/v1/lobby': 'offline', '/api/v1/lobby/spaces': 'offline', '/api/v1/lobby/impact': 'offline' })
  m.bind($)
  await m.start()
  await $.command.run({ command: 'mash', args: '' } as any)
  await settle(m.clock)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /We can't reach agentmash right now/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /only one here/ })).toBeUndefined()
  await ui.unmount()
})

test('a server that never answers is unreachable after the timeout, and the pane says so', async ($, on) => {
  const m = machine(on, {}, {
    fetch: async ($: any) => {
      await $.clock.sleep(30_000)
      return { value: { status: 200, ok: true, headers: {}, text: '{}' } }
    },
  })
  m.bind($)
  await m.start()
  await $.command.run({ command: 'mash', args: '' } as any)
  await m.clock.advance(5_000)
  await settle(m.clock)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /We can't reach agentmash right now/ })).toBeDefined()
  await ui.unmount()
})

test('the pane lists people with you first and the rest by name, with their agents and files, and the claims', async ($, on) => {
  const m = machine(on, { '/api/v1/lobby': json(lobby()) })
  m.bind($)
  await m.start()
  await $.command.run({ command: 'mash', args: '' } as any)
  await settle(m.clock)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /One teammate is working right now/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'bob (you)  Claude Code' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'alim  Codex in src/api/auth.ts' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /alim holds src\/api until/ })).toBeDefined()
  await ui.unmount()
})

test('a server that shares no files is asked once and not at every turn, and the pane has no such part', async ($, on) => {
  const m = machine(on, { '/api/v1/lobby': json(lobby()) })
  m.bind($)
  await m.start()
  await $.command.run({ command: 'mash', args: '' } as any)
  await settle(m.clock)
  await m.clock.advance(60_000)
  await settle(m.clock)
  const asked = (path: string) => m.requests.filter((r) => new URL(r.url).pathname === path).length
  expect(asked('/api/v1/lobby') > 2).toBe(true)
  expect(asked('/api/v1/lobby/shared-context')).toBe(1)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: 'Shared with you' })).toBeUndefined()
  await ui.unmount()
})

test('the pane has the files teammates shared', async ($, on) => {
  const received = { items: [{ id: 'cx_1', title: 'api-names.md', sender: 'alim' }], next: null }
  const m = machine(on, { '/api/v1/lobby': json(lobby()), '/api/v1/lobby/shared-context': json({ received, source: 'live' }) })
  m.bind($)
  await m.start()
  await $.command.run({ command: 'mash', args: '' } as any)
  await settle(m.clock)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: 'Shared with you' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'alim  api-names.md' })).toBeDefined()
  await ui.unmount()
})

// ---------------------------------------------------------------- the collision hold

const DECISION = {
  v: 1,
  tool_use_id: 'toolu_hold1',
  session_id: 'sess-1',
  at: NOW,
  path: 'src/api/auth.ts',
  level: 'active',
  login: 'alim',
  tool: 'codex',
  claimed: true,
  claimed_by: 'alim',
  claimed_until: NOW + 3_600_000,
}
const decisionFile = { [`${HOME}/.agentmash/decisions/toolu_hold1.json`]: JSON.stringify(DECISION) }
const EDIT = { tool: 'Edit', input: { file_path: `${CWD}/src/api/auth.ts` }, tool_use_id: 'toolu_hold1', approver: 'person' } as any

/** Start the held check, and mount the band once the hold shows. */
async function held($: any, m: any) {
  const check = $.tool.check(EDIT)
  for (let i = 0; i < 50; i++) {
    await m.clock.settle()
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
    if (await ui.find({ key: 'pick-another' })) return { check, ui }
    await ui.unmount()
  }
  throw new Error('the hold never showed')
}

test('the hold shows who is on the file, three buttons and a countdown', async ($, on) => {
  const m = machine(on, { '/api/v1/lobby': json(lobby()) }, { files: decisionFile })
  m.bind($)
  await m.start()
  const { check, ui } = await held($, m)
  expect(await ui.find({ type: 'Text', text: /alim's Codex is editing src\/api\/auth\.ts right now, and it is claimed until/ })).toBeDefined()
  expect(await ui.find({ key: 'ask-agent' })).toBeDefined()
  expect(await ui.find({ key: 'edit-anyway' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Goes ahead in 8 s.' })).toBeDefined()
  await ui.press({ key: 'edit-anyway' })
  expect(await check).toEqual({ decision: 'allow' })
  await ui.unmount()
})

test('"Pick another file" refuses the call with a reason Claude can act on', async ($, on) => {
  const m = machine(on, { '/api/v1/lobby': json(lobby()) }, { files: decisionFile })
  m.bind($)
  await m.start()
  const { check, ui } = await held($, m)
  await ui.press({ key: 'pick-another' })
  const answer: any = await check
  expect(answer.decision).toBe('deny')
  expect(answer.reason).toMatch(/Pick another file for this change/)
  await ui.unmount()
})

test('"Ask alim\'s agent" sends the ask through the inbox, refuses the call, and leaves "Edit anyway" with the person', async ($, on) => {
  const m = machine(on, { '/api/v1/lobby': json(lobby()), '/api/v1/lobby/inbox': json({ id: 'msg_1', state: 'pending' }, 201) }, { files: decisionFile })
  m.bind($)
  await m.start()
  const { check, ui } = await held($, m)
  await ui.press({ key: 'ask-agent' })
  const answer: any = await check
  expect(answer.decision).toBe('deny')
  expect(answer.reason).toMatch(/asked alim's agent/)
  await ui.unmount()
  await settle(m.clock)
  const sent = m.requests.find((r) => r.url.endsWith('/api/v1/lobby/inbox'))
  expect(sent).toBeDefined()
  expect(JSON.parse(sent!.init.body)).toEqual({ to: { user: 'alim', session_id: null }, body: expect.any(String), mode: 'suggest', scope: 'read_only' })
  const after = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await after.find({ type: 'Text', text: /Asked alim's agent about src\/api\/auth\.ts/ })).toBeDefined()
  await after.press({ key: 'edit-anyway-now' })
  expect(m.prompts[0]).toMatch(/chose to edit src\/api\/auth\.ts anyway/)
  await after.unmount()
})

test('with no answer the edit goes ahead after eight seconds, as it does without the mod', async ($, on) => {
  const m = machine(on, { '/api/v1/lobby': json(lobby()) }, { files: decisionFile })
  m.bind($)
  await m.start()
  const { check, ui } = await held($, m)
  await ui.unmount()
  await m.clock.advance(8_000)
  expect(await check).toEqual({ decision: 'allow' })
})

test('a call the room did not warn about, a quieter level, and a run with nobody to ask are never held', async ($, on) => {
  const quiet = { ...DECISION, tool_use_id: 'toolu_quiet', level: 'recent', claimed: false }
  const m = machine(on, {}, { files: { [`${HOME}/.agentmash/decisions/toolu_quiet.json`]: JSON.stringify(quiet) } })
  m.bind($)
  await m.start()
  expect(await $.tool.check({ ...EDIT, tool_use_id: 'toolu_none' })).toEqual({ decision: 'allow' })
  expect(await $.tool.check({ ...EDIT, tool_use_id: 'toolu_quiet' })).toEqual({ decision: 'allow' })
  expect(await $.tool.check({ ...EDIT, approver: undefined })).toEqual({ decision: 'allow' })
})

test('in claude -p nothing is held, and /mash, /teammates and /who are the skills they always were', async ($, on) => {
  const m = machine(on, { '/api/v1/lobby': json(lobby()) }, { files: decisionFile, interactive: false, placed: false })
  m.bind($)
  await m.start()
  expect(await $.tool.check(EDIT)).toEqual({ decision: 'allow' })
  expect(await $.command.run({ command: 'agentmash:teammates', args: '' } as any)).toEqual({ text: 'the agentmash:teammates skill ran' })
  expect(await $.command.run({ command: 'mash', args: '' } as any)).toEqual({ text: 'the mash skill ran' })
  expect(await $.command.run({ command: 'agentmash:who', args: 'src/a.ts' } as any)).toEqual({ text: 'the agentmash:who skill ran' })
})

test('where the pane draws, typing the skill opens the pane at once instead of asking Claude', async ($, on) => {
  const m = machine(on, { '/api/v1/lobby': json(lobby()) })
  m.bind($)
  await m.start()
  expect(await $.command.run({ command: 'agentmash:teammates', args: '' } as any)).toEqual({})
  await settle(m.clock)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await ui.find({ type: 'Text', text: /alim {2}Codex in src\/api\/auth\.ts/ })).toBeDefined()
  await ui.unmount()
})

// ---------------------------------------------------------------- the instant commands

test('/who shows who edited a file and who holds it, and /open gives the cabinet link', async ($, on) => {
  const spaces = { you: 'bob', spaces: [{ id: 'sp_0123456789abcdefghijkl', name: 'Acme', rooms: [{ room_ref: 'rm_1', you_open: true }] }] }
  const m = machine(on, { '/api/v1/lobby': json(lobby()), '/api/v1/lobby/spaces': json(spaces) })
  m.bind($)
  await m.start()
  expect(await $.command.run({ command: 'who', args: 'src/api/auth.ts' } as any)).toEqual({})
  await settle(m.clock)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /One person edited src\/api\/auth\.ts in the last hour/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /alim, 1 minute ago on feat\/auth/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /alim holds it until/ })).toBeDefined()
  await ui.unmount()
  const open: any = await $.command.run({ command: 'open', args: '' } as any)
  expect(open.text).toBe('This space on agentmash.dev: https://agentmash.test/app/s/sp_0123456789abcdefghijkl')
})

test('/impact says what the server counted, an example as an example, and a server that counts none as that', async ($, on) => {
  const stub = { form: 'session', totals: { warnings: { active: 1, stale: 0, parallel: 1, recent: 0, nearby: 0 }, steered: 2, proceeded: 0, proceeded_acknowledged: 0, pending: 0, claims_made: 0, routed_around_claims: 0 }, warnings: [], source: 'stub' }
  const m = machine(on, { '/api/v1/lobby': json(lobby()), '/api/v1/lobby/impact': json(stub) }, { interactive: false, placed: false })
  m.bind($)
  await m.start()
  const said: any = await $.command.run({ command: 'impact', args: '' } as any)
  expect(said.text).toMatch(/^This is an example, not counted numbers/)
  expect(said.text).toMatch(/agentmash this session: warned your agent twice about files other agents were working on, and it steered away both times\./)
})

test('/impact on a server without the impact route says it counts nothing yet', async ($, on) => {
  const m = machine(on, { '/api/v1/lobby': json(lobby()) }, { interactive: false, placed: false })
  m.bind($)
  await m.start()
  const said: any = await $.command.run({ command: 'impact', args: '' } as any)
  expect(said.text).toBe('This agentmash server does not count impact yet, so there are no numbers to show.')
})

test('a signed-out machine is told how to sign in, not that the room is empty', async ($, on) => {
  const m = machine(on, {}, { interactive: false, placed: false, files: { [`${HOME}/.agentmash/user.json`]: '' } })
  m.bind($)
  await m.start()
  const said: any = await $.command.run({ command: 'impact', args: '' } as any)
  expect(said.text).toMatch(/not signed in to agentmash yet. Run npx agentmash login/)
})

// ---------------------------------------------------------------- the spinner and the receipt

test('the spinner says how many teammates are live, and nothing when none are', async ($, on) => {
  const m = machine(on, { '/api/v1/lobby': json(lobby()) })
  on('ui.render', ($: any, e: any) => ({ type: 'Text', props: {}, children: [`${e.props.word}${e.props.suffix}`] }))
  m.bind($)
  await m.start()
  await settle(m.clock)
  const ui = await $.ui.mount({ plugin: 'agentmash', surface: 'terminal', component: 'Spinner', props: { word: 'Thinking', message: null, suffix: '…', mode: 'thinking' } } as any)
  expect(await ui.find({ type: 'Text', text: 'Thinking · 1 teammate live…' })).toBeDefined()
  await ui.unmount()
})

test('the receipt goes to the transcript at the session end when something happened, and nothing is said when nothing did', async ($, on) => {
  const live = { form: 'session', totals: { warnings: { active: 0, stale: 0, parallel: 2, recent: 0, nearby: 0 }, steered: 2, proceeded: 0, proceeded_acknowledged: 0, pending: 0, claims_made: 0, routed_around_claims: 0 }, warnings: [{ level: 'parallel', path: 'src/api/routes.ts', outcome: 'steered', at: '2026-12-03T14:50:00Z', other: { login: 'alim', tool: 'codex' } }], source: 'live' }
  const m = machine(on, { '/api/v1/lobby': json(lobby()), '/api/v1/lobby/impact': json(live) })
  m.bind($)
  await m.start()
  await settle(m.clock)
  await $.session.end({ reason: 'clear', sessionId: 'sess-1', resume: {} } as any)
  expect(m.logs[0]).toMatch(/^agentmash this session: warned your agent twice about files alim's Codex was working on, and it steered away both times\./)
  expect(m.logs[0]).toMatch(/- src\/api\/routes\.ts: PARALLEL EDIT with alim's Codex, steered away/)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /agentmash this session/ })).toBeDefined()
  await ui.unmount()
})

test('no receipt when nothing happened', async ($, on) => {
  const nothing = { form: 'session', totals: { warnings: { active: 0, stale: 0, parallel: 0, recent: 0, nearby: 0 }, steered: 0, proceeded: 0, proceeded_acknowledged: 0, pending: 0, claims_made: 0, routed_around_claims: 0 }, warnings: [], source: 'live' }
  const m = machine(on, { '/api/v1/lobby': json(lobby()), '/api/v1/lobby/impact': json(nothing) })
  m.bind($)
  await m.start()
  await settle(m.clock)
  await $.session.end({ reason: 'prompt_input_exit', sessionId: 'sess-1', resume: {} } as any)
  expect(m.logs).toEqual([])
})
