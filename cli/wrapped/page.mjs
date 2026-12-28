// The story as one self-contained HTML file: the fonts as base64 woff2, the
// logos as data URIs, the slides already drawn into <template>s, the data,
// html-to-image and the player inlined. It opens from file:// with no network
// and makes no request of its own.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fontFaceCss, logoMap, artMap, htmlToImageSource, mp4MuxerSource } from './assets.mjs';
import { fit } from './fit.mjs';
import { countUp } from './glow/count.mjs';
import { revealOf, revealOfX } from './glow/reveals.mjs';
import { renderGlowStoryX } from './glow/story.mjs';
import { esc } from './format.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// The page around the story: black, the story scaled to the viewport and
// centred, the progress bars over its top edge (the glow stories leave that
// band empty for them; the current one fills as the story plays), nothing
// else on screen. Every story opens with its own reveal (glow/reveals.mjs,
// played by player.js): a curtain of its colours in the .rv layer, or the
// story opening on top of the last one (the second .face) through a growing
// shape. Then it plays its own entrances (glow.css); a held press pauses all
// of it.
const PAGE_CSS = `*{box-sizing:border-box}
html,body{margin:0;height:100%}
body{background:#000000;overflow:hidden;font-family:'Manrope',system-ui,sans-serif;color:#ffffff;-webkit-font-smoothing:antialiased;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;touch-action:manipulation}
.box{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);overflow:hidden;cursor:pointer;background:#000000;touch-action:none}
.face{position:absolute;inset:0;z-index:0;overflow:hidden}
.face.top{z-index:1}
.face[hidden]{display:none}
.rv{position:absolute;inset:0;z-index:2;overflow:hidden;pointer-events:none}
.rv-stage{position:absolute;left:0;top:0;width:1080px;height:1920px;transform-origin:0 0}
.rv-stage>div{will-change:transform}
.stage{position:absolute;left:0;top:0;transform-origin:0 0}
.bars{position:absolute;left:12px;right:12px;top:12px;z-index:3;display:flex;gap:5px;pointer-events:none}
.bars i{position:relative;flex:1;height:3px;border-radius:2px;background:rgba(255,255,255,0.26);overflow:hidden}
.bars i.on{background:#ffffff}
.bars i.now::after{content:'';position:absolute;inset:0;background:#ffffff;transform-origin:0 50%;animation:p-fill var(--dur,8000ms) linear both}
@keyframes p-fill{from{transform:scaleX(0)}}
.held .stage *,.held .bars i::after{animation-play-state:paused!important}
.offstage{position:fixed;left:-10000px;top:0}
.kp{position:absolute;top:24px;right:12px;z-index:4;display:flex;align-items:center;gap:6px;padding:7px 12px 8px;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(5,5,6,0.55);color:#ffffff;font:500 13px/1 Manrope,system-ui,sans-serif;cursor:pointer;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.kp:hover{background:rgba(5,5,6,0.75);border-color:rgba(255,255,255,0.4)}
.kp[hidden],.sheet[hidden]{display:none}
.sheet{position:absolute;inset:0;z-index:5;display:flex;align-items:flex-end;background:rgba(0,0,0,0.5);cursor:default}
.sheet-in{width:100%;display:flex;flex-direction:column;gap:8px;padding:18px 14px calc(14px + env(safe-area-inset-bottom));border-radius:18px 18px 0 0;border-top:1px solid rgba(255,255,255,0.1);background:#111216;font-family:Manrope,system-ui,sans-serif}
.sheet-t{margin:0 2px 4px;font-size:13px;color:rgba(255,255,255,0.6);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sheet button{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;padding:13px 14px;border-radius:12px;border:1px solid rgba(255,255,255,0.1);background:rgba(255,255,255,0.05);color:#ffffff;font:500 15px/1.2 Manrope,system-ui,sans-serif;text-align:left;cursor:pointer}
.sheet button:hover{background:rgba(255,255,255,0.1)}
.sheet button.post{border-color:#ffffff;background:#ffffff;color:#050506}
.sheet button.close{justify-content:center;border-color:transparent;background:transparent;color:rgba(255,255,255,0.6)}
.sheet button:disabled{cursor:default;opacity:0.75}
.sheet .r{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:12px;opacity:0.6}
.sheet svg{flex-shrink:0;width:16px;height:16px}
.kp:focus-visible,.sheet button:focus-visible{outline:2px solid #ffffff;outline-offset:2px}
@media (min-width:600px) and (min-height:600px){.box{border-radius:18px}}
.fin-grid{position:absolute;left:20px;top:600px;width:1040px;display:grid;grid-template-columns:repeat(6,160px);gap:16px}
.fin-thumb{position:relative;width:160px;height:284px;padding:0;border:0;border-radius:18px;overflow:hidden;background:#0c0c11;cursor:pointer;transition:transform .25s cubic-bezier(.16,1,.3,1)}
.fin-thumb:hover{transform:translateY(-6px)}
.fin-thumb .g-story{position:absolute;left:0;top:0;transform:scale(.148148);transform-origin:0 0;pointer-events:none}
.fin-thumb::after{content:'';position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 1.5px rgba(255,255,255,0.12);pointer-events:none}
.fin-thumb .fin-badge{position:absolute;right:10px;bottom:10px;z-index:1;width:40px;height:40px;border-radius:12px;background:rgba(5,5,6,0.78);display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:600;color:#ffffff}
.fin-thumb.saved .fin-badge{background:#5fd068;color:#050506}
.fin-fmt{position:absolute;left:20px;width:1040px;height:104px;display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:8px;border:1.5px solid rgba(255,255,255,0.08);border-radius:52px;background:rgba(255,255,255,0.04)}
.fin-fmt button{display:flex;align-items:center;justify-content:center;gap:18px;border:0;border-radius:44px;background:transparent;font:inherit;font-size:40px;font-weight:500;letter-spacing:-1.2px;color:rgba(255,255,255,0.65);cursor:pointer;transition:background-color .18s ease,color .18s ease}
.fin-fmt button:hover{color:#ffffff}
.fin-fmt .ratio{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:28px;letter-spacing:0;opacity:.6}
.fin-fmt button.on{background:#ffffff;color:#050506}
.fin-fmt button:focus-visible{outline:4px solid #ffffff;outline-offset:6px}
.fin-post{position:absolute;left:20px;width:1040px;height:110px;display:flex;align-items:center;justify-content:space-between;padding:0 56px;border:0;border-radius:44px;background:#ffffff;font:inherit;font-size:48px;font-weight:500;letter-spacing:-1.44px;color:#050506;cursor:pointer;text-align:left}
.fin-post:hover{background:#e9e9ee}
.fin-post:disabled{cursor:default;color:rgba(5,5,6,0.6)}
.fin-post svg{width:52px;height:52px;flex-shrink:0}
.fin-post:focus-visible{outline:4px solid #ffffff;outline-offset:8px}
.fin-do{position:absolute;left:20px;width:1040px;height:150px;display:flex;align-items:center;justify-content:space-between;padding:0 56px;border:1.5px solid rgba(255,255,255,0.08);border-radius:44px;background:linear-gradient(180deg,rgba(21,21,27,0.9) 0%,rgba(10,10,14,0.94) 100%);font:inherit;font-size:52px;font-weight:500;letter-spacing:-1.56px;color:#ffffff;cursor:pointer;text-align:left}
.fin-do:hover{border-color:rgba(255,255,255,0.2)}
.fin-half{width:512px;padding:0 44px}
.fin-right{left:548px}
.fin-wide{left:20px;width:1040px;padding:0 56px}
.fin-txt{display:flex;flex-direction:column;gap:4px}
.fin-sm{font-size:32px;font-weight:500;letter-spacing:-0.64px;color:rgba(255,255,255,0.6)}
.fin-do:disabled{cursor:default;color:rgba(255,255,255,0.65)}
.fin-copy{position:absolute;left:20px;width:1040px;height:150px;display:flex;align-items:center;justify-content:center;gap:40px;padding:0 56px;border:1.5px solid rgba(255,255,255,0.16);border-radius:75px;background:rgba(255,255,255,0.08);font:inherit;color:#ffffff;cursor:pointer;transition:background-color .16s ease,border-color .16s ease}
.fin-copy:hover{background:rgba(255,255,255,0.14);border-color:rgba(255,255,255,0.3)}
.fin-copy .txt{display:flex;flex-direction:column;align-items:flex-start}
.fin-copy .tag{height:0;overflow:hidden;font-size:30px;line-height:34px;font-weight:500;color:#5fd068;opacity:0;transform:translateY(10px);transition:height .22s cubic-bezier(.16,1,.3,1),opacity .22s ease,transform .22s cubic-bezier(.16,1,.3,1)}
.fin-copy .cmd{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:52px;font-weight:500}
.fin-copy .act{font-size:40px;font-weight:500;color:rgba(255,255,255,0.65)}
.fin-copy .chk{display:none;width:96px;height:96px;border-radius:28px;background:#5fd068;align-items:center;justify-content:center}
.fin-copy.copied{border-color:#5fd068;background:linear-gradient(180deg,#17402a 0%,#0c2616 100%);animation:p-copied 420ms cubic-bezier(.16,1,.3,1)}
.fin-copy.copied .tag{height:34px;opacity:1;transform:none}
.fin-copy.copied .act{display:none}
.fin-copy.copied .chk{display:flex;animation:p-check 360ms cubic-bezier(.34,1.56,.64,1)}
@keyframes p-copied{0%{transform:scale(.97)}55%{transform:scale(1.015)}}
@keyframes p-check{from{opacity:0;transform:scale(.4) rotate(-20deg)}}
.fin-chip{position:absolute;left:50%;transform:translate(-50%,16px);padding:18px 32px;border-radius:40px;border:1.5px solid rgba(255,255,255,0.12);background:#1b1e24;font-size:34px;font-weight:500;color:rgba(255,255,255,0.6);white-space:nowrap;opacity:0;transition:opacity .2s ease-out,transform .2s cubic-bezier(.16,1,.3,1)}
.fin-chip b{font-family:'JetBrains Mono',ui-monospace,monospace;font-weight:500;color:#ffffff}
.fin-chip.on{opacity:1;transform:translate(-50%,0)}
.fin-do:focus-visible,.fin-copy:focus-visible,.fin-thumb:focus-visible{outline:4px solid #ffffff;outline-offset:8px}
@media (prefers-reduced-motion:reduce){.fin-copy.copied,.fin-copy.copied .chk{animation:none}.bars i.now::after{animation:none;transform:none}}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}`;

