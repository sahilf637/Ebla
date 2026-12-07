import { useState } from 'react';
import { useDB, getAll, getSettings, kindOf, progressOf } from '../db';
import { computeStats, fmtDuration, timeLeftMs } from '../stats';
import { plannedToday, fmtTime } from '../reminders';
import { Cover, Icon, KindDot, Progress, go, greeting } from './ui';
import { Ring } from './charts';
import { Bookcase } from './Bookcase';
import { Kiosk, groupNews } from './Library';
import { NOOK_URL } from '../theme';

const byRecent = (a, b) => (b.lastOpenedAt || b.addedAt) - (a.lastOpenedAt || a.addedAt);
const openItem = (b) => go(b.source === 'pdf' ? 'read/' + b.id : 'book/' + b.id);

export default function Home({ onAdd }) {
  const data = useDB(async () => ({
    books: await getAll('books'), sessions: await getAll('sessions'), settings: await getSettings(), reminders: await getAll('reminders'),
  }));
  const [dismissed, setDismissed] = useState(() => { try { return localStorage.getItem('plan-dismissed') === new Date().toDateString(); } catch { return false; } });
  if (!data) return <div className="page" />;
  const { books, sessions, settings, reminders } = data;
  const minMs = settings.minPageSeconds * 1000;
  const s = computeStats(sessions, books, settings);
  const reading = books.filter((b) => b.status === 'reading').sort(byRecent);
  const hero = reading.find((b) => b.source === 'pdf') || reading[0];
  const others = reading.filter((b) => b !== hero && b.kind !== 'news');
  const news = groupNews(books);
  const upNext = books.filter((b) => b.status === 'want' && b.kind === 'book').sort((a, b) => b.addedAt - a.addedAt);
  const todayMin = Math.round(s.todayMs / 60000);
  const plan = !dismissed && plannedToday(reminders, s.todayMs, settings.goalMinutesDay);
  const name = settings.name?.trim();

  return (
    <div className="page">
      <div className="greet">
        <div className="avatar" aria-hidden="true">{name ? name[0].toUpperCase() : <Icon name="book" size={22} />}</div>
        <div className="greet-text">
          <small>{greeting()}</small>
          <b>{name || 'Reader'} {s.streak > 0 && <span title={`${s.streak}-day streak`}>· 🔥 {s.streak}</span>}</b>
        </div>
        <button className="icon-btn" data-tour="bell" onClick={() => go('reminders')} aria-label="Reminders">
          <Icon name="bell" size={20} />
          {reminders.some((r) => r.enabled) && <i className="dot" />}
        </button>
        <button className="icon-btn" onClick={() => go('settings')} aria-label="Settings"><Icon name="settings" size={20} /></button>
      </div>

      <h1 className="home-title">Read &amp; <em>grow</em></h1>

      {!books.length ? (
        <div className="card empty" data-tour="home-main">
          <img className="pixel nook" src={NOOK_URL} alt="" />
          <h2>Your shelf is empty</h2>
          <p>Add a PDF — a book, a research paper or today's newspaper. Reading time, pages and streaks are tracked automatically.</p>
          <button className="btn primary" onClick={() => onAdd()}><Icon name="upload" size={18} /> Add your first PDF</button>
        </div>
      ) : hero ? (
        <button className="hero" data-tour="home-main" onClick={() => openItem(hero)}>
          <div className="hero-top">
            <span className="hero-label">Continue reading</span>
            <span className="hero-go"><Icon name="arrow" size={20} /></span>
          </div>
          <div className="hero-body">
            <Cover book={hero} width={92} />
            <div className="hero-info">
              <span className="row gap" style={{ gap: 6 }}><KindDot kind={hero.kind} /><small className="muted">{kindOf(hero.kind).label}</small></span>
              <h3 className="clamp2">{hero.title}</h3>
              {hero.author && <span className="muted clamp1">{hero.author}</span>}
              <span className="muted">{!hero.totalPages ? 'Pages unknown' : hero.currentPage ? `Page ${hero.currentPage} of ${hero.totalPages}` : `Not started · ${hero.totalPages} pages`}</span>
            </div>
          </div>
          <div className="hero-foot">
            <Progress value={progressOf(hero)} />
            <small>{Math.round(progressOf(hero) * 100)}%{timeLeftMs(hero, sessions, minMs, s.pagesPerHour || 30) ? ` · ${fmtDuration(timeLeftMs(hero, sessions, minMs, s.pagesPerHour || 30))} left` : ''}</small>
            <span className="play-btn"><Icon name="play" size={20} fill stroke={0} /></span>
          </div>
        </button>
      ) : (
        <button className="hero" data-tour="home-main" onClick={() => go('library/books')}>
          <div className="hero-top"><span className="hero-label">Nothing in progress</span><span className="hero-go"><Icon name="arrow" size={20} /></span></div>
          <div className="hero-body"><div className="hero-info"><h3>Pick your next read</h3><span className="muted">Open your library and start something from Want to Read.</span></div></div>
        </button>
      )}

      {plan && (
        <div className="plan-banner">
          <Icon name="bell" size={20} />
          <div className="grow"><b>You planned to read at {fmtTime(plan.time)}</b><small>{todayMin} of {settings.goalMinutesDay} min done today</small></div>
          {hero && <button className="btn accent sm" onClick={() => openItem(hero)}>Start</button>}
          <button className="icon-btn sm" aria-label="Dismiss" onClick={() => { setDismissed(true); try { localStorage.setItem('plan-dismissed', new Date().toDateString()); } catch { /* ignore */ } }}><Icon name="close" size={16} /></button>
        </div>
      )}

      {books.length > 0 && (
        <div className="today-strip">
          <button className="today-cell" onClick={() => go('stats')}>
            <Ring value={todayMin} max={settings.goalMinutesDay} size={40} stroke={5}><span /></Ring>
            <div><b>{todayMin}<small className="u"> min</small></b><small>of {settings.goalMinutesDay} today</small></div>
          </button>
          <div className="today-cell"><span className="ico"><Icon name="paper" size={17} /></span><div><b>{s.todayPages}</b><small>pages today</small></div></div>
          <div className="today-cell"><span className="ico"><Icon name="flame" size={17} /></span><div><b>{s.streak}</b><small>day streak</small></div></div>
        </div>
      )}

      {others.length > 0 && (
        <section className="section">
          <div className="section-head"><h2>Also reading</h2><button className="link" onClick={() => go('library/books')}>Library</button></div>
          <Bookcase rows={[{ id: 'reading', label: `In progress`, books: others, onMore: () => go('library/books') }]} onOpen={openItem} />
        </section>
      )}

      {news.length > 0 && (
        <section className="section">
          <div className="section-head"><h2>Newsstand</h2><button className="link" onClick={() => go('library/news')}>See all</button></div>
          <Kiosk cards={news} compact />
        </section>
      )}

      {upNext.length > 0 && (
        <section className="section">
          <div className="section-head"><h2>Up next</h2><button className="link" onClick={() => go('library/books')}>Library</button></div>
          <Bookcase rows={[{ id: 'want', label: 'Want to read', books: upNext, onMore: () => go('library/books') }]} onOpen={(b) => go('book/' + b.id)} />
        </section>
      )}
    </div>
  );
}
