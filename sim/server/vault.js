// Practice vault (a copy of the live KTL vault) and ante battles: players put slabs in a pot, the winner takes it.
const crypto = require('crypto');
const path = require('path');
const { JsonStore } = require('./store');

const HOUSE = 'House';
const now = () => new Date().toISOString();
const rid = p => p + '-' + crypto.randomBytes(5).toString('hex');
const err = (status, msg) => Object.assign(new Error(msg), { status });

class Vault {
  constructor(dataDir, { apiUrl, pod, forge, store, cards, rnd = Math.random }) {
    this.items = new JsonStore(path.join(dataDir, 'vault.json'), {});
    this.antes = new JsonStore(path.join(dataDir, 'antes.json'), {});
    Object.assign(this, { apiUrl, pod, forge, store, cards, rnd });
    if (forge) forge.onDone = job => this.forgeDone(job);
  }
  save() { this.items.save(); this.antes.save(); }
  item(id) { const i = this.items.data[id]; if (!i) throw err(404, 'No such slab'); return i; }
  listItems() { return Object.values(this.items.data).sort((a, b) => (a.owner || '').localeCompare(b.owner || '') || a.name.localeCompare(b.name)); }
  note(i, msg) { i.history = [{ at: now(), msg }, ...(i.history || [])].slice(0, 30); }

  // ---- practice vault ----
  async copyLive({ reset = false } = {}) {
    const r = await fetch(`${this.apiUrl}/pods/${this.pod}/battles`);
    if (!r.ok) throw err(502, 'KTL site said ' + r.status);
    const live = ((await r.json()).vault || []).filter(v => v.status !== 'won');
    if (reset) {
      if (Object.values(this.antes.data).some(a => ['open', 'locked', 'running', 'reporting'].includes(a.status))) throw err(400, 'Finish or cancel the open ante battles first.');
      this.items.data = {};
    }
    let added = 0, updated = 0;
    for (const v of live) {
      const id = 'live-' + v.id;
      const prev = this.items.data[id];
      const base = { id, liveId: v.id, name: v.name, set: v.set || '', setName: v.setName || '', number: v.number || '', finish: v.finish || '', image: v.image || '', note: v.note || '' };
      if (prev) { Object.assign(prev, base); updated++; }
      else { this.items.data[id] = { ...base, owner: v.ownerName || HOUSE, status: 'available', history: [{ at: now(), msg: `Copied from the live vault (owner ${v.ownerName || HOUSE})` }] }; added++; }
    }
    this.save();
    return { added, updated, total: Object.keys(this.items.data).length };
  }
  addItem(b) {
    if (!b.name) throw err(400, 'Name the card.');
    const i = { id: rid('slab'), name: String(b.name).slice(0, 120), set: b.set || '', number: b.number || '', finish: b.finish || '', image: b.image || '', note: b.note || '', owner: b.owner || HOUSE, status: 'available', history: [] };
    this.note(i, 'Added to the practice vault');
    this.items.data[i.id] = i; this.save();
    return i;
  }
  updateItem(id, b) {
    const i = this.item(id);
    if (i.status === 'in-pot' && b.owner && b.owner !== i.owner) throw err(400, 'That slab is in a pot right now.');
    for (const k of ['name', 'set', 'number', 'finish', 'image', 'note']) if (b[k] != null) i[k] = String(b[k]);
    if (b.owner) { if (b.owner !== i.owner) this.note(i, `Owner changed to ${b.owner} by Tluv`); i.owner = b.owner; }
    this.save(); return i;
  }
  removeItem(id) { const i = this.item(id); if (i.status === 'in-pot') throw err(400, 'That slab is in a pot right now.'); delete this.items.data[id]; this.save(); }

  // ---- ante battles ----
  listAntes() { return Object.values(this.antes.data).sort((a, b) => b.createdAt.localeCompare(a.createdAt)); }
  ante(id) { const a = this.antes.data[id]; if (!a) throw err(404, 'No such battle'); return a; }
  log(a, msg) { a.log = [{ at: now(), msg }, ...(a.log || [])].slice(0, 60); }
  isIn(a, player) { return a.players.some(p => p.player === player); }

