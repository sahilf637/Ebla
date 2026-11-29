import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Cover, Icon } from './ui';

// ---------- spine colors (average color of the cover, cached) ----------
const spineCache = new Map();
const FALLBACK = ['#5b7d63', '#3f5f80', '#8a5a44', '#6b4f7d', '#9a7a3a', '#3f7474', '#7a5260', '#4d5a8a'];
const fallbackColor = (id) => FALLBACK[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % FALLBACK.length];

function useSpineColor(book) {
  const [color, setColor] = useState(() => spineCache.get(book.id) || fallbackColor(book.id));
  useEffect(() => {
    if (!book.cover || spineCache.has(book.id)) return;
    let alive = true;
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = 8; c.height = 12;
      const x = c.getContext('2d');
      x.drawImage(img, 0, 0, 8, 12);
      const d = x.getImageData(0, 0, 8, 12).data;
      let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
      // darken a little so white covers still read as a book spine
      const k = Math.min(1, 0.85 * (600 / Math.max(300, (r + g + b) / n)));
      const col = `rgb(${Math.round((r / n) * k)} ${Math.round((g / n) * k)} ${Math.round((b / n) * k)})`;
      spineCache.set(book.id, col);
      if (alive) setColor(col);
    };
    img.src = book.cover;
    return () => { alive = false; };
  }, [book.id, book.cover]);
  return color;
}

const spineWidth = (book, compact) => compact
  ? Math.round(Math.max(20, Math.min(30, 14 + (book.totalPages || 250) / 32)))
  : Math.round(Math.max(24, Math.min(40, 18 + (book.totalPages || 250) / 25)));

function Spine({ book, height, onOpen, i, compact }) {
  const color = useSpineColor(book);
  const pages = book.totalPages || 250;
  const w = spineWidth(book, compact);
  const h = Math.round(height * (0.82 + ((pages % 7) / 7) * 0.18));
  return (
    <button className="spine anim-drop" style={{ width: w, height: h, '--spine': color, '--i': i }} onClick={onOpen} title={book.title} aria-label={`Open ${book.title}`}>
      <span className="spine-band" />
      <span className="spine-title">{book.title}</span>
      <span className="spine-band" />
    </button>
  );
}

/**
 * One shelf of books. Shows covers face-out while they fit; when it gets crowded the
 * books are pushed together as spines, and anything that still doesn't fit becomes "+N".
 */
export function ShelfRow({ books, onOpen, onMore }) {
  const ref = useRef();
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);

  const coverW = width < 520 ? 84 : 100;
  const coverH = coverW * 1.5;
  const gap = 9, more = 58;
  let faceOut = books.length, spines = 0, hidden = 0;
  if (width) {
    const avail = width - 4;
    const fitCovers = Math.floor((avail + gap) / (coverW + gap));
    if (books.length > fitCovers) {
      faceOut = Math.min(books.length, width < 520 ? 1 : 2);
      const rest = books.slice(faceOut);
      const fit = (room) => { let used = 0, k = 0; for (const b of rest) { const w = spineWidth(b, width < 520) + 3; if (used + w > room) break; used += w; k++; } return k; };
      const base = avail - faceOut * (coverW + gap);
      spines = fit(base);
      if (spines < rest.length) spines = fit(base - more); // leave room for the "+N" bookend
      hidden = rest.length - spines;
    }
  }

  return (
    <div className="bc-books" ref={ref} style={{ minHeight: coverH + 8 }}>
      {width > 0 && books.slice(0, faceOut).map((b, i) => (
        <div key={b.id} className="bc-cover anim-drop" style={{ '--i': i }}>
          <Cover book={b} width={coverW} progress onClick={() => onOpen(b)} />
        </div>
      ))}
      {width > 0 && books.slice(faceOut, faceOut + spines).map((b, i) => (
        <Spine key={b.id} book={b} height={coverH} compact={width < 520} i={faceOut + i} onOpen={() => onOpen(b)} />
      ))}
      {hidden > 0 && (
        <button className="bc-more anim-drop" style={{ '--i': faceOut + spines, height: coverH * 0.72 }} onClick={onMore} aria-label={`Show all ${books.length} books`}>
          <b>+{hidden}</b><small>more</small>
        </button>
      )}
    </div>
  );
}

/** A wooden bookcase with one labelled shelf per row. */
export function Bookcase({ rows, onOpen }) {
  return (
    <div className="bookcase">
      <div className="bc-crown" />
      <div className="bc-body">
        {rows.map((row) => (
          <section key={row.id} className="bc-row">
            <button className="bc-label" onClick={row.onMore}>
              <span>{row.label}</span><em>{row.books.length}</em><Icon name="chevron" size={14} stroke={2.4} />
            </button>
            {row.books.length
              ? <ShelfRow books={row.books} onOpen={onOpen} onMore={row.onMore} />
              : <div className="bc-empty">{row.empty || 'Empty shelf'}</div>}
            <div className="bc-plank" />
          </section>
        ))}
      </div>
      <div className="bc-base" />
    </div>
  );
}
