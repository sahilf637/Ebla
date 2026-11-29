// Pure functions that turn reading sessions into habit statistics.

export const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const DAY = 86400000;

export function fmtDuration(ms, short = false) {
  const m = Math.round(ms / 60000);
  if (m < 1) return ms > 0 ? '<1m' : '0m';
  const h = Math.floor(m / 60), r = m % 60;
  if (!h) return `${m}m`;
  if (short) return `${(m / 60).toFixed(m < 600 ? 1 : 0)}h`;
  return r ? `${h}h ${r}m` : `${h}h`;
}

/** Pages counted as "read" in a session. */
export function sessionPages(s, minPageMs = 5000) {
  if (s.manual) return s.pagesRead || 0;
  return Object.values(s.pages || {}).filter((ms) => ms >= minPageMs).length;
}

export function computeStats(sessions, books, settings) {
  const minMs = (settings?.minPageSeconds ?? 5) * 1000;
  const daily = new Map(); // dayKey -> {pages, ms, sessions}
  const hours = Array(24).fill(0);
  const weekdays = Array(7).fill(0);
  let pages = 0, ms = 0, pdfPages = 0, pdfMs = 0;

  for (const s of sessions) {
    const p = sessionPages(s, minMs);
    const k = dayKey(s.start);
    const d = daily.get(k) || { pages: 0, ms: 0, sessions: 0 };
    d.pages += p; d.ms += s.activeMs || 0; d.sessions++;
    daily.set(k, d);
    pages += p; ms += s.activeMs || 0;
    if (!s.manual) { pdfPages += p; pdfMs += s.activeMs || 0; }
    // spread active time across the hours the session covered
    if (s.activeMs) {
      const startH = new Date(s.start).getHours();
      hours[startH] += s.activeMs;
      weekdays[new Date(s.start).getDay()] += s.activeMs;
    }
  }

  // streaks
  const readDays = [...daily.entries()].filter(([, v]) => v.pages > 0 || v.ms >= 60000).map(([k]) => k).sort();
  const set = new Set(readDays);
  let longest = 0, run = 0, prev = null;
  for (const k of readDays) {
    const t = new Date(k + 'T00:00').getTime();
    run = prev !== null && Math.round((t - prev) / DAY) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = t;
  }
  let current = 0;
  let cursor = startOfDay(Date.now());
  if (!set.has(dayKey(cursor))) cursor -= DAY; // today not read yet doesn't break the streak
  while (set.has(dayKey(cursor))) { current++; cursor -= DAY; }

  const year = new Date().getFullYear();
  const finishedThisYear = books.filter((b) => b.status === 'finished' && (b.kind || 'book') === 'book' && b.finishedAt && new Date(b.finishedAt).getFullYear() === year).length;
  const todayMs = daily.get(dayKey(Date.now()))?.ms || 0;
  const todayPages = daily.get(dayKey(Date.now()))?.pages || 0;

  return {
    daily, hours, weekdays,
    totalPages: pages, totalMs: ms,
    daysRead: readDays.length,
    streak: current, longestStreak: longest,
    pagesPerHour: pdfMs > 10 * 60000 ? Math.round(pdfPages / (pdfMs / 3600000)) : null,
    avgPerDay: readDays.length ? Math.round(ms / readDays.length) : 0,
    finishedThisYear, todayMs, todayPages,
    sessionsCount: sessions.length,
  };
}

/** Series of bars for the activity chart. period: 'week' | 'month' | 'year'; offset: 0 = current, -1 = previous... */
export function activitySeries(daily, period, offset, metric) {
  const val = (d) => (d ? (metric === 'pages' ? d.pages : Math.round(d.ms / 60000)) : 0);
  const now = new Date();
  const out = [];
  let label;
  if (period === 'year') {
    const y = now.getFullYear() + offset;
    label = String(y);
    const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
    for (let m = 0; m < 12; m++) {
      let v = 0;
      const days = new Date(y, m + 1, 0).getDate();
      for (let d = 1; d <= days; d++) v += val(daily.get(dayKey(new Date(y, m, d))));
      out.push({ key: months[m][0], full: `${months[m]} ${y}`, value: v });
    }
  } else if (period === 'month') {
    const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    label = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    for (let d = 1; d <= days; d++) {
      const dt = new Date(first.getFullYear(), first.getMonth(), d);
      out.push({ key: d === 1 || d % 5 === 0 ? String(d) : '', full: dt.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }), value: val(daily.get(dayKey(dt))) });
    }
  } else {
    const end = new Date(startOfDay(now) + offset * 7 * DAY);
    for (let i = 6; i >= 0; i--) {
      const dt = new Date(end.getTime() - i * DAY);
      out.push({ key: dt.toLocaleDateString(undefined, { weekday: 'narrow' }), full: dt.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }), value: val(daily.get(dayKey(dt))) });
    }
    const startD = new Date(end.getTime() - 6 * DAY);
    label = offset === 0 ? 'Last 7 days' : `${startD.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${end.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
  }
  return { label, points: out, total: out.reduce((a, b) => a + b.value, 0) };
}

/** Month-by-month recap for a year. */
export function monthlyRecaps(sessions, books, year, minPageMs = 5000) {
  const byId = Object.fromEntries(books.map((b) => [b.id, b]));
  const months = Array.from({ length: 12 }, (_, m) => ({ month: m, pages: 0, ms: 0, days: new Set(), perBook: {}, finished: [] }));
  for (const s of sessions) {
    const d = new Date(s.start);
    if (d.getFullYear() !== year) continue;
    const m = months[d.getMonth()];
    const p = sessionPages(s, minPageMs);
    m.pages += p; m.ms += s.activeMs || 0; m.days.add(d.getDate());
    m.perBook[s.bookId] = (m.perBook[s.bookId] || 0) + (s.activeMs || 0) + p * 1000;
  }
  for (const b of books) {
    if (b.finishedAt && new Date(b.finishedAt).getFullYear() === year) months[new Date(b.finishedAt).getMonth()].finished.push(b);
  }
  return months.map((m) => {
    const top = Object.entries(m.perBook).sort((a, b) => b[1] - a[1])[0];
    return { ...m, days: m.days.size, topBook: top ? byId[top[0]] : null };
  }).filter((m) => m.pages || m.ms || m.finished.length).reverse();
}

/** Minutes read per item type since a point in time. */
export function mixByKind(sessions, books, since) {
  const kindById = Object.fromEntries(books.map((b) => [b.id, b.kind || 'book']));
  const out = { book: 0, paper: 0, news: 0 };
  for (const s of sessions) if (s.start >= since && kindById[s.bookId]) out[kindById[s.bookId]] += s.activeMs || 0;
  return out;
}

/** Estimated reading time left for an item, using its own speed or a fallback. */
export function timeLeftMs(book, sessions, minPageMs = 5000, fallbackPph = 30) {
  if (!book.totalPages) return null;
  const left = Math.max(0, book.totalPages - (book.currentPage || 0));
  const own = sessions.filter((s) => s.bookId === book.id && !s.manual);
  const ms = own.reduce((a, s) => a + (s.activeMs || 0), 0);
  const pages = own.reduce((a, s) => a + sessionPages(s, minPageMs), 0);
  const pph = ms > 5 * 60000 && pages > 0 ? pages / (ms / 3600000) : fallbackPph;
  return (left / pph) * 3600000;
}
