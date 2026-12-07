import { pdfjs } from './pdf';

/*
 * Text columns from the PDF's own text positions — no image analysis. Used for "smart" double-tap
 * zoom: the column (or text block) under your finger is zoomed to fill the screen width, which is
 * what you want on a newspaper and also trims the margins of an ordinary book page.
 *
 * All coordinates are page units at scale 1, origin top-left (pdf.js viewport space).
 */

const cache = new WeakMap(); // doc → Map(page → Promise<{ w, h, boxes, lineH }>)

function textBoxes(doc, n) {
  let m = cache.get(doc);
  if (!m) { m = new Map(); cache.set(doc, m); }
  if (!m.has(n)) {
    m.set(n, (async () => {
      const pg = await doc.getPage(n);
      const vp = pg.getViewport({ scale: 1 });
      const tc = await pg.getTextContent();
      const boxes = [];
      for (const it of tc.items) {
        if (!it.str || !it.str.trim() || !it.width) continue;
        const t = pdfjs.Util.transform(vp.transform, it.transform);
        const fh = Math.hypot(t[2], t[3]);
        if (!fh || Math.abs(t[1]) > Math.abs(t[0]) * 0.2) continue; // skip rotated text
        const x0 = t[4], w = it.width * vp.scale;
        boxes.push({ x0, x1: x0 + w, y0: t[5] - fh, y1: t[5], h: fh });
      }
      const hs = boxes.map((b) => b.h).sort((a, b) => a - b);
      const lineH = hs.length ? hs[Math.floor(hs.length / 2)] : 12;
      return { w: vp.width, h: vp.height, boxes, lineH };
    })().catch(() => ({ w: 1, h: 1, boxes: [], lineH: 12 })));
    if (m.size > 40) m.delete(m.keys().next().value);
  }
  return m.get(n);
}

const BINS = 360;

// horizontal runs of text in a band of lines around y
function runsAt(t, y) {
  const band = Math.max(t.lineH * 5, t.h * 0.03);
  const inBand = t.boxes.filter((b) => b.y1 > y - band && b.y0 < y + band);
  if (!inBand.length) return [];
  const cov = new Float32Array(BINS);
  const bw = t.w / BINS;
  for (const b of inBand) {
    const a = Math.max(0, Math.floor(b.x0 / bw)), z = Math.min(BINS - 1, Math.floor(b.x1 / bw));
    for (let i = a; i <= z; i++) cov[i] += 1;
  }
  let max = 0;
  for (const c of cov) max = Math.max(max, c);
  const thresh = Math.max(1, max * 0.22); // a lone headline crossing a gutter doesn't join columns
  const runs = [];
  const bridge = Math.max(1, Math.round((t.lineH * 0.45) / bw)); // word gaps, not gutters
  let start = -1, gap = 0;
  for (let i = 0; i <= BINS; i++) {
    const on = i < BINS && cov[i] >= thresh;
    if (on) { if (start < 0) start = i; gap = 0; }
    else if (start >= 0) {
      gap++;
      if (gap > bridge || i === BINS) { runs.push({ x0: start * bw, x1: (i - gap + 1) * bw }); start = -1; gap = 0; }
    }
  }
  return runs.filter((r) => r.x1 - r.x0 > t.lineH * 3); // ignore stray bits (page numbers, drop caps)
}

// how far a column of text runs up and down from y
function extent(t, col, y) {
  const lines = t.boxes
    .filter((b) => (b.x0 + b.x1) / 2 > col.x0 && (b.x0 + b.x1) / 2 < col.x1)
    .sort((a, b) => a.y0 - b.y0);
  if (!lines.length) return { y0: y, y1: y };
  let i = lines.findIndex((b) => b.y1 >= y);
  if (i < 0) i = lines.length - 1;
  let top = lines[i].y0, bottom = lines[i].y1;
  for (let k = i - 1; k >= 0; k--) { if (top - lines[k].y1 > t.lineH * 2.2) break; top = Math.min(top, lines[k].y0); }
  for (let k = i + 1; k < lines.length; k++) { if (lines[k].y0 - bottom > t.lineH * 2.2) break; bottom = Math.max(bottom, lines[k].y1); }
  return { y0: top, y1: bottom };
}

