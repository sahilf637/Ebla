import { useState } from 'react';
import { useDB, getAll } from '../db';
import { go } from './ui';
import { NoteCard, NoteSheet, BookmarkRow } from './Notes';

export default function NotesPage() {
  const data = useDB(async () => ({ notes: await getAll('notes'), bookmarks: await getAll('bookmarks'), books: await getAll('books') }));
  const [tab, setTab] = useState('notes');
  const [kind, setKind] = useState('all'); // all | highlight | note | word
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState(null);
  if (!data) return null;
  const byId = Object.fromEntries(data.books.map((b) => [b.id, b]));
  const open = (bookId, page, hl) => (byId[bookId]?.source === 'pdf' && page ? go(`read/${bookId}?p=${page}${hl ? '&hl=' + hl : ''}`) : go('book/' + bookId));
  const kindOf = (n) => (n.type === 'highlight' || n.type === 'word' ? n.type : 'note');
  const counts = data.notes.reduce((a, n) => ({ ...a, [kindOf(n)]: (a[kindOf(n)] || 0) + 1 }), {});
  const needle = q.toLowerCase();
  const notes = data.notes
    .filter((n) => kind === 'all' || kindOf(n) === kind)
    .filter((n) => !needle || [n.text, n.quote, n.word, n.def, byId[n.bookId]?.title].join(' ').toLowerCase().includes(needle))
    .sort((a, b) => b.createdAt - a.createdAt);
  const bookmarks = data.bookmarks.filter((b) => byId[b.bookId]).sort((a, b) => b.createdAt - a.createdAt);

  return (
    <div className="page">
      <header className="page-head"><h1>Notes</h1></header>
      <div className="tabs">
        <button className={tab === 'notes' ? 'on' : ''} onClick={() => setTab('notes')}>Saved {data.notes.length}</button>
        <button className={tab === 'bookmarks' ? 'on' : ''} onClick={() => setTab('bookmarks')}>Bookmarks {bookmarks.length}</button>
      </div>
      {tab === 'notes' ? (
        <div className="stack">
          {data.notes.length > 0 && (
            <div className="chips" role="radiogroup" aria-label="Show">
              {[['all', 'All', data.notes.length], ['highlight', 'Highlights', counts.highlight], ['note', 'Notes', counts.note], ['word', 'Words', counts.word]].map(([id, l, c]) => (
                <button key={id} role="radio" aria-checked={kind === id} className={'chip sm' + (kind === id ? ' on' : '')} onClick={() => setKind(id)}>{l} <span className="n">{c || 0}</span></button>
              ))}
            </div>
          )}
          {data.notes.length > 3 && <input className="search" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />}
          {notes.map((n) => <NoteCard key={n.id} note={n} book={byId[n.bookId]} onOpen={() => open(n.bookId, n.page, n.type === 'highlight' && n.id)} onEdit={n.type === 'word' ? null : () => setEdit(n)} />)}
          {!data.notes.length && <p className="muted center">Highlights, notes and words you save while reading show up here.</p>}
          {data.notes.length > 0 && !notes.length && <p className="muted center">Nothing here yet.</p>}
        </div>
      ) : (
        <div className="stack">
          {bookmarks.map((bm) => <BookmarkRow key={bm.id} bm={bm} book={byId[bm.bookId]} onOpen={() => open(bm.bookId, bm.page)} />)}
          {!bookmarks.length && <p className="muted center">No bookmarks yet.</p>}
        </div>
      )}
      <NoteSheet note={edit} totalPages={byId[edit?.bookId]?.totalPages} onClose={() => setEdit(null)} />
    </div>
  );
}
