// The words of the person's own prompts, counted only when they said yes.
//
// A prompt is what the person typed to an agent: in Claude Code a user line
// that is not a tool's output, not a note Claude Code adds (isMeta, compact
// summaries, command wrappers, hook and background-task messages, the
// interruption marker) and not a subagent's prompt, which an agent wrote; in
// Codex a user message that is not the context Codex adds (AGENTS.md, the
// environment). The text is read one prompt at a time and leaves as counts:
// a map of words and a map of whole prompts of at most four words. Nothing
// here logs, prints or stores text, and only the top word, three phrases and
// the number of prompts leave the counter.
//
// Claude Code's transcripts are gigabytes, almost all tool output, so the
// prompts are found the way the usage is (claude.mjs): the readers jump from
// one `"type":"user"` to the next with Buffer.indexOf and skip a tool's output
// by its marker near the start of the line, without parsing it. A resumed
// session copies earlier prompts into a new file under the same uuid, and two
// copies can be read by two workers, so the workers only say where each
// prompt is (uuid, file, bytes) and the main thread reads each uuid once.
//
// Not the person's words either, so not counted: a message the app or another
// session wrote (a line whose turnOrigin is not "human": a session's brief, a
// side session's report, an automatic continuation), text pasted into the
// desktop app (its <pasted_content> blocks, like code), and an answer picked
// from what the agent offered rather than written (the app's "continue" and
// "try again", a closing question's "да, выпускай", "1"), which still counts
// as a message sent. Nor is a prompt whose prose runs past 2,000 characters:
// that is pasted (a spec, a draft, another agent's text), not typed. On the
// machine this was built on, 5 of 905 typed prompts were longer than that, and
// pasted ones from before the app marked pastes ran to 15,000.

import fs from 'node:fs';

// NLTK's English and Russian lists, contractions also without the apostrophe,
// and the ё spellings Russian is typed both with and without.
const STOPWORDS = new Set(
  (
    "a about above after again against ain all am an and any are aren aren't as at be because been before being below between both but by can can't cannot " +
    "couldn couldn't could d did didn didn't do does doesn doesn't doing don don't dont down during each few for from further had hadn hadn't has hasn hasn't have " +
    "haven haven't having he he'd he'll he's her here here's hers herself him himself his how how's i i'd i'll i'm i've im ive if in into is isn isn't isnt it it'd " +
    "it'll it's its itself just let's ll m ma me mightn mightn't more most mustn mustn't my myself needn needn't no nor not now o of off on once only or other ought " +
    "our ours ourselves out over own re s same shan shan't she she'd she'll she's should should've shouldn shouldn't so some such t than that that'll that's thats " +
    "the their theirs them themselves then there there's these they they'd they'll they're they've this those through to too under until up ve very was wasn " +
    "wasn't we we'd we'll we're we've were weren weren't what what's when when's where where's which while who who's whom why why's will with won won't wont " +
    "would wouldn wouldn't y you you'd you'll you're you've your yours yourself yourselves " +
    'и в во не что он на я с со как а то все всё она так его но да ты к у же вы за бы по только ее её мне было вот от меня еще ещё нет о из ему теперь когда ' +
    'даже ну вдруг ли если уже или ни быть был него до вас нибудь опять уж вам ведь там потом себя ничего ей может они тут где есть надо ней для мы тебя их ' +
    'чем была сам чтоб без будто чего раз тоже себе под будет ж тогда кто этот того потому этого какой совсем ним здесь этом один почти мой тем чтобы нее неё ' +
    'сейчас были куда зачем всех никогда можно при наконец два об другой хоть после над больше тот через эти нас про всего них какая много разве три эту моя ' +
    'впрочем хорошо свою этой перед иногда лучше чуть том нельзя такой им более всегда конечно всю между это'
  ).split(' ')
);

