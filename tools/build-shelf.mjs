// Builds www/games/shelf.json, the "Find games" list, from the copy of the IFDB database on the IF Archive:
// every game on IFDB that the interpreters here can run and that the IF Archive has.
// Fields: t title, a author, y year, id IFDB id, s system, r rating, n votes, m minutes, g genre, d blurb, l language if not
// English, c [IFComp year, place], b good for beginners (above 1: our picks, highest first), x sexual content, u download, f file in the zip.
//   node tools/build-shelf.mjs                 newest copy (about 36 MB, new ones appear every three months)
//   node tools/build-shelf.mjs dump.zip        a copy you already have
//   add --check to ask the IF Archive whether each game file is still there (one short request per game,
// about ten minutes)
// For games in a zip it reads just the zip's file list from the Archive, to find the story file.
// It never contacts IFDB. Listings are CC BY 3.0 US (see CREDITS.md); the games themselves are only linked to.
import { readFileSync, writeFileSync } from 'node:fs';
import { zipEntries, unzip, storyIn, storiesIn } from '../www/unzip.js';

const DUMPS = 'https://ifarchive.org/if-archive/info/ifdb/';
const OUT = new URL('../www/games/shelf.json', import.meta.url);
const args = process.argv.slice(2), check = args.includes('--check'), local = args.find((a) => !a.startsWith('--'));

async function download() {
  const page = await (await fetch(DUMPS)).text();
  const name = [...page.matchAll(/ifdb-archive-\d{8}\.zip/g)].map((m) => m[0]).sort().pop();
  if (!name) throw new Error('No database copy found at ' + DUMPS);
  console.log('Downloading ' + name + ' …');
  const r = await fetch(DUMPS + name); if (!r.ok) throw new Error('Download failed: ' + r.status);
  return new Uint8Array(await r.arrayBuffer());
}
const zip = local ? new Uint8Array(readFileSync(local)) : await download();
const sql = new TextDecoder().decode(await unzip(zip, zipEntries(zip).find((e) => e.name.endsWith('.sql'))));

// all rows of a table, as objects
function table(name) {
  const head = sql.indexOf('CREATE TABLE `' + name + '`'); if (head < 0) throw new Error('No table ' + name);
  const cols = [...sql.slice(head, sql.indexOf('\n)', head)).matchAll(/^\s+`(\w+)` /gm)].map((m) => m[1]);
  const rows = [], insert = 'INSERT INTO `' + name + '` VALUES', esc = { n: '\n', r: '\r', t: '\t', 0: '\0' };
  for (let i = sql.indexOf(insert, head); i >= 0; i = sql.indexOf(insert, i)) {
    i += insert.length;
    for (;;) {
      i = sql.indexOf('(', i) + 1;
      const row = {};
      for (const c of cols) {
        if (sql[i] === "'") {
          let s = '', from = ++i;
          for (;; i++) {
            const ch = sql[i];
            if (ch === '\\') { s += sql.slice(from, i) + (esc[sql[i + 1]] ?? sql[i + 1]); from = ++i + 1; }
            else if (ch === "'") { if (sql[i + 1] !== "'") break; s += sql.slice(from, ++i); from = i + 1; }
          }
          row[c] = s + sql.slice(from, i++);
        } else {
          const from = i; while (sql[i] !== ',' && sql[i] !== ')') i++;
          const v = sql.slice(from, i); row[c] = v === 'NULL' ? null : v;
        }
        i++; // the comma, or the closing bracket
      }
      rows.push(row);
      while (/\s/.test(sql[i])) i++;
      if (sql[i] === ';') break;
    }
  }
  return rows;
}
const group = (rows, key) => { const m = new Map(); for (const r of rows) { if (!m.has(r[key])) m.set(r[key], []); m.get(r[key]).push(r); } return m; };

const games = new Map(table('games').map((g) => [g.id, g])), links = group(table('gamelinks'), 'gameid');
const reviews = group(table('reviews'), 'gameid'), times = group(table('playertimes'), 'gameid'), tags = group(table('gametags'), 'gameid');
// IFDB's names for the formats the interpreters here can run
const RUNS = { zcode: 'Z-code', 'blorb/zcode': 'Z-code', glulx: 'Glulx', 'blorb/glulx': 'Glulx', tads2: 'TADS 2', tads3: 'TADS 3', hugo: 'Hugo', adrift: 'ADRIFT', adrift39: 'ADRIFT', adrift38: 'ADRIFT' };
const formats = new Map(table('filetypes').map((f) => [f.id, f.externid]));

