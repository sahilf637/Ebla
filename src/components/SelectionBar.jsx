import { useContext, useEffect, useState } from 'react';
import { put, uid, getAll } from '../db';
import { HL_COLORS, HighlightsContext, addHighlight, highlightsUnder, removeHighlights } from '../highlights';
import { define, wiktionary, wikipedia, preloadDictionary } from '../dictionary';
import { Icon, Sheet, toast, useBackLayer } from './ui';

async function copy(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const t = Object.assign(document.createElement('textarea'), { value: text });
    document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove();
  }
  toast('Copied');
}

const Dots = ({ current, onPick }) => HL_COLORS.map((c) => (
  <button key={c.id} type="button" className={'hl-dot' + (current === c.id ? ' on' : '')} style={{ '--c': c.dot }} aria-label={`Highlight ${c.label.toLowerCase()}`} onClick={() => onPick(c.id)} />
));

/**
 * Shown while text is selected: highlight in a colour, write a note, look up, copy.
 * A single selected word also gets its meaning right away, above the bar.
 */
export function SelectionBar({ sel, bookId, onNote, onDefine }) {
  const [peek, setPeek] = useState(null);
  useEffect(() => {
    setPeek(null);
    if (!sel?.single) return;
    let alive = true;
    define(sel.text).then((r) => { if (alive && r) setPeek(r); }).catch(() => {});
    return () => { alive = false; };
  }, [sel?.text, sel?.single]);

  const done = () => document.getSelection()?.removeAllRanges();
  useBackLayer(!!sel, done);
  const onPage = useContext(HighlightsContext).get(sel?.page);
  if (!sel) return null;
  const under = highlightsUnder(sel, onPage);
  const first = peek?.groups[0];
  return (
    <div className="sel-wrap" onMouseDown={(e) => e.preventDefault()}>
      {first && (
        <button type="button" className="sel-peek" onClick={() => { onDefine(sel); done(); }}>
          <b>{peek.lemma}</b> <i>{first.label}</i> <span>{first.senses[0].def}</span>
          <Icon name="chevron" size={15} />
        </button>
      )}
      <div className="sel-bar" role="toolbar" aria-label="Selected text">
        <Dots current={under.length === 1 ? under[0].color : null} onPick={async (color) => { await addHighlight(bookId, sel, color, onPage); done(); }} />
        <span className="sel-sep" />
        <button type="button" onClick={() => { onNote(sel); done(); }}><Icon name="pen" size={17} /><span>Note</span></button>
        <button type="button" onClick={() => { onDefine(sel); done(); }}><Icon name="search" size={17} /><span>Define</span></button>
        <button type="button" onClick={() => { copy(sel.text); done(); }} aria-label="Copy"><Icon name="copy" size={17} /></button>
        {under.length > 0 && <button type="button" onClick={() => { removeHighlights(under); done(); }} aria-label={under.length > 1 ? 'Remove highlights' : 'Remove highlight'}><Icon name="trash" size={17} /></button>}
      </div>
    </div>
  );
}

/** Tapping a highlight: recolour, add a note, copy or remove it. */
export function HighlightMenu({ hl, onClose, onNote }) {
  useBackLayer(!!hl, onClose);
  if (!hl) return null;
  return (
    <>
      <div className="sel-scrim" onClick={onClose} />
      <div className="sel-wrap">
        {hl.text && <button type="button" className="sel-peek note" onClick={() => { onNote(hl); onClose(); }}><Icon name="pen" size={14} /> <span>{hl.text}</span></button>}
        <div className="sel-bar" role="toolbar" aria-label="Highlight">
          <Dots current={hl.color} onPick={async (color) => { await put('notes', { ...hl, color, updatedAt: Date.now() }); onClose(); }} />
          <span className="sel-sep" />
          <button type="button" onClick={() => { onNote(hl); onClose(); }}><Icon name="pen" size={17} /><span>{hl.text ? 'Edit' : 'Note'}</span></button>
          <button type="button" onClick={() => { copy(hl.quote); onClose(); }} aria-label="Copy"><Icon name="copy" size={17} /></button>
          <button type="button" className="sel-del" onClick={() => { onClose(); removeHighlights([hl]); }} aria-label="Remove highlight"><Icon name="trash" size={17} /><span>Remove</span></button>
        </div>
      </div>
    </>
  );
}

