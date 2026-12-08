// Slab vault and slab battles.
//
//   GET  /pods/{pod}/battles   public: every battle (newest first) and the vault
//   POST /pods/{pod}/battles   { action, ... } see ACTIONS below
//   POST /pods/{pod}/vault     admin: { action: 'add' | 'update' | 'remove' | 'hold' | 'release', ... }
//
// Vault slabs are 'available' (in the random draw), 'held' (kept out of the draw by the host) or 'won'.
//
// A battle runs open (sign-ups) -> voting -> done. A battle started from Discord with /battle start is
// 'locked': its players are fixed and the host picks the winner (no sign-ups or votes).
// Only the winner (matched by linked player or Discord account) reveals the slab; the host can as a fallback. When every entrant has voted, the most votes
// wins; a tie is settled by a random draw. The admin can pick the winner at any point. The winner
// gets one slab drawn at random from the vault, and that slab leaves the vault.
const crypto = require('crypto');
const { GetCommand, PutCommand, UpdateCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');

const UA = 'KTLApp/1.0 (+https://ktl.gridconnectllc.com)';
const rid = () => crypto.randomBytes(6).toString('hex');
const pick = (arr) => arr[crypto.randomInt(arr.length)];

async function scryfall({ name, set, number }) {
  const url = set && number
    ? `https://api.scryfall.com/cards/${encodeURIComponent(set.toLowerCase())}/${encodeURIComponent(number)}`
    : `https://api.scryfall.com/cards/named?fuzzy=${encodeURIComponent(name)}${set ? '&set=' + encodeURIComponent(set.toLowerCase()) : ''}`;
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!r.ok) return null;
  const c = await r.json();
  const faces = c.image_uris ? [c] : (c.card_faces || []);
  return {
    name: c.name, set: (c.set || '').toUpperCase(), setName: c.set_name || '', number: c.collector_number || '',
    image: faces[0] && faces[0].image_uris ? faces[0].image_uris.large : '',
    imageBack: faces[1] && faces[1].image_uris ? faces[1].image_uris.large : '',
    scryfall: c.scryfall_uri || ''
  };
}

