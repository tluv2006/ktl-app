// Turns the console log of a Forge "sim" run into per-game data for the replay viewer:
// turns, land drops, spells, triggers, mana (ramp), attacks, blocks, damage, life, poison, commander damage,
// counterspells, removal (with what caused it), eliminations and a rough board state.
const ENTRY = /^(Phase|Mana|Add To Stack|Resolve Stack|Damage|Life|Turn|Combat|Land|Zone Change|Discard|Game Outcome|Mulligan|Replacement Effect|Player Control|Match Result|Game Result|Information|Stack|Ante|Warning): ?(.*)$/;
const ID = /\s\((\d+)\)/;

function splitGames(text) {
  const games = [];
  let cur = null; let extra = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    // Lines from the KTL Forge tap (zone snapshots and draws) are printed while the game runs, before its log.
    if (/^KTL[A-Z]+ /.test(line)) { extra.push(line); continue; }
    if (/^Mulligan: /.test(line) || /^Turn: Turn 1 \(/.test(line)) { if (!cur) cur = []; }
    if (cur) cur.push(line);
    if (/^Game Result: /.test(line)) { if (cur) { cur.tap = extra; games.push(cur); } cur = null; extra = []; }
  }
  return games;
}

function readTap(lines) {
  const snaps = [], draws = [], attacks = [];
  for (const l of lines || []) {
    try {
      if (l.startsWith('KTLSNAP ')) snaps.push(JSON.parse(l.slice(8)));
      else if (l.startsWith('KTLDRAW ')) draws.push(JSON.parse(l.slice(8)));
      else if (l.startsWith('KTLATTACK ')) attacks.push(JSON.parse(l.slice(10)));
    } catch { /* skip a broken line */ }
  }
  return { snaps, draws, attacks };
}

