import { useEffect, useState } from 'react';
import { useRoute, go, Icon, Toaster } from './components/ui';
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
import { hideSplash } from './native';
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

  // keep the launch splash up until the first screen is fully drawn: data, fonts and shelf art
  const ready = !!settings;
  useEffect(() => {
    if (!ready) return;
    const drawn = Promise.all([document.fonts?.ready, preloadArt()]);
    Promise.race([drawn, new Promise((r) => setTimeout(r, 1200))])
      .then(() => requestAnimationFrame(() => requestAnimationFrame(hideSplash)));
  }, [ready]);

  if (!settings) return null;
  if (!settings.onboarded) {
    return (
      <>
        <Onboarding onDone={(tour) => {
          go('home');
          if (tour) setTimeout(() => window.dispatchEvent(new Event('start-tour')), 450);
        }} />
        <Toaster />
      </>
    );
  }
  if (view === 'read' && id) return <><Reader bookId={id} /><Toaster /></>;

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
      <main className="main" key={view + (id || '')}>{page}</main>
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
