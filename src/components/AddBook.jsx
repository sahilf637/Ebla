import { useRef, useState } from 'react';
import { Sheet, Icon, Cover, toast, go } from './ui';
import { analyzePdf, saveImported } from '../pdf';
import { put, uid, getAll, STATUSES, KINDS } from '../db';

const toDateInput = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fromDateInput = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };

export function TypePick({ value, onChange }) {
  return (
    <div className="type-pick" role="radiogroup" aria-label="Type">
      {KINDS.map((k) => (
        <button key={k.id} type="button" role="radio" aria-checked={value === k.id} className={value === k.id ? 'on' : ''} onClick={() => onChange(k.id)}>
          <Icon name={k.icon} size={16} /> {k.label}
        </button>
      ))}
    </div>
  );
}

export default function AddBook({ open, onClose, defaultKind }) {
  const fileRef = useRef();
  const [mode, setMode] = useState('menu'); // menu | review | manual
  const [busy, setBusy] = useState(null);
  const [items, setItems] = useState([]);
  const [status, setStatus] = useState('reading');
  const [form, setForm] = useState({ title: '', author: '', totalPages: '', status: 'want', kind: 'book' });

  const close = () => { setMode('menu'); setBusy(null); setItems([]); onClose(); };
  const patch = (i, p) => setItems((list) => list.map((it, j) => (j === i ? { ...it, ...p } : it)));

  const onFiles = async (e) => {
    const files = [...e.target.files].filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    e.target.value = '';
    if (!files.length) return toast('Please choose PDF files');
    const out = [];
    const existing = await getAll('books');
    for (let i = 0; i < files.length; i++) {
      setBusy(`Reading ${i + 1} of ${files.length}: ${files[i].name}`);
      try {
        const a = await analyzePdf(files[i]);
        if (defaultKind) a.kind = defaultKind;
        a.duplicate = existing.find((b) => b.fileName === files[i].name && b.fileSize === files[i].size)?.title || null;
        out.push(a);
      } catch (err) { console.error(err); toast(`Could not open ${files[i].name}`); }
    }
    setBusy(null);
    if (!out.length) return;
    setItems(out);
    setStatus(out.every((a) => a.kind === 'news') ? 'want' : 'reading');
    setMode('review');
  };

  const doImport = async () => {
    setBusy('Adding to your library…');
    let last = null;
    for (const a of items) last = await saveImported({ ...a, title: a.title.trim() || a.file.name, publication: a.publication.trim() || a.title }, status);
    const n = items.length;
    const kind = items[0].kind;
    close();
    toast(n > 1 ? `Added ${n} PDFs` : 'Added to your library');
    if (n === 1) go('book/' + last.id);
    else go('library/' + { book: 'books', paper: 'papers', news: 'news' }[kind]);
  };

  const saveManual = async (e) => {
    e.preventDefault();
    if (!form.title.trim()) return;
    await put('books', {
      id: uid(), kind: form.kind, title: form.title.trim(), author: form.author.trim(), status: form.status, favorite: false, tags: [],
      publication: form.kind === 'news' ? form.title.trim() : '', issueDate: form.kind === 'news' ? Date.now() : null, source: 'manual',
      totalPages: Number(form.totalPages) || 0, currentPage: 0, maxPage: 0, cover: null, addedAt: Date.now(),
      startedAt: form.status === 'reading' ? Date.now() : null, finishedAt: form.status === 'finished' ? Date.now() : null,
    });
    setForm({ title: '', author: '', totalPages: '', status: 'want', kind: 'book' });
    close();
    toast('Added to your library');
  };

  const title = mode === 'manual' ? 'Add manually' : mode === 'review' ? (items.length > 1 ? `Add ${items.length} PDFs` : 'Add PDF') : 'Add to Bookshelf';

  return (
    <Sheet open={open} onClose={close} title={title}>
      <input ref={fileRef} type="file" accept="application/pdf,.pdf" multiple hidden onChange={onFiles} />
      {busy ? (
        <div className="busy"><div className="spinner" /><p>{busy}</p></div>
      ) : mode === 'menu' ? (
        <div className="menu-list">
          <button className="menu-item" onClick={() => fileRef.current.click()}>
            <span className="menu-ico"><Icon name="upload" /></span>
            <span><b>Upload PDFs</b><small>Books, research papers or newspapers — read and tracked here</small></span>
          </button>
          <button className="menu-item" onClick={() => { setForm((f) => ({ ...f, kind: defaultKind || 'book' })); setMode('manual'); }}>
            <span className="menu-ico" style={{ background: 'var(--surface-3)', color: 'var(--text)' }}><Icon name="book" /></span>
            <span><b>Add manually</b><small>A physical book or something you read elsewhere</small></span>
          </button>
        </div>
      ) : mode === 'review' ? (
        <div className="form">
          {items.map((a, i) => (
            <div key={i} className="import-row">
              <div className="row">
                <Cover book={{ id: String(i), title: a.title, cover: a.cover }} width={46} />
                <div className="grow">
                  <input value={a.kind === 'news' ? a.publication : a.title} aria-label={a.kind === 'news' ? 'Publication' : 'Title'}
                    onChange={(e) => patch(i, a.kind === 'news' ? { publication: e.target.value } : { title: e.target.value })} />
                  <small className="muted">{a.numPages} pages · {a.file.name}</small>
                  {a.duplicate && <small className="dup-warn">Already in your library as “{a.duplicate}”</small>}
                </div>
              </div>
              <TypePick value={a.kind} onChange={(kind) => patch(i, { kind })} />
              {items.length > 1 && <button type="button" className="link small" style={{ alignSelf: 'flex-start' }} onClick={() => setItems((l) => l.filter((_, j) => j !== i))}>Don't add this one</button>}
              {a.kind === 'news' && <label>Issue date<input type="date" value={toDateInput(a.issueDate)} onChange={(e) => e.target.value && patch(i, { issueDate: fromDateInput(e.target.value) })} /></label>}
              {a.kind === 'paper' && <label>Tags (comma separated)<input placeholder="e.g. ml, thesis" value={(a.tags || []).join(', ')} onChange={(e) => patch(i, { tags: e.target.value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean) })} /></label>}
            </div>
          ))}
          <label>Put on shelf</label>
          <div className="seg">
            <button type="button" className={status === 'reading' ? 'on' : ''} onClick={() => setStatus('reading')}>Reading now</button>
            <button type="button" className={status === 'want' ? 'on' : ''} onClick={() => setStatus('want')}>Want to Read</button>
          </div>
          <button className="btn primary block" onClick={doImport}><Icon name="check" size={18} /> Add {items.length > 1 ? `${items.length} PDFs` : 'to library'}</button>
        </div>
      ) : (
        <form className="form" onSubmit={saveManual}>
          <TypePick value={form.kind} onChange={(kind) => setForm({ ...form, kind })} />
          <label>{form.kind === 'news' ? 'Publication' : 'Title'}<input autoFocus value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required /></label>
          {form.kind !== 'news' && <label>{form.kind === 'paper' ? 'Authors' : 'Author'}<input value={form.author} onChange={(e) => setForm({ ...form, author: e.target.value })} /></label>}
          <label>Total pages<input type="number" min="0" inputMode="numeric" value={form.totalPages} onChange={(e) => setForm({ ...form, totalPages: e.target.value })} /></label>
          <label>Shelf
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
          <div className="row gap">
            <button type="button" className="btn ghost" onClick={() => setMode('menu')}>Back</button>
            <button className="btn primary grow">Add</button>
          </div>
        </form>
      )}
    </Sheet>
  );
}
