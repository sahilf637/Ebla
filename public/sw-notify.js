/* Extra service-worker code (loaded by the generated sw.js via importScripts).
   - Opens the right page when a reminder notification is tapped.
   - On Periodic Background Sync (installed app, Chrome), checks for due reminders offline. */

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const hash = (event.notification.data && event.notification.data.url) || '#/';
  const target = new URL('./' + hash.replace(/^\.?\/?/, ''), self.registration.scope).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if ('focus' in w) {
        try { await w.navigate(target); } catch (e) { /* cross-origin or unsupported */ }
        return w.focus();
      }
    }
    return self.clients.openWindow(target);
  })());
});

const WINDOW_MS = 4 * 3600000; // background checks are imprecise, allow a wider window

function idb() {
  return new Promise((res, rej) => { const q = indexedDB.open('bookshelf'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
}
function all(db, store) {
  return new Promise((res) => {
    if (!db.objectStoreNames.contains(store)) return res([]);
    const q = db.transaction(store).objectStore(store).getAll(); q.onsuccess = () => res(q.result); q.onerror = () => res([]);
  });
}
function putRow(db, store, row) {
  return new Promise((res) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(row); tx.oncomplete = res; tx.onerror = res; });
}
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

async function checkReminders() {
  const db = await idb();
  const [reminders, books, sessions, settingsRows] = await Promise.all([all(db, 'reminders'), all(db, 'books'), all(db, 'sessions'), all(db, 'settings')]);
  const settings = Object.fromEntries(settingsRows.map((r) => [r.key, r.value]));
  const goalMs = (settings.goalMinutesDay || 20) * 60000;
  const now = Date.now();
  // today's reading time, using per-hour buckets when present (same rule as the app)
  const today = dayKey(now);
  let todayMs = 0;
  for (const s of sessions) {
    const b = s.buckets && Object.keys(s.buckets).length ? s.buckets : { [dayKey(s.start) + '|0']: s.activeMs || 0 };
    for (const k in b) if (k.split('|')[0] === today) todayMs += b[k];
  }
  const reading = books.filter((b) => b.status === 'reading').sort((a, b) => (b.lastOpenedAt || b.addedAt) - (a.lastOpenedAt || a.addedAt));

  for (const r of reminders) {
    if (!r.enabled || !r.days.includes(new Date().getDay()) || r.lastFired === dayKey(now)) continue;
    const [h, m] = r.time.split(':').map(Number);
    const t = new Date(); t.setHours(h, m, 0, 0);
    if (now < t.getTime() || now - t.getTime() > WINDOW_MS) continue;
    await putRow(db, 'reminders', Object.assign({}, r, { lastFired: dayKey(now) }));
    if (r.smartSkip && todayMs >= goalMs) continue;
    let b = r.target.type === 'item' ? books.find((x) => x.id === r.target.id)
      : r.target.type === 'kind' ? reading.find((x) => x.kind === r.target.kind) : reading[0];
    const url = b ? (b.source === 'pdf' ? '#/read/' + b.id : '#/book/' + b.id) : '#/';
    const title = b ? 'Time to read “' + b.title + '”' : 'Time to read 📖';
    const pct = b && b.totalPages ? Math.round(((b.currentPage || 0) / b.totalPages) * 100) : 0;
    await self.registration.showNotification(title, {
      body: b ? (pct > 1 ? pct + '% done — keep going' : 'Start your first pages') : 'Open Bookshelf and start something new.',
      tag: 'reminder-' + r.id, icon: 'icon-192.png', badge: 'icon-192.png', data: { url },
    });
  }
}

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'reading-reminders') event.waitUntil(checkReminders().catch(() => {}));
});
