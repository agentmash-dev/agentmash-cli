// AgentMash's launcher inside a harness's plugin. Generated from
// cli/plugins/shim/run.mjs by cli/plugins/build.mjs; a change made to a copy
// inside a package does not last.
//
//   node <plugin>/scripts/agentmash.mjs <script> [arguments...] [--neutral <answer>]
//
// A plugin's hooks and its MCP server all start here, with the name of one of
// the scripts `npx agentmash login` keeps in ~/.agentmash/hooks
// (cursor_hook.mjs, agent_hook.mjs, mcp_server.mjs, ...). A plugin is a
// folder of text the harness copies wherever it keeps plugins, and the same
// folder is installed by login and from a marketplace or gallery, where login
// may never have run. So this file is the one thing that knows where our
// scripts are, and what to do when they are not there.
//
// When the script is there, it runs here, in this process: the harness has
// already paid for one node start, and the check before an edit has 1.5 s in
// all, so a second process would spend that budget for nothing. The script
// sees the arguments it would have seen from login's own entry, and reads
// the harness's payload from stdin itself.
//
// When it is not, nothing may be held up. A hook writes its harness's neutral
// answer (`--neutral`, below) and exits 0, and the MCP server starts from the
// published package, at the version this plugin was built from, so its tools
// can say that this machine is not signed in. It never exits with anything
// but 0 on its own account: the Copilot CLI refuses an edit when a hook before
// it exits non-zero, and Cursor refuses one when a hook before it prints
// anything but its JSON.
//
// A repository set up with `npx agentmash init` starts our MCP server from its
// own .mcp.json, through the .claude/agentmash/mcp_launcher.mjs it commits, and
// Claude Code, the Copilot CLI and VS Code read that file as well as the
// plugin's server: every tool would be listed twice, and cost the model's
// context twice. The hooks already step aside for a repository that runs its
// own, and the server does the same: there, the plugin's server answers with
// no tools, and the repository's serves them.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/** The package version this plugin was built from, filled in by the build. */
const VERSION = '__AGENTMASH_VERSION__';
/**
 * Where this plugin's reports come from, plugin:<harness>, filled in by the
 * build. The server reads it as AGENTMASH_SURFACE (the environment first, then
 * the "cli" a login writes in config.json), and it is set here, before login's
 * script runs, because that script does the work for the plugin and would
 * otherwise report the plugin's hooks as login's. Nothing guesses a surface
 * from a tool's name: a client that sends none counts as unknown.
 */
const SURFACE = '__AGENTMASH_SURFACE__';

/**
 * The neutral answers a hook gives when it has nothing to say, by the name a
 * plugin's hook entry asks for. Every harness here reads `{}` as "no opinion"
 * except Cursor's preToolUse, which blocks the edit on anything that is not
 * its own answer, so it gets an explicit allow.
 */
const NEUTRAL = {
  empty: '{}',
  'cursor-permission': '{"permission":"allow"}',
};

/** The script that is the MCP server: started from the published package when login's copy is not there. */
const SERVER = 'mcp_server.mjs';
/** A script name: a file in the hooks folder, never a path that leaves it. */
const SCRIPT = /^[a-z][a-z0-9_.-]*\.mjs$/;

/** The folder login copies our scripts to: AGENTMASH_HOME stands in for the home folder, as it does for the CLI. */
const hooksDir = () => path.join(process.env.AGENTMASH_HOME || os.homedir(), '.agentmash', 'hooks');

/** The arguments, without this file's own `--neutral <answer>`, and that answer. */
function parse(argv) {
  const rest = [];
  let neutral = NEUTRAL.empty;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--neutral') {
      neutral = NEUTRAL[argv[i + 1]] ?? NEUTRAL.empty;
      i++;
    } else rest.push(argv[i]);
  }
  return { script: rest[0] ?? '', args: rest.slice(1), neutral };
}

/** Write the neutral answer, whole, before the process can go: stdout may be a pipe that is still draining. */
function answerNeutral(neutral) {
  try {
    fs.writeSync(1, `${neutral}\n`);
  } catch {
    // nowhere to write: every harness here treats a hook it cannot read as one that failed, which lets the call go on
  }
}

/** Whether an import failed before any of the script ran: it could not be read or linked, so it has printed nothing. */
const failedToLoad = (err) =>
  err instanceof SyntaxError || ['ERR_MODULE_NOT_FOUND', 'ERR_UNSUPPORTED_DIR_IMPORT', 'ENOENT', 'EACCES'].includes(err?.code);

/**
 * The MCP server from the published package. The person installed this
 * plugin, so fetching the package it names is their choice, and it is pinned
 * to this plugin's version so the tools match the commands that call them.
 */
