import { useEffect, useRef, useState } from 'react';
import { getAll, put, del, setSettings, getSettings, importBackup, DEFAULT_SETTINGS } from '../db';
import { newReminder, fmtTime, daysLabel, notifyPermission, getPermission, askPermission, nextOccurrence, fmtNext } from '../reminders';
import { ClockPicker, DayPicker } from './TimePickers';
import { ThemePicker } from './Settings';
import { Ring } from './charts';
import { Icon, Switch, toast, useBackLayer } from './ui';
import { NOOK_URL } from '../theme';

const SECTIONS = [
  { id: 'you', label: 'You' },
  { id: 'goals', label: 'Goals' },
  { id: 'reminders', label: 'Reminders' },
  { id: 'look', label: 'Look' },
];
const STEPS = ['welcome', ...SECTIONS.map((s) => s.id), 'done'];
const WHEN = [
  { id: 'morning', icon: '☀️', label: 'Mornings', time: '07:30' },
  { id: 'lunch', icon: '🥪', label: 'Lunch break', time: '13:00' },
  { id: 'evening', icon: '🌆', label: 'Evenings', time: '19:00' },
  { id: 'bedtime', icon: '🌙', label: 'Before bed', time: '22:00' },
];
const AVG_PPH = 30, AVG_BOOK_PAGES = 300;

