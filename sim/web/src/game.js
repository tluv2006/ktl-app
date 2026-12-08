// Goldfish game state: one player, Commander rules of thumb, everything manual.
export const ZONES = ['library', 'hand', 'battlefield', 'graveyard', 'exile', 'command'];

export function shuffle(a, rnd = Math.random) {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; }
  return b;
}

let seq = 0;
const uid = () => 'c' + (++seq).toString(36);

export function info(state, card) { return card.token ? card.data : state.info[card.key] || { name: card.name, type_line: '', cmc: 0 }; }
export function face(state, card) {
  const c = info(state, card);
  const f = c.faces && c.faces.length ? c.faces[card.face % c.faces.length] : null;
  const img = card.faceDown ? null : (f && f.img) || c.img;
  return { name: card.faceDown ? 'Face-down card' : (f ? f.name : c.name), type: card.faceDown ? 'Creature' : (f ? f.type_line : c.type_line) || '', img, data: c };
}
export function kind(state, card) {
  const t = face(state, card).type;
  if (/Land/.test(t) && !/Creature/.test(t)) return 'land';
  if (/Creature/.test(t)) return 'creature';
  return 'other';
}

function log(s, msg) { return [{ t: s.turn, msg }, ...s.log].slice(0, 200); }

export function newGame(deck, cardInfo, opts = {}) {
  const cards = {};
  const order = Object.fromEntries(ZONES.map(z => [z, []]));
  for (const c of deck.commanders) {
    const id = uid();
    cards[id] = { uid: id, name: c.name, key: c.name.toLowerCase(), zone: 'command', tapped: false, counters: 0, face: 0, commander: true };
    order.command.push(id);
  }
  const lib = [];
  for (const c of deck.main) for (let i = 0; i < c.qty; i++) {
    const id = uid();
    cards[id] = { uid: id, name: c.name, key: c.name.toLowerCase(), zone: 'library', tapped: false, counters: 0, face: 0 };
    lib.push(id);
  }
  order.library = shuffle(lib, opts.rnd);
  let s = { deckName: deck.name, info: cardInfo, cards, order, life: 40, poison: 0, turn: 0, tax: {}, mulligans: 0, pendingBottom: 0, log: [], drawOnFirst: !!opts.drawOnFirst, freeMull: opts.freeMull !== false, history: [] };
  s = drawN(s, 7);
  s.log = [{ t: 0, msg: `Opening hand for ${deck.name}` }];
  return s;
}

function moveRaw(s, id, to, pos = 'top') {
  const c = s.cards[id];
  if (!c) return s;
  const from = c.zone;
  const order = { ...s.order, [from]: s.order[from].filter(x => x !== id) };
  // Tokens stop existing when they leave the battlefield
  if (c.token && to !== 'battlefield') {
    const cards = { ...s.cards }; delete cards[id];
    return { ...s, cards, order };
  }
  const list = order[to].slice();
  if (to === 'library') (pos === 'bottom' ? list.push(id) : list.unshift(id));
  else list.push(id);
  order[to] = list;
  const keep = to === 'battlefield' && from === 'battlefield';
  return { ...s, order, cards: { ...s.cards, [id]: { ...c, zone: to, tapped: keep ? c.tapped : false, counters: keep ? c.counters : 0, faceDown: to === 'battlefield' || to === 'exile' ? c.faceDown : false } } };
}

function drawN(s, n) {
  let out = s;
  for (let i = 0; i < n && out.order.library.length; i++) {
    const id = out.order.library[0];
    out = moveRaw(out, id, 'hand');
    // hand keeps draw order left to right
    out.order.hand = [...out.order.hand.filter(x => x !== id), id];
  }
  return out;
}

const UNDOABLE = 60;
function withHistory(prev, next) {
  if (next === prev) return prev;
  const { history, ...snap } = prev;
  return { ...next, history: [snap, ...prev.history].slice(0, UNDOABLE) };
}

