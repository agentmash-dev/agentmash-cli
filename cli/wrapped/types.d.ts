// The one object every slide is drawn from. metrics.mjs computes it from the
// events the source readers find on this machine; sample.mjs holds the design
// file's sample values in the same shape, so `--sample`, the landing page and
// the QA harness draw the design exactly. Slides only read and format these
// fields: anything a slide shows that is not here is a constant of the design.

export type AgentId = 'claude-code' | 'codex' | 'cursor' | 'gemini' | 'antigravity';

/** Keys of the LOGOS map the page attaches through img[data-logo]. */
export type LogoKey = AgentId | 'claude' | 'chatgpt' | 'agentmash';

/** A local calendar day, 'YYYY-MM-DD', in the machine's timezone. */
export type Day = string;

/** Tokens of one call or of a sum of calls. total = the five parts. */
export interface Tokens {
  total: number;
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
  reasoning: number;
}

export interface Period {
  start: Day;
  end: Day;
  /** Calendar days from start to end, both included. */
  days: number;
  /** Fewer than 300 days: the copy says "since <sinceLabel>" where it would say "this year". */
  short: boolean;
  /** 'Nov 6' */
  sinceLabel: string;
  /** The first day with token counts: later than start when the activity before it comes from the agents' prompt logs. */
  tokensSince: Day;
  /** 'Sep 21' */
  tokensSinceLabel: string;
  /**
   * When the person started with agents (Claude Code's own record of its first
   * token or first start), only when earlier than start; Jan 1 when it was
   * before this year. null otherwise.
   */
  firstUse: Day | null;
  /** 'Jan 9', or null with firstUse. */
  firstUseLabel: string | null;
  /** The first use was before this year: the cover says "your year with agents". */
  allYear: boolean;
}

export interface AgentStat {
  id: AgentId;
  /** 'Claude Code', 'Codex', 'Cursor', 'Gemini CLI', 'Antigravity' */
  name: string;
  logo: LogoKey;
  /** Where it was read from, the counting slide's second line: '~/.claude/projects', 'cursor.com, your session' */
  source: string;
  /** null when the agent's store has no token counts (sessions and days only). */
  tokens: number | null;
  /** Of all counted tokens, 0..1; 0 when tokens is null. */
  share: number;
  breakdown: Tokens | null;
  sessions: number;
  activeDays: number;
  firstDay: Day;
  lastDay: Day;
  /** First to last event of one session, a gap over 30 minutes splitting it. */
  longestSessionMs: number;
  /** The most tokens one session of this agent used. */
  biggestSessionTokens: number;
  /** Months of the period in which this agent had the most tokens. */
  monthsWon: number;
}

export interface ModelStat {
  /** The id as the agent wrote it: 'claude-opus-5-5' */
  id: string;
  /** 'Claude Opus 5.5' */
  name: string;
  /** 'claude' | 'gpt' | 'gemini' | 'composer' | 'other:<agent>' */
  family: string;
  /** 'Claude' | 'GPT' | 'Gemini' | 'Composer' | the model's own name for an unknown family */
  familyName: string;
  logo: LogoKey;
  tokens: number;
  share: number;
  /** The agent this model ran in most. */
  topAgent: AgentId;
  firstDay: Day;
  lastDay: Day;
}

export interface FamilyStat {
  id: string;
  name: string;
  logo: LogoKey;
  tokens: number;
  share: number;
  /** Weeks of the period (Monday to Sunday) with any tokens on this family. */
  weeks: number;
}

export interface DayStat {
  date: Day;
  tokens: number;
  byAgent: Partial<Record<AgentId, number>>;
  /** The agent with the most tokens that day. */
  top: AgentId;
  /** Quartile of daily totals among active days: 1 lowest .. 4 highest (heatmap logo size). */
  level: 1 | 2 | 3 | 4;
}

export interface Hourly {
  /** Tokens by local hour, 24 entries. */
  tokens: number[];
  byAgent: Partial<Record<AgentId, number[]>>;
  /** The agent with the most tokens in each hour (null for an empty hour). */
  top: (AgentId | null)[];
  peak: number;
  quietest: number;
  /** Share of tokens between 00:00 and 05:59, 0..1. */
  nightShare: number;
  /** Latest minute of the night (00:00-05:59) with any event, in minutes after midnight; null if none. */
  latestNightMinute: number | null;
}

export interface Streak {
  days: number;
  start: Day;
  end: Day;
  /** The agent with the most tokens on each day of the streak, in order. */
  perDay: AgentId[];
}

export interface Switches {
  total: number;
  /** Unordered pairs, most switches first. */
  pairs: { a: AgentId; b: AgentId; count: number }[];
}

export interface MonthStat {
  /** 0 = January */
  month: number;
  tokens: number;
  byAgent: Partial<Record<AgentId, number>>;
  top: AgentId;
  /** Ten logo cells by largest remainder, biggest agent first. */
  cells: AgentId[];
}

