import { useEffect, useRef } from 'react';
import { put, get, getByBook, uid, emitChange, getSettings } from './db';
import { bucketKey } from './stats';

const SAVE_EVERY_MS = 10000;
const MIN_SESSION_MS = 10000; // shorter visits aren't stored as a session
const RESUME_WITHIN_MS = 5 * 60000; // reopening the same item within 5 min continues the same sitting
export const DEFAULT_IDLE_MIN = 5;

/**
 * Tracks an open reading session: active time per page and per clock hour, saved to IndexedDB.
 * pageRef.current must always hold the page the reader is looking at.
 *
 * Time only counts while the page is visible and the reader interacted within the idle limit
 * (scroll, tap, key, mouse). Time is bucketed by local hour, so a session that runs across
 * midnight or several hours is attributed correctly in daily totals and time-of-day charts.
 *
 * shownRef (optional) lists every page on screen — with two pages side by side, both get the time.
 *
 * Returns a ref the UI can poll: { session, lastActivity, idleMs, paused }.
 */
export function useReadingTracker(bookId, pageRef, enabled, shownRef) {
  const live = useRef({ session: null, lastActivity: Date.now(), idleMs: DEFAULT_IDLE_MIN * 60000, paused: false });

  useEffect(() => {
    if (!enabled) return;
    const L = live.current;
    L.lastActivity = Date.now();
    let s = {
      id: uid(), bookId, start: Date.now(), end: Date.now(), activeMs: 0,
      pages: {}, buckets: {}, startPage: pageRef.current, endPage: pageRef.current, manual: false, v: 2,
    };
    L.session = s;
    let lastSaved = Date.now();
    let ready = false;
    let alive = true;

    // continue the previous sitting if it ended moments ago (e.g. stepped out to the detail page)
    (async () => {
      const settings = await getSettings();
      L.idleMs = (settings.idleMinutes || DEFAULT_IDLE_MIN) * 60000;
      const prev = (await getByBook('sessions', bookId))
        .filter((x) => !x.manual && Date.now() - x.end < RESUME_WITHIN_MS)
        .sort((a, b) => b.end - a.end)[0];
      if (alive && prev) {
        const merged = {
          ...prev, end: Date.now(), v: 2,
          activeMs: prev.activeMs + s.activeMs,
          pages: { ...(prev.pages || {}) },
          buckets: { ...(prev.buckets || { [bucketKey(prev.start)]: prev.activeMs }) },
        };
        for (const [k, v] of Object.entries(s.pages)) merged.pages[k] = (merged.pages[k] || 0) + v;
        for (const [k, v] of Object.entries(s.buckets)) merged.buckets[k] = (merged.buckets[k] || 0) + v;
        s = merged;
        L.session = s;
      }
      ready = true;
    })();

    const save = async () => {
      if (!ready) return;
      s.end = Date.now();
      s.endPage = pageRef.current;
      if (s.activeMs >= MIN_SESSION_MS) await put('sessions', { ...s, pages: { ...s.pages }, buckets: { ...s.buckets } }, true);
      const book = await get('books', bookId);
      if (book) {
        const patch = { currentPage: pageRef.current, maxPage: Math.max(book.maxPage || 0, pageRef.current), lastOpenedAt: Date.now() };
        if (s.activeMs >= MIN_SESSION_MS && book.status === 'want') {
          patch.status = 'reading';
          patch.startedAt = book.startedAt || Date.now();
        }
        await put('books', { ...book, ...patch }, true);
      }
      lastSaved = Date.now();
    };

    const activity = () => { L.lastActivity = Date.now(); };
    const events = ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart', 'scroll'];
    events.forEach((e) => window.addEventListener(e, activity, { passive: true, capture: true }));

    const tick = setInterval(() => {
      const now = Date.now();
      const active = document.visibilityState === 'visible' && now - L.lastActivity < L.idleMs;
      L.paused = !active;
      if (active) {
        s.activeMs += 1000;
        // trust the on-screen list only while it agrees with the current page (it lags right after a jump)
        const shown = shownRef?.current?.includes(pageRef.current) ? shownRef.current : [pageRef.current];
        for (const p of shown) s.pages[p] = (s.pages[p] || 0) + 1000;
        const k = bucketKey(now);
        s.buckets[k] = (s.buckets[k] || 0) + 1000;
      }
      if (now - lastSaved > SAVE_EVERY_MS) save();
    }, 1000);

    const onHide = () => { if (document.visibilityState === 'hidden') save(); };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', save);

    return () => {
      alive = false;
      clearInterval(tick);
      events.forEach((e) => window.removeEventListener(e, activity, { capture: true }));
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', save);
      save().then(emitChange);
    };
  }, [bookId, enabled]); // eslint-disable-line

  return live;
}

/** Manual progress log for physical books / books read elsewhere. */
export async function logManualProgress(book, newPage, minutes) {
  const from = book.currentPage || 0;
  const pagesRead = Math.max(0, newPage - from);
  const now = Date.now();
  if (pagesRead > 0 || minutes > 0) {
    const start = now - minutes * 60000;
    // spread the logged minutes over the hours they cover
    const buckets = {};
    for (let t = start; t < now; t += 60000) { const k = bucketKey(t); buckets[k] = (buckets[k] || 0) + Math.min(60000, now - t); }
    await put('sessions', {
      id: uid(), bookId: book.id, start, end: now, activeMs: minutes * 60000,
      pages: {}, buckets, startPage: from, endPage: newPage, pagesRead, manual: true, v: 2,
    }, true);
  }
  const patch = { currentPage: newPage, maxPage: Math.max(book.maxPage || 0, newPage), lastOpenedAt: now };
  if (book.status !== 'reading' && book.status !== 'finished') { patch.status = 'reading'; patch.startedAt = book.startedAt || now; }
  await put('books', { ...book, ...patch });
}
