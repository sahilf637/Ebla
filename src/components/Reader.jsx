import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { get, getByBook, put, del, uid, useDB, updateBook } from '../db';
import { openPdf } from '../pdf';
import { useReadingTracker } from '../tracker';
import { showNotification } from '../reminders';
import { Icon, Sheet, Switch, back, hashParam, toast, useBackLayer } from './ui';
import { NoteSheet, NoteCard, BookmarkRow } from './Notes';
import { FlipBook } from './FlipBook';
import { PdfPage } from './PdfPage';
import { ZoomView, ColumnPill } from './ZoomView';
import { attachZoom, anchorAt, settle, announceSettle, keepInset } from '../zoom';
import { smartZoom, stepColumn } from '../columns';
import { isNative, setImmersive, lockRotation, setKeepAwake, setCustomTextMenu } from '../native';
import { HighlightsContext, groupByPage, isHighlight, readSelection, tapHighlight, flashHighlight } from '../highlights';
import { SelectionBar, HighlightMenu, DefineSheet, warmDictionary } from './SelectionBar';

// space kept above a page when jumping to it: just below the floating top bar
const topGap = () => (document.querySelector('.reader .top-bar')?.getBoundingClientRect().bottom ?? 74) + 10;
const isShortLandscape = () => matchMedia('(orientation: landscape) and (max-height: 520px)').matches;
const MAX_FIT_WIDTH = 920;
const ZMIN = 0.5, ZMAX = 8;
const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 8];
const clampZoom = (z) => Math.min(ZMAX, Math.max(ZMIN, z));

