import { useState } from 'react';
import { useDB, getAll, getSettings, KINDS } from '../db';
import { computeStats, activitySeries, monthlyRecaps, fmtDuration, mixByKind, startOfDay, yearPace, libraryStats, peakWindow, SESSION_BINS } from '../stats';
import { BarChart, Heatmap, Ring, niceMax } from './charts';
import { Cover, Icon, go, fmtDate } from './ui';

const minFmt = (v) => (v >= 6000 ? `${Math.round(v / 60)}h` : v >= 120 || (v >= 60 && v % 30 === 0) ? `${Math.round(v / 6) / 10}h` : `${Math.round(v)}m`);
// minute axes switch to round hours once they pass two hours
const minNice = (v) => {
  if (v < 120) return niceMax(v);
  const h = v / 60;
  return ([2, 3, 4, 6, 8, 10, 12].find((n) => n >= h) ?? niceMax(h)) * 60;
};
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
  const prevSeries = activitySeries(s.daily, period, offset - 1, metric);
  const delta = prevSeries.total > 0 ? (series.total - prevSeries.total) / prevSeries.total : null;
  const recaps = monthlyRecaps(sessions, books, year, settings.minPageSeconds * 1000);
  const fmt = metric === 'minutes' ? (v) => minFmt(v) : (v) => (v >= 10000 ? `${Math.round(v / 100) / 10}k` : String(Math.round(v)));
  const todayMin = Math.round(all.todayMs / 60000);
  const lib = libraryStats(books);
  const pace = yearPace(all.finishedThisYear, settings.goalBooksYear);
  const hourPoints = s.hours.map((ms, h) => ({ key: h % 6 === 0 ? `${h}:00` : '', full: `${h}:00 – ${h + 1}:00`, value: Math.round(ms / 60000) }));
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const weekdayPoints = [1, 2, 3, 4, 5, 6, 0].map((d) => ({ key: dayNames[d], full: dayNames[d], value: Math.round(s.weekdays[d] / 60000) }));
  const bestDay = s.weekdays.some((v) => v > 0) ? ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'][s.weekdays.indexOf(Math.max(...s.weekdays))] : null;
  const peak = peakWindow(s.hours);
  const binPoints = SESSION_BINS.map((b, i) => ({ key: b.label, full: `${b.label} sessions`, value: s.sessionBins[i] }));
  const timedSessions = s.sessionBins.reduce((a, b) => a + b, 0);
  const deepShare = timedSessions ? (s.sessionBins[2] + s.sessionBins[3] + s.sessionBins[4]) / timedSessions : null;
  const mix = mixByKind(data.sessions, data.books, startOfDay(Date.now()) - 29 * 86400000);
  const mixTotal = mix.book + mix.paper + mix.news;
  const noun = kind === 'all' ? 'items' : KINDS.find((k) => k.id === kind).plural.toLowerCase();
  const periodWord = { week: 'week', month: 'month', year: 'year' }[period];
  const yearTotals = recaps.reduce((a, m) => ({ ms: a.ms + m.ms, pages: a.pages + m.pages, days: a.days + m.days, finished: a.finished + m.finished.length }), { ms: 0, pages: 0, days: 0, finished: 0 });
  const paceText = pace.status === 'done' ? 'Goal reached 🎉' : pace.diff === 0 ? 'On track' : pace.diff > 0 ? `${pace.diff} ahead of pace` : `${-pace.diff} behind pace`;
  const big = (ms) => fmtDuration(ms, ms >= 100 * 3600000);

  return (
    <div className="page">
      <header className="page-head"><h1>Statistics</h1></header>

      <div className="goal-row">
        <button className="goal-card" onClick={() => go('settings')} aria-label="Yearly books goal">
          <Ring value={all.finishedThisYear} max={settings.goalBooksYear} size={46} stroke={5}><Icon name="target" size={16} /></Ring>
          <div className="gc-text"><b>{all.finishedThisYear}<span className="of">/{settings.goalBooksYear}</span></b><span>books in {new Date().getFullYear()}</span></div>
          <small className={'pace ' + pace.status}>{paceText}</small>
        </button>
        <button className="goal-card" onClick={() => go('settings')} aria-label="Daily minutes goal">
          <Ring value={todayMin} max={settings.goalMinutesDay} size={46} stroke={5}><Icon name="clock" size={16} /></Ring>
          <div className="gc-text"><b>{todayMin}<span className="of">/{settings.goalMinutesDay}</span></b><span>min today</span></div>
          <small className={'pace ' + (todayMin >= settings.goalMinutesDay ? 'done' : 'ahead')}>{todayMin >= settings.goalMinutesDay ? 'Done for today ✓' : `${settings.goalMinutesDay - todayMin} min to go`}</small>
        </button>
      </div>
      <div className="streak-card">
        <div><b>🔥 {all.streak}</b><small>day streak</small></div>
        <div><b>{all.longestStreak}</b><small>best streak</small></div>
        <div className="week-goal" title="Days you hit your daily minutes goal, last 7 days">
          <span className="week-dots">
            {all.lastWeek.map((d, i) => <i key={d.key} className={(d.met ? 'met' : d.ms > 0 ? 'some' : '') + (i === 6 ? ' today' : '')} title={`${new Date(d.t).toLocaleDateString(undefined, { weekday: 'long' })}: ${Math.round(d.ms / 60000)} min`}>{'SMTWTFS'[new Date(d.t).getDay()]}</i>)}
          </span>
          <small>goal met {all.goalDaysWeek}/7</small>
        </div>
      </div>

      <div className="chips" role="radiogroup" aria-label="Show stats for">
        {[{ id: 'all', plural: 'Everything' }, ...KINDS].map((k) => (
          <button key={k.id} role="radio" aria-checked={kind === k.id} className={'chip' + (kind === k.id ? ' on' : '')} onClick={() => setKind(k.id)}>
            {k.id !== 'all' && <span className="kind-dot" style={{ background: k.color }} />}{k.plural}
          </button>
        ))}
      </div>

      <div className="tabs">
        {[['activity', 'Activity'], ['habits', 'Habits'], ['recaps', 'Year']].map(([id, l]) => (
          <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{l}</button>
        ))}
      </div>

      {tab === 'activity' && (
        <>
          <section className="card">
            <div className="card-head">
              <div>
                <div className="hero-num"><b>{metric === 'minutes' ? fmtDuration(series.total * 60000) : series.total}</b><span>{metric === 'minutes' ? 'read' : 'pages'}</span></div>
                {delta !== null && Math.abs(delta) >= 0.01 && (
                  <span className={'delta ' + (delta > 0 ? 'up' : 'down')}>{delta > 0 ? '▲' : '▼'} {Math.round(Math.abs(delta) * 100)}% vs last {periodWord}</span>
                )}
                {delta === null && series.total > 0 && <span className="delta up">First reading this {periodWord} on record</span>}
              </div>
              <div className="seg sm">
                <button className={metric === 'minutes' ? 'on' : ''} onClick={() => setMetric('minutes')}>Time</button>
                <button className={metric === 'pages' ? 'on' : ''} onClick={() => setMetric('pages')}>Pages</button>
              </div>
            </div>
            <BarChart points={series.points} format={fmt} unit={metric === 'pages' ? ' pages' : ''} nice={metric === 'minutes' ? minNice : niceMax} />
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

          <h3 className="group-title">Totals</h3>
          <div className="tiles">
            <div className="tile"><small>Time read</small><b>{fmtDuration(s.totalMs, true)}</b><em>{s.sessionsCount} sessions</em></div>
            <div className="tile"><small>Pages read</small><b>{s.totalPages.toLocaleString()}</b><em>{settings.minPageSeconds}s+ on a page</em></div>
            <div className="tile"><small>Reading days</small><b>{s.daysRead}</b><em>{fmtDuration(s.avgPerDay)} a day on average</em></div>
            <div className="tile"><small>Reading speed</small><b>{s.pagesPerHour ?? '—'}</b><em>{s.pagesPerHour ? 'pages an hour' : 'needs 10 min of reading'}</em></div>
          </div>
          <h3 className="group-title">Focus</h3>
          <div className="tiles">
            <div className="tile"><small>Typical session</small><b>{s.avgSessionMs ? fmtDuration(s.avgSessionMs) : '—'}</b><em>{s.pagesPerSession ? `${Math.round(s.pagesPerSession)} pages a sitting` : 'average sitting'}</em></div>
            <div className="tile"><small>Longest session</small><b>{s.longestSession ? fmtDuration(s.longestSession.activeMs) : '—'}</b><em>{s.longestSession ? fmtDate(s.longestSession.start) : 'no sessions yet'}</em></div>
            <div className="tile"><small>Deep sessions</small><b>{deepShare === null ? '—' : `${Math.round(deepShare * 100)}%`}</b><em>sittings over 15 min</em></div>
          </div>
          <h3 className="group-title">Library</h3>
          <div className="tiles">
            <div className="tile"><small>In library</small><b>{books.length}</b><em>{books.filter((b) => b.status === 'reading').length} {noun} in progress</em></div>
            <div className="tile"><small>Finished</small><b>{lib.finished}</b><em>{lib.abandoned} abandoned</em></div>
            <div className="tile"><small>Completion rate</small><b>{lib.completion === null ? '—' : `${Math.round(lib.completion * 100)}%`}</b><em>finished vs abandoned</em></div>
            <div className="tile"><small>Time to finish</small><b>{lib.medianDaysToFinish ?? '—'}{lib.medianDaysToFinish ? <em> days</em> : null}</b><em>typical, start → finish</em></div>
          </div>
          <p className="faint small measure-note">Time counts while a PDF is on screen and you've interacted in the last {settings.idleMinutes} min.</p>
        </>
      )}

      {tab === 'habits' && (
        <>
          <section className="card">
            <h3 className="card-title">Reading calendar</h3>
            <Heatmap daily={s.daily} />
          </section>
          <section className="card">
            <h3 className="card-title">Time of day</h3>
            {peak && <p className="insight">You read most in the <b>{peak.part}</b> · {peak.from}–{peak.to} holds {Math.round(peak.share * 100)}% of your reading.</p>}
            <BarChart points={hourPoints} height={140} format={minFmt} nice={minNice} />
          </section>
          <section className="card">
            <h3 className="card-title">Day of week</h3>
            {bestDay && <p className="insight"><b>{bestDay}</b> are your biggest reading days.</p>}
            <BarChart points={weekdayPoints} height={140} format={minFmt} nice={minNice} />
          </section>
          <section className="card">
            <h3 className="card-title">Session length</h3>
            {timedSessions > 0 && <p className="insight">A typical sitting lasts <b>{fmtDuration(s.avgSessionMs)}</b>{deepShare !== null && <> · {Math.round(deepShare * 100)}% go past 15 minutes</>}.</p>}
            <BarChart points={binPoints} height={130} unit=" sessions" format={(v) => `${Math.round(v)}`} />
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
          {recaps.length > 0 && (
            <section className="card year-card">
              <h3 className="card-title">{year === new Date().getFullYear() ? `${year} so far` : `${year} in review`}</h3>
              <div className="recap-nums">
                <div><b>{big(yearTotals.ms)}</b><small>read</small></div>
                <div><b>{yearTotals.pages.toLocaleString()}</b><small>pages</small></div>
                <div><b>{yearTotals.days}</b><small>days</small></div>
                <div><b>{yearTotals.finished}</b><small>finished</small></div>
              </div>
            </section>
          )}
          {recaps.map((m) => (
            <section key={m.month} className="card recap">
              <h3 className="card-title">{MONTHS[m.month]}</h3>
              <div className="recap-nums">
                <div><b>{fmtDuration(m.ms, m.ms >= 10 * 3600000)}</b><small>read</small></div>
                <div><b>{m.pages.toLocaleString()}</b><small>pages</small></div>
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
