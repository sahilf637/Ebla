// legacy build + polyfills: also runs on older Android WebViews (the modern build needs Chrome 122+)
import './polyfills';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { put, uid } from './db';

// one shared worker, started the first time a PDF is opened
const ensureWorker = () => {
  if (!pdfjs.GlobalWorkerOptions.workerPort) pdfjs.GlobalWorkerOptions.workerPort = new Worker(new URL('./pdf-worker.js', import.meta.url), { type: 'module' });
};
export { pdfjs };

const base = new URL(import.meta.env.BASE_URL + 'pdfjs/', location.href).href;

export function openPdf(data) {
  ensureWorker();
  return pdfjs.getDocument({
    data,
    cMapUrl: base + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: base + 'standard_fonts/',
    wasmUrl: base + 'wasm/',
    iccUrl: base + 'iccs/',
  }).promise;
}

async function renderCover(doc) {
  const page = await doc.getPage(1);
  const vp1 = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: 360 / vp1.width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport }).promise;
  return canvas.toDataURL('image/jpeg', 0.8);
}

// ---------- guessing what kind of document this is ----------
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const DATE_RES = [
  [/(20\d\d)[-_. ]?(0[1-9]|1[0-2])[-_. ]?(0[1-9]|[12]\d|3[01])/, (m) => new Date(+m[1], +m[2] - 1, +m[3])],
  [/(0?[1-9]|[12]\d|3[01])[-_. ](0?[1-9]|1[0-2])[-_. ](20\d\d)/, (m) => new Date(+m[3], +m[2] - 1, +m[1])],
  [/(0?[1-9]|[12]\d|3[01])[-_. ]?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[-_. ,]*(20\d\d)/i, (m) => new Date(+m[3], MONTHS.indexOf(m[2].toLowerCase().slice(0, 3)), +m[1])],
  [/(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[-_. ]?(0?[1-9]|[12]\d|3[01])[-_. ,]+(20\d\d)/i, (m) => new Date(+m[3], MONTHS.indexOf(m[1].toLowerCase().slice(0, 3)), +m[2])],
];
export function findDate(s) {
  for (const [re, fn] of DATE_RES) {
    const m = s.match(re);
    if (m) { const d = fn(m); if (!isNaN(d)) return { date: d, match: m[0] }; }
  }
  return null;
}
const NEWS_WORDS = /\b(times|hindu|herald|gazette|post|express|tribune|chronicle|guardian|journal|daily|newspaper|epaper|e-paper|edition|magazine|weekly|economist|mint|telegraph|observer|news)\b/i;
const PAPER_WORDS = /\b(abstract|arxiv|doi|proceedings|conference|et al\.|keywords|introduction|references)\b/i;

export const cleanName = (name) => name.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();

function publicationFrom(title, dateMatch) {
  let p = dateMatch ? title.replace(dateMatch, ' ') : title;
  p = p.replace(/\b(e-?paper|edition|issue|no\.?\s*\d+)\b/gi, ' ').replace(/[-–_|,.]+\s*$/g, '').replace(/^\s*[-–_|,.]+/g, '').replace(/\s+/g, ' ').trim();
  return p || title;
}

/** Read a PDF file and suggest how to file it. Nothing is saved yet. */
export async function analyzePdf(file) {
  const buf = await file.arrayBuffer();
  const doc = await openPdf(buf.slice(0));
  let title = cleanName(file.name), author = '';
  try {
    const { info } = await doc.getMetadata();
    if (info?.Title && info.Title.trim().length > 2 && !/^untitled|microsoft word|^document\d*$/i.test(info.Title.trim())) title = info.Title.trim();
    if (info?.Author) author = info.Author.trim();
  } catch { /* metadata is optional */ }
  let firstText = '';
  try {
    const tc = await (await doc.getPage(1)).getTextContent();
    firstText = tc.items.map((i) => i.str).join(' ').slice(0, 4000);
  } catch { /* scanned PDF */ }
  let cover = null;
  try { cover = await renderCover(doc); } catch { /* fallback cover */ }

  const date = findDate(file.name) || findDate(title);
  let kind = 'book';
  if (date || NEWS_WORDS.test(file.name + ' ' + title)) kind = 'news';
  else if (doc.numPages <= 80 && PAPER_WORDS.test(firstText)) kind = 'paper';

  const numPages = doc.numPages;
  await doc.loadingTask.destroy();
  return {
    file, buf, title, author, cover, numPages, kind,
    publication: publicationFrom(cleanName(file.name), date?.match),
    issueDate: (date?.date || new Date(file.lastModified || Date.now())).getTime(),
    tags: [],
  };
}

/** Save an analyzed PDF into the library. */
export async function saveImported(a, shelf) {
  const status = a.kind === 'news' ? 'want' : shelf; // a new issue is "unread" until you open it
  const book = {
    id: uid(),
    kind: a.kind,
    title: a.kind === 'news' ? `${a.publication} · ${new Date(a.issueDate).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}` : a.title,
    author: a.author,
    status,
    favorite: false,
    tags: a.tags || [],
    publication: a.kind === 'news' ? a.publication : '',
    issueDate: a.kind === 'news' ? a.issueDate : null,
    source: 'pdf',
    fileName: a.file.name,
    fileSize: a.file.size,
    totalPages: a.numPages,
    currentPage: 0,
    maxPage: 0,
    cover: a.cover,
    addedAt: Date.now(),
    startedAt: status === 'reading' ? Date.now() : null,
    finishedAt: null,
    lastOpenedAt: null,
  };
  await put('files', { bookId: book.id, name: a.file.name, blob: new Blob([a.buf], { type: 'application/pdf' }) }, true);
  await put('books', book);
  return book;
}
