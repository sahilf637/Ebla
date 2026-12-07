import { useEffect, useRef, useState } from 'react';
import { useDB, getSettings, setSetting, setSettings, exportBackup, importBackup, requestPersistence, getAll } from '../db';
import { THEMES, MONO_ACCENTS, loadTheme, saveTheme } from '../theme';
import { daysLabel, fmtTime } from '../reminders';
import { Icon, toast, fmtSize, go, back } from './ui';
import { isNative, shareFile } from '../native';

export default function Settings() {
  const data = useDB(async () => ({ settings: await getSettings(), reminders: await getAll('reminders') }));
  const fileRef = useRef();
  const [storage, setStorage] = useState(null);
  const [info, setInfo] = useState(false);

  useEffect(() => {
    (async () => {
      const est = await navigator.storage?.estimate?.();
      const persisted = await navigator.storage?.persisted?.();
      setStorage({ used: est?.usage || 0, quota: est?.quota || 0, persisted });
    })();
  }, []);

  if (!data) return null;
  const { settings, reminders } = data;

  const doExport = async () => {
    const blob = await exportBackup();
    const name = `ebla-backup-${new Date().toISOString().slice(0, 10)}.json`;
    if (isNative) { try { await shareFile(name, await blob.text(), 'application/json'); } catch { toast('Could not share the backup'); } return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const doImport = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f || !confirm('Restoring replaces everything in the app (PDFs, notes, history, reminders) with the backup. Continue?')) return;
    try { await importBackup(f); toast('Backup restored'); } catch (err) { toast(err.message || 'Could not read backup'); }
  };
  const protect = async () => {
    const ok = await requestPersistence();
    setStorage({ ...storage, persisted: ok });
    toast(ok ? 'Storage protected' : 'The browser declined — installing the app usually helps');
  };
  const enabled = reminders.filter((r) => r.enabled);
  const remSummary = enabled.length
    ? enabled.map((r) => `${daysLabel(r.days)} ${fmtTime(r.time)}`).slice(0, 2).join(' · ') + (enabled.length > 2 ? ` +${enabled.length - 2}` : '')
    : 'Off';

  return (
    <div className="page">
      <header className="page-head sub">
        <button className="icon-btn" onClick={() => back()} aria-label="Back"><Icon name="back" /></button>
        <h1>Settings</h1>
      </header>

      <Group title="Appearance">
        <div className="sgroup-pad"><ThemePicker compact /></div>
      </Group>

      <Group title="Goals">
        <Row icon="edit" label="Your name">
          <input className="srow-input" type="text" defaultValue={settings.name} key={settings.name} placeholder="Optional" maxLength={40} aria-label="Your name"
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            onBlur={(e) => { const v = e.target.value.trim(); if (v !== settings.name) { setSetting('name', v); toast('Saved'); } }} />
        </Row>
        <Row icon="book" label="Books a year" hint="Books only">
          <Stepper value={settings.goalBooksYear} onSave={(v) => setSetting('goalBooksYear', v)} min={1} max={999} label="Books a year" />
        </Row>
        <Row icon="clock" label="Daily reading" hint="Everything counts">
          <Stepper value={settings.goalMinutesDay} onSave={(v) => setSetting('goalMinutesDay', v)} min={5} max={720} step={5} unit="min" label="Minutes a day" />
        </Row>
      </Group>

      <Group title="Reading">
        <Row icon="bell" label="Reminders" hint={remSummary} onClick={() => go('reminders')} chevron />
        <Row icon="page" label="Page read after">
          <Stepper value={settings.minPageSeconds} onSave={(v) => setSetting('minPageSeconds', v)} min={1} max={120} unit="sec" label="Seconds before a page counts" />
        </Row>
        <Row icon="timer" label="Pause when idle">
          <Stepper value={settings.idleMinutes} onSave={(v) => setSetting('idleMinutes', v)} min={1} max={60} unit="min" label="Idle minutes before the timer pauses" />
        </Row>
        <Row icon="news" label="News stays new">
          <Stepper value={settings.newsOlderDays} onSave={(v) => setSetting('newsOlderDays', v)} min={1} max={365} unit={settings.newsOlderDays === 1 ? 'day' : 'days'} label="Days before an issue moves to Older" />
        </Row>
        <button type="button" className="srow-more" onClick={() => setInfo(!info)} aria-expanded={info}>
          How time is counted <Icon name="down" size={15} style={{ transform: info ? 'rotate(180deg)' : '' }} />
        </button>
        {info && (
          <p className="srow-info">Only while a PDF is open on screen and you've interacted in the last {settings.idleMinutes} min. Visits under 10 seconds are skipped; reopening within 5 minutes continues the same session.</p>
        )}
      </Group>

      <Group title="Your data">
        <Row icon="download" label="Export backup" hint="PDFs, notes and history" onClick={doExport} chevron />
        <Row icon="upload" label="Restore a backup" onClick={() => fileRef.current.click()} chevron />
        {!isNative && storage && !storage.persisted && (
          <Row icon="lock" label="Protect storage" hint="Stop the browser clearing it" onClick={protect} chevron />
        )}
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={doImport} />
      </Group>

      <Group title="Help">
        <Row icon="play" label="Take the tour" chevron onClick={() => { try { localStorage.removeItem('tour-done'); } catch { /* ignore */ } go('home'); setTimeout(() => window.dispatchEvent(new Event('start-tour')), 300); }} />
        <Row icon="sparkle" label="Replay setup" chevron onClick={() => setSettings({ onboarded: false })} />
      </Group>

      <p className="faint small center settings-foot">
        Ebla · offline · stays on this device{storage?.used ? ` · ${fmtSize(storage.used)} used` : ''}
      </p>
    </div>
  );
}

