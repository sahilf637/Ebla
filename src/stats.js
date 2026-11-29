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

/** Pages counted as "read" in a session (re-reading a page in another sitting counts again). */
export function sessionPages(s, minPageMs = 5000) {
  if (s.manual) return s.pagesRead || 0;
  return Object.values(s.pages || {}).filter((ms) => ms >= minPageMs).length;
}

/** "YYYY-MM-DD|H" — the local clock hour a moment of reading belongs to. */
export const bucketKey = (t) => `${dayKey(t)}|${new Date(t).getHours()}`;

/**
 * A session's active time split by local day and hour. Sessions recorded before hour buckets
 * existed are attributed to the hour they started in.
 */
export function sessionSlices(s) {
  const b = s.buckets && Object.keys(s.buckets).length ? s.buckets : { [bucketKey(s.start)]: s.activeMs || 0 };
  return Object.entries(b).map(([k, ms]) => {
    const [day, h] = k.split('|');
    return { day, hour: Number(h), ms, dow: new Date(day + 'T00:00').getDay() };
  });
}

/** Active reading time on one local day (defaults to today), across all sessions. */
export function msOnDay(sessions, key = dayKey(Date.now())) {
  let ms = 0;
  for (const s of sessions) for (const sl of sessionSlices(s)) if (sl.day === key) ms += sl.ms;
  return ms;
}

export const SESSION_BINS = [
  { label: '<5m', max: 5 }, { label: '5–15m', max: 15 }, { label: '15–30m', max: 30 },
  { label: '30–60m', max: 60 }, { label: '1h+', max: Infinity },
];

export function computeStats(sessions, books, settings) {
  const minMs = (settings?.minPageSeconds ?? 5) * 1000;
  const goalMs = (settings?.goalMinutesDay ?? 20) * 60000;
  const daily = new Map(); // dayKey -> {pages, ms, sessions}
  const hours = Array(24).fill(0);
  const weekdays = Array(7).fill(0);
  const bins = SESSION_BINS.map(() => 0);
  let pages = 0, ms = 0, pdfPages = 0, pdfMs = 0, longest = null, timed = 0, timedMs = 0, timedPages = 0;

  for (const s of sessions) {
    const p = sessionPages(s, minMs);
    const slices = sessionSlices(s);
    // pages go to the day where most of the session happened
    const main = slices.reduce((a, b) => (b.ms > (a?.ms ?? -1) ? b : a), null)?.day || dayKey(s.start);
    for (const sl of slices) {
      const d = daily.get(sl.day) || { pages: 0, ms: 0, sessions: 0 };
      d.ms += sl.ms;
      daily.set(sl.day, d);
      hours[sl.hour] += sl.ms;
      weekdays[sl.dow] += sl.ms;
    }
    const d = daily.get(main) || { pages: 0, ms: 0, sessions: 0 };
    d.pages += p; d.sessions++;
    daily.set(main, d);
    pages += p; ms += s.activeMs || 0;
    if (!s.manual) { pdfPages += p; pdfMs += s.activeMs || 0; }
    if (s.activeMs > 0) {
      timed++; timedMs += s.activeMs; timedPages += p;
      const min = s.activeMs / 60000;
      bins[SESSION_BINS.findIndex((b) => min < b.max)]++;
      if (!longest || s.activeMs > longest.activeMs) longest = s;
    }
  }

  // a day counts as a reading day with at least a minute of reading or one page
  const readDays = [...daily.entries()].filter(([, v]) => v.pages > 0 || v.ms >= 60000).map(([k]) => k).sort();
  const set = new Set(readDays);
  let longestStreak = 0, run = 0, prev = null;
  for (const k of readDays) {
    const t = new Date(k + 'T00:00').getTime();
    run = prev !== null && Math.round((t - prev) / DAY) === 1 ? run + 1 : 1;
    longestStreak = Math.max(longestStreak, run);
    prev = t;
  }
  let current = 0;
  let cursor = startOfDay(Date.now());
  if (!set.has(dayKey(cursor))) cursor -= DAY; // today not read yet doesn't break the streak
  while (set.has(dayKey(cursor))) { current++; cursor = startOfDay(cursor - DAY / 2); }

  // daily goal over the last 7 days (oldest first, today last)
  const today0 = startOfDay(Date.now());
  const lastWeek = Array.from({ length: 7 }, (_, i) => {
    const t = startOfDay(today0 - (6 - i) * DAY + DAY / 2); // noon-anchored: safe across DST
    const k = dayKey(t);
    const v = daily.get(k);
    return { key: k, t, ms: v?.ms || 0, met: (v?.ms || 0) >= goalMs };
  });

  const year = new Date().getFullYear();
  const finishedThisYear = books.filter((b) => b.status === 'finished' && (b.kind || 'book') === 'book' && b.finishedAt && new Date(b.finishedAt).getFullYear() === year).length;
  const todayMs = daily.get(dayKey(Date.now()))?.ms || 0;
  const todayPages = daily.get(dayKey(Date.now()))?.pages || 0;

  return {
    daily, hours, weekdays, sessionBins: bins,
    totalPages: pages, totalMs: ms,
    daysRead: readDays.length,
    streak: current, longestStreak,
    pagesPerHour: pdfMs > 10 * 60000 ? Math.round(pdfPages / (pdfMs / 3600000)) : null,
    avgPerDay: readDays.length ? Math.round(ms / readDays.length) : 0,
    avgSessionMs: timed ? timedMs / timed : 0,
    pagesPerSession: timed ? timedPages / timed : 0,
    longestSession: longest,
    lastWeek, goalDaysWeek: lastWeek.filter((d) => d.met).length,
    finishedThisYear, todayMs, todayPages,
    sessionsCount: sessions.length,
  };
}

