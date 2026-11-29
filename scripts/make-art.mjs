// Generates the app's pixel-art assets (tileable textures + small illustrations) as PNGs.
// Run: node scripts/make-art.mjs   → writes into src/assets/art/
// Everything is drawn procedurally with a seeded random generator, so output is stable.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../src/assets/art/', import.meta.url));
mkdirSync(OUT, { recursive: true });

// ---------- PNG encoding ----------
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };

class Img {
  constructor(w, h) { this.w = w; this.h = h; this.px = new Uint8Array(w * h * 4); }
  set(x, y, c) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || !c) return;
    const [r, g, b, a = 255] = c, i = (y * this.w + x) * 4;
    if (a === 255) { this.px.set([r, g, b, 255], i); return; }
    const k = a / 255, ia = this.px[i + 3] / 255, oa = k + ia * (1 - k);
    this.px[i] = (r * k + this.px[i] * ia * (1 - k)) / (oa || 1);
    this.px[i + 1] = (g * k + this.px[i + 1] * ia * (1 - k)) / (oa || 1);
    this.px[i + 2] = (b * k + this.px[i + 2] * ia * (1 - k)) / (oa || 1);
    this.px[i + 3] = oa * 255;
  }
  get(x, y) { const i = (y * this.w + x) * 4; return [...this.px.slice(i, i + 4)]; }
  rect(x, y, w, h, c) { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, c); }
  circle(cx, cy, r, c) { for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (i * i + j * j <= r * r + r * 0.6) this.set(cx + i, cy + j, c); }
  save(name) {
    const raw = Buffer.alloc(this.h * (this.w * 4 + 1));
    for (let y = 0; y < this.h; y++) Buffer.from(this.px.buffer, y * this.w * 4, this.w * 4).copy(raw, y * (this.w * 4 + 1) + 1);
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(this.w, 0); ihdr.writeUInt32BE(this.h, 4); ihdr[8] = 8; ihdr[9] = 6;
    writeFileSync(OUT + name, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
  }
}

// ---------- helpers ----------
function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const hex = (h, a = 255) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), a];
const shade = (c, f) => [Math.max(0, Math.min(255, c[0] * f)), Math.max(0, Math.min(255, c[1] * f)), Math.max(0, Math.min(255, c[2] * f)), c[3] ?? 255];

const WOODS = {
  light: { base: hex('#c48a55'), dark: hex('#8f5c33'), light: hex('#dcaa72'), back: hex('#9a6a42') },
  dark: { base: hex('#6b4329'), dark: hex('#3e2516'), light: hex('#8a5a39'), back: hex('#4a2e1c') },
};

// Bookcase back panel: vertical boards with grain, tileable 32x32.
function woodBack(mode) {
  const W = WOODS[mode], r = rng(11), img = new Img(32, 32);
  for (let board = 0; board < 4; board++) {
    const f = 0.92 + r() * 0.16;
    for (let x = board * 8; x < board * 8 + 8; x++) for (let y = 0; y < 32; y++) {
      const g = Math.sin((y + board * 7) * 0.45 + x * 0.9) * 0.04 + (r() - 0.5) * 0.06;
      img.set(x, y, shade(W.back, f + g));
    }
    for (let y = 0; y < 32; y++) img.set(board * 8, y, shade(W.back, 0.62)); // seam
    for (let k = 0; k < 3; k++) { // grain streaks
      const gx = board * 8 + 2 + Math.floor(r() * 5), gy = Math.floor(r() * 32), len = 4 + Math.floor(r() * 9);
      for (let y = 0; y < len; y++) img.set(gx, (gy + y) % 32, shade(W.back, 0.8));
    }
  }
  img.set(19, 11, shade(W.back, 0.6)); img.set(20, 11, shade(W.back, 0.7)); img.set(19, 12, shade(W.back, 0.7)); // knot
  img.save(`wood-back-${mode}.png`);
}

// Shelf plank: top face + front lip + shadow line, tile-x 32x12.
function plank(mode) {
  const W = WOODS[mode], r = rng(21), img = new Img(32, 12);
  for (let x = 0; x < 32; x++) {
    img.set(x, 0, shade(W.light, 1.12));
    for (let y = 1; y < 4; y++) img.set(x, y, shade(W.light, 0.98 + (r() - 0.5) * 0.08));
    img.set(x, 4, shade(W.dark, 1.05));
    for (let y = 5; y < 10; y++) img.set(x, y, shade(W.base, 0.96 + Math.sin(x * 0.7 + y) * 0.03 + (r() - 0.5) * 0.08));
    img.set(x, 10, shade(W.dark, 0.95));
    img.set(x, 11, shade(W.dark, 0.7));
  }
  for (let k = 0; k < 4; k++) { const gx = Math.floor(r() * 28), gy = 6 + Math.floor(r() * 3); for (let i = 0; i < 4 + r() * 5; i++) img.set((gx + i) % 32, gy, shade(W.base, 0.82)); }
  img.save(`plank-${mode}.png`);
}