export function reducer(s, a) {
  if (a.type === 'load') return a.state;
  if (!s) return s;
  if (a.type === 'undo') {
    if (!s.history.length) return s;
    const [last, ...rest] = s.history;
    return { ...last, history: rest };
  }
  const n = step(s, a);
  return withHistory(s, n);
}

function nameOf(s, id) { const c = s.cards[id]; return c ? face(s, c).name : 'a card'; }

function step(s, a) {
  switch (a.type) {
    case 'draw': {
      const n = Math.max(1, a.n || 1);
      if (!s.order.library.length) return { ...s, log: log(s, 'Tried to draw from an empty library') };
      return { ...drawN(s, n), log: log(s, `Drew ${n} card${n > 1 ? 's' : ''}`) };
    }
    case 'move': {
      const c = s.cards[a.id];
      if (!c) return s;
      let out = moveRaw(s, a.id, a.to, a.pos);
      if (a.index != null && a.to !== 'library') {
        const list = out.order[a.to].filter(x => x !== a.id);
        list.splice(Math.max(0, Math.min(a.index, list.length)), 0, a.id);
        out = { ...out, order: { ...out.order, [a.to]: list } };
      }
      if (c.zone === 'command' && a.to === 'battlefield' && c.commander) {
        const tax = (s.tax[a.id] || 0);
        out = { ...out, tax: { ...s.tax, [a.id]: tax + 2 } };
        return { ...out, log: log(s, `Cast ${nameOf(s, a.id)} from the command zone (tax was {${tax}})`) };
      }
      if (c.zone === a.to && a.to !== 'library') return out;
      const where = a.to === 'library' ? `the ${a.pos === 'bottom' ? 'bottom' : 'top'} of the library` : a.to;
      return { ...out, log: log(s, `${nameOf(s, a.id)}: ${c.zone} → ${where}`) };
    }
    case 'tap': {
      const c = s.cards[a.id];
      if (!c || c.zone !== 'battlefield') return s;
      return { ...s, cards: { ...s.cards, [a.id]: { ...c, tapped: a.tapped == null ? !c.tapped : a.tapped } } };
    }
    case 'untapAll': {
      const cards = { ...s.cards };
      for (const id of s.order.battlefield) cards[id] = { ...cards[id], tapped: false };
      return { ...s, cards, log: log(s, 'Untapped everything') };
    }
    case 'nextTurn': {
      const cards = { ...s.cards };
      for (const id of s.order.battlefield) cards[id] = { ...cards[id], tapped: false };
      let out = { ...s, cards, turn: s.turn + 1 };
      const draw = out.turn > 1 || s.drawOnFirst;
      if (draw) out = drawN(out, 1);
      return { ...out, log: log(out, `Turn ${out.turn}: untap${draw ? ', draw' : ' (no draw on turn 1)'}`) };
    }
    case 'shuffle':
      return { ...s, order: { ...s.order, library: shuffle(s.order.library) }, log: log(s, 'Shuffled the library') };
    case 'mulligan': {
      let out = s;
      for (const id of s.order.hand) out = moveRaw(out, id, 'library');
      out = { ...out, order: { ...out.order, library: shuffle(out.order.library) } };
      out = drawN(out, 7);
      const m = s.mulligans + 1;
      const bottom = Math.max(0, m - (s.freeMull ? 1 : 0));
      return { ...out, mulligans: m, pendingBottom: bottom, log: log(s, `Mulligan ${m}${bottom ? `: put ${bottom} on the bottom` : ' (free)'}`) };
    }
    case 'bottomFromHand': {
      let out = s;
      for (const id of a.ids) out = moveRaw(out, id, 'library', 'bottom');
      return { ...out, pendingBottom: 0, log: log(s, `Put ${a.ids.length} on the bottom`) };
    }
    case 'counter': {
      const c = s.cards[a.id];
      return c ? { ...s, cards: { ...s.cards, [a.id]: { ...c, counters: Math.max(-99, c.counters + a.delta) } } } : s;
    }
    case 'flip': {
      const c = s.cards[a.id];
      return c ? { ...s, cards: { ...s.cards, [a.id]: { ...c, face: c.face + 1 } }, log: log(s, `Transformed ${nameOf(s, a.id)}`) } : s;
    }
    case 'faceDown': {
      const c = s.cards[a.id];
      return c ? { ...s, cards: { ...s.cards, [a.id]: { ...c, faceDown: !c.faceDown } } } : s;
    }
    case 'token': {
      const out = { ...s, cards: { ...s.cards }, order: { ...s.order, battlefield: [...s.order.battlefield] } };
      for (let i = 0; i < (a.n || 1); i++) {
        const id = uid();
        out.cards[id] = { uid: id, name: a.card.name, key: a.card.name.toLowerCase(), zone: 'battlefield', tapped: false, counters: 0, face: 0, token: true, data: a.card };
        out.order.battlefield.push(id);
      }
      return { ...out, log: log(s, `Created ${a.n || 1} ${a.card.name} token${(a.n || 1) > 1 ? 's' : ''}`) };
    }
    case 'clone': {
      const c = s.cards[a.id];
      if (!c) return s;
      const data = info(s, c);
      return step(s, { type: 'token', card: { ...data, token: true }, n: 1 });
    }
    case 'life': return { ...s, life: s.life + a.delta };
    case 'poison': return { ...s, poison: Math.max(0, s.poison + a.delta) };
    case 'mill': {
      let out = s; let n = 0;
      for (let i = 0; i < a.n && out.order.library.length; i++) { out = moveRaw(out, out.order.library[0], 'graveyard'); n++; }
      return { ...out, log: log(s, `Milled ${n}`) };
    }
    // Scry / look at the top: a.top = ids in new top order, a.bottom = ids for the bottom, a.grave = ids to graveyard
    case 'arrangeTop': {
      const touched = new Set([...a.top, ...a.bottom, ...(a.grave || [])]);
      const rest = s.order.library.filter(x => !touched.has(x));
      let out = { ...s, order: { ...s.order, library: [...a.top, ...rest, ...a.bottom] } };
      for (const id of a.grave || []) out = moveRaw(out, id, 'graveyard');
      return { ...out, log: log(s, `${a.label || 'Scry'} ${touched.size}: ${a.top.length} top, ${a.bottom.length} bottom${a.grave && a.grave.length ? `, ${a.grave.length} to graveyard` : ''}`) };
    }
    case 'setLife': return { ...s, life: a.value };
    case 'note': return { ...s, log: log(s, a.msg) };
    default: return s;
  }
}

