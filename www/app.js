// Lamplit: a minimal interactive fiction player on top of emglken.
import { isZip, zipEntries, unzip, storyIn } from './unzip.js';
import { LANGS, browserLang, lang, tr, num } from './i18n.js';
const $ = (id) => document.getElementById(id);

/* ---------------- storage (IndexedDB) ---------------- */
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('lamplit', 2);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('games')) d.createObjectStore('games', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('files')) d.createObjectStore('files', { keyPath: 'path' });
      if (!d.objectStoreNames.contains('sessions')) d.createObjectStore('sessions', { keyPath: 'id' });
    };
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); res(r.result); };
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error('blocked'));
    setTimeout(() => rej(new Error('timeout')), 4000);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode), s = t.objectStore(store);
    const r = fn(s);
    t.oncomplete = () => res(r && 'result' in r ? r.result : undefined);
    t.onerror = () => rej(t.error);
  });
}
const put = (store, v) => tx(store, 'readwrite', (s) => s.put(v));
const get = (store, k) => tx(store, 'readonly', (s) => s.get(k));
const all = (store) => tx(store, 'readonly', (s) => s.getAll());
const del = (store, k) => tx(store, 'readwrite', (s) => s.delete(k));

const prefs = (() => { let p = {}; try { p = JSON.parse(localStorage.getItem('lamplit-prefs') || '{}'); } catch (e) {} return p; })();
delete prefs.kb; delete prefs.keyboard; // keyboard settings are gone: always the clean keyboard, measured height
function savePrefs() { try { localStorage.setItem('lamplit-prefs', JSON.stringify(prefs)); } catch (e) {} }

