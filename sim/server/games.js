// Builds (and caches) the replay data for a finished Forge run: per-game detail, combos, and run-level stats.
const fs = require('fs');
const path = require('path');
const { parseRun } = require('./replay');
const { combosInGame } = require('./combos');

const VERSION = 9; // bump when the parsed shape changes

class Games {
  constructor({ forge, store, cards, combos }) { Object.assign(this, { forge, store, cards, combos }); }
  file(id) { return path.join(this.forge.jobsDir, id + '.games.json'); }
  // Card data is best-effort: if Scryfall can't be reached, use whatever is already cached.
  async look(names) {
    try { return (await this.cards.lookup(names)).cards; }
    catch { const out = {}; for (const n of names) { const c = this.cards.map[n.toLowerCase()]; if (c) out[n.toLowerCase()] = c; } return out; }
  }

  async build(id) {
    const job = this.forge.get(id);
    if (!job) return null;
    const logFile = path.join(this.forge.jobsDir, id + '.log');
    const size = fs.existsSync(logFile) ? fs.statSync(logFile).size : 0;
    try { const c = JSON.parse(fs.readFileSync(this.file(id), 'utf8')); if (c.v === VERSION && c.size === size && c.status === job.status) return c; } catch { /* rebuild */ }

    const decks = job.decks.map(d => ({ ...d, list: this.store.get(d.id) }));
    const deckCards = decks.map(d => new Set(d.list ? [...d.list.commanders, ...d.list.main].map(c => c.name.toLowerCase()) : []));
    // Card names from the deck lists, front faces too, so "Brazen Borrower" matches "Brazen Borrower // Petty Theft".
    for (const set of deckCards) for (const n of [...set]) if (n.includes(' // ')) set.add(n.split(' // ')[0]);
    const allNames = [...new Set(deckCards.flatMap(s => [...s]))];
    const info = allNames.length ? await this.look(allNames) : {};
    const typeOf = n => ((info[n.toLowerCase()] || {}).type_line || '');
    const opts = {
      isLand: n => /Land/.test(typeOf(n)) && !/Creature/.test(typeOf(n)),
      isPermanent: n => { const t = typeOf(n); return !t || !/Instant|Sorcery/.test(t); },
      ownerByName: n => { const k = n.toLowerCase(); const hits = deckCards.map((s, i) => s.has(k) ? i : -1).filter(i => i >= 0); return hits.length === 1 ? hits[0] : -1; }
    };
    const games = parseRun(this.forge.log(id), decks.map(d => ({ name: d.name, commander: d.commander, player: d.player })), opts);

    // Combos from Commander Spellbook, per deck (cached by deck contents).
    const combos = []; let comboError = '';
    for (const d of decks) {
      if (!d.list || !this.combos) { combos.push({ included: [], almost: [] }); continue; }
      try { combos.push(await this.combos.forDeck(d.list)); } catch (e) { comboError = e.message; combos.push({ included: [], almost: [] }); }
    }
    for (const g of games) { g.combos = combosInGame(g, combos.map(c => c.included)); g.terms = termsInGame(g); }

    // Card images for everything that shows up in the replays (tokens excluded).
    const seen = new Set();
    for (const g of games) {
      for (const h of g.openingHands || []) for (const c of h) seen.add(c);
      for (const t of g.turns) {
        for (const e of t.events) for (const c of [e.card, e.by, e.type === 'counter' ? e.target : null, ...(e.cards || [])]) if (c && !/Token$/.test(c)) seen.add(c);
        for (const b of t.board) for (const x of b) if (!/Token$/.test(x.name)) seen.add(x.name);
        for (const h of t.hands || []) for (const c of h) if (c !== '(face-down)') seen.add(c);
        for (const h of t.draws || []) for (const c of h) seen.add(c);
      }
    }
    const shown = seen.size ? await this.look([...seen]) : {};
    const images = {};
    for (const n of seen) { const c = shown[n.toLowerCase()]; if (c) images[n] = { img: c.img ? c.img.normal : (c.faces[0] && c.faces[0].img && c.faces[0].img.normal) || '', type: c.type_line, cost: c.mana_cost, text: c.oracle_text }; }

    const out = { v: VERSION, size, status: job.status, id, profileNote: job.profileNote || '', decks: decks.map((d, i) => ({ id: d.id, name: d.name, commander: d.commander, profile: d.profile || '', art: images[d.commander.split(' + ')[0]] ? images[d.commander.split(' + ')[0]].img : '', combos: combos[i].included, almost: combos[i].almost })), comboError, images, games, summary: summarize(games, decks.length) };
    fs.writeFileSync(this.file(id), JSON.stringify(out));
    return out;
  }
}

