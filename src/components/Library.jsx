import { useLayoutEffect, useRef, useState } from 'react';
import { useDB, getAll, getSettings, STATUSES, statusLabel, progressOf, updateBook, deleteBook } from '../db';
import { Cover, Icon, Progress, go, back, fmtDate, toast } from './ui';
import { Bookcase } from './Bookcase';
import { NOOK_URL } from '../theme';

const SORTS = {
  recent: { label: 'Recently read', fn: (a, b) => (b.lastOpenedAt || b.addedAt) - (a.lastOpenedAt || a.addedAt) },
  added: { label: 'Date added', fn: (a, b) => b.addedAt - a.addedAt },
  title: { label: 'Title', fn: (a, b) => a.title.localeCompare(b.title) },
  progress: { label: 'Progress', fn: (a, b) => progressOf(b) - progressOf(a) },
};
const remember = (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* ignore */ } };
const recall = (k, d) => { try { return sessionStorage.getItem(k) || d; } catch { return d; } };
const openItem = (b) => go('book/' + b.id);

export default function Library({ room, onAdd }) {
  const data = useDB(async () => ({ books: await getAll('books'), settings: await getSettings() }));
  if (!data) return <div className="page" />;
  const { books, settings } = data;
  const counts = { books: 0, papers: 0, news: 0 };
  for (const b of books) counts[{ book: 'books', paper: 'papers', news: 'news' }[b.kind]]++;
  const newsPubs = new Set(books.filter((b) => b.kind === 'news').map((b) => b.publication || b.title)).size;
  const n = (c, one, many) => `${c} ${c === 1 ? one : many}`;
  const rooms = [
    { id: 'books', label: 'Books', icon: 'book', sub: n(counts.books, 'book', 'books') },
    { id: 'papers', label: 'Papers', icon: 'paper', sub: n(counts.papers, 'paper', 'papers') },
    { id: 'news', label: 'News', icon: 'news', sub: n(newsPubs, 'title', 'titles') },
  ];

  return (
    <div className="page">
      <header className="page-head">
        <h1>Library</h1>
        <button className="icon-btn" onClick={() => onAdd({ books: 'book', papers: 'paper', news: 'news' }[room])} aria-label="Add"><Icon name="plus" size={20} /></button>
      </header>
      <div className="rooms" role="tablist">
        {rooms.map((r) => (
          <button key={r.id} role="tab" aria-selected={room === r.id} className={'room' + (room === r.id ? ' on' : '')} onClick={() => location.replace('#/library/' + r.id)}>
            <span className="room-ico"><Icon name={r.icon} size={18} /></span>
            <span><b>{r.label}</b><small>{r.sub}</small></span>
          </button>
        ))}
      </div>
      <div key={room} className="room-body">
        {room === 'papers' ? <PapersRoom books={books.filter((b) => b.kind === 'paper')} onAdd={() => onAdd('paper')} />
          : room === 'news' ? <NewsRoom books={books.filter((b) => b.kind === 'news')} settings={settings} onAdd={() => onAdd('news')} />
            : <BooksRoom books={books.filter((b) => b.kind === 'book')} onAdd={() => onAdd('book')} />}
      </div>
    </div>
  );
}

// ---------------- Books: a wooden bookcase ----------------
function BooksRoom({ books, onAdd }) {
  const [filter, setFilterS] = useState(() => recall('lib-books-filter', 'all'));
  const [sort, setSortS] = useState(() => recall('lib-books-sort', 'recent'));
  const setFilter = (v) => { setFilterS(v); remember('lib-books-filter', v); };
  const setSort = (v) => { setSortS(v); remember('lib-books-sort', v); };
  if (!books.length) return <EmptyRoom text="No books yet. Add a book PDF, or a physical book to track by hand." onAdd={onAdd} label="Add a book" />;

  const chips = [{ id: 'all', label: 'All', n: books.length }, ...STATUSES.map((s) => ({ ...s, n: books.filter((b) => b.status === s.id).length })), { id: 'fav', label: '♥ Favorites', n: books.filter((b) => b.favorite).length }];
  const list = (filter === 'fav' ? books.filter((b) => b.favorite) : books.filter((b) => b.status === filter)).sort(SORTS[sort].fn);

  return (
    <>
      <div className="chips">
        {chips.map((c) => <button key={c.id} className={'chip' + (filter === c.id ? ' on' : '')} onClick={() => setFilter(c.id)}>{c.label} <span className="n">{c.n}</span></button>)}
      </div>
      {filter === 'all' ? (
        <Bookcase
          onOpen={openItem}
          rows={STATUSES.filter((s) => books.some((b) => b.status === s.id)).map((s) => ({
            id: s.id, label: s.label, onMore: () => setFilter(s.id),
            books: books.filter((b) => b.status === s.id).sort(SORTS.recent.fn),
          }))}
        />
      ) : (
        <>
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 14, gap: 10 }}>
            <small className="muted">{list.length} {list.length === 1 ? 'book' : 'books'}</small>
            <select className="select" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
              {Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </div>
          {list.length ? <FullBookcase books={list} /> : <p className="empty-note">Nothing on this shelf yet.</p>}
        </>
      )}
    </>
  );
}