// Side post, tile-y 12x32.
function side(mode) {
  const W = WOODS[mode], r = rng(31), img = new Img(12, 32);
  for (let y = 0; y < 32; y++) {
    img.set(0, y, shade(W.dark, 0.8));
    img.set(1, y, shade(W.light, 1.1));
    for (let x = 2; x < 10; x++) img.set(x, y, shade(W.base, 0.97 + Math.sin(y * 0.5 + x) * 0.04 + (r() - 0.5) * 0.06));
    img.set(10, y, shade(W.dark, 1)); img.set(11, y, shade(W.dark, 0.7));
  }
  for (let k = 0; k < 3; k++) { const gx = 3 + Math.floor(r() * 6), gy = Math.floor(r() * 32); for (let i = 0; i < 6; i++) img.set(gx, (gy + i) % 32, shade(W.base, 0.84)); }
  img.save(`side-${mode}.png`);
}

// Crown molding on top of the bookcase, tile-x 32x10.
function crown(mode) {
  const W = WOODS[mode], img = new Img(32, 10);
  for (let x = 0; x < 32; x++) {
    img.set(x, 0, shade(W.light, 1.15)); img.set(x, 1, shade(W.light, 1.02)); img.set(x, 2, shade(W.light, 0.95));
    img.set(x, 3, shade(W.dark, 0.9));
    for (let y = 4; y < 7; y++) img.set(x, y, shade(W.base, 1 - (y - 4) * 0.05));
    img.set(x, 7, shade(W.dark, 1)); img.set(x, 8, shade(W.base, 0.85)); img.set(x, 9, shade(W.dark, 0.65));
    if (x % 8 === 0) img.set(x, 5, shade(W.dark, 0.9)); // dentil detail
  }
  img.save(`crown-${mode}.png`);
}

// Newsstand kiosk wall: painted boards, tileable 32x32.
const KIOSK = { light: hex('#6f9a7a'), dark: hex('#2d4a3c') };
function kioskWall(mode) {
  const base = KIOSK[mode], r = rng(41), img = new Img(32, 32);
  for (let x = 0; x < 32; x++) for (let y = 0; y < 32; y++) img.set(x, y, shade(base, 0.97 + (r() - 0.5) * 0.06));
  for (let b = 0; b < 4; b++) for (let y = 0; y < 32; y++) { img.set(b * 8, y, shade(base, 0.72)); img.set(b * 8 + 1, y, shade(base, 1.08)); }
  for (let k = 0; k < 5; k++) { const x = Math.floor(r() * 32), y = Math.floor(r() * 32); img.set(x, y, shade(base, 1.18)); } // paint chips
  img.save(`kiosk-wall-${mode}.png`);
}

// Striped awning with scalloped edge (transparent below), tile-x 32x18.
function awning(mode) {
  const red = mode === 'dark' ? hex('#b2443a') : hex('#d9574a'), cream = mode === 'dark' ? hex('#d8cdb4') : hex('#f6ecd6');
  const img = new Img(32, 18);
  for (let x = 0; x < 32; x++) {
    const c = Math.floor(x / 8) % 2 ? cream : red;
    for (let y = 0; y < 12; y++) img.set(x, y, shade(c, 1.06 - y * 0.012));
    img.set(x, 0, shade(c, 0.8));
  }
  for (let s = 0; s < 4; s++) { // scallops
    const c = s % 2 ? cream : red, cx = s * 8 + 3.5;
    for (let x = s * 8; x < s * 8 + 8; x++) for (let y = 12; y < 17; y++) {
      const dx = x - cx, dy = y - 11.5;
      if (dx * dx / 16 + dy * dy / 25 <= 1) img.set(x, y, shade(c, 0.95 - (y - 12) * 0.04));
    }
  }
  for (let x = 0; x < 32; x++) img.set(x, 11, [0, 0, 0, 40]); // fold shadow
  img.save(`awning-${mode}.png`);
}

// Display ledge for the newsstand, tile-x 32x10.
function ledge(mode) {
  const W = WOODS[mode], r = rng(51), img = new Img(32, 10);
  for (let x = 0; x < 32; x++) {
    img.set(x, 0, shade(W.light, 1.15));
    for (let y = 1; y < 3; y++) img.set(x, y, shade(W.light, 1));
    for (let y = 3; y < 8; y++) img.set(x, y, shade(W.base, 0.95 + (r() - 0.5) * 0.08));
    img.set(x, 8, shade(W.dark, 0.9)); img.set(x, 9, [0, 0, 0, 70]);
  }
  img.save(`ledge-${mode}.png`);
}

