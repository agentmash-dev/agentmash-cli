// A test's temp folders: tempDir makes one under the system's temp folder, and
// the folder goes, with whatever the test or a process it started wrote in it,
// when the test file's process exits. Node runs each test file in a process of
// its own, so a file's folders go as the file ends: a test that threw, or a
// cleanup a test never reached, leaves none behind.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const made = [];

process.once('exit', removeTempDirs);

// A file stopped from outside (Ctrl-C, or a runner that gives up on a run and
// stops it) gets a signal and no 'exit', so its folders would stay. Remove
// them, then let the signal end the process as it would have.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    removeTempDirs();
    process.kill(process.pid, signal);
  });
}

/** A new empty folder under os.tmpdir() whose name starts with prefix, gone when this process exits. */
export function tempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(dir);
  return dir;
}

// The MCP server and the hooks keep each session's scratch in the temp folder
// (hooks/lib.mjs, scratchFile): a checkout's owner check, a session's cache.
// That scratch piled up in the temp folder the developer's own agents share.
// So the temp folder of this file, and of every process it starts, is a folder
// of its own that goes when the file ends. tempDir makes its folders inside it.
const own = tempDir('agentmash-test-');
for (const name of ['TMPDIR', 'TMP', 'TEMP']) process.env[name] = own;

/** Remove every folder tempDir made in this process; it runs on exit, so it never throws. */
export function removeTempDirs() {
  for (const dir of made.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // windows may still hold a file a child had open; it's in the temp folder
    }
  }
}
