// `agentmash room --demo`: a recorded room, for a venue whose network cannot be
// trusted and for a first look before a repository is connected. The window
// says it is a recording on every frame. The scene is built from the same
// shapes the server and the hooks send, step by step, so the window draws it
// exactly as it draws a real room: a teammate already at work, your agents
// splitting a task, a warning before an edit and the agent going elsewhere, a
// collision that appears and is settled, agents finishing.

const MIN = 60_000;

/** The people and what each one's agents hold at each step. Times are offsets from when the recording starts. */
const PEOPLE = [
  { login: 'damir', display_name: 'Damir', is_you: true },
  { login: 'alim', display_name: 'Alim' },
  { login: 'aru', display_name: 'Aru' },
  { login: 'dias', display_name: 'Dias' },
];

/**
 * The scene, one entry a step: how long it stays, which sessions are open and
 * in which files, the claims standing, collisions, new log entries and new
 * warnings this machine's hooks showed.
 */
const STEPS = [
  {
    hold: 2600,
    sessions: {
      alim: [{ id: 'a1', agent: 'codex', branch: 'feat/session-refresh', files: ['src/api/auth.ts'] }],
      aru: [{ id: 'r1', agent: 'cursor', branch: 'feat/invoices', files: ['web/billing/invoice.tsx', 'web/billing/plans.ts'] }],
    },
    claims: ['a1', 'r1'],
    log: [
      { id: 1, developer: 'alim', session_id: 'a1', event_type: 'edit', file_path: 'src/api/auth.ts', tool: 'codex:apply_patch', ago: 9 * MIN },
      { id: 2, developer: 'aru', session_id: 'r1', event_type: 'edit', file_path: 'web/billing/invoice.tsx', tool: 'cursor:edit', ago: 6 * MIN },
      { id: 3, developer: 'aru', session_id: 'r1', event_type: 'edit', file_path: 'web/billing/plans.ts', tool: 'cursor:edit', ago: 2 * MIN },
    ],
  },
  {
    hold: 3200,
    sessions: {
      damir: [
        { id: 'd1', agent: 'claude', branch: 'main', files: [] },
        { id: 'd2', agent: 'claude', branch: 'main', files: [] },
        { id: 'd3', agent: 'claude', branch: 'main', files: [] },
      ],
    },
    claims: ['a1', 'r1', 'd1', 'd2', 'd3'],
  },
  {
    hold: 2400,
    sessions: {
      damir: [
        { id: 'd1', agent: 'claude', branch: 'main', files: ['src/api/limits.ts'] },
        { id: 'd2', agent: 'claude', branch: 'main', files: ['src/pages/settings.tsx'] },
        { id: 'd3', agent: 'claude', branch: 'main', files: ['test/limits.test.ts'] },
      ],
    },
    claims: ['a1', 'r1', 'd1', 'd2', 'd3'],
    log: [
      { id: 4, developer: 'damir', session_id: 'd1', event_type: 'edit', file_path: 'src/api/limits.ts', tool: 'claude:Edit' },
      { id: 5, developer: 'damir', session_id: 'd2', event_type: 'edit', file_path: 'src/pages/settings.tsx', tool: 'claude:Write' },
      { id: 6, developer: 'damir', session_id: 'd3', event_type: 'edit', file_path: 'test/limits.test.ts', tool: 'claude:Write' },
    ],
  },
  {
    hold: 4200,
    claims: ['a1', 'r1', 'd1', 'd2', 'd3'],
    local: [{ id: 'w1', session: 'd1', tool: 'claude', level: 'active', file: 'src/api/auth.ts', other: { login: 'alim', tool: 'codex' } }],
  },
  {
    hold: 4200,
    sessions: {
      damir: [
        { id: 'd1', agent: 'claude', branch: 'main', files: ['src/api/session.ts', 'src/api/limits.ts'] },
        { id: 'd2', agent: 'claude', branch: 'main', files: ['src/pages/settings.tsx'] },
        { id: 'd3', agent: 'claude', branch: 'main', files: ['test/limits.test.ts'] },
      ],
    },
    claims: ['a1', 'r1', 'd1', 'd2', 'd3', 'd1b'],
    log: [{ id: 7, developer: 'damir', session_id: 'd1', event_type: 'edit', file_path: 'src/api/session.ts', tool: 'claude:Edit' }],
  },
  {
    hold: 4200,
    sessions: {
      aru: [{ id: 'r1', agent: 'cursor', branch: 'feat/invoices', files: ['src/pages/settings.tsx', 'web/billing/invoice.tsx'] }],
    },
    claims: ['a1', 'r1', 'd1', 'd2', 'd3', 'd1b'],
    collisions: [{ file_path: 'src/pages/settings.tsx', theirs: [{ developer: 'aru' }] }],
    log: [{ id: 8, developer: 'aru', session_id: 'r1', event_type: 'edit', file_path: 'src/pages/settings.tsx', tool: 'cursor:edit' }],
  },
  {
    hold: 4200,
    sessions: {
      aru: [{ id: 'r1', agent: 'cursor', branch: 'feat/invoices', files: ['web/billing/plans.ts', 'web/billing/invoice.tsx'] }],
    },
    claims: ['a1', 'r1', 'd1', 'd2', 'd3', 'd1b'],
    log: [{ id: 9, developer: 'aru', session_id: 'r1', event_type: 'edit', file_path: 'web/billing/plans.ts', tool: 'cursor:edit' }],
  },
  {
    hold: 3000,
    sessions: { alim: [] },
    claims: ['r1', 'd1', 'd2', 'd3', 'd1b'],
    log: [{ id: 10, developer: 'alim', session_id: 'a1', event_type: 'session_end', tool: 'codex' }],
  },
  {
    hold: 3000,
    sessions: {
      damir: [
        { id: 'd1', agent: 'claude', branch: 'main', files: ['src/api/session.ts', 'src/api/limits.ts'] },
        { id: 'd2', agent: 'claude', branch: 'main', files: ['src/pages/settings.tsx'] },
      ],
    },
    claims: ['r1', 'd1', 'd2', 'd1b'],
    log: [{ id: 11, developer: 'damir', session_id: 'd3', event_type: 'session_end', tool: 'claude' }],
  },
];

