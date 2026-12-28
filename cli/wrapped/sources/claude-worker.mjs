// One of read()'s workers in claude.mjs: scans its share of the transcripts
// and posts the entries back with their dedupe keys, the subagent launches
// with their tool call ids, and, only when the person said yes to counting
// words, where in each session's own transcript their prompts are (never the
// text). Deduping across files happens in the main thread, because a resumed
// session copies earlier messages into a new transcript.

import fs from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { scan } from './claude.mjs';
import { scanClaudePrompts } from '../words.mjs';

const { files, range, prompts } = workerData;
for (const f of files) {
  let buf;
  try {
    buf = fs.readFileSync(f.path);
  } catch {
    parentPort.postMessage({ path: f.path, done: f.size, events: [], launches: [], prompts: [] });
    continue;
  }
  // a Set per file: duplicates inside a file are dropped here, across files in the main thread
  const launches = [];
  const events = scan(buf, new Set(), range, [], launches);
  const found = prompts && f.top ? scanClaudePrompts(buf, range) : [];
  buf = null;
  parentPort.postMessage({ path: f.path, done: f.size, events, launches, prompts: found });
}
parentPort.postMessage({ end: true });