/** Placeholders Claude Code puts where an image or a long paste went. */
const PLACEHOLDER = /\[(?:Image|Pasted text) #\d+[^\]\n]*\]/g;
const REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
// the desktop app wraps a paste as <pasted_content id="d112">...</pasted_content id="d112">
const PASTED = /<pasted_content\b[^>]*>[\s\S]*?<\/pasted_content\b[^>]*>/g;
const PUNCT_EDGES = /^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu;
const WORD_CHUNK = /^[\p{L}\p{M}'-]*$/u;

/**
 * What the person typed, from a prompt's text, or null when the text is not
 * theirs: a command or its output in Claude Code's wrapper tags, a hook's or a
 * background task's message, the caveat Claude Code adds before command
 * output, the interruption marker, a compact summary, or nothing at all.
 * @param {string} raw
 * @returns {string | null}
 */
export function typedText(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.replace(REMINDER, ' ').replace(PASTED, ' ').replace(PLACEHOLDER, ' ').trim();
  if (!text) return null;
  if (text.startsWith('Caveat:') || text.startsWith('[Request interrupted') || text.startsWith('This session is being continued from a previous conversation')) return null;
  // <command-name>, <local-command-stdout>, <bash-input>, <task-notification>, <environment_context>, ...: a whole element is never typed
  const tag = /^<([A-Za-z][\w-]*)[^>]*>/.exec(text);
  if (tag && text.includes(`</${tag[1]}>`)) return null;
  // Codex adds the repository's AGENTS.md as a user message
  if (text.startsWith('# AGENTS.md instructions') || text.includes('<INSTRUCTIONS>')) return null;
  return text;
}

/**
 * The person's text in one parsed Claude Code line, or null. A line that has
 * an origin says who wrote it ({"kind":"human"} for the person); older lines
 * have none, and the flags and the text decide.
 * @param {any} o
 * @returns {string | null}
 */
export function claudePromptText(o) {
  if (o?.type !== 'user' || o.isMeta || o.isSidechain || o.isCompactSummary || o.isVisibleInTranscriptOnly || o.toolUseResult) return null;
  if (o.origin && o.origin.kind !== 'human') return null;
  // host_synthetic (a brief or a report another session wrote), sdk, auto_continuation: the app's text
  if (typeof o.turnOrigin === 'string' && o.turnOrigin !== 'human') return null;
  if (o.promptSource === 'system') return null;
  const c = o.message?.content;
  if (typeof c === 'string') return typedText(c);
  if (!Array.isArray(c) || c.some((b) => b?.type === 'tool_result')) return null;
  return typedText(c.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n'));
}

const USER = Buffer.from('"type":"user"');
const TOOL_RESULT = Buffer.from('"tool_result"');
// a tool result's marker sits in its line's first few hundred bytes (all 155,791 on the machine this was built on)
const HEAD = 2048;

/**
 * Where the person's prompts are in one transcript: { uuid, start, end } per
 * prompt line in the period. Lines are parsed only to decide; no text is kept.
 * @param {Buffer} buf
 * @param {{ start: number, end: number }} range
 * @param {{ uuid: string, start: number, end: number }[]} out
 */
export function scanClaudePrompts(buf, range, out = []) {
  let pos = 0;
  while ((pos = buf.indexOf(USER, pos)) !== -1) {
    const s = buf.lastIndexOf(10, pos) + 1;
    let e = buf.indexOf(10, pos);
    if (e === -1) e = buf.length;
    pos = e;
    // a tool's output, nearly every byte of a transcript: skipped without parsing
    if (buf.subarray(s, Math.min(e, s + HEAD)).indexOf(TOOL_RESULT) !== -1) continue;
    const o = parse(buf, s, e);
    const t = Date.parse(o?.timestamp);
    if (!(t >= range.start && t < range.end) || claudePromptText(o) === null) continue;
    out.push({ uuid: typeof o.uuid === 'string' ? o.uuid : '', start: s, end: e });
  }
  return out;
}

function parse(buf, s, e) {
  try {
    return JSON.parse(buf.toString('utf8', s, e));
  } catch {
    return null; // a line cut off mid-write: the session is still running
  }
}

/**
 * Count the prompts scanClaudePrompts found, each uuid once (a resumed
 * session's copy has the same uuid and the same text). Each line is read on
 * its own and goes out of scope once counted.
 * @param {{ path: string, uuid: string, start: number, end: number }[]} found
 * @param {(text: string) => void} add
 */
export function countClaudePrompts(found, add) {
  const sorted = [...found].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.start - b.start));
  const seen = new Set();
  const byFile = new Map();
  for (const p of sorted) {
    if (p.uuid) {
      if (seen.has(p.uuid)) continue;
      seen.add(p.uuid);
    }
    if (!byFile.has(p.path)) byFile.set(p.path, []);
    byFile.get(p.path).push(p);
  }
  for (const [file, list] of byFile) {
    let fd;
    try {
      fd = fs.openSync(file, 'r');
    } catch {
      continue; // gone since it was scanned
    }
    try {
      for (const p of list) {
        const buf = Buffer.allocUnsafe(p.end - p.start);
        if (fs.readSync(fd, buf, 0, buf.length, p.start) !== buf.length) continue;
        const o = parse(buf, 0, buf.length);
        // the line must still be the one found: the file only ever grows at its end
        if (p.uuid && o?.uuid !== p.uuid) continue;
        const text = claudePromptText(o);
        if (text !== null) add(text);
      }
    } finally {
      fs.closeSync(fd);
    }
  }
}

/**
 * One Codex rollout line, if it holds a prompt: its text goes to add. A
 * rollout with user_message events has the typed text there (the response
 * item beside it would count it twice); one without has only response items,
 * among them the context Codex adds, which typedText leaves out.
 * @param {string} line
 * @param {{ start: number, end: number }} range
 * @param {boolean} events whether the rollout has user_message events
 * @param {(text: string) => void} add
 */
export function codexPrompt(line, range, events, add) {
  let o;
  try {
    o = JSON.parse(line);
  } catch {
    return;
  }
  const t = Date.parse(o?.timestamp);
  if (!(t >= range.start && t < range.end)) return;
  const p = o.payload;
  let text = null;
  if (events) {
    if (o.type === 'event_msg' && p?.type === 'user_message') text = typedText(p.message);
  } else if (o.type === 'response_item' && p?.type === 'message' && p.role === 'user' && Array.isArray(p.content)) {
    text = typedText(p.content.filter((b) => b?.type === 'input_text' && typeof b.text === 'string').map((b) => b.text).join('\n'));
  }
  if (text !== null) add(text);
}

/** A rollout's prompt lines, cheaply: the substring each kind of prompt line must hold. */
export const codexPromptMarker = (events) => (events ? '"user_message"' : '"role":"user"');

/** A prompt's text without its code: fenced and inline code is pasted, not typed. */
const proseOf = (text) => text.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`[^`\n]*`/g, ' ');

/** Prose longer than this was pasted, not typed. */
const TYPED_MAX = 2000;

/** The words of a text that count: letters and apostrophes, lowercased, stopwords and code left out. */
export function wordsOf(text) {
  const out = [];
  const prose = proseOf(text).toLowerCase().replace(/[’‘`]/g, "'");
  for (const chunk of prose.split(/\s+/)) {
    const core = chunk.replace(PUNCT_EDGES, '');
    // a path, an address, a number or an identifier is not a word
    if (!core || !WORD_CHUNK.test(core)) continue;
    for (const part of core.split('-')) {
      const word = part.replace(/^'+|'+$/g, '');
      if ([...word].length < 2 || STOPWORDS.has(word) || STOPWORDS.has(word.replaceAll('ё', 'е'))) continue;
      out.push(word);
    }
  }
  return out;
}