// mode: scroll | flip · bookPages: per kind, 'auto' (two pages on a wide screen) or 'one'
const DEFAULT_PREFS = { zoom: 1, theme: 'light', clock: true, fit: 'width', spread: 1, mode: 'scroll', immersive: true, keepAwake: true, bookPages: { news: 'one' } };
const loadPrefs = () => { try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem('reader-prefs') || '{}') }; } catch { return { ...DEFAULT_PREFS }; } };
// in the Android app the system bars are hidden natively; in a browser the Fullscreen API does it
const canFullscreen = () => !isNative && typeof document !== 'undefined' && !!document.fullscreenEnabled;
const canLock = () => isNative || (canFullscreen() && typeof screen !== 'undefined' && !!screen.orientation?.lock);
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
  const [hlMenu, setHlMenu] = useState(null); // tapped highlight
  const [defineQ, setDefineQ] = useState(null); // { text, line, page, bookId }
  const [selection, setSelection] = useState(null);
  const [goto, setGoto] = useState(null);
  const [zoomed, setZoomed] = useState(null); // book mode close-up: { n, x, y, fx, fy, scale } | { n, x, y, smart }
  const [column, setColumn] = useState(null); // scroll mode column reading
  const [timer, setTimer] = useState(null); // { target: ms of active reading, base: activeMs when started }
  const [flipSpread, setFlipSpread] = useState(false);
  const flipRef = useRef();

  const scrollRef = useRef();
  const pagesRef = useRef();
  const zoomEngine = useRef(null), zoomAnchor = useRef(null), smartRef = useRef(false);
  const pageRef = useRef(1);
  const shownRef = useRef([1]); // every page on screen (two in a spread) — all of them get reading time
  const anchorRef = useRef(null);
  const restoredRef = useRef(false);

  const marks = useDB(async () => ({
    bookmarks: (await getByBook('bookmarks', bookId)).sort((a, b) => a.page - b.page),
    notes: (await getByBook('notes', bookId)).sort((a, b) => (a.page ?? 0) - (b.page ?? 0)),
  }), [bookId]);
  const hlMap = useMemo(() => groupByPage(marks?.notes || []), [marks]);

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

  // commit a new zoom; `anchor` (from the gesture) is the spot to keep under the fingers
  const commitZoom = (z, anchor) => {
    z = clampZoom(Math.round(z * 100) / 100);
    if (!smartRef.current) setColumn(null);
    smartRef.current = false;
    if (Math.abs(z - prefsRef.current.zoom) < 0.005) { settle(scrollRef.current, pagesRef.current, anchor); return; }
    zoomAnchor.current = anchor || null;
    setPrefs((p) => { const n = { ...p, zoom: z }; savePrefs(n); return n; });
  };
  // buttons / keys: zoom around the middle of the screen
  const setZoom = (z) => {
    const sc = scrollRef.current, pages = pagesRef.current;
    if (!sc || !pages) return;
    const r = sc.getBoundingClientRect();
    const a = anchorAt(pages, r.left + r.width / 2, r.top + r.height * 0.4);
    commitZoom(z, a);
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

  // ---- full screen & rotation lock ----
  // App: the status and navigation bars hide together with the reader controls (tap the page).
  // Browser: the Fullscreen API, where available.
  useEffect(() => {
    setImmersive(!!prefs.immersive && !chrome && !panel && !noteDraft);
  }, [prefs.immersive, chrome, panel, noteDraft]);

  // keep the screen awake while the reading clock is running (it pauses after the idle limit)
  useEffect(() => {
    if (!doc || !prefs.keepAwake) return;
    const check = () => setKeepAwake(!live.current.paused && document.visibilityState === 'visible');
    check();
    const t = setInterval(check, 1000);
    return () => { clearInterval(t); setKeepAwake(false); };
  }, [doc, prefs.keepAwake]); // eslint-disable-line
  useEffect(() => () => {
    setImmersive(false);
    if (isNative) lockRotation(null).catch(() => {});
  }, []);
  useEffect(() => {
    if (isNative) return;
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
      if (isNative) { await lockRotation(o); setLocked(o); return; }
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
      announceSettle();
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
      if (e.target?.closest?.('input, textarea, select') || panel || noteDraft || zoomed) return;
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
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  // ---- zoom: pinch, double tap, ctrl+wheel (scroll mode) ----
  useEffect(() => {
    const sc = scrollRef.current;
    if (!sc || !doc || prefs.mode === 'flip') return;
    const eng = attachZoom(sc, {
      content: () => pagesRef.current,
      zoom: () => prefsRef.current.zoom, min: ZMIN, max: ZMAX,
      commit: commitZoom,
      tap: ({ x, y, target }) => { if (tapHighlight(x, y)) return; if (!target?.closest?.('a, button')) setChrome((c) => !c); },
      doubleTap: ({ x, y }) => smartAt(x, y),
    });
    zoomEngine.current = eng;
    return () => { eng.destroy(); zoomEngine.current = null; };
  }, [doc, prefs.mode]); // eslint-disable-line
  // after a zoom is laid out, put the pinched spot back under the fingers
  useLayoutEffect(() => {
    const a = zoomAnchor.current;
    zoomAnchor.current = null;
    if (a) { settle(scrollRef.current, pagesRef.current, a); announceSettle(); }
  }, [scale]);
  // double tap: fit the column under the finger to the screen (or zoom back out)
  async function smartAt(x, y) {
    const sc = scrollRef.current;
    const el = document.elementFromPoint(x, y)?.closest?.('.pdf-page');
    if (!el || !sc || !zoomEngine.current) return;
    const res = await smartZoom({ doc, el, x, y, view: sc.getBoundingClientRect(), zoom: prefsRef.current.zoom, min: ZMIN, max: ZMAX, base: 1 });
    smartRef.current = Math.abs(res.ratio - 1) > 0.01;
    setColumn(res.col);
    zoomEngine.current?.animate(x, y, res.ratio, res.toX, res.toY);
  }
  async function stepCol(dir) {
    const sc = scrollRef.current;
    const el = column && pageEls()[column.n - 1];
    if (!el) return;
    const view = sc.getBoundingClientRect();
    const res = await stepColumn({ doc, col: column, dir, el, view, topY: view.top + (chrome ? topGap() - view.top : keepInset('t') + 14) });
    if (!res) { toast(dir > 0 ? 'That was the last column on this page' : 'That was the first column'); return; }
    setColumn(res.col);
    if (res.scroll) { sc.scrollBy({ left: res.scroll.dx, top: res.scroll.dy, behavior: 'smooth' }); return; }
    smartRef.current = true;
    commitZoom(prefsRef.current.zoom * res.ratio, res.anchor);
  }
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  // ---- text selection → highlight / note / define ----
  useEffect(() => {
    let t = 0, warmed = false;
    const on = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const s = readSelection();
        if (s && !warmed) { warmed = true; warmDictionary(); }
        setSelection(s);
      }, 120);
    };
    document.addEventListener('selectionchange', on);
    return () => { clearTimeout(t); document.removeEventListener('selectionchange', on); };
  }, []);

  // selected page text gets our bar; text fields (note, page number) keep Android's Paste menu
  useEffect(() => {
    const field = (e) => e.target?.closest?.('input, textarea, [contenteditable]');
    const on = (e) => { if (field(e)) setCustomTextMenu(false); };
    const off = (e) => { if (field(e)) setCustomTextMenu(true); };
    setCustomTextMenu(true);
    document.addEventListener('focusin', on);
    document.addEventListener('focusout', off);
    return () => { document.removeEventListener('focusin', on); document.removeEventListener('focusout', off); setCustomTextMenu(false); };
  }, []);

  useBackLayer(goto !== null, () => setGoto(null));

  // tapping a highlight opens its menu
  useEffect(() => {
    const on = (e) => { const h = marks?.notes.find((n) => n.id === e.detail.id); if (h) setHlMenu(h); };
    window.addEventListener('hl-tap', on);
    return () => window.removeEventListener('hl-tap', on);
  }, [marks]);

  // opened from a highlight in Notes: pulse it once the page is drawn
  const flashId = useRef(hashParam('hl'));
  useEffect(() => {
    if (!flashId.current || !doc || !marks) return;
    let tries = 0;
    const t = setInterval(() => { if (flashHighlight(flashId.current) || ++tries > 20) { clearInterval(t); flashId.current = null; } }, 250);
    return () => clearInterval(t);
  }, [doc, marks]);

  // book mode: both pages of an open spread are being read
  const flip = prefs.mode === 'flip';
  const total0 = doc?.numPages || book?.totalPages || 1;
  const viewFirst = flip && flipSpread ? page - ((page - 1) % 2) : page;
  const step = flip ? (flipSpread ? 2 : 1) : cols;
  useEffect(() => {
    if (!flip) return;
    shownRef.current = flipSpread && !zoomed ? [viewFirst, viewFirst + 1].filter((n) => n <= total0) : [page];
    if (!shownRef.current.includes(pageRef.current)) shownRef.current.push(pageRef.current);
  }, [flip, flipSpread, page, viewFirst, total0, zoomed]);
  const kind = book?.kind || 'book';
  const bookPages = prefs.bookPages?.[kind] || 'auto';
  const setBookPages = (v) => setPref({ bookPages: { ...prefs.bookPages, [kind]: v } });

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

  return (
    <HighlightsContext.Provider value={hlMap}>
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
          ? <>
              <FlipBook ref={flipRef} doc={doc} base={baseSize} page={page} total={total} onPage={flipTo} onLayout={setFlipSpread}
                allowSpread={bookPages !== 'one'} onCenterTap={() => setChrome((c) => !c)}
                onZoom={(z) => { setZoomed(z); setChrome(false); setSelection(null); }} />
              {zoomed && <ZoomView doc={doc} base={baseSize} total={total} init={zoomed} onPage={flipTo} onClose={() => setZoomed(null)} />}
            </>
          : <div className="center-msg"><div className="spinner" /></div>
      ) : (
      <div className="reader-scroll" ref={scrollRef}
        onClick={(e) => { if (tapHighlight(e.clientX, e.clientY)) return; if (!document.getSelection()?.toString() && !e.target.closest('a, button')) setChrome((c) => !c); }}>
        {!doc && <div className="center-msg"><div className="spinner" /></div>}
        {doc && baseSize && (
          <div className={'pages' + (cols === 2 ? ' spread' : '') + (prefs.fit === 'page' ? ' fit-page' : '')} ref={pagesRef}>
            {Array.from({ length: doc.numPages }, (_, i) => {
              const n = i + 1, sz = sizes[n] || baseSize;
              return <PdfPage key={n} doc={doc} n={n} scale={scale} w={sz.w} h={sz.h} active={near.has(n)} onSize={onPageSize} />;
            })}
          </div>
        )}
      </div>
      )}

      {column && !flip && <ColumnPill onStep={stepCol} onClose={() => setColumn(null)} />}

      {selection && !hlMenu && (
        <SelectionBar sel={selection} bookId={bookId}
          onNote={(sl) => setNoteDraft({ bookId, page: sl.page, quote: sl.text })}
          onDefine={(sl) => setDefineQ({ text: sl.text, line: sl.line, page: sl.page, bookId })} />
      )}
      <HighlightMenu hl={hlMenu} onClose={() => setHlMenu(null)} onNote={(h) => setNoteDraft(h)} />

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
          {flip ? (<>
            <div className="disp-row">
              <span className="disp-label">Pages</span>
              <div className="seg sm">
                <button className={bookPages !== 'one' ? 'on' : ''} onClick={() => setBookPages('auto')}>Two sideways</button>
                <button className={bookPages === 'one' ? 'on' : ''} onClick={() => setBookPages('one')}>One</button>
              </div>
            </div>
            <p className="muted small" style={{ margin: '-4px 0 0' }}>Tap the right or left edge to turn the page, or drag it. Pinch or double-tap a page to zoom in — on a newspaper, double-tap a column to fit it to the screen.</p>
          </>) : (<>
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

          <p className="muted small" style={{ margin: '-6px 0 0' }}>Pinch to zoom. Double-tap a column to fit it to the screen, double-tap again to zoom back out.</p>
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

          {(isNative || 'wakeLock' in navigator) && (
            <div className="set-row">
              <div><b>Keep screen on</b><small>While the reading clock runs. It can sleep once you've been idle {Math.round((live.current.idleMs || 300000) / 60000)} min.</small></div>
              <Switch checked={!!prefs.keepAwake} label="Keep screen on" onChange={(v) => setPref({ keepAwake: v })} />
            </div>
          )}
          {isNative && (
            <div className="set-row">
              <div><b>Full screen reading</b><small>Hide the system bars with the reader controls.</small></div>
              <Switch checked={!!prefs.immersive} label="Full screen reading" onChange={(v) => setPref({ immersive: v })} />
            </div>
          )}
          {canFullscreen() && (
            <div className="disp-row">
              <span className="disp-label">Screen</span>
              <button className={'btn sm' + (fullscreen ? ' accent' : '')} onClick={toggleFullscreen}>{fullscreen ? 'Exit full screen' : 'Full screen'}</button>
            </div>
          )}
          {canLock() && (
            <div className="disp-row">
              <span className="disp-label">Rotation</span>
              <div className="seg sm">
                {[[null, 'Auto'], ['portrait', 'Portrait'], ['landscape', 'Landscape']].map(([o, l]) => (
                  <button key={l} className={locked === o ? 'on' : ''} onClick={() => lockOrientation(o)}>{l}</button>
                ))}
              </div>
            </div>
          )}
          <p className="muted small">Tip: pinch or Ctrl + scroll to zoom · double-tap to fit a column · ←/→ change page · B bookmarks · tap the page to hide controls.</p>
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
              {marks?.notes.map((n) => <NoteCard key={n.id} note={n} onOpen={n.page ? () => { setPanel(null); scrollToPage(n.page); if (isHighlight(n)) setTimeout(() => flashHighlight(n.id), 500); } : null} onEdit={n.type === 'word' ? null : () => { setPanel(null); setNoteDraft(n); }} />)}
              {!marks?.notes.length && <p className="muted center">Select text on a page to highlight it, look it up or quote it in a note.</p>}
            </div>
          )}
        </div>
      </Sheet>

      <NoteSheet note={noteDraft} totalPages={total} onClose={() => setNoteDraft(null)} />
      <DefineSheet query={defineQ} onClose={() => setDefineQ(null)} />
    </div>
    </HighlightsContext.Provider>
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