// Players are "Ai(1)-<deck name>"; we know the deck names so we match whole labels, longest first.
function labelsFor(decks) { return decks.map((d, i) => ({ i, label: `Ai(${i + 1})-${d.name}` })).sort((a, b) => b.label.length - a.label.length); }
function whoIn(s, labels) { let best = null; for (const l of labels) { const k = s.indexOf(l.label); if (k >= 0 && (best === null || k < best.k)) best = { k, i: l.i }; } return best ? best.i : -1; }
function stripLabels(s, labels, decks) { for (const l of labels) s = s.split(l.label).join(decks[l.i].player || decks[l.i].name); return s; }
// "Venom, King in Black (12), Goblin (13) and Elf (14)": split after each card id, so names with commas stay whole.
const splitCards = s => (ID.test(s) ? s.split(/(?<=\(\d+\))\s*(?:,\s*(?:and\s+)?|\s+and\s+)/) : s.split(/,\s*|\s+and\s+/)).map(x => x.trim()).filter(Boolean);
const cardName = s => s.replace(ID, '').replace(/\s+targeting \[.*$/, '').replace(/\.$/, '').trim();
// Forge's loss reasons, in plain words.
const LOSS = [[/^of obtaining (\d+) poison counters$/, '$1 poison counters'], [/^accumulation of 21 damage from generals$/, '21 commander damage'], [/^life total reached 0$/, 'life total reached 0'], [/^of drawing from an empty library$|^attempting to draw from an empty library$/, 'drew from an empty library']];
const lossReason = r => { for (const [re, out] of LOSS) if (re.test(r)) return r.replace(re, out); return r; };
// The card that a resolving stack entry came from: "Swords to Plowshares (12) - Exile ..." names it directly.
// Triggers read "Whenever ... [Card: <the spell that triggered it>, Activator: <player>, ...]", so only the player is reliable there.
function resolveSource(v) {
  const direct = /^(.+?\(\d+\)) - /.exec(v);
  const act = /Activator: (.+?)(?:,|\])/.exec(v);
  return { raw: direct ? direct[1] : null, activator: act ? act[1] : '' };
}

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
    discards: 0, attacks: 0, blocks: 0, eliminated: null, lostReason: '', won: false, board: new Map(), firstSpellTurn: null,
    poison: 0, poisonByTurn: [], poisonGiven: 0, countered: 0, gotCountered: 0, removed: 0, lostPermanents: 0, cmdLog: {}, cmdByTurn: []
  }));
  const owner = new Map(); // card id -> player index
  const turns = [];
  let turn = null; let round = 0; let pendingMana = [];
  let phase = '';            // current step, from "Phase:" lines (combat damage steps matter)
  let countered = 0;         // "Send countered spell to Graveyard" comes just before the counterspell's own line
  let pendingLeaves = [];    // permanents that left the battlefield, waiting to learn what caused it
  let pendingPoison = [];    // poison counters, waiting for the spell or ability that gave them
  const lastDamage = new Map(); // card id -> the last thing that damaged it this turn (for "died to")
  const castBy = new Map();     // card name -> who last put it on the stack (resolve lines often lack the caster)
  let lastResolve = null;       // the spell or ability that just resolved: state-based deaths right after it are its doing
  // Who a card belongs to: its id when Forge gave one, else whoever last cast or activated it, else the only deck that has it.
  const whose = raw => { const name = cardName(raw); let p = ownerOf(raw, castBy.has(name) ? castBy.get(name) : -1); if (p < 0) p = byName(name); return p; };
  const srcPlayer = src => {
    if (!src.raw) return whoIn(src.activator, labels);
    const name = cardName(src.raw);
    let p = ownerOf(src.raw, castBy.has(name) ? castBy.get(name) : -1);
    if (p < 0) p = byName(name);
    if (p < 0) p = whoIn(src.activator, labels);
    return p;
  };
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
  const curTurn = () => (turn ? turn.n : 0);
  const flushLeaves = (cause, after) => {
    for (const L of pendingLeaves) {
      const dmg = L.id ? lastDamage.get(L.id) : null;
      const hit = dmg && dmg.turn === curTurn() && L.to === 'Graveyard' ? dmg : null;
      // The resolving spell gets the credit when it names the card (or there is no damage to explain it);
      // otherwise a creature that took damage this turn died to that damage (state-based actions run after).
      const named = cause && cause.p >= 0 && cause.text.includes(L.name);
      const weak = !named && !hit && !(cause && cause.p >= 0) && after && after.p >= 0 && L.to === 'Graveyard';
      const by = named ? cause : hit || (cause && cause.p >= 0 ? cause : weak ? after : null);
      const byDamage = !!hit && by === hit || (!!hit && named && cause.card === hit.card);
      const how = L.to === 'Exile' ? 'exiled' : L.to === 'Hand' ? 'bounced' : L.to === 'Library' ? 'put into library'
        : byDamage ? (hit.combat ? 'died in combat' : 'killed by damage') : weak ? 'died' : 'destroyed';
      if (by && by.p >= 0 && L.victim >= 0 && by.p !== L.victim) {
        P[by.p].removed++; P[L.victim].lostPermanents++;
        ev('removal', by.p, { card: L.name, victim: L.victim, how, by: (byDamage ? hit.card : by.card) || '', token: /Token$/.test(L.name) });
      } else ev('leaves', L.victim, { card: L.name, to: L.to, token: /Token$/.test(L.name) });
    }
    pendingLeaves = [];
  };
  const flushPoison = cause => {
    const combat = /Damage Step/.test(phase);
    for (const x of pendingPoison) ev('poison', x.from, { target: x.target, n: x.n, total: x.total, card: !combat && cause && cause.card ? cause.card : '', combat });
    pendingPoison = [];
  };
  const closeTurn = () => {
    if (!turn || turn.n === 0) return;
    flushMana(turn.player);
    for (const pl of P) {
      pl.lifeByTurn.push(pl.life);
      pl.landsByTurn.push(pl.landsPlayed);
      pl.poisonByTurn.push(pl.poison);
      pl.cmdByTurn.push(Object.entries(pl.cmdLog).map(([from, n]) => ({ from, n })));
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
    // A permanent leaving the battlefield is logged before the spell or ability that did it finishes resolving,
    // so hold it until the next entry: a resolving spell gets the credit, otherwise the last damage it took.
    if (k !== 'Zone Change' && (pendingLeaves.length || pendingPoison.length)) {
      const src = k === 'Resolve Stack' ? resolveSource(v) : null;
      const by = src ? { card: src.raw ? cardName(src.raw) : '', p: srcPlayer(src), text: v } : null;
      if (k !== 'Damage' && k !== 'Life') flushPoison(by);
      flushLeaves(by, lastResolve);
    }
    switch (k) {
      case 'Phase': phase = v; lastResolve = null; break;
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
        own(m[2].split(' targeting ')[0], p);
        castBy.set(cardName(m[2]), p);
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
        const src = resolveSource(v);
        const byP = srcPlayer(src);
        lastResolve = { card: src.raw ? cardName(src.raw) : '', p: byP, text: v };
        const cm = /^.+?\(\d+\) - Counter (.+?\(\d+\))( unless its controller pays)?/.exec(v);
        if (cm) {
          const victim = whose(cm[1]);
          const tname = cardName(cm[1]);
          if (countered > 0) {
            countered--;
            if (byP >= 0) P[byP].countered++;
            if (victim >= 0) {
              P[victim].gotCountered++;
              const key = [...P[victim].board.keys()].find(x => x.startsWith('cast:' + tname + ':'));
              if (key) P[victim].board.delete(key);
            }
            ev('counter', byP, { card: cardName(src.raw), target: tname, victim });
          } else if (cm[2] && victim >= 0) ev('note', victim, { text: `Paid for ${cardName(src.raw)}, so ${tname} resolved`, card: tname });
        }
        const bounce = /^.+?\(\d+\) - Return (.+?\(\d+\)) to (?:its|their) owner(?:'s|s') hand/.exec(v);
        if (bounce) {
          const id = (ID.exec(bounce[1]) || [])[1];
          const victim = whose(bounce[1]);
          const name = cardName(bounce[1]);
          if (victim >= 0) {
            const key = [...P[victim].board.keys()].find(x => x === id) || [...P[victim].board.keys()].find(x => P[victim].board.get(x).name === name);
            if (key) P[victim].board.delete(key);
          }
          if (byP >= 0 && victim >= 0 && byP !== victim) { P[byP].removed++; P[victim].lostPermanents++; ev('removal', byP, { card: name, victim, how: 'bounced', by: cardName(src.raw), token: /Token$/.test(name) }); }
        }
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
          const attackers = splitCards(m[1]).map(cardName).filter(Boolean);
          for (const a of splitCards(m[1])) own(a, p);
          P[p].attacks += attackers.length;
          ev('attack', p, { cards: attackers, target: cardName(stripLabels(m[2], labels, decks)), defender: whoIn(m[2], labels) });
        }
        const b = /assigned (.+) to block (.+?)\.?$/.exec(v);
        if (b && p >= 0) {
          const blockers = splitCards(b[1]).map(cardName).filter(Boolean);
          for (const x of splitCards(b[1])) own(x, p);
          P[p].blocks += blockers.length;
          ev('block', p, { cards: blockers, target: cardName(b[2]), text: text.slice(0, 160) });
        }
        break;
      }
      case 'Damage': {
        const po = /^(.+?) receives? (\d+) poison counters? from (.+?)\.?$/.exec(v);
        if (po) {
          const target = whoIn(po[1], labels), from = whoIn(po[3], labels), n = +po[2];
          if (target >= 0) { P[target].poison += n; if (from >= 0 && from !== target) P[from].poisonGiven += n; pendingPoison.push({ target, from, n, total: P[target].poison }); }
          break;
        }
        const cd = /^(.+?) deals (\d+) (?:combat |non-combat )?damage(?: \(As [^)]*\))? to (.+?\(\d+\))\.?$/.exec(v);
        if (cd) {
          let from = ownerOf(cd[1]); if (from < 0) from = byName(cardName(cd[1]));
          const id = (ID.exec(cd[3]) || [])[1];
          if (id) lastDamage.set(id, { card: cardName(cd[1]), p: from, combat: /Damage Step/.test(phase), turn: curTurn() });
          break;
        }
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
            if (m[3] === 'combat' && commanders[from].includes(src.toLowerCase())) P[target].cmdLog[src] = (P[target].cmdLog[src] || 0) + n;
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
        if (/^Send countered spell/.test(v)) { countered++; break; }
        const m = /^(.+?) was put into (\w+) from (\w+)/.exec(v);
        if (!m) break;
        const id = (ID.exec(m[1]) || [])[1]; const name = cardName(m[1]);
        if (m[3] === 'Battlefield') {
          for (const pl of P) {
            if (id && pl.board.has(id)) { pl.board.delete(id); break; }
            const key = [...pl.board.keys()].find(k => k.startsWith('cast:' + name + ':') || (pl.board.get(k).name === name && !pl.board.get(k).id));
            if (key) { pl.board.delete(key); break; }
          }
          pendingLeaves.push({ id, name, to: m[2], victim: ownerOf(m[1], byName(name)) });
        }
        break;
      }
      case 'Discard': { if (p >= 0) { P[p].discards++; own(v, p); ev('discard', p, { card: cardName(v.replace(/^.*discards /, '')) }); } break; }
      case 'Game Outcome': {
        const w = /^(.+) has won/.exec(v); if (w) { const i = whoIn(v, labels); if (i >= 0) P[i].won = true; }
        const l = /has lost (?:because|due to) (.+?)\.?$/.exec(v); if (l && p >= 0) { P[p].lostReason = lossReason(l[1]); if (!P[p].eliminated) P[p].eliminated = { turn: turn ? turn.n : 0, round }; }
        const t = /Match Duration (\d+)m : (\d+)s/.exec(v); if (t) opts.duration = +t[1] * 60 + +t[2];
        break;
      }
      default: break;
    }
  }
  flushPoison(null); flushLeaves(null, lastResolve);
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
      blocks: pl.blocks, poison: pl.poison, poisonGiven: pl.poisonGiven, countered: pl.countered, gotCountered: pl.gotCountered,
      removed: pl.removed, lostPermanents: pl.lostPermanents, profile: (opts.profiles || [])[pl.i] || '',
      cmdTaken: Object.entries(pl.cmdLog).map(([from, n]) => ({ from, n, by: byName(from) })),
      byTurn: { life: pl.lifeByTurn, lands: pl.landsByTurn, sources: pl.sourcesByTurn, mana: pl.manaByTurn, poison: pl.poisonByTurn, cmd: pl.cmdByTurn },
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
      if (v.some(sp => sp && sp.cmdDamage)) t.cmd = v.map(sp => (sp && sp.cmdDamage ? sp.cmdDamage.map(d => ({ from: d.from, n: d.n, by: labelIndex(d.owner) })) : []));
      t.board = v.map(sp => (sp ? sp.battlefield.map(c => ({ id: String(c.id), name: c.name, land: !!c.land && !c.creature, creature: !!c.creature, p: c.p, t: c.t, tapped: !!c.tapped, token: !!c.token, commander: !!c.commander, kw: c.kw || undefined, stolenFrom: c.owner ? stripLabels(c.owner, labels, decks) : '' })) : []));
      t.life = v.map((sp, i) => (sp ? sp.life : t.life[i]));
    }
    // Poison and commander damage straight from Forge's own counters, where we have them.
    out.forEach((t, k) => {
      if (t.zones) t.zones.forEach((z, i) => { if (z && z.poison != null && players[i].byTurn.poison[k] != null) players[i].byTurn.poison[k] = z.poison; });
    });
    const lastZ = [...out].reverse().find(t => t.zones);
    if (lastZ) lastZ.zones.forEach((z, i) => { if (z && z.poison != null) players[i].poison = z.poison; });
    const lastCmd = [...out].reverse().find(t => t.cmd);
    if (lastCmd) lastCmd.cmd.forEach((list, i) => { players[i].cmdTaken = list.map(d => ({ from: d.from, n: d.n, by: d.by })); });
    // Cards drawn during each turn
    for (const d of tap.draws) {
      const i = labelIndex(d.player);
      const t = out.find(x => x.n === d.turn);
      if (i < 0 || !t) continue;
      (t.draws ||= decks.map(() => []))[i].push(d.card);
    }
  }
  // Each declared attack, as Forge saw it: evasion keywords, and attackers the defender could not block at all.
  for (const a of tap.attacks) {
    const t = out.find(x => x.n === a.turn);
    if (!t) continue;
    for (const e of t.events) {
      if (e.type !== 'attack') continue;
      for (const x of a.attackers || []) {
        if (!e.cards.includes(x.name)) continue;
        if (x.kw && x.kw.length) (e.kw ||= {})[x.name] = x.kw;
        if (x.unblockable) (e.unblockable ||= []).includes(x.name) || e.unblockable.push(x.name);
        if (x.commander) (e.commanders ||= []).includes(x.name) || e.commanders.push(x.name);
      }
    }
  }
  return { turns: out, players, bigTurns, rounds: round, duration: opts.duration || null, hasHands, openingHands };
}