  create(user, b) {
    if (!user.player) throw err(400, 'Pick your KTL player name first.');
    const mode = ['table', 'forge', 'house'].includes(b.mode) ? b.mode : 'table';
    const names = mode === 'house' ? [user.player] : [...new Set([user.player, ...(b.players || []).map(String)])].filter(Boolean).slice(0, 6);
    const a = { id: rid('ante'), title: String(b.title || '').slice(0, 80) || (mode === 'house' ? `${user.player} vs the house` : 'Ante battle'), mode, status: 'open',
      players: names.map(p => ({ player: p, deckId: '' })), pot: [], houseItems: [], games: mode === 'forge' ? (b.games === 3 ? 3 : 1) : 1,
      winner: '', claim: null, createdBy: user.player, createdAt: now(), log: [] };
    this.log(a, `${user.player} opened a ${mode === 'table' ? 'table' : mode === 'forge' ? 'Forge AI' : 'house'} ante battle`);
    this.antes.data[a.id] = a; this.save();
    return a;
  }
  act(user, id, action, b = {}) {
    const a = this.ante(id);
    const admin = !!user.admin;
    const me = user.player;
    const open = () => { if (a.status !== 'open') throw err(400, 'The pot is locked.'); };
    const who = () => { const p = b.player && admin ? b.player : me; if (!this.isIn(a, p)) throw err(400, `${p || 'You'} isn't in this battle.`); return p; };
    switch (action) {
      case 'join': {
        open();
        if (a.mode === 'house') throw err(400, 'House battles are one player against the house.');
        if (!me) throw err(400, 'Pick your KTL player name first.');
        if (this.isIn(a, me)) return a;
        if (a.players.length >= 6) throw err(400, 'This battle is full.');
        a.players.push({ player: me, deckId: '' }); this.log(a, `${me} joined`); break;
      }
      case 'leave': {
        open(); const p = who();
        for (const x of a.pot.filter(x => x.player === p)) this.release(x.itemId);
        a.pot = a.pot.filter(x => x.player !== p);
        a.players = a.players.filter(x => x.player !== p); this.log(a, `${p} left and took their slabs back`); break;
      }
      case 'ante': {
        open();
        const i = this.item(b.itemId);
        if (!this.isIn(a, i.owner)) throw err(400, `${i.owner} isn't in this battle.`);
        if (i.owner !== me && !admin) throw err(403, 'You can only ante your own slabs.');
        if (i.status !== 'available') throw err(400, 'That slab is already in a pot.');
        i.status = 'in-pot'; i.inAnte = a.id; this.note(i, `Put in the pot for "${a.title}"`);
        a.pot.push({ itemId: i.id, player: i.owner, name: i.name }); this.log(a, `${i.owner} put ${i.name} in the pot`); break;
      }
      case 'withdraw': {
        open();
        const x = a.pot.find(x => x.itemId === b.itemId);
        if (!x) throw err(404, 'That slab is not in this pot.');
        if (x.player !== me && !admin) throw err(403, 'Only its owner can take it back.');
        this.release(x.itemId); a.pot = a.pot.filter(y => y !== x); this.log(a, `${x.player} took ${x.name} back`); break;
      }
      case 'deck': {
        if (!['open', 'locked'].includes(a.status)) throw err(400, 'Too late to change decks.');
        const p = who();
        const d = this.store.get(b.deckId);
        if (!d) throw err(404, 'No such deck');
        if (!admin && d.player !== p && d.owner !== user.id) throw err(403, 'Play one of your own decks.');
        if (d.status === 'needs-list') throw err(400, 'That deck needs its card list first.');
        a.players.find(x => x.player === p).deckId = d.id; this.log(a, `${p} will play ${d.name}`); break;
      }
      case 'lock': {
        open();
        if (!admin && a.createdBy !== me) throw err(403, 'Only whoever opened the battle (or Tluv) can lock it.');
        if (a.mode !== 'house' && a.players.length < 2) throw err(400, 'Need at least 2 players.');
        if (!a.pot.length) throw err(400, 'The pot is empty.');
        if (a.mode === 'forge' && a.players.some(p => !p.deckId)) throw err(400, 'Every player needs to pick a deck for Forge.');
        if (a.mode === 'house') {
          const pool = Object.values(this.items.data).filter(i => i.owner === HOUSE && i.status === 'available');
          if (!pool.length) throw err(400, 'The house has no slabs to put up.');
          const n = Math.min(pool.length, a.pot.length);
          for (let k = 0; k < n; k++) {
            const pick = pool.splice(Math.floor(this.rnd() * pool.length), 1)[0];
            pick.status = 'in-pot'; pick.inAnte = a.id; this.note(pick, `The house put it up in "${a.title}"`);
            a.houseItems.push({ itemId: pick.id, name: pick.name });
          }
          this.log(a, `The house matched with ${a.houseItems.map(x => x.name).join(', ')}`);
        }
        a.status = 'locked'; this.log(a, 'Pot locked'); break;
      }
      case 'start': {
        if (a.mode !== 'forge') throw err(400, 'Only Forge AI battles start a simulation.');
        if (a.status !== 'locked') throw err(400, 'Lock the pot first.');
        if (!admin && a.createdBy !== me) throw err(403, 'Only whoever opened the battle (or Tluv) can start it.');
        const decks = a.players.map(p => this.store.get(p.deckId));
        if (decks.some(d => !d)) throw err(400, 'A deck is missing.');
        const job = this.forge.start({ decks, games: a.games, timeout: 900, cardInfo: this.cards ? this.cards.map : {}, meta: { anteId: a.id, players: a.players.map(p => p.player) } });
        a.jobId = job.id; a.status = 'running'; this.log(a, `Forge is playing ${a.games === 3 ? 'best of 3' : 'one game'}`); break;
      }
      case 'report': {
        if (a.mode !== 'house') throw err(400, 'Only house battles are reported by the player.');
        if (!['locked', 'reporting'].includes(a.status)) throw err(400, 'Lock the pot first.');
        if (a.players[0].player !== me && !admin) throw err(403, 'Only the player can report.');
        a.claim = b.won ? 'won' : 'lost'; a.status = 'reporting';
        this.log(a, `${a.players[0].player} reports they ${a.claim} against the AI. Waiting for Tluv to confirm.`); break;
      }
      case 'winner': {
        if (!admin) throw err(403, 'Only Tluv can declare the winner.');
        if (!['locked', 'reporting', 'running'].includes(a.status)) throw err(400, 'Lock the pot first.');
        const w = String(b.player || '');
        if (w !== HOUSE && !this.isIn(a, w)) throw err(400, 'Pick one of the players.');
        if (w === HOUSE && a.mode !== 'house') throw err(400, 'The house is only in house battles.');
        this.resolve(a, w, 'Declared by Tluv'); break;
      }
      case 'cancel': {
        if (!admin && !(a.createdBy === me && a.status === 'open')) throw err(403, 'Only Tluv can cancel a locked battle.');
        if (['done', 'cancelled'].includes(a.status)) return a;
        this.refund(a); a.status = 'cancelled'; this.log(a, 'Cancelled. Every slab went back to its owner.'); break;
      }
      default: throw err(400, 'Unknown action');
    }
    this.save();
    return a;
  }
  release(itemId) { const i = this.items.data[itemId]; if (i) { i.status = 'available'; delete i.inAnte; } }
  refund(a) {
    for (const x of [...a.pot, ...a.houseItems]) { const i = this.items.data[x.itemId]; if (i) { this.release(i.id); this.note(i, `Returned from "${a.title}"`); } }
  }
  resolve(a, winner, how) {
    const won = [];
    for (const x of [...a.pot, ...a.houseItems]) {
      const i = this.items.data[x.itemId];
      if (!i) continue;
      const from = i.owner;
      i.owner = winner; this.release(i.id);
      this.note(i, `Won by ${winner} in "${a.title}"${from !== winner ? ` (from ${from})` : ''}`);
      won.push(i.name);
    }
    a.winner = winner; a.status = 'done'; a.finishedAt = now();
    this.log(a, `${winner} wins the pot: ${won.join(', ')}. ${how}.`);
  }
  forgeDone(job) {
    const id = job.meta && job.meta.anteId;
    const a = id && this.antes.data[id];
    if (!a || a.status !== 'running') return;
    const wins = job.meta.players.map((p, i) => ({ p, w: job.results.filter(r => r.winner === i).length }));
    wins.sort((x, y) => y.w - x.w);
    if (!job.results.length || !wins[0].w || (wins[1] && wins[1].w === wins[0].w)) {
      a.status = 'locked'; a.jobId = '';
      this.log(a, job.results.length ? 'Forge ended in a draw. The pot stays locked: start again or let Tluv decide.' : `Forge did not finish (${job.error || job.status}). Start again or let Tluv decide.`);
    } else this.resolve(a, wins[0].p, `Forge AI: ${wins.map(x => `${x.p} ${x.w}`).join(', ')}`);
    this.save();
  }
}
module.exports = { Vault, HOUSE };