export default function Onboarding({ onDone }) {
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const [name, setName] = useState('');
  const [when, setWhen] = useState(null);
  const [minutes, setMinutes] = useState(DEFAULT_SETTINGS.goalMinutesDay);
  const [books, setBooks] = useState(DEFAULT_SETTINGS.goalBooksYear);
  const [remOn, setRemOn] = useState(true);
  const [rems, setRems] = useState(null); // draft reminders
  const [sel, setSel] = useState(0);
  const [perm, setPerm] = useState(notifyPermission());
  const [saving, setSaving] = useState(false);
  const existing = useRef([]);
  const restoreRef = useRef();

  // pre-fill from anything already saved (replaying setup, or an existing library)
  useEffect(() => {
    (async () => {
      getPermission().then(setPerm);
      const s = await getSettings();
      setName(s.name || '');
      setMinutes(s.goalMinutesDay);
      setBooks(s.goalBooksYear);
      if (s.readWhen) setWhen(s.readWhen);
      const r = await getAll('reminders');
      existing.current = r;
      setRems(r.length ? r.map((x) => ({ ...x })) : [{ ...newReminder(), time: '19:00' }]);
    })();
  }, []);

  const id = STEPS[step];
  const go = (d) => { setDir(d); setStep((n) => Math.max(0, Math.min(STEPS.length - 1, n + d))); };
  const sectionIdx = SECTIONS.findIndex((s) => s.id === id);
  useBackLayer(step > 0, () => go(-1)); // back button: previous step

  const pickWhen = (w) => {
    setWhen(w.id);
    // the first reminder follows the reading time you picked, until you change it yourself
    setRems((list) => list && (list.length === 1 && !list[0]._saved && !list[0]._touched ? [{ ...list[0], time: w.time }] : list));
  };
  const patchRem = (p) => setRems((list) => list.map((r, i) => (i === sel ? { ...r, ...p, _touched: true } : r)));
  const addRem = () => {
    const last = rems[rems.length - 1];
    setRems([...rems, { ...newReminder(), time: last?.time === '07:30' ? '21:00' : '07:30', days: [0, 6] }]);
    setSel(rems.length);
  };
  const removeRem = (i) => { setRems(rems.filter((_, j) => j !== i)); setSel(Math.max(0, i - 1)); };

  const finish = async (tour) => {
    setSaving(true);
    try {
      await setSettings({ name: name.trim(), goalMinutesDay: minutes, goalBooksYear: books, readWhen: when, onboarded: true });
      const keep = remOn ? rems.filter((r) => r.days.length) : [];
      for (const old of existing.current) if (!keep.some((r) => r.id === old.id)) await del('reminders', old.id);
      for (const r of keep) {
        const { _touched, ...clean } = r;
        const prev = existing.current.find((x) => x.id === r.id);
        const changed = !prev || prev.time !== r.time || prev.days.join() !== r.days.join();
        await put('reminders', { ...clean, enabled: true, _saved: true, lastFired: changed ? null : r.lastFired });
      }
      onDone(tour);
    } finally { setSaving(false); }
  };

  const restore = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      await importBackup(f);
      await setSettings({ onboarded: true });
      toast('Backup restored — welcome back');
      onDone(false);
    } catch (err) { toast(err.message || 'Could not read that backup'); }
  };

  if (!rems) return <div className="onboard" />;
  const r = rems[sel] || rems[0];
  const yearHours = Math.round((minutes * 365) / 60);
  const yearBooks = Math.max(1, Math.round((yearHours * AVG_PPH) / AVG_BOOK_PAGES));
  const weeksPerBook = books ? 52 / books : 0;
  const first = name.trim().split(/\s+/)[0];

  return (
    <div className="onboard">
      <div className="ob-shell">
        {sectionIdx >= 0 && (
          <header className="ob-top">
            <button className="icon-btn" onClick={() => go(-1)} aria-label="Back"><Icon name="back" /></button>
            <ol className="ob-progress" aria-label={`Step ${sectionIdx + 1} of ${SECTIONS.length}`}>
              {SECTIONS.map((s, i) => (
                <li key={s.id} className={i < sectionIdx ? 'done' : i === sectionIdx ? 'on' : ''}>
                  <i /><span>{s.label}</span>
                </li>
              ))}
            </ol>
            <button className="link small ob-skip" onClick={() => go(1)}>Skip</button>
          </header>
        )}

        <div className={'ob-step ' + (dir > 0 ? 'fwd' : 'bwd')} key={id}>
          {id === 'welcome' && (
            <div className="ob-welcome">
              <img className="pixel ob-nook" src={NOOK_URL} alt="" />
              <span className="ob-kicker">Welcome to Ebla</span>
              <h1 className="ob-hero-title">Your reading,<br /><em>beautifully</em> tracked.</h1>
              <p className="ob-lead">Ebla keeps your PDFs — books, research papers, newspapers — and quietly learns how you read.</p>
              <ul className="ob-features">
                <li><span className="ico"><Icon name="book" size={18} /></span><div><b>Read right here</b><small>A comfortable PDF reader with notes, quotes and bookmarks.</small></div></li>
                <li><span className="ico"><Icon name="stats" size={18} /></span><div><b>Tracked automatically</b><small>Time, pages, streaks and your best reading hours.</small></div></li>
                <li><span className="ico"><Icon name="lock" size={18} /></span><div><b>Private & offline</b><small>Everything stays on this device. No account, no server.</small></div></li>
              </ul>
              <div className="ob-actions">
                <button className="btn primary block lg" onClick={() => go(1)}>Get started <Icon name="arrow" size={18} /></button>
                <button className="link small" onClick={() => restoreRef.current.click()}>Moving from another device? Restore a backup</button>
                <input ref={restoreRef} type="file" accept="application/json,.json" hidden onChange={restore} />
              </div>
            </div>
          )}

          {id === 'you' && (
            <div className="ob-section">
              <span className="ob-kicker">Step 1 · About you</span>
              <h2 className="ob-title">What should we call you?</h2>
              <input className="ob-name" autoFocus value={name} placeholder="Your name" maxLength={40} aria-label="Your name"
                onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go(1)} />
              <h3 className="ob-sub">When do you usually read?</h3>
              <p className="ob-help">We'll suggest a reminder for that time. You can change it in a moment.</p>
              <div className="ob-when">
                {WHEN.map((w) => (
                  <button key={w.id} type="button" className={'ob-when-card' + (when === w.id ? ' on' : '')} onClick={() => pickWhen(w)} aria-pressed={when === w.id}>
                    <span className="emoji" aria-hidden="true">{w.icon}</span><b>{w.label}</b><small>{fmtTime(w.time)}</small>
                  </button>
                ))}
              </div>
            </div>
          )}

          {id === 'goals' && (
            <div className="ob-section">
              <span className="ob-kicker">Step 2 · Goals</span>
              <h2 className="ob-title">{first ? `${first}, how much` : 'How much'} would you like to read?</h2>

              <div className="ob-goal card">
                <div className="ob-goal-head">
                  <Ring value={minutes} max={120} size={86} stroke={8}><b className="ring-num">{minutes}</b></Ring>
                  <div>
                    <b>{minutes} minutes a day</b>
                    <small>≈ {yearHours} hours a year — about {yearBooks} average books</small>
                  </div>
                </div>
                <input className="slider" type="range" min="5" max="120" step="5" value={minutes} aria-label="Minutes per day"
                  onChange={(e) => setMinutes(Number(e.target.value))} style={{ '--pct': ((minutes - 5) / 115) * 100 + '%' }} />
                <div className="chips">
                  {[10, 20, 30, 45, 60].map((m) => <button key={m} type="button" className={'chip sm' + (minutes === m ? ' on' : '')} onClick={() => setMinutes(m)}>{m} min</button>)}
                </div>
              </div>

              <div className="ob-goal card">
                <div className="ob-goal-head">
                  <div className="stepper" role="group" aria-label="Books per year">
                    <button type="button" className="icon-btn" onClick={() => setBooks(Math.max(1, books - 1))} aria-label="Fewer books">−</button>
                    <b>{books}</b>
                    <button type="button" className="icon-btn" onClick={() => setBooks(Math.min(365, books + 1))} aria-label="More books">+</button>
                  </div>
                  <div>
                    <b>books in {new Date().getFullYear()}</b>
                    <small>{weeksPerBook >= 1.5 ? `One book every ~${Math.round(weeksPerBook)} weeks` : weeksPerBook >= 1 ? 'About a book a week' : `${Math.round(books / 52)} books a week — ambitious!`}</small>
                  </div>
                </div>
                <div className="chips">
                  {[6, 12, 24, 52].map((b) => <button key={b} type="button" className={'chip sm' + (books === b ? ' on' : '')} onClick={() => setBooks(b)}>{b}</button>)}
                  {yearBooks !== books && <button type="button" className="chip sm ghost-chip" onClick={() => setBooks(yearBooks)}><Icon name="sparkle" size={14} /> Match my daily time ({yearBooks})</button>}
                </div>
                <p className="ob-help" style={{ margin: 0 }}>Only books count toward this. Papers and news still count toward your daily minutes.</p>
              </div>
            </div>
          )}

          {id === 'reminders' && (
            <div className="ob-section">
              <span className="ob-kicker">Step 3 · Reminders</span>
              <div className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
                <h2 className="ob-title grow">Want a nudge to read?</h2>
                <Switch checked={remOn} label="Reading reminders" onChange={setRemOn} />
              </div>
              {remOn ? (
                <>
                  <div className="ob-rem-list" role="tablist" aria-label="Your reminders">
                    {rems.map((x, i) => (
                      <div key={x.id} className={'ob-rem-pill' + (i === sel ? ' on' : '')}>
                        <button type="button" role="tab" aria-selected={i === sel} onClick={() => setSel(i)}>
                          <b>{fmtTime(x.time)}</b><small>{x.days.length ? daysLabel(x.days) : 'No days'}</small>
                        </button>
                        {rems.length > 1 && <button type="button" className="x" onClick={() => removeRem(i)} aria-label={`Remove ${fmtTime(x.time)} reminder`}><Icon name="close" size={14} /></button>}
                      </div>
                    ))}
                    {rems.length < 5 && <button type="button" className="ob-rem-add" onClick={addRem}><Icon name="plus" size={16} /> Add time</button>}
                  </div>
                  <div className="card ob-clock-card">
                    <ClockPicker key={r.id} value={r.time} onChange={(time) => patchRem({ time })} />
                    <DayPicker days={r.days} onChange={(days) => patchRem({ days })} />
                    <p className="rem-summary">{r.days.length ? <>Next: <b>{fmtNext(nextOccurrence({ ...r, enabled: true }))}</b></> : 'Pick at least one day, or remove this time'}</p>
                  </div>
                  <div className="card perm-card ob-perm">
                    <span className="ico"><Icon name="bell" size={20} /></span>
                    <div className="grow">
                      <b>{perm === 'granted' ? 'Notifications are on' : perm === 'denied' ? 'Notifications are blocked' : perm === 'unsupported' ? 'In-app reminders' : 'Show as notifications'}</b>
                      <p>{perm === 'granted' ? 'Reminders pop up like any app notification — no server involved.'
                        : perm === 'denied' ? 'You can allow them later in your browser’s site settings. Until then they appear inside the app.'
                          : perm === 'unsupported' ? 'This browser can’t show system notifications, so reminders appear inside the app. You can also add them to your calendar later.'
                            : 'Works fully offline. Reminders are skipped on days you’ve already hit your goal.'}</p>
                      {perm === 'default' && <button type="button" className="btn primary sm" onClick={async () => setPerm(await askPermission())}>Allow notifications</button>}
                    </div>
                  </div>
                </>
              ) : <p className="ob-help">No problem — you can add reminders anytime from the bell on Home.</p>}
            </div>
          )}

          {id === 'look' && (
            <div className="ob-section">
              <span className="ob-kicker">Step 4 · Look & feel</span>
              <h2 className="ob-title">Pick a theme</h2>
              <p className="ob-help">It changes right away — try a few.</p>
              <ThemePicker />
            </div>
          )}

          {id === 'done' && (
            <div className="ob-welcome ob-done">
              <div className="ob-check"><Icon name="check" size={34} stroke={2.6} /></div>
              <h1 className="ob-hero-title">{first ? <>You're all set,<br /><em>{first}</em>.</> : <>You're <em>all set</em>.</>}</h1>
              <ul className="ob-summary">
                <li><Icon name="clock" size={18} /><span><b>{minutes} min</b> a day</span></li>
                <li><Icon name="target" size={18} /><span><b>{books} books</b> in {new Date().getFullYear()}</span></li>
                <li><Icon name="bell" size={18} /><span>{remOn && rems.some((x) => x.days.length)
                  ? rems.filter((x) => x.days.length).map((x) => `${daysLabel(x.days)} ${fmtTime(x.time)}`).join(' · ')
                  : 'No reminders'}</span></li>
              </ul>
              <div className="ob-actions">
                <button className="btn primary block lg" disabled={saving} onClick={() => finish(true)}>Show me around <Icon name="arrow" size={18} /></button>
                <button className="link small" disabled={saving} onClick={() => finish(false)}>Skip the tour</button>
              </div>
            </div>
          )}
        </div>

        {sectionIdx >= 0 && (
          <footer className="ob-foot">
            <button className="btn primary block lg" onClick={() => go(1)}>
              {id === 'you' && !name.trim() ? 'Continue without a name' : 'Continue'} <Icon name="arrow" size={18} />
            </button>
          </footer>
        )}
      </div>
    </div>
  );
}
