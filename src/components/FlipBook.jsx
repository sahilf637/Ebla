import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { HighlightLayer, tapHighlight } from '../highlights';
import { pdfjs } from '../pdf';

/*
 * Book mode: one page at a time (portrait) or an open book with two pages (landscape).
 * Pages turn with a 3D flip — tap the edges, use the arrow keys, or drag/swipe the page
 * and it follows your finger. Rendered pages are cached as bitmaps so a turn never waits
 * for pdf.js, and neighbours are rendered ahead of time.
 */

const DURATION = 620;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- rendered-page cache (per document, small LRU) ----------
const caches = new WeakMap();
const MAX_READY = 16;
const keyOf = (n, scale) => `${n}@${scale.toFixed(4)}`;
function cacheFor(doc) {
  let c = caches.get(doc);
  if (!c) { c = { pending: new Map(), ready: new Map() }; caches.set(doc, c); }
  return c;
}
function readyCanvas(doc, n, scale) {
  const c = cacheFor(doc), k = keyOf(n, scale);
  const v = c.ready.get(k);
  if (v) { c.ready.delete(k); c.ready.set(k, v); } // mark as recently used
  return v;
}
function renderPage(doc, n, scale) {
  const c = cacheFor(doc), k = keyOf(n, scale);
  const hit = readyCanvas(doc, n, scale);
  if (hit) return Promise.resolve(hit);
  if (c.pending.has(k)) return c.pending.get(k);
  const p = (async () => {
    const pg = await doc.getPage(n);
    const vp = pg.getViewport({ scale });
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    const maxPx = 8e6;
    if (vp.width * vp.height * dpr * dpr > maxPx) dpr = Math.sqrt(maxPx / (vp.width * vp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width * dpr);
    canvas.height = Math.floor(vp.height * dpr);
    await pg.render({ canvas, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined }).promise;
    c.ready.set(k, canvas);
    while (c.ready.size > MAX_READY) c.ready.delete(c.ready.keys().next().value);
    return canvas;
  })();
  c.pending.set(k, p);
  p.finally(() => c.pending.delete(k)).catch(() => {});
  return p;
}

/** The sharpest bitmap of page n the book already has (to show instantly elsewhere), or null. */
export function bookBitmap(doc, n) {
  const c = caches.get(doc);
  if (!c) return null;
  let best = null;
  for (const [k, v] of c.ready) if (k.startsWith(n + '@') && (!best || v.width > best.width)) best = v;
  return best;
}

// ---------- one page image (+ selectable text when resting) ----------
const PageImage = memo(function PageImage({ doc, n, scale }) {
  const ref = useRef();
  // layout effect: when the bitmap is cached we draw before the browser paints — no flash after a turn
  useLayoutEffect(() => {
    const cv = ref.current;
    let alive = true;
    const draw = (src) => {
      if (!alive || !src) return;
      cv.width = src.width; cv.height = src.height;
      cv.getContext('2d').drawImage(src, 0, 0);
      cv.classList.add('ready');
    };
    const hit = readyCanvas(doc, n, scale);
    if (hit) draw(hit);
    else { cv.classList.remove('ready'); renderPage(doc, n, scale).then(draw, () => {}); }
    return () => { alive = false; };
  }, [doc, n, scale]);
  return (
    <>
      <span className="page-num">{n}</span>
      <canvas ref={ref} className="page-canvas flip-canvas" />
    </>
  );
});

function TextLayer({ doc, n, scale }) {
  const ref = useRef();
  useEffect(() => {
    let task = null, alive = true;
    (async () => {
      const pg = await doc.getPage(n);
      if (!alive) return;
      ref.current.replaceChildren();
      task = new pdfjs.TextLayer({ textContentSource: pg.streamTextContent(), container: ref.current, viewport: pg.getViewport({ scale }) });
      await task.render();
    })().catch(() => {});
    return () => { alive = false; task?.cancel(); };
  }, [doc, n, scale]);
  return <div ref={ref} className="textLayer" />;
}

function Slot({ doc, n, scale, w, h, x, text }) {
  return (
    <div className="flip-page pdf-page" data-page={n}
      style={{ left: x, width: w, height: h, '--scale-factor': scale, '--total-scale-factor': scale, '--user-unit': 1 }}>
      <PageImage doc={doc} n={n} scale={scale} />
      <HighlightLayer n={n} />
      {text && <TextLayer doc={doc} n={n} scale={scale} />}
    </div>
  );
}

// ---------- the book ----------
export const FlipBook = forwardRef(function FlipBook({ doc, base, page, total, onPage, onCenterTap, onLayout, onZoom, allowSpread = true }, apiRef) {
  const stageRef = useRef();
  const [size, setSize] = useState(null);
  const [anim, setAnim] = useState(null);
  const [bump, setBump] = useState(0);
  const leafRef = useRef(), frontShadeRef = useRef(), backShadeRef = useRef(), backRef = useRef(), castRef = useRef();
  const cfgRef = useRef(null), rafRef = useRef(0), pendingP = useRef(0), drag = useRef(null);
  const bookRef = useRef(), pts = useRef(new Map()), pinch = useRef(null), lastTap = useRef(null), tapTimer = useRef(0);

  useLayoutEffect(() => {
    const el = stageRef.current;
    const measure = () => setSize((s) => (s && s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    measure(); // first measurement right away, so the book appears without waiting a frame
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const spread = allowSpread && !!size && size.w > size.h && size.w >= 560;
  useEffect(() => { if (size) onLayout?.(spread); }, [spread, !!size]); // eslint-disable-line

  const margin = size && size.w < 520 ? 10 : 22;
  const scale = size ? Math.min((size.w - margin * 2) / (base.w * (spread ? 2 : 1)), (size.h - margin * 2) / base.h) : 1;
  const pw = Math.floor(base.w * scale), ph = Math.floor(base.h * scale);
  const bookW = pw * (spread ? 2 : 1);
  const step = spread ? 2 : 1;
  const left = spread ? page - ((page - 1) % 2) : page; // spreads are 1–2, 3–4, …
  const valid = (n) => n >= 1 && n <= total;
  const canGo = (dir) => (dir > 0 ? left + step <= total : left > 1);

  // render neighbours ahead so turning is instant
  useEffect(() => {
    if (!size) return;
    const t = setTimeout(() => {
      for (const n of [left + step, left + step + 1, left - step, left - step + 1, left + 2 * step, left + 2 * step + 1]) if (valid(n)) renderPage(doc, n, scale);
    }, 120);
    return () => clearTimeout(t);
  }, [left, scale, spread, doc]); // eslint-disable-line

  // which pages the turning leaf carries, what lies underneath, and where it ends up
  const build = useCallback((dir) => {
    if (!spread) {
      return dir > 0
        ? { dir, side: 'right', front: left, back: null, under: [left + 1], final: left + 1, angle: (p) => -180 * p }
        : { dir, side: 'right', front: left - 1, back: null, under: [left], final: left - 1, angle: (p) => -180 * (1 - p) };
    }
    return dir > 0
      ? { dir, side: 'right', front: left + 1, back: left + 2, under: [left, left + 3], final: left + 2, angle: (p) => -180 * p }
      : { dir, side: 'left', front: left, back: left - 1, under: [left - 2, left + 1], final: left - 2, angle: (p) => 180 * p };
  }, [spread, left]);

  // paint one frame of the turn (imperative: no React render per frame)
  const apply = useCallback((p) => {
    const cfg = cfgRef.current, leaf = leafRef.current;
    if (!cfg || !leaf) { pendingP.current = p; return; }
    const a = cfg.angle(p);
    const t = Math.abs(a) / 180; // 0 flat … 0.5 upright … 1 turned over
    const lift = Math.sin(Math.PI * t);
    leaf.style.transform = `rotateY(${a}deg)`;
    frontShadeRef.current.style.opacity = Math.min(0.55, t * 1.1);
    backShadeRef.current.style.opacity = Math.min(0.5, (1 - t) * 1.0);
    // single page: there's no left page for the leaf to land on, so it fades as it turns away
    if (!spread && backRef.current) backRef.current.style.opacity = Math.max(0, 1 - (t - 0.5) * 2.4);
    // shadow the leaf casts on the page being revealed
    const cast = castRef.current;
    if (cast) {
      const edge = pw * Math.cos(Math.PI * Math.min(t, 0.5)); // projected free edge, measured from the spine
      const width = 18 + 70 * lift;
      if (cfg.side === 'right') {
        const x0 = spread ? pw : 0;
        cast.style.left = `${x0 + edge}px`;
        cast.style.width = `${width}px`;
        cast.style.background = 'linear-gradient(to right, rgb(0 0 0 / .32), transparent)';
      } else {
        cast.style.left = `${pw - edge - width}px`;
        cast.style.width = `${width}px`;
        cast.style.background = 'linear-gradient(to left, rgb(0 0 0 / .32), transparent)';
      }
      cast.style.opacity = t < 0.5 ? lift : 0;
    }
  }, [pw, spread]);

  const finish = useCallback((complete) => {
    cancelAnimationFrame(rafRef.current);
    const cfg = cfgRef.current;
    cfgRef.current = null;
    setAnim(null);
    if (complete && cfg) onPage(cfg.final);
  }, [onPage]);

  const tween = useCallback((from, to, dur, easing, done) => {
    cancelAnimationFrame(rafRef.current);
    if (reducedMotion() || dur <= 0) { apply(to); done(); return; }
    const t0 = performance.now();
    const frame = (now) => {
      const k = Math.min(1, (now - t0) / dur);
      apply(from + (to - from) * easing(k));
      if (k < 1) rafRef.current = requestAnimationFrame(frame);
      else done();
    };
    rafRef.current = requestAnimationFrame(frame);
  }, [apply]);

  const flip = useCallback((dir) => {
    if (cfgRef.current) { // already turning: land it now and start the next one
      const cur = cfgRef.current;
      cancelAnimationFrame(rafRef.current);
      cfgRef.current = null;
      setAnim(null);
      onPage(cur.final);
      return;
    }
    if (!canGo(dir)) { setBump(dir); setTimeout(() => setBump(0), 320); return; }
    const cfg = { ...build(dir), auto: true };
    cfgRef.current = cfg;
    pendingP.current = 0;
    setAnim(cfg);
  }, [build, canGo, onPage]); // eslint-disable-line

  useImperativeHandle(apiRef, () => ({ flip }), [flip]);

  // once the leaf is mounted: place it, then run the automatic turn
  useLayoutEffect(() => {
    if (!anim) return;
    apply(pendingP.current);
    if (anim.auto) tween(0, 1, DURATION, easeInOut, () => finish(true));
  }, [anim]); // eslint-disable-line

  useEffect(() => () => { cancelAnimationFrame(rafRef.current); clearTimeout(tapTimer.current); }, []);

  // ---------- zoom: pinch (two fingers) or double tap → close-up of one page ----------
  // where on which page a screen point is
  const spotAt = (x, y) => {
    let el = document.elementFromPoint(x, y)?.closest?.('.flip-page');
    if (!el || !stageRef.current.contains(el)) {
      const slots = [...stageRef.current.querySelectorAll('.flip-page')];
      el = slots.sort((a, b) => Math.abs(a.getBoundingClientRect().left + a.offsetWidth / 2 - x) - Math.abs(b.getBoundingClientRect().left + b.offsetWidth / 2 - x))[0];
    }
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { n: Number(el.dataset.page), fx: Math.min(1, Math.max(0, (x - r.left) / r.width)), fy: Math.min(1, Math.max(0, (y - r.top) / r.height)) };
  };
  const pinchPts = () => { const [a, b] = [...pts.current.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
  const startPinch = () => {
    if (cfgRef.current) { // cancel a turn in progress
      const d = drag.current;
      if (d?.active) tween(d.p, 0, 160, easeOut, () => finish(false));
    }
    drag.current = null;
    clearTimeout(tapTimer.current); lastTap.current = null;
    const m = pinchPts();
    const spot = spotAt(m.x, m.y);
    const book = bookRef.current;
    if (!spot || !book) return;
    const r = book.getBoundingClientRect();
    book.style.transition = 'none';
    book.style.transformOrigin = `${m.x - r.left}px ${m.y - r.top}px`;
    pinch.current = { ...spot, d0: m.d, x0: m.x, y0: m.y, x: m.x, y: m.y, ratio: 1 };
  };
  const movePinch = () => {
    const g = pinch.current, m = pinchPts();
    g.x = m.x; g.y = m.y;
    const r = m.d / g.d0;
    g.ratio = r < 0.9 ? 0.9 - (0.9 - r) * 0.2 : r; // the book can't get smaller than it is: a little give only
    bookRef.current.style.transform = `translate3d(${g.x - g.x0}px, ${g.y - g.y0}px, 0) scale(${g.ratio})`;
  };
  const endPinch = () => {
    const g = pinch.current, book = bookRef.current;
    pinch.current = 'done'; // ignore the remaining finger until it lifts
    if (!book) return;
    const reset = () => { book.style.transition = ''; book.style.transform = ''; book.style.transformOrigin = ''; };
    if (g.ratio > 1.12) {
      onZoom?.({ n: g.n, fx: g.fx, fy: g.fy, x: g.x, y: g.y, scale: scale * g.ratio });
      setTimeout(reset, 80); // the close-up is on top by then
    } else {
      book.style.transition = 'transform .22s cubic-bezier(.2,.9,.3,1)';
      book.style.transform = '';
      setTimeout(reset, 240);
    }
  };

  // ---------- pointer: tap zones + drag to turn ----------
  const onPointerDown = (e) => {
    if (e.button > 0) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2 && e.pointerType !== 'mouse' && onZoom) { startPinch(); return; }
    if (pts.current.size > 1 || pinch.current) return;
    drag.current = { x: e.clientX, y: e.clientY, t: performance.now(), type: e.pointerType, active: false, p: 0, vx: 0, lx: e.clientX, lt: performance.now() };
  };
  const onPointerMove = (e) => {
    if (pts.current.has(e.pointerId)) pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current) { if (pinch.current !== 'done' && pts.current.size >= 2) movePinch(); return; }
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.active) {
      if (d.type === 'mouse' || cfgRef.current || d.blocked) return; // mouse drags select text instead
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.2 && !document.getSelection()?.toString()) {
        const dir = dx < 0 ? 1 : -1;
        if (!canGo(dir)) { d.blocked = true; setBump(dir); setTimeout(() => setBump(0), 320); return; }
        try { stageRef.current.setPointerCapture(e.pointerId); } catch { /* synthetic or already released */ }
        d.active = true;
        d.dir = dir;
        const cfg = build(dir);
        cfgRef.current = cfg;
        pendingP.current = 0;
        setAnim(cfg);
      }
      return;
    }
    const span = spread ? pw * 1.15 : pw * 0.95;
    d.p = Math.max(0, Math.min(1, (-dx * d.dir) / span));
    const now = performance.now();
    d.vx = (-(e.clientX - d.lx) * d.dir) / Math.max(1, now - d.lt);
    d.lx = e.clientX; d.lt = now;
    apply(d.p);
  };
  const onPointerUp = (e) => {
    pts.current.delete(e.pointerId);
    if (pinch.current) {
      if (pinch.current !== 'done' && pts.current.size < 2) endPinch();
      if (!pts.current.size) pinch.current = null;
      return;
    }
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.active) {
      const complete = d.p > 0.35 || d.vx > 0.35;
      const remaining = complete ? 1 - d.p : d.p;
      tween(d.p, complete ? 1 : 0, 140 + DURATION * 0.75 * remaining, easeOut, () => finish(complete));
      return;
    }
    const moved = Math.hypot(e.clientX - d.x, e.clientY - d.y);
    if (moved > 8 || document.getSelection()?.toString()) return;
    if (e.target.closest?.('.textLayer span') && e.pointerType === 'mouse' && e.detail > 1) return; // double-click selects a word
    if (tapHighlight(e.clientX, e.clientY)) return;
    const r = stageRef.current.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width;
    if (fx < 0.28) flip(-1);
    else if (fx > 0.72) flip(1);
    else if (!onZoom) onCenterTap?.();
    else {
      // middle of the page: one tap shows/hides the controls, a double tap zooms into what's there
      const now = performance.now(), x = e.clientX, y = e.clientY;
      const lt = lastTap.current;
      if (lt && now - lt.t < 280 && Math.hypot(x - lt.x, y - lt.y) < 40) {
        clearTimeout(tapTimer.current); lastTap.current = null;
        const spot = spotAt(x, y);
        if (spot) onZoom({ ...spot, x, y, smart: true });
      } else {
        lastTap.current = { x, y, t: now };
        clearTimeout(tapTimer.current);
        tapTimer.current = setTimeout(() => { lastTap.current = null; onCenterTap?.(); }, 280);
      }
    }
  };

  // ---------- what's on the table ----------
  const resting = anim ? anim.under : spread ? [left, left + 1] : [left];
  const slotX = (n, i) => (spread ? (anim ? (i === 0 ? 0 : pw) : (n === left ? 0 : pw)) : 0);
  const leafX = anim && anim.side === 'right' ? (spread ? pw : 0) : 0;

  return (
    <div ref={stageRef} className="flip-stage" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
      onPointerCancel={(e) => {
        pts.current.delete(e.pointerId);
        if (pinch.current) { if (pinch.current !== 'done') endPinch(); if (!pts.current.size) pinch.current = null; return; }
        const d = drag.current; drag.current = null; if (d?.active) tween(d.p, 0, 220, easeOut, () => finish(false));
      }}>
      {size && (
        <div ref={bookRef} className={'book' + (spread ? ' spread' : ' single') + (bump ? (bump > 0 ? ' bump-next' : ' bump-prev') : '')}
          style={{ width: bookW, height: ph, perspective: `${Math.max(1600, bookW * 2.2)}px` }}>
          {resting.map((n, i) => valid(n) && (
            <Slot key={'p' + n} doc={doc} n={n} scale={scale} w={pw} h={ph} x={slotX(n, i)} text={!anim} />
          ))}
          {spread && <i className="gutter" style={{ left: pw }} />}
          <i ref={castRef} className="cast" />
          {anim && (
            <div ref={leafRef} className={'leaf ' + anim.side} style={{ left: leafX, width: pw, height: ph }}>
              <div className="leaf-face front">
                {valid(anim.front) && <PageImage doc={doc} n={anim.front} scale={scale} />}
                <i ref={frontShadeRef} className={'shade ' + anim.side} />
              </div>
              <div ref={backRef} className="leaf-face back">
                {anim.back && valid(anim.back) && <PageImage doc={doc} n={anim.back} scale={scale} />}
                <i ref={backShadeRef} className={'shade ' + anim.side} />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
