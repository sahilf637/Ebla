/*
 * Smooth zoom for a scrolling page view.
 *
 * While the fingers move nothing re-renders: the content is moved and scaled with a GPU transform
 * around the pinch point, and it follows both fingers (zoom and pan at once). When they lift, the
 * new zoom is committed once; the caller re-lays out the pages and calls settle(), which removes the
 * transform and scrolls so the same spot of the same page is still under the fingers. Old bitmaps
 * stay on screen (stretched) until the sharp ones are drawn, so nothing flashes.
 */

const DOUBLE_TAP_MS = 280;
const TAP_SLOP = 10;
const ease = (t) => 1 - Math.pow(1 - t, 3);

/** The page under a screen point and where on it (0–1), so it can be put back under the same point. */
export function anchorAt(content, x, y) {
  let el = document.elementFromPoint(x, y)?.closest?.('.pdf-page');
  if (!el || !content.contains(el)) {
    // between pages: the nearest one
    let best = Infinity;
    for (const p of content.querySelectorAll('.pdf-page')) {
      const r = p.getBoundingClientRect();
      const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      if (d < best) { best = d; el = p; }
      if (r.top > y + 2000) break;
    }
  }
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { el, fx: (x - r.left) / r.width, fy: (y - r.top) / r.height, x, y };
}

/** After the new zoom is laid out: drop the live transform and keep the anchored spot under (a.x, a.y). */
export function settle(sc, content, a) {
  if (content) { content.style.transform = ''; content.style.transformOrigin = ''; content.style.willChange = ''; }
  if (sc) delete sc.dataset.pinching;
  if (!a?.el?.isConnected || !sc) return;
  const r = a.el.getBoundingClientRect();
  sc.scrollLeft += r.left + a.fx * r.width - a.x;
  sc.scrollTop += r.top + a.fy * r.height - a.y;
}

/**
 * attachZoom(scrollEl, {
 *   content: () => element that gets transformed,
 *   zoom: () => current zoom, min, max,
 *   commit(newZoom, anchor)   // re-render at newZoom, then settle(sc, content, anchor) in a layout effect
 *   tap({x, y, target})        // single tap (touch), after the double-tap window
 *   doubleTap({x, y})          // double tap (touch) or double click (mouse)
 *   pinchEnd(ratio, gesture) → true  // optional: return true to take over (gesture.raw = undamped ratio)
 * }) → { animate(x, y, ratio, toX, toY), destroy() }
 */
