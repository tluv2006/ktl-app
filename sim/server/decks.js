// Deck parsing (pasted lists, ManaBox exports, Moxfield) and Forge .dck export.
const fs = require('fs');
const path = require('path');

const UA = 'KTL-Sim/0.1 (+https://ktl.gridconnectllc.com)';
const SECTION = /^(?:\/\/\s*)?(commanders?|companion|deck|main(?:board)?|sideboard|maybeboard|considering|tokens?)\s*:?\s*(?:\(\d+\))?$/i;

function slug(s) {
  return String(s || 'deck').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').slice(0, 60) || 'deck';
}

// "1x Sol Ring (C21) 263 *F*" -> { qty: 1, name: 'Sol Ring', set: 'c21', cn: '263' }
function parseLine(line) {
  let s = line.trim();
  if (!s || s.startsWith('#')) return null;
  s = s.replace(/\s+\*[A-Z]+\*\s*$/, '').replace(/\s+\[[^\]]*\]\s*$/, '').replace(/\s+#\S.*$/, '');
  let qty = 1;
  const q = /^(\d+)\s*x?\s+(.+)$/i.exec(s);
  if (q) { qty = parseInt(q[1], 10); s = q[2]; }
  let set = '', cn = '';
  const p = /^(.+?)\s+\(([A-Za-z0-9]{2,6})\)(?:\s+([\w★-]+))?\s*$/.exec(s);
  if (p) { s = p[1]; set = p[2].toLowerCase(); cn = p[3] || ''; }
  s = s.replace(/\s+\/\/?\s+/, ' // ').trim();
  if (!s) return null;
  return { qty, name: s, set, cn };
}

function splitCsv(line) {
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map(x => x.trim());
}

// ManaBox CSV (collection or deck export): needs a Name column, Quantity optional.
function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  const head = splitCsv(lines[0]).map(h => h.toLowerCase());
  const iName = head.findIndex(h => h === 'name' || h === 'card name');
  if (iName < 0) return null;
  const iQty = head.findIndex(h => h === 'quantity' || h === 'qty' || h === 'count');
  const iSet = head.findIndex(h => h === 'set code' || h === 'set');
  const iCn = head.findIndex(h => h === 'collector number');
  const iBoard = head.findIndex(h => h === 'board' || h === 'section' || h === 'category');
  const main = [], commanders = [];
  for (const l of lines.slice(1)) {
    const c = splitCsv(l);
    if (!c[iName]) continue;
    const card = { qty: iQty >= 0 ? parseInt(c[iQty], 10) || 1 : 1, name: c[iName].replace(/\s+\/\/?\s+/, ' // '), set: iSet >= 0 ? (c[iSet] || '').toLowerCase() : '', cn: iCn >= 0 ? c[iCn] || '' : '' };
    const board = iBoard >= 0 ? (c[iBoard] || '').toLowerCase() : '';
    if (/command/.test(board)) commanders.push(card);
    else if (/side|maybe|consider|token/.test(board)) continue;
    else main.push(card);
  }
  return { commanders, main };
}

// Plain text: MTGA/Moxfield/ManaBox text exports, "Commander:" sections, or a bare list.
function parseText(text) {
  const raw = String(text || '').replace(/\r/g, '');
  const first = raw.split('\n').find(l => l.trim()) || '';
  if (first.includes(',') && /name/i.test(first)) {
    const csv = parseCsv(raw);
    if (csv) return csv;
  }
  const main = [], commanders = [];
  let section = 'main';
  let sawBlankAfterMain = false;
  for (const line of raw.split('\n')) {
    const t = line.trim();
    if (!t) { if (main.length) sawBlankAfterMain = true; continue; }
    const sec = SECTION.exec(t);
    if (sec) {
      const k = sec[1].toLowerCase();
      section = /^commander/.test(k) ? 'commander' : /^(side|maybe|consider|token|companion)/.test(k) ? 'skip' : 'main';
      continue;
    }
    if (/^(name|about)\b/i.test(t) && !/^\d/.test(t)) continue;
    const c = parseLine(t);
    if (!c) continue;
    if (section === 'commander') commanders.push(c);
    else if (section === 'main') {
      // MTGO style: a blank line then 1-2 cards at the very end is the commander/sideboard block
      if (sawBlankAfterMain && !commanders.length) c._tail = true;
      main.push(c);
    }
  }
  const tail = main.filter(c => c._tail);
  if (!commanders.length && tail.length && tail.length <= 2) {
    for (const c of tail) { commanders.push(c); main.splice(main.indexOf(c), 1); }
  }
  for (const c of main) delete c._tail;
  return { commanders, main };
}

