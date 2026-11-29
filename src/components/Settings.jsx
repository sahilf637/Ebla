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

  useEffect(() => {
    (async () => {
      const est = await navigator.storage?.estimate?.();
      const persisted = await navigator.storage?.persisted?.();
      setStorage({ used: est?.usage || 0, quota: est?.quota || 0, persisted });
    })();
  }, []);

  if (!data) return null;
  const { settings, reminders } = data;
  const num = (key, min = 1) => (
    <input type="number" min={min} inputMode="numeric" defaultValue={settings[key]} aria-label={key}
      onBlur={(e) => { const v = Number(e.target.value); if (v >= min && v !== settings[key]) { setSetting(key, v); toast('Saved'); } }} />
  );

  const doExport = async () => {
    const blob = await exportBackup();
    const name = `ebla-backup-${new Date().toISOString().slice(0, 10)}.json`;
    if (isNative) { try { await shareFile(name, await blob.text(), 'application/json'); } catch { toast('Could not share the backup'); } return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ebla-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const doImport = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f || !confirm('Restoring replaces everything currently in the app (PDFs, notes, history, reminders) with the backup. Continue?')) return;
    try { await importBackup(f); toast('Backup restored'); } catch (err) { toast(err.message || 'Could not read backup'); }
  };
  const enabled = reminders.filter((r) => r.enabled);

  return (
    <div className="page">
      <header className="page-head sub">
        <button className="icon-btn" onClick={() => back()} aria-label="Back"><Icon name="back" /></button>
        <h1>Settings</h1>
      </header>

      <section className="card">
        <h3 className="card-title"><Icon name="palette" size={18} /> Appearance</h3>
        <ThemePicker />
      </section>

      <section className="card">
        <h3 className="card-title"><Icon name="target" size={18} /> You & your goals</h3>
        <div className="set-row">
          <div><b>Your name</b><small>Used for the greeting on Home</small></div>
          <input type="text" defaultValue={settings.name} placeholder="Optional" onBlur={(e) => { if (e.target.value !== settings.name) { setSetting('name', e.target.value.trim()); toast('Saved'); } }} />
        </div>
        <div className="set-row"><div><b>Books per year</b><small>Only books count toward this goal</small></div>{num('goalBooksYear')}</div>
        <div className="set-row"><div><b>Minutes per day</b><small>Books, papers and news all count</small></div>{num('goalMinutesDay')}</div>
      </section>

      <section className="card">
        <button className="set-row" style={{ width: '100%', textAlign: 'left', border: 0 }} onClick={() => go('reminders')}>
          <div>
            <b><Icon name="bell" size={16} /> Reminders</b>
            <small>{enabled.length ? enabled.map((r) => `${daysLabel(r.days)} ${fmtTime(r.time)}`).slice(0, 2).join(' · ') + (enabled.length > 2 ? ` +${enabled.length - 2}` : '') : 'None set'}</small>
          </div>
          <Icon name="chevron" size={18} />
        </button>
      </section>

      <section className="card">
        <h3 className="card-title"><Icon name="clock" size={18} /> Tracking</h3>
        <div className="set-row"><div><b>Count a page as read after</b><small>Seconds spent on the page</small></div>{num('minPageSeconds')}</div>
        <div className="set-row"><div><b>Pause the timer after</b><small>Minutes with no scrolling, tapping or mouse movement</small></div>{num('idleMinutes')}</div>
        <div className="set-row"><div><b>Newsstand: “recent” means</b><small>Days before an issue moves to Older</small></div>{num('newsOlderDays')}</div>
        <p className="muted small" style={{ margin: '10px 0 0' }}>Time only counts while the reader is open and on screen and you've interacted within the pause limit. Visits under 10 seconds are ignored, and re-opening the same item within 5 minutes continues the same session.</p>
      </section>

      <section className="card">
        <h3 className="card-title"><Icon name="download" size={18} /> Backup</h3>
        <p className="muted small" style={{ marginTop: 0 }}>Your PDFs and reading data live only in this browser, on this device. Export a backup now and then, and use it to move to another device.</p>
        <div className="row gap">
          <button className="btn grow" onClick={doExport}><Icon name="download" size={18} /> Export</button>
          <button className="btn grow" onClick={() => fileRef.current.click()}><Icon name="upload" size={18} /> Restore</button>
        </div>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={doImport} />
        {storage && (
          <p className="muted small" style={{ marginBottom: 0 }}>
            Using {fmtSize(storage.used)}{storage.quota ? ` of ~${fmtSize(storage.quota)}` : ''}.{' '}
            {storage.persisted ? 'Protected from automatic cleanup.' : (
              <button className="link" onClick={async () => { const ok = await requestPersistence(); setStorage({ ...storage, persisted: ok }); toast(ok ? 'Storage protected' : 'The browser declined — installing the app usually helps.'); }}>Protect from cleanup</button>
            )}
          </p>
        )}
      </section>

      <section className="card">
        <h3 className="card-title"><Icon name="sparkle" size={18} /> Getting started</h3>
        <div className="row gap">
          <button className="btn grow" onClick={() => { try { localStorage.removeItem('tour-done'); } catch { /* ignore */ } go('home'); setTimeout(() => window.dispatchEvent(new Event('start-tour')), 300); }}><Icon name="play" size={16} /> Take the tour</button>
          <button className="btn grow" onClick={() => setSettings({ onboarded: false })}><Icon name="sparkle" size={16} /> Replay setup</button>
        </div>
      </section>

      <p className="faint small center" style={{ marginTop: 20 }}>Ebla · works offline · your data stays on this device</p>
    </div>
  );
}

export function ThemePicker() {
  const [theme, setTheme] = useState(loadTheme);
  const updateTheme = (p) => { const t = { ...theme, ...p }; setTheme(t); saveTheme(t); };
  const dark = theme.mode === 'dark' || (theme.mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  return (
    <>
      <div className="theme-grid">
        {THEMES.map((t) => {
          const pal = dark ? t.dark : t.light;
          const acc = pal[2] || theme.monoAccent;
          return (
            <button type="button" key={t.id} className={'theme-card' + (theme.theme === t.id ? ' on' : '')} onClick={() => updateTheme({ theme: t.id })} aria-pressed={theme.theme === t.id}>
              <div className="theme-swatch" style={{ background: `radial-gradient(120% 90% at 0% 0%, ${pal[1]}, ${pal[0]})` }}>
                <u /><s /><i style={{ background: acc }} />
              </div>
              <b>{t.label}</b>
              <small>{t.desc}</small>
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
