// Shrinks one-line texts marked data-fit until they fit their box. Runs in the
// browser after a slide is mounted: the story page inlines this function's
// source, the landing page imports it and the QA tools call it too, so a long
// agent or model name looks the same everywhere and never overflows. Layout
// sizes ignore the stage's scale transform, so it works at any zoom.

/** @param {ParentNode} root */
export function fit(root) {
  for (const el of root.querySelectorAll('[data-fit]')) {
    const style = el.style;
    if (!el.dataset.fitSize) el.dataset.fitSize = getComputedStyle(el).fontSize;
    let size = parseFloat(el.dataset.fitSize);
    style.fontSize = `${size}px`;
    // half a pixel at a time keeps the text as big as it can be; 40% of the
    // design's size is the floor, past which a name is cut by its box rather
    // than shrunk to dust
    const floor = size * 0.4;
    while (el.scrollWidth > el.clientWidth + 0.5 && size > floor) {
      size -= 0.5;
      style.fontSize = `${size}px`;
    }
  }
}
