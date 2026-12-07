import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PdfPage } from './PdfPage';
import { bookBitmap } from './FlipBook';
import { Icon, toast } from './ui';
import { attachZoom, settle, announceSettle, keepInset } from '../zoom';
import { tapHighlight } from '../highlights';
import { smartZoom, stepColumn } from '../columns';

const ZMAX = 10;

/** "‹ Column ›" — step through a newspaper's columns after a double tap fitted one to the screen. */
export function ColumnPill({ onStep, onClose }) {
  return (
    <div className="floating-pill column-pill" role="toolbar" aria-label="Column reading">
      <button className="cp-btn" onClick={() => onStep(-1)} aria-label="Previous column"><Icon name="back" size={18} /></button>
      <span>Column</span>
      <button className="cp-btn" onClick={() => onStep(1)} aria-label="Next column"><Icon name="chevron" size={18} /></button>
      <button className="cp-btn x" onClick={onClose} aria-label="Stop column reading"><Icon name="close" size={15} /></button>
    </div>
  );
}

/**
 * Book mode close-up: one page you can pinch, pan and double-tap, on top of the book.
 * init: { n, x, y, fx, fy, scale } — the spot of page n that was under the fingers (screen x, y; page
 * fraction fx, fy) and the page scale the pinch had reached; or { n, x, y, smart: true } for a double tap.
 */
