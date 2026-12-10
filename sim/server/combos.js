// Combos from Commander Spellbook (commanderspellbook.com), looked up per deck and cached on disk.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class Combos {
  constructor(dir, { base = process.env.SPELLBOOK_API || 'https://backend.commanderspellbook.com' } = {}) {
    this.dir = dir; this.base = base;
    fs.mkdirSync(dir, { recursive: true });
  }
  key(deck) { return crypto.createHash('sha1').update(JSON.stringify([deck.commanders, deck.main])).digest('hex').slice(0, 16); }
  async forDeck(deck) {
    const file = path.join(this.dir, String(deck.id).replace(/[^\w-]/g, '') + '.json');
    const k = this.key(deck);
    try { const c = JSON.parse(fs.readFileSync(file, 'utf8')); if (c.key === k) return c; } catch { /* not cached */ }
    const body = { main: deck.main.map(c => ({ card: c.name, quantity: c.qty })), commanders: deck.commanders.map(c => ({ card: c.name, quantity: 1 })) };
    const r = await fetch(this.base + '/find-my-combos', { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'KTL-DeckLab/0.2' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error('Commander Spellbook said ' + r.status);
    const j = await r.json();
    const slim = v => ({
      id: v.id, url: `https://commanderspellbook.com/combo/${v.id}/`,
      uses: (v.uses || []).map(u => u.card && u.card.name).filter(Boolean),
      requires: (v.requires || []).map(t => t.template && t.template.name).filter(Boolean),
      produces: (v.produces || []).map(p => p.feature && p.feature.name).filter(Boolean),
      steps: String(v.description || '').split('\n').filter(Boolean).slice(0, 8), popularity: v.popularity || 0, bracket: v.bracketTag || ''
    });
    const res = j.results || {};
    const out = { key: k, at: new Date().toISOString(), included: (res.included || []).map(slim).sort((a, b) => b.popularity - a.popularity).slice(0, 40), almost: (res.almostIncluded || []).map(slim).sort((a, b) => b.popularity - a.popularity).slice(0, 15) };
    fs.writeFileSync(file, JSON.stringify(out));
    return out;
  }
}

// Marks a combo "assembled" on the first turn where every piece had been played by that player.
function combosInGame(game, combosByPlayer) {
  const seen = game.players.map(() => new Map());
  for (const t of game.turns) {
    for (const e of t.events) {
      if (e.p < 0 || e.p == null) continue;
      for (const c of [e.card, ...(e.cards || [])].filter(Boolean)) if (!seen[e.p].has(c.toLowerCase())) seen[e.p].set(c.toLowerCase(), t.n);
    }
    t._seen = game.players.map((_, i) => new Set(seen[i].keys()));
  }
  const out = [];
  game.players.forEach((p, i) => {
    for (const c of (combosByPlayer[i] || [])) {
      const pieces = c.uses.map(u => u.toLowerCase());
      const when = pieces.map(n => seen[i].has(n) ? seen[i].get(n) : null);
      const have = when.filter(x => x != null).length;
      if (!have) continue;
      const assembled = have === pieces.length ? Math.max(...when) : null;
      const t = assembled && game.turns.find(x => x.n === assembled);
      out.push({ player: i, id: c.id, url: c.url, uses: c.uses, produces: c.produces, have, of: pieces.length, assembledTurn: assembled, assembledRound: t ? t.round : null, wonGame: p.won });
    }
  });
  for (const t of game.turns) delete t._seen;
  return out.sort((a, b) => (b.assembledTurn ? 1 : 0) - (a.assembledTurn ? 1 : 0) || b.have / b.of - a.have / a.of);
}

module.exports = { Combos, combosInGame };