module.exports = function battles({ db, T, q, res, pk, claims, isAdmin, sub, body, PLAYERS, myDiscordId = '', announce = async () => {} }) {
  const myPlayer = async () => ((await db.send(new GetCommand({ TableName: T, Key: { pk, sk: 'USER#' + sub } }))).Item || {}).player || '';
  const getBattle = async (id) => (await db.send(new GetCommand({ TableName: T, Key: { pk, sk: 'BATTLE#' + id } }))).Item;

  // Draw a random available slab and mark it won. Retries if two finishes race for the same slab.
  async function awardSlab(battle, winner) {
    for (let i = 0; i < 4; i++) {
      const free = (await q(pk, 'VAULT#')).filter(v => v.status === 'available');
      if (!free.length) return null;
      const v = pick(free);
      try {
        await db.send(new UpdateCommand({ TableName: T, Key: { pk, sk: v.sk }, ConditionExpression: '#s = :a',
          UpdateExpression: 'SET #s = :w, awardedTo = :p, battleId = :b, awardedAt = :t',
          ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':a': 'available', ':w': 'won', ':p': winner, ':b': battle.id, ':t': new Date().toISOString() } }));
        return { slabId: v.id, name: v.name, set: v.set, setName: v.setName, number: v.number, finish: v.finish || '', image: v.image, imageBack: v.imageBack || '' };
      } catch (e) { if (e.name !== 'ConditionalCheckFailedException') throw e; }
    }
    return null;
  }
  async function returnSlab(battle) {
    if (!battle.prize) return;
    const was = (await db.send(new GetCommand({ TableName: T, Key: { pk, sk: 'VAULT#' + battle.prize.slabId } }))).Item;
    await db.send(new UpdateCommand({ TableName: T, Key: { pk, sk: 'VAULT#' + battle.prize.slabId },
      UpdateExpression: 'SET #s = :a REMOVE awardedTo, battleId, awardedAt, heldBefore', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':a': 'available' } })).catch(() => {});
    if (was && was.heldBefore) await db.send(new UpdateCommand({ TableName: T, Key: { pk, sk: 'VAULT#' + battle.prize.slabId }, UpdateExpression: 'SET #s = :h', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':h': 'held' } })).catch(() => {});
  }
  async function finish(battle, winner, decidedBy) {
    const prize = battle.prize || await awardSlab(battle, winner);
    if (battle.prize && battle.prize.slabId && battle.winner !== winner) {
      await db.send(new UpdateCommand({ TableName: T, Key: { pk, sk: 'VAULT#' + battle.prize.slabId }, UpdateExpression: 'SET awardedTo = :p', ExpressionAttributeValues: { ':p': winner } })).catch(() => {});
    }
    const changed = battle.winner && battle.winner !== winner;
    const done = { ...battle, status: 'done', winner, winnerDiscordId: await discordIdFor(battle, winner), decidedBy, prize: prize || null, finishedAt: new Date().toISOString(), ...(changed ? { revealedAt: '', revealedBy: '' } : {}) };
    await db.send(new PutCommand({ TableName: T, Item: done }));
    await announce({ kind: 'winner', battle: done }).catch(() => {});
    return done;
  }
  const locked = (b) => b.status === 'locked';
  const LOCKED = 'This battle was locked in from Discord. The host picks the winner.';
  // Discord ID for a player: from the battle's own line-up, else from whoever is linked to that player.
  async function discordIdFor(b, player) {
    const e = (b.entrants || {})[player];
    if (e && e.discordId) return e.discordId;
    const u = (await q(pk, 'USER#')).find(x => x.player === player);
    return (u && u.discordId) || '';
  }
  const tally = (b) => { const t = {}; for (const v of Object.values(b.votes || {})) t[v] = (t[v] || 0) + 1; return t; };

  const ACTIONS = {
    async create() {
      if (!isAdmin) return res(403, { error: 'admin only' });
      const max = Math.min(8, Math.max(2, parseInt(body.maxPlayers, 10) || 4));
      const id = rid();
      const b = { pk, sk: 'BATTLE#' + id, id, title: String(body.title || 'Slab battle').slice(0, 80), when: String(body.when || '').slice(0, 40),
        maxPlayers: max, status: 'open', entrants: {}, votes: {}, winner: '', prize: null, createdAt: new Date().toISOString() };
      await db.send(new PutCommand({ TableName: T, Item: b }));
      return res(201, b);
    },
    async join(b) {
      const player = isAdmin && body.player ? body.player : await myPlayer();
      if (!player) return res(403, { error: 'Your account is not linked to a player yet. Ask the host.' });
      if (!PLAYERS.includes(player)) return res(400, { error: 'unknown player' });
      if (locked(b)) return res(409, { error: LOCKED });
      if (b.status !== 'open') return res(409, { error: 'Sign-ups are closed for this battle' });
      if ((b.entrants || {})[player]) return res(200, b);
      if (Object.keys(b.entrants || {}).length >= b.maxPlayers) return res(409, { error: 'This battle is full' });
      await db.send(new UpdateCommand({ TableName: T, Key: { pk, sk: b.sk }, UpdateExpression: 'SET entrants.#p = :e', ConditionExpression: '#s = :o',
        ExpressionAttributeNames: { '#p': player, '#s': 'status' }, ExpressionAttributeValues: { ':e': { sub: isAdmin && body.player ? '' : sub, at: new Date().toISOString() }, ':o': 'open' } }));
      return res(200, { joined: player });
    },
    async leave(b) {
      const player = isAdmin && body.player ? body.player : await myPlayer();
      if (locked(b)) return res(409, { error: LOCKED });
      if (b.status !== 'open' && !isAdmin) return res(409, { error: 'Sign-ups are closed' });
      await db.send(new UpdateCommand({ TableName: T, Key: { pk, sk: b.sk }, UpdateExpression: 'REMOVE entrants.#p, votes.#p', ExpressionAttributeNames: { '#p': player } }));
      return res(200, { left: player });
    },
    async 'start-voting'(b) {
      const me = await myPlayer();
      if (locked(b)) return res(409, { error: LOCKED });
      if (!isAdmin && !(b.entrants || {})[me]) return res(403, { error: 'Only players in this battle can call the vote' });
      if (b.status !== 'open') return res(409, { error: 'Voting already started' });
      if (Object.keys(b.entrants || {}).length < 2) return res(409, { error: 'A battle needs at least 2 players' });
      await db.send(new UpdateCommand({ TableName: T, Key: { pk, sk: b.sk }, UpdateExpression: 'SET #s = :v, votingAt = :t', ConditionExpression: '#s = :o',
        ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':v': 'voting', ':o': 'open', ':t': new Date().toISOString() } }));
      return res(200, { status: 'voting' });
    },
    async vote(b) {
      if (locked(b)) return res(409, { error: LOCKED });
      const me = await myPlayer();
      if (!(b.entrants || {})[me]) return res(403, { error: 'Only players in this battle can vote' });
      if (b.status !== 'voting') return res(409, { error: 'Voting is not open' });
      if (!(b.entrants || {})[body.for]) return res(400, { error: 'Vote for someone in this battle' });
      await db.send(new UpdateCommand({ TableName: T, Key: { pk, sk: b.sk }, UpdateExpression: 'SET votes.#p = :f', ConditionExpression: '#s = :v',
        ExpressionAttributeNames: { '#p': me, '#s': 'status' }, ExpressionAttributeValues: { ':f': body.for, ':v': 'voting' } }));
      const now = await getBattle(b.id);
      const voters = Object.keys(now.votes || {}).filter(p => now.entrants[p]);
      if (now.status === 'voting' && voters.length >= Object.keys(now.entrants).length) {
        const t = tally(now); const top = Math.max(...Object.values(t)); const leaders = Object.keys(t).filter(p => t[p] === top);
        try {
          await db.send(new UpdateCommand({ TableName: T, Key: { pk, sk: now.sk }, UpdateExpression: 'SET #s = :c', ConditionExpression: '#s = :v',
            ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':c': 'closing', ':v': 'voting' } }));
        } catch (e) { if (e.name === 'ConditionalCheckFailedException') return res(200, { voted: body.for }); throw e; }
        const done = await finish({ ...now, status: 'closing' }, pick(leaders), leaders.length > 1 ? 'tie-draw' : 'vote');
        return res(200, { voted: body.for, finished: true, winner: done.winner, prize: done.prize });
      }
      return res(200, { voted: body.for });
    },
    async 'set-winner'(b) {
      if (!isAdmin) return res(403, { error: 'admin only' });
      const inBattle = Object.keys(b.entrants || {});
      if (inBattle.length ? !inBattle.includes(body.player) : !PLAYERS.includes(body.player)) return res(400, { error: 'Pick someone in this battle' });
      const done = await finish(b, body.player, 'admin');
      return res(200, { winner: done.winner, prize: done.prize });
    },
    // Only the winner cracks the vault (the host can do it for them as a fallback). Marks the reveal as seen by everyone.
    async reveal(b) {
      if (b.status !== 'done' || !b.prize) return res(409, { error: 'Nothing to reveal yet' });
      const me = await myPlayer();
      const isWinner = me === b.winner || (!!myDiscordId && myDiscordId === b.winnerDiscordId);
      if (!isWinner && !isAdmin) return res(403, { error: `Only ${b.winner} can reveal this slab` });
      if (!b.revealedAt) {
        await db.send(new UpdateCommand({ TableName: T, Key: { pk, sk: b.sk }, UpdateExpression: 'SET revealedAt = :t, revealedBy = :p',
          ExpressionAttributeValues: { ':t': new Date().toISOString(), ':p': isWinner ? b.winner : 'host' } }));
        await announce({ kind: 'revealed', battle: b }).catch(() => {});
      }
      return res(200, { revealed: true });
    },
    // Host swaps the drawn slab for a chosen one (available or held) before the winner reveals it.
    async 'swap-prize'(b) {
      if (!isAdmin) return res(403, { error: 'admin only' });
      if (b.status !== 'done') return res(409, { error: 'Pick a winner first' });
      if (b.revealedAt) return res(409, { error: 'Already revealed; the slab can no longer be swapped' });
      const v = (await db.send(new GetCommand({ TableName: T, Key: { pk, sk: 'VAULT#' + String(body.slabId || '') } }))).Item;
      if (!v || (v.status !== 'available' && v.status !== 'held')) return res(409, { error: 'That slab is not in the vault' });
      if (b.prize && b.prize.slabId === v.id) return res(200, { prize: b.prize });
      await returnSlab(b);
      await db.send(new UpdateCommand({ TableName: T, Key: { pk, sk: v.sk }, UpdateExpression: 'SET #s = :w, awardedTo = :p, battleId = :b, awardedAt = :t, heldBefore = :h',
        ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':w': 'won', ':p': b.winner, ':b': b.id, ':t': new Date().toISOString(), ':h': v.status === 'held' } }));
      const prize = { slabId: v.id, name: v.name, set: v.set, setName: v.setName, number: v.number, finish: v.finish || '', image: v.image, imageBack: v.imageBack || '' };
      await db.send(new UpdateCommand({ TableName: T, Key: { pk, sk: b.sk }, UpdateExpression: 'SET prize = :p, prizeSwapped = :y', ExpressionAttributeValues: { ':p': prize, ':y': true } }));
      return res(200, { prize });
    },
    async award(b) {
      if (!isAdmin) return res(403, { error: 'admin only' });
      if (b.status !== 'done' || b.prize) return res(409, { error: 'Nothing to award' });
      const prize = await awardSlab(b, b.winner);
      if (!prize) return res(409, { error: 'The vault is empty' });
      await db.send(new UpdateCommand({ TableName: T, Key: { pk, sk: b.sk }, UpdateExpression: 'SET prize = :p', ExpressionAttributeValues: { ':p': prize } }));
      return res(200, { prize });
    },
    async reopen(b) {
      if (!isAdmin) return res(403, { error: 'admin only' });
      await returnSlab(b);
      const status = b.source === 'discord' ? 'locked' : 'open';
      await db.send(new PutCommand({ TableName: T, Item: { ...b, status, votes: {}, winner: '', winnerDiscordId: '', decidedBy: '', prize: null, revealedAt: '', revealedBy: '' } }));
      return res(200, { status });
    },
    async delete(b) {
      if (!isAdmin) return res(403, { error: 'admin only' });
      await returnSlab(b);
      await db.send(new DeleteCommand({ TableName: T, Key: { pk, sk: b.sk } }));
      return res(200, { deleted: b.id });
    }
  };

  return {
    async list() {
      const [bs, vault] = await Promise.all([q(pk, 'BATTLE#'), q(pk, 'VAULT#')]);
      const battles = bs.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).map(b => {
        const out = { id: b.id, title: b.title, when: b.when, maxPlayers: b.maxPlayers, status: b.status === 'closing' ? 'voting' : b.status,
          entrants: Object.keys(b.entrants || {}), voted: Object.keys(b.votes || {}), winner: b.winner || '', decidedBy: b.decidedBy || '', prize: b.prize || null, createdAt: b.createdAt, revealed: !!b.revealedAt, revealedBy: b.revealedBy || '',
          source: b.source || 'site', winnerDiscordId: b.winnerDiscordId || '', entrantIds: Object.fromEntries(Object.entries(b.entrants || {}).map(([k, v]) => [k, (v && v.discordId) || ''])) };
        if (b.status === 'done') out.tally = tally(b); // how people voted stays private until the battle is over
        return out;
      });
      return res(200, { battles, vault: vault.map(v => ({ id: v.id, name: v.name, set: v.set, setName: v.setName, number: v.number, finish: v.finish || '', note: v.note || '', image: v.image, imageBack: v.imageBack || '', status: v.status, awardedTo: v.awardedTo || '', ownerName: v.ownerName || '', addedAt: v.addedAt || '' })) });
    },
    async act() {
      if (body.action === 'create') return ACTIONS.create();
      const fn = ACTIONS[body.action];
      if (!fn) return res(400, { error: 'unknown action' });
      const b = await getBattle(String(body.battleId || ''));
      if (!b) return res(404, { error: 'unknown battle' });
      return fn(b);
    },
    async vault() {
      if (!isAdmin) return res(403, { error: 'admin only' });
      if (body.action === 'add') {
        const card = await scryfall({ name: String(body.name || ''), set: String(body.set || ''), number: String(body.number || '') });
        if (!card) return res(404, { error: 'Scryfall could not find that card. Check the name, set code and number.' });
        const id = rid();
        const v = { pk, sk: 'VAULT#' + id, id, ...card, finish: String(body.finish || '').slice(0, 40), note: String(body.note || '').slice(0, 120), status: 'available', addedAt: new Date().toISOString() };
        await db.send(new PutCommand({ TableName: T, Item: v }));
        return res(201, v);
      }
      const key = { pk, sk: 'VAULT#' + String(body.id || '') };
      const v = (await db.send(new GetCommand({ TableName: T, Key: key }))).Item;
      if (!v) return res(404, { error: 'unknown slab' });
      if (body.action === 'hold' || body.action === 'release') {
        if (v.status === 'won') return res(409, { error: 'That slab was already won' });
        const st = body.action === 'hold' ? 'held' : 'available';
        await db.send(new UpdateCommand({ TableName: T, Key: key, UpdateExpression: 'SET #s = :s', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':s': st } }));
        return res(200, { id: v.id, status: st });
      }
      if (body.action === 'remove') {
        if (v.status === 'won') return res(409, { error: 'That slab was already won' });
        await db.send(new DeleteCommand({ TableName: T, Key: key }));
        return res(200, { removed: v.id });
      }
      if (body.action === 'update') {
        const next = { ...v, finish: body.finish !== undefined ? String(body.finish).slice(0, 40) : v.finish, note: body.note !== undefined ? String(body.note).slice(0, 120) : v.note };
        await db.send(new PutCommand({ TableName: T, Item: next }));
        return res(200, next);
      }
      return res(400, { error: 'unknown action' });
    }
  };
};
module.exports.scryfall = scryfall;