export interface Era {
  agent: AgentId;
  /** 0 = January */
  from: number;
  to: number;
}

export type PersonalityType = 'loyalist' | 'night-owl' | 'marathoner' | 'polyglot';

export interface Personality {
  type: PersonalityType;
  stats: {
    topAgent: AgentId;
    topAgentShare: number;
    /** Days on which more than one agent was used. */
    switchDays: number;
    favoriteFamily: string;
    nightShare: number;
    peakHour: number;
    latestNightMinute: number | null;
    longestStreak: number;
    activeDays: number;
    /** Biggest day's tokens over the average active day's. */
    busiestVsAverage: number;
    agentsUsed: number;
    modelsTried: number;
    /** The biggest agent share, 0..1. */
    biggestShare: number;
  };
}

/** Subagents the person's agents launched: Claude Code's Agent (formerly Task) tool calls, by subagent_type. */
export interface Subagents {
  total: number;
  /** Most launched first: 'general-purpose', 'agentmash-crew:gavel-reviewer', 'Explore'. */
  types: { type: string; count: number }[];
  /** The agentmash crew agent launched most: id 'snag-debugger', name 'snag'. null when no crew agent ran. */
  crewTop: { id: string; name: string; count: number } | null;
}
/**
 * Only when the person said yes to counting the words of their prompts. The
 * counting reads prompts one line at a time and keeps counts only; nothing
 * but these fields leaves it, and none of it is stored or sent.
 */
export interface Words {
  /** The most used word, stopwords left out, lowercased. */
  top: { word: string; count: number };
  /** Up to three short prompts (four words at most) typed most often, normalized. */
  phrases: { text: string; count: number }[];
  /** Prompts counted. */
  prompts: number;
}
/** The person's own agentmash numbers for the year, from agentmash.dev when the machine is signed in. */
export interface AgentmashStats {
  /** Collision warnings the person's agents got before they edited a file a teammate's agent was working on. */
  collisions: number;
  /** The person's chat messages that mention a teammate's agent. */
  chatMentions: number;
}
/** The look of one summary story in the new design. */
export type StoryStyle = 'bars' | 'bands' | 'light' | 'cards';
export interface WrappedData {
  year: number;
  /** Hours with agents: every session's first-to-last span summed (a gap over 30 minutes splits a session). */
  hours: number;
  subagents: Subagents;
  /** null unless the person agreed to count the words of their prompts. */
  words: Words | null;
  /** null when the machine is not signed in to agentmash or agentmash.dev did not answer. */
  agentmash: AgentmashStats | null;
  /** The three summary stories' styles, picked once per person (seeded) from the design's seven sequences. */
  style: [StoryStyle, StoryStyle, StoryStyle];
  period: Period;
  total: Tokens;
  sessions: number;
  activeDays: number;
  /** Most tokens first. Agents without token counts come last. */
  agents: AgentStat[];
  /** Most tokens first. */
  models: ModelStat[];
  /** Most tokens first. */
  families: FamilyStat[];
  /** Active days only, in date order. */
  daily: DayStat[];
  /** Weeks (Monday to Sunday) the period touches. */
  weeks: number;
  busiestMonth: number | null;
  /** 0 = Sunday. The weekday with the most days off in the period. */
  restWeekday: number | null;
  /** Tokens by weekday over the period, 0 = Sunday: the peak day is the biggest. */
  weekdays: number[];
  /** Sessions (a gap over 30 minutes splitting one) that began between 00:00 and 05:59 local time. */
  nightSessions: number;
  hourly: Hourly;
  streaks: { longest: Streak | null; current: Streak | null; runnerUp: Streak | null };
  switches: Switches;
  /** Months of the period that have tokens, in order. */
  months: MonthStat[];
  eras: Era[];
  /** First day of the last era on which its agent led a rolling 7-day window. */
  flipDay: Day | null;
  personality: Personality;
  /** "top n%" on the share card: an estimate from Claude Code's dollars a day (rank.mjs); null under 7 priced days. */
  rank?: {
    basis: 'claude-code-usd-per-active-day';
    usdPerDay: number;
    days: number;
    /** the share of developers estimated to spend more a day, 0-100 */
    sharePercent: number;
    /** whole percents for the card, at least 1; null above 50 */
    top: number | null;
  } | null;
  records: {
    avgDayTokens: number;
    biggestDay: { date: Day; tokens: number } | null;
    biggestSessionTokens: number;
  };
  meta: {
    /** GitHub login when this machine is signed in to agentmash, for the receipt; else null. */
    user: string | null;
    /** The signed-in person's GitHub avatar as a data URL (sources/avatar.mjs), for the share card; else null or absent. */
    avatar?: string | null;
    generatedAt: string;
    sample: boolean;
  };
}