// The rules that came up in a game, so the replay can explain them: poison, commander damage, evasion, counterspells...
function termsInGame(g) {
  const ev = g.turns.flatMap(t => t.events);
  const out = new Set();
  if (ev.some(e => e.type === 'poison') || g.players.some(p => p.poison)) out.add('Poison counters');
  if (g.players.some(p => (p.cmdTaken || []).some(d => d.n > 0))) out.add('Commander damage');
  if (ev.some(e => e.type === 'counter')) out.add('Counter');
  for (const e of ev) {
    if (e.type === 'removal') out.add(e.how === 'exiled' ? 'Exile' : e.how === 'died in combat' ? 'Combat damage' : e.how === 'destroyed' ? 'Destroy' : e.how === 'died' ? 'State-based actions' : null);
    if (e.type === 'attack') {
      for (const kws of Object.values(e.kw || {})) for (const k of kws) out.add(k.replace(/\s*\d+$/, '').replace(/^(\w+)walk$/i, 'Landwalk'));
      if ((e.unblockable || []).length) out.add("Can't be blocked");
    }
  }
  out.delete(null);
  return [...out];
}

function avg(xs) { const v = xs.filter(x => x != null); return v.length ? +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(1) : null; }

// Run-level: how each deck tends to develop and which cards show up in wins.
function summarize(games, n) {
  const decks = Array.from({ length: n }, (_, i) => {
    const mine = games.map(g => ({ g, p: g.players[i] }));
    const atRound = (arr, g, r) => { const idx = g.turns.map((t, k) => (t.round === r ? k : -1)).filter(k => k >= 0).pop(); return idx == null || idx < 0 ? null : arr[idx]; };
    const cast = {}, castInWins = {}, casts = {};
    for (const { p } of mine) {
      for (const c of new Set(p.casts.map(c => c.card))) { cast[c] = (cast[c] || 0) + 1; if (p.won) castInWins[c] = (castInWins[c] || 0) + 1; }
      for (const c of p.casts) casts[c.card] = (casts[c.card] || 0) + 1;
    }
    const dmg = {};
    for (const { p } of mine) for (const d of p.topDamage) dmg[d.card] = (dmg[d.card] || 0) + d.n;
    return {
      wins: mine.filter(x => x.p.won).length,
      avgKeptHand: avg(mine.map(x => x.p.keptHand)),
      landsByRound3: avg(mine.map(x => atRound(x.p.byTurn.lands, x.g, 3))),
      landsByRound5: avg(mine.map(x => atRound(x.p.byTurn.lands, x.g, 5))),
      sourcesByRound5: avg(mine.map(x => atRound(x.p.byTurn.sources, x.g, 5))),
      avgMaxMana: avg(mine.map(x => x.p.maxMana)),
      firstSpellRound: avg(mine.map(x => x.p.firstSpellRound)),
      commanderCasts: avg(mine.map(x => x.p.commanderCasts)),
      spells: avg(mine.map(x => x.p.spells)),
      damageToPlayers: avg(mine.map(x => x.p.damage.toPlayers)),
      counters: avg(mine.map(x => x.p.countered || 0)),
      removal: avg(mine.map(x => x.p.removed || 0)),
      blocks: avg(mine.map(x => x.p.blocks || 0)),
      poisonGiven: avg(mine.map(x => x.p.poisonGiven || 0)),
      // How this deck won: what knocked out the last opponent in each win.
      winsBy: mine.filter(x => x.p.won).reduce((acc, x) => {
        const outs = x.g.players.filter((q, k) => k !== i && q.lostReason);
        const r = outs.length ? outs.sort((a, b) => (b.eliminated ? b.eliminated.turn : 0) - (a.eliminated ? a.eliminated.turn : 0))[0].lostReason : 'other';
        const key = /poison/.test(r) ? 'poison' : /commander/.test(r) ? 'commander damage' : /life/.test(r) ? 'damage' : r;
        acc[key] = (acc[key] || 0) + 1; return acc;
      }, {}),
      combosAssembled: games.reduce((a, g) => a + (g.combos || []).filter(c => c.player === i && c.assembledTurn).length, 0),
      mostCast: Object.entries(cast).sort((a, b) => b[1] - a[1] || casts[b[0]] - casts[a[0]]).slice(0, 10).map(([card, k]) => ({ card, games: k, casts: casts[card], inWins: castInWins[card] || 0 })),
      topDamage: Object.entries(dmg).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([card, k]) => ({ card, n: k }))
    };
  });
  return { games: games.length, decks };
}

module.exports = { Games, summarize };
