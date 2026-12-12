import { createContext, createElement, useContext } from 'react';
import { put, del, uid } from './db';
import { toast } from './components/ui';

/*
 * Highlights live in the notes store ({ type: 'highlight', color, rects, quote, text? }), so backups,
 * restores and deleting a book already include them. Positions are fractions of the page (0–1), so
 * they line up at every zoom level and in every view (scroll, book, close-up).
 */

export const HL_COLORS = [
  { id: 'yellow', label: 'Yellow', fill: 'rgb(255 214 0 / .42)', dot: '#f4c400' },
  { id: 'green', label: 'Green', fill: 'rgb(80 200 90 / .36)', dot: '#45b852' },
  { id: 'blue', label: 'Blue', fill: 'rgb(70 150 255 / .34)', dot: '#3f8cf0' },
  { id: 'pink', label: 'Pink', fill: 'rgb(255 90 160 / .34)', dot: '#ec4f97' },
];
export const hlColor = (id) => HL_COLORS.find((c) => c.id === id) || HL_COLORS[0];
export const isHighlight = (n) => n?.type === 'highlight';

/** page number → highlights on it, for the book being read */
export const HighlightsContext = createContext(new Map());

export function groupByPage(notes) {
  const m = new Map();
  for (const n of notes) if (isHighlight(n)) { if (!m.has(n.page)) m.set(n.page, []); m.get(n.page).push(n); }
  return m;
}

/** Coloured boxes behind the text of page n. Rendered inside a .pdf-page. */
export function HighlightLayer({ n }) {
  const list = useContext(HighlightsContext).get(n);
  if (!list?.length) return null;
  return createElement('div', { className: 'hl-layer', 'aria-hidden': true },
    list.flatMap((h) => h.rects.map((r, i) => createElement('i', {
      key: h.id + i, className: 'hl', 'data-id': h.id,
      style: { left: r[0] * 100 + '%', top: r[1] * 100 + '%', width: r[2] * 100 + '%', height: r[3] * 100 + '%', background: hlColor(h.color).fill },
    }))));
}

/**
 * The current text selection as { page, text, rects, line } — rects as page fractions, merged per line.
 * Only the part on the page where the selection starts is used.
 */
export function readSelection() {
  const sel = document.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const text = sel.toString().replace(/\s+/g, ' ').trim();
  const pageEl = (sel.anchorNode?.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement)?.closest?.('.pdf-page');
  if (!text || !pageEl) return null;
  const pr = pageEl.getBoundingClientRect();
  if (!pr.width || !pr.height) return null;
  const raw = [...sel.getRangeAt(0).getClientRects()]
    .filter((r) => r.width > 0.5 && r.height > 0.5)
    .filter((r) => r.left < pr.right && r.right > pr.left && r.top < pr.bottom && r.bottom > pr.top)
    .map((r) => ({ l: Math.max(r.left, pr.left), t: Math.max(r.top, pr.top), r: Math.min(r.right, pr.right), b: Math.min(r.bottom, pr.bottom) }))
    .sort((a, b) => a.t - b.t || a.l - b.l);
  // merge boxes on the same line (pdf.js makes one box per text run)
  const lines = [];
  for (const r of raw) {
    const last = lines[lines.length - 1];
    const h = Math.min(r.b - r.t, last ? last.b - last.t : Infinity);
    if (last && Math.min(last.b, r.b) - Math.max(last.t, r.t) > h * 0.5 && r.l - last.r < h * 1.5) {
      last.l = Math.min(last.l, r.l); last.r = Math.max(last.r, r.r); last.t = Math.min(last.t, r.t); last.b = Math.max(last.b, r.b);
    } else lines.push({ ...r });
  }
  if (!lines.length) return null;
  const rects = lines.map((r) => [(r.l - pr.left) / pr.width, (r.t - pr.top) / pr.height, (r.r - r.l) / pr.width, (r.b - r.t) / pr.height].map((v) => Math.round(v * 1e5) / 1e5));
  // the line of text the selection sits in: context for a looked-up word
  const span = sel.anchorNode?.parentElement?.closest?.('.textLayer span, .textLayer br') || null;
  const line = span?.textContent?.replace(/\s+/g, ' ').trim() || text;
  return { page: Number(pageEl.dataset.page), text, rects, line, single: !/\s/.test(text) && text.length < 40 };
}

// how much two [x, y, w, h] boxes overlap, as a share of the smaller one
const overlap = (a, b) => {
  const w = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
  return w > 0 && h > 0 ? (w * h) / Math.min(a[2] * a[3], b[2] * b[3]) : 0;
};
/** Highlights (from `list`) that the selection touches. */
export const highlightsUnder = (s, list = []) => list.filter((h) => h.page === s.page && h.rects.some((r) => s.rects.some((q) => overlap(r, q) > 0.3)));
/** …and the ones it covers completely (a new highlight over them replaces them). */
const coveredBy = (s, list) => highlightsUnder(s, list).filter((h) => h.rects.every((r) => s.rects.some((q) => overlap(r, q) > 0.8)));

export async function addHighlight(bookId, s, color = 'yellow', existing = []) {
  const covered = coveredBy(s, existing);
  // a note on a highlight you're re-doing carries over
  const text = covered.map((h) => h.text).filter(Boolean).join('\n\n');
  for (const h of covered) await del('notes', h.id, true);
  const h = { id: uid(), type: 'highlight', bookId, page: s.page, color, rects: s.rects, quote: s.text, text, createdAt: Date.now(), updatedAt: Date.now() };
  await put('notes', h);
  return h;
}

/** Delete highlights, with an Undo button on the confirmation. */
export async function removeHighlights(list) {
  if (!list.length) return;
  for (const h of list) await del('notes', h.id);
  toast(list.length > 1 ? `${list.length} highlights removed` : 'Highlight removed', {
    label: 'Undo', run: async () => { for (const h of list) await put('notes', h); },
  });
}

/** The highlight under a screen point, if any (they sit under the text layer, so look through it). */
export function highlightAt(x, y) {
  const el = document.elementsFromPoint(x, y).find((e) => e.classList?.contains('hl'));
  return el ? el.dataset.id : null;
}
/** For tap handlers: if a highlight was tapped, announce it (the reader opens its menu) and say so. */
export function tapHighlight(x, y) {
  if (document.getSelection()?.toString()) return false;
  const id = highlightAt(x, y);
  if (!id) return false;
  window.dispatchEvent(new CustomEvent('hl-tap', { detail: { id, x, y } }));
  return true;
}

/** Briefly pulse a highlight (after jumping to it from the notes list). */
export function flashHighlight(id) {
  const els = document.querySelectorAll(`.hl[data-id="${CSS.escape(id)}"]`);
  els.forEach((e) => { e.classList.remove('flash'); void e.offsetWidth; e.classList.add('flash'); });
  return els.length > 0;
}
