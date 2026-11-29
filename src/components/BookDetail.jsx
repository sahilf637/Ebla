import { useEffect, useState } from 'react';
import { useDB, get, getAll, getByBook, getSettings, updateBook, deleteBook, del, STATUSES, kindOf, progressOf } from '../db';
import { sessionPages, fmtDuration, itemSpeed, finishEstimate, sessionSlices, dayKey } from '../stats';
import { logManualProgress } from '../tracker';
import { Cover, Icon, Sheet, Progress, go, back, fmtDate, fmtSize, toast } from './ui';
import { NoteSheet, NoteCard, BookmarkRow } from './Notes';
import { TypePick } from './AddBook';

const toDateInput = (t) => { const d = new Date(t || Date.now()); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export default function BookDetail({ bookId }) {
  const data = useDB(async () => ({
    book: await get('books', bookId),
    sessions: (await getByBook('sessions', bookId)).sort((a, b) => b.start - a.start),
    notes: (await getByBook('notes', bookId)).sort((a, b) => (a.page ?? 0) - (b.page ?? 0)),
    bookmarks: (await getByBook('bookmarks', bookId)).sort((a, b) => a.page - b.page),
    settings: await getSettings(),
    allSessions: await getAll('sessions'),
  }), [bookId]);
  const [tab, setTab] = useState('notes');
  const [noteDraft, setNoteDraft] = useState(null);
  const [editing, setEditing] = useState(false);
  const [logging, setLogging] = useState(false);

  if (!data) return null;
  const { book, sessions, notes, bookmarks, settings, allSessions } = data;
  if (!book) return <div className="page"><p className="empty-note">This item is no longer in your library.</p><button className="btn" onClick={() => go('library')}>Go to library</button></div>;

  const kind = kindOf(book.kind);
  const minMs = settings.minPageSeconds * 1000;
  const totalMs = sessions.reduce((a, s) => a + (s.activeMs || 0), 0);
  const pph = itemSpeed(book.id, sessions, minMs);
  // your overall PDF speed, used to estimate time left before this item has enough data of its own
  const allPdf = allSessions.filter((s) => !s.manual);
  const allMs = allPdf.reduce((a, s) => a + (s.activeMs || 0), 0);
  const overallPph = allMs > 10 * 60000 ? allPdf.reduce((a, s) => a + sessionPages(s, minMs), 0) / (allMs / 3600000) : null;
  const est = book.status !== 'finished' ? finishEstimate(book, sessions, minMs, overallPph || 30) : null;
  const daysRead = new Set(sessions.flatMap((s) => sessionSlices(s).map((sl) => sl.day))).size;
  const today = dayKey(Date.now());
  const removeSession = async (s) => {
    if (!confirm(`Delete this ${fmtDuration(s.activeMs)} session from ${new Date(s.start).toLocaleDateString()}? It will no longer count in your stats.`)) return;
    await del('sessions', s.id);
    toast('Session deleted');
  };
  const pct = Math.round(progressOf(book) * 100);
  const open = (page) => go(`read/${book.id}${page ? '?p=' + page : ''}`);
  const backTo = book.kind === 'news' ? 'pub/' + encodeURIComponent(book.publication || book.title) : 'library/' + { book: 'books', paper: 'papers' }[book.kind];

  return (
    <div className="page">
      <header className="page-head sub">
        <button className="icon-btn" onClick={() => back(backTo)} aria-label="Back"><Icon name="back" /></button>
        <span className="grow" />
        <button className={'icon-btn' + (book.favorite ? ' on' : '')} onClick={() => updateBook(book.id, { favorite: !book.favorite })} aria-label={book.favorite ? 'Remove from favorites' : 'Add to favorites'} aria-pressed={!!book.favorite}>
          <Icon name="heart" size={20} fill={!!book.favorite} />
        </button>
        <button className="icon-btn" onClick={() => setEditing(true)} aria-label="Edit details"><Icon name="edit" size={20} /></button>
      </header>

      <div className="detail-hero">
        <Cover book={book} width={128} onClick={book.source === 'pdf' ? () => open() : undefined} />
        <div className="detail-info">
          <span><span className="kind-badge" style={{ background: kind.color, color: '#fff' }}><Icon name={kind.icon} size={13} /> {kind.label}</span></span>
          <h1 className="detail-title" title={book.title}>{book.title}</h1>
          {book.author && <p className="muted">{book.author}</p>}
          {book.kind === 'news' && <p className="muted small">{fmtDate(book.issueDate, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>}
          {(book.tags || []).length > 0 && <div className="tags">{book.tags.map((t) => <span key={t} className="tag">#{t}</span>)}</div>}
          <p className="muted small">{book.totalPages ? `${book.totalPages} pages` : 'Pages unknown'}{book.source === 'pdf' && ` · PDF · ${fmtSize(book.fileSize || 0)}`}</p>
          {book.totalPages > 0 && (
            <div className="detail-progress">
              <Progress value={progressOf(book)} />
              <span>{pct}% · page {book.currentPage || 0} of {book.totalPages}</span>
            </div>
          )}
        </div>
      </div>

      <div className="action-row">
        {book.source === 'pdf'
          ? <button className="btn primary" onClick={() => open()}><Icon name="play" size={16} fill stroke={0} /> {book.maxPage > 1 ? `Continue · p. ${book.currentPage}` : 'Start reading'}</button>
          : <button className="btn primary" onClick={() => setLogging(true)}><Icon name="pen" size={16} /> Log progress</button>}
        <button className="btn" onClick={() => setNoteDraft({ bookId: book.id, page: book.source === 'pdf' ? book.currentPage : null })}><Icon name="notes" size={18} /> Note</button>
      </div>

      <div className="chips" role="radiogroup" aria-label="Shelf">
        {STATUSES.map((s) => (
          <button key={s.id} role="radio" aria-checked={book.status === s.id} className={'chip' + (book.status === s.id ? ' on' : '')}
            onClick={() => { updateBook(book.id, { status: s.id }); toast(`Moved to ${s.label}`); }}>
            {book.status === s.id && <Icon name="check" size={15} stroke={2.6} />} {s.label}
          </button>
        ))}
      </div>

      <div className="tiles">
        <div className="tile"><small><Icon name="clock" size={14} /> Time read</small><b>{fmtDuration(totalMs)}</b><em>{sessions.length} sessions · {daysRead} days</em></div>
        <div className="tile"><small><Icon name="flame" size={14} /> Speed</small><b>{pph ? Math.round(pph) : '—'}<em> pages/h</em></b><em>{pph ? 'on this item' : 'after 5 min of reading'}</em></div>
        {book.status !== 'finished' && <div className="tile"><small><Icon name="target" size={14} /> Time left</small><b>{est ? fmtDuration(est.leftMs) : '—'}</b><em>{est ? (pph ? 'at your pace here' : overallPph ? 'at your usual pace' : 'at ~30 pages/h') : 'page count unknown'}</em></div>}
        {book.status !== 'finished' && <div className="tile"><small><Icon name="calendar" size={14} /> Finish by</small><b>{est?.date ? (dayKey(est.date) === today ? 'Today' : new Date(est.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })) : '—'}</b><em>{est?.date ? `reading ~${fmtDuration(est.perDay)} a day` : 'read it a few days to estimate'}</em></div>}
        {book.status === 'finished' && book.startedAt && book.finishedAt && <div className="tile"><small><Icon name="calendar" size={14} /> Took</small><b>{Math.max(1, Math.round((book.finishedAt - book.startedAt) / 86400000))}<em> days</em></b><em>start → finish</em></div>}
      </div>

      <div className="tabs">
        {[['notes', `Notes · ${notes.length}`], ['bookmarks', `Bookmarks · ${bookmarks.length}`], ['sessions', 'History'], ['info', 'Info']].map(([id, l]) => (
          <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{l}</button>
        ))}
      </div>

      {tab === 'notes' && (
        <div className="stack">
          {notes.map((n) => <NoteCard key={n.id} note={n} onOpen={n.page && book.source === 'pdf' ? () => open(n.page) : null} onEdit={() => setNoteDraft(n)} />)}
          {!notes.length && <p className="empty-note">No notes yet. Select text while reading, or tap “Note”.</p>}
        </div>
      )}
      {tab === 'bookmarks' && (
        <div className="stack">
          {bookmarks.map((bm) => <BookmarkRow key={bm.id} bm={bm} onOpen={() => open(bm.page)} />)}
          {!bookmarks.length && <p className="empty-note">No bookmarks. Tap the bookmark icon while reading.</p>}
        </div>
      )}
      {tab === 'sessions' && (
        <div className="stack">
          {sessions.map((s) => (
            <div key={s.id} className="session-row">
              <div>
                <b>{new Date(s.start).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</b>
                <small className="muted"> {new Date(s.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}{s.manual ? ' · logged' : ''}</small>
              </div>
              <span>{fmtDuration(s.activeMs)}</span>
              <span>{sessionPages(s, minMs)} pages</span>
              <span className="muted small">p. {s.startPage}→{s.endPage}</span>
              <button className="icon-btn sm" onClick={() => removeSession(s)} aria-label="Delete this session" title="Delete session"><Icon name="trash" size={15} /></button>
            </div>
          ))}
          {!sessions.length && <p className="empty-note">No reading sessions yet.</p>}
        </div>
      )}
      {tab === 'info' && (
        <dl className="info">
          <dt>Added</dt><dd>{fmtDate(book.addedAt)}</dd>
          <dt>Started</dt><dd>{fmtDate(book.startedAt)}</dd>
          <dt>Finished</dt><dd>{fmtDate(book.finishedAt)}</dd>
          <dt>Last opened</dt><dd>{fmtDate(book.lastOpenedAt)}</dd>
          {book.fileName && <><dt>File</dt><dd className="clamp1">{book.fileName}</dd></>}
          <dt>Furthest page</dt><dd>{book.maxPage || 0}</dd>
        </dl>
      )}

      <NoteSheet note={noteDraft} totalPages={book.totalPages} onClose={() => setNoteDraft(null)} />
      <EditSheet open={editing} book={book} onClose={() => setEditing(false)} />
      <LogSheet open={logging} book={book} onClose={() => setLogging(false)} />
    </div>
  );
}

function EditSheet({ open, book, onClose }) {
  const [f, setF] = useState(null);
  useEffect(() => {
    if (open) setF({ title: book.title, author: book.author || '', totalPages: book.totalPages || '', kind: book.kind, tags: (book.tags || []).join(', '), publication: book.publication || '', issueDate: toDateInput(book.issueDate || book.addedAt) });
  }, [open]); // eslint-disable-line
  const close = () => { setF(null); onClose(); };
  const save = async (e) => {
    e.preventDefault();
    const [y, m, d] = f.issueDate.split('-').map(Number);
    await updateBook(book.id, {
      title: f.title.trim() || book.title, author: f.author.trim(), kind: f.kind,
      totalPages: book.source === 'pdf' ? book.totalPages : Number(f.totalPages) || 0,
      tags: f.tags.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean),
      publication: f.kind === 'news' ? (f.publication.trim() || f.title.trim()) : book.publication,
      issueDate: f.kind === 'news' ? new Date(y, m - 1, d).getTime() : book.issueDate,
    });
    close();
    toast('Saved');
  };
  return (
    <Sheet open={open && !!f} onClose={close} title="Edit details">
      {f && (
        <form className="form" onSubmit={save}>
          <TypePick value={f.kind} onChange={(kind) => setF({ ...f, kind })} />
          <label>Title<input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
          {f.kind !== 'news' && <label>{f.kind === 'paper' ? 'Authors' : 'Author'}<input value={f.author} onChange={(e) => setF({ ...f, author: e.target.value })} /></label>}
          {f.kind === 'news' && <>
            <label>Publication<input value={f.publication} onChange={(e) => setF({ ...f, publication: e.target.value })} placeholder="e.g. The Hindu" /></label>
            <label>Issue date<input type="date" value={f.issueDate} onChange={(e) => e.target.value && setF({ ...f, issueDate: e.target.value })} /></label>
          </>}
          {f.kind === 'paper' && <label>Tags (comma separated)<input value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} placeholder="e.g. ml, thesis" /></label>}
          {book.source !== 'pdf' && <label>Total pages<input type="number" value={f.totalPages} onChange={(e) => setF({ ...f, totalPages: e.target.value })} /></label>}
          <button className="btn primary block">Save</button>
          <button type="button" className="btn ghost danger" onClick={async () => {
            if (!confirm(`Permanently delete “${book.title}” with its PDF, notes, bookmarks and reading history? This cannot be undone.`)) return;
            await deleteBook(book.id); close(); go('library'); toast('Deleted');
          }}><Icon name="trash" size={18} /> Delete</button>
        </form>
      )}
    </Sheet>
  );
}

function LogSheet({ open, book, onClose }) {
  const [page, setPage] = useState('');
  const [mins, setMins] = useState('');
  return (
    <Sheet open={open} onClose={onClose} title="Log progress">
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        const p = Math.min(Number(page) || 0, book.totalPages || Infinity);
        await logManualProgress(book, p, Number(mins) || 0);
        if (book.totalPages && p >= book.totalPages) await updateBook(book.id, { status: 'finished' });
        setPage(''); setMins(''); onClose(); toast('Progress logged');
      }}>
        <label>I’m now on page<input autoFocus type="number" min="0" inputMode="numeric" value={page} onChange={(e) => setPage(e.target.value)} placeholder={String(book.currentPage || 0)} required /></label>
        <label>Minutes read (optional)<input type="number" min="0" inputMode="numeric" value={mins} onChange={(e) => setMins(e.target.value)} /></label>
        <button className="btn primary block">Save</button>
      </form>
    </Sheet>
  );
}