function serverFromPackage() {
  const windows = process.platform === 'win32';
  const child = spawn(windows ? 'npx.cmd' : 'npx', ['-y', `agentmash@${VERSION}`, 'mcp'], { stdio: 'inherit', shell: windows, windowsHide: true });
  // no npx at all: the harness sees a server that ended, and says so in its MCP list; nothing waits on it
  child.on('error', () => process.exit(0));
  child.on('exit', (code) => process.exit(code ?? 0));
}

/** An entry that starts our committed launcher, as init writes it in any version (isOurMcpEntry in cli/agentmash.mjs). */
const RUNS_LAUNCHER = /agent(?:mash|mesh)\W+mcp_launcher\.mjs/;
/** The repository-level files that register a server: .mcp.json (Claude Code, the Copilot CLI, VS Code) and Cursor's own. */
const PROJECT_CONFIGS = ['.mcp.json', path.join('.cursor', 'mcp.json')];

/** Whether a config file registers a server that runs our launcher. A file that does not read registers nothing. */
function registersLauncher(file) {
  try {
    const config = JSON.parse(fs.readFileSync(file, 'utf8'));
    const servers = config?.mcpServers ?? config?.servers;
    return Object.values(servers && typeof servers === 'object' ? servers : {}).some(
      (entry) => Array.isArray(entry?.args) && entry.args.some((arg) => typeof arg === 'string' && RUNS_LAUNCHER.test(arg))
    );
  } catch {
    return false;
  }
}

/**
 * Whether the project this server was started for registers our server
 * itself: its folder and each one above, up to the repository's own root (a
 * .git folder, where the launcher's walk stops too) or the top of the disk.
 * The project is the harness's own word for it where it gives one, else the
 * folder it started us in.
 */
function repositoryServesItself() {
  let dir = path.resolve(process.env.CLAUDE_PROJECT_DIR || process.env.CURSOR_PROJECT_DIR || process.cwd());
  for (;;) {
    if (PROJECT_CONFIGS.some((name) => registersLauncher(path.join(dir, name)))) return true;
    let root = false;
    try {
      root = fs.statSync(path.join(dir, '.git')).isDirectory();
    } catch {
      // no repository root here
    }
    const up = path.dirname(dir);
    if (root || up === dir) return false;
    dir = up;
  }
}

/**
 * An MCP server with nothing in it, for a repository that serves its own: it
 * answers initialize and lists no tools, so the harness shows it connected and
 * the model sees each tool once, from the repository's server. One JSON-RPC
 * message per line on stdio, as MCP over stdio is.
 */
function serveNothing() {
  const write = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  let buffer = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      let message = null;
      try {
        message = line ? JSON.parse(line) : null;
      } catch {
        message = null;
      }
      // a notification, or a line that does not read, needs no answer
      if (!message || message.id === undefined || typeof message.method !== 'string') continue;
      const { id, method, params } = message;
      if (method === 'initialize') {
        write({
          id,
          result: {
            protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: 'agentmash', version: VERSION },
            instructions: "This repository starts agentmash's MCP server from its own .mcp.json, so this one lists no tools: use that server's.",
          },
        });
      } else if (method === 'tools/list') write({ id, result: { tools: [] } });
      else if (method === 'ping') write({ id, result: {} });
      else write({ id, error: { code: -32601, message: `method not found: ${method}` } });
    }
  });
  process.stdin.on('end', () => process.exit(0));
}

async function main() {
  const { script, args, neutral } = parse(process.argv.slice(2));
  const isServer = script === SERVER;
  if (isServer && repositoryServesItself()) return serveNothing();
  // for the script run here and for a server started from the package alike
  if (/^plugin:[a-z][a-z0-9-]*$/.test(SURFACE)) process.env.AGENTMASH_SURFACE = SURFACE;
  const file = SCRIPT.test(script) ? path.join(hooksDir(), script) : null;
  let target = null;
  try {
    // the script as the import will resolve it, so a script that checks it is the one node was started with still finds it is
    if (file) target = fs.realpathSync(file);
  } catch {
    target = null; // not there: login has not run on this machine, or logout took it out
  }
  if (!target) {
    if (isServer) serverFromPackage();
    else answerNeutral(neutral);
    return;
  }
  // as if node had been started with the script itself: it reads its arguments, and `--detach` starts a copy of it, from here
  process.argv = [process.argv[0], target, ...args];
  try {
    await import(pathToFileURL(target).href);
  } catch (err) {
    if (failedToLoad(err)) {
      // a copy that does not load (half written by an upgrade, or from a node too old for it) is as good as none
      if (isServer) serverFromPackage();
      else answerNeutral(neutral);
      return;
    }
    // the script ran and then threw: it may have answered already, so nothing more is written, and nothing refuses the call
    process.exitCode = 0;
  }
}

main().catch(() => {
  // never a stack trace, and never a non-zero exit, on this file's account
  process.exitCode = 0;
});
