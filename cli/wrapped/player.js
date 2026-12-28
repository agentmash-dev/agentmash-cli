// The story page's runtime, inlined by page.mjs into a file that works from
// file:// with no network. It plays the slides drawn into <template
// data-slide> elements: tap or click the left 30% to go back, anywhere else to
// go forward, arrow keys and space too, or swipe; hold to pause, 8 seconds a
// slide. Every story opens with its own reveal (glow/reveals.mjs). With
// prefers-reduced-motion nothing advances on its own and every story shows
// its last frame. Each story settles in, plays its entrances and counts its
// numbers up (glow.css, countUp); the current progress bar fills as it plays.
// After the outro comes the final screen: every story as a picture to save,
// all of them at once, all of them as one video (video.js), and the command
// to copy.
// fit() (fit.mjs) and htmlToImage (vendor/html-to-image.js) are inlined
// before this script.

(function () {
  'use strict';
  var LOGOS = JSON.parse(document.getElementById('logos').textContent);
  var ART = JSON.parse(document.getElementById('art').textContent);
  var YEAR = document.body.getAttribute('data-year');
  var COMMAND = 'npx agentmash wrapped';
  var DURATION = 8000;
  var HOLD = 220;
  var slides = Array.prototype.map.call(document.querySelectorAll('template[data-slide]'), function (t) {
    return { key: t.dataset.key, w: +t.dataset.w, h: +t.dataset.h, label: t.dataset.label, tpl: t, duration: +t.dataset.duration || DURATION };
  });
  // the same stories as X posts, 1920x1080: never played, only drawn for the X downloads and video
  var slidesX = Array.prototype.map.call(document.querySelectorAll('template[data-slide-x]'), function (t) {
    return { key: t.dataset.key, w: +t.dataset.w, h: +t.dataset.h, label: t.dataset.label, tpl: t };
  });
  var xByKey = {};
  slidesX.forEach(function (s) {
    xByKey[s.key] = s;
  });
  var final = document.querySelector('template[data-final]');
  var box = document.querySelector('.box');
  // two faces: the story on screen and, while a reveal opens over it, the next
  var faces = Array.prototype.slice.call(document.querySelectorAll('.face'));
  var cur = 0;
  var stage = faces[cur].querySelector('.stage');
  var holder = document.querySelector('.export');
  var bars = document.querySelector('.bars');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var index = 0;
  var timer = null;
  var started = 0;
  var remaining = DURATION;
  var stopCount = function () {};
  var isHeld = function () {
    return document.body.classList.contains('held');
  };

  function attach(host) {
    host.querySelectorAll('img[data-logo]').forEach(function (img) {
      img.src = LOGOS[img.getAttribute('data-logo')] || '';
    });
    host.querySelectorAll('img[data-art]').forEach(function (img) {
      img.src = ART[img.getAttribute('data-art')] || '';
    });
  }

  // one segment per story: those before it lit, the current one filling for
  // as long as it plays (still and full with reduced motion); none on the final screen
  function drawBars() {
    if (index >= slides.length) return bars.replaceChildren();
    var out = [];
    for (var i = 0; i < slides.length; i++) {
      var seg = document.createElement('i');
      if (i < index) seg.className = 'on';
      else if (i === index) {
        seg.className = 'now';
        seg.style.setProperty('--dur', slides[index].duration + 'ms');
      }
      out.push(seg);
    }
    bars.replaceChildren.apply(bars, out);
  }

  function mount(host, tpl) {
    host.replaceChildren(tpl.content.cloneNode(true));
    attach(host);
    fit(host);
    // fonts can arrive after the first layout on a slow disk: fit again then
    if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(function () { fit(host); });
  }

  var tplOf = function (i) {
    return i < slides.length ? slides[i].tpl : final;
  };

  // a face gets story i (the final screen past the last), wired if it is the final screen
  function load(face, i) {
    var host = face.querySelector('.stage');
    host.classList.remove('enter');
    mount(host, tplOf(i));
    if (i >= slides.length) wireFinal(host);
    face.hidden = false;
    return host;
  }

  // The story on the current face starts: its entrances play a third faster
  // than written, so a story lands in under two seconds, on one quick beat,
  // and its hero number counts up in time with them.
  var SPEED = 1.3;
  function begin(host) {
    stopCount();
    if (reduce.matches) {
      stopCount = function () {};
      return;
    }
    if (host.getAnimations) {
      host.getAnimations({ subtree: true }).forEach(function (a) {
        var timing = a.effect && a.effect.getTiming ? a.effect.getTiming() : null;
        if (timing && timing.iterations !== Infinity) a.playbackRate = SPEED;
      });
    }
    stopCount = countUp(host, { paused: isHeld, speed: SPEED });
  }

  function size() {
    return { w: 1080, h: 1920 };
  }

  // the story scales to the whole viewport, a phone's included
  function layout() {
    var s = size();
    var scale = Math.min(window.innerWidth / s.w, window.innerHeight / s.h);
    box.style.width = s.w * scale + 'px';
    box.style.height = s.h * scale + 'px';
    faces.forEach(function (face) {
      var host = face.querySelector('.stage');
      host.style.width = s.w + 'px';
      host.style.height = s.h + 'px';
      host.style.transform = 'scale(' + scale + ')';
    });
  }

  // ── reveals: every story opens with its own (glow/reveals.mjs, on its
  // <template> as data-reveal). A curtain of shapes in the story's colours
  // sweeps over the screen and the story is swapped in under it; a clip opens
  // the story on top of the old one through a growing shape, or round the
  // dial (sweep). Coordinates are the stories' own 1080x1920 pixels.

  var rv = document.querySelector('.rv');
  var playing = null;
  var IN_OUT = 'cubic-bezier(.83,0,.17,1)';
  var swept = !!(window.CSS && CSS.registerProperty);
  if (swept) {
    try {
      CSS.registerProperty({ name: '--rv-a', syntax: '<angle>', inherits: false, initialValue: '0deg' });
    } catch (err) {}
  }

  var specOf = function (i) {
    var t = tplOf(i);
    try {
      return JSON.parse(t.getAttribute('data-reveal') || 'null') || { type: 'clip', ms: 600, fade: true };
    } catch (err) {
      return { type: 'clip', ms: 600, fade: true };
    }
  };

  function layer() {
    var host = document.createElement('div');
    host.className = 'rv-stage';
    host.style.transform = 'scale(' + box.getBoundingClientRect().width / 1080 + ')';
    rv.replaceChildren(host);
    return host;
  }

  function shapeOf(parent, sh) {
    var el = document.createElement('div');
    el.style.cssText = 'position:absolute;left:' + sh.x + 'px;top:' + sh.y + 'px;width:' + sh.w + 'px;height:' + sh.h + 'px;border-radius:' + (sh.r || 0) + 'px;background:' + sh.bg;
    parent.appendChild(el);
    return el;
  }

  // the story i comes on with its reveal; `ready` runs once it is on the screen to stay
  function reveal(i, ready) {
    var spec = specOf(i);
    var ms = spec.ms || 900;
    var anims = [];
    var timers = [];
    var run = { done: false };
    var out = faces[cur];
    var inn = faces[1 - cur];
    var finish = function () {
      if (run.done) return;
      run.done = true;
      timers.forEach(clearTimeout);
      anims.forEach(function (a) {
        try {
          a.cancel();
        } catch (err) {}
      });
      rv.replaceChildren();
      if (spec.type === 'curtain') {
        if (!run.swapped) swap();
      } else {
        var host = inn.querySelector('.stage');
        host.style.clipPath = '';
        host.style.webkitMaskImage = host.style.maskImage = '';
        inn.classList.remove('top');
        out.hidden = true;
        out.querySelector('.stage').replaceChildren();
        cur = faces.indexOf(inn);
      }
      if (playing === run) playing = null;
    };
    run.finish = finish;
    playing = run;
    var swap = function () {
      run.swapped = true;
      stage = load(out, i);
      ready(stage);
    };

    if (spec.type === 'curtain') {
      var host = layer();
      var parent = host;
      if (spec.rot) {
        parent = document.createElement('div');
        parent.style.cssText = 'position:absolute;inset:0;transform:rotate(' + spec.rot + 'deg);transform-origin:540px 960px';
        host.appendChild(parent);
      }
      var ds = spec.shapes.map(function (sh) {
        return sh.d || 0;
      });
      var lo = Math.min.apply(null, ds);
      var hi = Math.max.apply(null, ds);
      spec.shapes.forEach(function (sh) {
        var el = shapeOf(parent, sh);
        anims.push(
          el.animate(
            [
              { transform: sh.from, easing: IN_OUT },
              { transform: 'none', offset: 0.44, easing: 'linear' },
              { transform: 'none', offset: 0.56, easing: IN_OUT },
              { transform: sh.to },
            ],
            { duration: ms, delay: sh.d || 0, fill: 'both' }
          )
        );
      });
      // every shape covers the screen from (its delay + 44%) to (its delay + 56%): swap in the middle of all of them
      timers.push(setTimeout(swap, ms * 0.5 + (lo + hi) / 2));
      timers.push(setTimeout(finish, ms + hi + 30));
      return;
    }

    // clip: the new story on top, opening
    var top = load(inn, i);
    inn.classList.add('top');
    if (spec.fade) {
      anims.push(top.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: 'ease-out', fill: 'both' }));
    } else if (spec.sweep && swept) {
      var mask = 'conic-gradient(from 0deg at ' + spec.sweep.cx + 'px ' + spec.sweep.cy + 'px, #000 var(--rv-a), transparent 0)';
      top.style.webkitMaskImage = top.style.maskImage = mask;
      anims.push(top.animate([{ '--rv-a': '0deg' }, { '--rv-a': '360deg' }], { duration: ms, easing: 'cubic-bezier(.65,0,.35,1)', fill: 'both' }));
    } else {
      var from = spec.sweep ? 'circle(0px at ' + spec.sweep.cx + 'px ' + spec.sweep.cy + 'px)' : spec.from;
      var to = spec.sweep ? 'circle(2300px at ' + spec.sweep.cx + 'px ' + spec.sweep.cy + 'px)' : spec.to;
      anims.push(top.animate([{ clipPath: from }, { clipPath: to }], { duration: ms, easing: 'cubic-bezier(.83,0,.17,1)', fill: 'both' }));
    }
    if (spec.rings) {
      var rings = layer();
      spec.rings.colors.forEach(function (color, n) {
        var ring = shapeOf(rings, { x: spec.rings.cx - 120, y: spec.rings.cy - 120, w: 240, h: 240, r: 120, bg: 'transparent' });
        ring.style.border = '10px solid ' + color;
        anims.push(ring.animate([{ transform: 'scale(0)' }, { transform: 'scale(13)' }], { duration: ms, delay: n * 62, easing: 'cubic-bezier(.5,0,.15,1)', fill: 'both' }));
      });
    }
    stage = top;
    ready(top);
    timers.push(setTimeout(finish, ms + 30));
  }

  function label() {
    box.setAttribute('aria-label', index < slides.length ? slides[index].label + ', ' + (index + 1) + ' of ' + slides.length : 'your story, to keep');
  }

  function show(i) {
    var target = Math.max(0, Math.min(i, slides.length));
    if (playing) playing.finish();
    var first = !stage.firstChild;
    var from = index;
    index = target;
    // the save button is for a story; the final screen has its own tiles
    if (keepButton) keepButton.hidden = index >= slides.length;
    label();
    drawBars();
    schedule();
    var settle = function (host) {
      begin(host);
    };
    if (reduce.matches || (!first && target === from)) {
      faces[1 - cur].hidden = true;
      stage = load(faces[cur], index);
      begin(stage);
      layout();
      return;
    }
    layout();
    reveal(index, settle);
  }

  function next() {
    if (index < slides.length) show(index + 1);
  }

  function back() {
    if (index > 0) show(index - 1);
  }

  function schedule() {
    clearTimeout(timer);
    timer = null;
    remaining = index < slides.length ? slides[index].duration : DURATION;
    if (reduce.matches || index >= slides.length) return;
    started = Date.now();
    timer = setTimeout(next, remaining);
  }

  function pause() {
    document.body.classList.add('held');
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    remaining -= Date.now() - started;
  }

  function resume() {
    document.body.classList.remove('held');
    if (reduce.matches || index >= slides.length || timer) return;
    started = Date.now();
    timer = setTimeout(next, Math.max(0, remaining));
  }

  // A press shorter than HOLD is a tap (left 30% back, else on); a longer one
  // pauses until released. A sideways swipe goes on (to the left) or back.
  var down = null;
  var holdTimer = null;
  var held = false;
  document.addEventListener('pointerdown', function (e) {
    if (e.button > 0 || e.target.closest('button, a, [data-action], [data-sheet]')) return;
    down = { x: e.clientX, y: e.clientY };
    held = false;
    holdTimer = setTimeout(function () {
      held = true;
      pause();
    }, HOLD);
  });
  document.addEventListener('pointermove', function (e) {
    if (!down || held) return;
    if (Math.abs(e.clientX - down.x) > 12) clearTimeout(holdTimer);
  });
  document.addEventListener('pointerup', function (e) {
    clearTimeout(holdTimer);
    if (!down) return;
    var start = down;
    down = null;
    if (held) {
      held = false;
      resume();
      return;
    }
    var dx = e.clientX - start.x;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(e.clientY - start.y)) {
      if (dx < 0) next();
      else back();
      return;
    }
    var r = box.getBoundingClientRect();
    if (start.x - r.left < r.width * 0.3) back();
    else next();
  });
  document.addEventListener('pointercancel', function () {
    clearTimeout(holdTimer);
    down = null;
    if (held) {
      held = false;
      resume();
    }
  });
  // a held finger on a phone opens the context menu otherwise
  document.addEventListener('contextmenu', function (e) {
    if (!e.target.closest('a')) e.preventDefault();
  });

  // "spin again" and the like: the story plays from its first frame again
  document.addEventListener('click', function (e) {
    var action = e.target.closest('[data-action]');
    if (!action || index >= slides.length) return;
    e.preventDefault();
    stage = load(faces[cur], index);
    begin(stage);
    drawBars();
    schedule();
  });

  document.addEventListener('keydown', function (e) {
    // the save sheet keeps the keys while it is open: Escape closes it
    if (sheet && !sheet.hidden) {
      if (e.key === 'Escape') closeSheet();
      return;
    }
    if (e.target.closest('button, a')) {
      if (e.key === 'ArrowLeft') back();
      return;
    }
    if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();
      next();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      back();
    }
  });

  window.addEventListener('resize', layout);
  if (reduce.addEventListener) reduce.addEventListener('change', schedule);

  // ── the final screen ──────────────────────────────────────────────────

  // Where the saved stories and the video are for, picked on the final
  // screen: 'insta' saves the stories as they play, 1080x1920; 'x' saves each
  // story's X post (data-slide-x), its own 1920x1080 layout, the shape X
  // shows in the timeline.
  var FORMAT = 'insta';

  function fileName(key, format) {
    return 'agentmash-wrapped-' + YEAR + '-' + key + ((format || FORMAT) === 'x' ? '-x' : '') + '.png';
  }

  /** The slide a download draws for a format ('insta' or 'x', the one picked when left out): the story, or its X post. */
  function forFormat(slide, format) {
    return (format || FORMAT) === 'x' && xByKey[slide.key] ? xByKey[slide.key] : slide;
  }

  // Pictures are drawn one at a time: they share the one offstage holder.
  var drawing = Promise.resolve();

  // Draws one story and returns a PNG data URL: 1080x1920, or its X post at 1920x1080.
  function png(story, format) {
    var run = drawing.then(function () {
      return draw(story, format);
    });
    drawing = run.catch(function () {});
    return run;
  }

  function draw(story, format) {
    var slide = forFormat(story, format);
    mount(holder, slide.tpl);
    var node = holder.firstElementChild;
    var images = Array.prototype.map.call(holder.querySelectorAll('img'), function (img) {
      return img.decode ? img.decode().catch(function () {}) : null;
    });
    // at its own size: a story 1080 wide, its height to the nearest 10 px (1080x1920); an X post 1920x1080
    var width = slide.w;
    var height = slide.w === 1080 ? Math.round((slide.h * 108) / slide.w) * 10 : slide.h;
    return (document.fonts ? document.fonts.ready : Promise.resolve())
      .then(function () {
        return Promise.all(images);
      })
      .then(function () {
        fit(holder);
        return htmlToImage.toPng(node, { width: slide.w, height: slide.h, canvasWidth: width, canvasHeight: height, pixelRatio: 1, cacheBust: false });
      })
      .finally(function () {
        holder.replaceChildren();
      });
  }

  function save(url, name) {
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  var wait = function (ms) {
    return new Promise(function (r) {
      setTimeout(r, ms);
    });
  };

  function labelOf(button) {
    return button.querySelector('[data-label]') || button;
  }

  function busy(button, text) {
    var label = labelOf(button);
    if (!button.dataset.idle) button.dataset.idle = label.textContent;
    label.textContent = text;
  }

  function idle(button, text, ms) {
    var label = labelOf(button);
    label.textContent = text;
    setTimeout(function () {
      label.textContent = button.dataset.idle;
      button.disabled = false;
    }, ms);
  }

  function downloadAll(button) {
    button.disabled = true;
    var i = 0;
    // one file at a time: browsers drop downloads started in a burst
    (function step() {
      if (i >= slides.length) return idle(button, 'saved ' + slides.length + ' stories', 2500);
      busy(button, 'saving ' + (i + 1) + ' of ' + slides.length);
      var slide = slides[i++];
      png(slide)
        .then(function (url) {
          save(url, fileName(slide.key));
          return wait(350);
        })
        .then(step, function () {
          idle(button, 'could not save, try again', 2500);
        });
    })();
  }

  function copy(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).catch(fallback);
    return fallback();
    function fallback() {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      var ok = false;
      try {
        ok = document.execCommand('copy');
      } catch (err) {}
      area.remove();
      return ok ? Promise.resolve() : Promise.reject(new Error('copy'));
    }
  }

  // The stories as one video (video.js): made here, frame by frame, saved as an MP4.
  function videoOptions(onProgress) {
    // the X video: the X posts, each opening with its own wide reveal
    var x = FORMAT === 'x' && slidesX.length === slides.length;
    var list = x ? slidesX : slides;
    var reveal = x
      ? function (i) {
          try {
            return JSON.parse(slidesX[i].tpl.getAttribute('data-reveal') || 'null') || { type: 'clip', ms: 600, fade: true };
          } catch (err) {
            return { type: 'clip', ms: 600, fade: true };
          }
        }
      : specOf;
    return { slides: list, reveal: reveal, mount: mount, speed: SPEED, onProgress: onProgress, width: list[0] ? list[0].w : 1080, height: list[0] ? list[0].h : 1920 };
  }

  function downloadVideo(button) {
    button.disabled = true;
    busy(button, 'making 0%');
    wrappedVideo
      .make(
        videoOptions(function (x) {
          labelOf(button).textContent = 'making ' + Math.round(x * 100) + '%';
        })
      )
      .then(
        function (blob) {
          var url = URL.createObjectURL(blob);
          save(url, 'agentmash-wrapped-' + YEAR + (FORMAT === 'x' ? '-x' : '') + '.mp4');
          setTimeout(function () {
            URL.revokeObjectURL(url);
          }, 60000);
          idle(button, 'saved', 2500);
        },
        function () {
          idle(button, 'could not make it, try again', 2500);
        }
      );
  }

  // ── save or post a story ──────────────────────────────────────────────
  // People were screenshotting the stories as they moved on. Every story has
  // a save button: it holds the story and opens a sheet to post it on X or
  // save it for X or Instagram. The final screen posts the share card.

  var POST_TEXT = 'my ' + YEAR + ' with coding agents, wrapped\n\nget yours: ' + COMMAND;
  var POST_URL = 'https://agentmash.dev/wrapped';
  var keepButton = document.querySelector('[data-keep]');
  var sheet = document.querySelector('[data-sheet]');
  var coarse = window.matchMedia('(pointer: coarse)');

  // a picture drawn once per story and format, ahead of the press that wants it
  var pictures = {};
  function picture(story, format) {
    var id = story.key + '|' + format;
    if (!pictures[id]) {
      pictures[id] = png(story, format).catch(function (err) {
        delete pictures[id];
        throw err;
      });
    }
    return pictures[id];
  }

  function blobOf(url) {
    var bin = atob(url.slice(url.indexOf(',') + 1));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: 'image/png' });
  }

  /** A phone's share sheet when it takes pictures: it hands the picture to the X app itself. */
  function shareSheet(name) {
    if (!coarse.matches || !navigator.canShare || !navigator.share) return false;
    try {
      return navigator.canShare({ files: [new File([new Blob()], name, { type: 'image/png' })] });
    } catch (err) {
      return false;
    }
  }

  /**
   * Posts a story's X post: on a phone through the share sheet, picture and
   * words together; elsewhere the picture is saved and X's composer opens
   * with the words, the picture to drop in from the downloads.
   */
  function postOnX(story, button) {
    var name = fileName(story.key, 'x');
    var phone = shareSheet(name);
    // X's tab opens on the press itself, so no popup blocker stops it, and gets its address once the picture is saved
    var tab = phone ? null : window.open('', '_blank');
    if (tab) tab.opener = null;
    button.disabled = true;
    busy(button, 'getting it ready…');
    picture(story, 'x').then(
      function (url) {
        if (phone) {
          return navigator.share({ files: [new File([blobOf(url)], name, { type: 'image/png' })], text: POST_TEXT + '\n' + POST_URL }).then(
            function () {
              idle(button, 'posted', 2500);
            },
            function () {
              idle(button, 'not posted', 2000);
            }
          );
        }
        save(url, name);
        var intent = 'https://x.com/intent/post?text=' + encodeURIComponent(POST_TEXT) + '&url=' + encodeURIComponent(POST_URL);
        if (tab) tab.location.href = intent;
        else window.open(intent, '_blank', 'noopener');
        idle(button, 'saved, drop it into the post', 5000);
      },
      function () {
        if (tab) tab.close();
        idle(button, 'could not make it, try again', 2500);
      }
    );
  }

  function saveOne(story, format, button) {
    button.disabled = true;
    busy(button, 'saving…');
    picture(story, format).then(
      function (url) {
        save(url, fileName(story.key, format));
        idle(button, 'saved', 1800);
      },
      function () {
        idle(button, 'could not save, try again', 2500);
      }
    );
  }

  function openSheet() {
    if (!sheet || index >= slides.length) return;
    pause();
    var story = slides[index];
    var what = sheet.querySelector('[data-keep-what]');
    if (what) what.textContent = story.label;
    sheet.hidden = false;
    // the X post is drawn now, so posting it is quick
    picture(story, 'x');
    var first = sheet.querySelector('[data-keep-do]');
    if (first) first.focus();
  }

  function closeSheet() {
    if (!sheet || sheet.hidden) return;
    sheet.hidden = true;
    resume();
    if (keepButton) keepButton.focus();
  }

  if (keepButton && sheet) {
    keepButton.addEventListener('click', openSheet);
    sheet.addEventListener('click', function (e) {
      var button = e.target.closest('[data-keep-do]');
      if (!button) {
        // a press on the dark around the sheet closes it
        if (!e.target.closest('.sheet-in')) closeSheet();
        return;
      }
      var what = button.getAttribute('data-keep-do');
      var story = slides[index];
      if (what === 'close') closeSheet();
      else if (what === 'post') postOnX(story, button);
      else saveOne(story, what, button);
    });
  }

  /** The story the final screen posts: the share card, else the first story. */
  function cardStory() {
    for (var i = 0; i < slides.length; i++) if (slides[i].key === 'share') return slides[i];
    return slides[0];
  }

  function wireFinal(host) {
    fillGrid(host);
    // the card's X post is drawn ahead, so "post on x" is quick
    if (slides.length) picture(cardStory(), 'x');
    // instagram or x: the switch above the download tiles, for everything saved after it
    var formats = host.querySelectorAll('[data-format]');
    formats.forEach(function (button) {
      button.addEventListener('click', function () {
        FORMAT = button.getAttribute('data-format');
        formats.forEach(function (other) {
          var on = other === button;
          other.classList.toggle('on', on);
          other.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        // a saved mark is for the other format's file: clear them
        host.querySelectorAll('.fin-thumb.saved').forEach(function (thumb) {
          thumb.classList.remove('saved');
          var badge = thumb.querySelector('.fin-badge');
          if (badge) badge.textContent = '↓';
        });
      });
    });
    host.querySelectorAll('[data-do]').forEach(function (button) {
      button.addEventListener('click', function () {
        var what = button.getAttribute('data-do');
        if (what === 'video') downloadVideo(button);
        else if (what === 'all') downloadAll(button);
        else if (what === 'post' && slides.length) postOnX(cardStory(), button);
        else if (what === 'copy') copied(button, host);
      });
    });
    // a browser that cannot encode the video gets the stories tile across the row
    var video = host.querySelector('[data-do="video"]');
    if (video) {
      wrappedVideo.supported().then(function (codec) {
        if (codec) return;
        video.remove();
        var all = host.querySelector('[data-do="all"]');
        if (all) all.classList.add('fin-wide');
      });
    }
  }

  // One click copies the command: the pill goes green with "copied" over the
  // command and a check, and the chip above it shows what is in the
  // clipboard, for 1.6 seconds.
  var copiedTimer = null;
  function copied(button, host) {
    var act = button.querySelector('[data-copied]');
    var chip = host.querySelector('[data-chip]');
    var said = host.querySelector('[data-said]');
    copy(COMMAND).then(
      function () {
        clearTimeout(copiedTimer);
        button.classList.remove('copied');
        void button.offsetWidth;
        button.classList.add('copied');
        chip.classList.add('on');
        said.textContent = 'copied ' + COMMAND;
        copiedTimer = setTimeout(function () {
          button.classList.remove('copied');
          chip.classList.remove('on');
          said.textContent = '';
        }, 1600);
      },
      function () {
        act.textContent = 'select and copy';
      }
    );
  }

  // The final screen's grid: every story still, small, a tap saves it as a PNG.
  function fillGrid(host) {
    var grid = host.querySelector('[data-grid]');
    if (!grid) return;
    slides.forEach(function (slide, i) {
      var thumb = document.createElement('button');
      thumb.type = 'button';
      thumb.className = 'fin-thumb';
      thumb.setAttribute('aria-label', 'save ' + slide.label);
      thumb.setAttribute('data-a', 'rise');
      thumb.style.setProperty('--d', 260 + i * 45 + 'ms');
      var still = document.createElement('div');
      still.className = 'g-still';
      still.appendChild(slide.tpl.content.cloneNode(true));
      thumb.appendChild(still);
      var badge = document.createElement('span');
      badge.className = 'fin-badge';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = '↓';
      thumb.appendChild(badge);
      thumb.addEventListener('click', function () {
        if (thumb.disabled) return;
        thumb.disabled = true;
        png(slide).then(
          function (url) {
            save(url, fileName(slide.key));
            thumb.classList.add('saved');
            badge.textContent = '✓';
            thumb.disabled = false;
          },
          function () {
            thumb.disabled = false;
          }
        );
      });
      grid.appendChild(thumb);
    });
    attach(grid);
    fit(grid);
  }

  // the QA tools drive these; nothing on the page needs them
  window.wrapped = {
    show: show,
    png: png,
    slides: slides,
    slidesX: slidesX,
    fileName: fileName,
    video: function (onProgress) {
      return wrappedVideo.make(videoOptions(onProgress));
    },
  };

  // the story starts when its window is in front (a browser can open it
  // behind the terminal), and waits while the window is hidden
  function start() {
    if (document.hidden) {
      document.addEventListener('visibilitychange', function once() {
        if (document.hidden) return;
        document.removeEventListener('visibilitychange', once);
        show(0);
      });
    } else show(0);
  }
  document.addEventListener('visibilitychange', function () {
    if (!stage.firstChild) return;
    if (document.hidden) pause();
    else resume();
  });

  start();
})();
