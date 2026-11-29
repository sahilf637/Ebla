import { useEffect, useRef } from 'react';
import { put, get, uid, emitChange } from './db';

const IDLE_MS = 2 * 60 * 1000; // stop counting after 2 minutes without interaction
const SAVE_EVERY_MS = 10000;
const MIN_SESSION_MS = 10000;

/**
 * Tracks an open reading session: active time per page, saved to IndexedDB.
 * pageRef.current must always hold the page the reader is looking at.
 */
export function useReadingTracker(bookId, pageRef, enabled) {
  const session = useRef(null);
  const lastActivity = useRef(Date.now());

  useEffect(() => {
    if (!enabled) return;
    const s = {
      id: uid(), bookId, start: Date.now(), end: Date.now(), activeMs: 0,
      pages: {}, startPage: pageRef.current, endPage: pageRef.current, manual: false,
    };
    session.current = s;
    let lastSaved = Date.now();

    const save = async () => {
      s.end = Date.now();
      s.endPage = pageRef.current;
      if (s.activeMs >= MIN_SESSION_MS) await put('sessions', { ...s, pages: { ...s.pages } }, true);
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

    const activity = () => { lastActivity.current = Date.now(); };
    const events = ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart', 'scroll'];
    events.forEach((e) => window.addEventListener(e, activity, { passive: true, capture: true }));

    const tick = setInterval(() => {
      const active = document.visibilityState === 'visible' && Date.now() - lastActivity.current < IDLE_MS;
      if (active) {
        s.activeMs += 1000;
        const p = pageRef.current;
        s.pages[p] = (s.pages[p] || 0) + 1000;
      }
      if (Date.now() - lastSaved > SAVE_EVERY_MS) save();
    }, 1000);

    const onHide = () => { if (document.visibilityState === 'hidden') save(); };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', save);

    return () => {
      clearInterval(tick);
      events.forEach((e) => window.removeEventListener(e, activity, { capture: true }));
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', save);
      save().then(emitChange);
    };
  }, [bookId, enabled]); // eslint-disable-line

  return session;
}

/** Manual progress log for physical books / books read elsewhere. */
export async function logManualProgress(book, newPage, minutes) {
  const from = book.currentPage || 0;
  const pagesRead = Math.max(0, newPage - from);
  const now = Date.now();
  if (pagesRead > 0 || minutes > 0) {
    await put('sessions', {
      id: uid(), bookId: book.id, start: now - minutes * 60000, end: now, activeMs: minutes * 60000,
      pages: {}, startPage: from, endPage: newPage, pagesRead, manual: true,
    }, true);
  }
  const patch = { currentPage: newPage, maxPage: Math.max(book.maxPage || 0, newPage), lastOpenedAt: now };
  if (book.status !== 'reading' && book.status !== 'finished') { patch.status = 'reading'; patch.startedAt = book.startedAt || now; }
  await put('books', { ...book, ...patch });
}