/** Every claim the scene uses: whose, which session, the task's sentence, its files, and how old it is at the start. */
const CLAIMS = {
  a1: { developer: 'alim', session_id: 'a1', task: 'rotate refresh tokens on every use', paths: ['src/api/auth.ts'], age: 24 * MIN, ttl: 120 * MIN },
  r1: { developer: 'aru', session_id: 'r1', task: 'new invoice layout', paths: ['web/billing/invoice.tsx', 'web/billing/plans.ts'], age: 71 * MIN, ttl: 120 * MIN },
  d1: { developer: 'damir', session_id: 'd1', task: 'rate limiter middleware', paths: ['src/api/limits.ts'], age: 0, ttl: 90 * MIN },
  d2: { developer: 'damir', session_id: 'd2', task: 'settings page for the limits', paths: ['src/pages/settings.tsx'], age: 0, ttl: 90 * MIN },
  d3: { developer: 'damir', session_id: 'd3', task: 'tests for the limiter', paths: ['test/limits.test.ts'], age: 0, ttl: 60 * MIN },
  d1b: { developer: 'damir', session_id: 'd1', task: 'session helper beside auth.ts', paths: ['src/api/session.ts'], age: 0, ttl: 60 * MIN },
};

/** This week's counted numbers for the recorded space, in the impact contract's shape. They add up as live ones must. */
const IMPACT = {
  form: 'space',
  space: { id: 'sp_demo', name: 'acme-web' },
  totals: { warnings: { active: 3, stale: 1, parallel: 4, recent: 6, nearby: 2 }, steered: 9, proceeded: 5, proceeded_acknowledged: 1, pending: 2 },
  source: 'demo',
};

/**
 * A reader that plays the scene: each `read()` gives the next step's reading,
 * and `interval(i)` how long that step stays. It holds the last step.
 */
export function demoReader({ now = () => Date.now() } = {}) {
  const start = now();
  const madeAt = new Map();
  let i = -1;
  // what stands carries over: a step names only what changed
  const sessions = {};
  const log = [];
  const local = [];
  return {
    hold: () => STEPS[Math.max(0, i)].hold,
    done: () => i >= STEPS.length - 1,
    read: async () => {
      i = Math.min(i + 1, STEPS.length - 1);
      const step = STEPS[i];
      const at = now();
      Object.assign(sessions, step.sessions ?? {});
      for (const e of step.log ?? []) if (!log.some((x) => x.id === e.id)) log.push({ ...e, ts: at - (e.ago ?? 0) });
      for (const w of step.local ?? []) if (!local.some((x) => x.id === w.id)) local.push({ ...w, at });
      const claims = (step.claims ?? []).map((id) => {
        const c = CLAIMS[id];
        if (!madeAt.has(id)) madeAt.set(id, (i === 0 ? start : at) - c.age);
        const created = madeAt.get(id);
        return { id, developer: c.developer, session_id: c.session_id, task: c.task, paths: c.paths, created_ts: created, expires_ts: created + c.ttl };
      });
      const members = PEOPLE.map((p) => {
        const open = sessions[p.login] ?? [];
        return { ...p, status: open.length ? 'working' : p.login === 'dias' ? 'offline' : 'online', sessions: open };
      });
      return {
        demo: true,
        members: { label: 'acme-web', members },
        activity: { label: 'acme-web', you: ['damir'], events: log.map((e) => ({ ...e })), claims },
        collisions: { collisions: step.collisions ?? [] },
        impact: IMPACT,
        local: local.map((w) => ({ ...w })),
      };
    },
  };
}
