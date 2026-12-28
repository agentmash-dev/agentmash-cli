// Read-only SQLite without a native module: node:sqlite where the running
// Node has it (22.5 and newer), else the sqlite3 program most Macs and Linux
// machines carry. Both open the file read-only and never write next to it.
// Blobs come back as Buffers either way.

import { execFile } from 'node:child_process';

let nodeSqlite;
async function loadNodeSqlite() {
  if (nodeSqlite !== undefined) return nodeSqlite;
  // node:sqlite prints an ExperimentalWarning on first import in some Node
  // versions; it is not the person's concern, so it is kept off the screen
  const quiet = process.emitWarning;
  process.emitWarning = (w, ...rest) => {
    if (String(w?.message ?? w).includes('SQLite')) return;
    return quiet.call(process, w, ...rest);
  };
  try {
    nodeSqlite = (await import('node:sqlite')).DatabaseSync ?? null;
  } catch {
    nodeSqlite = null;
  } finally {
    process.emitWarning = quiet;
  }
  return nodeSqlite;
}

/**
 * Run read-only queries against a database file.
 * @param {string} file
 * @param {string[]} queries
 * @returns {Promise<Record<string, unknown>[][]>} rows per query
 */
export async function query(file, queries) {
  const DatabaseSync = await loadNodeSqlite();
  if (DatabaseSync) {
    let db;
    try {
      db = new DatabaseSync(file, { readOnly: true });
      return queries.map((q) => db.prepare(q).all().map(blobs));
    } finally {
      db?.close();
    }
  }
  return Promise.all(queries.map((q) => cli(file, q)));
}

const blobs = (row) => {
  const out = {};
  for (const [k, v] of Object.entries(row)) out[k] = v instanceof Uint8Array ? Buffer.from(v) : v;
  return out;
};

/**
 * The sqlite3 program, in JSON mode. Blob columns must be selected as
 * hex(col) AS col_hex; they come back as Buffers under the plain name.
 * immutable=1 opens the file without the -shm and -wal files beside it,
 * which a sandbox or a running app may not let us create.
 */
function cli(file, q) {
  return new Promise((resolve, reject) => {
    const uri = `file:${encodeURI(file)}?immutable=1`;
    execFile('sqlite3', ['-readonly', '-json', uri, q], { maxBuffer: 256 * 1024 * 1024 }, (err, stdout) => {
      if (err) return reject(new Error('sqlite3 could not read the database'));
      let rows;
      try {
        rows = stdout.trim() ? JSON.parse(stdout) : [];
      } catch {
        return reject(new Error('sqlite3 gave an answer we could not read'));
      }
      resolve(
        rows.map((r) => {
          const out = {};
          for (const [k, v] of Object.entries(r)) {
            if (k.endsWith('_hex') && typeof v === 'string') out[k.slice(0, -4)] = Buffer.from(v, 'hex');
            else out[k] = v;
          }
          return out;
        })
      );
    });
  });
}

/** Whether any way to read SQLite is here at all. */
export async function available() {
  if (await loadNodeSqlite()) return true;
  return new Promise((resolve) => execFile('sqlite3', ['-version'], (err) => resolve(!err)));
}

/** A blob column, selected so both engines hand back a Buffer under `name`. */
export async function blob(column, name = column) {
  return (await loadNodeSqlite()) ? `${column} AS ${name}` : `hex(${column}) AS ${name}_hex`;
}