function moxId(input) {
  const m = /moxfield\.com\/decks\/([\w-]+)/i.exec(input || '') || /^([\w-]{16,30})$/.exec((input || '').trim());
  return m ? m[1] : null;
}

async function fetchMoxfield(id) {
  const r = await fetch(`https://api2.moxfield.com/v3/decks/all/${id}`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36', Accept: 'application/json' }
  });
  if (!r.ok) throw new Error(`Moxfield said ${r.status}. Moxfield sometimes blocks automated requests: open the deck, choose Export > Copy as plain text, and paste it instead.`);
  const d = await r.json();
  const board = b => Object.values((d.boards && d.boards[b] && d.boards[b].cards) || {}).map(c => ({ qty: c.quantity || 1, name: c.card.name, set: (c.card.set || '').toLowerCase(), cn: c.card.cn || '' }));
  return { name: d.name || 'Moxfield deck', commanders: board('commanders'), main: board('mainboard'), source: { type: 'moxfield', id, url: `https://moxfield.com/decks/${id}` } };
}

function totals(deck) {
  return deck.main.reduce((n, c) => n + c.qty, 0) + deck.commanders.reduce((n, c) => n + c.qty, 0);
}

// Forge names split cards "A // B" and every other two-faced card by its front face.
function forgeName(name, card) {
  if (!name.includes(' // ')) return name;
  const layout = card && card.layout;
  if (layout === 'split') return name;
  return name.split(' // ')[0];
}

function toForgeDck(deck, cardInfo = {}) {
  const line = c => `${c.qty} ${forgeName(c.name, cardInfo[c.name.toLowerCase()])}`;
  return ['[metadata]', `Name=${deck.name}`, '[Commander]', ...deck.commanders.map(line), '[Main]', ...deck.main.map(line), ''].join('\n');
}

class DeckStore {
  constructor(dir) { this.dir = dir; fs.mkdirSync(dir, { recursive: true }); }
  list() {
    return fs.readdirSync(this.dir).filter(f => f.endsWith('.json')).map(f => {
      try { const d = JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8')); return { id: d.id, name: d.name, commanders: d.commanders.map(c => c.name), count: totals(d), source: d.source, savedAt: d.savedAt, player: d.player || '', owner: d.owner || '', status: d.status || 'ok', art: d.art || '', ci: d.ci || '' }; }
      catch { return null; }
    }).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  }
  file(id) { return path.join(this.dir, String(id).replace(/[^\w-]/g, '') + '.json'); }
  all() { return fs.readdirSync(this.dir).filter(f => f.endsWith('.json')).map(f => { try { return JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8')); } catch { return null; } }).filter(Boolean); }
  get(id) {
    const f = this.file(id);
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
  }
  save(deck) {
    const id = deck.id || slug(deck.name);
    const out = { ...deck, id, savedAt: new Date().toISOString() };
    fs.writeFileSync(this.file(id), JSON.stringify(out, null, 2));
    return out;
  }
  remove(id) {
    const f = this.file(id);
    if (fs.existsSync(f)) fs.unlinkSync(f);
  }
}

module.exports = { parseText, parseLine, parseCsv, moxId, fetchMoxfield, toForgeDck, forgeName, totals, slug, DeckStore, UA };
