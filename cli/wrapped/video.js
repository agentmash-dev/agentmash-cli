// The stories as one video to keep, made in the browser from the page itself:
// every story with its entrances and its numbers counting up, each opening
// with its own reveal (glow/reveals.mjs), 30 frames a second at 1080x1920,
// or at 1920x1080 from the X posts (data-slide-x, their own wide reveals).
// A story's frames are drawn by html-to-image from its own markup, its CSS
// animations held at the frame's time; the reveals are drawn on a canvas from
// the same specs the player plays; WebCodecs encodes H.264 and mp4-muxer
// (vendor/) writes the MP4. No sound. Nothing leaves the page.
//
// Inlined by page.mjs after html-to-image and mp4-muxer and before the
// player, which calls wrappedVideo() from the final screen.

// eslint-disable-next-line no-unused-vars
var wrappedVideo = (function () {
  'use strict';
  // the frame being made: a story's 1080x1920, or an X post's 1920x1080 (make sets it)
  var W = 1080;
  var H = 1920;
  var FPS = 30;
  var BACKGROUND = '#050506';
  var CODECS = ['avc1.640032', 'avc1.640028', 'avc1.4d0032', 'avc1.4d0028', 'avc1.42e032', 'avc1.42e028'];

  // cubic-bezier(x1, y1, x2, y2) as CSS has it: x is time, solve for it, return y
  function bezier(x1, y1, x2, y2) {
    var cx = 3 * x1;
    var bx = 3 * (x2 - x1) - cx;
    var ax = 1 - cx - bx;
    var cy = 3 * y1;
    var by = 3 * (y2 - y1) - cy;
    var ay = 1 - cy - by;
    var sx = function (t) {
      return ((ax * t + bx) * t + cx) * t;
    };
    return function (x) {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      var lo = 0;
      var hi = 1;
      var t = x;
      for (var n = 0; n < 24; n++) {
        var v = sx(t) - x;
        if (Math.abs(v) < 1e-6) break;
        if (v > 0) hi = t;
        else lo = t;
        t = (lo + hi) / 2;
      }
      return ((ay * t + by) * t + cy) * t;
    };
  }
  var IN_OUT = bezier(0.83, 0, 0.17, 1);
  var SWEEP = bezier(0.65, 0, 0.35, 1);
  var RING = bezier(0.5, 0, 0.15, 1);
  var FADE = bezier(0.25, 0.1, 0.25, 1);

  var clamp = function (x) {
    return x < 0 ? 0 : x > 1 ? 1 : x;
  };
  var lerp = function (a, b, x) {
    return a + (b - a) * x;
  };
  var nums = function (s) {
    return (String(s).match(/-?[\d.]+/g) || []).map(Number);
  };

  // a curtain shape's transform ("translateX(-560px)", "translateY(2100px)",
  // "scale(0)") as dx, dy, scale, part way (x 0..1) from none to it
  function move(t, x) {
    var m = /^(translateX|translateY|scale)\((-?[\d.]+)/.exec(String(t || ''));
    if (!m) return { dx: 0, dy: 0, s: 1 };
    var v = Number(m[2]);
    if (m[1] === 'translateX') return { dx: v * x, dy: 0, s: 1 };
    if (m[1] === 'translateY') return { dx: 0, dy: v * x, s: 1 };
    return { dx: 0, dy: 0, s: lerp(1, v, x) };
  }

  // the keyframes the player gives every curtain shape: in to cover the screen
  // by 44%, still to 56%, on out by 100%, each leg eased in-out
  function shapeAt(sh, p) {
    if (p < 0.44) return move(sh.from, 1 - IN_OUT(p / 0.44));
    if (p <= 0.56) return move(null, 0);
    return move(sh.to, IN_OUT((p - 0.56) / 0.44));
  }

  // "linear-gradient(180deg, #a 0%, #b 100%)" or a colour, for the box
  function paint(ctx, bg, x, y, w, h) {
    var m = /^linear-gradient\(\s*(-?[\d.]+)deg\s*,\s*([^,]+?)\s+[\d.]+%\s*,\s*([^,]+?)\s+[\d.]+%\s*\)$/.exec(String(bg));
    if (!m) return bg;
    var a = (Number(m[1]) * Math.PI) / 180;
    var dx = Math.sin(a);
    var dy = -Math.cos(a);
    var half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
    var cx = x + w / 2;
    var cy = y + h / 2;
    var g = ctx.createLinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half);
    g.addColorStop(0, m[2]);
    g.addColorStop(1, m[3]);
    return g;
  }

  function curtain(ctx, spec, t) {
    ctx.save();
    if (spec.rot) {
      ctx.translate(W / 2, H / 2);
      ctx.rotate((spec.rot * Math.PI) / 180);
      ctx.translate(-W / 2, -H / 2);
    }
    spec.shapes.forEach(function (sh) {
      var at = shapeAt(sh, clamp((t - (sh.d || 0)) / spec.ms));
      if (at.s <= 0) return;
      ctx.save();
      ctx.translate(at.dx, at.dy);
      if (at.s !== 1) {
        ctx.translate(sh.x + sh.w / 2, sh.y + sh.h / 2);
        ctx.scale(at.s, at.s);
        ctx.translate(-(sh.x + sh.w / 2), -(sh.y + sh.h / 2));
      }
      ctx.fillStyle = paint(ctx, sh.bg, sh.x, sh.y, sh.w, sh.h);
      ctx.beginPath();
      ctx.roundRect(sh.x, sh.y, sh.w, sh.h, Math.min(sh.r || 0, sh.w / 2, sh.h / 2));
      ctx.fill();
      ctx.restore();
    });
    ctx.restore();
  }

  // the path a clip reveal opens the new story through, part way (x 0..1)
  function opening(ctx, spec, x) {
    ctx.beginPath();
    if (spec.sweep) {
      var a = SWEEP(x) * Math.PI * 2;
      ctx.moveTo(spec.sweep.cx, spec.sweep.cy);
      ctx.arc(spec.sweep.cx, spec.sweep.cy, 2400, -Math.PI / 2, -Math.PI / 2 + a);
      ctx.closePath();
      return;
    }
    var e = IN_OUT(x);
    var from = nums(spec.from);
    var to = nums(spec.to);
    if (/^circle/.test(spec.from)) {
      ctx.arc(lerp(from[1], to[1], e), lerp(from[2], to[2], e), Math.max(0, lerp(from[0], to[0], e)), 0, Math.PI * 2);
      return;
    }
    // inset(top right bottom left round r), in px
    var v = from.map(function (f, n) {
      return lerp(f, to[n], e);
    });
    var w = Math.max(0, W - v[1] - v[3]);
    var h = Math.max(0, H - v[0] - v[2]);
    ctx.roundRect(v[3], v[0], w, h, Math.min(v[4] || 0, w / 2, h / 2));
  }

  function rings(ctx, spec, t) {
    var r = spec.rings;
    r.colors.forEach(function (color, n) {
      var s = 13 * RING(clamp((t - n * 62) / spec.ms));
      if (s <= 0) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = 10 * s;
      ctx.beginPath();
      ctx.arc(r.cx, r.cy, 115 * s, 0, Math.PI * 2);
      ctx.stroke();
    });
  }

  // when, from the start of its reveal, a story comes on: in the middle of a
  // curtain (the player swaps it in there), at once under a clip
  function swapAt(spec) {
    if (spec.type !== 'curtain') return 0;
    var ds = spec.shapes.map(function (sh) {
      return sh.d || 0;
    });
    return spec.ms * 0.5 + (Math.min.apply(null, ds) + Math.max.apply(null, ds)) / 2;
  }
  function revealEnd(spec) {
    if (spec.type !== 'curtain') return spec.ms;
    return (
      spec.ms +
      Math.max.apply(
        null,
        spec.shapes.map(function (sh) {
          return sh.d || 0;
        })
      )
    );
  }

  /** A codec this browser encodes H.264 with at w x h (1080x1920 unless said), or null. */
  function codec(w, h) {
    w = w || 1080;
    h = h || 1920;
    if (typeof VideoEncoder !== 'function' || typeof VideoFrame !== 'function' || typeof Mp4Muxer === 'undefined') return Promise.resolve(null);
    var n = 0;
    return (function next() {
      if (n >= CODECS.length) return Promise.resolve(null);
      var c = CODECS[n++];
      return VideoEncoder.isConfigSupported({ codec: c, width: w, height: h, bitrate: 8e6, framerate: FPS })
        .then(function (r) {
          return r && r.supported ? c : next();
        })
        .catch(next);
    })();
  }

  /**
   * @param {{ slides: { tpl: HTMLTemplateElement, w: number, h: number }[],
   *   reveal: (i: number) => object, mount: (host: Element, tpl: HTMLTemplateElement) => void,
   *   speed: number, onProgress?: (x: number) => void, width?: number, height?: number }} o
   * @returns {Promise<Blob>} the MP4
   */
  function make(o) {
    // the frame's size: the slides' own (a story's 1080x1920, an X post's 1920x1080)
    W = o.width || 1080;
    H = o.height || 1920;
    var host = document.createElement('div');
    host.className = 'offstage';
    host.setAttribute('aria-hidden', 'true');
    document.body.appendChild(host);
    var canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    var ctx = canvas.getContext('2d');
    var fontCss = '';
    var failed = null;
    var muxer = null;
    var encoder = null;

    // the story mounted now, held still at any time into it
    var story = null;
    function load(i) {
      var slide = o.slides[i];
      o.mount(host, slide.tpl);
      var node = host.firstElementChild;
      var anims = node.getAnimations ? node.getAnimations({ subtree: true }) : [];
      var end = 0;
      anims.forEach(function (a) {
        a.pause();
        var timing = a.effect.getComputedTiming();
        if (timing.endTime !== Infinity) end = Math.max(end, timing.endTime / o.speed);
      });
      var count = countUp(host, { manual: true, speed: o.speed });
      end = Math.max(end, count.end);
      var images = Array.prototype.map.call(host.querySelectorAll('img'), function (img) {
        return img.decode ? img.decode().catch(function () {}) : null;
      });
      story = { i: i, slide: slide, node: node, anims: anims, count: count, end: end, last: null };
      // the fonts this story uses, embedded once for all its frames
      return Promise.all(images).then(function () {
        return htmlToImage.getFontEmbedCSS(node).then(
          function (css) {
            fontCss = css;
          },
          function () {
            fontCss = '';
          }
        );
      });
    }

    // story i, t ms after it came on, as a picture: drawn while its
    // entrances play, the same picture after
    function frame(t) {
      var s = story;
      if (t >= s.end && s.last) return Promise.resolve(s.last);
      var at = Math.min(t, s.end);
      s.anims.forEach(function (a) {
        var timing = a.effect.getComputedTiming();
        // a loop (the beat's bop) stays at its start: the video holds still between entrances
        a.currentTime = timing.endTime === Infinity ? 0 : at * o.speed;
      });
      s.count.seek(at);
      return htmlToImage
        .toCanvas(s.node, { width: s.slide.w, height: s.slide.h, canvasWidth: W, canvasHeight: H, pixelRatio: 1, cacheBust: false, fontEmbedCSS: fontCss || undefined })
        .then(function (c) {
          if (t >= s.end) s.last = c;
          return c;
        });
    }

    // where the timeline is: the start of the story being made, in ms
    var clock = 0;

    return codec(W, H)
      .then(function (c) {
        if (!c) throw new Error('this browser cannot make the video');
        muxer = new Mp4Muxer.Muxer({ target: new Mp4Muxer.ArrayBufferTarget(), video: { codec: 'avc', width: W, height: H, frameRate: FPS }, fastStart: 'in-memory' });
        encoder = new VideoEncoder({
          output: function (chunk, meta) {
            muxer.addVideoChunk(chunk, meta);
          },
          error: function (err) {
            failed = err;
          },
        });
        encoder.configure({ codec: c, width: W, height: H, bitrate: 8e6, framerate: FPS, avc: { format: 'avc' } });
      })
      .then(function () {
        return (document.fonts ? document.fonts.ready : null);
      })
      .then(function () {
        var n = 0;
        var total = 0;
        var prev = null; // the last picture of the story before
        var i = 0;
        // frames go out one story at a time: story i's reveal, then its stay
        return (function nextStory() {
          if (i >= o.slides.length) return null;
          var spec = o.reveal(i);
          return load(i).then(function () {
            var on = swapAt(spec);
            var stay = Math.min(5200, Math.max(3000, story.end + 1500));
            var item = { spec: spec, start: clock, on: clock + on, revealEnd: clock + revealEnd(spec) };
            var until = item.on + stay + (i === o.slides.length - 1 ? 600 : 0);
            // a rough total for the progress: this story's frames and the rest at about four seconds each
            total = Math.max(total, Math.ceil(((until + (o.slides.length - 1 - i) * 4000) / 1000) * FPS));
            return (function nextFrame() {
              var t = (n * 1000) / FPS;
              if (t >= until) {
                return frame(Infinity).then(function (last) {
                  prev = last;
                  i++;
                  clock = until;
                  return nextStory();
                });
              }
              return draw(item, t, prev)
                .then(function () {
                  return push(n++);
                })
                .then(function () {
                  if (o.onProgress) o.onProgress(Math.min(0.99, n / total));
                  return nextFrame();
                });
            })();
          });
        })();
      })
      .then(function () {
        return encoder.flush();
      })
      .then(function () {
        if (failed) throw failed;
        encoder.close();
        muxer.finalize();
        if (o.onProgress) o.onProgress(1);
        return new Blob([muxer.target.buffer], { type: 'video/mp4' });
      })
      .finally(function () {
        host.remove();
        if (encoder && encoder.state !== 'closed') {
          try {
            encoder.close();
          } catch (err) {}
        }
      });

    // the frame at t: the story before (or the dark) under this story's reveal, or this story on its own
    function draw(item, t, prev) {
      var spec = item.spec;
      var local = t - item.start;
      var under = function () {
        if (prev) ctx.drawImage(prev, 0, 0, W, H);
        else {
          ctx.fillStyle = BACKGROUND;
          ctx.fillRect(0, 0, W, H);
        }
      };
      if (spec.type === 'curtain') {
        var base = t < item.on ? Promise.resolve(null) : frame(t - item.on);
        return base.then(function (pic) {
          if (pic) ctx.drawImage(pic, 0, 0, W, H);
          else under();
          if (t < item.revealEnd) curtain(ctx, spec, local);
        });
      }
      return frame(t - item.on).then(function (pic) {
        if (t >= item.revealEnd) return ctx.drawImage(pic, 0, 0, W, H);
        var x = clamp(local / spec.ms);
        under();
        ctx.save();
        if (spec.fade) ctx.globalAlpha = FADE(x);
        else {
          opening(ctx, spec, x);
          ctx.clip();
        }
        ctx.drawImage(pic, 0, 0, W, H);
        ctx.restore();
        if (spec.rings) rings(ctx, spec, local);
      });
    }

    // the canvas as frame n, without letting the encoder's queue grow
    function push(n) {
      if (failed) return Promise.reject(failed);
      var vf = new VideoFrame(canvas, { timestamp: Math.round((n * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
      encoder.encode(vf, { keyFrame: n % (FPS * 2) === 0 });
      vf.close();
      return (function wait() {
        if (encoder.encodeQueueSize <= 4) return Promise.resolve();
        return new Promise(function (r) {
          setTimeout(r, 4);
        }).then(wait);
      })();
    }
  }

  return {
    make: make,
    supported: function () {
      return codec(1080, 1920);
    },
  };
})();
