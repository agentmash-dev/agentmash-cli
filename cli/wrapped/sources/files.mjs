// File walking for the readers: names and stats only. Nothing here opens a
// file's content, so detection (before the person says yes) never reads text.

import fs from 'node:fs';
import path from 'node:path';

/**
 * Every file under dir whose name passes test, with its stat. Symlinked
 * folders are not followed (a link back up the tree would loop forever).
 * A folder we may not read is skipped, never fatal.
 */
export function walk(dir, test, out = [], depth = 0) {
  if (depth > 12) return out;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, test, out, depth + 1);
    else if (e.isFile() && test(e.name, p)) {
      try {
        out.push({ path: p, stat: fs.statSync(p) });
      } catch {
        // gone between the listing and the stat: nothing to count
      }
    }
  }
  return out;
}

export const exists = (p) => {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
};

/** The earliest moment a file can say anything about: its birth time where the OS keeps one. */
export const bornAt = (stat) => (stat.birthtimeMs > 0 && stat.birthtimeMs < stat.mtimeMs ? stat.birthtimeMs : stat.mtimeMs);
