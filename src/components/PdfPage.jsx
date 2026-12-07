import { memo, useEffect, useLayoutEffect, useRef } from 'react';
import { pdfjs } from '../pdf';
import { HighlightLayer } from '../highlights';

// The whole page is drawn into one canvas within this pixel budget (keeps memory low on phones).
// When you zoom in further than that allows, a second "close-up" canvas covering just the visible
// part is drawn at full sharpness once the view comes to rest.
const BASE_MAX_PX = 5e6;
const wantDpr = () => Math.min(window.devicePixelRatio || 1, 2.5);

/** One PDF page: canvas + selectable text, rendered only while `active` (near the viewport). */
export const PdfPage = memo(function PdfPage({ doc, n, scale, w, h, active, onSize, seed }) {
  const ref = useRef();
  const st = useRef({ task: null, text: null, renderedScale: 0, dpr: 0, detail: null, detailTask: null, detailKey: '' }).current;

  // a bitmap we already have (e.g. the page from the book) shows at once, stretched, until the sharp one is drawn
  useLayoutEffect(() => {
    if (!seed || ref.current.querySelector('canvas')) return;
    const c = document.createElement('canvas');
    c.width = seed.width; c.height = seed.height;
    c.getContext('2d').drawImage(seed, 0, 0);
    c.className = 'page-canvas page-base';
    ref.current.prepend(c);
  }, []); // eslint-disable-line

  // a close-up is placed in pixels of the old size: drop it before the resized page is painted
  useLayoutEffect(() => {
    if (st.detail && st.renderedScale !== scale) { st.detailTask?.cancel(); st.detail.remove(); st.detail = null; st.detailKey = ''; }
  }, [scale]); // eslint-disable-line

  // ---- the whole page ----
  useEffect(() => {
    const host = ref.current;
    if (!active) {
      st.task?.cancel(); st.text?.cancel(); st.detailTask?.cancel();
      host.querySelectorAll('canvas, .textLayer').forEach((c) => c.remove());
      st.renderedScale = 0; st.detail = null; st.detailKey = '';
      return;
    }
    if (st.renderedScale === scale) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const pg = await doc.getPage(n);
        if (cancelled) return;
        const vp1 = pg.getViewport({ scale: 1 });
        onSize?.(n, vp1.width, vp1.height);
        const viewport = pg.getViewport({ scale });
        let dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (viewport.width * viewport.height * dpr * dpr > BASE_MAX_PX) dpr = Math.sqrt(BASE_MAX_PX / (viewport.width * viewport.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.className = 'page-canvas page-base';
        st.task?.cancel();
        st.task = pg.render({ canvas, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
        await st.task.promise;
        if (cancelled) return;
        // swap only once the new bitmap is ready — the old one (stretched) covers the wait
        host.querySelectorAll('canvas').forEach((c) => c.remove());
        st.detailTask?.cancel(); st.detail = null; st.detailKey = '';
        host.prepend(canvas);
        st.dpr = dpr;
        st.renderedScale = scale;
        // selectable text layer
        st.text?.cancel();
        host.querySelectorAll('.textLayer').forEach((c) => c.remove());
        const tl = document.createElement('div');
        tl.className = 'textLayer';
        host.appendChild(tl);
        st.text = new pdfjs.TextLayer({ textContentSource: pg.streamTextContent(), container: tl, viewport });
        await st.text.render();
        if (!cancelled) closeUp();
      } catch (e) {
        if (e?.name !== 'RenderingCancelledException') console.warn('page', n, e);
      }
    }, 30);
    return () => { cancelled = true; clearTimeout(t); };
  }, [active, scale, doc, n, onSize]); // eslint-disable-line

  // ---- sharp close-up of the visible part, when zoomed past the whole-page budget ----
  async function closeUp() {
    const host = ref.current;
    if (!host || !st.renderedScale || st.renderedScale !== scale) return;
    const want = wantDpr();
    const drop = () => { st.detailTask?.cancel(); st.detail?.remove(); st.detail = null; st.detailKey = ''; };
    if (st.dpr >= want * 0.92) return drop();
    const root = host.closest('.reader-scroll, .zoom-scroll');
    if (root?.dataset.pinching) return;
    const vr = root ? root.getBoundingClientRect() : { left: 0, top: 0, right: innerWidth, bottom: innerHeight, width: innerWidth, height: innerHeight };
    const pr = host.getBoundingClientRect();
    if (Math.abs(pr.width - host.offsetWidth) > 1) return; // mid-gesture transform
    const padX = vr.width * 0.15, padY = vr.height * 0.15;
    const x0 = Math.max(0, Math.floor(vr.left - padX - pr.left)), y0 = Math.max(0, Math.floor(vr.top - padY - pr.top));
    const x1 = Math.min(pr.width, Math.ceil(vr.right + padX - pr.left)), y1 = Math.min(pr.height, Math.ceil(vr.bottom + padY - pr.top));
    if (x1 <= x0 || y1 <= y0) return drop();
    // already covering what's on screen?
    if (st.detail && st.detailKey.startsWith(scale + ':')) {
      const [, a, b, c, d] = st.detailKey.split(':').map(Number);
      const vx0 = vr.left - pr.left, vy0 = vr.top - pr.top;
      if (vx0 >= a - 1 && vy0 >= b - 1 && vx0 + vr.width <= c + 1 && vy0 + vr.height <= d + 1) return;
    }
    const key = `${scale}:${x0}:${y0}:${x1}:${y1}`;
    st.detailTask?.cancel();
    try {
      const pg = await doc.getPage(n);
      const viewport = pg.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor((x1 - x0) * want);
      canvas.height = Math.floor((y1 - y0) * want);
      canvas.className = 'page-canvas page-detail';
      Object.assign(canvas.style, { left: x0 + 'px', top: y0 + 'px', width: x1 - x0 + 'px', height: y1 - y0 + 'px' });
      st.detailTask = pg.render({ canvas, viewport, transform: [want, 0, 0, want, -x0 * want, -y0 * want] });
      await st.detailTask.promise;
      if (st.renderedScale !== scale || !host.isConnected) return;
      st.detail?.remove();
      host.querySelector('.page-base')?.after(canvas);
      st.detail = canvas;
      st.detailKey = key;
    } catch (e) {
      if (e?.name !== 'RenderingCancelledException') console.warn('close-up', n, e);
    }
  }

  useEffect(() => {
    if (!active) return;
    const on = () => closeUp();
    window.addEventListener('pdf-settle', on);
    return () => window.removeEventListener('pdf-settle', on);
  }); // eslint-disable-line

  return (
    <div ref={ref} className="pdf-page" data-page={n}
      style={{ width: Math.floor(w * scale), height: Math.floor(h * scale), '--scale-factor': scale, '--total-scale-factor': scale, '--user-unit': 1 }}>
      <span className="page-num">{n}</span>
      <HighlightLayer n={n} />
    </div>
  );
});
