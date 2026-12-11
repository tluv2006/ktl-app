// Turns the console log of a Forge "sim" run into per-game data for the replay viewer:
// turns, land drops, spells, triggers, mana (ramp), attacks, damage, life, eliminations and a rough board state.
const ENTRY = /^(Phase|Mana|Add To Stack|Resolve Stack|Damage|Life|Turn|Combat|Land|Zone Change|Discard|Game Outcome|Mulligan|Replacement Effect|Player Control|Match Result|Game Result|Information|Stack|Ante|Warning): ?(.*)$/;
const ID = /\s\((\d+)\)/;

function splitGames(text) {
  const games = [];
  let cur = null; let extra = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    // Lines from the KTL Forge tap (zone snapshots and draws) are printed while the game runs, before its log.
    if (/^KTL(SNAP|DRAW) /.test(line)) { extra.push(line); continue; }
    if (/^Mulligan: /.test(line) || /^Turn: Turn 1 \(/.test(line)) { if (!cur) cur = []; }
    if (cur) cur.push(line);
    if (/^Game Result: /.test(line)) { if (cur) { cur.tap = extra; games.push(cur); } cur = null; extra = []; }
  }
  return games;
}

function readTap(lines) {
  const snaps = [], draws = [];
  for (const l of lines || []) {
    try {
      if (l.startsWith('KTLSNAP ')) snaps.push(JSON.parse(l.slice(8)));
      else if (l.startsWith('KTLDRAW ')) draws.push(JSON.parse(l.slice(8)));
    } catch { /* skip a broken line */ }
  }
  return { snaps, draws };
}

// Players are "Ai(1)-<deck name>"; we know the deck names so we match whole labels, longest first.
function labelsFor(decks) { return decks.map((d, i) => ({ i, label: `Ai(${i + 1})-${d.name}` })).sort((a, b) => b.label.length - a.label.length); }
function whoIn(s, labels) { let best = null; for (const l of labels) { const k = s.indexOf(l.label); if (k >= 0 && (best === null || k < best.k)) best = { k, i: l.i }; } return best ? best.i : -1; }
function stripLabels(s, labels, decks) { for (const l of labels) s = s.split(l.label).join(decks[l.i].player || decks[l.i].name); return s; }
const cardName = s => s.replace(ID, '').replace(/\s+targeting \[.*$/, '').replace(/\.$/, '').trim();

function countMana(text) {
  const m = /Add (.+?)(?:\.|$)/.exec(text);
  if (!m) return 1;
  const sym = m[1].match(/\{[^}]+\}/g) || [];
  if (/ or /.test(m[1])) return Math.max(1, Math.round(sym.length / (m[1].split(' or ').length)));
  if (/\bX\b|amount|equal/i.test(m[1])) return 1;
  return Math.max(1, sym.length);
}

