import { useEffect, useState } from 'react';
import { useDB, getAll, put, del, getSettings, KINDS } from '../db';
import {
  newReminder, fmtTime, daysLabel, DAY_LETTERS, nextOccurrence, fmtNext, targetLabel, buildMessage,
  notifyPermission, getPermission, askPermission, showNotification, registerBackgroundCheck, buildICS,
} from '../reminders';
import { Icon, Sheet, Switch, back, toast } from './ui';
import { ClockPicker, DayPicker, useCountdown } from './TimePickers';
import { isNative, shareFile, openAppSettings } from '../native';

export default function Reminders() {
  const data = useDB(async () => ({ reminders: await getAll('reminders'), books: await getAll('books'), sessions: await getAll('sessions'), settings: await getSettings() }));
  const [edit, setEdit] = useState(null);
  const [perm, setPerm] = useState(notifyPermission());
  const [bg, setBg] = useState(null);

  useEffect(() => { getPermission().then(setPerm); }, []);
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
    if (isNative) return shareFile('reading-reminders.ics', buildICS(reminders, books), 'text/calendar').catch(() => toast('Could not share the file'));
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
              ? (isNative ? 'Turn them on in Android Settings → Apps → Ebla → Notifications. Until then they show inside the app.' : 'Allow them for this site in browser settings. Until then they show inside the app.')
              : perm === 'unsupported'
                ? 'Reminders will show inside the app instead — or add them to your calendar.'
                : 'So reminders pop up like any other notification.'}</p>
            {perm === 'default' && <button className="btn primary sm" onClick={allow}>Allow notifications</button>}
          </div>
        </div>
      )}

      <div className="stack">
        {sorted.map((r) => <ReminderCard key={r.id} r={r} books={books} onEdit={() => setEdit(r)} />)}
        {!reminders.length && (
          <div className="card empty">
            <span className="menu-ico" style={{ marginTop: 6 }}><Icon name="bell" /></span>
            <h2 style={{ fontSize: 19 }}>No reminders yet</h2>
            <p>Pick the days and a time — every evening, weekday lunches, weekend mornings…</p>
            <button className="btn primary" onClick={() => setEdit(newReminder())}><Icon name="plus" size={18} /> Add a reminder</button>
          </div>
        )}
      </div>

      {reminders.length > 0 && (
        <section className="card" style={{ marginTop: 18 }}>
          <h3 className="card-title"><Icon name="sparkle" size={18} /> Delivery</h3>
          {isNative ? (
            <div className="set-row">
              <div><b>Right on time</b><small>Even when Ebla is closed or the phone restarts.</small></div>
              <Icon name="check" size={20} />
            </div>
          ) : null}
          {isNative ? (
            <div className="set-row">
              <div><b>Not getting them?</b><small>On Xiaomi, Oppo, Vivo and similar phones, allow Autostart and set Battery to “No restrictions” for Ebla. Ultra battery saver blocks reminders.</small></div>
              <button className="btn sm" onClick={() => openAppSettings().then((ok) => ok || toast('Open Settings → Apps → Ebla'))}>Settings</button>
            </div>
          ) : (<>
          <div className="set-row">
            <div><b>While Ebla is open</b><small>Even in a background tab.</small></div>
            <Icon name="check" size={20} />
          </div>
          <div className="set-row">
            <div>
              <b>When the app is closed</b>
              <small>{bg === 'active' ? 'On — the browser decides the timing, so they may be late.'
                : 'Install the app from the browser menu to allow this.'}</small>
            </div>
            {bg === 'active' ? <Icon name="check" size={20} /> : <span className="faint small">Install</span>}
          </div>
          </>)}
          <div className="set-row">
            <div><b>Add to calendar</b><small>Repeating events with alerts.</small></div>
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

function ReminderCard({ r, books, onEdit }) {
  const next = nextOccurrence(r);
  const countdown = useCountdown(next);
  return (
    <div className={'rem-card' + (r.enabled ? '' : ' off')}>
      <button className="grow" style={{ textAlign: 'left' }} onClick={onEdit} aria-label={`Edit reminder at ${fmtTime(r.time)}`}>
        <div className="rem-time">{fmtTime(r.time).replace(/\s?(AM|PM)$/i, '')}<small>{(fmtTime(r.time).match(/AM|PM/i) || [''])[0]}</small></div>
        <div className="muted small" style={{ marginTop: 6 }}><b style={{ color: 'var(--text)' }}>{targetLabel(r.target, books)}</b> · {daysLabel(r.days)}</div>
        <div className="row gap" style={{ marginTop: 8 }}>
          <div className="mini-days">{[1, 2, 3, 4, 5, 6, 0].map((d) => <i key={d} className={r.days.includes(d) ? 'on' : ''}>{DAY_LETTERS[d]}</i>)}</div>
          <small className="faint">{r.enabled ? `${fmtNext(next)} · ${countdown}` : 'Off'}</small>
        </div>
      </button>
      <Switch checked={r.enabled} label="Reminder on" onChange={(v) => put('reminders', { ...r, enabled: v })} />
    </div>
  );
}

function ReminderSheet({ reminder, books, onClose, onSaved }) {
  // the form gets its own copy of the reminder each time the sheet opens (keyed), so closing the
  // sheet never renders the form without a reminder
  return (
    <Sheet open={!!reminder} onClose={onClose} title={reminder?._saved ? 'Edit reminder' : 'New reminder'}>
      {reminder && <ReminderForm key={reminder.id} reminder={reminder} books={books} onClose={onClose} onSaved={onSaved} />}
    </Sheet>
  );
}

function ReminderForm({ reminder, books, onClose, onSaved }) {
  const [r, setR] = useState(() => ({ ...reminder, days: [...reminder.days] }));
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
      <form className="form" onSubmit={save}>
        <ClockPicker value={r.time} onChange={(time) => setR((x) => ({ ...x, time }))} />
        <DayPicker days={r.days} onChange={(days) => setR((x) => ({ ...x, days }))} />
        <p className="rem-summary">{r.days.length ? <>Reminds you <b>{daysLabel(r.days).toLowerCase()}</b> at <b>{fmtTime(r.time)}</b> · next {fmtNext(nextOccurrence({ ...r, enabled: true })).replace(/^(\w)/, (c) => c.toLowerCase())}</> : 'Pick at least one day'}</p>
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
          <div><b>Skip if I already read today</b><small>Once your daily goal is met.</small></div>
          <Switch checked={r.smartSkip} label="Skip if goal met" onChange={(v) => setR({ ...r, smartSkip: v })} />
        </div>
        <button className="btn primary block"><Icon name="check" size={18} /> Save reminder</button>
        {reminder._saved && <button type="button" className="btn ghost danger" onClick={async () => {
          const was = reminder;
          await del('reminders', r.id); onClose();
          toast('Reminder deleted', { label: 'Undo', run: () => put('reminders', was) });
        }}><Icon name="trash" size={18} /> Delete</button>}
      </form>
  );
}
