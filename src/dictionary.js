/*
 * Word lookups. Offline first: an English dictionary built from WordNet 3.1 ships with the app
 * (public/dict/wordnet-en.bin, made by scripts/build-dictionary.mjs) and is loaded the first time
 * you look something up. When you're online, Wiktionary covers words WordNet doesn't know and
 * Wikipedia explains names, places and organisations.
 */

const POS_LABEL = { n: 'noun', v: 'verb', a: 'adjective', r: 'adverb' };

let dictP = null;
/** Start loading the dictionary (it's a few MB, so do it before it's needed). */
export function preloadDictionary() {
  if (!dictP) {
    dictP = (async () => {
      const res = await fetch(import.meta.env.BASE_URL + 'dict/wordnet-en.bin');
      if (!res.ok) throw new Error('dictionary missing');
      const buf = new Uint8Array(await res.arrayBuffer());
      let text;
      if (buf[0] === 0x1f && buf[1] === 0x8b) {
        const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
        text = await new Response(stream).text();
      } else text = new TextDecoder().decode(buf); // a server already un-gzipped it
      return JSON.parse(text);
    })();
    dictP.catch(() => { dictP = null; });
  }
  return dictP;
}

// irregular forms WordNet's suffix rules can't undo
const IRREGULAR = Object.fromEntries(`
went:go gone:go was:be were:be been:be is:be am:be are:be has:have had:have did:do done:do
said:say made:make took:take taken:take came:come saw:see seen:see knew:know known:know got:get gotten:get
gave:give given:give found:find thought:think told:tell became:become left:leave felt:feel brought:bring
began:begin begun:begin kept:keep held:hold wrote:write written:write stood:stand heard:hear meant:mean
met:meet ran:run paid:pay sat:sit spoke:speak spoken:speak lay:lie lain:lie led:lead grew:grow grown:grow
lost:lose fell:fall fallen:fall sent:send built:build understood:understand drew:draw drawn:draw
broke:break broken:break spent:spend rose:rise risen:rise drove:drive driven:drive bought:buy wore:wear
worn:wear chose:choose chosen:choose sought:seek threw:throw thrown:throw caught:catch dealt:deal won:win
forgot:forget forgotten:forget sold:sell fought:fight taught:teach ate:eat eaten:eat flew:fly flown:fly
hid:hide hidden:hide shook:shake shaken:shake slept:sleep swore:swear sworn:swear struck:strike
woke:wake woken:wake froze:freeze frozen:freeze stole:steal stolen:steal fled:flee sang:sing sung:sing
swam:swim swum:swim rode:ride ridden:ride bit:bite bitten:bite bore:bear borne:bear tore:tear torn:tear
withdrew:withdraw withdrawn:withdraw overtook:overtake undertook:undertake undertaken:undertake
forbade:forbid forbidden:forbid foresaw:foresee arose:arise arisen:arise bound:bind wound:wind
men:man women:woman children:child feet:foot teeth:tooth geese:goose mice:mouse people:person
lives:life wives:wife knives:knife leaves:leaf halves:half selves:self wolves:wolf thieves:thief
criteria:criterion phenomena:phenomenon data:datum media:medium analyses:analysis crises:crisis
theses:thesis hypotheses:hypothesis indices:index matrices:matrix appendices:appendix
better:good best:good worse:bad worst:bad more:much most:much less:little least:little further:far farther:far
`.trim().split(/\s+/).map((p) => p.split(':')));

const RULES = {
  n: [['s', ''], ['ses', 's'], ['xes', 'x'], ['zes', 'z'], ['ches', 'ch'], ['shes', 'sh'], ['men', 'man'], ['ies', 'y']],
  v: [['s', ''], ['ies', 'y'], ['es', 'e'], ['es', ''], ['ed', 'e'], ['ed', ''], ['ing', 'e'], ['ing', '']],
  a: [['er', ''], ['est', ''], ['er', 'e'], ['est', 'e'], ['ier', 'y'], ['iest', 'y']],
};

// irregular forms that aren't verbs (the rest of the list is)
const IRREGULAR_POS = { men: 'n', women: 'n', children: 'n', feet: 'n', teeth: 'n', geese: 'n', mice: 'n', people: 'n', lives: 'n', wives: 'n', knives: 'n', leaves: 'n', halves: 'n', selves: 'n', wolves: 'n', thieves: 'n', criteria: 'n', phenomena: 'n', data: 'n', media: 'n', analyses: 'n', crises: 'n', theses: 'n', hypotheses: 'n', indices: 'n', matrices: 'n', appendices: 'n', better: 'a', best: 'a', worse: 'a', worst: 'a', more: 'a', most: 'a', less: 'a', least: 'a', further: 'a', farther: 'a' };

