// Model ids as agents write them -> the name, family and logo a slide shows.
// claude-opus-5-5 is "Claude Opus 5.5" (Claude, claude.svg); gpt-5.5 and the
// o-series are GPT (chat-gpt.svg); gemini-* is Gemini; Cursor's own models
// (Composer, cursor-small, auto) are Composer with Cursor's mark. Anything
// else keeps a readable form of its id and the logo of the agent it ran in.

const AGENT_LOGO = { 'claude-code': 'claude-code', codex: 'codex', cursor: 'cursor', gemini: 'gemini', antigravity: 'antigravity' };

/** 'opus' -> 'Opus'; 'gpt' -> 'GPT'; numbers and short codes as written */
function word(w) {
  if (/^(gpt|ai|xl|xs|cli|ui)$/i.test(w)) return w.toUpperCase();
  if (/^\d/.test(w)) return w;
  return w[0].toUpperCase() + w.slice(1);
}

/**
 * 'claude-3-5-sonnet' -> 'Claude 3.5 Sonnet'; 'gemini-2.5-pro' -> 'Gemini 2.5 Pro'.
 * Runs of single numbers join with dots (versions written with dashes).
 */
function title(id) {
  const parts = id.split(/[-_\s]+/).filter(Boolean);
  const out = [];
  for (const p of parts) {
    const prev = out[out.length - 1];
    if (/^\d+$/.test(p) && prev && /^\d+(\.\d+)*$/.test(prev) && p.length <= 2) out[out.length - 1] = `${prev}.${p}`;
    else out.push(p);
  }
  return out.map(word).join(' ');
}

/** Strip what does not name the model: provider prefixes, date stamps, context tags. */
export function cleanId(raw) {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/^(models\/|anthropic\/|openai\/|google\/|vertex_ai\/|bedrock\/)/, '')
    .replace(/^(us|eu|apac)\.anthropic\./, '')
    .replace(/\[[^\]]*\]$/, '')
    .replace(/[-@]\d{8}(-v\d+(:\d+)?)?$/, '')
    .replace(/-v\d+:\d+$/, '')
    .replace(/-latest$/, '');
}

/**
 * @param {string} raw the id the agent wrote
 * @param {import('./types').AgentId} agent the agent it ran in
 * @returns {{ key: string, name: string, family: string, familyName: string, logo: import('./types').LogoKey }}
 */
export function normalizeModel(raw, agent) {
  const id = cleanId(raw);
  if (!id || id === 'unknown' || id === '<synthetic>') {
    return { key: `unknown:${agent}`, name: 'unknown', family: `other:${agent}`, familyName: 'unknown', logo: AGENT_LOGO[agent] };
  }
  if (id.startsWith('claude')) {
    // claude-opus-4-1 and claude-4.1-opus are one model: order is family, tier, version in the name
    return { key: id, name: title(id), family: 'claude', familyName: 'Claude', logo: 'claude' };
  }
  if (/^(gpt|chatgpt|o\d|codex)/.test(id)) {
    // GPT-5.5, GPT-5 Codex, o4-mini: GPT keeps its dash before the version, the o-series stays lowercase
    let name;
    if (/^o\d/.test(id)) name = id;
    else if (/^codex/.test(id)) name = title(id);
    else {
      const m = id.match(/^(chat)?gpt-?(\d+(\.\d+)?[a-z]?)(.*)$/);
      name = m ? `${m[1] ? 'ChatGPT' : 'GPT'}-${m[2]}${m[4] ? ` ${title(m[4].replace(/^-/, ''))}` : ''}` : title(id);
    }
    return { key: id, name, family: 'gpt', familyName: 'GPT', logo: 'chatgpt' };
  }
  if (id.startsWith('gemini') || id.startsWith('gemma')) {
    return { key: id, name: title(id), family: 'gemini', familyName: 'Gemini', logo: 'gemini' };
  }
  if (/^(composer|cursor|auto$|cheetah)/.test(id)) {
    return { key: id, name: id === 'auto' ? 'Auto' : title(id), family: 'composer', familyName: 'Composer', logo: 'cursor' };
  }
  const name = title(id);
  return { key: id, name, family: `other:${agent}`, familyName: name, logo: AGENT_LOGO[agent] };
}
