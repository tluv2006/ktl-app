// Tournament-only tracks: leader points and the end-of-week votes.
// Neither touches the yearly league points or the cash shop (those live in catalog.json and PUR# items).
//
//   GET  /pods/{pod}/leader   public: every leader point entry and the totals per player
//   POST /pods/{pod}/leader   admin: { action: 'add', player, points, event?, note? } or { action: 'remove', id }
//   GET  /pods/{pod}/votes    signed in: the categories, what you can vote for, your own votes;
//                             results only once the host reveals them (the admin always sees them)
//   POST /pods/{pod}/votes    { action: 'vote', category, choice } as your linked player, while voting is open
//                             admin: { action: 'state', open?, reveal?, closesAt? }; voting also closes by itself at closesAt
//
// Keys: LEAD#<time>#<id> for ledger entries, VOTESTATE for voting open/reveal, VOTE#<category>#<player> for a ballot.
const crypto = require('crypto');
const { GetCommand, PutCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');

const CATEGORIES = [
  { id: 'art', name: 'Top art', kind: 'deck', hint: 'The commander art you liked most this week.' },
  { id: 'deck-with', name: 'Top deck to play with', kind: 'deck', hint: 'The deck you would most like to pilot.' },
  { id: 'deck-against', name: 'Top deck to play against', kind: 'deck', hint: 'The deck that made for the best games across the table.' },
  { id: 'player', name: 'Top player to play', kind: 'player', hint: 'The person who made games the most fun. You cannot vote for yourself.' }
];
const CAT = Object.fromEntries(CATEGORIES.map(c => [c.id, c]));
// Votes can be changed until the end of Dec 29, 2026 in Alaska (11:59 PM AKST), when the group leaves. The host can move it.
const DEFAULT_CLOSE = '2026-12-30T08:59:59Z';
const rid = () => crypto.randomBytes(6).toString('hex');
const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 40);

