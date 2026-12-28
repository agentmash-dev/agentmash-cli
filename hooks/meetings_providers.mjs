// The note-takers behind one interface. Each has an adapter with the same
// three functions, and whoever reads meetings knows nothing else of them:
//
//   account()               who is signed in: { name, email }
//   endedSince(since, now)  the meetings that ended since then, newest first
//   notes(ids)              the notes of some of them, in one call where the tool takes several
//
// A note is copied field by field: title, times, people, notes, summary and
// link. Whatever else an answer holds is left where it is, so a transcript
// that comes unasked goes no further than this file.
//
// Neither provider publishes the arguments of its tools or the names of the
// fields it answers with. So an adapter sends only arguments that the tool
// itself lists and our own list allows (NOTE_TAKERS in meetings_client.mjs),
// and where a tool, or an argument it cannot do without, is not one we know,
// it stops and says so. It never picks one that looks like it.
//
// Another note-taker is one more entry in NOTE_TAKERS and one in SHAPES.

import { MeetingsError, NOTE_TAKERS, openClient } from './meetings_client.mjs';

const DAY_MS = 24 * 60 * 60_000;
/** A meeting whose end nobody says is taken for over once it began this long ago. */
export const LONG_OVER_MS = 3 * 60 * 60_000;
const PAGES_MOST = 5;
const IDS_A_CALL = 10;
const TITLE_CHARS = 300;
const PEOPLE_MOST = 200;

const SINCE = ['since', 'start_date'];
const UNTIL = ['until', 'end_date'];

/** Which tool reads, and what each field may be called. The first name that is there is taken. */
const SHAPES = {
  granola: {
    read: 'get_meetings',
    id: ['id', 'meeting_id'],
    start: ['start_time', 'date'],
    end: ['end_time'],
    people: ['attendees'],
    notes: ['private_notes', 'notes'],
    link: ['url', 'link'],
  },
  wispr: {
    read: 'get_meeting',
    id: ['id', 'meeting_id'],
    start: ['start_time', 'date'],
    end: ['end_time'],
    people: ['attendees'],
    notes: ['notes'],
    link: ['share_link'],
  },
};

/** The first of `names` that `from` has something under. */
const pick = (from, names) => {
  for (const name of names) if (Object.hasOwn(from, name) && from[name] !== null && from[name] !== '') return from[name];
  return undefined;
};

const textOf = (value) => (typeof value === 'string' ? value : '');
/** A short text on one line, with no control characters in it. */
const line = (value, max = TITLE_CHARS) =>
  textOf(value)
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ')
    .trim()
    .slice(0, max);

function timeOf(value) {
  const at = typeof value === 'string' || typeof value === 'number' ? new Date(value) : null;
  return at && Number.isFinite(at.getTime()) ? at.toISOString() : null;
}

function linkOf(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function peopleOf(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, PEOPLE_MOST).flatMap((person) => {
    const name = line(typeof person === 'string' ? person : person?.name);
    const email = line(typeof person === 'string' ? '' : person?.email);
    return name || email ? [{ name, ...(email ? { email } : {}) }] : [];
  });
}

/** What a tool answered, as an object: its structured content, or its text read as JSON. Null when it is neither. */
function answerOf(result) {
  if (result?.structuredContent && typeof result.structuredContent === 'object') return result.structuredContent;
  for (const part of Array.isArray(result?.content) ? result.content : []) {
    if (part?.type !== 'text' || typeof part.text !== 'string') continue;
    try {
      const value = JSON.parse(part.text);
      if (value && typeof value === 'object') return value;
    } catch {
      // prose around the answer, or an answer that is no JSON at all
    }
  }
  return null;
}

/**
 * The adapter for one note-taker. `store` keeps the sign-in (signInStore in
 * meetings.mjs) and `spend` is asked before every call that reads notes:
 * when it says false, no more are read (spendNoteCall there).
 */
