// The words every surface says impact and cabinet links in, copied here
// because a mod imports only files of its own plugin (no Node, nothing outside
// the plugin folder), and overview.md asks for the same numbers in the same
// words in the receipt, the pane, the MCP App and the cabinet.
//
//   buildReceipt   hooks/lib.mjs buildReceipt, line for line: the session's receipt
//   cabinetUrl     hooks/mcp_render.mjs cabinetUrl: the one scheme for a link into the cabinet
//   weekLines      the space form of the impact tool's renderer (renderImpact in
//                  hooks/mcp_render.mjs on feat/surfaces-server-impl): warnings
//                  "steered away" and "went ahead", minutes "with two or more agents at once"
//
// cli/test/claude-code-mod.test.mjs runs the first two beside the originals over
// the same answers and fails when they differ, so a change of wording there
// cannot leave the mod saying something else.

const RECEIPT_LABELS = { active: 'ACTIVE COLLISION', stale: 'STALE READ', parallel: 'PARALLEL EDIT', recent: 'RECENT EDIT', nearby: 'NEARBY EDIT' };
const RECEIPT_TOOLS = { 'claude-code': 'Claude Code', codex: 'Codex', cursor: 'Cursor', gemini: 'Gemini', copilot: 'Copilot', opencode: 'OpenCode', other: 'agent' };
const RECEIPT_LINES = 3;

const countOf = (n) => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

function receiptWhose(other, you) {
  if (!other || typeof other !== 'object' || typeof other.login !== 'string' || !/^[A-Za-z0-9-]{1,39}$/.test(other.login)) return null;
  const tool = RECEIPT_TOOLS[other.tool] ?? 'agent';
  if (you && other.login.toLowerCase() === String(you).toLowerCase()) return tool === 'agent' ? 'another agent of yours' : `your other ${tool}`;
  return `${other.login}'s ${tool}`;
}

const receiptPath = (p) => String(p ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 120) || 'a file';

/** The session's receipt, as hooks/lib.mjs buildReceipt writes it: a sentence and at most three lines, or null. */
export function buildReceipt(answer, { you = null } = {}) {
  const totals = answer?.totals;
  if (!totals || typeof totals !== 'object') return null;
  const steered = countOf(totals.steered);
  const proceeded = countOf(totals.proceeded);
  const settled = steered + proceeded;
  if (settled === 0) return null;
  const list = (Array.isArray(answer.warnings) ? answer.warnings : []).filter((w) => w && (w.outcome === 'steered' || w.outcome === 'proceeded'));
  const whose = [...new Set(list.map((w) => receiptWhose(w.other, you)))];
  const about =
    whose.length === 1 && whose[0] ? `about files ${whose[0]} was working on` : whose.length === 2 && whose.every(Boolean) ? `about files ${whose[0]} and ${whose[1]} were working on` : 'about files other agents were working on';
  const did =
    proceeded === 0
      ? settled === 1
        ? 'and it steered away from that file'
        : `and it steered away ${settled === 2 ? 'both times' : 'every time'}`
      : steered === 0
        ? settled === 1
          ? 'and it went ahead with the edit'
          : `and it went ahead ${settled === 2 ? 'both times' : 'every time'}`
        : `it steered away ${times(steered)} and went ahead ${times(proceeded)}`;
  const routed = countOf(totals.routed_around_claims);
  const claims = routed > 0 ? `, and other agents went around a file it claimed ${times(routed)}` : '';
  const sentence = `agentmash this session: warned your agent ${times(settled)} ${about}${proceeded > 0 && steered > 0 ? '; ' : ', '}${did}${claims}.`;
  const newest = list.slice().reverse();
  const shown = newest.length > RECEIPT_LINES ? newest.slice(0, RECEIPT_LINES - 1) : newest;
  const lines = shown.map((w) => {
    const label = RECEIPT_LABELS[w.level] ?? 'WARNING';
    const who = receiptWhose(w.other, you);
    return `- ${receiptPath(w.path)}: ${label}${who ? ` with ${who}` : ''}, ${w.outcome === 'steered' ? 'steered away' : 'went ahead'}`;
  });
  if (newest.length > shown.length) lines.push(`- and ${newest.length - shown.length} more`);
  return [sentence, ...lines].join('\n');
}

const CABINET_PAGES = ['people', 'tasks', 'chat', 'live', 'changes', 'collisions', 'history', 'settings'];

/** A link into the cabinet, as hooks/mcp_render.mjs cabinetUrl makes it: `{server}/app/s/<space id>[/<page>]`, or `{server}/app`. */
export function cabinetUrl(server, space, page = null) {
  const base = `${String(server ?? '').replace(/\/+$/, '')}/app`;
  const id = typeof space?.id === 'string' && /^sp_[A-Za-z0-9_-]{1,64}$/.test(space.id) ? space.id : null;
  if (!id) return base;
  const tail = page && (CABINET_PAGES.includes(page) || /^tasks\/T-\d{1,9}$/.test(page)) ? `/${page}` : '';
  return `${base}/s/${id}${tail}`;
}

const LEVELS = ['active', 'stale', 'parallel', 'recent', 'nearby'];
const count = (value) => (Number.isFinite(value) && value > 0 ? Math.round(value) : 0);
const number = (value) => count(value).toLocaleString('en-US');
const timesN = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${number(n)} times`);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What became of the warnings, as the impact renderer says it: "agentmash showed N warnings before edits: …". */
export function outcomes(totals, agents) {
  const t = totals ?? {};
  const warnings = LEVELS.reduce((sum, level) => sum + count(t.warnings?.[level]), 0);
  const ack = count(t.proceeded_acknowledged) ? ` (${number(t.proceeded_acknowledged)} after an acknowledgment in strict mode)` : '';
  const pending = count(t.pending) ? `, and ${number(t.pending)} ${count(t.pending) === 1 ? 'is' : 'are'} still open` : '';
  return `agentmash showed ${plural(warnings, 'warning')} before edits: ${agents} steered away ${timesN(count(t.steered))} and went ahead ${timesN(count(t.proceeded))}${ack}${pending}.`;
}

/** The space's week in the renderer's words: the outcomes, then the minutes, or one sentence for a real zero. */
export function weekLines(totals) {
  const t = totals ?? {};
  const warnings = LEVELS.reduce((sum, level) => sum + count(t.warnings?.[level]), 0);
  if (warnings === 0 && count(t.agent_minutes) === 0 && count(t.claims_made) === 0) return ['This week agentmash counted no agent at work in this space and showed no warnings.'];
  return [
    `This week ${outcomes(t, 'agents')}`,
    `${number(t.agent_minutes)} agent-minutes, ${number(t.parallel_agent_minutes)} of them with two or more agents at once.`,
  ];
}

/** What an example answer is said with, in the renderer's words. */
export const STUB_LEAD = 'This is an example, not counted numbers: this agentmash server answers with a fixed sample until it counts impact.';
