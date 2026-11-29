import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { get, getByBook, put, del, uid, useDB, updateBook } from '../db';
import { openPdf, pdfjs } from '../pdf';
import { useReadingTracker } from '../tracker';
import { showNotification } from '../reminders';
import { Icon, Sheet, Switch, back, hashParam, toast } from './ui';
import { NoteSheet, NoteCard, BookmarkRow } from './Notes';
import { FlipBook } from './FlipBook';

// space kept above a page when jumping to it: just below the floating top bar
const topGap = () => (document.querySelector('.reader .top-bar')?.getBoundingClientRect().bottom ?? 74) + 10;
const isShortLandscape = () => matchMedia('(orientation: landscape) and (max-height: 520px)').matches;
const MAX_FIT_WIDTH = 920;
const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const clampZoom = (z) => Math.min(3, Math.max(0.5, z));

const DEFAULT_PREFS = { zoom: 1, theme: 'light', clock: true, fit: 'width', spread: 1, mode: 'scroll' }; // mode: scroll | flip
const loadPrefs = () => { try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem('reader-prefs') || '{}') }; } catch { return { ...DEFAULT_PREFS }; } };
const canFullscreen = () => typeof document !== 'undefined' && !!document.fullscreenEnabled;
const canLock = () => canFullscreen() && typeof screen !== 'undefined' && !!screen.orientation?.lock;
const savePrefs = (p) => { try { localStorage.setItem('reader-prefs', JSON.stringify(p)); } catch { /* ignore */ } };

