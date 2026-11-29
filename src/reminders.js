// Reading reminders — fully offline.
// 1. While the app is open (or in a background tab/window) a scheduler checks every 20 s and
//    shows a real system notification through the service worker.
// 2. When the app is installed, Chrome's Periodic Background Sync (best effort, browser decides
//    the timing) lets the service worker check for due reminders even when the app is closed.
// 3. Calendar export (.ics) turns reminders into recurring events with alarms, so the phone's
//    calendar app delivers them reliably with no server.
import { useEffect } from 'react';
import { getAll, put, getSettings, onChange } from './db';
import { isNative, nativePermission, nativeAskPermission, nativeNotifyNow, syncNativeReminders, onNotificationTap } from './native';
import { dayKey, startOfDay, fmtDuration, timeLeftMs, msOnDay } from './stats';
import { toast } from './components/ui';

export const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WINDOW_MS = 3 * 3600000; // a reminder can still fire up to 3 h late (e.g. laptop was asleep)

export const newReminder = () => ({
  id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
  time: '20:00', days: [0, 1, 2, 3, 4, 5, 6], target: { type: 'any' }, enabled: true, smartSkip: true,
  lastFired: null, createdAt: Date.now(),
});

export const fmtTime = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
};
export function daysLabel(days) {
  const s = [...days].sort().join('');
  if (s === '0123456') return 'Every day';
  if (s === '12345') return 'Weekdays';
  if (s === '06') return 'Weekends';
  if (!days.length) return 'No days';
  return [1, 2, 3, 4, 5, 6, 0].filter((d) => days.includes(d)).map((d) => DAY_NAMES[d]).join(', ');
}

const timeToday = (hhmm, now = new Date()) => {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(now); d.setHours(h, m, 0, 0); return d.getTime();
};

export function isDue(r, now = Date.now()) {
  if (!r.enabled || !r.days.includes(new Date(now).getDay())) return false;
  const t = timeToday(r.time, new Date(now));
  return now >= t && now - t < WINDOW_MS && r.lastFired !== dayKey(now);
}