// Monte Carlo opening-hand odds for a deck (commanders excluded).
export function handOdds(deck, cardInfo, runs = 4000) {
  const lib = [];
  for (const c of deck.main) for (let i = 0; i < c.qty; i++) lib.push(cardInfo[c.name.toLowerCase()] || { type_line: '', cmc: 0 });
  const isLand = c => /Land/.test(c.type_line || '') && !/Creature/.test(c.type_line || '');
  const dist = Array(8).fill(0);
  let cheap = 0, t3 = 0;
  for (let r = 0; r < runs; r++) {
    const d = shuffle(lib);
    const hand = d.slice(0, 7);
    const lands = hand.filter(isLand).length;
    dist[lands]++;
    if (hand.some(c => !isLand(c) && (c.cmc || 0) <= 2)) cheap++;
    // three lands by your third land drop, on the draw (7 + 3 cards seen)
    if (d.slice(0, 10).filter(isLand).length >= 3) t3++;
  }
  const curve = {};
  for (const c of lib) if (!isLand(c)) { const k = Math.min(7, Math.round(c.cmc || 0)); curve[k] = (curve[k] || 0) + 1; }
  return {
    lands: lib.filter(isLand).length, size: lib.length,
    dist: dist.map(x => x / runs),
    keepable: (dist[2] + dist[3] + dist[4]) / runs,
    cheapPlay: cheap / runs, threeLandsByT3: t3 / runs,
    curve
  };
}