/** Where the yearly book goal stands against the calendar. */
export function yearPace(finished, goal, now = new Date()) {
  const y = now.getFullYear();
  const start = new Date(y, 0, 1).getTime(), end = new Date(y + 1, 0, 1).getTime();
  const frac = (now.getTime() - start) / (end - start);
  const expected = goal * frac;
  const diff = Math.round(finished - expected);
  const projected = frac > 0.04 ? Math.round(finished / frac) : null; // too early in the year to project
  return { expected, diff, projected, status: finished >= goal ? 'done' : diff >= 0 ? 'ahead' : 'behind' };
}

/** Finished vs abandoned, and how long finishing usually takes. */
export function libraryStats(books) {
  const finished = books.filter((b) => b.status === 'finished');
  const abandoned = books.filter((b) => b.status === 'abandoned').length;
  const durations = finished.filter((b) => b.startedAt && b.finishedAt && b.finishedAt >= b.startedAt).map((b) => (b.finishedAt - b.startedAt) / DAY);
  durations.sort((a, b) => a - b);
  const median = durations.length ? durations[Math.floor(durations.length / 2)] : null;
  return {
    finished: finished.length, abandoned,
    completion: finished.length + abandoned ? finished.length / (finished.length + abandoned) : null,
    medianDaysToFinish: median === null ? null : Math.max(1, Math.round(median)),
  };
}

/** Human summary of the hours someone reads most. */
export function peakWindow(hours) {
  const total = hours.reduce((a, b) => a + b, 0);
  if (!total) return null;
  // best 3-hour window (wrapping past midnight)
  let best = 0, at = 0;
  for (let h = 0; h < 24; h++) {
    const v = hours[h] + hours[(h + 1) % 24] + hours[(h + 2) % 24];
    if (v > best) { best = v; at = h; }
  }
  const part = at >= 5 && at < 11 ? 'morning' : at >= 11 && at < 14 ? 'midday' : at >= 14 && at < 18 ? 'afternoon' : at >= 18 && at < 22 ? 'evening' : 'night';
  const fmt = (h) => new Date(2000, 0, 1, h % 24).toLocaleTimeString(undefined, { hour: 'numeric' });
  return { part, from: fmt(at), to: fmt(at + 3), share: best / total };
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
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset * 7);
    for (let i = 6; i >= 0; i--) {
      const dt = new Date(end.getFullYear(), end.getMonth(), end.getDate() - i); // calendar math: DST-safe
      out.push({ key: dt.toLocaleDateString(undefined, { weekday: 'narrow' }), full: dt.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }), value: val(daily.get(dayKey(dt))) });
    }
    const startD = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 6);
    label = offset === 0 ? 'Last 7 days' : `${startD.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${end.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
  }
  return { label, points: out, total: out.reduce((a, b) => a + b.value, 0) };
}

/** Month-by-month recap for a year. */
export function monthlyRecaps(sessions, books, year, minPageMs = 5000) {
  const byId = Object.fromEntries(books.map((b) => [b.id, b]));
  const months = Array.from({ length: 12 }, (_, m) => ({ month: m, pages: 0, ms: 0, days: new Set(), perBook: {}, finished: [] }));
  for (const s of sessions) {
    const p = sessionPages(s, minPageMs);
    let pagesDone = false;
    for (const sl of sessionSlices(s)) {
      const d = new Date(sl.day + 'T00:00');
      if (d.getFullYear() !== year) continue;
      const m = months[d.getMonth()];
      m.ms += sl.ms; m.days.add(d.getDate());
      m.perBook[s.bookId] = (m.perBook[s.bookId] || 0) + sl.ms;
      if (!pagesDone) { m.pages += p; m.perBook[s.bookId] += p * 1000; pagesDone = true; }
    }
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
  const from = dayKey(since);
  for (const s of sessions) {
    const k = kindById[s.bookId];
    if (!k) continue;
    for (const sl of sessionSlices(s)) if (sl.day >= from) out[k] += sl.ms;
  }
  return out;
}

/** Your reading speed on one item (pages/hour), or null when there isn't enough data yet. */
export function itemSpeed(bookId, sessions, minPageMs = 5000) {
  const own = sessions.filter((s) => s.bookId === bookId && !s.manual);
  const ms = own.reduce((a, s) => a + (s.activeMs || 0), 0);
  const pages = own.reduce((a, s) => a + sessionPages(s, minPageMs), 0);
  return ms > 5 * 60000 && pages > 0 ? pages / (ms / 3600000) : null;
}

/** Estimated reading time left for an item: its own speed, else your overall speed, else 30 pages/h. */
export function timeLeftMs(book, sessions, minPageMs = 5000, fallbackPph = 30) {
  if (!book.totalPages) return null;
  const left = Math.max(0, book.totalPages - (book.currentPage || 0));
  const pph = itemSpeed(book.id, sessions, minPageMs) || fallbackPph || 30;
  return (left / pph) * 3600000;
}

/** When you'd finish at the pace you've read this item over the last 14 days. */
export function finishEstimate(book, sessions, minPageMs = 5000, fallbackPph = 30) {
  const left = timeLeftMs(book, sessions, minPageMs, fallbackPph);
  if (!left) return null;
  const from = dayKey(startOfDay(Date.now()) - 13 * DAY);
  let recent = 0;
  for (const s of sessions) if (s.bookId === book.id) for (const sl of sessionSlices(s)) if (sl.day >= from) recent += sl.ms;
  const perDay = recent / 14;
  if (perDay < 60000) return { leftMs: left, date: null };
  return { leftMs: left, perDay, date: startOfDay(Date.now() + Math.ceil(left / perDay) * DAY) };
}
