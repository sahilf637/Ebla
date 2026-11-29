import { useState } from 'react';
import { useDB, getAll, getSettings, KINDS } from '../db';
import { computeStats, activitySeries, monthlyRecaps, fmtDuration, mixByKind, startOfDay } from '../stats';
import { BarChart, Heatmap, Ring } from './charts';
import { Cover, Icon, go } from './ui';

const MONTHS = 'January February March April May June July August September October November December'.split(' ');

export default function Stats() {
  const data = useDB(async () => ({ sessions: await getAll('sessions'), books: await getAll('books'), settings: await getSettings() }));
  const [kind, setKind] = useState('all');
  const [period, setPeriod] = useState('week');
  const [offset, setOffset] = useState(0);
  const [metric, setMetric] = useState('minutes');
  const [year, setYear] = useState(new Date().getFullYear());
  const [tab, setTab] = useState('activity');

  if (!data) return null;
  const { settings } = data;
  const kindById = Object.fromEntries(data.books.map((b) => [b.id, b.kind || 'book']));
  const books = kind === 'all' ? data.books : data.books.filter((b) => b.kind === kind);
  const sessions = kind === 'all' ? data.sessions : data.sessions.filter((s) => kindById[s.bookId] === kind);
  const all = computeStats(data.sessions, data.books, settings); // goals & streaks always count everything
  const s = computeStats(sessions, books, settings);
  const series = activitySeries(s.daily, period, offset, metric);
  const recaps = monthlyRecaps(sessions, books, year, settings.minPageSeconds * 1000);
  const fmt = metric === 'minutes' ? (v) => (v >= 120 ? `${Math.round(v / 6) / 10}h` : `${Math.round(v)}m`) : (v) => String(Math.round(v));
  const todayMin = Math.round(all.todayMs / 60000);
  const finished = books.filter((b) => b.status === 'finished').length;
  const hourPoints = s.hours.map((ms, h) => ({ key: h % 6 === 0 ? `${h}:00` : '', full: `${h}:00 – ${h + 1}:00`, value: Math.round(ms / 60000) }));
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const weekdayPoints = [1, 2, 3, 4, 5, 6, 0].map((d) => ({ key: dayNames[d], full: dayNames[d], value: Math.round(s.weekdays[d] / 60000) }));
  const peakHour = s.hours.indexOf(Math.max(...s.hours));
  const mix = mixByKind(data.sessions, data.books, startOfDay(Date.now()) - 29 * 86400000);
  const mixTotal = mix.book + mix.paper + mix.news;
  const noun = kind === 'all' ? 'items' : KINDS.find((k) => k.id === kind).plural.toLowerCase();

  return (
    <div className="page">
      <header className="page-head"><h1>Statistics</h1></header>

      <div className="goal-row">
        <button className="goal-card" onClick={() => go('settings')}>
          <Ring value={all.finishedThisYear} max={settings.goalBooksYear}><Icon name="target" size={18} /></Ring>
          <div><b>{all.finishedThisYear} / {settings.goalBooksYear}</b><span>books in {new Date().getFullYear()}</span></div>
        </button>
        <button className="goal-card" onClick={() => go('settings')}>
          <Ring value={todayMin} max={settings.goalMinutesDay}><Icon name="clock" size={18} /></Ring>
          <div><b>{todayMin} / {settings.goalMinutesDay} min</b><span>read today</span></div>
        </button>
      </div>
      <div className="streak-card">
        <div><b>🔥 {all.streak}</b><small>day streak</small></div>
        <div><b>{all.longestStreak}</b><small>longest streak</small></div>
        <div><b>{all.daysRead}</b><small>days read</small></div>
      </div>

      <div className="chips" role="radiogroup" aria-label="Show stats for">
        {[{ id: 'all', plural: 'Everything' }, ...KINDS].map((k) => (
          <button key={k.id} role="radio" aria-checked={kind === k.id} className={'chip' + (kind === k.id ? ' on' : '')} onClick={() => setKind(k.id)}>
            {k.id !== 'all' && <span className="kind-dot" style={{ background: k.color }} />}{k.plural}
          </button>
        ))}
      </div>

      <div className="tabs">
        {[['activity', 'Activity'], ['habits', 'Habits'], ['recaps', 'Recaps']].map(([id, l]) => (
          <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{l}</button>
        ))}
      </div>

      {tab === 'activity' && (
        <>
          <section className="card">
            <div className="card-head">
              <div className="hero-num"><b>{metric === 'minutes' ? fmtDuration(series.total * 60000) : series.total}</b><span>{metric === 'minutes' ? 'read' : 'pages'}</span></div>
              <div className="seg sm">
                <button className={metric === 'minutes' ? 'on' : ''} onClick={() => setMetric('minutes')}>Time</button>
                <button className={metric === 'pages' ? 'on' : ''} onClick={() => setMetric('pages')}>Pages</button>
              </div>
            </div>
            <BarChart points={series.points} format={fmt} unit={metric === 'pages' ? ' pages' : ''} />
            <div className="chart-ctl">
              <div className="seg sm">
                {['week', 'month', 'year'].map((p) => <button key={p} className={period === p ? 'on' : ''} onClick={() => { setPeriod(p); setOffset(0); }}>{p[0].toUpperCase() + p.slice(1)}</button>)}
              </div>
              <div className="pager">
                <button className="icon-btn sm" onClick={() => setOffset(offset - 1)} aria-label="Previous"><Icon name="back" size={16} /></button>
                <span>{series.label}</span>
                <button className="icon-btn sm" onClick={() => setOffset(Math.min(0, offset + 1))} disabled={offset === 0} aria-label="Next"><Icon name="chevron" size={16} /></button>
              </div>
            </div>
          </section>

          {kind === 'all' && (
            <section className="card">
              <h3 className="card-title">Reading mix <small className="muted" style={{ fontWeight: 600 }}>· last 30 days</small></h3>
              {mixTotal > 0 ? (
                <>
                  <div className="mix-bar" role="img" aria-label={KINDS.map((k) => `${k.plural} ${Math.round((mix[k.id] / mixTotal) * 100)}%`).join(', ')}>
                    {KINDS.map((k) => mix[k.id] > 0 && <span key={k.id} style={{ width: `${(mix[k.id] / mixTotal) * 100}%`, background: k.color }} title={`${k.plural}: ${fmtDuration(mix[k.id])}`} />)}
                  </div>
                  <div className="mix-legend">
                    {KINDS.map((k) => (
                      <div key={k.id}>
                        <span className="row"><span className="kind-dot" style={{ background: k.color }} />{k.plural}</span>
                        <b>{fmtDuration(mix[k.id])}</b>
                        <small className="muted">{Math.round((mix[k.id] / mixTotal) * 100)}%</small>
                      </div>
                    ))}
                  </div>
                </>
              ) : <p className="muted" style={{ margin: 0 }}>Read something and your split between books, papers and news shows up here.</p>}
            </section>
          )}

          <div className="tiles" style={{ marginTop: 12 }}>
            <div className="tile"><small>In library</small><b>{books.length}</b><em>{noun}</em></div>
            <div className="tile"><small>Finished</small><b>{finished}</b><em>{books.filter((b) => b.status === 'reading').length} in progress</em></div>
            <div className="tile"><small>Pages read</small><b>{s.totalPages.toLocaleString()}</b><em>all time</em></div>
            <div className="tile"><small>Time read</small><b>{fmtDuration(s.totalMs, true)}</b><em>{s.sessionsCount} sessions</em></div>
            <div className="tile"><small>Reading speed</small><b>{s.pagesPerHour ?? '—'}</b><em>pages per hour</em></div>
            <div className="tile"><small>Per reading day</small><b>{fmtDuration(s.avgPerDay)}</b><em>on average</em></div>
          </div>
        </>
      )}

      {tab === 'habits' && (
        <>
          <section className="card">
            <h3 className="card-title">Reading calendar</h3>
            <Heatmap daily={s.daily} />
          </section>
          <section className="card">
            <h3 className="card-title">Time of day {s.totalMs > 0 && <small className="muted" style={{ fontWeight: 600 }}>· most around {peakHour}:00</small>}</h3>
            <BarChart points={hourPoints} height={140} unit=" min" format={(v) => `${Math.round(v)}`} />
          </section>
          <section className="card">
            <h3 className="card-title">Day of week</h3>
            <BarChart points={weekdayPoints} height={140} unit=" min" format={(v) => `${Math.round(v)}`} />
          </section>
        </>
      )}

      {tab === 'recaps' && (
        <>
          <div className="pager center-row">
            <button className="icon-btn sm" onClick={() => setYear(year - 1)} aria-label="Previous year"><Icon name="back" size={16} /></button>
            <b>{year}</b>
            <button className="icon-btn sm" onClick={() => setYear(year + 1)} disabled={year >= new Date().getFullYear()} aria-label="Next year"><Icon name="chevron" size={16} /></button>
          </div>
          {recaps.map((m) => (
            <section key={m.month} className="card recap">
              <h3 className="card-title">{MONTHS[m.month]}</h3>
              <div className="recap-nums">
                <div><b>{fmtDuration(m.ms)}</b><small>read</small></div>
                <div><b>{m.pages}</b><small>pages</small></div>
                <div><b>{m.days}</b><small>days</small></div>
                <div><b>{m.finished.length}</b><small>finished</small></div>
              </div>
              {(m.topBook || m.finished.length > 0) && (
                <div className="recap-books">
                  {m.topBook && <div className="recap-top"><Cover book={m.topBook} width={44} onClick={() => go('book/' + m.topBook.id)} /><div><small className="muted">Most read</small><b className="clamp2">{m.topBook.title}</b></div></div>}
                  {m.finished.map((b) => <Cover key={b.id} book={b} width={44} onClick={() => go('book/' + b.id)} />)}
                </div>
              )}
            </section>
          ))}
          {!recaps.length && <p className="empty-note">No reading recorded in {year} yet.</p>}
        </>
      )}
    </div>
  );
}
