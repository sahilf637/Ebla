// Builds the offline English dictionary (public/dict/wordnet-en.bin) from WordNet 3.1.
//   npm pack wordnet-db && tar xzf wordnet-db-*.tgz && node scripts/build-dictionary.mjs package/dict
// WordNet licence: public/dict/WORDNET-LICENSE.txt (ships next to the data, as the licence requires).
// Output: gzip of JSON { s: ["pos|definition|example|synonym,synonym", …], w: { lemma: [senseIndex, …] } }
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) { console.error('usage: node scripts/build-dictionary.mjs <wordnet dict dir>'); process.exit(1); }
const POS = { noun: 'n', verb: 'v', adj: 'a', adv: 'r' };
const MAX_SENSES = 6; // per word and part of speech: the common meanings, not every rare one

const senses = [], senseIdx = new Map(), words = Object.create(null); // no prototype: "constructor" is a word too
const clean = (w) => w.replace(/\(\w+\)$/, '').replace(/_/g, ' ');

for (const [file, p] of Object.entries(POS)) {
  // synsets: offset → { words, gloss }
  const syn = new Map();
  for (const line of readFileSync(join(dir, 'data.' + file), 'utf8').split('\n')) {
    if (!line || line.startsWith('  ')) continue;
    const [head, gloss = ''] = line.split(' | ');
    const f = head.split(' ');
    const n = parseInt(f[3], 16);
    const ws = [];
    for (let i = 0; i < n; i++) ws.push(clean(f[4 + i * 2]));
    syn.set(f[0], { ws, gloss: gloss.trim() });
  }
  // index: lemma → synsets, most common sense first
  for (const line of readFileSync(join(dir, 'index.' + file), 'utf8').split('\n')) {
    if (!line || line.startsWith('  ')) continue;
    const f = line.trim().split(' ');
    const lemma = clean(f[0]);
    const pc = Number(f[3]);
    const offsets = f.slice(6 + pc).slice(0, MAX_SENSES);
    for (const off of offsets) {
      const key = p + off;
      let i = senseIdx.get(key);
      if (i === undefined) {
        const s = syn.get(off);
        if (!s) continue;
        const parts = s.gloss.split(/;\s*(?=")/);
        const def = parts[0].replace(/;\s*$/, '').trim();
        const ex = (parts[1] || '').replace(/^"|"$/g, '').split('"')[0].trim();
        i = senses.length;
        senses.push([p, def, ex, s.ws.slice(0, 6).join(',')].join('|'));
        senseIdx.set(key, i);
      }
      (words[lemma] ||= []).push(i);
    }
  }
}
const json = JSON.stringify({ v: 1, s: senses, w: words });
mkdirSync('public/dict', { recursive: true });
const gz = gzipSync(json, { level: 9 });
writeFileSync('public/dict/wordnet-en.bin', gz);
console.log(`${Object.keys(words).length} words, ${senses.length} senses, ${(json.length / 1e6).toFixed(1)} MB → ${(gz.length / 1e6).toFixed(1)} MB gzipped`);
