import { useState } from 'react';
import { useDB, getAll } from '../db';
import { go } from './ui';
import { NoteCard, NoteSheet, BookmarkRow } from './Notes';

export default function NotesPage() {
  const data = useDB(async () => ({ notes: await getAll('notes'), bookmarks: await getAll('bookmarks'), books: await getAll('books') }));
  const [tab, setTab] = useState('notes');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState(null);
  if (!data) return null;
  const byId = Object.fromEntries(data.books.map((b) => [b.id, b]));
  const open = (bookId, page) => (byId[bookId]?.source === 'pdf' && page ? go(`read/${bookId}?p=${page}`) : go('book/' + bookId));
  const needle = q.toLowerCase();
  const notes = data.notes
    .filter((n) => !needle || [n.text, n.quote, byId[n.bookId]?.title].join(' ').toLowerCase().includes(needle))
    .sort((a, b) => b.createdAt - a.createdAt);
  const bookmarks = data.bookmarks.filter((b) => byId[b.bookId]).sort((a, b) => b.createdAt - a.createdAt);

  return (
    <div className="page">
      <header className="page-head"><h1>Notes</h1></header>
      <div className="tabs">
        <button className={tab === 'notes' ? 'on' : ''} onClick={() => setTab('notes')}>Notes {data.notes.length}</button>
        <button className={tab === 'bookmarks' ? 'on' : ''} onClick={() => setTab('bookmarks')}>Bookmarks {bookmarks.length}</button>
      </div>
      {tab === 'notes' ? (
        <div className="stack">
          {data.notes.length > 3 && <input className="search" placeholder="Search your notes…" value={q} onChange={(e) => setQ(e.target.value)} />}
          {notes.map((n) => <NoteCard key={n.id} note={n} book={byId[n.bookId]} onOpen={() => open(n.bookId, n.page)} onEdit={() => setEdit(n)} />)}
          {!data.notes.length && <p className="muted center">Notes you write while reading show up here.</p>}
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