// Turns the raw lines of one game into a readable log (no phase spam, player names instead of Ai(n)-labels).
function readable(lines, decks) {
  const labels = labelsFor(decks);
  const out = [];
  for (const l of lines) {
    if (!l.trim() || /^Phase: /.test(l) || /^Player Control: /.test(l) || /^KTL[A-Z]+ /.test(l)) continue;
    const t = stripLabels(l, labels, decks);
    if (/^Turn: /.test(t)) out.push('', '── ' + t.replace(/^Turn: /, '') + ' ──');
    else out.push(t.replace(/^(Resolve Stack: .*?)\s*\[Card:.*$/, '$1'));
  }
  return out.join('\n').trim();
}

// "KTLPROFILE {player, profile}" lines (printed once, before the first game) say which AI play style each deck used.
function profilesIn(text, decks) {
  const out = decks.map(() => '');
  const labels = labelsFor(decks);
  for (const m of String(text).matchAll(/^KTLPROFILE (.+)$/gm)) {
    try { const x = JSON.parse(m[1]); const l = labels.find(y => y.label === x.player); if (l) out[l.i] = x.profile || ''; } catch { /* skip */ }
  }
  return out;
}

function parseRun(text, decks, opts = {}) {
  const o = { ...opts, profiles: profilesIn(text, decks) };
  return splitGames(text).map((lines, k) => ({ game: k + 1, ...parseGame(lines, decks, o), log: readable(lines, decks) }));
}

module.exports = { parseRun, parseGame, splitGames, readable, countMana };
