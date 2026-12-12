import { Component, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { kindOf } from '../db';

// ---- tiny hash router: #/view/id?query ----
const parseHash = () => (location.hash.replace(/^#\/?/, '').split('?')[0] || 'home').split('/').map(decodeURIComponent);
const scrolls = new Map(); // where each screen was scrolled to, for coming back to it
let returning = false;
export function useRoute() {
  const [route, setRoute] = useState(parseHash);
  const from = useRef(location.hash);
  useEffect(() => {
    const on = () => {
      scrolls.set(from.current, window.scrollY);
      from.current = location.hash;
      setRoute(parseHash());
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  // scroll once the new screen is in place (scrolling earlier jolts the old one for a frame);
  // going back returns to where you were
  useLayoutEffect(() => {
    const y = returning ? scrolls.get(location.hash) || 0 : 0;
    returning = false;
    window.scrollTo(0, y);
    if (y) requestAnimationFrame(() => window.scrollTo(0, y)); // content that arrives a frame later
  }, [route.join('/')]); // eslint-disable-line
  return route;
}
export const currentRoute = parseHash;
export const hashParam = (name) => new URLSearchParams(location.hash.split('?')[1] || '').get(name);
let depth = 0; // in-app navigations we can safely go back through
export const go = (path) => { depth++; location.hash = '#/' + path; };
export const back = (fallback = 'home') => {
  returning = true;
  if (depth > 0) { depth--; history.back(); }
  else location.replace('#/' + fallback);
};

// ---- back button (Android) and Escape: the newest open layer closes first ----
const layers = [];
/** While `active`, the back button / Escape calls `onBack` instead of leaving the screen. */
export function useBackLayer(active, onBack) {
  const fn = useRef(onBack);
  fn.current = onBack;
  useEffect(() => {
    if (!active) return;
    const layer = () => fn.current();
    layers.push(layer);
    return () => { const i = layers.lastIndexOf(layer); if (i >= 0) layers.splice(i, 1); };
  }, [active]);
}
/** Close the newest open layer; false when there's none. */
export function closeTopLayer() {
  const top = layers[layers.length - 1];
  if (!top) return false;
  top();
  return true;
}

// ---- icons (24px stroke) ----
const paths = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  library: 'M4 4h4v16H4zM10 4h4v16h-4zM16.5 5.2l3.8-1 3.7 14.6-3.8 1z',
  stats: 'M5 20V11M12 20V4M19 20v-6',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  notes: 'M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7',
  back: 'M15 5l-7 7 7 7',
  chevron: 'M9 5l7 7-7 7',
  down: 'M6 9l6 6 6-6',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  pen: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  sun: 'M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  zoomIn: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5M11 8v6M8 11h6',
  zoomOut: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5M8 11h6',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
  download: 'M12 4v12M7 11l5 5 5-5M4 20h16',
  book: 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 21V5M19 19v2H6',
  paper: 'M7 3h7l5 5v13H7zM14 3v5h5M10 12h6M10 15h6M10 18h4',
  news: 'M4 5h13v14a2 2 0 0 0 2 2H6a2 2 0 0 1-2-2zM17 9h3v10a2 2 0 0 1-2 2M7 9h7M7 13h7M7 17h4',
  close: 'M6 6l12 12M18 6 6 18',
  edit: 'M4 20h4L19 9l-4-4L4 16z',
  play: 'M8 5v14l11-7z',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  flame: 'M12 3c1 4 5 6 5 11a5 5 0 0 1-10 0c0-3 2-4 2-7 1 1 2 2 3 2 0-2 0-4 0-6z',
  target: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
  list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  heart: 'M12 20s-7-4.4-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.6-9 9-9 9z',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0',
  settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  check: 'M5 12l5 5L20 7',
  calendar: 'M4 6h16v15H4zM4 10h16M8 3v4M16 3v4',
  arrow: 'M7 17 17 7M8 7h9v9',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5',
  tag: 'M3 12V4h8l10 10-8 8zM7.5 7.5h.01',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z',
  lock: 'M6 11h12v10H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  page: 'M6 3h9l4 4v14H6zM14 3v5h5',
  rotate: 'M4 12a8 8 0 0 1 14-5.3M20 4v4h-4M20 12a8 8 0 0 1-14 5.3M4 20v-4h4',
  timer: 'M12 8v5l3 2M9 2h6M12 22a8 8 0 1 0 0-16 8 8 0 0 0 0 16z',
  palette: 'M12 3a9 9 0 0 0 0 18c1 0 1.5-.7 1.5-1.5 0-.4-.2-.8-.4-1.1-.3-.3-.4-.6-.4-1 0-.8.7-1.5 1.5-1.5H16a5 5 0 0 0 5-5c0-4.4-4-8-9-8zM7.5 11.5h.01M10.5 7.5h.01M15 7.5h.01',
};
export function Icon({ name, size = 22, fill = false, stroke = 1.9, ...rest }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor"
      strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      <path d={paths[name]} />
    </svg>
  );
}

// ---- book cover (real thumbnail or generated) ----
const palette = ['#5b7d63', '#3f5f80', '#8a5a44', '#6b4f7d', '#9a7a3a', '#3f7474', '#7a5260', '#4d5a8a'];
export function Cover({ book, width = 96, progress = false, onClick, className = '' }) {
  const pct = book.totalPages ? Math.min(100, Math.round(((book.currentPage || 0) / book.totalPages) * 100)) : 0;
  const color = palette[[...book.id].reduce((a, c) => a + c.charCodeAt(0), 0) % palette.length];
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag className={'cover ' + className} style={{ width }} onClick={onClick} title={onClick ? book.title : undefined} aria-label={onClick ? `Open ${book.title}` : undefined}>
      {book.cover
        ? <img src={book.cover} alt="" loading="lazy" draggable="false" />
        : (
          <div className="cover-gen" style={{ background: `linear-gradient(160deg, ${color}, color-mix(in oklab, ${color} 70%, black))` }}>
            <span className="cover-title" style={titleFit(book.title, width)}>{book.title}</span>
            {book.author && <span className="cover-author">{book.author}</span>}
          </div>
        )}
      {book.favorite && <span className="cover-fav"><Icon name="heart" size={12} fill /></span>}
      {progress && book.status === 'reading' && (
        <span className="cover-progress"><span style={{ width: pct + '%' }} /></span>
      )}
    </Tag>
  );
}

// a long word ("Meditations") gets a smaller size instead of breaking mid-word on a narrow cover
const titleFit = (title, width) => {
  const longest = Math.max(...title.split(/\s+/).map((w) => w.length));
  const fit = (width * 0.75) / (longest * 0.6);
  return fit < 13 ? { fontSize: Math.max(9.5, Math.floor(fit * 2) / 2) + 'px' } : undefined;
};

export function KindDot({ kind }) {
  return <span className="kind-dot" style={{ background: kindOf(kind).color }} />;
}

export function Progress({ value }) {
  return <div className="progress" role="progressbar" aria-valuenow={Math.round(value * 100)} aria-valuemin="0" aria-valuemax="100"><span style={{ width: Math.round(value * 100) + '%' }} /></div>;
}

export function Switch({ checked, onChange, label }) {
  return (
    <label className="switch">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
      <span />
    </label>
  );
}

// ---- bottom sheet / modal ----
/** Slides up when opened and back down when closed (its last content stays while it leaves). */
export function Sheet({ open, onClose, title, children }) {
  const [shown, setShown] = useState(open);
  const last = useRef({ title, children });
  if (open) last.current = { title, children };
  useEffect(() => {
    if (open) { setShown(true); return; }
    const t = setTimeout(() => setShown(false), 200);
    return () => clearTimeout(t);
  }, [open]);
  useBackLayer(open, onClose);
  if (!open && !shown) return null;
  const c = open ? { title, children } : last.current;
  return (
    <div className={'sheet-backdrop' + (open ? '' : ' closing')} onClick={open ? onClose : undefined}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={c.title} inert={!open}>
        <div className="sheet-handle" />
        {c.title && <h2 className="sheet-title">{c.title}</h2>}
        {c.children}
      </div>
    </div>
  );
}

// ---- toast ----
let toastFn = null;
/** A short message; `action` adds a button to it, e.g. { label: 'Undo', run }. */
export const toast = (msg, action) => toastFn?.(msg, action);
export function Toaster() {
  const [t, setT] = useState(null); // { msg, action, id }
  useEffect(() => {
    let timer;
    toastFn = (msg, action) => {
      setT({ msg, action, id: Date.now() });
      clearTimeout(timer);
      timer = setTimeout(() => setT(null), action ? 5000 : 3200);
    };
    return () => { toastFn = null; clearTimeout(timer); };
  }, []);
  if (!t) return null;
  return (
    <div className={'toast' + (t.action ? ' has-action' : '')} role="status" key={t.id}>
      <span>{t.msg}</span>
      {t.action && <button type="button" onClick={() => { setT(null); t.action.run(); }}>{t.action.label}</button>}
    </div>
  );
}

// ---- a screen that crashes shows a way out instead of a blank page ----
export class ErrorBoundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error('screen crashed', error, info?.componentStack); }
  componentDidUpdate(prev) { if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null }); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash">
        <span className="menu-ico"><Icon name="close" /></span>
        <h2>Something went wrong here</h2>
        <p className="muted">Your books and reading data are safe. Try again, or go back home.</p>
        <div className="row gap">
          <button className="btn" onClick={() => { this.setState({ error: null }); location.replace('#/home'); }}>Home</button>
          <button className="btn primary" onClick={() => location.reload()}>Reload</button>
        </div>
        <small className="faint">{String(this.state.error?.message || this.state.error).slice(0, 160)}</small>
      </div>
    );
  }
}

export const fmtDate = (t, opts = { day: 'numeric', month: 'short', year: 'numeric' }) => (t ? new Date(t).toLocaleDateString(undefined, opts) : '—');
export const fmtSize = (b) => (b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.round(b / 1e3) + ' KB');
export const greeting = () => { const h = new Date().getHours(); return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