export function attachZoom(sc, o) {
  let g = null; // live gesture
  let raf = 0, anim = 0;
  let tapStart = null, lastTap = null, tapTimer = 0, lastTouchEnd = 0;
  let wheelTimer = 0;

  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const mid = (t) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });

  function begin(x, y) {
    cancelAnimationFrame(anim);
    const el = o.content();
    if (!el) return null;
    const a = anchorAt(el, x, y);
    const r = el.getBoundingClientRect();
    el.style.transformOrigin = `${x - r.left}px ${y - r.top}px`;
    el.style.willChange = 'transform';
    sc.dataset.pinching = '1';
    return { el, a, x0: x, y0: y, x, y, ratio: 1, raw: 1, z0: o.zoom() };
  }
  // rubber band past the limits
  function clampRatio(gs, r) {
    const lo = o.min / gs.z0, hi = o.max / gs.z0;
    if (r > hi) return hi * (1 + (r / hi - 1) * 0.25);
    if (r < lo) return lo * (1 - (1 - r / lo) * 0.25);
    return r;
  }
  function paint() {
    raf = 0;
    if (!g) return;
    g.el.style.transform = `translate3d(${g.x - g.x0}px, ${g.y - g.y0}px, 0) scale(${g.ratio})`;
  }
  const schedule = () => { if (!raf) raf = requestAnimationFrame(paint); };

  function end(gs) {
    if (!gs) return;
    cancelAnimationFrame(raf); raf = 0;
    if (o.pinchEnd?.(gs.ratio, gs)) return;
    const z = Math.min(o.max, Math.max(o.min, gs.z0 * gs.ratio));
    const anchor = gs.a && { ...gs.a, x: gs.x, y: gs.y };
    if (Math.abs(z - gs.z0) < 0.01) { springBack(gs); return; }
    o.commit(z, anchor);
  }
  // nothing to commit (e.g. pinched past the limit): ease the transform back to rest
  function springBack(gs) {
    const from = { dx: gs.x - gs.x0, dy: gs.y - gs.y0, r: gs.ratio }, t0 = performance.now();
    const step = (now) => {
      const k = ease(Math.min(1, (now - t0) / 200));
      gs.el.style.transform = `translate3d(${from.dx * (1 - k)}px, ${from.dy * (1 - k)}px, 0) scale(${from.r + (1 - from.r) * k})`;
      if (k < 1) anim = requestAnimationFrame(step); else settle(sc, gs.el, null);
    };
    anim = requestAnimationFrame(step);
  }

  /** Animated zoom by `ratio` around (x, y), ending with that spot at (toX, toY). */
  function animate(x, y, ratio, toX = x, toY = y, dur = 260) {
    const gs = begin(x, y);
    if (!gs) return;
    const t0 = performance.now();
    const step = (now) => {
      const k = ease(Math.min(1, (now - t0) / dur));
      gs.el.style.transform = `translate3d(${(toX - x) * k}px, ${(toY - y) * k}px, 0) scale(${1 + (ratio - 1) * k})`;
      if (k < 1) { anim = requestAnimationFrame(step); return; }
      const z = Math.min(o.max, Math.max(o.min, gs.z0 * ratio));
      if (Math.abs(z - gs.z0) < 0.01) { settle(sc, gs.el, null); return; }
      o.commit(z, gs.a && { ...gs.a, x: toX, y: toY });
    };
    anim = requestAnimationFrame(step);
  }

  // ---- touch ----
  const ts = (e) => {
    if (e.touches.length === 2) {
      tapStart = null;
      const m = mid(e.touches);
      g = begin(m.x, m.y);
      if (g) g.d0 = dist(e.touches);
    } else if (e.touches.length === 1 && !g) {
      tapStart = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: performance.now(), target: e.target };
    } else tapStart = null;
  };
  const tm = (e) => {
    if (g && e.touches.length >= 2) {
      e.preventDefault();
      const m = mid(e.touches);
      g.x = m.x; g.y = m.y;
      g.raw = dist(e.touches) / g.d0;
      g.ratio = clampRatio(g, g.raw);
      schedule();
      return;
    }
    if (tapStart && e.touches.length === 1 && Math.hypot(e.touches[0].clientX - tapStart.x, e.touches[0].clientY - tapStart.y) > TAP_SLOP) tapStart = null;
  };
  const te = (e) => {
    lastTouchEnd = Date.now();
    if (g) {
      if (e.touches.length < 2) { const gs = g; g = null; end(gs); }
      return;
    }
    const s = tapStart;
    tapStart = null;
    if (!s || e.touches.length || performance.now() - s.t > 350) return;
    if (document.getSelection()?.toString()) return;
    const tap = { x: s.x, y: s.y, target: s.target };
    if (!o.doubleTap) { o.tap?.(tap); return; }
    if (lastTap && performance.now() - lastTap.t < DOUBLE_TAP_MS && Math.hypot(tap.x - lastTap.x, tap.y - lastTap.y) < 40) {
      clearTimeout(tapTimer); lastTap = null;
      e.preventDefault?.();
      o.doubleTap(tap);
    } else {
      lastTap = { ...tap, t: performance.now() };
      clearTimeout(tapTimer);
      tapTimer = setTimeout(() => { lastTap = null; o.tap?.(tap); }, DOUBLE_TAP_MS);
    }
  };
  const tc = () => { tapStart = null; if (g) { const gs = g; g = null; end(gs); } };

  // the click a touch produces is handled above (with double-tap detection), not by click handlers
  const click = (e) => { if (Date.now() - lastTouchEnd < 700) e.stopPropagation(); };
  const dbl = (e) => { if (Date.now() - lastTouchEnd < 700) return; o.doubleTap?.({ x: e.clientX, y: e.clientY, target: e.target }); };

  // ---- ctrl + wheel / trackpad pinch (desktop) ----
  const wheel = (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (!g) g = begin(e.clientX, e.clientY);
    if (!g) return;
    g.ratio = clampRatio(g, g.ratio * Math.exp(-e.deltaY * 0.01));
    schedule();
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => { const gs = g; g = null; end(gs); }, 160);
  };

  sc.addEventListener('touchstart', ts, { passive: true });
  sc.addEventListener('touchmove', tm, { passive: false });
  sc.addEventListener('touchend', te);
  sc.addEventListener('touchcancel', tc);
  sc.addEventListener('click', click, true);
  sc.addEventListener('dblclick', dbl);
  sc.addEventListener('wheel', wheel, { passive: false });
  return {
    animate,
    destroy() {
      cancelAnimationFrame(raf); cancelAnimationFrame(anim); clearTimeout(tapTimer); clearTimeout(wheelTimer);
      sc.removeEventListener('touchstart', ts); sc.removeEventListener('touchmove', tm);
      sc.removeEventListener('touchend', te); sc.removeEventListener('touchcancel', tc);
      sc.removeEventListener('click', click, true); sc.removeEventListener('dblclick', dbl);
      sc.removeEventListener('wheel', wheel);
    },
  };
}

/** Tell rendered pages the view has come to rest (they may then draw a sharper close-up). */
let settleTimer = 0;
export function announceSettle(delay = 140) {
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => window.dispatchEvent(new Event('pdf-settle')), delay);
}

/** System bar size on one side ('t' | 'b' | 'l' | 'r') in CSS px, even while the bars are hidden. */
export function keepInset(side) {
  const cs = getComputedStyle(document.documentElement);
  const v = cs.getPropertyValue('--safe-keep-' + side) || cs.getPropertyValue({ t: '--safe-area-inset-top', b: '--safe-area-inset-bottom', l: '--safe-area-inset-left', r: '--safe-area-inset-right' }[side]);
  return parseFloat(v) || 0;
}
