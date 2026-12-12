import { useEffect, useState } from 'react';
import { put, del, uid } from '../db';
import { Sheet, Icon, fmtDate, toast } from './ui';
import { hlColor } from '../highlights';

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
    // a highlight keeps its page (its colour boxes are drawn there)
    const keepPage = note.type === 'highlight';
    const p = keepPage ? note.page : scope === 'page' ? Math.max(1, Math.min(Number(page) || 1, totalPages || 99999)) : null;
    await put('notes', { ...note, id: note.id || uid(), bookId: note.bookId, createdAt: note.createdAt || Date.now(), updatedAt: Date.now(), quote: note.quote || '', text: text.trim(), page: p });
    toast(note.id ? (note.type === 'highlight' && !note.text ? 'Note added' : 'Note updated') : 'Note saved');
    onClose();
  };

  return (
    <Sheet open={!!note} onClose={onClose} title={note?.type === 'highlight' ? 'Highlight note' : note?.id ? 'Edit note' : 'New note'}>
      {note && (
        <form className="form" onSubmit={save}>
          {note.type !== 'highlight' && <div className="seg">
            <button type="button" className={scope === 'page' ? 'on' : ''} onClick={() => setScope('page')}>This page</button>
            <button type="button" className={scope === 'book' ? 'on' : ''} onClick={() => setScope('book')}>Whole book</button>
          </div>}
          {scope === 'page' && note.type !== 'highlight' && <label>Page<input type="number" min="1" inputMode="numeric" value={page} onChange={(e) => setPage(e.target.value)} /></label>}
          {note.quote && <blockquote className="quote" style={note.type === 'highlight' ? { '--hl': hlColor(note.color).dot } : undefined}>{note.quote}</blockquote>}
          <label>Note<textarea autoFocus rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="Your thoughts…" /></label>
          <div className="row gap">
            {note.id && <button type="button" className="btn ghost danger" onClick={async () => { await del('notes', note.id); onClose(); toast(note.type === 'highlight' ? 'Highlight removed' : 'Note deleted', { label: 'Undo', run: () => put('notes', note) }); }} aria-label={note.type === 'highlight' ? 'Remove highlight' : 'Delete note'}><Icon name="trash" size={18} /></button>}
            <button className="btn primary grow">Save note</button>
          </div>
        </form>
      )}
    </Sheet>
  );
}

export function NoteCard({ note, book, onOpen, onEdit }) {
  const kind = note.type === 'highlight' ? 'highlight' : note.type === 'word' ? 'word' : 'note';
  return (
    <article className={'note-card ' + kind}>
      <header>
        <button className="note-where" onClick={onOpen} disabled={!onOpen}>
          {book && <b className="clamp1">{book.title}</b>}
          <span className="pill">{note.page ? `p. ${note.page}` : 'Book note'}</span>
        </button>
        <span className="muted small">{fmtDate(note.createdAt)}</span>
        {onEdit && <button className="icon-btn sm" onClick={onEdit} aria-label={kind === 'highlight' ? 'Highlight note' : 'Edit note'}><Icon name="edit" size={16} /></button>}
        {kind !== 'note' && <button className="icon-btn sm" onClick={async () => {
          await del('notes', note.id);
          toast(kind === 'word' ? 'Word removed' : 'Highlight removed', { label: 'Undo', run: () => put('notes', note) });
        }} aria-label={kind === 'word' ? 'Remove word' : 'Remove highlight'}><Icon name="trash" size={16} /></button>}
      </header>
      {kind === 'word' ? (
        <div className="word-entry">
          <b>{note.word}</b>{note.pos && <i>{note.pos}</i>}
          {note.def && <p>{note.def}</p>}
          {note.quote && <q>{note.quote}</q>}
        </div>
      ) : (
        note.quote && <blockquote className="quote" style={kind === 'highlight' ? { '--hl': hlColor(note.color).dot } : undefined}>{note.quote}</blockquote>
      )}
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
      <button className="icon-btn sm" onClick={async () => { await del('bookmarks', bm.id); toast(`Bookmark removed · p. ${bm.page}`, { label: 'Undo', run: () => put('bookmarks', bm) }); }} aria-label="Remove bookmark"><Icon name="close" size={16} /></button>
    </div>
  );
}