/** Base forms to try for a word, most likely first: [form, part of speech it's probably used as]. */
function baseForms(w) {
  const out = [];
  if (IRREGULAR[w]) out.push([IRREGULAR[w], IRREGULAR_POS[w] || 'v']);
  for (const [pos, rules] of Object.entries(RULES)) {
    for (const [suf, rep] of rules) {
      if (w.length > suf.length + 1 && w.endsWith(suf)) {
        const b = w.slice(0, -suf.length) + rep;
        out.push([b, pos]);
        // running → run, stopped → stop
        if (!rep && /([b-df-hj-np-tv-z])\1$/.test(b)) out.push([b.slice(0, -1), pos]);
      }
    }
  }
  if (w.endsWith('ly') && w.length > 4) out.push([w.slice(0, -2), 'r'], [w.slice(0, -3) + 'y', 'r']); // quickly → quick
  return out;
}

/** Tidy a selection into something to look up: “Ministers’,” → ministers */
export function cleanTerm(s) {
  return s.replace(/[‘’]/g, "'").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/'s$/i, '').replace(/\s+/g, ' ').trim();
}

/**
 * Offline definition: { word, lemma, groups: [{ pos, label, senses: [{ def, ex, syn }] }] } or null.
 * A multi-word selection is looked up as a phrase ("give up", "per capita").
 */
export async function define(term) {
  const d = await preloadDictionary();
  const w = cleanTerm(term).toLowerCase();
  if (!w) return null;
  const groupsOf = (lemma) => {
    const groups = [];
    for (const i of d.w[lemma] || []) {
      const [pos, def, ex, syn] = d.s[i].split('|');
      let g = groups.find((x) => x.pos === pos);
      if (!g) { g = { pos, label: POS_LABEL[pos], senses: [] }; groups.push(g); }
      g.senses.push({ def, ex, syn: syn ? syn.split(',').filter((x) => x.toLowerCase() !== lemma) : [] });
    }
    return groups;
  };
  // an inflected form ("ministers", "deliberated", "went"): the base word, its likely part of speech first
  const exact = groupsOf(w);
  // ("quickly" is an adverb in its own right: don't send it to "quick")
  const base = baseForms(w).find(([b, pos]) => b !== w && !(pos === 'r' && exact.length) && groupsOf(b).some((g) => g.pos === pos));
  if (base) {
    const [lemma, pos] = base;
    const groups = groupsOf(lemma).sort((a, b) => (b.pos === pos) - (a.pos === pos));
    // "running" is also a noun of its own: show that after the verb
    for (const g of exact) groups.push({ ...g, label: `${g.label} · “${w}”`, pos: g.pos + ':' + w });
    return { word: cleanTerm(term), lemma, groups };
  }
  if (exact.length) return { word: cleanTerm(term), lemma: w, groups: exact };
  // last resort: any base form at all
  for (const [b] of baseForms(w)) { const g = groupsOf(b); if (g.length) return { word: cleanTerm(term), lemma: b, groups: g }; }
  return null;
}

const strip = (html) => {
  const doc = new DOMParser().parseFromString(html || '', 'text/html');
  doc.querySelectorAll('style, script, sup.reference').forEach((e) => e.remove()); // Wiktionary inlines CSS
  return doc.body.textContent.replace(/\s+/g, ' ').trim();
};
const timeout = (ms) => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };

/** Wiktionary (online), same shape as define(). */
export async function wiktionary(term) {
  const w = cleanTerm(term);
  for (const t of [...new Set([w, w.toLowerCase()])]) {
    try {
      const res = await fetch(`https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(t.replace(/ /g, '_'))}`, { signal: timeout(7000) });
      if (!res.ok) continue;
      const en = (await res.json()).en;
      if (!en?.length) continue;
      const groups = en.filter((g) => !/^(symbol|letter|numeral)$/i.test(g.partOfSpeech)).slice(0, 4).map((g) => ({
        pos: g.partOfSpeech, label: g.partOfSpeech.toLowerCase(),
        senses: g.definitions.map((x) => ({ def: strip(x.definition), ex: strip(x.examples?.[0] || ''), syn: [] })).filter((x) => x.def).slice(0, 4),
      })).filter((g) => g.senses.length);
      if (groups.length) return { word: w, lemma: t, groups, source: 'Wiktionary' };
    } catch { /* offline or blocked */ }
  }
  return null;
}

/** Wikipedia summary for a name, place, organisation…: { title, extract, url, thumb } or null. */
export async function wikipedia(term) {
  const t = cleanTerm(term);
  if (!t) return null;
  try {
    const res = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(t.replace(/ /g, '_'))}?redirect=true`, { signal: timeout(7000) });
    if (!res.ok) return null;
    const j = await res.json();
    if (!j.extract || j.type === 'disambiguation' && j.extract.length < 80) return null;
    return { title: j.title, extract: j.extract, url: j.content_urls?.mobile?.page || j.content_urls?.desktop?.page, thumb: j.thumbnail?.source };
  } catch { return null; }
}