module.exports = function tournament({ db, T, q, res, pk, claims = {}, isAdmin, sub, body, PLAYERS, DECKS }) {
  const myPlayer = async () => (sub ? ((await db.send(new GetCommand({ TableName: T, Key: { pk, sk: 'USER#' + sub } }))).Item || {}).player || '' : '');

  async function leaderState() {
    const entries = (await q(pk, 'LEAD#')).sort((a, b) => (a.at < b.at ? -1 : 1));
    const totals = Object.fromEntries(PLAYERS.map(p => [p, 0]));
    for (const e of entries) totals[e.player] = (totals[e.player] || 0) + e.points;
    const players = Object.keys(totals);
    return { players, totals, entries: entries.map(({ id, player, points, event, note, at, byName }) => ({ id, player, points, event: event || '', note: note || '', at, byName: byName || '' })) };
  }

  async function voteChoices() {
    // Built-in decks plus Discord forum decks, matched the same way as the Decks page (src/data/useDecks.js).
    const rows = await q(pk, 'DECK#');
    const art = Object.fromEntries(rows.map(d => [d.moxId, d.art || '']));
    const known = new Set(DECKS.map(d => d.id));
    const decks = DECKS.map(d => ({ ...d, art: art[d.id] || '' })).concat(rows.filter(d => !d.hidden && !known.has(d.moxId))
      .map(d => ({ id: d.moxId, name: d.name || d.commander, commander: d.commander || '', art: d.art || '', player: d.player || '' })));
    return { players: PLAYERS, decks };
  }

  async function voteState() {
    const [st, ballots] = await Promise.all([db.send(new GetCommand({ TableName: T, Key: { pk, sk: 'VOTESTATE' } })).then(r => r.Item || {}), q(pk, 'VOTE#')]);
    return { open: !!st.open, reveal: !!st.reveal, closesAt: st.closesAt || DEFAULT_CLOSE, ballots };
  }
  const tally = (ballots) => {
    const out = Object.fromEntries(CATEGORIES.map(c => [c.id, {}]));
    for (const b of ballots) if (out[b.category]) out[b.category][b.choice] = (out[b.category][b.choice] || 0) + 1;
    return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Object.entries(v).map(([choice, votes]) => ({ choice, votes })).sort((a, b) => b.votes - a.votes || (a.choice < b.choice ? -1 : 1))]));
  };

  return {
    async getLeader() { return res(200, await leaderState()); },

    async postLeader() {
      if (!isAdmin) return res(403, { error: 'admin only' });
      if (body.action === 'add') {
        const player = cleanName(body.player);
        const points = Number(body.points);
        if (!player) return res(400, { error: 'player required' });
        if (!Number.isInteger(points) || points === 0 || Math.abs(points) > 100) return res(400, { error: 'points must be a whole number from -100 to 100, not 0' });
        const at = new Date().toISOString();
        const id = rid();
        const item = { pk, sk: `LEAD#${at}#${id}`, id, player, points, event: String(body.event || '').slice(0, 80), note: String(body.note || '').slice(0, 120), at, by: sub || '', byName: String(claims.name || claims.preferred_username || '').slice(0, 40) };
        await db.send(new PutCommand({ TableName: T, Item: item }));
        return res(201, await leaderState());
      }
      if (body.action === 'remove') {
        const entry = (await q(pk, 'LEAD#')).find(e => e.id === String(body.id || ''));
        if (!entry) return res(404, { error: 'unknown entry' });
        await db.send(new DeleteCommand({ TableName: T, Key: { pk, sk: entry.sk } }));
        return res(200, await leaderState());
      }
      return res(400, { error: 'unknown action' });
    },

    async getVotes() {
      if (!sub) return res(401, { error: 'sign in first' });
      const [s, choices, me] = await Promise.all([voteState(), voteChoices(), myPlayer()]);
      const mine = Object.fromEntries(s.ballots.filter(b => b.voter === me && me).map(b => [b.category, b.choice]));
      const voters = new Set(s.ballots.map(b => b.voter)).size;
      return res(200, { open: s.open && Date.now() <= Date.parse(s.closesAt), closesAt: s.closesAt, reveal: s.reveal, categories: CATEGORIES, choices, me: { player: me, isAdmin }, mine, voters, results: s.reveal || isAdmin ? tally(s.ballots) : null });
    },

    async postVotes() {
      if (!sub) return res(401, { error: 'sign in first' });
      if (body.action === 'state') {
        if (!isAdmin) return res(403, { error: 'admin only' });
        const cur = await voteState();
        if (body.closesAt !== undefined && Number.isNaN(Date.parse(body.closesAt))) return res(400, { error: 'closesAt must be a date and time' });
        const next = { open: typeof body.open === 'boolean' ? body.open : cur.open, reveal: typeof body.reveal === 'boolean' ? body.reveal : cur.reveal, closesAt: body.closesAt !== undefined ? new Date(body.closesAt).toISOString() : cur.closesAt };
        await db.send(new PutCommand({ TableName: T, Item: { pk, sk: 'VOTESTATE', ...next, by: sub, at: new Date().toISOString() } }));
        return res(200, next);
      }
      if (body.action === 'vote') {
        const cat = CAT[body.category];
        if (!cat) return res(400, { error: 'unknown category' });
        const me = await myPlayer();
        if (!me) return res(403, { error: 'Your account is not linked to a player yet. Ask the host.' });
        const s = await voteState();
        if (!s.open || Date.now() > Date.parse(s.closesAt)) return res(409, { error: 'Voting is closed' });
        const choice = String(body.choice || '');
        if (cat.kind === 'player') {
          if (!PLAYERS.includes(choice)) return res(400, { error: 'Pick a player on the roster' });
          if (choice === me) return res(400, { error: 'You cannot vote for yourself' });
        } else {
          const { decks } = await voteChoices();
          if (!decks.some(d => d.id === choice)) return res(400, { error: 'Pick a deck from the list' });
        }
        await db.send(new PutCommand({ TableName: T, Item: { pk, sk: `VOTE#${cat.id}#${me}`, category: cat.id, voter: me, choice, at: new Date().toISOString() } }));
        return res(200, { category: cat.id, choice });
      }
      return res(400, { error: 'unknown action' });
    }
  };
};
module.exports.CATEGORIES = CATEGORIES;
