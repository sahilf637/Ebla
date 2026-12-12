import { useEffect, useState } from 'react';
import { useRoute, go, back, currentRoute, closeTopLayer, Icon, Toaster, ErrorBoundary } from './components/ui';
import Home from './components/Home';
import Library, { PublicationPage } from './components/Library';
import BookDetail from './components/BookDetail';
import Reader from './components/Reader';
import Stats from './components/Stats';
import NotesPage from './components/NotesPage';
import Settings from './components/Settings';
import Reminders from './components/Reminders';
import AddBook from './components/AddBook';
import Onboarding from './components/Onboarding';
import Tour from './components/Tour';
import { useReminderScheduler } from './reminders';
import { useDB, getSettings } from './db';
import { hideBootScreen, onBackButton, minimizeApp } from './native';
import { preloadArt } from './theme';

const tabs = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'library', label: 'Library', icon: 'library' },
  { id: 'add' },
  { id: 'stats', label: 'Stats', icon: 'stats' },
  { id: 'notes', label: 'Notes', icon: 'notes' },
];

export default function App() {
  const [view, id] = useRoute();
  const [adding, setAdding] = useState(null); // null | {kind}
  const settings = useDB(getSettings);
  useReminderScheduler();

  // keep the loading screen up until the first screen is fully drawn: its data, fonts and shelf art
  const ready = !!settings;
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    const drawn = new Promise((res) => {
      const t0 = performance.now();
      const look = () => {
        if (!alive) return;
        if (document.querySelector('#root .page, #root .reader, #root .onboard, #root .crash') || performance.now() - t0 > 2500) res();
        else requestAnimationFrame(look);
      };
      look();
    });
    const assets = Promise.race([Promise.all([document.fonts?.ready, preloadArt()]), new Promise((r) => setTimeout(r, 1500))]);
    Promise.all([drawn, assets]).then(() => requestAnimationFrame(() => requestAnimationFrame(hideBootScreen)));
    return () => { alive = false; };
  }, [ready]);

  // Android back button (and Escape): close what's open, then go up a level; on Home, leave the app
  useEffect(() => {
    const up = () => {
      if (closeTopLayer()) return;
      const [v, i] = currentRoute();
      if (v === 'read' && i) back('book/' + i);
      else if (v === 'book') back('library');
      else if (v === 'pub') back('library/news');
      else if (v === 'settings' || v === 'reminders') back('home');
      else if (v !== 'home') location.replace('#/home');
      else minimizeApp();
    };
    let off = () => {};
    onBackButton(up).then((f) => { off = f; });
    const esc = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (closeTopLayer()) { e.preventDefault(); return; }
      if (currentRoute()[0] === 'read') { e.preventDefault(); up(); }
    };
    window.addEventListener('keydown', esc);
    return () => { off(); window.removeEventListener('keydown', esc); };
  }, []);

  if (!settings) return null;
  if (!settings.onboarded) {
    return (
      <>
        <ErrorBoundary><Onboarding onDone={(tour) => {
          go('home');
          if (tour) setTimeout(() => window.dispatchEvent(new Event('start-tour')), 450);
        }} /></ErrorBoundary>
        <Toaster />
      </>
    );
  }
  if (view === 'read' && id) return <><ErrorBoundary resetKey={id}><Reader bookId={id} /></ErrorBoundary><Toaster /></>;

  const openAdd = (kind) => setAdding({ kind });
  let page;
  if (view === 'book' && id) page = <BookDetail bookId={id} />;
  else if (view === 'library') page = <Library room={id || 'books'} onAdd={openAdd} />;
  else if (view === 'pub' && id) page = <PublicationPage name={id} onAdd={openAdd} />;
  else if (view === 'stats') page = <Stats />;
  else if (view === 'notes') page = <NotesPage />;
  else if (view === 'settings') page = <Settings />;
  else if (view === 'reminders') page = <Reminders />;
  else page = <Home onAdd={openAdd} />;

  const active = view === 'book' || view === 'pub' ? 'library' : ['settings', 'reminders'].includes(view) ? 'home' : view;

  return (
    <div className="app">
      <main className="main" key={view + (id || '')}><ErrorBoundary resetKey={view + id}>{page}</ErrorBoundary></main>
      <nav className="bottom-nav" aria-label="Main">
        {tabs.map((t) => t.id === 'add' ? (
          <button key="add" data-tour="fab" className="fab" onClick={() => openAdd()} aria-label="Add something to read"><Icon name="plus" size={26} stroke={2.4} /></button>
        ) : (
          <button key={t.id} data-tour={'nav-' + t.id} className={'nav-btn' + (active === t.id ? ' active' : '')} onClick={() => go(t.id)} aria-current={active === t.id ? 'page' : undefined}>
            <Icon name={t.icon} stroke={active === t.id ? 2.3 : 1.9} />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
      <AddBook open={!!adding} defaultKind={adding?.kind} onClose={() => setAdding(null)} />
      <Tour />
      <Toaster />
    </div>
  );
}