export default function Reader({ bookId }) {
  const [book, setBook] = useState(null);
  const [doc, setDoc] = useState(null);
  const [error, setError] = useState(null);
  const [baseSize, setBaseSize] = useState(null); // page 1 size at scale 1
  const [sizes, setSizes] = useState({}); // per-page sizes that differ from base
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [locked, setLocked] = useState(null); // null | 'portrait' | 'landscape'
  const [prefs, setPrefs] = useState(loadPrefs);
  const [page, setPage] = useState(1);
  const [near, setNear] = useState(() => new Set());
  const [chrome, setChrome] = useState(true);
  const [panel, setPanel] = useState(null); // 'contents' | 'bookmarks' | 'notes' | 'display'
  const [noteDraft, setNoteDraft] = useState(null);
  const [selection, setSelection] = useState(null);
  const [goto, setGoto] = useState(null);
  const [pinch, setPinch] = useState(null);
  const [timer, setTimer] = useState(null); // { target: ms of active reading, base: activeMs when started }
  const [flipSpread, setFlipSpread] = useState(false);
  const flipRef = useRef();

  const scrollRef = useRef();
  const pagesRef = useRef();
  const pageRef = useRef(1);
  const shownRef = useRef([1]); // every page on screen (two in a spread) — all of them get reading time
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
      shownRef.current = [start];
      setPage(start);
      setDoc(d);
      if (b.totalPages !== d.numPages) updateBook(b.id, { totalPages: d.numPages }, true);
    })().catch((e) => { console.error(e); setError('Could not open this PDF.'); });
    return () => { cancelled = true; loaded?.loadingTask.destroy(); };
  }, [bookId]);

  const live = useReadingTracker(bookId, pageRef, !!doc, shownRef);
  const startTimer = (min) => { setTimer({ target: min * 60000, base: live.current.session?.activeMs || 0 }); setPanel(null); toast(`Timer set · ${min} min of reading`); };
  const timerDone = useCallback(() => {
    setTimer((t) => {
      if (!t) return t;
      const min = Math.round(t.target / 60000);
      chime();
      try { navigator.vibrate?.([120, 80, 120]); } catch { /* ignore */ }
      showNotification({ title: 'Reading timer done 🎉', body: `You read for ${min} minutes. Keep going or take a break.`, url: '#/read/' + bookId }, 'reading-timer');
      return null;
    });
  }, [bookId]);

  // ---- layout ----
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      captureAnchor();
      setWidth(el.clientWidth);
      setHeight(el.clientHeight);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc, prefs.mode]); // eslint-disable-line

  // two pages side by side only when there's room for both at a readable size
  const cols = prefs.spread === 2 && width >= 560 ? 2 : 1;
  const scale = useMemo(() => {
    if (!baseSize || !width) return 1;
    const colW = (Math.min(width - 16, MAX_FIT_WIDTH * cols) - (cols - 1) * 14) / cols;
    let fit = colW / baseSize.w;
    if (prefs.fit === 'page' && height) fit = Math.min(fit, (height - 24) / baseSize.h); // whole page visible
    return fit * prefs.zoom;
  }, [baseSize, width, height, prefs.zoom, prefs.fit, cols]);

  const pageEls = () => pagesRef.current?.children || [];

  const pageAt = useCallback((y) => {
    const els = pageEls();
    let lo = 0, hi = els.length - 1, ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (els[mid].offsetTop <= y) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    // in a spread, report the left page of the row
    while (ans > 0 && els[ans - 1].offsetTop === els[ans].offsetTop) ans--;
    return ans + 1;
  }, []);

  function captureAnchor() {
    const sc = scrollRef.current;
    if (!sc || !restoredRef.current) return;
    // anchor on the page being read (not whatever peeks in at the very top), so rotating or
    // switching layouts keeps your place
    const n = pageRef.current;
    const el = pageEls()[n - 1];
    if (el) anchorRef.current = { n, frac: (sc.scrollTop - el.offsetTop) / el.offsetHeight, x: sc.scrollLeft / Math.max(1, sc.scrollWidth) };
  }

  // where to scroll so a page sits nicely: centred when it fits on screen (fit page), else just below the top bar
  function targetTop(el) {
    const sc = scrollRef.current;
    if (prefsRef.current.fit === 'page' && el.offsetHeight < sc.clientHeight) return el.offsetTop - (sc.clientHeight - el.offsetHeight) / 2;
    return el.offsetTop - topGap();
  }

  // restore position after first layout and after every zoom/resize
  useLayoutEffect(() => {
    const sc = scrollRef.current;
    if (!doc || !width || !sc) return;
    if (!restoredRef.current) {
      const el = pageEls()[pageRef.current - 1];
      if (el) sc.scrollTop = targetTop(el);
      restoredRef.current = true;
      return;
    }
    const a = anchorRef.current;
    if (a) {
      const el = pageEls()[a.n - 1];
      // page top was on screen → place the page the normal way (centred in whole-page mode);
      // otherwise keep the same spot within the page
      if (el) sc.scrollTop = a.frac <= 0.02 ? targetTop(el) : el.offsetTop + a.frac * el.offsetHeight;
      sc.scrollLeft = a.x * sc.scrollWidth;
      anchorRef.current = null;
    }
  }, [doc, scale, width, cols, prefs.mode]);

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
  const setPref = (patch) => { captureAnchor(); setPrefs((p) => { const n = { ...p, ...patch }; savePrefs(n); return n; }); };
  const setMode = (mode) => {
    if (mode === prefs.mode) return;
    restoredRef.current = false; // the scroll view re-opens at the current page
    anchorRef.current = null;
    setPref({ mode });
  };
  const flipTo = useCallback((n) => { pageRef.current = n; setPage(n); }, []);

  // ---- full screen & rotation lock (Android Chrome; hidden where unsupported) ----
  useEffect(() => {
    const on = () => { setFullscreen(!!document.fullscreenElement); if (!document.fullscreenElement) setLocked(null); };
    document.addEventListener('fullscreenchange', on);
    return () => { document.removeEventListener('fullscreenchange', on); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); };
  }, []);
  const toggleFullscreen = async () => {
    try { document.fullscreenElement ? await document.exitFullscreen() : await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); }
    catch { toast('Full screen isn’t available here'); }
  };
  const lockOrientation = async (o) => {
    try {
      if (!o) { screen.orientation.unlock(); setLocked(null); return; }
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      await screen.orientation.lock(o);
      setLocked(o);
    } catch { toast('This device doesn’t allow locking the rotation'); }
  };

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
  }, [doc, prefs.mode]); // eslint-disable-line

  // ---- current page from scroll ----
  useEffect(() => {
    const sc = scrollRef.current;
    if (!sc || !doc) return;
    let raf = 0, lastY = sc.scrollTop;
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (!restoredRef.current) return;
        const n = pageAt(sc.scrollTop + sc.clientHeight * 0.35);
        const els = pageEls();
        const row = [n];
        for (let i = n; i < els.length && els[i].offsetTop === els[n - 1].offsetTop; i++) row.push(i + 1);
        shownRef.current = row;
        if (n !== pageRef.current) { pageRef.current = n; setPage(n); }
        // on a short landscape screen, get the bars out of the way while reading down
        const dy = sc.scrollTop - lastY;
        lastY = sc.scrollTop;
        if (dy > 24 && Date.now() - userAt < 800 && isShortLandscape() && !panel) setChrome(false);
      });
    };
    // only the reader's own scrolling hides the bars — not jumps to a page or restoring your place
    let userAt = 0;
    const touched = () => { userAt = Date.now(); };
    ['wheel', 'touchmove', 'keydown'].forEach((e) => sc.addEventListener(e, touched, { passive: true }));
    sc.addEventListener('scroll', on, { passive: true });
    return () => {
      sc.removeEventListener('scroll', on);
      ['wheel', 'touchmove', 'keydown'].forEach((e) => sc.removeEventListener(e, touched));
    };
  }, [doc, pageAt, panel, prefs.mode]);

  const scrollToPage = useCallback((n, smooth = false) => {
    if (prefsRef.current.mode === 'flip') { pageRef.current = n; setPage(n); return; } // book mode: jump straight there
    const el = pageEls()[n - 1];
    if (!el) return;
    scrollRef.current.scrollTo({ top: targetTop(el), behavior: smooth ? 'smooth' : 'auto' });
    pageRef.current = n;
    shownRef.current = [n];
    setPage(n);
  }, []); // eslint-disable-line

  // ---- keyboard ----
  useEffect(() => {
    const k = (e) => {
      if (e.target?.closest?.('input, textarea, select') || panel || noteDraft) return;
      const n = pageRef.current, total = doc?.numPages || 1;
      if (prefs.mode === 'flip' && flipRef.current) {
        if (['ArrowRight', 'PageDown', 'ArrowDown'].includes(e.key) || (e.key === ' ' && !e.shiftKey)) { e.preventDefault(); flipRef.current.flip(1); return; }
        if (['ArrowLeft', 'PageUp', 'ArrowUp'].includes(e.key) || (e.key === ' ' && e.shiftKey)) { e.preventDefault(); flipRef.current.flip(-1); return; }
      }
      if (['ArrowRight', 'PageDown'].includes(e.key) || (e.key === ' ' && !e.shiftKey)) { e.preventDefault(); scrollToPage(Math.min(total, n + cols)); }
      else if (['ArrowLeft', 'PageUp'].includes(e.key) || (e.key === ' ' && e.shiftKey)) { e.preventDefault(); scrollToPage(Math.max(1, n - cols)); }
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
  }, [doc, prefs.mode]); // eslint-disable-line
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

  // book mode: both pages of an open spread are being read
  const flip = prefs.mode === 'flip';
  const total0 = doc?.numPages || book?.totalPages || 1;
  const viewFirst = flip && flipSpread ? page - ((page - 1) % 2) : page;
  const step = flip ? (flipSpread ? 2 : 1) : cols;
  useEffect(() => {
    if (!flip) return;
    shownRef.current = flipSpread ? [viewFirst, viewFirst + 1].filter((n) => n <= total0) : [page];
    if (!shownRef.current.includes(pageRef.current)) shownRef.current.push(pageRef.current);
  }, [flip, flipSpread, page, viewFirst, total0]);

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
  const lastShown = Math.min(total, viewFirst + step - 1);
  const pct = Math.round((lastShown / total) * 100);
  const pagesRect = pinch && pagesRef.current?.getBoundingClientRect();
  const pagesStyle = pinch && pagesRect ? { transform: `scale(${pinch.ratio})`, transformOrigin: `${pinch.ox - pagesRect.left}px ${pinch.oy - pagesRect.top}px` } : undefined;

  return (
    <div className={`reader theme-${prefs.theme}${chrome ? '' : ' immersive'}`}>
      <header className="reader-bar top-bar">
        <button className="icon-btn" onClick={() => back('book/' + bookId)} aria-label="Close reader"><Icon name="back" /></button>
        <div className="reader-title">
          <b className="clamp1">{book?.title || 'Loading…'}</b>
          <small>{pct}%{doc && (prefs.clock || timer)
            ? <SessionChip live={live} timer={timer} onDone={timerDone} onOpen={() => setPanel('timer')} />
            : book?.author ? <span className="clamp1"> · {book.author}</span> : null}</small>
        </div>
        <button className={'icon-btn' + (bookmarked ? ' on' : '')} onClick={toggleBookmark} aria-label="Bookmark this page" title="Bookmark (B)"><Icon name="bookmark" fill={!!bookmarked} /></button>
        <button className="icon-btn" onClick={() => setNoteDraft({ bookId, page })} aria-label="Add note" title="Add note"><Icon name="pen" /></button>
        <button className="icon-btn" onClick={() => setPanel('contents')} aria-label="Contents, bookmarks and notes"><Icon name="list" /></button>
        <button className="icon-btn" onClick={() => setPanel('display')} aria-label="Display settings"><Icon name="sun" /></button>
      </header>

      {flip ? (
        doc && baseSize
          ? <FlipBook ref={flipRef} doc={doc} base={baseSize} page={page} total={total} onPage={flipTo} onLayout={setFlipSpread} onCenterTap={() => setChrome((c) => !c)} />
          : <div className="center-msg"><div className="spinner" /></div>
      ) : (
      <div className="reader-scroll" ref={scrollRef}
        onClick={(e) => { if (!document.getSelection()?.toString() && !e.target.closest('a, button')) setChrome((c) => !c); }}>
        {!doc && <div className="center-msg"><div className="spinner" /></div>}
        {doc && baseSize && (
          <div className={'pages' + (cols === 2 ? ' spread' : '') + (prefs.fit === 'page' ? ' fit-page' : '')} ref={pagesRef} style={pagesStyle}>
            {Array.from({ length: doc.numPages }, (_, i) => {
              const n = i + 1, sz = sizes[n] || baseSize;
              return <PdfPage key={n} doc={doc} n={n} scale={scale} w={sz.w} h={sz.h} active={near.has(n)} onSize={onPageSize} />;
            })}
          </div>
        )}
      </div>
      )}

      {selection && (
        <button className="floating-pill selection-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => {
          setNoteDraft({ bookId, page: selection.page, quote: selection.text });
          document.getSelection()?.removeAllRanges();
        }}><Icon name="pen" size={16} /> Note on selection</button>
      )}

      {book && lastShown === total && book.status !== 'finished' && (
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
          <button className="page-count" onClick={() => setGoto(String(page))} title="Go to page">{lastShown > viewFirst ? `${viewFirst}–${lastShown}` : viewFirst} <span className="muted">/ {total}</span></button>
        )}
        <input className="slider" type="range" min="1" max={total} value={page} aria-label="Page"
          onChange={(e) => scrollToPage(Number(e.target.value))} style={{ '--pct': ((page - 1) / Math.max(1, total - 1)) * 100 + '%' }} />
        {flip ? (
          <div className="zoom-ctl flip-ctl">
            <button className="icon-btn sm" onClick={() => flipRef.current?.flip(-1)} aria-label="Previous page"><Icon name="back" size={18} /></button>
            <button className="icon-btn sm" onClick={() => flipRef.current?.flip(1)} aria-label="Next page"><Icon name="chevron" size={18} /></button>
          </div>
        ) : (
        <div className="zoom-ctl">
          <button className="icon-btn sm" onClick={() => stepZoom(-1)} aria-label="Zoom out"><Icon name="zoomOut" size={18} /></button>
          <button className="zoom-val" onClick={() => setZoom(1)} title="Fit width">{Math.round(prefs.zoom * 100)}%</button>
          <button className="icon-btn sm" onClick={() => stepZoom(1)} aria-label="Zoom in"><Icon name="zoomIn" size={18} /></button>
        </div>
        )}
      </footer>

      <Sheet open={panel === 'timer'} onClose={() => setPanel(null)} title="Reading timer">
        <div className="form">
          <p className="muted small" style={{ margin: 0 }}>Counts only active reading — it pauses when you leave the page or stop interacting for {Math.round((live.current.idleMs || 180000) / 60000)} min. You'll get a chime and a notification when it's done.</p>
          <div className="timer-grid">
            {[5, 10, 15, 20, 30, 45, 60, 90].map((m) => (
              <button key={m} className="timer-opt" onClick={() => startTimer(m)}><b>{m}</b><small>min</small></button>
            ))}
          </div>
          {timer && <button className="btn ghost danger" onClick={() => { setTimer(null); setPanel(null); toast('Timer cancelled'); }}><Icon name="close" size={18} /> Cancel timer</button>}
        </div>
      </Sheet>

      <Sheet open={panel === 'display'} onClose={() => setPanel(null)} title="Display">
        <div className="form display-form">
          <div className="seg">
            {[['light', 'Light'], ['sepia', 'Sepia'], ['dark', 'Dark']].map(([id, l]) => (
              <button key={id} className={prefs.theme === id ? 'on' : ''} onClick={() => setTheme(id)}>{l}</button>
            ))}
          </div>

          <div className="disp-row">
            <span className="disp-label">Reading</span>
            <div className="seg sm">
              <button className={!flip ? 'on' : ''} onClick={() => setMode('scroll')}><Icon name="list" size={15} /> Scroll</button>
              <button className={flip ? 'on' : ''} onClick={() => setMode('flip')}><Icon name="book" size={15} /> Book <em className="beta">beta</em></button>
            </div>
          </div>
          {flip ? (
            <p className="muted small" style={{ margin: '-4px 0 0' }}>Tap the right or left edge to turn the page, or drag it with your finger. Turn your device sideways for an open book with two pages.</p>
          ) : (<>
          <div className="disp-row">
            <span className="disp-label">Fit</span>
            <div className="seg sm">
              <button className={prefs.fit === 'width' ? 'on' : ''} onClick={() => setPref({ fit: 'width', zoom: 1 })}><Icon name="fit" size={15} /> Width</button>
              <button className={prefs.fit === 'page' ? 'on' : ''} onClick={() => setPref({ fit: 'page', zoom: 1 })}><Icon name="page" size={15} /> Whole page</button>
            </div>
          </div>
          <div className="disp-row">
            <span className="disp-label">Pages</span>
            <div className="seg sm">
              <button className={prefs.spread !== 2 ? 'on' : ''} onClick={() => setPref({ spread: 1 })}>One</button>
              <button className={prefs.spread === 2 ? 'on' : ''} onClick={() => setPref({ spread: 2 })} disabled={width < 560} title={width < 560 ? 'Turn your device sideways for two pages' : undefined}>Two side by side</button>
            </div>
          </div>
          {width < 560 && <p className="muted small" style={{ margin: '-6px 0 0' }}>Turn your device sideways to read two pages at once.</p>}

          <div className="row gap zoom-row">
            <button className="btn" onClick={() => stepZoom(-1)} aria-label="Zoom out"><Icon name="zoomOut" size={18} /></button>
            <span className="grow center">Zoom {Math.round(prefs.zoom * 100)}%</span>
            <button className="btn" onClick={() => stepZoom(1)} aria-label="Zoom in"><Icon name="zoomIn" size={18} /></button>
            <button className="btn" onClick={() => setZoom(1)}>Reset</button>
          </div>
          </>)}

          <div className="set-row">
            <div><b>Reading clock</b><small>Session time next to the title. A running timer always shows.</small></div>
            <Switch checked={prefs.clock} label="Show reading clock" onChange={(v) => setPref({ clock: v })} />
          </div>
          <button className="btn" onClick={() => setPanel('timer')}><Icon name="timer" size={18} /> {timer ? 'Reading timer running…' : 'Set a reading timer'}</button>

          {canFullscreen() && (
            <div className="disp-row">
              <span className="disp-label">Screen</span>
              <div className="row gap" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                <button className={'btn sm' + (fullscreen ? ' accent' : '')} onClick={toggleFullscreen}>{fullscreen ? 'Exit full screen' : 'Full screen'}</button>
                {canLock() && (
                  <button className={'btn sm' + (locked === 'landscape' ? ' accent' : '')} onClick={() => lockOrientation(locked === 'landscape' ? null : 'landscape')}>
                    <Icon name="rotate" size={15} /> {locked === 'landscape' ? 'Unlock rotation' : 'Lock landscape'}
                  </button>
                )}
              </div>
            </div>
          )}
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