export function openProvider(provider, { store, spend = () => true, ...options }) {
  const { label } = NOTE_TAKERS[provider];
  const shape = SHAPES[provider];
  const client = openClient({ provider, store, ...options });
  let tools = null;

  const changed = (what) => new MeetingsError('changed', `${label} ${what}, so this version of agentmash cannot read your notes there.`);

  /** One of the provider's tools as it describes it: the arguments it takes, and those it cannot do without. */
  async function toolNamed(name) {
    tools ??= await client.listTools();
    const tool = tools.find((t) => t.name === name);
    if (!tool) throw changed(`does not offer ${name}`);
    const schema = tool.inputSchema && typeof tool.inputSchema === 'object' ? tool.inputSchema : {};
    return {
      takes: schema.properties && typeof schema.properties === 'object' ? schema.properties : {},
      needs: Array.isArray(schema.required) ? schema.required : [],
    };
  }

  async function call(name, tool, args) {
    if (tool.needs.some((need) => !Object.hasOwn(args, need))) throw changed(`asks for more than it did when it is sent ${name}`);
    const answer = answerOf(await client.callTool(name, args));
    if (!answer) throw changed(`answers ${name} in a form we do not know`);
    return answer;
  }

  const rowsOf = (answer) => (Array.isArray(answer) ? answer : Array.isArray(answer.meetings) ? answer.meetings : null);

  /** What a list says of a meeting, or null for a row with no id or no time. */
  function meetingOf(row) {
    if (!row || typeof row !== 'object') return null;
    const id = pick(row, shape.id);
    const started = timeOf(pick(row, shape.start));
    const ended = timeOf(pick(row, shape.end));
    if (typeof id !== 'string' || !id || !(started || ended)) return null;
    return { id, title: line(row.title), started_at: started, ended_at: ended, changed_at: timeOf(row.updated_at) };
  }

  return {
    provider,
    label,

    async account() {
      const tool = await toolNamed('get_account_info');
      const answer = await call('get_account_info', tool, {});
      return { name: line(answer.name, 120), email: line(answer.email, 120) };
    },

    /** `since` and `now` in milliseconds. { id, title, started_at, ended_at, changed_at } of each, times as ISO text or null. */
    async endedSince(since, now = Date.now()) {
      const tool = await toolNamed('search_meetings');
      const first = (names) => names.find((name) => Object.hasOwn(tool.takes, name));
      const args = {};
      // A day more than asked, since a provider may go by when a meeting began, or by the day alone in another
      // time zone. What is too old is left out below, by our own clock.
      const dated = (name, at) => (args[name] = tool.takes[name]?.format === 'date' ? new Date(at).toISOString().slice(0, 10) : new Date(at).toISOString());
      if (first(SINCE)) dated(first(SINCE), since - DAY_MS);
      if (first(UNTIL)) dated(first(UNTIL), now + DAY_MS);

      const found = new Map();
      for (let turn = 0; turn < PAGES_MOST; turn++) {
        const answer = await call('search_meetings', tool, args);
        const rows = rowsOf(answer);
        if (!rows) throw changed('answers search_meetings in a form we do not know');
        for (const meeting of rows.map(meetingOf)) if (meeting) found.set(meeting.id, meeting);
        const next = answer.next_cursor;
        if (typeof next !== 'string' || !next || next === args.cursor || answer.has_more === false || !Object.hasOwn(tool.takes, 'cursor')) break;
        args.cursor = next;
      }

      const at = (m) => Date.parse(m.ended_at ?? m.started_at);
      const over = (m) => (m.ended_at ? at(m) <= now : at(m) <= now - LONG_OVER_MS);
      return [...found.values()].filter((m) => at(m) >= since && over(m)).sort((a, b) => at(b) - at(a));
    },

    /** The notes of `ids`, in that order. Fewer when some are not there any more, or when `spend` says to stop. */
    async notes(ids) {
      const tool = await toolNamed(shape.read);
      const several = tool.takes.meeting_ids?.type === 'array';
      if (!several && !Object.hasOwn(tool.takes, 'meeting_id')) throw changed(`takes something new when it is sent ${shape.read}`);
      const size = several ? IDS_A_CALL : 1;
      const found = new Map();
      for (let from = 0; from < ids.length; from += size) {
        const some = ids.slice(from, from + size);
        if (!spend()) break;
        let answer;
        try {
          answer = await call(shape.read, tool, several ? { meeting_ids: some } : { meeting_id: some[0] });
        } catch (err) {
          // one meeting that was deleted, or is not ours to read any more, does not hold up the others
          if (!several && err?.code === 'refused') continue;
          throw err;
        }
        for (const row of rowsOf(answer) ?? [answer]) {
          const meeting = meetingOf(row);
          if (!meeting || !some.includes(meeting.id)) continue; // not one we asked for
          const { changed_at, ...rest } = meeting;
          found.set(meeting.id, {
            ...rest,
            people: peopleOf(pick(row, shape.people)),
            notes: textOf(pick(row, shape.notes)),
            summary: textOf(row.summary),
            link: linkOf(pick(row, shape.link)),
          });
        }
      }
      return ids.flatMap((id) => found.get(id) ?? []);
    },

    close: () => client.close(),
  };
}
