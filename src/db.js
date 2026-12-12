import { openDB } from 'idb';
import { useEffect, useState, useCallback } from 'react';

export const STATUSES = [
  { id: 'reading', label: 'Reading' },
  { id: 'want', label: 'Want to Read' },
  { id: 'finished', label: 'Finished' },
  { id: 'abandoned', label: 'Abandoned' },
];
export const statusLabel = (id) => STATUSES.find((s) => s.id === id)?.label ?? id;

export const KINDS = [
  { id: 'book', label: 'Book', plural: 'Books', room: 'Library', icon: 'book', color: 'var(--k-book)' },
  { id: 'paper', label: 'Paper', plural: 'Papers', room: 'Papers', icon: 'paper', color: 'var(--k-paper)' },
  { id: 'news', label: 'News', plural: 'News', room: 'Newsstand', icon: 'news', color: 'var(--k-news)' },
];
export const kindOf = (id) => KINDS.find((k) => k.id === id) || KINDS[0];

// old (v1) statuses → new ones
const STATUS_MAP = { toread: 'want', waitlist: 'want', wishlist: 'want', paused: 'want', read: 'finished', dnf: 'abandoned' };

/** Bring any stored/imported book record up to the current shape. */
export function normalizeBook(b) {
  const out = { kind: 'book', favorite: false, tags: [], publication: '', issueDate: null, ...b };
  out.status = STATUS_MAP[out.status] || out.status;
  if (!STATUSES.some((s) => s.id === out.status)) out.status = 'want';
  return out;
}

const dbp = openDB('bookshelf', 2, {
  async upgrade(db, oldVersion, _newVersion, tx) {
    if (oldVersion < 1) {
      db.createObjectStore('books', { keyPath: 'id' });
      db.createObjectStore('files', { keyPath: 'bookId' });
      db.createObjectStore('sessions', { keyPath: 'id' }).createIndex('bookId', 'bookId');
      db.createObjectStore('bookmarks', { keyPath: 'id' }).createIndex('bookId', 'bookId');
      db.createObjectStore('notes', { keyPath: 'id' }).createIndex('bookId', 'bookId');
      db.createObjectStore('settings', { keyPath: 'key' });
    }
    if (oldVersion < 2) {
      db.createObjectStore('reminders', { keyPath: 'id' });
      let cursor = await tx.objectStore('books').openCursor();
      while (cursor) {
        await cursor.update(normalizeBook(cursor.value));
        cursor = await cursor.continue();
      }
    }
  },
});

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---- change notification so every view stays in sync ----
const listeners = new Set();
export const emitChange = () => listeners.forEach((fn) => fn());
/** Subscribe to any data change (returns an unsubscribe function). */
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
// Last result per query, so screens render instantly when revisited (then refresh in the background).
const cache = new Map();
export function useDB(loader, deps = []) {
  const key = loader.toString() + JSON.stringify(deps);
  const [data, setData] = useState(() => cache.get(key));
  const load = useCallback(() => { loader().then((d) => { cache.set(key, d); setData(d); }); }, deps); // eslint-disable-line
  useEffect(() => {
    load();
    listeners.add(load);
    return () => listeners.delete(load);
  }, [load]);
  return data;
}

// ---- generic helpers ----
export const getAll = async (store) => (await dbp).getAll(store);
export const get = async (store, key) => (await dbp).get(store, key);
export const getByBook = async (store, bookId) => (await dbp).getAllFromIndex(store, 'bookId', bookId);
export async function put(store, value, silent = false) {
  await (await dbp).put(store, value);
  if (!silent) emitChange();
  return value;
}
export async function del(store, key, silent = false) {
  await (await dbp).delete(store, key);
  if (!silent) emitChange();
}

// ---- books ----
export async function updateBook(id, patch, silent = false) {
  const book = await get('books', id);
  if (!book) return;
  const next = { ...book, ...patch };
  if (patch.status && patch.status !== book.status) {
    if (patch.status === 'reading' && !book.startedAt) next.startedAt = Date.now();
    if (patch.status === 'finished') {
      next.finishedAt = Date.now();
      if (book.totalPages) next.currentPage = book.totalPages;
    }
  }
  return put('books', next, silent);
}

export async function deleteBook(id) {
  const db = await dbp;
  const tx = db.transaction(['books', 'files', 'sessions', 'bookmarks', 'notes'], 'readwrite');
  tx.objectStore('books').delete(id);
  tx.objectStore('files').delete(id);
  for (const store of ['sessions', 'bookmarks', 'notes']) {
    const keys = await tx.objectStore(store).index('bookId').getAllKeys(id);
    keys.forEach((k) => tx.objectStore(store).delete(k));
  }
  await tx.done;
  emitChange();
}

/** Reading data for one book: pages read and estimated time left, given a fallback speed. */
export const progressOf = (b) => (b.totalPages ? Math.min(1, (b.currentPage || 0) / b.totalPages) : 0);

// ---- settings ----
export const DEFAULT_SETTINGS = { goalBooksYear: 12, goalMinutesDay: 20, minPageSeconds: 5, idleMinutes: 5, name: '', newsOlderDays: 7, onboarded: false };
export async function getSettings() {
  const rows = await getAll('settings');
  return { ...DEFAULT_SETTINGS, ...Object.fromEntries(rows.map((r) => [r.key, r.value])) };
}
export const setSetting = (key, value) => put('settings', { key, value });
export async function setSettings(obj) {
  const db = await dbp;
  const tx = db.transaction('settings', 'readwrite');
  for (const [key, value] of Object.entries(obj)) tx.store.put({ key, value });
  await tx.done;
  emitChange();
}

// ---- backup ----
const blobToDataURL = (blob) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
const STORES = ['books', 'sessions', 'bookmarks', 'notes', 'settings', 'reminders'];

export async function exportBackup() {
  const out = { app: 'bookshelf', version: 2, exportedAt: new Date().toISOString() };
  for (const s of STORES) out[s] = await getAll(s);
  out.files = await Promise.all((await getAll('files')).map(async (f) => ({ bookId: f.bookId, name: f.name, data: await blobToDataURL(f.blob) })));
  return new Blob([JSON.stringify(out)], { type: 'application/json' });
}

export async function importBackup(file) {
  const data = JSON.parse(await file.text());
  if (data.app !== 'bookshelf') throw new Error('Not an Ebla backup file');
  const db = await dbp;
  const all = [...STORES, 'files'];
  const files = await Promise.all((data.files || []).map(async (f) => ({ bookId: f.bookId, name: f.name, blob: await (await fetch(f.data)).blob() })));
  const tx = db.transaction(all, 'readwrite');
  for (const s of all) {
    tx.objectStore(s).clear();
    const rows = s === 'files' ? files : s === 'books' ? (data.books || []).map(normalizeBook) : data[s] || [];
    for (const row of rows) tx.objectStore(s).put(row);
  }
  await tx.done;
  emitChange();
}

// ask the browser not to evict our data (PDFs live in IndexedDB)
export async function requestPersistence() {
  try { return navigator.storage?.persist ? await navigator.storage.persist() : false; } catch { return false; }
}