/** The column (text block) at page point (px, py), or null when there's no text there. */
export async function findColumn(doc, n, px, py) {
  const t = await textBoxes(doc, n);
  const runs = runsAt(t, py);
  if (!runs.length) return null;
  let col = runs.find((r) => px >= r.x0 && px <= r.x1);
  if (!col) {
    // tapped a gutter or margin: the closest column, if it's near
    col = runs.reduce((a, r) => (Math.min(Math.abs(px - r.x0), Math.abs(px - r.x1)) < Math.min(Math.abs(px - a.x0), Math.abs(px - a.x1)) ? r : a));
    if (Math.min(Math.abs(px - col.x0), Math.abs(px - col.x1)) > t.lineH * 4) return null;
  }
  const pad = t.lineH * 0.4;
  const c = { x0: Math.max(0, col.x0 - pad), x1: Math.min(t.w, col.x1 + pad) };
  return { ...c, ...extent(t, c, py), n, pageW: t.w, pageH: t.h, lineH: t.lineH };
}

/**
 * The column to the right (dir 1) or left (-1) of `col`, starting where `col` starts — an article
 * usually continues at the top of the next column, level with where this one began.
 */
export async function nextColumn(doc, col, dir) {
  const t = await textBoxes(doc, col.n);
  for (const y of [col.y0 + t.lineH * 1.5, (col.y0 + col.y1) / 2, col.y1 - t.lineH]) {
    const runs = runsAt(t, y).filter((r) => (dir > 0 ? r.x0 >= col.x1 - t.lineH : r.x1 <= col.x0 + t.lineH));
    if (!runs.length) continue;
    const r = dir > 0 ? runs[0] : runs[runs.length - 1];
    const pad = t.lineH * 0.4;
    const c = { x0: Math.max(0, r.x0 - pad), x1: Math.min(t.w, r.x1 + pad) };
    const ext = extent(t, c, y);
    return { ...c, y0: Math.max(ext.y0, Math.min(col.y0, ext.y1 - t.lineH)), y1: ext.y1, n: col.n, pageW: t.w, pageH: t.h, lineH: t.lineH };
  }
  return null;
}

/**
 * Where a double tap at screen (x, y) on page element `el` should zoom to.
 * view: the scroll viewport's rect. Returns { ratio, toX, toY, col } — ratio relative to the current zoom.
 */
export async function smartZoom({ doc, el, x, y, view, zoom, min, max, base = 1 }) {
  const n = Number(el.dataset.page);
  const r = el.getBoundingClientRect();
  const t = await textBoxes(doc, n);
  const S = r.width / t.w; // screen px per page unit right now
  const px = (x - r.left) / S, py = (y - r.top) / S;
  const zoomedIn = zoom > base * 1.15;
  const col = await findColumn(doc, n, px, py);
  if (col) {
    const margin = 10;
    let targetS = (view.width - margin * 2) / (col.x1 - col.x0);
    let ratio = Math.min(max / zoom, Math.max(min / zoom, targetS / S));
    // already fitted to this column → zoom back out
    if (zoomedIn && Math.abs(ratio - 1) < 0.12) return { ratio: base / zoom, toX: x, toY: y, col: null };
    if (ratio > 1.08 || zoomedIn) {
      targetS = S * ratio;
      const colW = (col.x1 - col.x0) * targetS;
      const left = view.left + Math.max(margin, (view.width - colW) / 2);
      return { ratio, toX: left + (px - col.x0) * targetS, toY: y, col };
    }
  }
  // no text here (or it already fits): plain 2.5× / back to fit
  return zoomedIn ? { ratio: base / zoom, toX: x, toY: y, col: null } : { ratio: Math.min(max, base * 2.5) / zoom, toX: x, toY: y, col: null };
}

/** Screen scroll delta that puts column `col` of page element `el` at the left edge, its top under `topY`. */
export function scrollDeltaFor(el, col, view, topY) {
  const r = el.getBoundingClientRect();
  const S = r.width / col.pageW;
  const colW = (col.x1 - col.x0) * S;
  const left = view.left + Math.max(10, (view.width - colW) / 2);
  return { dx: r.left + col.x0 * S - left, dy: r.top + col.y0 * S - topY, fits: Math.abs(colW - (view.width - 20)) / view.width < 0.12, S };
}

/**
 * Move to the next/previous column. Returns null at the edge of the page, { col, scroll: {dx, dy} }
 * when the new column fits at the current zoom, or { col, ratio, anchor } when it needs a re-zoom.
 */
export async function stepColumn({ doc, col, dir, el, view, topY }) {
  const nb = await nextColumn(doc, col, dir);
  if (!nb) return null;
  const { dx, dy, fits, S } = scrollDeltaFor(el, nb, view, topY);
  if (fits) return { col: nb, scroll: { dx, dy } };
  const ratio = (view.width - 20) / ((nb.x1 - nb.x0) * S);
  return { col: nb, ratio, anchor: { el, fx: nb.x0 / nb.pageW, fy: nb.y0 / nb.pageH, x: view.left + 10, y: topY } };
}
