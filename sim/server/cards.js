// Scryfall lookups with a disk cache. Card images load straight from Scryfall's image CDN in the browser.
const fs = require('fs');
const path = require('path');
const { UA } = require('./decks');

const sleep = ms => new Promise(r => setTimeout(r, ms));

function slim(c) {
  const faces = (c.card_faces || []).map(f => ({
    name: f.name, type_line: f.type_line || '', mana_cost: f.mana_cost || '', oracle_text: f.oracle_text || '',
    power: f.power, toughness: f.toughness, img: f.image_uris ? { normal: f.image_uris.normal, small: f.image_uris.small } : null
  }));
  const img = c.image_uris ? { normal: c.image_uris.normal, small: c.image_uris.small } : (faces[0] && faces[0].img) || null;
  return {
    name: c.name, layout: c.layout, type_line: c.type_line || (faces[0] && faces[0].type_line) || '', mana_cost: c.mana_cost || (faces[0] && faces[0].mana_cost) || '',
    cmc: c.cmc || 0, oracle_text: c.oracle_text || (faces[0] && faces[0].oracle_text) || '', colors: c.colors || [], color_identity: c.color_identity || [],
    power: c.power, toughness: c.toughness, set: c.set, cn: c.collector_number, img, faces: faces.length > 1 ? faces : [], token: /token/i.test(c.layout || '') || /^Token/.test(c.type_line || '')
  };
}

class CardCache {
  constructor(file, opts = {}) {
    this.file = file;
    this.base = opts.base || process.env.SCRYFALL_BASE || 'https://api.scryfall.com';
    this.map = {};
    try { this.map = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first run */ }
    this.dirty = false;
    this.last = 0;
  }
  key(name) { return String(name).toLowerCase().trim(); }
  index(card) {
    this.map[this.key(card.name)] = card;
    if (card.name.includes(' // ')) this.map[this.key(card.name.split(' // ')[0])] = card;
    for (const f of card.faces || []) if (!this.map[this.key(f.name)]) this.map[this.key(f.name)] = card;
    this.dirty = true;
  }
  persist() {
    if (!this.dirty) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.map));
    this.dirty = false;
  }
  async call(url, body) {
    const wait = 110 - (Date.now() - this.last); // Scryfall asks for 50-100 ms between requests
    if (wait > 0) await sleep(wait);
    this.last = Date.now();
    const r = await fetch(this.base + url, { method: body ? 'POST' : 'GET', headers: { 'User-Agent': UA, Accept: 'application/json', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('Scryfall ' + r.status);
    return r.json();
  }
  // Returns { cards: {lowername: card}, missing: [names] }
  async lookup(names) {
    const orig = {};
    for (const n of names) orig[this.key(n)] ||= String(n).trim();
    const want = Object.keys(orig);
    const todo = want.filter(n => !this.map[n]);
    for (let i = 0; i < todo.length; i += 75) {
      const chunk = todo.slice(i, i + 75).map(k => orig[k]);
      const res = await this.call('/cards/collection', { identifiers: chunk.map(name => ({ name })) });
      for (const c of (res && res.data) || []) this.index(slim(c));
      for (const nf of (res && res.not_found) || []) {
        const c = await this.call('/cards/named?fuzzy=' + encodeURIComponent(nf.name));
        if (c) { const s = slim(c); this.index(s); this.map[this.key(nf.name)] = s; }
      }
    }
    this.persist();
    const cards = {}; const missing = [];
    for (const n of want) (this.map[n] ? (cards[n] = this.map[n]) : missing.push(n));
    return { cards, missing };
  }
  async tokens(q) {
    const res = await this.call('/cards/search?unique=art&q=' + encodeURIComponent(`t:token ${q}`));
    return ((res && res.data) || []).slice(0, 24).map(slim);
  }
}

module.exports = { CardCache, slim };
