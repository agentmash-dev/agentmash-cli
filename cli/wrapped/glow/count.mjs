// The hero number that counts up when a story plays (one per story, 90px
// and up; smaller figures marked data-count are simply there): it holds its final text ("48.2M", "1,446", "61%", "37 days"); while the story
// plays, the number in that text runs from 0 to its value, keeping its
// decimals, its commas and the words around it, and lands exactly on the
// final text. --d (delay) and --t (length) in the element's style time it,
// as for the CSS entrances. The story page inlines this function's source
// (like fit()); a still story (export, screenshots) never calls it. The video
// (video.js) runs it by hand: with options.manual nothing ticks, and the
// returned stop's seek(ms) shows the numbers as they are ms into the story;
// its end is when the last of them lands.

/**
 * @param {ParentNode} root
 * @param {{ paused?: () => boolean, speed?: number, min?: number, manual?: boolean }} [options]
 * @returns {(() => void) & { seek: (ms: number) => void, end: number }} stops every count and puts the final texts back
 */
export function countUp(root, options = {}) {
  const paused = options.paused || (() => false);
  const runs = [];
  const ms = (v, fallback) => {
    const s = String(v || '').trim();
    if (!s) return fallback;
    const n = parseFloat(s);
    return Number.isFinite(n) ? (s.endsWith('ms') ? n : s.endsWith('s') ? n * 1000 : n) : fallback;
  };
  for (const el of root.querySelectorAll('[data-count]')) {
    // only a story's hero number counts (set 90px and up): small figures are simply there
    if (parseFloat(getComputedStyle(el).fontSize) < (options.min ?? 90)) continue;
    const final = el.textContent;
    const m = final.match(/\d[\d,]*(?:\.\d+)?/);
    if (!m) continue;
    const digits = m[0];
    const value = parseFloat(digits.replace(/,/g, ''));
    if (!Number.isFinite(value) || value === 0) continue;
    const decimals = digits.includes('.') ? digits.split('.')[1].length : 0;
    const commas = digits.includes(',');
    const before = final.slice(0, m.index);
    const after = final.slice(m.index + digits.length);
    const style = getComputedStyle(el);
    // the player may play a story's entrances faster than written (options.speed): its count keeps time with them
    const delay = (ms(style.getPropertyValue('--d'), 0) + ms(el.dataset.countDelay, 0)) / (options.speed || 1);
    const length = ms(el.dataset.countT, 0) || 900;
    const show = (v) => {
      let s = v.toFixed(decimals);
      if (commas) {
        const [int, frac] = s.split('.');
        s = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (frac ? `.${frac}` : '');
      }
      el.textContent = before + s + after;
    };
    show(0);
    runs.push({ el, final, value, delay, length, show, done: false });
  }
  // ease-out: fast first, settling on the value, the way a counter lands
  const ease = (x) => 1 - Math.pow(1 - x, 4);
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const r of runs) r.el.textContent = r.final;
  };
  stop.end = runs.reduce((end, r) => Math.max(end, r.delay + r.length), 0);
  stop.seek = (ms) => {
    for (const r of runs) {
      const x = (ms - r.delay) / r.length;
      if (x >= 1) r.el.textContent = r.final;
      else r.show(x > 0 ? r.value * ease(x) : 0);
    }
  };
  if (!runs.length || options.manual) return stop;
  let elapsed = 0;
  let last = performance.now();
  const tick = (now) => {
    const dt = now - last;
    last = now;
    if (!paused()) elapsed += dt;
    let live = false;
    for (const r of runs) {
      if (r.done) continue;
      const x = (elapsed - r.delay) / r.length;
      if (x >= 1) {
        r.el.textContent = r.final;
        r.done = true;
      } else {
        if (x > 0) r.show(r.value * ease(x));
        live = true;
      }
    }
    if (live) frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return stop;
}