export function ZoomView({ doc, base, total, init, onPage, onClose }) {
  const scRef = useRef(), contentRef = useRef();
  const [n, setN] = useState(init.n);
  const [psize, setPsize] = useState(base);
  const [fit, setFit] = useState(null);
  const [z, setZ] = useState(null);
  const [ui, setUi] = useState(true);
  const [col, setCol] = useState(null);
  const pending = useRef(null), smartRef = useRef(false), engine = useRef(null);
  const zRef = useRef(z); zRef.current = z;
  const colRef = useRef(col); colRef.current = col;

  // this page's own size
  useEffect(() => {
    let alive = true;
    doc.getPage(n).then((pg) => { const v = pg.getViewport({ scale: 1 }); if (alive) setPsize((s) => (Math.abs(s.w - v.width) < 0.5 && Math.abs(s.h - v.height) < 0.5 ? s : { w: v.width, h: v.height })); });
    return () => { alive = false; };
  }, [doc, n]);

  // "whole page fits" scale
  useLayoutEffect(() => {
    const sc = scRef.current;
    const measure = () => {
      const cs = getComputedStyle(contentRef.current);
      const w = sc.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const h = sc.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      setFit(Math.max(0.05, Math.min(w / psize.w, h / psize.h)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(sc);
    return () => ro.disconnect();
  }, [psize]);

  // first zoom: continue the pinch from the book exactly where it left off
  useLayoutEffect(() => {
    if (!fit || z !== null) return;
    if (init.smart) { setZ(1); return; }
    pending.current = { fx: init.fx, fy: init.fy, x: init.x, y: init.y };
    setZ(Math.min(ZMAX, Math.max(1, init.scale / fit)));
  }, [fit]); // eslint-disable-line

  const scale = (fit || 1) * (z || 1);

  // after every zoom / page change: put the anchored spot back under the fingers
  useLayoutEffect(() => {
    const a = pending.current;
    if (!a || !z) return;
    pending.current = null;
    const sc = scRef.current, content = contentRef.current;
    if (a === 'top') { settle(sc, content, null); sc.scrollTop = 0; sc.scrollLeft = 0; }
    else settle(sc, content, a.el ? a : { ...a, el: content.querySelector('.pdf-page') });
    announceSettle();
  }, [scale, n, z]);

  useEffect(() => {
    const sc = scRef.current;
    if (!z) return;
    const eng = attachZoom(sc, {
      content: () => contentRef.current,
      zoom: () => zRef.current, min: 1, max: ZMAX,
      commit: (nz, a) => {
        if (!smartRef.current) setCol(null);
        smartRef.current = false;
        pending.current = a;
        setZ(nz);
      },
      // pinching in past "whole page" goes back to the book
      pinchEnd: (ratio, gs) => { if (gs.z0 * gs.raw < 0.78) { onClose(); return true; } return false; },
      tap: ({ x, y }) => { if (!tapHighlight(x, y)) setUi((u) => !u); },
      doubleTap: ({ x, y }) => smart(x, y),
    });
    engine.current = eng;
    return () => { eng.destroy(); engine.current = null; };
  }, [!!z]); // eslint-disable-line

  // a double tap from the book: zoom into the column under the finger once the page is laid out
  useEffect(() => {
    if (!init.smart || z !== 1 || !engine.current) return;
    smart(init.x, init.y);
  }, [z !== null]); // eslint-disable-line

  async function smart(x, y) {
    const el = contentRef.current?.querySelector('.pdf-page');
    if (!el || !engine.current) return;
    const res = await smartZoom({ doc, el, x, y, view: scRef.current.getBoundingClientRect(), zoom: zRef.current, min: 1, max: ZMAX, base: 1 });
    smartRef.current = Math.abs(res.ratio - 1) > 0.01;
    setCol(res.col);
    engine.current?.animate(x, y, res.ratio, res.toX, res.toY);
  }

  async function stepCol(dir) {
    const c = colRef.current, sc = scRef.current;
    const el = contentRef.current?.querySelector('.pdf-page');
    if (!c || !el) return;
    const view = sc.getBoundingClientRect();
    const res = await stepColumn({ doc, col: c, dir, el, view, topY: view.top + keepInset('t') + 14 });
    if (!res) { toast(dir > 0 ? 'That was the last column on this page' : 'That was the first column'); return; }
    setCol(res.col);
    if (res.scroll) { sc.scrollBy({ left: res.scroll.dx, top: res.scroll.dy, behavior: 'smooth' }); return; }
    smartRef.current = true;
    pending.current = res.anchor;
    setZ((cur) => Math.min(ZMAX, Math.max(1, cur * res.ratio)));
  }

  const goPage = (d) => {
    const m = n + d;
    if (m < 1 || m > total) return;
    setCol(null);
    pending.current = 'top';
    setN(m);
    onPage(m);
  };

  useEffect(() => {
    const k = (e) => {
      if (e.target?.closest?.('input, textarea')) return;
      if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose(); }
      else if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.stopImmediatePropagation(); goPage(1); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.stopImmediatePropagation(); goPage(-1); }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  });

  useEffect(() => {
    try {
      if (!localStorage.getItem('zoom-hint')) { localStorage.setItem('zoom-hint', '1'); toast('Double-tap a column to fit it · pinch in to go back to the book'); }
    } catch { /* ignore */ }
  }, []);

  return (
    <div className="zoom-view">
      <div className="zoom-scroll" ref={scRef} onScroll={() => announceSettle()}>
        <div className="zoom-pages" ref={contentRef}>
          {z && <PdfPage key={n} doc={doc} n={n} scale={scale} w={psize.w} h={psize.h} active seed={bookBitmap(doc, n)} />}
        </div>
      </div>
      <div className={'zoom-ui' + (ui ? '' : ' hidden')}>
        <button className="floating-pill zoom-close" onClick={onClose}><Icon name="close" size={17} /> Back to book</button>
        <div className="floating-pill zoom-nav">
          <button className="cp-btn" onClick={() => goPage(-1)} disabled={n <= 1} aria-label="Previous page"><Icon name="back" size={18} /></button>
          <span>{n} <span className="muted">/ {total}</span></span>
          <button className="cp-btn" onClick={() => goPage(1)} disabled={n >= total} aria-label="Next page"><Icon name="chevron" size={18} /></button>
        </div>
      </div>
      {col && <ColumnPill onStep={stepCol} onClose={() => setCol(null)} />}
    </div>
  );
}