// Whole answers that pick what the agent offered: the desktop app's buttons and the usual go-aheads.
const PICKS = new Set(
  (
    'continue|try again|retry|go on|go ahead|proceed|go|next|do it|do it here|new session|ok|okay|yes|yep|yeah|sure|' +
    'да|ок|окей|ага|давай|продолжай|продолжи|дальше|го'
  ).split('|')
);
// a yes with a few words after it: "да, выпускай", "yes, merge it"
const YES = /^(?:yes|yeah|yep|ok|okay|sure|да|ок|окей|ага|давай)(?:[,.!:]\s*|\s+)\S/u;

/**
 * Whether a prompt only picks what the agent offered: a button's words, a
 * go-ahead, a yes with at most three words after it, an option's number.
 * Such a prompt was sent, so it is a message, but its words are not counted.
 * @param {string} text
 */
export function isPick(text) {
  const s = text.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().replace(/[\s\p{P}]+$/u, '');
  if (!s) return false;
  if (/^[\p{N}\p{P}\s]+$/u.test(s) || /^(?:option|вариант|#)\s*\p{N}+$/u.test(s)) return true;
  if (PICKS.has(s)) return true;
  return s.split(' ').length <= 4 && YES.test(s);
}

/** A whole prompt of one to four words, normalized, or null: lowercase, single spaces, no trailing punctuation. */
export function phraseOf(text) {
  const s = text.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().replace(/[\s\p{P}]+$/u, '');
  if (!s) return null;
  const parts = s.split(' ');
  if (parts.length > 4) return null;
  let words = 0;
  for (const part of parts) {
    const core = part.replace(PUNCT_EDGES, '');
    if (!WORD_CHUNK.test(core)) return null;
    if (/\p{L}/u.test(core)) words++;
  }
  return words ? s : null;
}

/**
 * The counter the readers feed, one prompt at a time. It keeps a count per
 * word and a count per short prompt (four words at most), nothing else.
 */
export function createWordCounter() {
  const words = new Map();
  const phrases = new Map();
  let prompts = 0;
  return {
    /** @param {string} text one prompt the person typed */
    add(text) {
      prompts++;
      // sent, but not words the person wrote: an answer picked from the agent's offer, or a paste
      if (isPick(text) || proseOf(text).trim().length > TYPED_MAX) return;
      for (const w of wordsOf(text)) words.set(w, (words.get(w) ?? 0) + 1);
      const phrase = phraseOf(text);
      if (phrase) phrases.set(phrase, (phrases.get(phrase) ?? 0) + 1);
    },
    /** @returns {import('./types').Words | null} null when no word was counted */
    result() {
      let top = null;
      for (const [word, count] of words) {
        if (!top || count > top.count || (count === top.count && word < top.word)) top = { word, count };
      }
      if (!top) return null;
      const best = [...phrases]
        .filter(([, count]) => count >= 2)
        .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
        .slice(0, 3)
        .map(([text, count]) => ({ text, count }));
      return { top, phrases: best, prompts };
    },
  };
}
