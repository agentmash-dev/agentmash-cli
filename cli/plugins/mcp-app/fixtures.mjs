// Fixture answers for the room view, in the shapes the MCP server's fetches give them (see the interface at
// the top of app.mjs), for the tests and for the screenshots shot.mjs takes. Made-up people and paths; the
// impact answers are the contract's stub examples (docs/plans/surfaces/contract.md).

const minutesAgo = (m) => new Date(Date.now() - m * 60_000).toISOString();
const inMinutes = (m) => new Date(Date.now() + m * 60_000).toISOString();

const members = {
  ok: true,
  data: {
    label: 'acme-web',
    members: [
      { login: 'tomas', display_name: 'Tomas', status: 'offline', sessions: [], last_online_at: minutesAgo(600) },
      {
        login: 'kofi',
        display_name: 'Kofi',
        status: 'working',
        sessions: [
          { agent: 'codex', branch: 'feat/rate-limit', files: ['src/api/auth.ts', 'src/api/limits.ts'], intent: 'never shown', updated_at: minutesAgo(1) },
          { agent: 'cursor', branch: 'feat/rate-limit', files: ['src/middleware/throttle.ts'], updated_at: minutesAgo(4) },
        ],
      },
      { login: 'rin', display_name: 'Rin', is_you: true, status: 'working', sessions: [{ agent: 'claude', branch: 'fix/session-expiry', files: ['src/api/auth.ts', 'src/lib/session.ts', 'src/lib/cookies.ts', 'test/session.test.ts', 'test/cookies.test.ts'] }] },
      { login: 'lena', display_name: 'Lena', status: 'online', sessions: [{ agent: 'gemini', branch: 'main', files: ['docs/api.md'] }] },
    ],
  },
};

const activity = {
  ok: true,
  data: {
    label: 'acme-web',
    hot_files: [
      { file_path: 'src/api/auth.ts', developers: ['kofi', 'rin'], last_touched: minutesAgo(2) },
      { file_path: 'package.json', developers: ['kofi', 'lena'], last_touched: minutesAgo(30), resolution: 'merged' },
    ],
  },
};

const collided = { ok: true, data: { collisions: [{ file_path: 'src/api/auth.ts', theirs: [{ developer: 'kofi', branch: 'feat/rate-limit', task_hint: 'never shown' }] }] } };
const claims = { ok: true, data: { claims: [{ developer: 'kofi', paths: ['src/api/limits.ts', 'src/middleware/'], task: 'never shown', expires_at: inMinutes(95), created_at: minutesAgo(20) }] } };
const shared = { ok: true, data: { count: 4, more: false, newest: [{ sender: 'kofi', title: 'api-names.md' }, { sender: 'lena', title: 'release-checklist.md' }, { sender: 'kofi', title: 'limits.md' }] } };
const tasks = { ok: true, data: { tasks: [{ id: 'T-12', title: 'Rate limit the public API', status: 'in_progress', assignee: 'kofi' }, { id: 'T-15', title: 'Session cookies expire too early', status: 'in_progress', assignee: 'rin' }] } };

export const IMPACT_SESSION = {
  ok: true,
  data: {
    form: 'session',
    session: { id: 's-1', room: 'rm_example', tool: 'claude-code', surface: 'plugin:claude-code', started_at: minutesAgo(50), ended_at: null },
    totals: { warnings: { active: 1, stale: 0, parallel: 1, recent: 0, nearby: 0 }, steered: 2, proceeded: 0, proceeded_acknowledged: 0, pending: 0, claims_made: 1, routed_around_claims: 0 },
    warnings: [],
    generated_at: new Date().toISOString(),
    source: 'live',
  },
};

export const IMPACT_SPACE = {
  ok: true,
  data: {
    form: 'space',
    space: { id: 'sp_0123456789abcdefghijkl', name: 'acme-web' },
    window: { since: minutesAgo(7 * 24 * 60), until: new Date().toISOString() },
    totals: {
      warnings: { active: 3, stale: 2, parallel: 5, recent: 9, nearby: 4 },
      steered: 11, proceeded: 10, proceeded_acknowledged: 2, pending: 2,
      overlaps_to_people: 2, collisions_settled_before_merge: 4, claims_made: 14, routed_around_claims: 6,
      people_active: 1, agents_active: 3, agent_minutes: 1724, parallel_agent_minutes: 512,
    },
    source: 'stub',
  },
};

const space = { id: 'sp_0123456789abcdefghijkl', name: 'acme-web' };
const server = 'https://agentmash.dev';

/** Each case the view draws, as attach's `data`. */
export const ROOM_CASES = {
  busy: { members, activity, collided, claims, tasks, shared, impact: IMPACT_SESSION, space, server },
  alone: {
    members: { ok: true, data: { label: 'side-project', members: [{ login: 'rin', display_name: 'Rin', is_you: true, status: 'working', sessions: [{ agent: 'claude', branch: 'main', files: ['src/index.ts'] }, { agent: 'claude', branch: 'main', files: ['src/cli.ts'] }] }] } },
    activity: { ok: true, data: { label: 'side-project', hot_files: [] } },
    collided: { ok: true, data: { collisions: [] } },
    claims: { ok: true, data: { claims: [] } },
    tasks: { ok: true, data: { tasks: [] } },
    server,
  },
  unreachable: {
    members: { ok: false, reason: 'timeout', detail: 'no answer in 1500 ms' },
    activity: { ok: false, reason: 'timeout', detail: 'no answer in 1500 ms' },
    collided: { ok: false, reason: 'timeout', detail: 'no answer in 1500 ms' },
    server,
  },
};

export const IMPACT_CASES = { space: { impact: IMPACT_SPACE, server } };