function parseGame(lines, decks, opts = {}) {
  const labels = labelsFor(decks);
  const isLand = opts.isLand || (() => false);
  const isPermanent = opts.isPermanent || (() => true);
  const byName = opts.ownerByName || (() => -1);
  const P = decks.map((d, i) => ({
    i, name: d.player || d.name, deck: d.name, commander: d.commander || '', keptHand: 7, mulligans: 0,
    life: 40, lifeByTurn: [], landsPlayed: 0, landsByTurn: [], manaSources: new Set(), sourcesByTurn: [], manaByTurn: [], maxMana: 0,
    spells: 0, casts: [], commanderCasts: 0, activations: 0, triggers: 0, triggerSources: {}, damage: { combat: 0, noncombat: 0, toPlayers: 0 }, damageBySource: {},
    discards: 0, attacks: 0, eliminated: null, lostReason: '', won: false, board: new Map(), firstSpellTurn: null
  }));
  const owner = new Map(); // card id -> player index
  const turns = [];
  let turn = null; let round = 0; let pendingMana = [];
  const ev = (type, p, data) => { if (!turn) { turn = { n: 0, player: -1, round: 0, events: [] }; turns.push(turn); } turn.events.push({ type, p, ...data }); };
  const own = (s, p) => { const m = ID.exec(s); if (m && p >= 0 && !owner.has(m[1])) owner.set(m[1], p); };
  const ownerOf = (s, fallback = -1) => { const m = ID.exec(s); return m && owner.has(m[1]) ? owner.get(m[1]) : fallback; };
  const commanders = decks.map(d => (d.commander || '').split(' + ').map(x => x.trim().toLowerCase()).filter(Boolean));
  const tap = readTap(lines.tap);
  const labelIndex = name => { const k = labels.find(l => l.label === name); return k ? k.i : -1; };
  // Snapshots know exactly who controls each permanent; use that to attribute mana and damage.
  for (const sn of tap.snaps) for (const sp of sn.players) { const i = labelIndex(sp.name); if (i >= 0) for (const c of sp.battlefield) if (!owner.has(String(c.id))) owner.set(String(c.id), i); }

  // join continuation lines to their entry
  const entries = [];
  for (const l of lines) {
    if (!l.trim()) continue;
    const m = ENTRY.exec(l);
    if (m) entries.push({ k: m[1], v: m[2] });
    else if (entries.length) {
      const last = entries[entries.length - 1];
      if (last.k === 'Combat' && labels.some(x => l.startsWith(x.label))) entries.push({ k: 'Combat', v: l });
      else last.v += ' ' + l.trim();
    }
  }

  const flushMana = p => {
    for (const m of pendingMana) {
      const who = m.p >= 0 ? m.p : p;
      if (who < 0) continue;
      const pl = P[who];
      pl.manaSources.add(m.id || m.card);
      turnMana[who] = (turnMana[who] || 0) + m.n;
      if (!isLand(m.card)) ev('mana', who, { card: m.card, n: m.n });
    }
    pendingMana = [];
  };
  let turnMana = {};
  const closeTurn = () => {
    if (!turn || turn.n === 0) return;
    flushMana(turn.player);
    for (const pl of P) {
      pl.lifeByTurn.push(pl.life);
      pl.landsByTurn.push(pl.landsPlayed);
      pl.sourcesByTurn.push(pl.manaSources.size);
      pl.manaByTurn.push(turnMana[pl.i] || 0);
      pl.maxMana = Math.max(pl.maxMana, turnMana[pl.i] || 0);
    }
    turn.board = P.map(pl => [...pl.board.values()].map(b => ({ name: b.name, land: b.land, token: b.token, id: b.id })));
    turn.life = P.map(pl => pl.life);
    turnMana = {};
  };

  for (const { k, v } of entries) {
    const p = whoIn(v, labels);
    const text = stripLabels(v, labels, decks);
    switch (k) {
      case 'Mulligan': {
        const m = /kept a hand of (\d+)/.exec(v); if (m && p >= 0) P[p].keptHand = +m[1];
        if (/mulliganed/.test(v) && p >= 0) P[p].mulligans++;
        break;
      }
      case 'Turn': {
        closeTurn();
        const m = /Turn (\d+)/.exec(v);
        const n = m ? +m[1] : turns.length + 1;
        round = Math.ceil(n / decks.length);
        turn = { n, round, player: p, events: [] };
        turns.push(turn);
        break;
      }
      case 'Land': {
        const m = /played (.+)$/.exec(v);
        if (m && p >= 0) {
          const name = cardName(m[1]);
          own(m[1], p); P[p].landsPlayed++;
          const id = (ID.exec(m[1]) || [])[1];
          P[p].board.set(id || name + Math.random(), { id, name, land: true });
          ev('land', p, { card: name });
        }
        break;
      }
      case 'Mana': {
        const m = /^(.+?) - (.*)$/.exec(v);
        if (m) { const id = (ID.exec(m[1]) || [])[1]; pendingMana.push({ id, card: cardName(m[1]), n: countMana(m[2]), p: ownerOf(m[1]) }); }
        break;
      }
      case 'Add To Stack': {
        flushMana(p);
        const m = /(cast|activated|triggered) (.+)$/.exec(v);
        if (!m || p < 0) break;
        const name = cardName(m[2]);
        const pl = P[p];
        if (m[1] === 'cast') {
          pl.spells++; pl.casts.push({ turn: turn ? turn.n : 0, round, card: name });
          if (pl.firstSpellTurn == null) pl.firstSpellTurn = round;
          const isCmd = commanders[p].includes(name.toLowerCase());
          if (isCmd) pl.commanderCasts++;
          ev('cast', p, { card: name, commander: isCmd });
          if (isPermanent(name)) pl.board.set('cast:' + name + ':' + pl.spells, { name, land: false, pending: true });
        } else if (m[1] === 'activated') { pl.activations++; ev('activate', p, { card: name }); }
        else { pl.triggers++; pl.triggerSources[name] = (pl.triggerSources[name] || 0) + 1; ev('trigger', p, { card: name }); }
        break;
      }
      case 'Resolve Stack': {
        const tok = /create[sd]? .*?token/i.test(v) || / Token \(\d+\)/.test(v);
        const card = /^\[?Card: (.+?) \(\d+\)/.exec(v) || /\[Card: (.+?) \(\d+\)/.exec(v);
        const plain = text.replace(/\s*\[.*$/, '');
        const rules = /^(Whenever|When|At the beginning|As long as|I+ —|IV —|Opus|Magecraft)/.test(plain);
        if (!rules && /draws? (a|two|three|four|five|six|seven|\d+) cards?/i.test(plain)) ev('note', p, { text: plain.replace(/^.*? - /, '').slice(0, 160) });
        if (!rules && tok) ev('note', p, { text: 'Tokens: ' + plain.replace(/^.*? - /, '').slice(0, 140), card: card && card[1] });
        else if (rules && tok && card) ev('note', p, { text: `Makes tokens (${plain.split(' — ')[0].slice(0, 40)})` });
        break;
      }
      case 'Combat': {
        const m = /assigned (.+) to attack (.+?)\.?$/.exec(v);
        if (m && p >= 0) {
          const attackers = m[1].split(/,\s*|\s+and\s+/).map(cardName).filter(Boolean);
          for (const a of m[1].split(/,\s*|\s+and\s+/)) own(a, p);
          P[p].attacks += attackers.length;
          ev('attack', p, { cards: attackers, target: stripLabels(m[2], labels, decks).replace(/\.$/, '') });
        }
        const b = /(.+?) blocked (.+?)\.?$/.exec(v);
        if (b && /blocked/.test(v) && !/didn't block/.test(v) && p >= 0) ev('block', p, { text: text.slice(0, 160) });
        break;
      }
      case 'Damage': {
        const m = /^(.+?) deals (\d+) (combat|non-combat) damage to (.+?)\.?$/.exec(v);
        if (!m) break;
        const src = cardName(m[1]); const n = +m[2];
        const target = whoIn(m[4], labels);
        let from = ownerOf(m[1]);
        if (from < 0) from = byName(src);
        if (from < 0 && turn) from = turn.player !== target ? turn.player : (decks.length === 2 ? 1 - target : -1);
        if (from >= 0) {
          const pl = P[from];
          if (target >= 0 && target === from) { ev('damage', from, { card: src, n, combat: false, target: 'self', toPlayer: false, self: true }); break; }
          if (target >= 0) {
            pl.damage[m[3] === 'combat' ? 'combat' : 'noncombat'] += n; pl.damage.toPlayers += n;
            pl.damageBySource[src] = (pl.damageBySource[src] || 0) + n;
          }
          ev('damage', from, { card: src, n, combat: m[3] === 'combat', target: target >= 0 ? P[target].name : cardName(m[4]), toPlayer: target >= 0 });
        }
        break;
      }
      case 'Life': {
        const m = /Life: (.+) (-?\d+) > (-?\d+)/.exec(v);
        if (m && p >= 0) { P[p].life = +m[3]; ev('life', p, { from: +m[2], to: +m[3] }); if (+m[3] <= 0 && !P[p].eliminated) P[p].eliminated = { turn: turn ? turn.n : 0, round }; }
        break;
      }
      case 'Zone Change': {
        const m = /^(.+?) was put into (\w+) from (\w+)/.exec(v);
        if (!m) break;
        const id = (ID.exec(m[1]) || [])[1]; const name = cardName(m[1]);
        if (m[3] === 'Battlefield') {
          for (const pl of P) {
            if (id && pl.board.has(id)) { pl.board.delete(id); break; }
            const key = [...pl.board.keys()].find(k => k.startsWith('cast:' + name + ':') || (pl.board.get(k).name === name && !pl.board.get(k).id));
            if (key) { pl.board.delete(key); break; }
          }
          ev('leaves', ownerOf(m[1], -1), { card: name, to: m[2], token: /Token/.test(name) });
        }
        break;
      }
      case 'Discard': { if (p >= 0) { P[p].discards++; own(v, p); ev('discard', p, { card: cardName(v.replace(/^.*discards /, '')) }); } break; }
      case 'Game Outcome': {
        const w = /^(.+) has won/.exec(v); if (w) { const i = whoIn(v, labels); if (i >= 0) P[i].won = true; }
        const l = /has lost (?:because|due to) (.+?)\.?$/.exec(v); if (l && p >= 0) { P[p].lostReason = l[1].replace(/^accumulation of 21 damage from generals$/, '21 commander damage'); if (!P[p].eliminated) P[p].eliminated = { turn: turn ? turn.n : 0, round }; }
        const t = /Match Duration (\d+)m : (\d+)s/.exec(v); if (t) opts.duration = +t[1] * 60 + +t[2];
        break;
      }
      default: break;
    }
  }
  closeTurn();

  // tokens created show up only when they die/leave; count them from zone changes
  const players = P.map(pl => {
    const topTriggers = Object.entries(pl.triggerSources).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([card, n]) => ({ card, n }));
    const topDamage = Object.entries(pl.damageBySource).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([card, n]) => ({ card, n }));
    const atRound = r => { const idx = turns.filter(t => t.n > 0).findIndex(t => t.round === r && t.player === pl.i); return idx; };
    return {
      i: pl.i, name: pl.name, deck: pl.deck, commander: pl.commander, keptHand: pl.keptHand, mulligans: pl.mulligans, won: pl.won,
      lostReason: pl.lostReason, eliminated: pl.eliminated, life: pl.life, landsPlayed: pl.landsPlayed, manaSources: pl.manaSources.size, maxMana: pl.maxMana,
      spells: pl.spells, commanderCasts: pl.commanderCasts, activations: pl.activations, triggers: pl.triggers, discards: pl.discards, attacks: pl.attacks,
      damage: pl.damage, topTriggers, topDamage, firstSpellRound: pl.firstSpellTurn, casts: pl.casts,
      byTurn: { life: pl.lifeByTurn, lands: pl.landsByTurn, sources: pl.sourcesByTurn, mana: pl.manaByTurn },
      sourcesAt: r => atRound(r)
    };
  });
  for (const p of players) delete p.sourcesAt;

  // Big turns: lots of triggers or damage in one turn
  const bigTurns = [];
  for (const t of turns) {
    if (!t.n) continue;
    P.forEach((pl, i) => {
      const mine = t.events.filter(e => e.p === i);
      const trig = mine.filter(e => e.type === 'trigger');
      const dmg = mine.filter(e => e.type === 'damage' && e.toPlayer).reduce((a, e) => a + e.n, 0);
      const casts = mine.filter(e => e.type === 'cast').length;
      if (trig.length >= 6 || dmg >= 12 || casts >= 4) {
        const src = {}; for (const e of trig) src[e.card] = (src[e.card] || 0) + 1;
        const hit = {}; for (const e of mine.filter(e => e.type === 'damage' && e.toPlayer)) hit[e.card] = (hit[e.card] || 0) + e.n;
        bigTurns.push({ turn: t.n, round: t.round, player: i, onTheirTurn: t.player === i, triggers: trig.length, damage: dmg, casts,
          engines: Object.entries(src).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([card, n]) => ({ card, n })),
          hitters: Object.entries(hit).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([card, n]) => ({ card, n })) });
      }
    });
  }

  const out = turns.filter(t => t.n > 0).map(t => ({ n: t.n, round: t.round, player: t.player, events: t.events, board: t.board, life: t.life }));
  let hasHands = false, openingHands = null;
  if (tap.snaps.length) {
    // The snapshot at the start of turn n+1 (or the end-of-game one) is the state at the end of turn n.
    const view = sn => { const v = decks.map(() => null); for (const sp of sn.players) { const i = labelIndex(sp.name); if (i >= 0) v[i] = sp; } return v; };
    const starts = new Map(); let end = null;
    for (const sn of tap.snaps) { if (sn.when === 'start') starts.set(sn.turn, view(sn)); else end = view(sn); }
    const first = starts.get(1);
    if (first) openingHands = first.map(sp => sp ? sp.hand : []);
    for (const t of out) {
      const v = starts.get(t.n + 1) || (t === out[out.length - 1] ? end : null);
      if (!v) continue;
      hasHands = true;
      t.hands = v.map(sp => (sp ? sp.hand : []));
      t.zones = v.map(sp => sp ? { library: sp.library, graveyard: sp.graveyard.length, exile: sp.exile.length, poison: sp.poison, lost: sp.lost } : null);
      t.board = v.map(sp => (sp ? sp.battlefield.map(c => ({ id: String(c.id), name: c.name, land: !!c.land && !c.creature, creature: !!c.creature, p: c.p, t: c.t, tapped: !!c.tapped, token: !!c.token, commander: !!c.commander, stolenFrom: c.owner ? stripLabels(c.owner, labels, decks) : '' })) : []));
      t.life = v.map((sp, i) => (sp ? sp.life : t.life[i]));
    }
    // Cards drawn during each turn
    for (const d of tap.draws) {
      const i = labelIndex(d.player);
      const t = out.find(x => x.n === d.turn);
      if (i < 0 || !t) continue;
      (t.draws ||= decks.map(() => []))[i].push(d.card);
    }
  }
  return { turns: out, players, bigTurns, rounds: round, duration: opts.duration || null, hasHands, openingHands };
}

// Turns the raw lines of one game into a readable log (no phase spam, player names instead of Ai(n)-labels).
function readable(lines, decks) {
  const labels = labelsFor(decks);
  const out = [];
  for (const l of lines) {
    if (!l.trim() || /^Phase: /.test(l) || /^Player Control: /.test(l) || /^KTL(SNAP|DRAW) /.test(l)) continue;
    const t = stripLabels(l, labels, decks);
    if (/^Turn: /.test(t)) out.push('', '── ' + t.replace(/^Turn: /, '') + ' ──');
    else out.push(t.replace(/^(Resolve Stack: .*?)\s*\[Card:.*$/, '$1'));
  }
  return out.join('\n').trim();
}

function parseRun(text, decks, opts = {}) {
  return splitGames(text).map((lines, k) => ({ game: k + 1, ...parseGame(lines, decks, opts), log: readable(lines, decks) }));
}

module.exports = { parseRun, parseGame, splitGames, readable, countMana };
