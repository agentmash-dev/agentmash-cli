// One run of npx agentmash wrapped, told to agentmash.dev when a story is
// made, so we know how many people run it: {v, id, version, agents} and
// nothing else. The id is random, made here the first time and kept in
// ~/.agentmash/wrapped/id; it is tied to no account, address or name, and it
// only lets the server count a machine once a day. The server's side and what
// it keeps are in server/src/wrapped-runs.ts. AGENTMASH_TELEMETRY=0 or
// DO_NOT_TRACK=1 sends nothing. It never holds the story up, never prints and
// never throws.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const TIMEOUT_MS = 2000;
const ID = /^[0-9a-f]{32}$/;
const VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,4}(?:-[0-9A-Za-z.]{1,20})?$/;

/** Whether the person said not to send it. */
export function telemetryOff(vars) {
  return vars.AGENTMASH_TELEMETRY === '0' || /^(?:1|true|yes)$/i.test(String(vars.DO_NOT_TRACK ?? '').trim());
}

/** ~/.agentmash/wrapped/id (under AGENTMASH_HOME when set, as user.json is). */
export function idFile(env) {
  return path.join(env.vars.AGENTMASH_HOME || env.home, '.agentmash', 'wrapped', 'id');
}

/** This machine's random id: the one kept, else a new one written there. null when it can't be kept. */
export function machineId(env) {
  const file = idFile(env);
  try {
    const kept = fs.readFileSync(file, 'utf8').trim();
    if (ID.test(kept)) return kept;
  } catch {
    // none yet
  }
  try {
    const id = crypto.randomBytes(16).toString('hex');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${id}\n`, { mode: 0o600 });
    return id;
  } catch {
    // an id that can't be kept would count this machine again on every run
    return null;
  }
}

/**
 * POST <server>/api/wrapped/run. Resolves whether it was taken (204); false
 * when off, without an id, on any other answer, an error or the timeout.
 * @param {{ env: { home: string, vars: Record<string, string | undefined> }, server: string, version: string, agents: number, fetchImpl?: typeof fetch, timeoutMs?: number }} input
 */
export async function sendRun({ env, server, version, agents, fetchImpl = fetch, timeoutMs = TIMEOUT_MS }) {
  if (telemetryOff(env.vars) || !VERSION.test(String(version))) return false;
  const id = machineId(env);
  if (!id) return false;
  try {
    const res = await fetchImpl(`${server.replace(/\/+$/, '')}/api/wrapped/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', connection: 'close' },
      body: JSON.stringify({ v: 1, id, version, agents: Math.max(0, Math.min(20, Math.round(agents) || 0)) }),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'manual',
    });
    await res.body?.cancel().catch(() => {});
    return res.status === 204;
  } catch {
    return false;
  }
}
