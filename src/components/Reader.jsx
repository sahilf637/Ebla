import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { get, getByBook, put, del, uid, useDB, updateBook } from '../db';
import { openPdf, pdfjs } from '../pdf';
import { useReadingTracker } from '../tracker';
import { Icon, Sheet, back, hashParam, toast } from './ui';
import { NoteSheet, NoteCard, BookmarkRow } from './Notes';

const GAP = 84; // space kept above a page when jumping to it (top bar height)
const MAX_FIT_WIDTH = 920;
const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const clampZoom = (z) => Math.min(3, Math.max(0.5, z));

const loadPrefs = () => { try { return { zoom: 1, theme: 'light', ...JSON.parse(localStorage.getItem('reader-prefs') || '{}') }; } catch { return { zoom: 1, theme: 'light' }; } };
const savePrefs = (p) => { try { localStorage.setItem('reader-prefs', JSON.stringify(p)); } catch { /* ignore */ } };

export default function Reader({ bookId }) {
  const [book, setBook] = useState(null);
  const [doc, setDoc] = useState(null);
  const [error, setError] = useState(null);
  const [baseSize, setBaseSize] = useState(null); // page 1 size at scale 1
  const [sizes, setSizes] = useState({}); // per-page sizes that differ from base
  const [width, setWidth] = useState(0);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [page, setPage] = useState(1);
  const [near, setNear] = useState(() => new Set());
  const [chrome, setChrome] = useState(true);
  const [panel, setPanel] = useState(null); // 'contents' | 'bookmarks' | 'notes' | 'display'
  const [noteDraft, setNoteDraft] = useState(null);
  const [selection, setSelection] = useState(null);
  const [goto, setGoto] = useState(null);
  const [pinch, setPinch] = useState(null);

  const scrollRef = useRef();
  const pagesRef = useRef();
  const pageRef = useRef(1);
  const anchorRef = useRef(null);
  const restoredRef = useRef(false);

  const marks = useDB(async () => ({
    bookmarks: (await getByBook('bookmarks', bookId)).sort((a, b) => a.page - b.page),
    notes: (await getByBook('notes', bookId)).sort((a, b) => (a.page ?? 0) - (b.page ?? 0)),
  }), [bookId]);

  // ---- load book + file ----
  useEffect(() => {
    let cancelled = false, loaded = null;
    (async () => {
      const b = await get('books', bookId);
      const f = await get('files', bookId);
      if (!b || !f) { setError('This PDF is not in your library anymore.'); return; }
      const d = await openPdf(await f.blob.arrayBuffer());
      loaded = d;
      if (cancelled) return d.loadingTask.destroy();
      const p1 = await d.getPage(1);
      const vp = p1.getViewport({ scale: 1 });
      setBook(b);
      setBaseSize({ w: vp.width, h: vp.height });
      const start = Math.min(d.numPages, Math.max(1, Number(hashParam('p')) || b.currentPage || 1));
      pageRef.current = start;
      setPage(start);
      setDoc(d);
      if (b.totalPages !== d.numPages) updateBook(b.id, { totalPages: d.numPages }, true);
    })().catch((e) => { console.error(e); setError('Could not open this PDF.'); });
    return () => { cancelled = true; loaded?.loadingTask.destroy(); };
  }, [bookId]);

  useReadingTracker(bookId, pageRef, !!doc);

  // ---- layout ----
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      captureAnchor();
      setWidth(el.clientWidth);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc]); // eslint-disable-line

  const scale = useMemo(() => {
    if (!baseSize || !width) return 1;
    const fit = Math.min(width - 16, MAX_FIT_WIDTH) / baseSize.w;
    return fit * prefs.zoom;
  }, [baseSize, width, prefs.zoom]);

  const pageEls = () => pagesRef.current?.children || [];

  const pageAt = useCallback((y) => {
    const els = pageEls();
    let lo = 0, hi = els.length - 1, ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (els[mid].offsetTop <= y) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans + 1;
  }, []);

  function captureAnchor() {
    const sc = scrollRef.current;
    if (!sc || !restoredRef.current) return;
    const n = pageAt(sc.scrollTop);
    const el = pageEls()[n - 1];
    if (el) anchorRef.current = { n, frac: (sc.scrollTop - el.offsetTop) / el.offsetHeight, x: sc.scrollLeft / Math.max(1, sc.scrollWidth) };
  }

  // restore position after first layout and after every zoom/resize
  useLayoutEffect(() => {
    const sc = scrollRef.current;
    if (!doc || !width || !sc) return;
    if (!restoredRef.current) {
      const el = pageEls()[pageRef.current - 1];
      if (el) sc.scrollTop = el.offsetTop - GAP;
      restoredRef.current = true;
      return;
    }
    const a = anchorRef.current;
    if (a) {
      const el = pageEls()[a.n - 1];
      if (el) sc.scrollTop = el.offsetTop + a.frac * el.offsetHeight;
      sc.scrollLeft = a.x * sc.scrollWidth;
      anchorRef.current = null;
    }
  }, [doc, scale, width]);

  const setZoom = (z) => {
    captureAnchor();
    setPrefs((p) => { const n = { ...p, zoom: clampZoom(Math.round(z * 100) / 100) }; savePrefs(n); return n; });
  };
  const stepZoom = (dir) => {
    const z = prefs.zoom;
    const next = dir > 0 ? ZOOMS.find((v) => v > z + 0.001) : [...ZOOMS].reverse().find((v) => v < z - 0.001);
    if (next) setZoom(next);
  };
  const setTheme = (theme) => setPrefs((p) => { const n = { ...p, theme }; savePrefs(n); return n; });

  // ---- which pages are near the viewport (rendered) ----
  useEffect(() => {
    if (!doc || !scrollRef.current) return;
    const io = new IntersectionObserver((entries) => {
      setNear((prev) => {
        const next = new Set(prev);
        for (const e of entries) {
          const n = Number(e.target.dataset.page);
          if (e.isIntersecting) next.add(n); else next.delete(n);
        }
        return next;
      });
    }, { root: scrollRef.current, rootMargin: '150% 50%' });
    [...pageEls()].forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [doc]); // eslint-disable-line

  // ---- current page from scroll ----
  useEffect(() => {
    const sc = scrollRef.current;
    if (!sc || !doc) return;
    let raf = 0;
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (!restoredRef.current) return;
        const n = pageAt(sc.scrollTop + sc.clientHeight * 0.35);
        if (n !== pageRef.current) { pageRef.current = n; setPage(n); }
      });
    };
    sc.addEventListener('scroll', on, { passive: true });
    return () => sc.removeEventListener('scroll', on);
  }, [doc, pageAt]);

  const scrollToPage = useCallback((n, smooth = false) => {
    const el = pageEls()[n - 1];
    if (!el) return;
    scrollRef.current.scrollTo({ top: el.offsetTop - GAP, behavior: smooth ? 'smooth' : 'auto' });
    pageRef.current = n;
    setPage(n);
  }, []);

  // ---- keyboard ----
  useEffect(() => {
    const k = (e) => {
      if (e.target?.closest?.('input, textarea, select') || panel || noteDraft) return;
      const n = pageRef.current, total = doc?.numPages || 1;
      if (['ArrowRight', 'PageDown'].includes(e.key) || (e.key === ' ' && !e.shiftKey)) { e.preventDefault(); scrollToPage(Math.min(total, n + 1)); }
      else if (['ArrowLeft', 'PageUp'].includes(e.key) || (e.key === ' ' && e.shiftKey)) { e.preventDefault(); scrollToPage(Math.max(1, n - 1)); }
      else if (e.key === 'Home' && e.ctrlKey) scrollToPage(1);
      else if (e.key === 'End' && e.ctrlKey) scrollToPage(total);
      else if ((e.key === '+' || e.key === '=') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); stepZoom(1); }
      else if (e.key === '-' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); stepZoom(-1); }
      else if (e.key === '0' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); setZoom(1); }
      else if (e.key === 'b' && !e.ctrlKey) toggleBookmark();
      else if (e.key === 'Escape') back('book/' + bookId);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  // ---- ctrl+wheel (desktop / trackpad pinch) and touch pinch ----
  useEffect(() => {
    const sc = scrollRef.current;
    if (!sc) return;
    let pending = 1, timer;
    const wheel = (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      pending *= Math.exp(-e.deltaY * 0.01);
      setPinch({ ratio: pending, ox: e.clientX, oy: e.clientY });
      clearTimeout(timer);
      timer = setTimeout(() => { const r = pending; pending = 1; setPinch(null); setZoom(prefsRef.current.zoom * r); }, 180);
    };
    let start = null;
    const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const ts = (e) => { if (e.touches.length === 2) start = { d: dist(e.touches), ox: (e.touches[0].clientX + e.touches[1].clientX) / 2, oy: (e.touches[0].clientY + e.touches[1].clientY) / 2 }; };
    const tm = (e) => {
      if (!start || e.touches.length !== 2) return;
      e.preventDefault();
      setPinch({ ratio: dist(e.touches) / start.d, ox: start.ox, oy: start.oy });
    };
    const te = () => {
      if (!start) return;
      start = null;
      setPinch((p) => { if (p) setTimeout(() => setZoom(prefsRef.current.zoom * p.ratio)); return null; });
    };
    sc.addEventListener('wheel', wheel, { passive: false });
    sc.addEventListener('touchstart', ts, { passive: true });
    sc.addEventListener('touchmove', tm, { passive: false });
    sc.addEventListener('touchend', te);
    sc.addEventListener('touchcancel', te);
    return () => {
      sc.removeEventListener('wheel', wheel); sc.removeEventListener('touchstart', ts);
      sc.removeEventListener('touchmove', tm); sc.removeEventListener('touchend', te); sc.removeEventListener('touchcancel', te);
    };
  }, [doc]); // eslint-disable-line
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  // ---- text selection → note ----
  useEffect(() => {
    const on = () => {
      const sel = document.getSelection();
      const text = sel?.toString().trim();
      const node = sel?.anchorNode?.parentElement?.closest?.('.pdf-page');
      setSelection(text && node ? { text: text.replace(/\s+/g, ' '), page: Number(node.dataset.page) } : null);
    };
    document.addEventListener('selectionchange', on);
    return () => document.removeEventListener('selectionchange', on);
  }, []);

  // ---- bookmarks ----
  const bookmarked = marks?.bookmarks.find((b) => b.page === page);
  async function toggleBookmark() {
    if (!marks) return;
    const n = pageRef.current;
    const existing = marks.bookmarks.find((b) => b.page === n);
    if (existing) { await del('bookmarks', existing.id); toast(`Bookmark removed · p. ${n}`); }
    else { await put('bookmarks', { id: uid(), bookId, page: n, createdAt: Date.now(), label: '' }); toast(`Bookmarked page ${n}`); }
  }

  const onPageSize = useCallback((n, w, h) => {
    setSizes((s) => (baseSize && (Math.abs(w - baseSize.w) > 0.5 || Math.abs(h - baseSize.h) > 0.5) && !s[n] ? { ...s, [n]: { w, h } } : s));
  }, [baseSize]);

  if (error) return <div className="reader center-msg"><p>{error}</p><button className="btn" onClick={() => back()}>Go back</button></div>;

  const total = doc?.numPages || book?.totalPages || 1;
  const pct = Math.round((page / total) * 100);
  const pagesRect = pinch && pagesRef.current?.getBoundingClientRect();
  const pagesStyle = pinch && pagesRect ? { transform: `scale(${pinch.ratio})`, transformOrigin: `${pinch.ox - pagesRect.left}px ${pinch.oy - pagesRect.top}px` } : undefined;

  return (
    <div className={`reader theme-${prefs.theme}${chrome ? '' : ' immersive'}`}>
      <header className="reader-bar top-bar">
        <button className="icon-btn" onClick={() => back('book/' + bookId)} aria-label="Close reader"><Icon name="back" /></button>
        <div className="reader-title">
          <b className="clamp1">{book?.title || 'Loading…'}</b>
          <small>{pct}% · {book?.author || ''}</small>
        </div>
        <button className={'icon-btn' + (bookmarked ? ' on' : '')} onClick={toggleBookmark} aria-label="Bookmark this page" title="Bookmark (B)"><Icon name="bookmark" fill={!!bookmarked} /></button>
        <button className="icon-btn" onClick={() => setNoteDraft({ bookId, page })} aria-label="Add note" title="Add note"><Icon name="pen" /></button>
        <button className="icon-btn" onClick={() => setPanel('contents')} aria-label="Contents, bookmarks and notes"><Icon name="list" /></button>
        <button className="icon-btn" onClick={() => setPanel('display')} aria-label="Display settings"><Icon name="sun" /></button>
      </header>

      <div className="reader-scroll" ref={scrollRef}
        onClick={(e) => { if (!document.getSelection()?.toString() && !e.target.closest('a, button')) setChrome((c) => !c); }}>
        {!doc && <div className="center-msg"><div className="spinner" /></div>}
        {doc && baseSize && (
          <div className="pages" ref={pagesRef} style={pagesStyle}>
            {Array.from({ length: doc.numPages }, (_, i) => {
              const n = i + 1, sz = sizes[n] || baseSize;
              return <PdfPage key={n} doc={doc} n={n} scale={scale} w={sz.w} h={sz.h} active={near.has(n)} onSize={onPageSize} />;
            })}
          </div>
        )}
      </div>

      {selection && (
        <button className="floating-pill selection-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => {
          setNoteDraft({ bookId, page: selection.page, quote: selection.text });
          document.getSelection()?.removeAllRanges();
        }}><Icon name="pen" size={16} /> Note on selection</button>
      )}

      {book && page === total && book.status !== 'finished' && (
        <div className="floating-pill finish-banner">
          <span>🎉 Last page reached</span>
          <button className="btn accent sm" onClick={async () => { await updateBook(bookId, { status: 'finished', currentPage: total }); setBook({ ...book, status: 'finished' }); toast('Marked as finished'); }}>Mark finished</button>
        </div>
      )}

      <footer className="reader-bar bottom-bar">
        {goto !== null ? (
          <form className="goto" onSubmit={(e) => { e.preventDefault(); const n = Number(goto); if (n >= 1 && n <= total) scrollToPage(n); setGoto(null); }}>
            <input autoFocus type="number" min="1" max={total} inputMode="numeric" value={goto} onChange={(e) => setGoto(e.target.value)} onBlur={() => setGoto(null)} aria-label="Go to page" />
            <span>/ {total}</span>
          </form>
        ) : (
          <button className="page-count" onClick={() => setGoto(String(page))} title="Go to page">{page} <span className="muted">/ {total}</span></button>
        )}
        <input className="slider" type="range" min="1" max={total} value={page} aria-label="Page"
          onChange={(e) => scrollToPage(Number(e.target.value))} style={{ '--pct': ((page - 1) / Math.max(1, total - 1)) * 100 + '%' }} />
        <div className="zoom-ctl">
          <button className="icon-btn sm" onClick={() => stepZoom(-1)} aria-label="Zoom out"><Icon name="zoomOut" size={18} /></button>
          <button className="zoom-val" onClick={() => setZoom(1)} title="Fit width">{Math.round(prefs.zoom * 100)}%</button>
          <button className="icon-btn sm" onClick={() => stepZoom(1)} aria-label="Zoom in"><Icon name="zoomIn" size={18} /></button>
        </div>
      </footer>

      <Sheet open={panel === 'display'} onClose={() => setPanel(null)} title="Display">
        <div className="form">
          <div className="seg">
            {[['light', 'Light'], ['sepia', 'Sepia'], ['dark', 'Dark']].map(([id, l]) => (
              <button key={id} className={prefs.theme === id ? 'on' : ''} onClick={() => setTheme(id)}>{l}</button>
            ))}
          </div>
          <div className="row gap zoom-row">
            <button className="btn" onClick={() => stepZoom(-1)}><Icon name="zoomOut" size={18} /></button>
            <span className="grow center">Zoom {Math.round(prefs.zoom * 100)}%</span>
            <button className="btn" onClick={() => stepZoom(1)}><Icon name="zoomIn" size={18} /></button>
            <button className="btn" onClick={() => setZoom(1)}><Icon name="fit" size={18} /> Fit</button>
          </div>
          <p className="muted small">Tip: pinch or Ctrl + scroll to zoom · ←/→ change page · B bookmarks · tap the page to hide controls.</p>
        </div>
      </Sheet>

      <Sheet open={['contents', 'bookmarks', 'notes'].includes(panel)} onClose={() => setPanel(null)}>
        <div className="tabs">
          {['contents', 'bookmarks', 'notes'].map((t) => (
            <button key={t} className={panel === t ? 'on' : ''} onClick={() => setPanel(t)}>
              {t[0].toUpperCase() + t.slice(1)}{t !== 'contents' && marks ? ` ${marks[t].length}` : ''}
            </button>
          ))}
        </div>
        <div className="panel-body">
          {panel === 'contents' && <Outline doc={doc} current={page} onGo={(n) => { setPanel(null); scrollToPage(n); }} />}
          {panel === 'bookmarks' && (
            <div className="stack">
              {marks?.bookmarks.map((bm) => <BookmarkRow key={bm.id} bm={bm} onOpen={() => { setPanel(null); scrollToPage(bm.page); }} />)}
              {!marks?.bookmarks.length && <p className="muted center">No bookmarks yet. Tap <Icon name="bookmark" size={14} /> to bookmark the current page.</p>}
            </div>
          )}
          {panel === 'notes' && (
            <div className="stack">
              <button className="btn" onClick={() => { setPanel(null); setNoteDraft({ bookId, page }); }}><Icon name="plus" size={18} /> Note for page {page}</button>
              {marks?.notes.map((n) => <NoteCard key={n.id} note={n} onOpen={n.page ? () => { setPanel(null); scrollToPage(n.page); } : null} onEdit={() => { setPanel(null); setNoteDraft(n); }} />)}
              {!marks?.notes.length && <p className="muted center">Select text on a page to save a quote with your note.</p>}
            </div>
          )}
        </div>
      </Sheet>

      <NoteSheet note={noteDraft} totalPages={total} onClose={() => setNoteDraft(null)} />
    </div>
  );
}

