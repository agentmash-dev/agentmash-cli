#!/usr/bin/env node
// Screenshots of the room view, drawn from the fixtures in headless Chrome, for the pull request:
//
//   node cli/plugins/mcp-app/shot.mjs [out-dir]    (default docs/plans/surfaces/screenshots/other-harnesses)
//
// Each case is the generated module's view (hooks/mcp_app.mjs) handed straight to the page, the way a host
// hands it over in ui/notifications/tool-result, in a frame as wide as a chat pane, on a host's background, in
// both themes. Nothing here talks to a host or a server. Run `npm run build:plugins -w cli` first.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, '..', '..', '..');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const out = path.resolve(process.argv[2] || path.join(REPO, 'docs', 'plans', 'surfaces', 'screenshots', 'other-harnesses'));

const app = await import(pathToFileURL(path.join(REPO, 'hooks', 'mcp_app.mjs')).href);
const { ROOM_CASES, IMPACT_CASES } = await import(pathToFileURL(path.join(HERE, 'fixtures.mjs')).href);
const html = app.read(app.RESOURCE_URI).contents[0].text;

/** A chat pane's background in each theme, roughly as Claude desktop and VS Code draw theirs. */
const PANE = { dark: '#1f1f1f', light: '#ffffff' };

function page(result, theme) {
  const preview = `<script>window.__AGENTMASH_PREVIEW__ = ${JSON.stringify({ theme, result })};</script>` + `<style>html { background: ${PANE[theme]}; } body { padding: 20px 24px; }</style>`;
  return html.replace('<script>', `${preview}<script>`);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agentmash-shot-'));
fs.mkdirSync(out, { recursive: true });
const cases = [
  ...Object.entries(ROOM_CASES).map(([name, data]) => [`room-${name}`, app.attach('room', { content: [{ type: 'text', text: '' }] }, data)]),
  ...Object.entries(IMPACT_CASES).map(([name, data]) => [`impact-${name}`, app.attach('impact', { content: [{ type: 'text', text: '' }] }, data)]),
];
for (const [name, result] of cases) {
  for (const theme of ['dark', 'light']) {
    const file = path.join(work, `${name}-${theme}.html`);
    fs.writeFileSync(file, page(result, theme));
    const png = path.join(out, `mcp-app-${name}-${theme}.png`);
    const height = { 'room-busy': 760, 'impact-space': 400, 'room-alone': 260, 'room-unreachable': 200 }[name] ?? 320;
    const started = Date.now();
    const res = spawnSync(
      CHROME,
      ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--user-data-dir=${path.join(work, 'profile')}`, '--force-device-scale-factor=2', `--window-size=640,${height}`, `--screenshot=${png}`, pathToFileURL(file).href],
      { encoding: 'utf8', timeout: 60_000 }
    );
    // a busy machine can stop Chrome on its way out after it wrote the picture: the picture is what counts
    const written = fs.existsSync(png) && fs.statSync(png).mtimeMs >= started - 1000;
    if (!written) throw new Error(`Chrome could not draw ${name} (exit ${res.status}): ${res.stderr}`);
    console.log(path.relative(REPO, png));
  }
}
fs.rmSync(work, { recursive: true, force: true });