const CHECK = '<svg width="44" height="44" viewBox="0 0 22 22" fill="none" aria-hidden="true"><path d="M4.125 11.4583L8.70833 16.0417L17.875 5.95833" stroke="#050506" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** X's mark, in the colour of the text around it (the "post on x" buttons). */
const X_MARK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>';

/**
 * The save button every story carries (top right, under the bars) and the
 * sheet it opens over the held story: post it on X, or save it for X or
 * Instagram (player.js).
 */
const KEEP = `<button type="button" class="kp" data-keep aria-haspopup="dialog" aria-label="save or post this story">save <span aria-hidden="true">↓</span></button>
<div class="sheet" data-sheet role="dialog" aria-modal="true" aria-label="save or post this story" hidden><div class="sheet-in">
<p class="sheet-t">this story · <span data-keep-what></span></p>
<button type="button" class="post" data-keep-do="post"><span data-label>post on x</span>${X_MARK}</button>
<button type="button" data-keep-do="x"><span data-label>save for x</span><span class="r">16:9</span></button>
<button type="button" data-keep-do="insta"><span data-label>save for instagram</span><span class="r">9:16</span></button>
<button type="button" class="close" data-keep-do="close">back to the story</button>
</div></div>`;

/**
 * The screen after the outro, in the glow stories' look: the brand row, a
 * big line, every story as a picture to tap and save (the player fills the
 * grid from the stories themselves), an instagram / x switch for the size
 * they are saved at (9:16 as drawn, or 16:9 for X), a tile that makes them one video
 * (video.js, where the browser can) and one that saves them all, and the
 * command as the site's pill, which copies in one click, goes green and says
 * what it copied. Its parts rise in as the stories' do.
 */