/* ---------------- formats ---------------- */
const AUTOSAVE = new Set(['zcode', 'glulx', 'tads', 'hugo', 'adrift']); // formats whose autosave has been tested with real games
const ENGINES = { zcode: 'bocfel', glulx: 'git', tads: 'tads', hugo: 'hugo', adrift: 'scare' };
function sniff(name, b) {
  const s4 = (o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  if (b.length > 12 && s4(0) === 'FORM' && s4(8) === 'IFRS') {
    for (let o = 12; o + 8 < b.length;) {
      const id = s4(o), len = (b[o + 4] << 24 | b[o + 5] << 16 | b[o + 6] << 8 | b[o + 7]) >>> 0;
      if (id === 'ZCOD') return 'zcode';
      if (id === 'GLUL') return 'glulx';
      o += 8 + len + (len & 1);
      if (o > 4e6 && id !== 'RIdx') break;
    }
  }
  if (s4(0) === 'Glul') return 'glulx';
  if (/\.(t3|gam)$/i.test(name) || s4(0) === 'T3-i' || s4(0) === 'TADS') return 'tads';
  if (/\.hex$/i.test(name)) return 'hugo';
  if (/\.taf$/i.test(name)) return 'adrift';
  if (/\.z[1-8]$/i.test(name) || (b[0] >= 1 && b[0] <= 8)) return 'zcode';
  return null;
}
const FMT_LABEL = { zcode: 'Z-CODE', glulx: 'GLULX', tads: 'TADS', hugo: 'HUGO', adrift: 'ADRIFT' };
function prettyTitle(name) {
  return name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/* ---------------- Z-code dictionary (for spoiler-safe filtering) ---------------- */
function zDictionary(b) {
  try {
    const v = b[0]; if (v < 1 || v > 8) return null;
    const w = (a) => (b[a] << 8) | b[a + 1];
    const dict = w(0x08); const nsep = b[dict]; const elen = b[dict + nsep + 1];
    const n = (w(dict + nsep + 2) << 16) >> 16; const start = dict + nsep + 4;
    const A0 = 'abcdefghijklmnopqrstuvwxyz', A1 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', A2 = ' \n0123456789.,!?_#\'"/\\-:()';
    let alpha = [A0, A1, A2];
    const at = v >= 5 ? w(0x34) : 0;
    if (at) alpha = [0, 1, 2].map((i) => Array.from({ length: 26 }, (_, j) => String.fromCharCode(b[at + i * 26 + j])).join(''));
    const tlen = v <= 3 ? 4 : 6; const words = new Map();
    for (let i = 0; i < Math.abs(n); i++) {
      const e = start + i * elen; let zs = [];
      for (let k = 0; k < tlen; k += 2) { const x = w(e + k); zs.push((x >> 10) & 31, (x >> 5) & 31, x & 31); }
      let s = '', a = 0;
      for (let k = 0; k < zs.length; k++) {
        const z = zs[k];
        if (z === 0) { s += ' '; a = 0; } else if (z === 4) a = 1; else if (z === 5) a = 2;
        else if (z === 6 && a === 2) { s += String.fromCharCode((zs[k + 1] << 5) | zs[k + 2]); k += 2; a = 0; }
        else if (z >= 6) { s += alpha[a][z - 6]; a = 0; }
      }
      s = s.trim().toLowerCase();
      if (s) words.set(s, b[e + tlen]);
    }
    return { words, len: v <= 3 ? 6 : 9 };
  } catch (e) { return null; }
}

/* ---------------- compression in a worker (for autosave) ---------------- */
let gzWorker = null, gzN = 0;
const gzJobs = new Map();
// hands the bytes over to the worker: they can't be used here afterwards
function gzip(bytes) {
  return new Promise((res, rej) => {
    if (!gzWorker) {
      gzWorker = new Worker('gzip-worker.js');
      gzWorker.onmessage = (e) => { const j = gzJobs.get(e.data.n); gzJobs.delete(e.data.n); if (j) { if (e.data.gz) j.res(e.data.gz); else j.rej(new Error(e.data.error)); } };
      gzWorker.onerror = () => { for (const j of gzJobs.values()) j.rej(new Error('worker')); gzJobs.clear(); gzWorker = null; };
    }
    gzJobs.set(++gzN, { res, rej });
    gzWorker.postMessage({ n: gzN, bytes }, [bytes.buffer]);
  });
}

/* ---------------- Dialog (files for the interpreter) ---------------- */
class Dialog {
  constructor() { this.async = true; this.mem = {}; this.work = '/usr'; this.onprompt = null; }
  async init() {}
  get_dirs() { return { storyfile: '/story', system_cwd: '/', temp: '/tmp', working: this.work }; }
  set_storyfile_dir(p) { return { storyfile: p, working: this.work }; }
  async read(p) {
    if (this.mem[p]) return this.mem[p];
    if (p.startsWith('/usr/')) { const r = await get('files', p).catch(() => null); if (r) return (this.mem[p] = new Uint8Array(r.data)); }
    return null;
  }
  async exists(p) { return !!(await this.read(p)); }
  async write(files) {
    for (const [p, d] of Object.entries(files)) {
      const copy = new Uint8Array(d);
      this.mem[p] = copy;
      if (p.startsWith('/usr/')) await put('files', { path: p, data: copy.buffer, time: Date.now() }).then(() => { if (p.endsWith('.glksave') && this.onsave) this.onsave(); }, () => {});
    }
  }
  async delete(p) { delete this.mem[p]; await del('files', p).catch(() => {}); }
  prompt(ext, save) { return this.onprompt ? this.onprompt(ext, save) : Promise.resolve(null); }
}

/* ---------------- directions in the story ---------------- */
const DIR_RE = /\b(north-east|north-west|south-east|south-west|northeast|northwest|southeast|southwest|north|south|east|west|upstairs|downstairs|nordosten|nordwesten|südosten|südwesten|norden|süden|osten|westen)\b/gi;
function withDirections(text) {
  const f = document.createDocumentFragment(); let at = 0;
  for (const m of text.matchAll(DIR_RE)) {
    if (m.index > at) f.append(text.slice(at, m.index));
    const sp = document.createElement('span'); sp.className = 'dir'; sp.textContent = m[0]; f.append(sp);
    at = m.index + m[0].length;
  }
  if (at < text.length) f.append(text.slice(at));
  return f;
}

/* ---------------- autocomplete ---------------- */
const VERBS = ['look', 'examine', 'take', 'drop', 'inventory', 'open', 'close', 'read', 'put', 'give', 'ask', 'tell', 'talk', 'push', 'pull', 'turn', 'light', 'unlock', 'lock', 'wear', 'remove', 'eat', 'drink', 'search', 'enter', 'exit', 'climb', 'wait', 'again', 'undo', 'save', 'restore', 'restart', 'score', 'help', 'hint', 'north', 'south', 'east', 'west', 'northeast', 'northwest', 'southeast', 'southwest', 'up', 'down', 'in', 'out'];
const STOP = new Set('the a an and or of to in on at by for with from into onto is are was were be been you your yours it its there here this that these those as but not no yes all any some can cant can\'t don\'t do does did have has had he she they them his her their we our us i me my mine what which who whom whose when where why how than then so too very just only also over under about above below out up down off again more most such own same other s t'.split(' '));
// what usually follows "verb noun ...": the preposition(s) to suggest next
const PREPS = { ask: ['about', 'for'], tell: ['about'], quiz: ['about'], consult: ['about'], show: ['to'], give: ['to'], offer: ['to'], feed: ['to'],
  put: ['in', 'on', 'under', 'behind'], place: ['in', 'on'], insert: ['in', 'into'], drop: ['in', 'on'], throw: ['at', 'in', 'to'],
  unlock: ['with'], lock: ['with'], open: ['with'], attack: ['with'], hit: ['with'], cut: ['with'], tie: ['to'], fill: ['with'], pour: ['into', 'on'],
  take: ['from'], remove: ['from'], get: ['from', 'off', 'in'], dig: ['with', 'in'], burn: ['with'], light: ['with'], fix: ['with'], clean: ['with'] };
// prepositions that can come straight after the verb
const PREPS1 = { look: ['at', 'under', 'in', 'behind', 'through'], talk: ['to', 'with'], listen: ['to'], go: ['north', 'south', 'east', 'west', 'up', 'down', 'in', 'out'], climb: ['up', 'down', 'on', 'over'], sit: ['on', 'in'], lie: ['on', 'in'], jump: ['over', 'on'], search: [], get: ['in', 'on', 'up', 'out', 'off'] };
const ALLPREPS = new Set(Object.values(PREPS).flat().concat(Object.values(PREPS1).flat()));
const ABBREV = new Set(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw', 'u', 'd', 'x', 'i', 'l', 'z', 'g', 'q']);

// hold a word: what to offer for it. "fixed": things nobody can pick up
// rose: the compass, row by row, as [label, command]; more: what doesn't fit on it
const ACTIONS = {
  en: { rose: [['nw', 'northwest'], ['n', 'north'], ['ne', 'northeast'], ['w', 'west'], ['look', 'look'], ['e', 'east'], ['sw', 'southwest'], ['s', 'south'], ['se', 'southeast']], more: ['up', 'down', 'in', 'out'],
    look: 'examine', take: 'take', dirs: ['north', 'south', 'east', 'west', 'northeast', 'northwest', 'southeast', 'southwest', 'north-east', 'north-west', 'south-east', 'south-west', 'up', 'down', 'upstairs', 'downstairs'],
    fixed: /^(doors?|doorway|gates?|windows?|walls?|floor|ceiling|roof|sky|sun|moon|stars?|ground|room|bedroom|bathroom|kitchen|hall|hallway|house|building|street|road|path|trees?|forest|river|lake|sea|stairs|staircase|ladder|bed|desk|cupboard|wardrobe|dresser|fireplace|man|woman|boy|girl|guard|king|queen|shopkeeper|bartender|captain|doctor|wizard|troll)$/,
    fits: [[/^(doors?|gates?|windows?|box|boxes|mailbox|chest|trunk|case|suitcase|briefcase|bags?|drawers?|cupboard|cabinet|wardrobe|dresser|safe|envelope|jar|crate|wallet|purse|package|parcel|fridge|refrigerator|locker)$/, 'open'],
      [/^(books?|notebook|letters?|notes?|signs?|papers?|newspaper|magazine|leaflet|scrolls?|maps?|poster|diary|journal|plaque|label|inscription|card|envelope|pamphlet|page)$/, 'read'],
      [/^(lamps?|lantern|candles?|torch|match|matches|fire|fireplace)$/, 'light'],
      [/^(cloak|coat|hat|cap|gloves?|boots?|shoes|shirt|jacket|robe|ring|mask|dress|trousers|pants|clothes|clothing|helmet|amulet|necklace|glasses)$/, 'wear'],
      [/^(food|bread|apple|cake|sandwich|cheese|meat|pie|fruit|cookie|biscuit|mushroom|egg)$/, 'eat'],
      [/^(water|wine|beer|coffee|tea|potion|milk|juice)$/, 'drink'],
      [/^(button|lever|switch)$/, 'push'], [/^(lever|rope|chain|cord|handle)$/, 'pull'], [/^(dial|knob|crank|wheel)$/, 'turn'], [/^(trees?|ladder|stairs|staircase)$/, 'climb'],
      [/^(man|woman|boy|girl|guard|king|queen|shopkeeper|bartender|captain|doctor|wizard|troll)$/, 'talk to'], [/^(telephone|phone)$/, 'answer']] },
  de: { rose: [['nw', 'nordwesten'], ['n', 'norden'], ['no', 'nordosten'], ['w', 'westen'], ['schau', 'schau'], ['o', 'osten'], ['sw', 'südwesten'], ['s', 'süden'], ['so', 'südosten']], more: ['hoch', 'runter', 'rein', 'raus'],
    look: 'untersuche', take: 'nimm', dirs: ['norden', 'süden', 'osten', 'westen', 'nordosten', 'nordwesten', 'südosten', 'südwesten'],
    fixed: /^(türe?n?|tor|fenster|wand|wände|boden|decke|himmel|mond|sonne|baum|bäume|haus|straße|weg|treppe|bett|schrank|mann|frau)$/,
    fits: [[/^(türe?|tor|fenster|kiste|truhe|schachtel|koffer|tasche|schublade|schrank|briefkasten|umschlag)$/, 'öffne'], [/^(buch|brief|zettel|schild|zeitung|karte|notiz|tagebuch)$/, 'lies']] },
};

const allIn = (rs, style) => rs.every((r) => r.style === style || !r.text.trim());

const HOLD_MS = 400; // how long to hold a word before its commands appear

/* ---------------- the player (GlkOte implementation + UI) ---------------- */
class Player {
  constructor() {
    this.story = $('inner'); this.box = $('story'); this.input = $('in'); this.mir = $('mir');
    this.unsaved = 0; // roughly how much play a save would keep: 5 per command, 1 per key press
    this.seen = new Map(); this.turnNo = 0; this.history = []; this.taps = 0;
    this.pendingPrompt = false; this.lastP = null; this.winBuffer = null; this.winGrid = null;
    this.inputReq = null; this.gen = 0; this.waiting = false; this.dict = null; this.promptMode = null;
    this.grids = {}; this.charQueue = []; this.menuKeys = {};
    this.vm = null; this.thaw = null; this.touched = false; this.autoOK = false; this.saving = null; this.lastCmd = '';
    this.bindUI();
  }

  /* ---- GlkOte API ---- */
  init(opts) {
    this.accept = opts.accept;
    this.send({ type: 'init', metrics: this.metrics(), support: ['timer'] });
  }
  metrics() {
    const cols = Math.max(30, Math.min(80, Math.floor((this.box.clientWidth || 360) / 9.5)));
    return { width: cols * 10, height: 2000, gridcharwidth: 10, gridcharheight: 20, buffercharwidth: 10, buffercharheight: 20,
      buffermarginx: 0, buffermarginy: 0, graphicsmarginx: 0, graphicsmarginy: 0, gridmarginx: 0, gridmarginy: 0, inspacingx: 0, inspacingy: 0, outspacingx: 0, outspacingy: 0 };
  }
  dispose() {
    this.closeVerbs(); this.dead = true; if (this.ac) this.ac.abort(); if (this.ro) this.ro.disconnect();
    this.setTimer(0); clearTimeout(this.autoT);
  }
  setTimer(ms) {
    if (this.timer) clearInterval(this.timer);
    this.timerMs = ms || 0;
    this.timer = ms ? setInterval(() => { if (!this.waiting && this.inputReq) this.send({ type: 'timer' }); }, ms) : null;
  }
  send(ev) {
    if (this.waiting || this.dead) return;
    this.waiting = true; ev.gen = this.gen; this.accept(ev);
  }
  update(d) {
    if (this.dead) return;
    this.waiting = false;
    if (this.thaw && d.type !== 'error') return; // the opening of a game that is about to be replaced by its autosave
    if (d.type === 'error') { this.thaw = null; this.endResume(); this.say(tr('[Interpreter error: {0}]', d.message)); return; }
    if (d.type === 'pass') return;
    if (d.type === 'retry') { setTimeout(() => this.send({ type: 'refresh' }), 2000); return; }
    if (d.type !== 'update' || d.gen === this.gen) return;
    this.gen = d.gen;
    if (d.windows) {
      const keep = {};
      for (const w of d.windows) {
        if (w.type === 'buffer' && (!this.winBuffer || !d.windows.some((x) => x.id === this.winBuffer))) this.winBuffer = w.id;
        if (w.type === 'grid') {
          const g = this.grids[w.id] || { lines: [] };
          g.w = w.gridwidth; g.h = w.gridheight; g.top = w.top || 0; g.lines.length = Math.min(g.lines.length, g.h);
          keep[w.id] = g;
        }
      }
      this.grids = keep;
      const ids = Object.keys(keep).map(Number).sort((a, b) => keep[a].top - keep[b].top);
      this.winGrid = ids.length ? ids[0] : null;
    }
    const turn = this.beginTurn();
    for (const c of d.content || []) {
      if (c.id === this.winBuffer) this.buffer(c, turn);
      else if (this.grids[c.id]) this.grid(c);
    }
    this.endTurn(turn);
    this.setTimer(0);
    this.inputReq = (d.input || []).find((i) => i.type === 'line') || (d.input || []).find((i) => i.type === 'char') || null;
    this.special = d.specialinput && d.specialinput.type === 'fileref_prompt' ? d.specialinput : null;
    if (d.timer) this.setTimer(d.timer);
    this.renderGrids();
    if (this.special) this.filePrompt(this.special);
    else this.setInputMode();
    if (d.disable && !d.input && !this.special) this.ended();
    else if (this.inputReq && this.inputReq.type === 'char' && this.charQueue.length) setTimeout(() => this.sendChar(this.charQueue.shift(), true), 60);
    else this.charQueue = [];
    if (this.resume) this.autoResume();
    if (this.note && !this.resume && this.inputReq) { const n = this.note; this.note = null; this.say(n); }
  }
  /* ---- autosave: the whole state of the engine, kept after every turn (see tools/patch-engines.mjs) ---- */
  // called whenever the engine starts waiting for input
  idle() {
    if (this.thaw) { this.unfreeze(this.thaw); return; }
    if (!this.touched) return;
    clearTimeout(this.autoT); this.autoT = setTimeout(() => this.autosave(), 600); // after the new text has slid in
  }
  // returns a promise that settles once the newest state is stored
  autosave() {
    clearTimeout(this.autoT);
    if (this.saving) return this.saving.then(() => this.touched && !this.dead ? this.autosave() : undefined);
    // not while naming a file, and not after "quit": you want to come back to the turn before
    if (!this.touched || this.dead || this.over || this.resume || this.thaw || this.promptMode || !this.inputReq || /^(q|quit)$/i.test(this.lastCmd)) return Promise.resolve();
    if (this.unsaved < 5 && !this.autoOK) return Promise.resolve(); // a new game replaces the last one's autosave once it is really played
    const snap = this.vm && this.vm.lamplitSnapshot && window.CompressionStream ? this.vm.lamplitSnapshot() : null;
    if (!snap) return Promise.resolve();
    this.touched = false;
    const ui = { html: this.story.innerHTML, openP: !!this.lastP && this.lastP === [...this.story.querySelectorAll('p')].pop(),
      turnNo: this.turnNo, seen: [...this.seen], history: this.history, gen: this.gen, winBuffer: this.winBuffer, winGrid: this.winGrid, grids: this.grids,
      inputReq: this.inputReq, pendingPrompt: this.pendingPrompt, timerMs: this.timerMs, unsaved: this.unsaved };
    const rec = { id: this.gameId, engine: this.vm.lamplitEngine, buffer: snap.buffer, data: snap.data, sp: snap.sp, ui: structuredClone(ui), time: Date.now() };
    this.saving = (async () => {
      rec.mem = await gzip(snap.mem);
      await put('sessions', rec);
      await put('files', { path: '/auto/' + rec.id, time: rec.time, unsaved: ui.unsaved }); // the small part, for the library
      this.autoOK = true;
    })().catch(() => { this.autoOK = false; }).then(() => { this.saving = null; });
    return this.saving;
  }
  unfreeze(rec) {
    this.thaw = null;
    if (!this.vm.lamplitRestore(rec)) { start(current, null, NO_THAW); return; }
    const u = rec.ui;
    this.story.innerHTML = u.html;
    for (const k of ['turnNo', 'history', 'gen', 'winBuffer', 'winGrid', 'grids', 'inputReq', 'pendingPrompt', 'unsaved']) this[k] = u[k];
    this.seen = new Map(u.seen);
    this.lastP = u.openP ? [...this.story.querySelectorAll('p')].pop() : null;
    this.waiting = false; this.autoOK = true;
    this.setTimer(u.timerMs);
    this.box.style.visibility = ''; this.renderGrids(); this.setInputMode();
    this.anchor = [...this.story.querySelectorAll('.turn')].pop() || null; this.userScrolled = false;
    requestAnimationFrame(() => { this.reanchor(); this.updateMore(); });
  }
  // "continue" without an autosave: restore the newest save by itself. Many games open with "press space" or a yes/no question, so get
  // past those (out of sight) until a command prompt takes "restore". The restore replaces whatever was answered here.
  // If that never happens, hand control back to the player.
  autoResume() {
    const r = this.resume, q = this.inputReq;
    if (this.promptMode) {
      this.endResume();
      if (this.promptMode.save) return;
      // drop the intro: the story continues from the save
      $('inner').textContent = '';
      const n = document.createElement('p'); n.className = 'resumed';
      n.textContent = tr('Continued from “{0}” · saved {1}', r.name, ago(r.time));
      $('inner').append(n);
      this.input.value = r.name; this.submit();
      return;
    }
    if (!q && !this.over) return; // a timed pause: wait for the game to ask for something
    if (!q || (q.type === 'char' ? ++r.keys > 30 : ++r.lines > 6)) {
      this.endResume();
      this.say(tr('[Could not restore “{0}” automatically. When the game takes commands, type RESTORE.]', r.name));
      return;
    }
    if (q.type === 'char') this.sendChar(' ');
    else { this.inputReq = null; this.send({ type: 'line', window: q.id, value: r.lines % 2 ? 'restore' : 'yes' }); }
  }
  endResume() { this.resume = null; this.box.style.visibility = this.menuOn ? 'hidden' : ''; }

  getlibrary() { return null; }
  inited() { return true; }
  log() {}
  warning() {}
  error(e) { this.say('[' + e + ']'); }

  /* ---- rendering ---- */
  beginTurn() { const t = document.createElement('div'); t.className = 'turn'; t._n = 0; return t; }
  endTurn(t) {
    if (!t.childElementCount) return;
    const prev = this.story.querySelectorAll('.turn:not(.old)');
    prev.forEach((p) => p.classList.add('old'));
    this.story.querySelectorAll('.div').forEach((d) => d.remove());
    if (this.turnNo > 0) {
      const dv = document.createElement('div'); dv.className = 'div'; dv.setAttribute('aria-hidden', 'true'); dv.textContent = '· · ·';
      t.prepend(dv);
    }
    // While the text doesn't yet fill the screen there is nothing to scroll: the page is bottom-aligned and the new
    // text would just appear. Slide the page up by the same amount instead, so it feels like the same scroll-in.
    const inner = $('inner'), span = () => inner.lastElementChild ? inner.lastElementChild.offsetTop + inner.lastElementChild.offsetHeight - inner.firstElementChild.offsetTop : 0;
    const before = inner.firstElementChild ? span() : 0;
    this.story.append(t);
    if (before > 0 && this.turnNo >= 1) {
      const room = this.box.clientHeight - 40; // the page keeps 40px of padding at the top
      const shift = Math.min(span(), room) - Math.min(before, room);
      if (shift > 2 && inner.animate) inner.animate([{ transform: 'translateY(' + shift + 'px)' }, { transform: 'none' }], { duration: 450, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
    this.anchor = t; this.userScrolled = false;
    this.turnNo++;
    this.trim();
    // Bocfel replays the story so far when restoring; show it as earlier text and land on where you left off
    const marks = [...t.querySelectorAll('p')].filter((p) => /^\s*\[(Starting|End of) history playback\]\s*$/.test(p.textContent));
    if (marks.length) {
      const end = marks.find((p) => /End of/.test(p.textContent));
      if (end) {
        let n = end.previousElementSibling;
        while (n) { n.classList.add('hist'); n = n.previousElementSibling; }
        const after = end.nextElementSibling; marks.forEach((p) => p.remove());
        if (after) { this.anchor = after; requestAnimationFrame(() => { this.box.scrollTop = this.box.scrollHeight; this.updateMore(); }); return; }
      }
      marks.forEach((p) => p.remove());
    }
    requestAnimationFrame(() => this.scrollTo(t));
  }
  trim() { const ts = this.story.querySelectorAll('.turn'); for (let i = 0; i < ts.length - 200; i++) ts[i].remove(); }
  // position within the scrolled page, ignoring a slide-in that is still running
  yOf(n) { return Math.max(0, n.getBoundingClientRect().top - this.story.getBoundingClientRect().top); }
  scrollTo(t, smooth = this.turnNo > 1) {
    if (!t || !t.isConnected) return;
    // aim at your command line (not the divider above it) and keep it clear of the faded top edge
    const mark = t.querySelector('.echo') || t.querySelector('p') || t;
    const el = this.box, max = el.scrollHeight - el.clientHeight;
    // If the keyboard covers the page without shrinking it (as inside the Claude viewer), the browser pans the
    // whole page up to keep the input visible, so the top of the story is hidden under the screen edge.
    const pan = keyboardPan();
    const boxTop = el.getBoundingClientRect().top;
    const offset = Math.max(64, pan + 40 - boxTop);
    const top = Math.max(0, Math.min(max, this.yOf(mark) - offset));
    el.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
  }
  // after the screen changes size (keyboard, browser bars), keep the start of the newest text in view
  // a 1px line above the input: how far down the text you have read; gone once you are at the bottom
  updateMore() {
    const el = this.box, bar = document.getElementById('prog'); if (!bar) return;
    const more = el.scrollTop + el.clientHeight < el.scrollHeight - 8;
    bar.classList.toggle('on', more);
    // nothing to scroll: there is no scroll gesture to reveal the top bar, so keep it showing
    const fits = el.scrollHeight <= el.clientHeight + 2;
    if (fits !== this.fits) { this.fits = fits; if (fits) showBar(0); else showBar(1200); }
    if (!more) return;
    // measured over the newest reply, not the whole transcript, so the line actually moves
    let start = 0;
    if (this.anchor && this.anchor.isConnected) start = this.yOf(this.anchor);
    const seen = el.scrollTop + el.clientHeight - start, total = el.scrollHeight - start;
    bar.style.setProperty('--p', Math.max(0.04, Math.min(1, total > 0 ? seen / total : 1)).toFixed(4));
  }
  reanchor() { if (this.anchor && !this.userScrolled) this.scrollTo(this.anchor, false); }
  runs(content) {
    const out = [];
    if (!content) return out;
    for (let i = 0; i < content.length; i++) {
      const r = content[i];
      if (typeof r === 'string') { out.push({ style: r, text: content[i + 1] || '' }); i++; }
      else if (r && 'text' in r) out.push({ style: r.style || 'normal', text: r.text });
    }
    return out;
  }
  buffer(c, turn) {
    if (c.clear) { this.story.textContent = ''; this.pendingPrompt = false; this.lastP = null; }
    for (const line of c.text || []) {
      const rs = this.runs(line.content);
      if (line.append) {
        if (!rs.length) continue;
        if (this.pendingPrompt) { this.pendingPrompt = false; this.addLine([{ style: 'normal', text: '>' }].concat(rs), turn); continue; }
        if (this.lastP && this.lastP.isConnected && !this.lastP.classList.contains('echo')) { this.fill(this.lastP, rs); continue; }
        this.addLine(rs, turn); continue;
      }
      this.pendingPrompt = false;
      this.addLine(rs, turn);
    }
    // a trailing bare ">" is the game's prompt: we draw our own
    const last = turn.lastElementChild;
    if (last && last.tagName === 'P' && /^\s*>\s*$/.test(last.textContent) && !last.classList.contains('echo')) {
      last.remove(); turn._n--; this.pendingPrompt = true; this.lastP = null;
    }
  }
  addLine(rs, turn) {
    const text = rs.map((r) => r.text).join('');
    if (!text.trim()) { this.lastP = null; return; }
    const p = document.createElement('p');
    const isInput = rs.some((r) => r.style === 'input');
    if (isInput && rs.every((r) => r.style === 'input' || /^\s*>?\s*$/.test(r.text))) {
      p.className = 'echo';
      const cmd = rs.filter((r) => r.style === 'input').map((r) => r.text).join('');
      p.textContent = '> ' + cmd;
      this.lastP = p;
    } else {
      // a heading only if all of it is: games also use the heading style for single bold words
      if (allIn(rs, 'subheader')) p.className = 'hd';
      else if (allIn(rs, 'header')) p.className = 'title';
      else if (rs.every((r) => r.style === 'preformatted' || !r.text.trim())) p.className = 'pre';
      else if (rs.some((r) => r.style === 'blockquote')) p.className = 'bq';
      this.fill(p, rs);
      this.lastP = p;
    }
    turn.append(p);
  }
  fill(p, rs) {
    // a bold start that goes on as normal text was no heading after all
    if (p.className === 'hd' && p.childNodes.length && rs.some((r) => r.text.trim() && r.style !== 'subheader')) {
      const s = document.createElement('strong'); s.append(...p.childNodes); p.append(s); p.className = '';
    }
    for (const r of rs) {
      let node;
      const t = r.text.replace(/'/g, '’');
      if (r.style === 'emphasized' || r.style === 'note') { node = document.createElement('em'); node.textContent = t; }
      else if (r.style === 'alert') { node = document.createElement('strong'); node.textContent = t; }
      else if ((r.style === 'subheader' || r.style === 'header') && !/^(hd|title)$/.test(p.className)) { node = document.createElement('strong'); node.append(withDirections(t)); }
      else if (r.style === 'preformatted' && p.className !== 'pre') { node = document.createElement('span'); node.className = 'pre'; node.textContent = r.text; }
      else if (p.className === 'pre') node = document.createTextNode(r.text);
      else node = withDirections(t);
      p.append(node);
    }
    this.learn(p.textContent);
  }
  learn(text) {
    const n = this.turnNo;
    for (const m of text.toLowerCase().matchAll(/\p{L}[\p{L}'’-]*/gu)) {
      const w = m[0].replace(/[’']s$/, '').replace(/[’'-]+$/, '');
      if (w.length > 1 && !STOP.has(w)) this.seen.set(w, n);
    }
  }
  grid(c) {
    const g = this.grids[c.id]; if (!g) return;
    for (const l of c.lines || []) g.lines[l.line] = this.runs(l.content);
  }
  renderGrids() {
    const g = this.grids[this.winGrid];
    const strip = $('gridx'), menu = $('menu');
    if (!g) { strip.hidden = true; menu.hidden = true; return; }
    const text = (n) => (g.lines[n] || []).map((r) => r.text).join('');
    const parts = text(0).trim().split(/\s{2,}/);
    const locText = (parts[0] || '').toUpperCase().replace(/'/g, '’');
    if (locText !== $('loc').textContent && this.turnNo > 0) showBar(2500);
    $('loc').textContent = locText;
    $('score').textContent = parts.slice(1).join('  ').replace(/\s+/g, ' ').replace(/Score:\s*/i, 'Score ').replace(/Moves:\s*/i, '· Moves ').replace(/Turns:\s*/i, '· Turns ');
    const rows = [];
    for (let n = 1; n < g.h; n++) rows.push(n);
    const big = g.h >= 5, charMode = this.inputReq && this.inputReq.type === 'char';
    const topics = charMode ? this.topics([0, ...rows].map(text)) : null;
    this.menuOn = !!topics || (big && charMode);
    menu.hidden = !this.menuOn;
    if (this.menuOn) showBar(0); else if (this.wasMenu) setTimeout(hideBar, 0);
    this.wasMenu = this.menuOn;
    $('story').style.visibility = this.menuOn || this.resume ? 'hidden' : '';
    if (this.menuOn) {
      // a full-screen menu drawn by the game: show its lines as tappable rows
      const list = $('menurows'); list.textContent = '';
      if (topics) {
        $('menutitle').textContent = ''; strip.hidden = true;
        const at = this.menuHl = topics.findIndex((t) => t.on);
        topics.forEach((t, n) => {
          const b = document.createElement('button'); b.className = 'mrow' + (t.on ? ' hl' : ''); b.textContent = t.text;
          if (t.on) b.setAttribute('aria-current', 'true');
          b.addEventListener('click', () => this.pickRow(n, t.text)); list.append(b);
        });
        if (list.children[at]) list.children[at].scrollIntoView({ block: 'nearest' });
        return;
      }
      const hl = rows.find((n) => (g.lines[n] || []).some((r) => r.text.trim() && (r.style !== 'normal' || r.reverse)));
      this.menuHl = hl;
      $('menutitle').textContent = '';
      for (const n of rows) {
        const t = text(n).replace(/\s+$/, '');
        const b = document.createElement('button'); b.className = 'mrow' + (n === hl ? ' hl' : '');
        b.textContent = t || ' '; b.disabled = !t.trim();
        b.addEventListener('click', () => this.pickRow(n, t));
        list.append(b);
      }
      strip.hidden = true;
      return;
    }
    const extra = rows.map(text).filter((t) => t.trim());
    strip.hidden = !extra.length;
    strip.textContent = extra.map((t) => t.replace(/\s+$/, '')).join('\n');
    strip.classList.toggle('tall', big);
  }
  // Inform's classic help menu: "N = next, P = previous" in the status area, then the topics with a ">" at the chosen one,
  // either in the status area too or in the story text. Some games leave out the key list. Returns the topics, or null if this isn't one.
  topics(status) {
    const legend = /\bN\s*=\s*next\b|\bP\s*=\s*prev|\bQ\s*=\s*(quit|last|resume|return|previous)|\b(RETURN|ENTER)\s*=/i, all = status.join('\n');
    const named = /\bN\s*=\s*next\b/i.test(all) && /\bP\s*=\s*prev/i.test(all);
    this.menuKeys = named ? { up: 'p', down: 'n', escape: 'q' } : /\bBACKSPACE\b/i.test(all) ? { escape: 'delete' } : {};
    if (!named && status.length < 5) return null;
    const last = [...this.story.querySelectorAll('.turn')].pop();
    const inText = last && named ? [...last.querySelectorAll('p')].flatMap((p) => p.textContent.split('\n')) : [];
    for (const lines of [status.slice(1).filter((l) => !legend.test(l) && !/^\s*\[.*\]\s*$/.test(l)), inText]) {
      const out = lines.filter((l) => l.trim()).map((l) => ({ on: /^\s*>/.test(l), text: l.replace(/^\s*>?\s*/, '').trimEnd() }));
      if (out.length > 1 && out.filter((t) => t.on).length === 1) return out;
    }
    return null;
  }
  pickRow(n, t) {
    const hl = this.menuHl;
    if (hl != null) {
      const steps = n - hl, key = steps > 0 ? 'down' : 'up';
      this.charQueue = Array(Math.abs(steps)).fill(key).concat(['return']);
      this.sendChar(this.charQueue.shift(), true);
      return;
    }
    const m = t.trim().match(/^\(?([0-9a-z])[).:\]-]/i);
    if (m) this.sendChar(m[1].toLowerCase());
  }
  // the engine itself broke down: say so instead of leaving a blank page
  crashed() {
    if (this.dead || this.over) return;
    this.over = true; this.touched = false; this.thaw = null; this.inputReq = null; this.charQueue = []; this.setTimer(0); clearTimeout(this.autoT);
    this.menuOn = false; $('menu').hidden = true; $('story').style.visibility = ''; this.endResume();
    this.setInputMode(); $('cmd').style.visibility = 'hidden';
    this.say(tr('[Sorry, this game has crashed. It uses something its interpreter can’t handle.]'));
    const acts = document.createElement('div'), b = document.createElement('button'); acts.className = 'endacts'; b.className = 'btn'; b.textContent = tr('library');
    b.addEventListener('click', (e) => { e.stopPropagation(); leaveGame(); }); acts.append(b); $('inner').lastElementChild.append(acts);
  }
  say(text) {
    const t = this.beginTurn(); const p = document.createElement('p'); p.textContent = text; t.append(p); this.endTurn(t);
  }
  ended() {
    this.over = true; this.unsaved = 0;
    this.inputReq = null; this.setInputMode();
    $('cmd').style.visibility = 'hidden'; this.input.blur();
    const game = current, t = this.beginTurn(), p = document.createElement('p'), acts = document.createElement('div');
    p.textContent = tr('[The story has ended.]'); acts.className = 'endacts';
    const add = (label, fn) => {
      const b = document.createElement('button'); b.className = 'btn'; b.textContent = label;
      b.addEventListener('click', (e) => { e.stopPropagation(); fn(); }); acts.append(b); return b;
    };
    const first = add(tr('play again'), () => start(game)), lib = add(tr('library'), leaveGame);
    t.append(p, acts); this.endTurn(t);
    if (DESKTOP.matches) first.focus({ preventScroll: true });
    newestSave(game.id).then((s) => { if (s) lib.before(add(tr('restore “{0}”', s.name), () => start(game, s))); }).catch(() => {});
  }

  /* ---- input ---- */
  setInputMode() {
    const r = this.inputReq, ch = !!(r && r.type === 'char');
    this.charMode = ch;
    $('sugg').style.visibility = r ? '' : 'hidden';
    $('tag').hidden = !this.promptMode;
    this.input.placeholder = ch ? tr('or type a key') : this.promptMode ? tr(this.promptMode.save ? 'name it' : 'which one?') : (this.turnNo <= 1 ? tr('type, or tap a word') : '');
    $('sugg')._k = null;
    this.paint();
  }
  keyBar() {
    const bar = $('sugg'), keys = this.menuOn ? [['↑', 'up'], ['↓', 'down'], ['select ⏎', 'return'], ['back', 'escape']] : [['continue ⏎', 'return']];
    const k = 'keys:' + keys.map((x) => x[1]).join();
    if (bar._k === k) return;
    bar._k = k; bar.textContent = '';
    for (const [label, val] of keys) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = tr(label); b.className = 'key';
      b.addEventListener('pointerdown', (e) => e.preventDefault());
      b.addEventListener('click', () => { if (!this.dragged) this.sendChar(val); });
      bar.append(b);
    }
  }
  submit() {
    if (this.charMode) { this.input.value = ''; this.sendChar('return'); return; }
    const v = this.input.value.trim();
    if (this.promptMode) {
      const pm = this.promptMode; this.promptMode = null; $('tag').hidden = true;
      this.input.value = ''; this.paint();
      if (v && !pm.save) this.unsaved = 0; // restored
      this.touched = true;
      pm.resolve(v ? v.replace(/[^\w .-]/g, '').trim() : null);
      return;
    }
    const r = this.inputReq;
    if (!r || r.type !== 'line') return;
    if (v) { this.history = this.history.filter((h) => h !== v); this.history.push(v); if (this.history.length > 100) this.history.shift(); }
    this.histPos = null; this.unsaved += 5; this.touched = true; this.lastCmd = v;
    this.input.value = ''; this.inputReq = null; this.paint();
    this.send({ type: 'line', window: r.id, value: v });
  }
  sendChar(v, queued) {
    const r = this.inputReq;
    if (!r || r.type !== 'char') return;
    if (!queued) this.charQueue = [];
    if (this.menuOn) v = this.menuKeys[v] || v; // the keys the menu itself names
    if (!this.resume) { this.unsaved++; this.touched = true; this.lastCmd = ''; }
    this.inputReq = null;
    this.send({ type: 'char', window: r.id, value: v });
  }
  filePrompt(sp) {
    const save = sp.filemode !== 'read';
    const kind = sp.filetype === 'save' ? (save ? 'save as' : 'restore') : (sp.filetype === 'transcript' ? 'transcript' : 'file');
    const ext = sp.filetype === 'save' ? '.glksave' : (sp.filetype === 'data' ? '.glkdata' : '.txt');
    const done = (name) => this.send({ type: 'specialresponse', response: 'fileref_prompt', value: name ? { filename: this.dialog.work + '/' + name + ext } : null });
    if (!this.promptMode) {
      this.promptMode = { save, ext, resolve: done, names: [] };
      $('tag').textContent = tr(kind); $('tag').hidden = false;
      all('files').then((fs) => {
        if (!this.promptMode) return;
        this.promptMode.names = fs.filter((f) => f.path.startsWith(this.dialog.work + '/') && f.path.endsWith(ext)).sort((a, b) => b.time - a.time).map((f) => f.path.slice(this.dialog.work.length + 1, -ext.length));
        this.paint();
      }).catch(() => {});
    }
    this.inputReq = { type: 'line', id: -1 };
    this.setInputMode();
    this.input.focus({ preventScroll: true });
  }

  suggest() {
    const v = this.input.value;
    if (this.promptMode) {
      const pm = this.promptMode, part = v.trim().toLowerCase();
      if (pm.save && !v) return [];
      return pm.names.filter((n) => n.toLowerCase().startsWith(part) && n.toLowerCase() !== part).slice(0, 3);
    }
    if (!v.trim()) return [];
    const ends = /\s$/.test(v), parts = v.trim().toLowerCase().split(/\s+/);
    const partial = ends ? '' : parts[parts.length - 1], prior = ends ? parts : parts.slice(0, -1);
    const out = [];
    const ok = (w) => {
      if (!this.dict) return true;
      const k = w.slice(0, this.dict.len);
      return this.dict.words.has(k);
    };
    if (prior.length === 0) {
      if (ABBREV.has(partial)) return [];
      for (const h of this.history.slice().reverse()) if (h.toLowerCase().startsWith(partial) && h.toLowerCase() !== partial && h.includes(' ')) { out.push(h); if (out.length >= 1) break; }
      for (const vb of VERBS) if (vb.startsWith(partial) && vb !== partial && ok(vb)) out.push(vb);
      // words just mentioned (answers to questions like "which do you mean...")
      const recent = [...this.seen].filter(([w, n]) => n >= this.turnNo - 1 && w.startsWith(partial) && w !== partial && ok(w)).map(([w]) => w);
      out.push(...recent);
    } else {
      const verb = { x: 'examine', l: 'look', g: 'again' }[prior[0]] || prior[0];
      const rest = prior.slice(1);
      const usedPrep = rest.some((w) => ALLPREPS.has(w));
      const nouns = () => [...this.seen].filter(([w]) => w.startsWith(partial) && w !== partial && w.length > 2 && ok(w) && !VERBS.includes(w) && !ALLPREPS.has(w) && !prior.includes(w))
        .sort((a, b) => b[1] - a[1]).map(([w]) => w);
      const preps = (list) => list.filter((p) => p.startsWith(partial) && p !== partial && ok(p));
      if (rest.length === 0) {
        // right after the verb: "look at", "talk to" ... and the things you have seen
        out.push(...preps(PREPS1[verb] || []).slice(0, partial ? 3 : 1));
        out.push(...nouns());
      } else if (PREPS[verb] && !usedPrep && !ALLPREPS.has(rest[rest.length - 1])) {
        // "ask keeper |" -> about; "put lamp |" -> in / on; still allow a longer noun ("brass lamp")
        out.push(...preps(PREPS[verb]));
        if (partial) out.push(...nouns());
      } else if (partial || ALLPREPS.has(rest[rest.length - 1])) {
        out.push(...nouns());
      }
    }
    return [...new Set(out)].slice(0, 3);
  }
  paint() {
    if (this.charMode) { this.keyBar(); this.mir.textContent = ''; const c = document.createElement('span'); c.className = 'cur'; this.mir.append(c); return; }
    const v = this.input.value, s = this.suggest();
    const ends = !v || /\s$/.test(v), partial = ends ? '' : (v.match(/(\S+)$/) || ['', ''])[1].toLowerCase();
    let ghost = '';
    if (this.promptMode && s[0] && s[0].toLowerCase().startsWith(v.trim().toLowerCase()) && v) ghost = s[0].slice(v.trim().length);
    else if (partial && s[0] && s[0].toLowerCase().startsWith(partial)) ghost = s[0].slice(partial.length);
    else if (partial && s[0] && s[0].toLowerCase().startsWith(v.trim().toLowerCase())) ghost = s[0].slice(v.trim().length);
    this.best = s[0] || null;
    const i = this.input.selectionStart == null ? v.length : this.input.selectionStart;
    const tall = this.mir.clientHeight, atEnd = this.box.scrollHeight - this.box.scrollTop - this.box.clientHeight < 3;
    this.mir.textContent = '';
    const typedA = document.createElement('span'); typedA.className = 'typed'; typedA.textContent = v.slice(0, i);
    const cur = document.createElement('span'); cur.className = 'cur';
    const typedB = document.createElement('span'); typedB.className = 'typed'; typedB.textContent = v.slice(i);
    this.mir.append(typedA, cur, typedB);
    if (i === v.length) {
      // the word being typed, the cursor and the rest of the word stay together when the line wraps
      const tail = (v.match(/\S{1,20}$/) || [''])[0], word = document.createElement('span'); word.className = 'word typed';
      typedA.textContent = v.slice(0, v.length - tail.length); word.append(tail, cur); this.mir.append(word);
      if (!tail && !ghost) cur.classList.add('end'); // takes up room, so it moves to the next line instead of past the edge
      const [, first, rest] = ghost.match(/^(\S*)([^]*)$/);
      for (const [text, to] of [[first, word], [rest, this.mir]]) {
        if (!text) continue;
        const g = document.createElement('span'); g.className = 'gh'; g.textContent = text;
        g.addEventListener('pointerdown', (e) => e.preventDefault());
        g.addEventListener('click', () => { if (!this.dragged) this.accept1(s[0]); });
        to.append(g);
      }
    }
    // a very long command: keep the line with the cursor in view
    this.mir.scrollTop = Math.max(0, cur.offsetTop + cur.offsetHeight + 7 - this.mir.clientHeight);
    if (atEnd && this.mir.clientHeight > tall) this.box.scrollTop = this.box.scrollHeight; // the command grew: don't cover the last line
    const bar = $('sugg'); const keys = s.join('|');
    if (bar._k !== keys) {
      bar._k = keys; bar.textContent = '';
      for (const w of s) {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = w;
        b.addEventListener('pointerdown', (e) => e.preventDefault());
        b.addEventListener('click', () => { if (!this.dragged) this.accept1(w); });
        bar.append(b);
      }
    }
  }
  accept1(word) {
    const v = this.input.value;
    let nv;
    if (this.promptMode) nv = word;
    else if (word.includes(' ') && this.history.includes(word)) nv = word + ' ';
    else nv = (!v || /\s$/.test(v) ? v : v.replace(/\S+$/, '')) + word + ' ';
    this.input.value = nv; this.input.setSelectionRange(nv.length, nv.length); this.input.focus({ preventScroll: true }); this.paint();
  }
  insertWord(w) {
    if (!this.inputReq || this.inputReq.type !== 'line') return;
    const v = this.input.value, m = v.match(/(\S+)$/);
    if (m && w.startsWith(m[1].toLowerCase())) return this.accept1(w);
    const nv = v + (!v || /\s$/.test(v) ? '' : ' ') + w + ' ';
    this.input.value = nv; this.input.setSelectionRange(nv.length, nv.length); this.input.focus({ preventScroll: true }); this.paint();
  }
  tapWord(e) {
    if (!DESKTOP.matches && e.clientY - this.box.getBoundingClientRect().top < 56) { showBar(3000); return; }
    if (window.getSelection && String(window.getSelection())) return;
    const at = this.wordAt(e.clientX, e.clientY);
    if (!at) return;
    this.mark(at.range, 450); this.insertWord(at.word);
    if (!DESKTOP.matches && !prefs.holdTip && this.inputReq && this.inputReq.type === 'line' && ++this.taps === 3) {
      prefs.holdTip = 1; savePrefs();
      const tip = $('tip'); tip.textContent = tr('Tip: hold a word to see what you can do with it, or an empty spot for a compass.'); tip.hidden = false; setTimeout(() => { tip.hidden = true; }, 6000);
    }
  }
  wordAt(x, y) {
    const r = document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
    if (!r || r.startContainer.nodeType !== 3 || !this.box.contains(r.startContainer)) return null;
    const t = r.startContainer.data; let a = r.startOffset, b = a;
    const isW = (c) => /[\p{L}'’-]/u.test(c);
    while (a > 0 && isW(t[a - 1])) a--;
    while (b < t.length && isW(t[b])) b++;
    const word = t.slice(a, b).replace(/[’']s$/, '').replace(/^[’'-]+|[’'-]+$/g, '').toLowerCase();
    if (!word) return null;
    const range = document.createRange(); range.setStart(r.startContainer, a); range.setEnd(r.startContainer, b);
    return { word, range };
  }
  mark(range, ms) {
    if (!(window.CSS && CSS.highlights && window.Highlight)) return;
    clearTimeout(this._ht); CSS.highlights.set('tap', new Highlight(range));
    if (ms) this._ht = setTimeout(() => CSS.highlights.delete('tap'), ms);
  }
  /* hold a word (right-click with a mouse): whole commands for it, sent with one tap */
  commandsFor(word) {
    const r = this.inputReq, L = (this.box.lang || 'en').slice(0, 2), set = ACTIONS[L];
    if (!r || r.type !== 'line' || this.promptMode || !set || STOP.has(word) && !set.dirs.includes(word)) return [];
    const knows = (w) => L !== 'en' || !this.dict || this.dict.words.has(w.slice(0, this.dict.len));
    if (!knows(word)) return [];
    if (set.dirs.includes(word)) return [word];
    const extra = set.fits.filter(([re]) => re.test(word)).map(([, verb]) => verb);
    return [set.look, ...(set.fixed.test(word) ? [] : [set.take]), ...extra].filter((v) => knows(v.split(' ')[0])).slice(0, 4).map((v) => v + ' ' + word);
  }
  openVerbs(x, y, touch) {
    if (this.menuOn) return false;
    const at = this.wordAt(x, y), near = !!at && [...at.range.getClientRects()].some((q) => x > q.left - 12 && x < q.right + 12 && y > q.top - 8 && y < q.bottom + 8);
    const list = near ? this.commandsFor(at.word) : [];
    const r = this.inputReq, set = ACTIONS[(this.box.lang || 'en').slice(0, 2)];
    const rose = !list.length && r && r.type === 'line' && !this.promptMode && set;
    if (rose && touch && (x < 24 || x > innerWidth - 24)) return false; // the edges belong to the phone's back gesture
    if (!list.length && !rose && !(near && touch)) return false;
    const box = $('verbs'); box.textContent = ''; box.className = rose ? 'rose' : '';
    let into = box;
    const add = (label, fn, cls) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = label; if (cls) b.className = cls;
      b.setAttribute('role', 'menuitem'); b.act = fn;
      for (const ev of ['pointerdown', 'mousedown']) b.addEventListener(ev, (e) => e.preventDefault()); // the keyboard stays as it is
      b.addEventListener('click', () => fn(b)); into.append(b); return b;
    };
    for (const c of list) add(c, () => { this.closeVerbs(); this.sendAside(c); });
    if (rose) {
      // not on a thing: a compass around the finger. Directions named in the newest text stand out
      const now = [...this.story.querySelectorAll('.turn')].pop(), named = new Set([...(now ? now.querySelectorAll('.dir') : [])].map((d) => d.textContent.toLowerCase().replace('-', '').replace('stairs', '')));
      const go = (label, c, cls) => add(label, () => { this.closeVerbs(); this.sendAside(c); }, cls + (named.has(c) ? ' exit' : '')).setAttribute('aria-label', c);
      into = el('div', 'grid'); box.append(into); set.rose.forEach(([label, c], i) => go(label, c, i === 4 ? 'mid' : 'dir8'));
      into = el('div', 'more'); box.append(into); for (const c of set.more) go(c, c, 'side');
      into = box;
    }
    // text can't be selected by touch, because holding opens this menu
    if (touch && near) add(tr('copy paragraph'), async (b) => {
      const p = at.range.startContainer.parentElement.closest('p,pre') || at.range.startContainer.parentElement;
      try { await navigator.clipboard.writeText(p.innerText.trim()); b.textContent = tr('copied'); } catch (e) { b.textContent = tr('copying didn’t work'); }
      setTimeout(() => { if (b.isConnected) this.closeVerbs(); }, 900);
    }, 'quiet');
    if (rose) {
      box.hidden = false;
      const g = box.firstChild, half = g.offsetTop + g.offsetHeight / 2;
      box.style.left = Math.max(8, Math.min(innerWidth - box.offsetWidth - 8, x - box.offsetWidth / 2)) + 'px';
      box.style.top = Math.max(4, Math.min(viewH() - box.offsetHeight - 4, y - half)) + 'px';
      return 'rose';
    }
    // above the word if it fits there, with the first command next to the finger
    box.hidden = false; box.classList.remove('up');
    const q = at.range.getBoundingClientRect(), h = box.offsetHeight, wd = box.offsetWidth, end = this.box.getBoundingClientRect().bottom + 60;
    const up = q.top - h - 10 >= 4 || q.top > end - q.bottom;
    box.classList.toggle('up', up);
    box.style.top = Math.max(4, up ? q.top - h - 10 : Math.min(q.bottom + 10, end - h)) + 'px';
    box.style.left = Math.max(8, Math.min(innerWidth - wd - 8, x - wd / 2)) + 'px';
    this.mark(at.range); return true;
  }
  closeVerbs() {
    if ($('verbs').hidden) return;
    $('verbs').hidden = true; if (window.CSS && CSS.highlights) CSS.highlights.delete('tap');
  }
  // send a command and keep whatever was being typed
  sendAside(text) {
    if (!this.inputReq || this.inputReq.type !== 'line' || this.promptMode) return;
    const draft = this.input.value;
    this.input.value = text; this.submit();
    if (draft) { this.input.value = draft; this.paint(); }
    if (DESKTOP.matches) this.input.focus({ preventScroll: true });
  }
  setKeyboard(mode) {
    prefs.keyboard = mode; savePrefs();
    const clean = mode !== 'normal';
    document.body.classList.toggle('clean', clean);
    const v = this.input.value; this.input.type = clean ? 'password' : 'text'; this.input.value = v; this.paint();
  }
  bindUI() {
    // everything bound here is dropped when this player is replaced by a new game
    const ac = this.ac = new AbortController();
    const on = (t, ev, fn, o) => t.addEventListener(ev, fn, { ...(o || {}), signal: ac.signal });
    this.setKeyboard('clean');
    on($('cmd'), 'submit', (e) => { e.preventDefault(); this.submit(); });
    on(this.input, 'input', () => {
      if (this.charMode) { const v = this.input.value; this.input.value = ''; if (v) this.sendChar(v.slice(-1)); return; }
      // '.' picks the first suggestion: completes a half-typed word, or adds the next word after a space.
      // On an empty line it scrolls down while there is unread text, and picks otherwise.
      // ',' on an empty line scrolls up. Anywhere else both type normally.
      if (/\.$/.test(this.input.value) && !this.promptMode) {
        const before = this.input.value.slice(0, -1), m = before.match(/(\S+)$/);
        const unread = this.box.scrollTop + this.box.clientHeight < this.box.scrollHeight - 8;
        if (!(before === '' && unread)) {
          this.input.value = before;
          const best = this.suggest()[0];
          const fits = best && (!m || (best.toLowerCase().startsWith(m[1].toLowerCase()) && best.toLowerCase() !== m[1].toLowerCase()));
          if (fits) { this.accept1(best); return; }
          this.input.value = before + '.';
          if (before === '') { this.input.value = ''; this.paint(); return; }
        }
      }
      if (this.input.value === '.' || this.input.value === ',') {
        const down = this.input.value === '.'; this.input.value = ''; this.paint();
        const visible = this.box.clientHeight - keyboardPan();
        this.userScrolled = true;
        this.box.scrollBy({ top: (down ? 1 : -1) * Math.max(80, visible * 0.5), behavior: 'smooth' });
        return;
      }
      this.histPos = null; this.paint();
    });
    // the field doesn't know its text is drawn on several lines, so find the tapped place in the drawing
    on(this.input, 'click', (e) => {
      if (this.charMode || this.mir.clientHeight < 40 || !document.caretRangeFromPoint) return;
      this.input.style.pointerEvents = 'none'; this.mir.style.pointerEvents = 'auto';
      const r = document.caretRangeFromPoint(e.clientX, e.clientY);
      this.input.style.pointerEvents = this.mir.style.pointerEvents = '';
      if (!r || !this.mir.contains(r.startContainer)) return;
      const to = document.createRange(); to.setStart(this.mir, 0); to.setEnd(r.startContainer, r.startOffset);
      const at = Math.min(this.input.value.length, String(to).length); this.input.setSelectionRange(at, at);
    });
    ['keyup', 'click', 'focus', 'select'].forEach((ev) => on(this.input, ev, () => this.paint()));
    on(this.input, 'focus', () => { hideBar(); [350, 750, 1300].forEach((ms) => setTimeout(() => this.reanchor(), ms)); });
    on(document, 'selectionchange', () => { if (document.activeElement === this.input) this.paint(); });
    on(this.input, 'keydown', (e) => {
      if (this.charMode) return; // the game wants a key: see the document handler below
      if (e.key === 'PageUp' || e.key === 'PageDown') {
        e.preventDefault(); this.userScrolled = true;
        this.box.scrollBy({ top: (e.key === 'PageUp' ? -1 : 1) * this.box.clientHeight * 0.85, behavior: 'smooth' });
        return;
      }
      // Tab takes the first suggestion, even before you type any of it; the right arrow only completes a half-typed word
      if (((e.key === 'Tab' && !e.shiftKey) || (e.key === 'ArrowRight' && this.mir.querySelector('.gh'))) && !this.charMode && this.best && this.input.selectionStart === this.input.value.length) { e.preventDefault(); this.accept1(this.best); }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        if (!this.history.length) return;
        e.preventDefault();
        const n = this.history.length; let p = this.histPos == null ? n : this.histPos;
        p = Math.max(0, Math.min(n, p + (e.key === 'ArrowUp' ? -1 : 1))); this.histPos = p;
        this.input.value = p === n ? '' : this.history[p]; this.paint();
      } else if (e.key === 'Escape' && this.promptMode) { this.input.value = ''; this.submit(); }
    });
    // a tap adds the word to the command; holding it opens the commands for it. Without lifting, slide to one and let go to send it
    let hold = null, eat = 0;
    const drop = () => { if (hold) { clearTimeout(hold.timer); clearTimeout(hold.rest); } hold = null; };
    on(this.box, 'click', (e) => { if (e.timeStamp < eat) { eat = 0; return; } this.tapWord(e); });
    on(document, 'pointerdown', (e) => {
      if ($('verbs').hidden || $('verbs').contains(e.target)) return;
      this.closeVerbs(); eat = e.timeStamp + 700; // this tap only closes the menu
    }, { capture: true });
    on(this.box, 'touchstart', (e) => {
      drop(); if (e.touches.length > 1 || e.target.closest('button') || e.timeStamp < eat) return;
      const t = e.touches[0], h = hold = { x: t.clientX, y: t.clientY, open: false, item: null, was: false };
      h.timer = setTimeout(() => { if (hold === h) h.open = this.openVerbs(h.x, h.y, true); }, HOLD_MS);
    }, { passive: true });
    on(this.box, 'touchmove', (e) => {
      if (!hold) return;
      const t = e.touches[0];
      if (!hold.open) { if (Math.hypot(t.clientX - hold.x, t.clientY - hold.y) > 10) drop(); return; }
      if (e.cancelable) e.preventDefault();
      const under = document.elementFromPoint(t.clientX, t.clientY); let item = under && under.closest('#verbs button');
      if (hold.open === 'rose') {
        // a flick counts from where the finger went down, however far it goes; the buttons below the compass only when it rests on them
        const dx = t.clientX - hold.x, dy = t.clientY - hold.y, h = hold;
        const rest = item && !item.closest('.grid') ? item : null;
        if (h.over !== rest) { h.over = rest; clearTimeout(h.rest); if (rest) h.rest = setTimeout(() => { if (hold === h && h.over === rest) pick(h, rest); }, 160); }
        if (rest && h.item === rest) return;
        item = Math.hypot(dx, dy) < 26 ? null : $('verbs').querySelectorAll('.grid button')[[5, 8, 7, 6, 3, 0, 1, 2][(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8]];
        pick(h, item); return;
      }
      pick(hold, item);
    }, { passive: false });
    const pick = (hold, item) => {
      if (hold.item !== item) { if (hold.item) hold.item.classList.remove('on'); if (item) { item.classList.add('on'); hold.was = true; } hold.item = item; }
    };
    on(this.box, 'touchend', (e) => {
      const h = hold; drop(); if (!h || !h.open) return;
      if (e.cancelable) e.preventDefault(); // no click, and the keyboard stays as it is
      if (h.item) h.item.act(h.item); else if (h.was) this.closeVerbs(); // slid off again: never mind
    }, { passive: false });
    on(this.box, 'touchcancel', drop);
    on(this.box, 'contextmenu', (e) => {
      if (e.pointerType === 'touch' || !DESKTOP.matches) { e.preventDefault(); return; }
      if (e.shiftKey || String(window.getSelection())) return; // the browser's own menu
      if (this.openVerbs(e.clientX, e.clientY, false)) e.preventDefault();
    });
    on(this.box, 'scroll', () => { if (hold && !hold.open) drop(); if (!(hold && hold.open)) this.closeVerbs(); }, { passive: true });
    on(window, 'resize', () => this.closeVerbs());
    on(document, 'keydown', (e) => { if ($('verbs').hidden) return; this.closeVerbs(); if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); } }, { capture: true });
    // vertical swipes on the suggestion bar and the input line scroll the story
    let ty = 0, tx = 0, last = 0, lastT = 0, vel = 0, dragging = false, raf = 0;
    const glide = () => {
      vel *= 0.95; if (Math.abs(vel) < 0.02) return;
      this.box.scrollTop -= vel * 16; raf = requestAnimationFrame(glide);
    };
    for (const zone of [$('sugg'), $('cmd')]) {
      on(zone, 'touchstart', (e) => {
        cancelAnimationFrame(raf); const t = e.touches[0];
        ty = last = t.clientY; tx = t.clientX; lastT = e.timeStamp; vel = 0; dragging = false; this.dragged = false;
      }, { passive: true });
      on(zone, 'touchmove', (e) => {
        const t = e.touches[0], dy = t.clientY - ty, dx = t.clientX - tx;
        if (!dragging && Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) { dragging = true; this.dragged = true; this.userScrolled = true; }
        if (!dragging) return;
        e.preventDefault();
        const step = t.clientY - last, dt = Math.max(1, e.timeStamp - lastT);
        this.box.scrollTop -= step; vel = step / dt; last = t.clientY; lastT = e.timeStamp;
      }, { passive: false });
      on(zone, 'touchend', () => {
        if (dragging) { raf = requestAnimationFrame(glide); setTimeout(() => { this.dragged = false; }, 350); }
        dragging = false;
      }, { passive: true });
    }
    // show reading progress while there is unread text below
    let lastTop = 0;
    on(this.box, 'scroll', () => {
      this.updateMore();
      const t = this.box.scrollTop, d = t - lastTop; lastTop = t;
      if (!this.userScrolled) return;
      if (d < -12) showBar(2500); else if (d > 12) hideBar();
    }, { passive: true });
    this.ro = new ResizeObserver(() => this.updateMore()); this.ro.observe(this.story);
    ['touchmove', 'wheel'].forEach((ev) => on(this.box, ev, () => { this.userScrolled = true; }, { passive: true }));
    on(this.box, 'keydown', (e) => { if (/^(Arrow|Page|Home|End)/.test(e.key)) this.userScrolled = true; });
    on(document, 'keydown', (e) => {
      if (!this.inputReq || $('play').hidden || !$('sheet').hidden || e.ctrlKey || e.metaKey || e.altKey) return;
      const inInput = document.activeElement === this.input;
      if (this.inputReq.type !== 'char') {
        // typing always lands in the command line, wherever the focus went
        if (DESKTOP.matches && document.activeElement === document.body && e.key.length === 1) this.input.focus({ preventScroll: true });
        return;
      }
      if (inInput && (e.key.length === 1 || /^(Enter|Backspace|Tab)$/.test(e.key))) return; // these arrive through the input itself
      const map = { Enter: 'return', Escape: 'escape', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Backspace: 'delete', Tab: 'tab', PageUp: 'pageup', PageDown: 'pagedown', Home: 'home', End: 'end' };
      const v = map[e.key] || (e.key.length === 1 ? e.key : null);
      if (v) { e.preventDefault(); this.sendChar(v); }
    });
  }
}


/* ---------------- top bar: hidden while reading, shown when useful ---------------- */
const DESKTOP = window.matchMedia('(hover:hover) and (pointer:fine)'); // the top bar always shows here (see index.html)
let barTimer = 0;
function showBar(ms = 2500) {
  const bar = document.querySelector('#play .bar'); bar.classList.add('show');
  clearTimeout(barTimer); if (ms) barTimer = setTimeout(hideBar, ms);
}
function hideBar() {
  if (player && (player.menuOn || player.fits)) return;
  if (!$('sheet').hidden) return;
  document.querySelector('#play .bar').classList.remove('show');
}

/* ---------------- app shell ---------------- */
let player = null, current = null;

// resume: { auto: true } for the autosave, a named save, or nothing for a new game
const NO_THAW = tr('[Lamplit can’t reopen your exact place, probably because it has been updated.]');
async function start(game, resume, note) {
  const before = player;
  if (before) await before.autosave();
  let session = null;
  if (resume && resume.auto) {
    session = await get('sessions', game.id).catch(() => null);
    try { if (session) session.mem = new Uint8Array(await new Response(new Blob([session.mem]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); } catch (e) { session = null; }
    if (!session) { note = NO_THAW; resume = null; }
  }
  if (note && !resume) resume = await newestSave(game.id).catch(() => null); // the next best thing
  current = game; clearLink();
  game.lastPlayed = Date.now(); put('games', game).catch(() => {});
  $('lib').hidden = true; $('play').hidden = false; $('cmd').style.visibility = '';
  // a history entry of its own, so the browser's or phone's Back leads to the library
  if (!(history.state && history.state.play)) history.pushState({ play: true }, '');
  $('story').lang = game.lang || ''; // the menus may be in another language than the story
  $('loc').textContent = game.title.toUpperCase(); $('score').textContent = '';
  $('inner').textContent = ''; $('gridx').hidden = true; $('menu').hidden = true; $('story').style.visibility = '';
  showBar(3500);
  if (player) player.dispose();
  player = new Player();
  if (DESKTOP.matches) player.input.focus({ preventScroll: true });
  const dialog = new Dialog();
  dialog.work = '/usr/' + game.id;
  const data = new Uint8Array(game.data);
  dialog.mem['/story/' + game.file] = data;
  player.note = note || null;
  player.dialog = dialog; player.gameId = game.id; const pl = player; dialog.onsave = () => { pl.unsaved = 0; };
  if (session) { player.thaw = session; $('story').style.visibility = 'hidden'; }
  else if (resume) { player.resume = { name: resume.name, time: resume.time, keys: 0, lines: 0 }; $('story').style.visibility = 'hidden'; }
  if (game.format === 'zcode') player.dict = zDictionary(data);
  try {
    const mod = await import('./engines/' + ENGINES[game.format] + '.js');
    const vm = await mod.default();
    if (session && session.engine !== vm.lamplitEngine) { pl.thaw = null; start(game, null, NO_THAW); return; }
    if (AUTOSAVE.has(game.format)) { pl.vm = vm; vm.lamplitIdle = () => { if (!pl.dead) pl.idle(); }; }
    vm.start({ arguments: ['/story/' + game.file], Dialog: dialog, GlkOte: player });
  } catch (e) {
    pl.thaw = null; pl.endResume(); pl.say(tr('[Could not start the interpreter: {0}]', e && e.message || e));
  }
}

// where "continue" leads: the autosave, or a named save if that is newer
async function resumeOf(id) {
  const au = await get('files', '/auto/' + id).catch(() => null), sv = await newestSave(id).catch(() => null);
  return au && (!sv || au.time >= sv.time) ? { auto: true } : sv;
}
async function newestSave(id) {
  const pre = '/usr/' + id + '/', ext = '.glksave';
  const fs = (await all('files')).filter((f) => f.path.startsWith(pre) && f.path.endsWith(ext)).sort((a, b) => b.time - a.time);
  return fs.length ? { name: fs[0].path.slice(pre.length, -ext.length), time: fs[0].time } : null;
}

// ask before throwing away play that isn't saved
function ifSaved(question, go, label) {
  if (!player || player.unsaved < 5) { go(); return; }
  const pan = $('pan'); pan.textContent = '';
  const q = document.createElement('p'); q.className = 'ask'; q.textContent = question; pan.append(q);
  const add = (text, fn) => { const b = document.createElement('button'); b.className = 'it'; b.textContent = text; b.addEventListener('click', () => { closeMenu(); fn(); }); pan.append(b); };
  if (player.inputReq && player.inputReq.type === 'line' && !player.promptMode) add(tr('Save first'), () => cmd('save'));
  add(label, () => { player.unsaved = 0; go(); });
  add(tr('Keep playing'), () => {});
  openSheet();
}
function leaveGame() { if (history.state && history.state.play) history.back(); else ifSaved(LEAVE_Q, backToLibrary, tr('Leave without saving')); }
const LEAVE_Q = tr('Your latest progress isn’t saved.');
window.addEventListener('popstate', () => {
  if ($('play').hidden || (history.state && history.state.play)) return;
  const stay = () => history.pushState({ play: true }, '');
  if (!$('sheet').hidden) { stay(); closeMenu(); return; } // Back closes an open menu first
  if (player && player.unsaved >= 5 && !player.autoOK) { stay(); ifSaved(LEAVE_Q, leaveGame, tr('Leave without saving')); return; }
  backToLibrary();
});

function backToLibrary() {
  hideSheet(); $('play').hidden = true; $('lib').hidden = false; renderLibrary();
  if (player) { const p = player; clearInterval(p.timer); p.autosave().then(() => { p.dispose(); if (!$('lib').hidden) renderLibrary(); }); }
}

// a story file, or a zip with one in it. info: title, ifdb (its id there), story (which file in the zip)
async function addFile(file, info = {}) {
  let b = new Uint8Array(await file.arrayBuffer()), name = file.name;
  if (isZip(b)) {
    const e = await Promise.resolve().then(() => storyIn(zipEntries(b), info.story)).catch(() => null);
    if (!e) { alertNote(tr('There is no story file in that zip that this player knows.')); return null; }
    b = await unzip(b, e); name = e.name.split('/').pop();
  }
  const format = sniff(name, b);
  if (!format) { alertNote(tr('That file isn’t a story format this player knows.')); return null; }
  const game = { id: 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title: info.title || prettyTitle(name), file: name.replace(/[^\w.-]/g, '_'), format, size: b.length, added: Date.now(), lastPlayed: 0, data: b.buffer };
  if (info.ifdb) game.ifdb = info.ifdb;
  if (info.lang) game.lang = info.lang;
  await put('games', game);
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) {}
  return game;
}
function alertNote(t) { $('libnote').textContent = t; }


/* ---------------- Find games: the list is built in (tools/build-shelf.mjs); a game is downloaded from the IF Archive when you tap play ---------------- */
let shelf = null, shelfOpen = null, shelfY = 0, shelfRows = 60, download = null;
const find = { q: '', show: 'all', best: true, lang: '', year: 0, pick: null }; // what the page is showing
const FILTERS = [['all', 'all games'], ['first', 'good first games'], ...(lang === 'en' ? [] : [['own', 'in my language']]), ['short', 'under 2 hours'], ['ifcomp', 'IFComp']];
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const ordinal = (n) => lang === 'de' ? n + '. Platz' : n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
function playTime(m) {
  if (m < 55) return tr('about {0} minutes', Math.max(5, Math.round(m / 5) * 5));
  const h = Math.round(m / 30) / 2;
  return tr(h > 1 ? 'about {0} hours' : 'about {0} hour', (Math.floor(h) || '') + (h % 1 ? '½' : ''));
}
// a game with a handful of votes shouldn't beat one with hundreds: start everyone off with ten average ones
const rank = (e) => e.n ? (e.r * e.n + 32) / (e.n + 10) : 0;
const fold = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’]/g, '');
const inComp = (e) => e.c[1] === 1 ? tr('won IFComp {0}', e.c[0]) : e.c[1] ? tr('{0} in IFComp {1}', ordinal(e.c[1]), e.c[0]) : 'IFComp ' + e.c[0];
function langName(l) { try { return new Intl.DisplayNames([lang], { type: 'language' }).of(l); } catch (e) { return l; } }

// gets the story file, unpacked if it comes in a zip
async function fetchStory(e, signal, progress) {
  const r = await fetch(e.u, { signal }); if (!r.ok) throw new Error('status ' + r.status);
  const total = +r.headers.get('content-length') || 0, parts = []; let got = 0;
  for (const rd = r.body.getReader();;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; progress(total ? got / total : 0); }
  const name = decodeURIComponent(new URL(e.u).pathname.split('/').pop());
  return new File(parts, name);
}
const CREDIT_HTML = lang === 'en' ? 'Listings, blurbs, ratings and play times from <a href="https://ifdb.org" target="_blank" rel="noopener">IFDB</a> and its players, <a href="https://creativecommons.org/licenses/by/3.0/us/" target="_blank" rel="noopener">CC BY 3.0 US</a>, some shortened. Games come straight from the <a href="https://ifarchive.org" target="_blank" rel="noopener">IF Archive</a> and belong to their authors.' : tr('CREDIT_HTML');
function stopDownload() { if (download) { download.abort(); download = null; } }
function closeShelf() { stopDownload(); libView = 'lib'; renderLibrary(); }

// rows for games from the list: tap one to unfold it, then play. owned: games in the library by IFDB id; before: text ahead of the author
function gameRows(owned, before = () => '') {
  const scroller = document.querySelector('#lib .scroll');
  let close = null; // folds up the open row

  // fills "more" with what there is to know about a game and the way to play it; big: on a page of its own
  const details = (e, more, big) => {
    const link = (text, cls) => { const a = el('a', 'btn ' + cls, text); a.href = 'https://ifdb.org/viewgame?id=' + e.id; a.target = '_blank'; a.rel = 'noopener'; return a; };
    const offer = (problem) => {
      more.textContent = '';
      if (e.d) { const p = el('p', 'blurb', e.d); p.lang = e.l ? '' : 'en'; more.append(p); }
      more.append(el('div', 'meta', [e.c && inComp(e), e.n && (e.n === 1 ? tr('1 rating') : tr('{0} ratings', num(e.n))), e.m && playTime(e.m), e.g, e.l && langName(e.l), e.x && tr('sexual content')].filter(Boolean).join(' \u00b7 ')));
      if (problem) { const p = el('p', 'note', problem); p.setAttribute('role', 'alert'); more.append(p); }
      const acts = el('div', 'acts'), mine = owned.get(e.id);
      if (mine || e.u) {
        const b = el('button', big ? 'big' : 'btn pri', tr(mine && mine.lastPlayed ? 'continue' : problem ? 'try again' : 'play') + (big ? ' →' : ''));
        b.addEventListener('click', async () => { if (mine) { shelfY = scroller.scrollTop; start(mine, await resumeOf(mine.id)); } else load(); });
        const send = el('button', 'btn quiet', tr('share')); send.addEventListener('click', () => shareGame(e, send));
        if (big) { more.append(b); acts.append(link(tr('reviews on IFDB ↗'), 'quiet'), send); } else acts.append(b, link(tr('reviews on IFDB ↗'), 'quiet'), send);
      } else {
        more.append(el('p', 'note', tr('lamplit can’t fetch this one for you. Its IFDB page says where to get it; once you have the file, add it in the library.')));
        acts.append(link(tr('get it via IFDB ↗'), ''));
      }
      more.append(acts);
    };
    const load = async () => {
      stopDownload();
      const mine = download = new AbortController();
      const acts = more.querySelector('.acts'), bar = el('div', 'fetch'), fill = el('i'), line = el('div', 'acts'), stop = el('button', 'btn quiet', tr('cancel'));
      more.querySelectorAll('.note, .big').forEach((n) => n.remove());
      const say = el('span', 'meta', tr('fetching from the IF Archive …')); say.setAttribute('role', 'status');
      bar.append(fill); line.append(say, stop); acts.replaceWith(bar, line);
      stop.style.marginLeft = 'auto'; stop.addEventListener('click', () => { stopDownload(); offer(); });
      try {
        const file = await fetchStory(e, mine.signal, (f) => { fill.style.width = f * 100 + '%'; });
        if (mine.signal.aborted) return;
        const game = await addFile(file, { title: e.t, ifdb: e.id, story: e.f, lang: e.l || 'en' });
        if (mine.signal.aborted) { if (game) await del('games', game.id); return; }
        download = null;
        if (!game) { offer(tr('This download holds no story file that lamplit can play.')); return; }
        shelfY = scroller.scrollTop; start(game);
      } catch (err) {
        if (mine.signal.aborted) return;
        download = null; offer(navigator.onLine ? tr('The download didn’t work. The IF Archive may be busy, or the file may have moved.') : tr('You seem to be offline.'));
      }
    };
    return offer;
  };
  const row = (e) => {
    const box = el('div', 'srow'), top = el('button'), left = el('span'), more = el('div', 'more');
    left.append(el('span', 't', e.t), el('span', 'meta', [before(e), e.a, e.y, e.l && langName(e.l), owned.has(e.id) ? tr('in your library') : !e.u && tr('get it elsewhere')].filter(Boolean).join(' \u00b7 ')));
    top.append(left); if (e.r) { const m = el('span', 'meta', num(e.r, 1) + ' / 5'); m.setAttribute('aria-label', tr('rated {0} out of 5', num(e.r, 1))); top.append(m); }
    box.append(top); top.setAttribute('aria-expanded', 'false');
    const offer = details(e, more);
    const unfold = () => {
      if (close) close();
      offer(); box.append(more); box.classList.add('open'); top.setAttribute('aria-expanded', 'true'); shelfOpen = e.id;
      close = () => { stopDownload(); more.remove(); box.classList.remove('open'); top.setAttribute('aria-expanded', 'false'); shelfOpen = null; close = null; };
    };
    top.addEventListener('click', () => {
      const y = top.getBoundingClientRect().top;
      if (box.classList.contains('open')) close(); else unfold();
      scroller.scrollTop += top.getBoundingClientRect().top - y; // stay put when a row above folds up
    });
    if (shelfOpen === e.id) unfold();
    return box;
  };
  return { row, details, forget: () => { close = null; } };
}
const ownedGames = async () => new Map((await all('games').catch(() => [])).filter((g) => g.ifdb).map((g) => [g.ifdb, g]));
async function loadShelf() {
  if (!shelf) { const r = await fetch('games/shelf.json'); if (!r.ok) throw new Error('status ' + r.status); shelf = await r.json(); for (const e of shelf) { e.key = fold(e.t); e.words = fold([e.t, e.a, e.y || '', e.s, e.g || ''].join(' ')); } }
}
function openShelf() { stopDownload(); clearLink(); libView = 'find'; shelfY = 0; shelfOpen = null; renderShelf(); }

/* links to a game: ?play=<IFDB id>, or its title, such as ?play=9:05. Only games from the list, never a file from elsewhere */
let linked = new URLSearchParams(location.search).get('play');
function clearLink() { if (linked) { linked = null; history.replaceState(history.state, '', location.pathname); } if (libView === 'link') libView = 'lib'; }
async function shareGame(e, button) {
  const url = location.origin + location.pathname.replace(/index\.html$/, '') + '?play=' + e.id;
  if (navigator.share && !DESKTOP.matches) { navigator.share({ title: e.t, url }).catch(() => {}); return; }
  try { await navigator.clipboard.writeText(url); button.textContent = tr('link copied'); setTimeout(() => { button.textContent = tr('share'); }, 2500); }
  catch (err) { window.prompt(tr('Copy this link:'), url); }
}
async function renderLink() {
  let e = null, failed = false;
  try {
    await loadShelf();
    const name = fold(linked).trim();
    e = shelf.find((x) => x.id === linked) || shelf.filter((x) => x.key === name).sort((a, b) => rank(b) - rank(a))[0];
  } catch (err) { failed = true; }
  const owned = await ownedGames();
  if (libView !== 'link') return;
  if (!e) {
    if (!failed) clearLink(); // otherwise keep the link, so reloading tries again
    libView = 'lib'; await renderLibrary();
    alertNote(failed ? tr('The list of games couldn’t be loaded. Check your connection and try again.') : tr('The link leads to a game that isn’t in the list.')); return;
  }
  const cont = $('cont'), list = $('list'), page = el('div', 'hello one'), more = el('div', 'more'); cont.textContent = ''; list.textContent = ''; alertNote('');
  document.querySelector('#lib .sect').hidden = true;
  page.append(el('h1', '', e.t), el('div', 'meta', [e.a, e.y, e.l && langName(e.l)].filter(Boolean).join(' \u00b7 ')), more);
  gameRows(owned).details(e, more, true)(); cont.append(page);
  const acts = el('div', 'acts'), lib = el('button', 'btn', tr('library')), other = el('button', 'btn', tr('find games →'));
  lib.addEventListener('click', () => { stopDownload(); clearLink(); renderLibrary(); }); other.addEventListener('click', openShelf);
  acts.append(lib, other); list.append(acts, creditNote(true));
}

async function renderShelf() {
  const scroller = document.querySelector('#lib .scroll');
  let owned = new Map();
  try {
    await loadShelf();
    owned = await ownedGames();
  } catch (e) { libView = 'lib'; await renderLibrary(); alertNote(tr('The list of games couldn’t be loaded. Check your connection and try again.')); return; }
  if (libView !== 'find') return;
  const cont = $('cont'), list = $('list'); cont.textContent = ''; list.textContent = ''; alertNote('');
  document.querySelector('#lib .sect').hidden = true;
  const head = el('div', 'shelfhead');
  head.innerHTML = '<div class="acts"><button class="btn" id="shBack">' + tr('← library') + '</button><button class="btn" id="shPick" style="margin-left:auto">' + tr('surprise me') + '</button></div><h1>' + tr('Find games') + '</h1><p class="meta">' + tr('Tap a game to read about it, then play it right here.') + '</p>' +
    '<input id="shQ" type="search" aria-label="' + tr('Search games') + '" placeholder="' + tr('title, author, genre or year') + '" autocomplete="off" enterkeyhint="search"><div class="chips" id="shShow" role="group" aria-label="' + tr('Show') + '"></div>' +
    '<div class="sortrow"><span class="meta" id="shCount" role="status"></span><select id="shYear" aria-label="' + tr('IFComp year') + '"></select><select id="shSort" aria-label="' + tr('Sort by') + '"></select><select id="shLang" aria-label="' + tr('Language') + '"></select></div>';
  cont.append(head);
  $('shBack').addEventListener('click', closeShelf);
  const q = $('shQ'); q.value = find.q;
  for (const [id, label] of FILTERS) { const b = el('button', 'chip', tr(label)); b.dataset.id = id; $('shShow').append(b); }
  const options = (sel, list) => { sel.textContent = ''; for (const [v, label] of list) { const o = el('option', '', label); o.value = v; sel.append(o); } };
  options($('shYear'), [[0, tr('all years')], ...[...new Set(shelf.filter((e) => e.c).map((e) => e.c[0]))].sort((a, b) => b - a).map((y) => [y, y])]);
  options($('shLang'), [['', tr('any language')], ['en', tr('English')], ...[...new Set(shelf.map((e) => e.l).filter(Boolean))].map((l) => [l, langName(l)]).sort((a, b) => a[1].localeCompare(b[1]))]);
  const rows = gameRows(owned, (e) => find.show === 'ifcomp' && !find.best && e.c && e.c[1] ? ordinal(e.c[1]) : ''), row = rows.row;
  const matches = () => {
    const words = fold(find.q).split(/\s+/).filter(Boolean), whole = words.join(' '), comp = find.show === 'ifcomp';
    const list = shelf.filter((e) => (find.show === 'own' ? e.l === lang : !find.lang || (e.l || 'en') === find.lang) && words.every((w) => e.words.includes(w)) &&
      (find.show === 'all' || find.show === 'own' || (find.show === 'first' && e.b) || (find.show === 'short' && e.m && e.m < 120) || (comp && e.c && (!find.year || e.c[0] === find.year))));
    const order = find.best ? (a, b) => (find.show === 'first' ? b.b - a.b : 0) || rank(b) - rank(a) : comp ? (a, b) => b.c[0] - a.c[0] || (a.c[1] || 999) - (b.c[1] || 999) : (a, b) => b.y - a.y || rank(b) - rank(a);
    // when searching, games whose title fits come before those where only the author or genre does
    const fit = (e) => !whole ? 0 : e.key === whole ? 3 : e.key.startsWith(whole) ? 2 : e.key.includes(whole) ? 1 : 0;
    return list.sort((a, b) => fit(b) - fit(a) || order(a, b));
  };
  const draw = () => {
    stopDownload(); list.textContent = ''; rows.forget();
    const comp = find.show === 'ifcomp', picked = find.pick && shelf.find((e) => e.id === find.pick);
    for (const b of $('shShow').children) b.setAttribute('aria-pressed', !picked && b.dataset.id === find.show);
    options($('shSort'), [['best', tr('best rated')], ['new', tr(comp ? 'by placing' : 'newest')]]);
    $('shSort').value = find.best ? 'best' : 'new'; $('shLang').value = find.lang; $('shYear').value = find.year;
    $('shYear').parentNode.classList.toggle('three', comp && !picked);
    $('shYear').hidden = !comp || !!picked; $('shSort').hidden = $('shLang').hidden = !!picked; if (find.show === 'own') $('shLang').hidden = true;
    if (picked) {
      $('shCount').textContent = tr('How about this one?');
      shelfOpen = picked.id; list.append(row(picked));
      const acts = el('div', 'acts'), again = el('button', 'btn', tr('another one')), back = el('button', 'btn quiet', tr('back to the list'));
      again.addEventListener('click', () => { surprise(); $('shAgain').focus({ preventScroll: true }); }); again.id = 'shAgain'; back.addEventListener('click', () => { find.pick = null; fresh(); });
      acts.append(again, back); list.append(acts);
    } else {
      const found = matches(), end = el('div'); let shown = 0, yr = 0;
      $('shCount').textContent = found.length === 1 ? tr('1 game') : tr('{0} games', num(found.length));
      const hint = { first: tr('Our favourites first, then games that players on IFDB recommend to beginners.'), short: tr('Only games whose length players have noted.'), ifcomp: tr('IFComp is a yearly contest for short text games, since 1995. The public votes for the winner. Missing places are mostly browser games, which lamplit can’t run.') }[find.show];
      if (hint) list.append(el('p', 'note hint', hint));
      list.append(end);
      const more = () => {
        end.textContent = '';
        for (const e of found.slice(shown, shelfRows)) {
          if (comp && !find.best && !find.q && e.c[0] !== yr) { yr = e.c[0]; end.before(el('div', 'lbl yr', 'IFCOMP ' + yr)); }
          end.before(row(e));
        }
        shown = Math.min(found.length, shelfRows);
        if (found.length > shown) { const b = el('button', 'btn', tr('show more')); b.style.marginTop = '12px'; b.addEventListener('click', () => { shelfRows += 60; more(); }); end.append(b); }
      };
      more();
      if (!found.length) {
        end.append(el('p', 'empty', find.q ? tr('Nothing found for “{0}”.', find.q) : tr('Nothing found.')));
        if (find.show !== 'all' || find.lang) { const b = el('button', 'btn', tr('search all games in any language')); b.addEventListener('click', () => { find.show = 'all'; find.lang = ''; find.best = true; fresh(); }); end.append(b); }
        else end.append(el('p', 'note', tr('Browser games, such as those made with Twine, aren’t listed because lamplit can’t run them.')));
      }
    }
    list.append(creditNote(true));
  };
  const fresh = () => { shelfRows = 60; shelfOpen = null; draw(); };
  // a well-liked game you don't have yet, from what the filters show
  const surprise = () => {
    const good = (l) => l.filter((e) => e.u && !e.x && e.n >= 10 && e.r >= 3.5 && !owned.has(e.id) && e.id !== find.pick);
    let from = good(matches()); if (!from.length) from = good(shelf.filter((e) => !e.l));
    find.pick = from[Math.floor(Math.random() * from.length)].id; draw(); scroller.scrollTop = 0;
  };
  q.addEventListener('input', () => { find.q = q.value; find.pick = null; fresh(); });
  $('shPick').addEventListener('click', surprise);
  $('shShow').addEventListener('click', (ev) => {
    const id = ev.target.dataset.id; if (!id) return;
    if (id !== find.show) find.best = id !== 'ifcomp'; // a contest is best read by placing
    find.show = id; find.pick = null; fresh();
  });
  $('shSort').addEventListener('change', (ev) => { find.best = ev.target.value === 'best'; fresh(); });
  $('shLang').addEventListener('change', (ev) => { find.lang = ev.target.value; fresh(); });
  $('shYear').addEventListener('change', (ev) => { find.year = +ev.target.value; fresh(); });
  draw(); scroller.scrollTop = shelfY;
}
let libView = linked ? 'link' : 'lib';

async function renderLibrary() {
  if (libView === 'link') return renderLink();
  if (libView === 'find') return renderShelf();
  document.querySelector('#lib .sect').hidden = false;
  let games = [];
  try { games = await all('games'); } catch (e) { alertNote(e && e.message === 'blocked' ? tr('Lamplit is open in another tab. Close it and reload this page.') : tr('Storage isn’t available in this browser view, so games can’t be kept.')); }
  games.sort((a, b) => (b.lastPlayed || b.added) - (a.lastPlayed || a.added));
  // saves per game: newest first, from the files the interpreter wrote under /usr/<game id>/
  const saves = {}, autos = {};
  try {
    for (const f of await all('files')) {
      if (f.path.startsWith('/auto/')) { autos[f.path.slice(6)] = f; continue; }
      const m = f.path.match(/^\/usr\/([^/]+)\/(.+)\.glksave$/); if (!m) continue;
      (saves[m[1]] = saves[m[1]] || []).push({ name: m[2], time: f.time || 0 });
    }
    for (const k in saves) saves[k].sort((a, b) => b.time - a.time);
  } catch (e) {}
  const saveNote = (g) => { const l = saves[g.id]; return l ? ' · ' + (l.length > 1 ? tr('{0} saves, newest {1}', l.length, ago(l[0].time)) : tr('saved {0}', ago(l[0].time))) : ''; };
  const btn = (label, kind, fn, aria) => {
    const b = document.createElement('button'); b.className = 'btn' + (kind ? ' ' + kind : ''); b.textContent = label;
    if (aria) b.setAttribute('aria-label', aria); b.addEventListener('click', fn); return b;
  };
  // asks once more on the button itself
  const twice = (b, fn) => b.addEventListener('click', () => {
    if (b.dataset.sure) { fn(); return; }
    const label = b.textContent;
    b.dataset.sure = '1'; b.textContent = tr('sure?'); b.classList.add('warn');
    setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = label; b.classList.remove('warn'); } }, 3000);
  });
  // where "continue" leads: the autosave, or a named save if that is newer
  const place = (g) => { const au = autos[g.id], sv = saves[g.id]; return au && (!sv || au.time >= sv[0].time) ? { auto: true } : sv && sv[0]; };
  // continue or play, plus "new" when there is something to continue
  const playActs = (g, acts) => {
    const sv = place(g);
    if (sv) { const c = btn(tr('continue'), 'pri', () => start(g, sv), tr('Continue {0}', g.title)); c.title = sv.auto ? tr('Picks up where you left off') : tr('Restores “{0}”', sv.name);
      const fresh = btn(tr('new game'), '', () => {}, tr('New game of {0}', g.title)), au = autos[g.id];
      // starting over replaces the autosave, so ask if it holds play that isn't in a named save
      if (au && au.unsaved >= 5) twice(fresh, () => start(g)); else fresh.addEventListener('click', () => start(g));
      acts.append(c, fresh); }
    else acts.append(btn(tr(g.lastPlayed ? 'play' : 'start'), 'pri', () => start(g), tr('Play {0}', g.title)));
  };
  const cont = $('cont'), list = $('list');
  cont.textContent = ''; list.textContent = '';
  const recent = games.find((g) => g.lastPlayed);
  if (recent) {
    const h = document.createElement('div'); h.className = 'cont';
    const sv = saves[recent.id];
    h.innerHTML = '<div class="lbl" style="font-size:11px">' + tr('LAST PLAYED') + '</div><h1></h1><div class="meta"></div><div class="acts"></div>';
    h.querySelector('h1').textContent = recent.title;
    h.querySelector('.meta').textContent = FMT_LABEL[recent.format] + ' · ' + tr('played {0}', ago(recent.lastPlayed)) + saveNote(recent);
    playActs(recent, h.querySelector('.acts'));
    cont.append(h);
  }
  document.querySelector('#lib .sect').hidden = !games.length;
  if (!games.length) { await renderWelcome(cont, list); return; }
  for (const g of games) {
    const row = document.createElement('div'); row.className = 'row';
    const open = document.createElement('button');
    open.innerHTML = '<span class="t"></span><span class="meta"></span>';
    open.querySelector('.t').textContent = g.title;
    open.querySelector('.meta').textContent = FMT_LABEL[g.format] + ' · ' + kb(g.size) + ' · ' + (g.lastPlayed ? tr('played {0}', ago(g.lastPlayed)) : tr('not started')) + saveNote(g);
    // with saves, tapping a game continues from the newest one; "new" starts over
    open.addEventListener('click', () => start(g, place(g)));
    const acts = document.createElement('div'); acts.className = 'acts';
    playActs(g, acts);
    const rm = btn(tr('remove'), 'quiet', () => {}, tr('Remove {0}', g.title));
    twice(rm, async () => { await del('games', g.id); await del('sessions', g.id); await del('files', '/auto/' + g.id); renderLibrary(); });
    rm.style.marginLeft = 'auto'; acts.append(rm);
    row.append(open, acts); list.append(row);
  }
  list.append(creditNote());
}
// no games yet: a title page with one big thing to do, and a few good first games to start right away
async function renderWelcome(cont, list) {
  const page = el('div', 'hello'), go = el('button', 'big', tr('find games →'));
  page.append(el('h1', '', tr('Pick a story.')), el('p', '', tr('About 3,000 text adventures, free to play right here.')), go);
  go.addEventListener('click', openShelf); cont.append(page);
  const picks = el('div'), own = el('button', 'btn quiet', tr('or add a story file of your own'));
  own.addEventListener('click', () => $('file').click()); list.append(picks, own, creditNote(true));
  try {
    const r = await fetch('games/picks.json'); if (!r.ok) return;
    const games = await r.json(); if (!picks.isConnected) return;
    const rows = gameRows(new Map());
    picks.append(el('div', 'lbl yr', tr('GOOD FIRST GAMES')), ...games.map(rows.row));
  } catch (e) {} // offline: the page works without them
}
const kb = (n) => n > 1e6 ? num(n / 1e6, 1) + ' MB' : Math.round(n / 1024) + ' KB';
function ago(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 90) return tr('just now'); if (s < 3600) return tr('{0} min ago', Math.round(s / 60)); if (s < 86400) return tr('{0} h ago', Math.round(s / 3600));
  const d = Math.round(s / 86400); return d === 1 ? tr('1 day ago') : tr('{0} days ago', d);
}

/* ---------------- menu sheet ---------------- */
function openMenu() {
  const pan = $('pan'); pan.textContent = '';
  // the library has the same menu, without the game commands
  const items = [...($('play').hidden ? [] : [
    ['Undo', '', () => cmd('undo')],
    ['Save', '', () => cmd('save')],
    ['Restore', '', () => cmd('restore')],
    ['Restart', '', () => current && ifSaved(tr('Restart? Your latest progress isn’t saved.'), () => start(current), tr('Restart without saving'))]]),
    ['Help', '', () => openHelp()],
    ['Credits & licenses', '', () => openAbout()],
    ['Fullscreen', document.fullscreenElement ? 'on' : (fsRefused ? 'not allowed here' : 'off'), () => toggleFullscreen(), true],
    ['Text size', textSize(), () => { prefs.size = SIZES[(SIZES.indexOf(textSize()) + 1) % 3]; savePrefs(); applySize(); openMenu(); }, true],
    ['Theme', themeName(), () => openThemes(), true],
    ['Language', prefs.lang ? LANGS[lang] : 'auto', () => openLanguages(), true]
  ];
  for (const [label, val, fn, stay] of items) {
    const b = document.createElement('button'); b.className = 'it' + (val ? ' on' : '');
    b.append(tr(label)); if (val) { const s = document.createElement('span'); s.textContent = tr(val); b.append(s); }
    b.addEventListener('click', () => { if (!stay) closeMenu(); fn(); });
    pan.append(b);
  }
  openSheet();
}
// while the sheet is open, keys and focus stay in it
function openSheet() { $('sheet').hidden = false; $('play').inert = $('lib').inert = true; $('pan').focus({ preventScroll: true }); }
function hideSheet() { $('sheet').hidden = true; $('play').inert = $('lib').inert = false; }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('sheet').hidden) { e.preventDefault(); e.stopPropagation(); closeMenu(); } }, true);
const SIZES = ['small', 'medium', 'large'];
function textSize() { return SIZES.includes(prefs.size) ? prefs.size : 'medium'; }
function applySize() {
  for (const s of SIZES) document.documentElement.classList.toggle('tz-' + s, s === textSize());
  if (player && !$('play').hidden) requestAnimationFrame(() => { player.reanchor(); player.updateMore(); });
}
let fsRefused = false;
async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    fsRefused = false;
  } catch (e) { fsRefused = true; }
  setTimeout(openMenu, 250);
}
document.addEventListener('fullscreenchange', () => { keyboardMode(); fit(); if (!$('sheet').hidden) openMenu(); });
// who made what, and under which licence
const ABOUT_HTML = lang !== 'en' ? tr('ABOUT_HTML') : '<p class="lead">lamplit is only an interface. The hard parts were done by others, many of them volunteers, over decades. Thank you!</p><h3>The games</h3><p>Written by their authors, and they belong to them. They come straight from the <a href="https://ifarchive.org" target="_blank" rel="noopener">IF Archive</a>, which has been preserving them since 1992.</p><h3>The interpreters</h3><p>These programs actually run the games:</p><ul><li><b><a href="https://github.com/garglk/garglk/tree/master/terps/bocfel" target="_blank" rel="noopener">Bocfel</a></b> · Chris Spiegel<br><small>Z-code · MIT</small></li><li><b><a href="https://github.com/DavidKinder/Git" target="_blank" rel="noopener">Git</a></b> · Iain Merrick, David Kinder<br><small>Glulx · MIT</small></li><li><b><a href="https://github.com/tads-intfic/tads-runner" target="_blank" rel="noopener">TADS</a></b> · Michael J. Roberts<br><small>TADS 2, 3 · GPL 2</small></li><li><b><a href="https://github.com/hugoif/hugo-unix" target="_blank" rel="noopener">Hugo</a></b> · Kent Tessman<br><small>Hugo · BSD</small></li><li><b><a href="https://github.com/garglk/garglk/tree/master/terps/scare" target="_blank" rel="noopener">SCARE</a></b> · Simon Baldwin, Mark J. Tilford<br><small>ADRIFT 4 · GPL 2</small></li></ul><p><a href="https://github.com/curiousdannii/emglken" target="_blank" rel="noopener">Emglken</a> by Dannii Willis brings them all to the web, with RemGlk-rs and AsyncGlk, based on work by Andrew Plotkin (MIT).</p><h3>The game list</h3><p>Listings, blurbs, ratings and play times come from <a href="https://ifdb.org" target="_blank" rel="noopener">IFDB</a> and its players, <a href="https://creativecommons.org/licenses/by/3.0/us/" target="_blank" rel="noopener">CC BY 3.0 US</a>. lamplit shows a selection, with some blurbs shortened.</p><h3>The fonts</h3><p>Newsreader, Courier Prime, Literata, IBM Plex Mono, Source Serif 4, Inter, Atkinson Hyperlegible: <a href="https://openfontlicense.org" target="_blank" rel="noopener">SIL Open Font License 1.1</a>.</p><h3>Privacy</h3><p>No cookies, no tracking, no account. Your games, saves and settings stay on your device. The site itself comes from GitHub, and tapping play fetches the game from the IF Archive; like any web server, both see your IP address.</p><h3>lamplit itself</h3><p>GNU General Public License, version 2, without any warranty. The source code is on <a href="https://github.com/stsc3000/lamplit" target="_blank" rel="noopener">GitHub</a>.</p>';
function openAbout() {
  const pan = $('pan'); pan.textContent = '';
  const d = el('div', 'help about'), full = el('div', 'full'), done = el('button', 'it', tr('Close'));
  d.innerHTML = ABOUT_HTML; d.append(el('h3', '', tr('Full license texts')), full);
  for (const [name, file] of [[tr('Interpreters and other software'), 'third-party.txt'], [tr('Fonts'), 'fonts.txt'], ['GNU General Public License 2', 'gpl-2.0.txt']]) {
    const box = el('details'), text = el('pre'); text.lang = 'en'; box.append(el('summary', '', name), text); full.append(box);
    fetch('licenses/' + file).then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); }).then((t) => { text.textContent = t; })
      .catch(() => { text.textContent = tr('This text couldn’t be loaded. Check your connection and try again.'); });
  }
  done.addEventListener('click', closeMenu); pan.append(d, done); openSheet();
}
// at the end of every page outside the games; info: the page shows texts from IFDB
function creditNote(info) {
  const p = el('p', 'note credit'), b = el('button', 'lnk', tr('credits & licenses')); b.addEventListener('click', openAbout);
  if (info) { const s = el('span'); s.innerHTML = CREDIT_HTML; p.append(s, ' '); }
  p.append(tr('lamplit is only the interface; the hard parts were done by others:') + ' ', b); return p;
}
function openHelp() {
  const pan = $('pan'); pan.textContent = '';
  const d = document.createElement('div'); d.className = 'help';
  d.innerHTML = lang !== 'en' ? tr('HELP_HTML') : '<h3>Reading &amp; scrolling</h3>' +
    '<p><b>Swipe</b> up or down on the command line or the word bar to scroll the story. The keyboard stays open.</p>' +
    '<p><b>Type</b> <code>.</code> and the story scrolls down half a page; <code>,</code> scrolls back up. Handy when your thumbs are on the keyboard.</p>' +
    '<p>The thin <b>line above the command line</b> shows how much of the new text you have read. It disappears at the end.</p>' +
    '<p>New text stops at its first line, so you can start reading at the top. Scroll down to read on.</p>' +
    '<p>With a keyboard, <b>Page Up</b> and <b>Page Down</b> scroll the story while you type.</p>' +
    '<h3>The top bar</h3>' +
    '<p><b>‹</b> returns to the library, <b>⋯</b> opens this menu. With a mouse the bar always shows. On a touch screen it hides while you read: <b>scroll up</b> or <b>tap the top edge</b> of the story to bring it back. When the story is short enough that it can’t scroll, the bar simply stays.</p>' +
    '<h3>Commands</h3>' +
    '<p><b>Tap a word</b> in the story to add it to your command. The row above the keyboard suggests words the game knows; tap one to complete it.</p>' +
    '<p><b>Hold a word</b> to see what you can do with it, such as <code>examine lamp</code>. Tap one to send it, or slide to it and let go. With a mouse, right-click the word.</p>' +
    '<p><b>Hold an empty spot</b>, or a small word like <i>the</i>, and a compass opens around your finger. Flick towards a direction and let go to walk there, or let go first and then tap. Directions named in the newest text stand out.</p>' +
    '<h3>Your place is kept</h3>' +
    '<p>Lamplit remembers where you are after every command: <b>continue</b> in the library brings you back to that spot. Use <b>save</b> for places you may want to return to later, and <b>restore</b> to go there.</p>' +
    '<h3>Adding games</h3>' +
    '<p><b>find games</b> in the library lists about 3,000 of them, with a filter for good first games. Tapping play downloads that game from the IF Archive to your device; after that it works offline.</p>' +
    '<p>You can also add your own story file (.z5, .zblorb, .ulx, .gblorb, .t3, .gam, or a .zip with one inside) with <b>+ add</b>.</p>';
  const ok = document.createElement('button'); ok.className = 'it'; ok.textContent = tr('Close'); ok.addEventListener('click', closeMenu);
  pan.append(d, ok); openSheet();
}
function closeMenu() {
  hideSheet(); showBar(1500);
  if ($('play').hidden) $('libMenuBtn').focus({ preventScroll: true });
  else if (DESKTOP.matches && player && !player.over) player.input.focus({ preventScroll: true });
}
function cmd(text) {
  if (!player || !player.inputReq || player.inputReq.type !== 'line' || player.promptMode) return;
  player.input.value = text; player.submit();
}
const THEMES = [['lamplight','Lamplight','#F4EFE4','#8A4F0F','#1E1A15'], ['vellum','Vellum','#F3F1EC','#B04A00','#1F1D1A'], ['lantern','Lantern','#1A1611','#E3A84E','#ECE2CC'], ['phosphor','Phosphor','#0B110C','#C9FFB8','#8EF29B'], ['amber','Amber CRT','#140D05','#FFD995','#FFB547'], ['paperback','Paperback','#FBFBF9','#2346B5','#141414'], ['night','Night','#14171C','#7CC4B8','#DCE2EA']];
// Vellum unless something else was chosen; null means Auto, which follows the device (index.html does the same before the first paint)
function themeId() { const t = prefs.theme || 'vellum'; return t === 'auto' ? null : { light: 'vellum', dark: 'lantern' }[t] || t; }
function themeName() { const t = THEMES.find((t) => t[0] === themeId()); return t ? t[1].toLowerCase() : 'auto'; }
function applyTheme() {
  const id = themeId(), root = document.documentElement;
  root.classList.remove('t-light', 't-dark', ...THEMES.map((t) => 'th-' + t[0]));
  if (id) root.classList.add('th-' + id);
  // the canvas behind the page (overscroll, browser bars) follows the theme too
  let m = document.querySelector('meta[name=theme-color]');
  if (!m) { m = document.createElement('meta'); m.name = 'theme-color'; document.head.append(m); }
  m.content = getComputedStyle(root).getPropertyValue('--bg').trim() || '#F3F1EC';
  if (player) requestAnimationFrame(() => player.paint && player.paint());
}
// theme list: tapping one applies it at once, so you can try them against the story behind the sheet
if (document.fonts) document.fonts.addEventListener('loadingdone', () => { if (player && player.paint) player.paint(); });
function openLanguages() {
  const pan = $('pan'); pan.textContent = '';
  const back = el('button', 'it', tr('← Back')); back.addEventListener('click', () => openMenu()); pan.append(back);
  for (const [code, name] of [[undefined, tr('Auto')], ...Object.entries(LANGS)]) {
    const cur = (LANGS[prefs.lang] ? prefs.lang : undefined) === code, b = el('button', 'it' + (cur ? ' on cur' : ''), name);
    if (code) b.lang = code;
    if (cur || !code) b.append(el('span', '', cur ? '\u2713' : tr('follows your browser')));
    b.addEventListener('click', () => { if (cur) openMenu(); else setLanguage(code); });
    pan.append(b);
  }
  openSheet();
}
// the texts are read once at the start, so reload; a running game is kept and reopened (see the end of this file)
async function setLanguage(code) {
  const apply = () => {
    if (code) prefs.lang = code; else delete prefs.lang;
    savePrefs();
    if ((code || browserLang) === lang) openMenu(); else location.reload();
  };
  if ($('play').hidden || (code || browserLang) === lang) { apply(); return; }
  await player.autosave();
  const go = () => { try { sessionStorage.setItem('lamplit-reopen', current.id); } catch (e) {} apply(); };
  if (player.autoOK) go(); else ifSaved(tr('Your latest progress isn’t saved.'), go, tr('Switch without saving'));
}
function openThemes() {
  const pan = $('pan'); pan.textContent = '';
  const back = document.createElement('button'); back.className = 'it'; back.append(tr('← Back'));
  back.addEventListener('click', () => openMenu()); pan.append(back);
  const opts = [['auto', tr('Auto'), 'light-dark(#F3F1EC,#1A1611)', 'light-dark(#B04A00,#E3A84E)', '', tr('follows your phone · Vellum / Lantern')], ...THEMES];
  for (const [id, name, bg, ac, ink, note] of opts) {
    const b = document.createElement('button');
    const cur = (themeId() || 'auto') === id;
    b.className = 'it' + (cur ? ' on cur' : '');
    const nm = document.createElement('span'); nm.className = 'nm';
    const sw = document.createElement('b'); sw.className = 'sw'; sw.style.background = bg;
    const dot = document.createElement('i'); dot.style.background = ac; sw.append(dot);
    nm.append(sw, name);
    nm.style.cssText = 'font:inherit;color:inherit';
    b.append(nm);
    if (cur || note) { const s = document.createElement('span'); s.textContent = cur ? '\u2713' : note; b.append(s); }
    b.addEventListener('click', () => { prefs.theme = id; savePrefs(); applyTheme(); openThemes(); });
    pan.append(b);
  }
  openSheet();
}