// ---------------- live session clock / reading timer ----------------
const mmss = (ms) => { const t = Math.max(0, Math.round(ms / 1000)); const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };

function SessionChip({ live, timer, onDone, onOpen }) {
  const [, force] = useState(0);
  useEffect(() => { const t = setInterval(() => force((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  const L = live.current;
  const active = L.session?.activeMs || 0;
  const left = timer ? timer.target - (active - timer.base) : null;
  useEffect(() => { if (left !== null && left <= 0) onDone(); }, [left !== null && left <= 0]); // eslint-disable-line
  const pct = timer ? Math.min(1, (active - timer.base) / timer.target) : 0;
  return (
    <button className={'session-chip' + (L.paused ? ' paused' : '') + (timer ? ' timing' : '')} onClick={(e) => { e.stopPropagation(); onOpen(); }}
      title={L.paused ? 'Paused — scroll or tap to resume counting' : timer ? 'Reading timer' : 'Active reading time this session · tap for a timer'}
      aria-label={timer ? `Reading timer, ${mmss(left)} left` : `Reading time ${mmss(active)}${L.paused ? ', paused' : ''}. Set a timer`}>
      {timer ? <span className="chip-ring" style={{ '--p': pct }} /> : <i className="live-dot" />}
      {L.paused ? 'Paused' : timer ? `${mmss(left)} left` : mmss(active)}
    </button>
  );
}

// a short, soft two-note chime (no audio files needed)
function chime() {
  try {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    [[660, 0], [880, 0.18]].forEach(([f, at]) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, ac.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.25, ac.currentTime + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + at + 0.6);
      o.connect(g).connect(ac.destination);
      o.start(ac.currentTime + at); o.stop(ac.currentTime + at + 0.65);
    });
    setTimeout(() => ac.close(), 1200);
  } catch { /* audio unavailable */ }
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