// Cork board texture, tileable 32x32.
function cork(mode) {
  const base = mode === 'dark' ? hex('#7a5b3c') : hex('#c79b68'), r = rng(61), img = new Img(32, 32);
  for (let x = 0; x < 32; x++) for (let y = 0; y < 32; y++) {
    const v = r();
    img.set(x, y, shade(base, v < 0.12 ? 0.72 : v < 0.22 ? 1.16 : 0.95 + v * 0.08));
  }
  img.save(`cork-${mode}.png`);
}

// Push pin sprite 9x10.
function pin() {
  const img = new Img(9, 10), red = hex('#d94a3d');
  img.circle(4, 4, 3, shade(red, 0.75));
  img.circle(4, 3, 3, red);
  img.set(3, 2, hex('#ffb3a8')); img.set(2, 3, hex('#ff8f80'));
  img.rect(4, 7, 1, 3, hex('#7a7a7a'));
  img.save('pin.png');
}

// Tiny 5x7 pixel font for signs.
const FONT = {
  N: ['10001', '11001', '10101', '10101', '10011', '10001', '10001'], E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'], S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'], A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
};
function sign(text, file, mode) {
  const w = text.length * 6 + 9, img = new Img(w, 13);
  const board = mode === 'dark' ? hex('#2a2219') : hex('#3a2c1e'), ink = hex('#f4d27a');
  img.rect(0, 0, w, 13, shade(board, 0.7)); img.rect(1, 1, w - 2, 11, board);
  img.rect(1, 1, w - 2, 1, shade(board, 1.35));
  [...text].forEach((ch, i) => FONT[ch]?.forEach((row, y) => [...row].forEach((b, x) => b === '1' && img.set(5 + i * 6 + x, 3 + y, ink))));
  img.save(file);
}

// Reading-nook illustration 64x40 (lamp, stacked books, mug, plant) for empty states.
function nook() {
  const img = new Img(64, 40), r = rng(71);
  const wood = hex('#a8713f');
  img.rect(0, 33, 64, 3, wood); img.rect(0, 33, 64, 1, hex('#c9915a')); img.rect(0, 36, 64, 1, hex('#6e4524')); // table
  // lamp
  img.rect(9, 30, 9, 3, hex('#3d3a36')); img.rect(13, 14, 2, 16, hex('#5a5550'));
  for (let y = 0; y < 8; y++) img.rect(8 + Math.floor((7 - y) / 2), 6 + y, 12 - (7 - y), 1, y === 0 ? hex('#ffe59e') : hex('#f2c14e'));
  for (let y = 14; y < 33; y++) for (let x = 2; x < 26; x++) { const d = Math.abs(x - 13.5) / (y - 12); if (d < 0.9 && r() < 0.18) img.set(x, y, [255, 232, 150, 50]); } // light cone
  // book stack
  const books = [['#3577c2', 18], ['#c8771f', 16], ['#b4478f', 19], ['#5b7d63', 15]];
  let y = 33;
  books.forEach(([c, w], i) => { y -= 4; const x = 26 + (i % 2) * 2; img.rect(x, y, w, 4, hex(c)); img.rect(x, y, w, 1, shade(hex(c), 1.25)); img.rect(x + w - 2, y + 1, 2, 2, hex('#f3ead8')); });
  // mug
  img.rect(46, 27, 6, 6, hex('#e9e2d3')); img.rect(46, 27, 6, 1, hex('#ffffff')); img.rect(52, 29, 2, 2, hex('#e9e2d3')); img.rect(47, 28, 4, 1, hex('#6b3e1f'));
  img.set(48, 24, [255, 255, 255, 90]); img.set(49, 23, [255, 255, 255, 70]); img.set(48, 22, [255, 255, 255, 50]);
  // plant
  img.rect(56, 27, 6, 6, hex('#c0683f')); img.rect(56, 27, 6, 1, hex('#d98257'));
  [[58, 22], [57, 20], [60, 21], [59, 18], [61, 24], [56, 24], [59, 25]].forEach(([x, yy]) => { img.rect(x, yy, 2, 3, hex('#5f9a5a')); img.set(x, yy, hex('#86c27c')); });
  img.save('nook.png');
}

for (const mode of ['light', 'dark']) {
  woodBack(mode); plank(mode); side(mode); crown(mode); kioskWall(mode); awning(mode); ledge(mode); cork(mode);
  sign('NEWS', `sign-news-${mode}.png`, mode);
  sign('PAPERS', `sign-papers-${mode}.png`, mode);
}
pin(); nook();
console.log('pixel art written to', OUT);