/* ---------------- keyboard size ---------------- */
// Largest height seen without the keyboard; a much smaller height means the page was resized for the keyboard.
let fullH = 0, seenTop = 0, lastPan = 0;
// In fullscreen, Chrome on Android takes away more than the keyboard's height, which leaves a gap above it. There, have the
// keyboard laid over the page instead and subtract its real height. (Needs https or localhost; without it the gap stays.)
const vk = navigator.virtualKeyboard;
function viewH() {
  const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  return vk && vk.overlaysContent ? h - vk.boundingRect.height : h;
}
function keyboardMode() {
  const over = !!document.fullscreenElement;
  if (!vk || vk.overlaysContent === over) return;
  const a = document.activeElement; if (a && a.tagName === 'INPUT') a.blur(); // it only takes effect when the keyboard opens again
  vk.overlaysContent = over;
}
// Inside the Claude viewer the keyboard (plus Chrome's autofill bar) is laid over the page and the page is pushed up.
// Ask the browser how much of the app is actually on screen; fall back to a guess.
if ('IntersectionObserver' in window) {
  const io = new IntersectionObserver((es) => {
    const e = es[es.length - 1];
    const top = Math.max(0, Math.round(e.intersectionRect.top - e.boundingClientRect.top));
    if (top !== seenTop) { seenTop = top; if (top > 0 && player && document.activeElement === player.input) lastPan = top; if (player && !$('play').hidden) requestAnimationFrame(() => player.reanchor()); }
  }, { threshold: Array.from({ length: 201 }, (_, i) => i / 200) });
  io.observe(document.getElementById('app'));
}
function keyboardPan() {
  const touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  const typing = player && document.activeElement === player.input;
  if (!touch || !typing) return 0;
  if (fullH - viewH() > 120) return 0; // the page shrank for the keyboard: nothing is hidden
  if (!prefs.kb && seenTop > 0) return seenTop; // measured: this much of the top is pushed off screen
  return Math.round(fullH * (prefs.kb || 0.55)) - 20; // guess: keyboard + autofill bar
}