function finalScreen(year) {
  return `<div class="g-story" style="background: #050506">
<div data-a="drift" style="position: absolute; left: -200px; top: -260px; width: 1480px; height: 1100px; background: radial-gradient(closest-side, rgba(122,59,255,0.42), rgba(122,59,255,0) 100%); pointer-events: none"></div>
<div data-a="drift" style="position: absolute; left: 180px; top: 1480px; width: 1200px; height: 900px; background: radial-gradient(closest-side, rgba(255,106,31,0.30), rgba(255,106,31,0) 100%); pointer-events: none; --dx: 30px; --dy: -20px"></div>
<div data-a="fade" style="position: absolute; left: 64px; top: 200px; display: flex; align-items: center; gap: 20px">
<img data-logo="agentmash" alt="agentmash" style="width: 64px; height: 64px">
<span style="font-size: 44px; font-weight: 500; letter-spacing: -1.32px">wrapped ${esc(year)}</span>
</div>
<p data-a="rise" style="position: absolute; left: 64px; right: 64px; top: 320px; margin: 0; font-size: 128px; line-height: 0.95; font-weight: 500; letter-spacing: -5px; --d: 120ms">your story,<br>to keep</p>
<div class="fin-grid" data-grid></div>
<div class="fin-fmt" role="group" aria-label="the size to save" data-a="rise" style="top: 1200px; --d: 640ms"><button type="button" class="on" data-format="insta" aria-pressed="true">instagram <span class="ratio">9:16</span></button><button type="button" data-format="x" aria-pressed="false">x <span class="ratio">16:9</span></button></div>
<button type="button" class="fin-do fin-half" data-do="video" data-a="rise" style="top: 1328px; --d: 700ms"><span class="fin-txt"><span class="fin-sm" data-label>download</span><span>the video</span></span><span aria-hidden="true">↓</span></button>
<button type="button" class="fin-do fin-half fin-right" data-do="all" data-a="rise" style="top: 1328px; --d: 760ms"><span class="fin-txt"><span class="fin-sm" data-label>download</span><span>all stories</span></span><span aria-hidden="true">↓</span></button>
<button type="button" class="fin-post" data-do="post" data-a="rise" style="top: 1498px; --d: 780ms"><span data-label>post your card on x</span>${X_MARK}</button>
<div class="fin-chip" data-chip aria-hidden="true" style="top: 1614px">in your clipboard · <b>npx agentmash wrapped</b></div>
<button type="button" class="fin-copy" data-do="copy" data-a="rise" aria-label="copy npx agentmash wrapped" style="top: 1700px; --d: 800ms"><span class="txt"><span class="tag" aria-hidden="true">copied</span><span class="cmd">npx agentmash wrapped</span></span><span class="act" data-copied>copy</span><span class="chk">${CHECK}</span></button>
<p aria-live="polite" class="sr-only" data-said></p>
<p data-a="fade" style="position: absolute; left: 64px; right: 64px; top: 1866px; margin: 0; font-size: 36px; font-weight: 400; letter-spacing: -1.08px; color: rgba(255,255,255,0.65); text-align: center; --d: 900ms">counted on your machine</p>
</div>`;
}

