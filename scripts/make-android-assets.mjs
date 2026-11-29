// Generates the Android launcher icons, adaptive-icon foregrounds and splash screens for Ebla
// (same pixel books as the web icon). Run: node scripts/make-android-assets.mjs android/app/src/main/res
import { deflateSync } from 'node:zlib';
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const BG = '#131a14';
// the glyph on a 64×64 grid: three books on a shelf
const GLYPH = [[14, 16, 9, 32, '#dcf25a'], [25, 12, 9, 36, '#f3f7ec'], [36, 18, 8, 30, '#dcf25a'], [10, 48, 44, 5, '#8fa88c']];

function png(w, h, { bg = BG, glyphSize, round = false }) {
  const px = Buffer.alloc(w * h * 4);
  const set = (x, y, [r, g, b], a = 255) => { const i = (y * w + x) * 4; px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = a; };
  if (bg) { const c = rgb(bg); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) set(x, y, c); }
  // glyph spans x 10..54, y 12..53 of the grid → centre it
  const u = glyphSize / 44, ox = w / 2 - 32 * u, oy = h / 2 - 32.5 * u;
  for (const [gx, gy, gw, gh, col] of GLYPH) {
    const c = rgb(col);
    for (let y = Math.round(oy + gy * u); y < Math.round(oy + (gy + gh) * u); y++)
      for (let x = Math.round(ox + gx * u); x < Math.round(ox + (gx + gw) * u); x++) if (x >= 0 && y >= 0 && x < w && y < h) set(x, y, c);
  }
  if (round) { const r = w / 2; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const d = Math.hypot(x + 0.5 - r, y + 0.5 - r); if (d > r) px[(y * w + x) * 4 + 3] = 0; else if (d > r - 1) px[(y * w + x) * 4 + 3] = Math.round(255 * (r - d)); } }
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const res = process.argv[2];
const DENS = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, k] of Object.entries(DENS)) {
  const L = Math.round(48 * k), F = Math.round(108 * k);
  writeFileSync(join(res, `mipmap-${d}`, 'ic_launcher.png'), png(L, L, { glyphSize: L * 0.62 }));
  writeFileSync(join(res, `mipmap-${d}`, 'ic_launcher_round.png'), png(L, L, { glyphSize: L * 0.56, round: true }));
  // adaptive foreground: transparent, glyph inside the 66dp safe zone
  writeFileSync(join(res, `mipmap-${d}`, 'ic_launcher_foreground.png'), png(F, F, { bg: null, glyphSize: F * 0.44 }));
}
// splash screens: replace every splash.png with Ebla's, same size
for (const dir of readdirSync(res).filter((n) => n.startsWith('drawable'))) {
  const f = join(res, dir, 'splash.png');
  if (!existsSync(f)) continue;
  const b = readFileSync(f);
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
  writeFileSync(f, png(w, h, { glyphSize: Math.min(w, h) * 0.28 }));
}
writeFileSync(join(res, 'values', 'ic_launcher_background.xml'), `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${BG.toUpperCase()}</color>\n</resources>\n`);
// monochrome status-bar icon for notifications (white books on transparent)
writeFileSync(join(res, 'drawable', 'ic_stat_book.xml'), `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp" android:viewportWidth="64" android:viewportHeight="64">
    <path android:fillColor="#FFFFFFFF" android:pathData="M14,16h9v32h-9z M25,12h9v36h-9z M36,18h8v30h-8z M10,50h44v4h-44z"/>
</vector>
`);
console.log('android assets written');