function plain(html) {
  const ent = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
  let s = (html || '').replace(/<\/?(br|p|div|li|h\d)\b[^>]*>/gi, '\u0001').replace(/<[^>]*>/g, ' ').replace(/&(#x?[\da-f]+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1)) : ent[e.toLowerCase()] ?? m);
  // a line that ended without a full stop gets a dash, so the next one doesn't run into it
  s = s.replace(/[ \t\r\n]+/g, ' ').replace(/([^\s\u0001])[ \u0001]*\u0001[ \u0001]*(?=\S)/g, (m, c) => c + (/[\p{L}\p{N}]/u.test(c) ? ' – ' : ' ')).replace(/[\s\u0001]+/g, ' ').trim();
  s = s.replace(/\s*[([]?(--?|–|—)?\s*(from )?(the )?(IF ?Comp|IF Competition) \d{4} blurb[\])]?\.?$/i, '').trim();
  if (s.length <= 420) return s;
  s = s.slice(0, 420);
  const stop = Math.max(s.lastIndexOf('. '), s.lastIndexOf('? '), s.lastIndexOf('! '));
  return stop > 200 ? s.slice(0, stop + 1) + ' …' : s.slice(0, s.lastIndexOf(' ')) + ' …';
}
function archived(url) {
  let u; try { u = new URL(url); } catch (e) { return null; }
  return /^((www|mirror)\.)?ifarchive\.org$/.test(u.hostname) && u.pathname.startsWith('/if-archive/') ? 'https://ifarchive.org' + u.pathname : null;
}
// made with a system whose story files run here, whatever the download is labelled as
const PARSER = /^(inform|tads|hugo|adrift|zil|dialog)/i;
// our own picks, shown first under "good first games" and on the empty library, in this order
const PICKS = ['qzftg3j8nh5f34i2' /* 9:05 */, 'j0sata4yi32bi2xj' /* The Bat */, 'z9mk3i7w95wtdqnz' /* So, You've Never Played a Text Adventure Before, Huh? */];
function entry(g, comp) {
  // links to the game itself that can run here; bit 0 of attrs marks a game file, compression a packed one
  const runs = (links.get(g.id) || []).filter((l) => (l.attrs & 1) && RUNS[formats.get(l.fmtid)]).sort((a, b) => a.displayorder - b.displayorder);
  // newer games are often listed as a web version only, but its zip usually has the story file as well
  const web = runs.length || !PARSER.test(g.system || '') ? [] : (links.get(g.id) || []).filter((l) => /\.zip$/i.test(l.url) && archived(l.url)).sort((a, b) => b.attrs - a.attrs || a.displayorder - b.displayorder);
  if (!runs.length && !web.length) return null;
  const packed = (l) => l.compression ? formats.get(l.compression) : null;
  const here = runs.filter((l) => archived(l.url) && (!packed(l) || (packed(l) === 'zip' && /\.zip$/i.test(l.url))));
  const best = here.find((l) => !packed(l)) || here[0] || web[0];
  const e = { t: g.title, a: g.author, y: comp ? comp[0] : parseInt(g.published, 10) || 0, id: g.id, s: RUNS[formats.get((best || runs[0]).fmtid)] || '' };
  const stars = (reviews.get(g.id) || []).filter((r) => r.rating && !(r.RFlags & 2)).map((r) => +r.rating);
  if (stars.length) { e.r = +(stars.reduce((a, b) => a + b) / stars.length).toFixed(2); e.n = stars.length; }
  const min = (times.get(g.id) || []).map((t) => +t.time_in_minutes).filter(Boolean).sort((a, b) => a - b);
  if (min.length) e.m = (min[(min.length - 1) >> 1] + min[min.length >> 1]) / 2; // the median
  const tagged = (re) => (tags.get(g.id) || []).some((t) => re.test(t.tag));
  if (tagged(/\bbeginners?\b(?!.*comp)/i) && e.n >= 5) e.b = 1; // players' own "good for beginners" and the like
  if (PICKS.includes(g.id)) e.b = 1 + PICKS.length - PICKS.indexOf(g.id);
  if (tagged(/^(sexual content|explicit sex|sex|aif|adult|pornograph\w*|erotica?)$/i)) e.x = 1;
  const lang = (g.language || 'en').toLowerCase().split(/[-_, ]/)[0]; if (!/^en(glish)?$/.test(lang)) e.l = lang;
  if (comp) e.c = comp;
  if (g.genre) e.g = g.genre;
  const d = plain(g.desc); if (d) e.d = d;
  if (best) { e.u = archived(best.url); if (packed(best) && best.compressedprimary) e.f = best.compressedprimary; }
  return e;
}

const comps = new Map();
for (const c of table('competitions')) {
  const m = (c.title || '').match(/^(?:IF ?Comp|Interactive Fiction Competition|\d+\w* Annual Interactive Fiction Competition)\D*(\d{4})/i) || ((c.series || '').match(/^(IF ?Comp|(Annual )?Interactive Fiction Competition)/i) && (c.title || '').match(/()(\d{4})/));
  if (m) comps.set(c.compid, +(m[2] || m[1]));
}
console.log('Comps: ' + [...comps.values()].sort().join(' '));
// the special prizes have placings of their own
const side = new Set(table('compdivs').filter((d) => /congeniality|rising star|golden banana/i.test(d.divname || '')).map((d) => d.divid));
const entered = new Map(); // game: [year, place] in IFComp
for (const r of table('compgames')) {
  const year = comps.get(r.compid); if (!year || side.has(r.divid)) continue;
  const place = parseInt(r.place, 10) || 0, had = entered.get(r.gameid);
  if (!had || (place && (!had[1] || place < had[1]))) entered.set(r.gameid, [year, place]);
}
// games that are only elsewhere are listed if people may be looking for them
let shelf = [...games.values()].map((g) => entry(g, entered.get(g.id))).filter((e) => e && (e.u || e.c || e.n >= 10))
  .sort((a, b) => b.y - a.y || a.t.localeCompare(b.t));

// the names in a zip on the Archive, from its last part
async function peek(url) {
  for (const n of [65536, 2e6]) {
    const r = await fetch(url, { headers: { Range: 'bytes=-' + n } });
    if (r.status === 404) return { gone: true };
    if (!r.ok) throw new Error('status ' + r.status);
    const b = new Uint8Array(await r.arrayBuffer()), total = +((r.headers.get('content-range') || '').split('/')[1] || b.length);
    try { return { url: archived(r.url) || url, entries: zipEntries(b, total - b.length) }; } catch (e) { if (!(e instanceof RangeError)) throw e; }
  }
  throw new Error('file list too long');
}
// which file in a zip is this game? Some zips hold a whole mini-competition, so don't guess: null if it isn't clear
const letters = (s) => s.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '');
function pick(entries, e) {
  const all = storiesIn(entries), named = e.f && /\.\w+$/.test(e.f) && storyIn(entries, e.f);
  if (named || all.length < 2) return named || all[0] || null;
  const title = letters(e.t.replace(/^(the|a|an) /i, '')), short = letters(e.t.split(/[:(]/)[0].replace(/^(the|a|an) /i, ''));
  const stem = (f) => letters(f.name.split('/').pop().replace(/\.\w+$/, ''));
  for (const fits of [(f) => stem(f).includes(title), (f) => short.length > 3 && stem(f).includes(short), (f) => stem(f).length > 4 && title.includes(stem(f)), (f) => title.length > 4 && f.name.split('/').slice(1, -1).some((d) => letters(d).includes(title))]) {
    const hits = all.filter(fits); if (hits.length && new Set(hits.map(stem)).size === 1) return hits[0];
  }
  return new Set(all.map(stem)).size === 1 ? all[0] : null; // the same game in two formats
}
const BY_EXT = [[/\.(z\d|zblorb|zlb)$/i, 'Z-code'], [/\.(ulx|gblorb|glb|blb)$/i, 'Glulx'], [/\.gam$/i, 'TADS 2'], [/\.t3$/i, 'TADS 3'], [/\.hex$/i, 'Hugo'], [/\.taf$/i, 'ADRIFT']];
const todo = shelf.filter((e) => e.u && (check || /\.zip$/i.test(e.u)));
console.log('Asking the IF Archive about ' + todo.length + ' files …');
await Promise.all([0, 1, 2, 3].map(async () => {
  for (let e; (e = todo.pop());) {
    const drop = (why) => { console.log('  ' + why + ': ' + e.t + ' (' + e.y + ')  ' + e.u); delete e.u; delete e.f; };
    try {
      if (/\.zip$/i.test(e.u)) {
        const z = await peek(e.u), story = z.entries && pick(z.entries, e);
        if (z.gone) drop('gone'); else if (!story) drop(storiesIn(z.entries).length ? 'unclear which file it is' : 'no story file inside');
        else { e.u = z.url; e.f = story.name; e.s = (BY_EXT.find(([re]) => re.test(story.name)) || [])[1] || e.s; }
      } else {
        const r = await fetch(e.u, { method: 'HEAD' });
        if (r.status === 404) drop('gone'); else if (r.ok) e.u = archived(r.url) || e.u;
      }
    } catch (x) { console.log('  could not check (' + x.message + '), kept: ' + e.t); }
    await new Promise((ok) => setTimeout(ok, 100));
  }
}));
// two games can't be the same file; whoever the file is named after keeps it
const owner = group(shelf.filter((e) => e.f), 'f');
for (const l of owner.values()) for (const e of l) {
  if (!l.some((o) => o !== e && o.u === e.u) || letters(e.f).includes(letters(e.t))) continue;
  console.log('  shares its file: ' + e.t + '  ' + e.f); e.drop = true;
}
for (const e of shelf) if (e.drop) { delete e.u; delete e.f; delete e.drop; }
shelf = shelf.filter((e) => e.s && (e.u || e.c || e.n >= 10)); // some turned out not to be playable
if (shelf.length < 2000) throw new Error('Only ' + shelf.length + ' games found: the database layout may have changed. Nothing written.');
writeFileSync(OUT, '[\n' + shelf.map((e) => JSON.stringify(e)).join(',\n') + '\n]\n');
// the picks on their own, so the empty library can show them without loading the whole list
writeFileSync(new URL('picks.json', new URL('../www/games/', import.meta.url)), JSON.stringify(shelf.filter((e) => e.b > 1).sort((a, b) => b.b - a.b), null, 1) + '\n');
console.log(shelf.length + ' games, ' + shelf.filter((e) => e.u).length + ' playable with one tap');
