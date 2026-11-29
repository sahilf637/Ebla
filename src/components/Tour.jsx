import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { Icon } from './ui';

const STEPS = [
  { at: 'home-main', title: 'Your reading lives here', text: 'Open anything and Bookshelf tracks time and pages by itself — no buttons to press. In the reader, tap the little clock to set a reading timer.' },
  { at: 'fab', title: 'Add PDFs', text: 'Books, research papers or newspapers. Pick several at once — each one lands in the right room.' },
  { at: 'nav-library', title: 'Your library', text: 'Books sit on a bookcase, papers on a corkboard and newspapers on a newsstand, so the daily paper never buries your books.' },
  { at: 'nav-stats', title: 'Your habits', text: 'Streaks, goals, your best reading hours and how long your sessions really last.' },
  { at: 'nav-notes', title: 'Notes & bookmarks', text: 'Everything you saved, in one place. While reading, select text to quote it in a note.' },
  { at: 'bell', title: 'Reminders', text: 'Change your reminder times or add more whenever you like.' },
];
const PAD = 8;

/** A short spotlight tour of the main screen. Start it with window.dispatchEvent(new Event('start-tour')). */
export default function Tour() {
  const [i, setI] = useState(null);
  const [rect, setRect] = useState(null);
  const [steps, setSteps] = useState(STEPS);

  useEffect(() => {
    const start = () => {
      // only steps whose target is on screen (e.g. no hero card on an empty shelf is fine — the empty card has the same tag)
      const avail = STEPS.filter((s) => document.querySelector(`[data-tour="${s.at}"]`));
      if (!avail.length) return;
      setSteps(avail);
      setI(0);
    };
    window.addEventListener('start-tour', start);
    return () => window.removeEventListener('start-tour', start);
  }, []);

  const measure = useCallback(() => {
    if (i === null) return;
    const el = document.querySelector(`[data-tour="${steps[i].at}"]`);
    if (!el) return setRect(null);
    const r = el.getBoundingClientRect();
    setRect({ x: r.left - PAD, y: r.top - PAD, w: r.width + PAD * 2, h: r.height + PAD * 2 });
  }, [i, steps]);

  useLayoutEffect(() => {
    if (i === null) return;
    const el = document.querySelector(`[data-tour="${steps[i].at}"]`);
    const r = el?.getBoundingClientRect();
    if (r && (r.top < 60 || r.bottom > innerHeight - 90)) el.scrollIntoView({ block: 'center', behavior: 'instant' });
    measure();
    addEventListener('resize', measure);
    addEventListener('scroll', measure, true);
    return () => { removeEventListener('resize', measure); removeEventListener('scroll', measure, true); };
  }, [i, measure, steps]);

  const end = () => { setI(null); try { localStorage.setItem('tour-done', '1'); } catch { /* ignore */ } };
  useEffect(() => {
    if (i === null) return;
    const k = (e) => {
      if (e.key === 'Escape') end();
      else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); i < steps.length - 1 ? setI(i + 1) : end(); }
      else if (e.key === 'ArrowLeft' && i > 0) setI(i - 1);
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [i, steps.length]);

  if (i === null || !rect) return null;
  const step = steps[i];
  const below = rect.y + rect.h / 2 < innerHeight / 2;
  const bw = Math.min(330, innerWidth - 32);
  const left = Math.min(Math.max(16, rect.x + rect.w / 2 - bw / 2), innerWidth - bw - 16);
  const arrowX = Math.min(Math.max(22, rect.x + rect.w / 2 - left), bw - 22);
  const last = i === steps.length - 1;

  return (
    <div className="tour" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      <div className="tour-catch" onClick={() => (last ? end() : setI(i + 1))} />
      <div className="tour-hole" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }} />
      <div key={i} className={'tour-bubble ' + (below ? 'below' : 'above')}
        style={{ left, width: bw, '--ax': arrowX + 'px', ...(below ? { top: rect.y + rect.h + 14 } : { bottom: innerHeight - rect.y + 14 }) }}>
        <small className="tour-count">{i + 1} of {steps.length}</small>
        <h3 id="tour-title">{step.title}</h3>
        <p>{step.text}</p>
        <div className="tour-actions">
          <button className="link small" onClick={end}>Skip tour</button>
          <span className="grow" />
          {i > 0 && <button className="btn sm" onClick={() => setI(i - 1)} aria-label="Previous"><Icon name="back" size={16} /></button>}
          <button className="btn primary sm" autoFocus onClick={() => (last ? end() : setI(i + 1))}>{last ? 'Start reading' : 'Next'}</button>
        </div>
      </div>
    </div>
  );
}
