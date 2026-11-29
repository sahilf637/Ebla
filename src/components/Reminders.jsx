import { useEffect, useState } from 'react';
import { useDB, getAll, put, del, getSettings, KINDS } from '../db';
import {
  newReminder, fmtTime, daysLabel, DAY_LETTERS, nextOccurrence, fmtNext, targetLabel, buildMessage,
  notifyPermission, askPermission, showNotification, registerBackgroundCheck, buildICS,
} from '../reminders';
import { Icon, Sheet, Switch, back, toast } from './ui';

export default function Reminders() {
  const data = useDB(async () => ({ reminders: await getAll('reminders'), books: await getAll('books'), sessions: await getAll('sessions'), settings: await getSettings() }));
  const [edit, setEdit] = useState(null);
  const [perm, setPerm] = useState(notifyPermission());
  const [bg, setBg] = useState(null);

  useEffect(() => { registerBackgroundCheck().then(setBg); }, [perm]);
  if (!data) return null;
  const { reminders, books } = data;
  const sorted = [...reminders].sort((a, b) => a.time.localeCompare(b.time));

  const allow = async () => { const p = await askPermission(); setPerm(p); if (p === 'granted') toast('Notifications are on'); };
  const test = async () => {
    const msg = buildMessage({ target: { type: 'any' } }, books, data.sessions, data.settings);
    const ok = await showNotification(msg, 'test');
    if (!ok && perm !== 'granted') toast('Allow notifications first');
  };
  const exportIcs = () => {
    if (!reminders.some((r) => r.enabled)) return toast('Turn on at least one reminder first');
    const blob = new Blob([buildICS(reminders, books)], { type: 'text/calendar' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'reading-reminders.ics'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };

  return (
    <div className="page">
      <header className="page-head sub">
        <button className="icon-btn" onClick={() => back()} aria-label="Back"><Icon name="back" /></button>
        <h1>Reminders</h1>
        <button className="icon-btn on" onClick={() => setEdit(newReminder())} aria-label="New reminder"><Icon name="plus" size={20} /></button>
      </header>

      {perm !== 'granted' && (
        <div className="card perm-card" style={{ marginBottom: 14 }}>
          <span className="ico"><Icon name="bell" size={20} /></span>
          <div className="grow">
            <b>{perm === 'denied' ? 'Notifications are blocked' : perm === 'unsupported' ? 'Notifications not supported here' : 'Turn on notifications'}</b>
            <p>{perm === 'denied'
              ? 'Allow notifications for this site in your browser settings. Until then, reminders show up as banners inside the app.'
              : perm === 'unsupported'
                ? 'This browser can’t show system notifications. Reminders will appear inside the app, or use the calendar export below.'
                : 'So reminders can pop up like any other app notification — no account or server needed.'}</p>
            {perm === 'default' && <button className="btn primary sm" onClick={allow}>Allow notifications</button>}
          </div>
        </div>
      )}

      <div className="stack">
        {sorted.map((r) => (
          <div key={r.id} className={'rem-card' + (r.enabled ? '' : ' off')}>
            <button className="grow" style={{ textAlign: 'left' }} onClick={() => setEdit(r)} aria-label={`Edit reminder at ${fmtTime(r.time)}`}>
              <div className="rem-time">{fmtTime(r.time).replace(/\s?(AM|PM)$/i, '')}<small>{(fmtTime(r.time).match(/AM|PM/i) || [''])[0]}</small></div>
              <div className="muted small" style={{ marginTop: 6 }}><b style={{ color: 'var(--text)' }}>{targetLabel(r.target, books)}</b> · {daysLabel(r.days)}</div>
              <div className="row gap" style={{ marginTop: 8 }}>
                <div className="mini-days">{[1, 2, 3, 4, 5, 6, 0].map((d) => <i key={d} className={r.days.includes(d) ? 'on' : ''}>{DAY_LETTERS[d]}</i>)}</div>
                <small className="faint">{r.enabled ? `Next: ${fmtNext(nextOccurrence(r))}` : 'Off'}</small>
              </div>
            </button>
            <Switch checked={r.enabled} label="Reminder on" onChange={(v) => put('reminders', { ...r, enabled: v })} />
          </div>
        ))}
        {!reminders.length && (
          <div className="card empty">
            <span className="menu-ico" style={{ marginTop: 6 }}><Icon name="bell" /></span>
            <h2 style={{ fontSize: 19 }}>No reminders yet</h2>
            <p>Pick the days and time you want to read — every evening, weekdays at lunch, weekend mornings…</p>
            <button className="btn primary" onClick={() => setEdit(newReminder())}><Icon name="plus" size={18} /> Add a reminder</button>
          </div>
        )}
      </div>

      {reminders.length > 0 && (
        <section className="card" style={{ marginTop: 18 }}>
          <h3 className="card-title"><Icon name="sparkle" size={18} /> How reminders reach you</h3>
          <div className="set-row">
            <div><b>While Bookshelf is open</b><small>Shown as a system notification, even in a background tab or window.</small></div>
            <Icon name="check" size={20} />
          </div>
          <div className="set-row">
            <div>
              <b>When the app is closed</b>
              <small>{bg === 'active' ? 'Background checks are on. Your browser decides exactly when it wakes the app, so these can arrive late.'
                : 'Install the app (browser menu → Install / Add to Home screen) in Chrome so it can check in the background — best effort, timing decided by the browser.'}</small>
            </div>
            {bg === 'active' ? <Icon name="check" size={20} /> : <span className="faint small">Install</span>}
          </div>
          <div className="set-row">
            <div><b>Always on time: add to your calendar</b><small>Exports your reminders as repeating events with alerts. Open the file on your phone and your calendar app rings on schedule — fully offline.</small></div>
            <button className="btn sm" onClick={exportIcs}><Icon name="calendar" size={16} /> Export</button>
          </div>
          <div className="row gap" style={{ marginTop: 12 }}>
            <button className="btn sm" onClick={test}><Icon name="bell" size={16} /> Send a test notification</button>
          </div>
        </section>
      )}

      <ReminderSheet reminder={edit} books={books} onClose={() => setEdit(null)} onSaved={async () => { if (perm === 'default') await allow(); }} />
    </div>
  );
}

function ReminderSheet({ reminder, books, onClose, onSaved }) {
  const [r, setR] = useState(null);
  useEffect(() => { setR(reminder ? { ...reminder, days: [...reminder.days] } : null); }, [reminder]);
  if (!r) return <Sheet open={false} onClose={onClose} />;
  const toggleDay = (d) => setR({ ...r, days: r.days.includes(d) ? r.days.filter((x) => x !== d) : [...r.days, d] });
  const preset = (days) => setR({ ...r, days });
  const candidates = books.filter((b) => b.status === 'reading' || b.status === 'want').sort((a, b) => (b.lastOpenedAt || b.addedAt) - (a.lastOpenedAt || a.addedAt));
  const targetValue = r.target.type === 'item' ? 'item:' + r.target.id : r.target.type === 'kind' ? 'kind:' + r.target.kind : 'any';

  const save = async (e) => {
    e.preventDefault();
    if (!r.days.length) return toast('Pick at least one day');
    // editing the time re-arms today's reminder
    const changed = r.time !== reminder.time || r.days.join() !== reminder.days.join();
    await put('reminders', { ...r, _saved: true, lastFired: changed ? null : r.lastFired });
    onClose();
    toast(`Reminder set · ${daysLabel(r.days)} at ${fmtTime(r.time)}`);
    onSaved();
  };

  return (
    <Sheet open onClose={onClose} title={reminder._saved ? 'Edit reminder' : 'New reminder'}>
      <form className="form" onSubmit={save}>
        <input type="time" value={r.time} required onChange={(e) => e.target.value && setR({ ...r, time: e.target.value })} aria-label="Time" />
        <div>
          <div className="days" style={{ justifyContent: 'space-between' }}>
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <button type="button" key={d} className={'day-btn' + (r.days.includes(d) ? ' on' : '')} onClick={() => toggleDay(d)} aria-pressed={r.days.includes(d)} aria-label={['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d]}>{DAY_LETTERS[d]}</button>
            ))}
          </div>
          <div className="chips" style={{ margin: '10px 0 0' }}>
            {[['Every day', [0, 1, 2, 3, 4, 5, 6]], ['Weekdays', [1, 2, 3, 4, 5]], ['Weekends', [0, 6]]].map(([l, d]) => (
              <button type="button" key={l} className={'chip sm' + ([...r.days].sort().join() === [...d].sort().join() ? ' on' : '')} onClick={() => preset(d)}>{l}</button>
            ))}
          </div>
        </div>
        <label>Remind me to read
          <select value={targetValue} onChange={(e) => {
            const [t, v] = e.target.value.split(':');
            setR({ ...r, target: t === 'item' ? { type: 'item', id: v } : t === 'kind' ? { type: 'kind', kind: v } : { type: 'any' } });
          }}>
            <option value="any">Anything — whatever I'm reading</option>
            <optgroup label="A type of reading">
              {KINDS.map((k) => <option key={k.id} value={'kind:' + k.id}>{{ book: 'A book', paper: 'Research papers', news: "Today's paper" }[k.id]}</option>)}
            </optgroup>
            {candidates.length > 0 && (
              <optgroup label="A specific item">
                {candidates.map((b) => <option key={b.id} value={'item:' + b.id}>{b.title.length > 48 ? b.title.slice(0, 46) + '…' : b.title}</option>)}
              </optgroup>
            )}
          </select>
        </label>
        <div className="set-row" style={{ padding: '4px 0' }}>
          <div><b>Skip if I already read today</b><small>No reminder once you've hit your daily minutes goal.</small></div>
          <Switch checked={r.smartSkip} label="Skip if goal met" onChange={(v) => setR({ ...r, smartSkip: v })} />
        </div>
        <button className="btn primary block"><Icon name="check" size={18} /> Save reminder</button>
        {reminder._saved && <button type="button" className="btn ghost danger" onClick={async () => { await del('reminders', r.id); onClose(); toast('Reminder deleted'); }}><Icon name="trash" size={18} /> Delete</button>}
      </form>
    </Sheet>
  );
}
