// The files the story page inlines: the official logos as data URIs (the
// design's LOGOS map), the glow stories' art and the OFL fonts as base64
// woff2, Latin subsets.
// Read from disk at the moment the page is written, so the CLI's import graph
// stays small for every other command.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.join(HERE, 'assets');

// LOGOS key -> file in assets/logos. The files are the vendors' own, never edited.
export { LOGO_FILES } from './logos.mjs';
import { LOGO_FILES } from './logos.mjs';

/** { key: 'data:image/svg+xml;base64,...' } */
export function logoMap() {
  const out = {};
  for (const [key, file] of Object.entries(LOGO_FILES)) {
    const svg = fs.readFileSync(path.join(ASSETS, 'logos', file));
    out[key] = `data:image/svg+xml;base64,${svg.toString('base64')}`;
  }
  return out;
}

/**
 * The glow stories' art: every file in assets/glow (the footer bar, the
 * lockups, each story's glow) as { name without .svg: data URI }. The pages
 * fill img[data-art] from it the way they fill img[data-logo] from the logos.
 */
export function artMap() {
  const dir = path.join(ASSETS, 'glow');
  const out = {};
  for (const file of fs.readdirSync(dir).sort()) {
    if (!file.endsWith('.svg')) continue;
    out[file.slice(0, -4)] = `data:image/svg+xml;base64,${fs.readFileSync(path.join(dir, file)).toString('base64')}`;
  }
  return out;
}

const FONTS = [
  ['Manrope', 400, 'normal', 'manrope-latin-400-normal.woff2'],
  ['Manrope', 500, 'normal', 'manrope-latin-500-normal.woff2'],
  ['Manrope', 600, 'normal', 'manrope-latin-600-normal.woff2'],
  ['JetBrains Mono', 500, 'normal', 'jetbrains-mono-latin-500-normal.woff2'],
  ['JetBrains Mono', 700, 'normal', 'jetbrains-mono-latin-700-normal.woff2'],
  ['JetBrains Mono', 800, 'normal', 'jetbrains-mono-latin-800-normal.woff2'],
];

/** @font-face rules with the fonts inlined, so the page needs no network. */
export function fontFaceCss() {
  return FONTS.map(([family, weight, style, file]) => {
    const data = fs.readFileSync(path.join(ASSETS, 'fonts', file)).toString('base64');
    return `@font-face{font-family:'${family}';font-style:${style};font-weight:${weight};font-display:block;src:url(data:font/woff2;base64,${data}) format('woff2')}`;
  }).join('\n');
}

/** html-to-image, bundled (MIT, vendor/html-to-image.LICENSE). */
export function htmlToImageSource() {
  return fs.readFileSync(path.join(HERE, 'vendor', 'html-to-image.js'), 'utf8');
}

/** mp4-muxer, bundled (MIT, vendor/mp4-muxer.LICENSE): the story video's MP4. */
export function mp4MuxerSource() {
  return fs.readFileSync(path.join(HERE, 'vendor', 'mp4-muxer.js'), 'utf8');
}