export function nextOccurrence(r, now = Date.now()) {
  if (!r.enabled || !r.days.length) return null;
  for (let i = 0; i < 8; i++) {
    const n = new Date(now);
    const d = new Date(n.getFullYear(), n.getMonth(), n.getDate() + i);
    if (!r.days.includes(d.getDay())) continue;
    const t = timeToday(r.time, d);
    if (t > now) return t;
  }
  return null;
}
export function fmtNext(t) {
  if (!t) return 'Off';
  const d = new Date(t), today = startOfDay(Date.now());
  const tomorrow = startOfDay(today + 36 * 3600000);
  const day = startOfDay(t) === today ? 'Today' : startOfDay(t) === tomorrow ? 'Tomorrow' : DAY_NAMES[d.getDay()];
  return `${day}, ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}

export function targetLabel(target, books) {
  if (target.type === 'item') return books.find((b) => b.id === target.id)?.title || 'A deleted item';
  if (target.type === 'kind') return { book: 'Any book', paper: 'Research papers', news: "Today's paper" }[target.kind];
  return 'Anything';
}

const openUrl = (b) => (b.source === 'pdf' ? `#/read/${b.id}` : `#/book/${b.id}`);
const byRecent = (a, b) => (b.lastOpenedAt || b.addedAt) - (a.lastOpenedAt || a.addedAt);

/** The notification text for a reminder. */
export function buildMessage(r, books, sessions, settings) {
  const minMs = settings.minPageSeconds * 1000;
  const describe = (b) => {
    const pct = b.totalPages ? Math.round(((b.currentPage || 0) / b.totalPages) * 100) : 0;
    const left = timeLeftMs(b, sessions, minMs);
    return pct > 1 ? `${pct}% done${left ? ` · about ${fmtDuration(left)} left` : ''}` : 'Start your first pages';
  };
  const reading = books.filter((b) => b.status === 'reading').sort(byRecent);

  if (r.target.type === 'item') {
    const b = books.find((x) => x.id === r.target.id);
    if (b) return { title: `Time to read “${b.title}”`, body: describe(b), url: openUrl(b) };
  }
  if (r.target.type === 'kind') {
    if (r.target.kind === 'news') {
      const issue = books.filter((b) => b.kind === 'news' && b.status !== 'finished').sort((a, b) => (b.issueDate || 0) - (a.issueDate || 0))[0];
      if (issue) return { title: "Today's paper is waiting 📰", body: issue.title, url: openUrl(issue) };
      return { title: 'News time 📰', body: 'Add today’s paper and catch up.', url: '#/library/news' };
    }
    const b = reading.find((x) => x.kind === r.target.kind) || books.filter((x) => x.kind === r.target.kind && x.status === 'want').sort(byRecent)[0];
    const head = r.target.kind === 'paper' ? 'Research time 📄' : 'Book time 📚';
    if (b) return { title: head, body: `“${b.title}” · ${describe(b)}`, url: openUrl(b) };
    return { title: head, body: 'Nothing in progress — pick something new.', url: r.target.kind === 'paper' ? '#/library/papers' : '#/library/books' };
  }
  const b = reading[0];
  if (b) return { title: 'Time to read 📖', body: `Pick up “${b.title}” · ${describe(b)}`, url: openUrl(b) };
  return { title: 'Time to read 📖', body: 'Open Ebla and start something new.', url: '#/' };
}

// ---------- notifications ----------
export const notifySupported = () => isNative || typeof Notification !== 'undefined';
/** Instant best guess (in the Android app the real answer comes from getPermission()). */
export const notifyPermission = () => (isNative ? 'default' : notifySupported() ? Notification.permission : 'unsupported');
export const getPermission = async () => (isNative ? nativePermission() : notifyPermission());
export async function askPermission() {
  if (isNative) { const p = await nativeAskPermission(); if (p === 'granted') resyncNative(); return p; }
  if (!notifySupported()) return 'unsupported';
  const p = await Notification.requestPermission();
  if (p === 'granted') registerBackgroundCheck();
  return p;
}

async function swRegistration() {
  if (!('serviceWorker' in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg?.active ? reg : null;
}

export async function showNotification({ title, body, url }, tag = 'reading-reminder') {
  if (isNative) {
    if ((await nativePermission()) !== 'granted') { toast(`${title} — ${body}`); return false; }
    return nativeNotifyNow({ title, body, url });
  }
  if (document.visibilityState === 'visible') toast(`${title} — ${body}`);
  if (notifyPermission() !== 'granted') return false;
  const opts = { body, tag, icon: 'icon-192.png', badge: 'icon-192.png', data: { url }, renotify: true };
  try {
    const reg = await swRegistration();
    if (reg) { await reg.showNotification(title, opts); return true; }
    const n = new Notification(title, opts);
    n.onclick = () => { window.focus(); location.hash = url; n.close(); };
    return true;
  } catch (e) { console.warn('notification failed', e); return false; }
}

/** Ask an installed app's service worker to check reminders in the background (Chrome, best effort). */
export async function registerBackgroundCheck() {
  if (isNative) return 'native';
  try {
    const reg = await swRegistration();
    if (!reg || !('periodicSync' in reg)) return 'unavailable';
    const st = await navigator.permissions.query({ name: 'periodic-background-sync' });
    if (st.state !== 'granted') return 'needs-install';
    await reg.periodicSync.register('reading-reminders', { minInterval: 60 * 60 * 1000 });
    return 'active';
  } catch { return 'unavailable'; }
}

// ---------- Android app: Android's alarm service delivers reminders on time, app open or not ----------
async function resyncNative() {
  const [reminders, books, sessions, settings] = await Promise.all([getAll('reminders'), getAll('books'), getAll('sessions'), getSettings()]);
  await syncNativeReminders(reminders, {
    skipToday: () => msOnDay(sessions) >= settings.goalMinutesDay * 60000,
    build: (r) => buildMessage(r, books, sessions, settings),
  });
}
export { resyncNative };

function useNativeReminders() {
  useEffect(() => {
    let t = 0;
    const later = () => { clearTimeout(t); t = setTimeout(() => resyncNative().catch((e) => console.warn('reminder sync', e)), 1500); };
    resyncNative().catch((e) => console.warn('reminder sync', e));
    const off = onChange(later); // reminders edited, goal reached, new book…
    const vis = () => document.visibilityState === 'visible' && later();
    document.addEventListener('visibilitychange', vis);
    let offTap = () => {};
    onNotificationTap((url) => { if (url) location.hash = url.replace(/^#/, ''); }).then((f) => { offTap = f; });
    return () => { clearTimeout(t); off(); offTap(); document.removeEventListener('visibilitychange', vis); };
  }, []);
}

/** Runs inside the app: fires due reminders (browser) or keeps Android's alarms in sync (app). */
export function useReminderScheduler() {
  if (isNative) return useNativeReminders(); // eslint-disable-line react-hooks/rules-of-hooks -- constant per build
  useEffect(() => {
    let busy = false;
    const check = async () => {
      if (busy) return;
      busy = true;
      try {
        const reminders = await getAll('reminders');
        const due = reminders.filter((r) => isDue(r));
        if (!due.length) return;
        const [books, sessions, settings] = await Promise.all([getAll('books'), getAll('sessions'), getSettings()]);
        const todayMs = msOnDay(sessions);
        for (const r of due) {
          await put('reminders', { ...r, lastFired: dayKey(Date.now()) }, true);
          if (r.smartSkip && todayMs >= settings.goalMinutesDay * 60000) continue;
          await showNotification(buildMessage(r, books, sessions, settings), 'reminder-' + r.id);
        }
      } finally { busy = false; }
    };
    check();
    const t = setInterval(check, 20000);
    const vis = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', vis);
    registerBackgroundCheck();
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, []);
}

/** Reminder whose time already passed today while you haven't met your goal (for the Home banner). */
export function plannedToday(reminders, todayMs, goalMin) {
  if (todayMs >= goalMin * 60000) return null;
  const now = Date.now(), dow = new Date().getDay();
  return reminders
    .filter((r) => r.enabled && r.days.includes(dow) && timeToday(r.time) <= now)
    .sort((a, b) => timeToday(b.time) - timeToday(a.time))[0] || null;
}

// ---------- calendar export ----------
const ICS_DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const esc = (s) => s.replace(/[\\;,]/g, (c) => '\\' + c).replace(/\n/g, '\\n');
const pad = (n) => String(n).padStart(2, '0');

export function buildICS(reminders, books) {
  const now = new Date();
  const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}00Z`;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Ebla//Reading reminders//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Reading'];
  for (const r of reminders.filter((x) => x.enabled && x.days.length)) {
    const first = new Date(nextOccurrence(r) || Date.now());
    const [h, m] = r.time.split(':');
    const what = targetLabel(r.target, books);
    const summary = r.target.type === 'any' ? 'Read 📖' : `Read: ${what}`;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${r.id}@bookshelf.local`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${first.getFullYear()}${pad(first.getMonth() + 1)}${pad(first.getDate())}T${h}${m}00`,
      'DURATION:PT20M',
      `RRULE:FREQ=WEEKLY;BYDAY=${r.days.map((d) => ICS_DAYS[d]).join(',')}`,
      `SUMMARY:${esc(summary)}`,
      `DESCRIPTION:${esc('Reading time — open Ebla.')}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(summary)}`, 'TRIGGER:PT0M', 'END:VALARM',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