// ---------------- one PDF page ----------------
const PdfPage = memo(function PdfPage({ doc, n, scale, w, h, active, onSize }) {
  const ref = useRef();
  const stateRef = useRef({ task: null, text: null, renderedScale: 0 });

  useEffect(() => {
    const host = ref.current;
    const st = stateRef.current;
    if (!active) {
      st.task?.cancel(); st.text?.cancel();
      host.querySelectorAll('canvas, .textLayer').forEach((c) => c.remove());
      st.renderedScale = 0;
      return;
    }
    if (st.renderedScale === scale) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const pg = await doc.getPage(n);
        if (cancelled) return;
        const vp1 = pg.getViewport({ scale: 1 });
        onSize(n, vp1.width, vp1.height);
        const viewport = pg.getViewport({ scale });
        let dpr = Math.min(window.devicePixelRatio || 1, 2);
        const maxPx = 16e6;
        if (viewport.width * viewport.height * dpr * dpr > maxPx) dpr = Math.sqrt(maxPx / (viewport.width * viewport.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.className = 'page-canvas';
        st.task?.cancel();
        st.task = pg.render({ canvas, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
        await st.task.promise;
        if (cancelled) return;
        host.querySelectorAll('canvas').forEach((c) => c.remove());
        host.prepend(canvas);
        // selectable text layer
        st.text?.cancel();
        host.querySelectorAll('.textLayer').forEach((c) => c.remove());
        const tl = document.createElement('div');
        tl.className = 'textLayer';
        host.appendChild(tl);
        st.text = new pdfjs.TextLayer({ textContentSource: pg.streamTextContent(), container: tl, viewport });
        await st.text.render();
        st.renderedScale = scale;
      } catch (e) {
        if (e?.name !== 'RenderingCancelledException') console.warn('page', n, e);
      }
    }, 30);
    return () => { cancelled = true; clearTimeout(t); };
  }, [active, scale, doc, n, onSize]);

  return (
    <div ref={ref} className="pdf-page" data-page={n}
      style={{ width: Math.floor(w * scale), height: Math.floor(h * scale), '--scale-factor': scale, '--total-scale-factor': scale, '--user-unit': 1 }}>
      <span className="page-num">{n}</span>
    </div>
  );
});

// ---------------- table of contents ----------------
function Outline({ doc, current, onGo }) {
  const [items, setItems] = useState(null);
  useEffect(() => {
    if (!doc) return;
    let alive = true;
    (async () => {
      const outline = (await doc.getOutline()) || [];
      const flat = [];
      const walk = async (nodes, depth) => {
        for (const o of nodes) {
          let pageNum = null;
          try {
            const dest = typeof o.dest === 'string' ? await doc.getDestination(o.dest) : o.dest;
            if (dest?.[0]) pageNum = typeof dest[0] === 'object' ? (await doc.getPageIndex(dest[0])) + 1 : dest[0] + 1;
          } catch { /* unresolvable entry */ }
          flat.push({ title: o.title, depth, page: pageNum });
          if (o.items?.length && depth < 3) await walk(o.items, depth + 1);
        }
      };
      await walk(outline, 0);
      if (alive) setItems(flat);
    })();
    return () => { alive = false; };
  }, [doc]);
  if (!items) return <div className="center"><div className="spinner" /></div>;
  if (!items.length) return <p className="muted center">This PDF has no table of contents. Use the page slider or tap the page number to jump.</p>;
  const currentIdx = items.reduce((acc, it, i) => (it.page && it.page <= current ? i : acc), -1);
  return (
    <div className="outline">
      {items.map((it, i) => (
        <button key={i} className={'outline-item' + (i === currentIdx ? ' on' : '')} style={{ paddingLeft: 12 + it.depth * 16 }} disabled={!it.page} onClick={() => onGo(it.page)}>
          <span className="clamp2">{it.title}</span>
          <span className="muted small">{it.page ?? ''}</span>
        </button>
      ))}
    </div>
  );
}