/** Meaning of a word or phrase: offline dictionary first, then Wiktionary / Wikipedia when online. */
export function DefineSheet({ query, onClose }) {
  const [res, setRes] = useState(null); // { dict, wiki, state }
  const [all, setAll] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!query) return;
    let alive = true;
    setRes({ state: 'loading' }); setAll(false); setSaved(false);
    (async () => {
      const term = query.text;
      let dict = await define(term).catch(() => null);
      const online = navigator.onLine;
      // names, places and organisations: Wikipedia is what you want
      const looksLikeName = /^\p{Lu}/u.test(term) && (!dict || /\s/.test(term));
      if (!dict && online) dict = await wiktionary(term);
      if (alive) setRes({ dict, state: online && (looksLikeName || !dict) ? 'wiki' : 'done' });
      if (online && (looksLikeName || !dict)) {
        const wiki = await wikipedia(term);
        if (alive) setRes({ dict, wiki, state: 'done' });
      }
      const words = (await getAll('notes')).filter((n) => n.type === 'word');
      if (alive) setSaved(words.some((n) => n.word === (dict?.lemma || term.toLowerCase())));
    })();
    return () => { alive = false; };
  }, [query]);

  const lookupWiki = async () => {
    setRes((r) => ({ ...r, state: 'wiki' }));
    const wiki = await wikipedia(query.text);
    setRes((r) => ({ ...r, wiki, state: 'done', wikiTried: true }));
  };
  const save = async () => {
    const d = res?.dict;
    const s = d?.groups[0];
    await put('notes', {
      id: uid(), type: 'word', bookId: query.bookId, page: query.page,
      word: d?.lemma || query.text.toLowerCase(), pos: s?.label || '', def: s?.senses[0].def || res?.wiki?.extract?.slice(0, 200) || '',
      quote: query.line || '', text: '', createdAt: Date.now(), updatedAt: Date.now(),
    });
    setSaved(true);
    toast('Saved to your words');
  };

  const d = res?.dict;
  let shown = 0;
  return (
    <Sheet open={!!query} onClose={onClose}>
      {query && (
        <div className="define">
          <header className="define-head">
            <h2>{d?.lemma || query.text}</h2>
            {d && d.lemma !== query.text.toLowerCase() && <small className="muted">from “{query.text}”</small>}
            <button type="button" className={'btn sm' + (saved ? '' : ' accent')} onClick={save} disabled={saved || res?.state === 'loading'}>
              <Icon name={saved ? 'check' : 'bookmark'} size={15} /> {saved ? 'Saved' : 'Save word'}
            </button>
          </header>

          {res?.state === 'loading' && <div className="center-msg sm"><div className="spinner" /></div>}

          {d && (all ? d.groups : d.groups.slice(0, 3)).map((g) => {
            const senses = all ? g.senses : g.senses.slice(0, shown ? 2 : 3); // 3 meanings for the main part of speech, 2 for the rest
            shown += senses.length;
            if (!senses.length) return null;
            return (
              <section key={g.pos} className="define-group">
                <h3>{g.label}</h3>
                <ol>
                  {senses.map((s, i) => (
                    <li key={i}>
                      {s.def}
                      {s.ex && <q>{s.ex}</q>}
                      {s.syn.length > 0 && <small>Also: {s.syn.slice(0, 4).join(', ')}</small>}
                    </li>
                  ))}
                </ol>
              </section>
            );
          })}
          {d && !all && (d.groups.length > 3 || d.groups.some((g, i) => g.senses.length > (i ? 2 : 3))) && (
            <button type="button" className="link define-more" onClick={() => setAll(true)}>More meanings</button>
          )}

          {res?.wiki && (
            <section className="define-wiki">
              {res.wiki.thumb && <img src={res.wiki.thumb} alt="" />}
              <div>
                <h3>{res.wiki.title}</h3>
                <p>{res.wiki.extract}</p>
                {res.wiki.url && <a href={res.wiki.url} target="_blank" rel="noreferrer">Wikipedia ↗</a>}
              </div>
            </section>
          )}
          {res?.state === 'wiki' && !res.wiki && <p className="muted small">Checking Wikipedia…</p>}

          {res?.state === 'done' && !d && !res.wiki && (
            <p className="muted">{navigator.onLine ? `Nothing found for “${query.text}”.` : `“${query.text}” isn't in the offline dictionary. Connect to the internet to search Wiktionary and Wikipedia.`}</p>
          )}
          {res?.state === 'done' && !res.wiki && !res.wikiTried && navigator.onLine && (
            <button type="button" className="btn sm define-wiki-btn" onClick={lookupWiki}><Icon name="search" size={15} /> Search Wikipedia</button>
          )}
          {d && !d.source && <p className="faint small define-src">Offline dictionary · WordNet</p>}
          {d?.source && <p className="faint small define-src">From {d.source}</p>}
        </div>
      )}
    </Sheet>
  );
}

/** Warm the dictionary up as soon as someone starts selecting text. */
export const warmDictionary = () => { preloadDictionary().catch(() => {}); };