/** Every book face-out, as many shelves as needed. */
function FullBookcase({ books }) {
  const ref = useRef();
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  const coverW = width < 520 ? 84 : 100, gap = 12;
  const inner = Math.max(0, width - (width < 520 ? 44 : 64)); // minus side posts + padding
  const perRow = Math.max(1, Math.floor((inner + gap) / (coverW + gap)));
  const rows = [];
  for (let i = 0; i < books.length; i += perRow) rows.push(books.slice(i, i + perRow));
  return (
    <div ref={ref} className="bookcase">
      <div className="bc-crown" />
      <div className="bc-body">
        {width > 0 && rows.map((row, r) => (
          <section key={r} className="bc-row tight">
            <div className="bc-books" style={{ minHeight: coverW * 1.5 + 8 }}>
              {row.map((b, i) => <div key={b.id} className="bc-cover anim-drop" style={{ '--i': Math.min(i + r, 12) }}><Cover book={b} width={coverW} progress onClick={() => openItem(b)} /></div>)}
            </div>
            <div className="bc-plank" />
          </section>
        ))}
      </div>
      <div className="bc-base" />
    </div>
  );
}

// ---------------- Papers: pinned to a cork board ----------------
function PapersRoom({ books, onAdd }) {
  const [status, setStatusS] = useState(() => recall('lib-papers-status', 'all'));
  const [tag, setTag] = useState(null);
  const [sort, setSortS] = useState(() => recall('lib-papers-sort', 'recent'));
  const [q, setQ] = useState('');
  const setStatus = (v) => { setStatusS(v); remember('lib-papers-status', v); };
  const setSort = (v) => { setSortS(v); remember('lib-papers-sort', v); };
  if (!books.length) return <EmptyRoom text="No research papers yet. PDFs with an abstract are filed here automatically." onAdd={onAdd} label="Add a paper" />;

  const tags = [...new Set(books.flatMap((b) => b.tags || []))].sort();
  const needle = q.trim().toLowerCase();
  const list = books
    .filter((b) => status === 'all' || b.status === status)
    .filter((b) => !tag || (b.tags || []).includes(tag))
    .filter((b) => !needle || `${b.title} ${b.author} ${(b.tags || []).join(' ')}`.toLowerCase().includes(needle))
    .sort(SORTS[sort].fn);

  return (
    <>
      {books.length > 5 && <input className="search" type="search" placeholder="Filter by title, author or tag" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 12 }} />}
      <div className="chips">
        {[{ id: 'all', label: 'All' }, ...STATUSES].map((s) => (
          <button key={s.id} className={'chip' + (status === s.id ? ' on' : '')} onClick={() => setStatus(s.id)}>
            {s.label} <span className="n">{s.id === 'all' ? books.length : books.filter((b) => b.status === s.id).length}</span>
          </button>
        ))}
      </div>
      <div className="row gap" style={{ marginBottom: 14 }}>
        <div className="tag-scroll grow">
          {tags.map((t) => <button key={t} className={'tag' + (tag === t ? ' on' : '')} onClick={() => setTag(tag === t ? null : t)}>#{t}</button>)}
          {!tags.length && <small className="faint">Add tags to a paper to group it</small>}
        </div>
        <select className="select" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
          {Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
      </div>
      <div className="corkboard">
        <div className="board-sign sign-papers" role="img" aria-label="Papers" />
        <div className="cork-list">
          {list.map((b, i) => (
            <button key={b.id} className="index-card anim-rise" style={{ '--i': Math.min(i, 12), '--tilt': `${((i * 37) % 7 - 3) * 0.25}deg` }} onClick={() => openItem(b)}>
              <span className="pin" aria-hidden="true" />
              <Cover book={b} width={52} />
              <div className="paper-main">
                <b className="clamp2">{b.title}</b>
                <span className="muted clamp1">{[b.author, b.totalPages && `${b.totalPages} pages`, statusLabel(b.status)].filter(Boolean).join(' · ')}</span>
                {(b.tags || []).length > 0 && <div className="tags">{b.tags.map((t) => <span key={t} className="tag">#{t}</span>)}</div>}
                {b.status === 'reading' && <Progress value={progressOf(b)} />}
              </div>
              {b.favorite && <Icon name="heart" size={16} fill />}
            </button>
          ))}
          {!list.length && <p className="empty-note" style={{ color: '#fff' }}>No papers match.</p>}
        </div>
      </div>
    </>
  );
}

// ---------------- Newsstand: a kiosk, one stack per publication ----------------
/** Group news issues by publication, newest issue first; publications with unread issues first. */
export function groupNews(books) {
  const pubs = new Map();
  for (const b of books.filter((x) => x.kind === 'news')) {
    const k = b.publication || b.title;
    if (!pubs.has(k)) pubs.set(k, []);
    pubs.get(k).push(b);
  }
  return [...pubs.entries()].map(([name, issues]) => {
    issues.sort((a, b) => (b.issueDate || 0) - (a.issueDate || 0));
    return { name, issues, latest: issues[0], unread: issues.filter((i) => i.status !== 'finished').length };
  }).sort((a, b) => (b.unread > 0) - (a.unread > 0) || (b.latest.issueDate || 0) - (a.latest.issueDate || 0));
}

export function Kiosk({ cards, compact = false }) {
  return (
    <div className={'kiosk' + (compact ? ' compact' : '')}>
      {!compact && <div className="kiosk-top"><div className="board-sign sign-news" role="img" aria-label="News" /></div>}
      <div className="awning" />
      <div className="kiosk-wall">
        {cards.map((c, i) => (
          <button key={c.name} className="news-slot anim-rise" style={{ '--i': Math.min(i, 10) }} onClick={() => go('pub/' + encodeURIComponent(c.name))}>
            <div className="stack-covers">
              {c.issues.slice(0, 3).reverse().map((iss) => <Cover key={iss.id} book={iss} />)}
              {c.unread > 0 && <span className="news-badge">{c.unread > 99 ? '99+' : c.unread}</span>}
            </div>
            <div className="news-ledge" />
            <div className="news-tag">
              <b className="clamp1">{c.name}</b>
              <small>{c.issues.length} issue{c.issues.length > 1 ? 's' : ''} · {fmtDate(c.latest.issueDate, { day: 'numeric', month: 'short' })}</small>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

function NewsRoom({ books, onAdd }) {
  if (!books.length) return <EmptyRoom text="No newspapers yet. Each publication gets its own stack on the newsstand, so daily issues never crowd your books." onAdd={onAdd} label="Add an issue" />;
  return <Kiosk cards={groupNews(books)} />;
}

function EmptyRoom({ text, onAdd, label }) {
  return (
    <div className="card empty anim-rise">
      <img className="pixel nook" src={NOOK_URL} alt="" />
      <p>{text}</p>
      <button className="btn primary" onClick={onAdd}><Icon name="upload" size={18} /> {label}</button>
    </div>
  );
}

// ---------------- One publication's issues ----------------
function IssueRow({ b, i }) {
  const d = new Date(b.issueDate || b.addedAt);
  return (
    <div className={'issue-row anim-rise' + (b.status === 'finished' ? ' done' : '')} style={{ '--i': Math.min(i, 10) }}>
      <button className="issue-main" onClick={() => go(b.source === 'pdf' ? 'read/' + b.id : 'book/' + b.id)}>
        <div className="issue-date"><b>{d.getDate()}</b><small>{d.toLocaleDateString(undefined, { month: 'short' })}</small></div>
        <Cover book={b} width={44} />
        <div className="grow stack" style={{ gap: 3 }}>
          <b className="clamp1">{d.toLocaleDateString(undefined, { weekday: 'long' })}{d.getFullYear() !== new Date().getFullYear() ? ` · ${d.getFullYear()}` : ''}</b>
          <span className="muted small">{b.totalPages ? `${b.totalPages} pages` : ''}</span>
          {b.status === 'reading' && <Progress value={progressOf(b)} />}
        </div>
        <span className="state-pill">{b.status === 'finished' ? <Icon name="check" size={18} /> : b.status === 'reading' ? `${Math.round(progressOf(b) * 100)}%` : <span className="unread">New</span>}</span>
      </button>
      <button className="icon-btn sm plain" aria-label="Issue details" onClick={() => go('book/' + b.id)}><Icon name="chevron" size={16} /></button>
    </div>
  );
}

export function PublicationPage({ name, onAdd }) {
  const data = useDB(async () => ({ books: await getAll('books'), settings: await getSettings() }));
  const [showOlder, setShowOlder] = useState(false);
  if (!data) return <div className="page" />;
  const issues = data.books.filter((b) => b.kind === 'news' && (b.publication || b.title) === name).sort((a, b) => (b.issueDate || 0) - (a.issueDate || 0));
  const olderDays = data.settings.newsOlderDays || 7;
  const cutoff = Date.now() - olderDays * 86400000;
  const recent = issues.filter((i) => (i.issueDate || i.addedAt) >= cutoff);
  const older = issues.filter((i) => (i.issueDate || i.addedAt) < cutoff);
  const unread = issues.filter((i) => i.status !== 'finished');

  // older issues grouped by month
  const months = [];
  for (const b of older) {
    const d = new Date(b.issueDate || b.addedAt);
    const label = d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    if (months.at(-1)?.label !== label) months.push({ label, items: [] });
    months.at(-1).items.push(b);
  }

  const markAllRead = async () => {
    for (const i of unread.slice(1)) await updateBook(i.id, { status: 'finished' }, true);
    await updateBook(unread[0].id, { status: 'finished' });
    toast('All issues marked as read');
  };
  const cleanUp = async () => {
    const old = older.filter((i) => i.status === 'finished');
    if (!old.length) return toast(`No read issues older than ${olderDays} days`);
    if (!confirm(`Permanently delete ${old.length} read issue(s) older than ${olderDays} days, with their notes and reading history? Your stats will no longer include them. This cannot be undone.`)) return;
    for (const i of old) await deleteBook(i.id);
    toast(`Deleted ${old.length} old issue(s)`);
  };

  return (
    <div className="page">
      <header className="page-head sub">
        <button className="icon-btn" onClick={() => back('library/news')} aria-label="Back"><Icon name="back" /></button>
        <h1 className="clamp1">{name}</h1>
        <button className="icon-btn" onClick={() => onAdd('news')} aria-label="Add issue"><Icon name="plus" size={20} /></button>
      </header>
      <div className="row gap wrap" style={{ marginBottom: 6 }}>
        <span className="kind-badge" style={{ background: 'var(--k-news)', color: '#fff' }}>{issues.length} issue{issues.length === 1 ? '' : 's'}</span>
        <span className="muted small">{unread.length} unread</span>
        <span className="grow" />
        {unread.length > 0 && <button className="btn sm" onClick={markAllRead}><Icon name="check" size={16} /> Mark all read</button>}
      </div>
      {recent.length > 0 && <><div className="group-label">Last {olderDays} days</div><div className="list">{recent.map((b, i) => <IssueRow key={b.id} b={b} i={i} />)}</div></>}
      {older.length > 0 && (
        <>
          <div className="group-label row" style={{ justifyContent: 'space-between' }}>
            <span>Older · {older.length}</span>
            <button className="link small" onClick={cleanUp} style={{ textTransform: 'none', letterSpacing: 0 }}>Delete read issues</button>
          </div>
          {showOlder || older.length <= 10 ? months.map((m) => (
            <div key={m.label}>
              <div className="month-label">{m.label}</div>
              <div className="list">{m.items.map((b, i) => <IssueRow key={b.id} b={b} i={i} />)}</div>
            </div>
          )) : <button className="btn block" onClick={() => setShowOlder(true)}>Show {older.length} older issues</button>}
        </>
      )}
      {!issues.length && <p className="empty-note">No issues left for this publication.</p>}
    </div>
  );
}