/** JSON inside a <script>: a "</script>" in a string must not end it. */
const json = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

/**
 * @param {import('./types').WrappedData} data
 * @param {{ key: string, w: number, h: number, label: string, html: string }[]} slides
 * @param {{ key: string, w: number, h: number, label: string, html: string }[]} [slidesX] the same stories as X posts (16:9); drawn from the data when left out
 */
export function buildPage(data, slides, slidesX = renderGlowStoryX(data)) {
  const year = data.year;
  const templates = slides
    .map((s) => `<template data-slide data-key="${esc(s.key)}" data-w="${s.w}" data-h="${s.h}" data-label="${esc(s.label)}" data-reveal="${esc(JSON.stringify(revealOf(s.key)))}"${s.duration ? ` data-duration="${s.duration}"` : ''}>${s.html}</template>`)
    .join('\n');
  // the X posts: never played, only drawn for the X downloads and the X video
  const templatesX = slidesX
    .map((s) => `<template data-slide-x data-key="${esc(s.key)}" data-w="${s.w}" data-h="${s.h}" data-label="${esc(s.label)}" data-reveal="${esc(JSON.stringify(revealOfX(s.key)))}">${s.html}</template>`)
    .join('\n');
  const player = fs.readFileSync(path.join(HERE, 'player.js'), 'utf8');
  const video = fs.readFileSync(path.join(HERE, 'video.js'), 'utf8');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark">
<title>agentmash wrapped ${esc(year)}</title>
<style>
${fontFaceCss()}
${PAGE_CSS}
${fs.readFileSync(path.join(HERE, 'glow', 'glow.css'), 'utf8')}
</style>
</head>
<body data-year="${esc(year)}">
<h1 class="sr-only">agentmash wrapped ${esc(year)}</h1>
<main class="box" aria-roledescription="story" aria-live="polite"><div class="bars" aria-hidden="true"></div><div class="face"><div class="stage"></div></div><div class="face" hidden><div class="stage"></div></div><div class="rv" aria-hidden="true"></div>${KEEP}</main>
<div class="export offstage g-still" aria-hidden="true"></div>
${templates}
${templatesX}
<template data-final data-reveal="${esc(JSON.stringify(revealOf('final')))}">${finalScreen(year)}</template>
<script type="application/json" id="logos">${json(logoMap())}</script>
<script type="application/json" id="art">${json(artMap())}</script>
<script type="application/json" id="data">${json(data)}</script>
<script>${htmlToImageSource()}</script>
<script>${mp4MuxerSource()}</script>
<script>
${fit.toString()}
${countUp.toString()}
${video}
${player}
</script>
</body>
</html>
`;
}
