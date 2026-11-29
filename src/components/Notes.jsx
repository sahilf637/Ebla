import { useEffect, useState } from 'react';
import { put, del, uid } from '../db';
import { Sheet, Icon, fmtDate, toast } from './ui';

/** Create or edit a note. `note` may be a partial ({bookId, page, quote}) for new notes. */
export function NoteSheet({ note, onClose, totalPages }) {
  const [text, setText] = useState('');
  const [page, setPage] = useState('');
  const [scope, setScope] = useState('page');
  useEffect(() => {
    if (!note) return;
    setText(note.text || '');
    setPage(note.page ? String(note.page) : '');
    setScope(note.page ? 'page' : 'book');
  }, [note]);

  const save = async (e) => {
    e.preventDefault();
    if (!text.trim() && !note.quote) return;
    const p = scope === 'page' ? Math.max(1, Math.min(Number(page) || 1, totalPages || 99999)) : null;
    await put('notes', { id: note.id || uid(), bookId: note.bookId, createdAt: note.createdAt || Date.now(), updatedAt: Date.now(), quote: note.quote || '', text: text.trim(), page: p });
    toast(note.id ? 'Note updated' : 'Note saved');
    onClose();
  };

  return (
    <Sheet open={!!note} onClose={onClose} title={note?.id ? 'Edit note' : 'New note'}>
      {note && (
        <form className="form" onSubmit={save}>
          <div className="seg">
            <button type="button" className={scope === 'page' ? 'on' : ''} onClick={() => setScope('page')}>This page</button>
            <button type="button" className={scope === 'book' ? 'on' : ''} onClick={() => setScope('book')}>Whole book</button>
          </div>
          {scope === 'page' && <label>Page<input type="number" min="1" inputMode="numeric" value={page} onChange={(e) => setPage(e.target.value)} /></label>}
          {note.quote && <blockquote className="quote">{note.quote}</blockquote>}
          <label>Note<textarea autoFocus rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="Your thoughts…" /></label>
          <div className="row gap">
            {note.id && <button type="button" className="btn ghost danger" onClick={async () => { await del('notes', note.id); toast('Note deleted'); onClose(); }}><Icon name="trash" size={18} /></button>}
            <button className="btn primary grow">Save note</button>
          </div>
        </form>
      )}
    </Sheet>
  );
}

export function NoteCard({ note, book, onOpen, onEdit }) {
  return (
    <article className="note-card">
      <header>
        <button className="note-where" onClick={onOpen} disabled={!onOpen}>
          {book && <b className="clamp1">{book.title}</b>}
          <span className="pill">{note.page ? `p. ${note.page}` : 'Book note'}</span>
        </button>
        <span className="muted small">{fmtDate(note.createdAt)}</span>
        {onEdit && <button className="icon-btn sm" onClick={onEdit} aria-label="Edit note"><Icon name="edit" size={16} /></button>}
      </header>
      {note.quote && <blockquote className="quote">{note.quote}</blockquote>}
      {note.text && <p className="note-text">{note.text}</p>}
    </article>
  );
}

export function BookmarkRow({ bm, onOpen, book }) {
  return (
    <div className="bm-row">
      <button className="bm-main" onClick={onOpen}>
        <Icon name="bookmark" size={16} fill />
        <span>{book ? <b>{book.title} · </b> : null}Page {bm.page}</span>
        {bm.label && <span className="muted clamp1">{bm.label}</span>}
      </button>
      <span className="muted small">{fmtDate(bm.createdAt)}</span>
      <button className="icon-btn sm" onClick={() => del('bookmarks', bm.id)} aria-label="Remove bookmark"><Icon name="close" size={16} /></button>
    </div>
  );
}