function Group({ title, children }) {
  return (
    <section className="sgroup">
      <h3 className="group-title">{title}</h3>
      <div className="sgroup-card">{children}</div>
    </section>
  );
}

function Row({ icon, label, hint, onClick, chevron, children }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag className={'srow' + (onClick ? ' tap' : '')} onClick={onClick} type={onClick ? 'button' : undefined}>
      <span className="srow-ico"><Icon name={icon} size={18} /></span>
      <span className="srow-text"><b>{label}</b>{hint && <small>{hint}</small>}</span>
      {children}
      {chevron && <Icon name="chevron" size={18} className="srow-chev" />}
    </Tag>
  );
}

/** − value + ; hold a button to keep counting. Saves once you stop. */
function Stepper({ value, onSave, min = 1, max = 999, step = 1, unit, label }) {
  const [v, setV] = useState(value);
  const [text, setText] = useState(null); // while typing
  const hold = useRef(0);
  const vRef = useRef(v); vRef.current = v;
  const pending = useRef(null);
  useEffect(() => { setV(value); }, [value]);
  useEffect(() => {
    if (v === value) return;
    pending.current = v;
    const t = setTimeout(() => { pending.current = null; onSave(v); }, 450);
    return () => clearTimeout(t);
  }, [v]); // eslint-disable-line
  // leaving the page right after a change still saves it
  useEffect(() => () => { clearTimeout(hold.current); if (pending.current !== null) onSave(pending.current); }, []); // eslint-disable-line

  const clamp = (n) => Math.min(max, Math.max(min, n));
  const bump = (d) => setV((x) => clamp((d > 0 ? Math.floor(x / step) + 1 : Math.ceil(x / step) - 1) * step));
  const start = (d) => {
    bump(d);
    let delay = 350;
    const rep = () => {
      bump(d);
      if (d > 0 ? vRef.current >= max : vRef.current <= min) return;
      delay = Math.max(40, delay * 0.72);
      hold.current = setTimeout(rep, delay);
    };
    hold.current = setTimeout(rep, delay);
  };
  const stop = () => clearTimeout(hold.current);
  const commitText = () => {
    if (text === null) return;
    const n = Number(text);
    if (text.trim() && Number.isFinite(n)) setV(clamp(Math.round(n)));
    setText(null);
  };
  const btn = (d) => (
    <button type="button" aria-label={(d > 0 ? 'More' : 'Less') + (label ? ` — ${label}` : '')} disabled={d > 0 ? v >= max : v <= min}
      onPointerDown={(e) => { e.preventDefault(); start(d); }} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); bump(d); } }}
      onContextMenu={(e) => e.preventDefault()}>
      <Icon name={d > 0 ? 'plus' : 'minus'} size={16} stroke={2.4} />
    </button>
  );
  return (
    <div className="num-stepper">
      {btn(-1)}
      <label className="num-stepper-val">
        <input type="text" inputMode="numeric" aria-label={label} value={text ?? String(v)} style={{ width: `${Math.max(2, String(text ?? v).length) + 0.4}ch` }}
          onFocus={(e) => { setText(String(v)); e.target.select(); }}
          onChange={(e) => setText(e.target.value.replace(/[^\d]/g, ''))}
          onBlur={commitText} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
        {unit && <small>{unit}</small>}
      </label>
      {btn(1)}
    </div>
  );
}

export function ThemePicker({ compact = false }) {
  const [theme, setTheme] = useState(loadTheme);
  const updateTheme = (p) => { const t = { ...theme, ...p }; setTheme(t); saveTheme(t); };
  const dark = theme.mode === 'dark' || (theme.mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  return (
    <>
      <div className={'theme-grid' + (compact ? ' compact' : '')}>
        {THEMES.map((t) => {
          const pal = dark ? t.dark : t.light;
          const acc = pal[2] || theme.monoAccent;
          return (
            <button type="button" key={t.id} className={'theme-card' + (theme.theme === t.id ? ' on' : '')} onClick={() => updateTheme({ theme: t.id })} aria-pressed={theme.theme === t.id}>
              <div className="theme-swatch" style={{ background: `radial-gradient(120% 90% at 0% 0%, ${pal[1]}, ${pal[0]})` }}>
                <u /><s /><i style={{ background: acc }} />
              </div>
              <b>{t.label}</b>
              {!compact && <small>{t.desc}</small>}
            </button>
          );
        })}
      </div>
      {theme.theme === 'mono' && (
        <div className="accent-dots" role="radiogroup" aria-label="Accent color">
          {MONO_ACCENTS.map((c) => <button type="button" key={c} role="radio" aria-checked={theme.monoAccent === c} aria-label={c} className={theme.monoAccent === c ? 'on' : ''} style={{ background: c }} onClick={() => updateTheme({ monoAccent: c })} />)}
        </div>
      )}
      <div className="seg" style={{ marginTop: 14 }}>
        {[['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(([m, l]) => (
          <button type="button" key={m} className={theme.mode === m ? 'on' : ''} onClick={() => updateTheme({ mode: m })}>{l}</button>
        ))}
      </div>
    </>
  );
}