/* ---------------- boot ---------------- */
function fit() {
  const h = viewH();
  const typing = document.activeElement && document.activeElement.tagName === 'INPUT';
  if (!typing || !fullH) fullH = typing ? Math.max(fullH, h) : h;
  document.documentElement.style.setProperty('--vh', Math.round(h) + 'px');
  if (player && !$('play').hidden) requestAnimationFrame(() => { player.reanchor(); player.updateMore(); });
}
if (window.visualViewport) window.visualViewport.addEventListener('resize', fit);
window.addEventListener('resize', fit);
if (vk) vk.addEventListener('geometrychange', fit);
fit(); applyTheme(); applySize();
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => player && player.reanchor());
for (const [id, text] of [['addBtn', '+ add'], ['findBtn', 'find games →'], ['allLbl', 'ALL GAMES']]) $(id).textContent = tr(text);
for (const [id, text] of [['libMenuBtn', 'Menu'], ['menuBtn', 'Menu'], ['pan', 'Menu'], ['back', 'Back to library'], ['in', 'Command']]) $(id).setAttribute('aria-label', tr(text));
$('findBtn').addEventListener('click', openShelf);
$('addBtn').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async (e) => {
  const f = e.target.files && e.target.files[0]; e.target.value = '';
  if (!f) return;
  const g = await addFile(f).catch(() => null);
  if (g) start(g); else renderLibrary();
});
$('back').addEventListener('click', leaveGame);
// phones may close the app any time once it is out of sight
document.addEventListener('visibilitychange', () => { if (document.hidden && player && !$('play').hidden) player.autosave(); });
$('menuBtn').addEventListener('click', openMenu);
$('libMenuBtn').addEventListener('click', openMenu);
$('sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeMenu(); });
setTimeout(() => { const b = $('boot'); if (b) b.remove(); }, 2500);
renderLibrary().then(async () => {
  // back into the game after the language was changed in the middle of it
  let id = null; try { id = sessionStorage.getItem('lamplit-reopen'); sessionStorage.removeItem('lamplit-reopen'); } catch (e) {}
  const game = id && await get('games', id); if (game) await start(game, await resumeOf(id));
}).catch(() => {}).finally(() => { const b = $('boot'); if (b) b.remove(); });

if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});

for (const type of ['error', 'unhandledrejection']) {
  window.addEventListener(type, (e) => { const x = e.reason || e.error; if (player && x instanceof WebAssembly.RuntimeError) player.crashed(); });
}
