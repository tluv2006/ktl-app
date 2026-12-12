// Player vaults and trades. Shared by the API Lambda (site) and the Discord bot.
//
// Everything lives in its own DynamoDB table (VAULT_TABLE), separate from the league table.
// A player is their Discord user ID; callers only ever pass the signed-in player's own ID as `me`.
//
//   pk USER#<discordId>  sk CARD#<scryfallId>#<finish>   one row per printing + finish, with qty
//        gsi1pk 'TRADE', gsi1sk '<listedAt>#<discordId>#<cardId>'  set only while the card is up for trade
//        (a sparse index: the Up for Trades board reads it and nothing else)
//   pk USER#<discordId>  sk DAY#<yyyy-mm-dd>               daily counters (cards added, trade requests)
//   pk TRADES            sk T#<tradeId>                    trade requests and their history
//
// Trade flow: requested -> accepted | declined | cancelled | expired (7 days) ; accepted -> completed | cancelled.
// Completed = both sides pressed "Mark done": cards move between vaults and points settle as two shop
// records (payer +cost, receiver -cost). Cash offers are only recorded; players settle cash themselves.
const { QueryCommand, GetCommand, PutCommand, UpdateCommand, DeleteCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
const crypto = require('crypto');
const catalog = require('./catalog.json');

const UA = 'KTLBot/1.0 (+https://ktl.gridconnectllc.com)';
const FINISHES = ['nonfoil', 'foil', 'etched'];
const FINISH_LABEL = { nonfoil: 'Nonfoil', foil: 'Foil', etched: 'Etched foil' };
const LIMITS = { addsPerDay: 3000, requestsPerDay: 10, noteChars: 300, maxQty: 999, maxPoints: 1000, maxCash: 10000, expireDays: 7, chunk: 75 };
const START = Object.fromEntries(catalog.players.map(p => [p.name, p.pts]));
const OPEN = ['requested', 'accepted'];

const err = (code, message) => Object.assign(new Error(message), { code });
const today = () => new Date().toISOString().slice(0, 10);
const now = () => new Date().toISOString();
const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const normFinish = (f) => {
  const s = String(f || '').toLowerCase().replace(/[^a-z]/g, '');
  if (s.startsWith('etch')) return 'etched';
  if (s === 'foil' || s === 'yes' || s === 'true' || s === 'f') return 'foil';
  return 'nonfoil';
};

// ---------- Scryfall ----------
const sfCard = (c, finish) => {
  const f = c.image_uris ? c : (c.card_faces || [])[0] || {};
  const b = (c.card_faces || [])[1];
  const fin = (c.finishes || ['nonfoil']).includes(finish) ? finish : (c.finishes || ['nonfoil'])[0];
  const price = (c.prices || {})[fin === 'nonfoil' ? 'usd' : fin === 'foil' ? 'usd_foil' : 'usd_etched'];
  return {
    sid: c.id, name: c.name, set: (c.set || '').toUpperCase(), setName: c.set_name || '', number: c.collector_number || '', finish: fin,
    rarity: c.rarity || '', image: f.image_uris ? f.image_uris.normal : '', imageBack: b && b.image_uris ? b.image_uris.normal : '',
    price: price ? Number(price) : null
  };
};

// Looks up to 75 cards in one Scryfall call. Each row: { scryfallId?, name?, set?, number?, finish?, qty? }.
async function resolve(rows, fetchFn = fetch) {
  const ids = rows.map(r => r.scryfallId && /^[0-9a-f-]{36}$/i.test(r.scryfallId) ? { id: r.scryfallId.toLowerCase() }
    : r.set && r.number ? { set: String(r.set).toLowerCase(), collector_number: String(r.number) }
    : r.name && r.set ? { name: String(r.name), set: String(r.set).toLowerCase() }
    : r.name ? { name: String(r.name) } : null);
  const ask = ids.filter(Boolean);
  let data = [];
  if (ask.length) {
    const r = await fetchFn('https://api.scryfall.com/cards/collection', { method: 'POST', headers: { 'User-Agent': UA, Accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify({ identifiers: ask }) });
    if (!r.ok) throw err(502, 'Scryfall did not answer. Try again in a minute.');
    data = (await r.json()).data || [];
  }
  const low = (s) => String(s || '').toLowerCase();
  const sameName = (c, n) => low(c.name) === low(n) || low(c.name).split(' // ')[0] === low(n).split(' // ')[0];
  const found = [], missing = [];
  rows.forEach((row, k) => {
    const id = ids[k];
    const c = !id ? null : data.find(d => id.id ? d.id === id.id
      : id.collector_number ? low(d.set) === id.set && low(d.collector_number) === low(id.collector_number)
      : id.set ? sameName(d, id.name) && low(d.set) === id.set : sameName(d, id.name));
    const qty = Math.max(1, Math.min(LIMITS.maxQty, parseInt(row.qty, 10) || 1));
    if (c) found.push({ ...sfCard(c, normFinish(row.finish)), qty, forTrade: row.forTrade === true });
    else missing.push(clean(row.name || `${row.set || ''} #${row.number || ''}`, 80));
  });
  return { found, missing };
}

// ---------- CSV / Moxfield parsing (pure; the site uses the same rules) ----------
function csvRows(text) {
  const out = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out.filter(r => r.some(c => c.trim()));
}
// ManaBox: Name, Set code, Collector number, Foil (normal|foil|etched), Quantity, Scryfall ID
// Moxfield collection: Count, Tradelist Count, Name, Edition, Foil (""|foil|etched), Collector Number
function parseCollectionCsv(text) {
  const rows = csvRows(String(text || '').replace(/^﻿/, ''));
  if (rows.length < 2) return { format: '', cards: [] };
  const h = rows[0].map(s => s.trim().toLowerCase());
  const col = (...names) => names.map(n => h.indexOf(n)).find(i => i >= 0);
  const iName = col('name', 'card name'), iSet = col('set code', 'edition', 'set'), iNum = col('collector number', 'number', 'card number'),
    iFoil = col('foil', 'finish', 'printing'), iQty = col('quantity', 'count', 'qty'), iSid = col('scryfall id', 'scryfall_id'), iTrade = col('tradelist count');
  if (iName === undefined) return { format: '', cards: [] };
  const format = h.includes('manabox id') ? 'ManaBox' : h.includes('tradelist count') ? 'Moxfield' : 'CSV';
  const cards = rows.slice(1).map(r => ({
    name: (r[iName] || '').trim(), set: iSet !== undefined ? (r[iSet] || '').trim() : '', number: iNum !== undefined ? (r[iNum] || '').trim() : '',
    finish: normFinish(iFoil !== undefined ? r[iFoil] : ''), qty: parseInt(iQty !== undefined ? r[iQty] : '1', 10) || 1,
    scryfallId: iSid !== undefined ? (r[iSid] || '').trim() : '', tradelist: iTrade !== undefined ? parseInt(r[iTrade], 10) > 0 : false
  })).filter(c => c.name);
  return { format, cards };
}
async function moxfieldDeck(url, fetchFn = fetch) {
  const m = /moxfield\.com\/decks\/([A-Za-z0-9_-]{6,})/.exec(String(url || ''));
  if (!m) throw err(400, 'Paste a Moxfield deck link, like https://moxfield.com/decks/abc123');
  const r = await fetchFn(`https://api2.moxfield.com/v3/decks/all/${m[1]}`, { headers: { 'User-Agent': UA, Accept: 'application/json' } }).catch(() => null);
  if (!r || !r.ok) throw err(502, 'Moxfield would not share that deck (it may be private, or Moxfield blocked the request). Export a CSV from Moxfield instead.');
  const d = await r.json();
  const cards = [];
  for (const [board, v] of Object.entries(d.boards || {})) {
    if (!['mainboard', 'sideboard', 'commanders', 'companions', 'maybeboard'].includes(board) || board === 'maybeboard') continue;
    for (const e of Object.values(v.cards || {})) {
      const c = e.card || {};
      cards.push({ scryfallId: c.scryfall_id || '', name: c.name || '', set: c.set || '', number: c.cn || '', finish: normFinish(e.finish || (e.isFoil ? 'foil' : '')), qty: e.quantity || 1 });
    }
  }
  return { name: d.name || 'Moxfield deck', cards: cards.filter(c => c.name) };
}

// Builds "SET #a = :a, ..." with every attribute name aliased (DynamoDB reserves words like name, set, number, finish).
// `raw` entries are expression fragments for if_not_exists etc. that reference their own :values.
function setParts(fields, raw = {}) {
  const names = {}, vals = {}, parts = [];
  for (const [k, v] of Object.entries(fields)) { names['#' + k] = k; vals[':' + k] = v; parts.push(`#${k} = :${k}`); }
  for (const [k, expr] of Object.entries(raw)) { names['#' + k] = k; parts.push(`#${k} = ${expr}`); }
  return { set: parts.join(', '), names, vals };
}

// ---------- the store ----------
module.exports = function playerVault({ db, VT, PT, pod, fetchFn = fetch }) {
  const podPk = 'POD#' + pod;
  const userPk = (id) => 'USER#' + id;
  const query = async (params) => { const out = []; let k; do { const r = await db.send(new QueryCommand({ ...params, ExclusiveStartKey: k })); out.push(...r.Items); k = r.LastEvaluatedKey; } while (k); return out; };
  const getCard = async (owner, cardId) => (await db.send(new GetCommand({ TableName: VT, Key: { pk: userPk(owner), sk: 'CARD#' + cardId } }))).Item;
  const pub = (c) => c && ({ id: c.sk.slice(5), owner: c.pk.slice(5), ownerName: c.ownerName || '', name: c.name, set: c.set, setName: c.setName, number: c.number, finish: c.finish,
    rarity: c.rarity, image: c.image, imageBack: c.imageBack, price: c.price, qty: c.qty, forTrade: !!c.forTrade, note: c.note || '', addedAt: c.addedAt, listedAt: c.listedAt || '' });

  async function bump(owner, field, n, max) {
    await db.send(new UpdateCommand({ TableName: VT, Key: { pk: userPk(owner), sk: 'DAY#' + today() }, UpdateExpression: 'ADD #f :n SET #exp = :x',
      ConditionExpression: 'attribute_not_exists(#f) OR #f <= :lim', ExpressionAttributeNames: { '#f': field, '#exp': 'expires' },
      ExpressionAttributeValues: { ':n': n, ':lim': max - n, ':x': Math.floor(Date.now() / 1000) + 3 * 86400 } }))
      .catch(e => { if (e.name === 'ConditionalCheckFailedException') throw err(429, field === 'adds' ? `That is more than ${max} cards in one day. Try the rest tomorrow.` : `You have sent ${max} trade requests today. Try again tomorrow.`); throw e; });
  }

  // Adds resolved cards (from resolve()) to one player's vault. Same printing + finish stacks into one row.
  async function addResolved(owner, ownerName, cards) {
    if (!/^\d{15,22}$/.test(String(owner))) throw err(403, 'Sign in with Discord to use your vault.');
    if (!cards.length) return [];
    await bump(owner, 'adds', cards.length, LIMITS.addsPerDay);
    const t = now(), out = [];
    for (let i = 0; i < cards.length; i += 25) {
      out.push(...await Promise.all(cards.slice(i, i + 25).map(c => {
        const id = `${c.sid}#${c.finish}`;
        const fields = { name: c.name, set: c.set, setName: c.setName, number: c.number, finish: c.finish, rarity: c.rarity || '', image: c.image, imageBack: c.imageBack || '', price: c.price === undefined ? null : c.price, ownerName: clean(ownerName, 60), updatedAt: t };
        const rawx = { addedAt: 'if_not_exists(#addedAt, :updatedAt)' };
        if (c.forTrade) Object.assign(fields, { forTrade: true, listedAt: t, gsi1pk: 'TRADE', gsi1sk: `${t}#${owner}#${id}` });
        else { rawx.forTrade = 'if_not_exists(#forTrade, :no)'; }
        const x = setParts(fields, rawx);
        return db.send(new UpdateCommand({ TableName: VT, Key: { pk: userPk(owner), sk: 'CARD#' + id }, UpdateExpression: `ADD #qty :q SET ${x.set}`,
          ExpressionAttributeNames: { ...x.names, '#qty': 'qty' }, ExpressionAttributeValues: { ...x.vals, ':q': c.qty, ...(c.forTrade ? {} : { ':no': false }) }, ReturnValues: 'ALL_NEW' })).then(r => pub(r.Attributes));
      })));
    }
    return out;
  }

  async function bulk(owner, ownerName, rows) {
    if (!Array.isArray(rows) || !rows.length) throw err(400, 'No cards to add.');
    if (rows.length > LIMITS.chunk) throw err(400, `Send at most ${LIMITS.chunk} cards per call.`);
    const { found, missing } = await resolve(rows, fetchFn);
    const added = await addResolved(owner, ownerName, found);
    return { added, missing };
  }

  const list = async (owner) => (await query({ TableName: VT, KeyConditionExpression: 'pk = :p AND begins_with(sk, :s)', ExpressionAttributeValues: { ':p': userPk(owner), ':s': 'CARD#' } })).map(pub);

  // Returns the card plus: wasForTrade (before this change) and unlisted (the #trades post to delete, if trade went off).
  async function update(owner, cardId, patch) {
    const old = await getCard(owner, cardId);
    if (!old) throw err(404, 'That card is not in your vault.');
    const t = now(), fields = { updatedAt: t }, removes = [];
    if (typeof patch.forTrade === 'boolean') {
      fields.forTrade = patch.forTrade;
      if (patch.forTrade) { if (!old.forTrade) Object.assign(fields, { listedAt: t, gsi1pk: 'TRADE', gsi1sk: `${t}#${owner}#${cardId}` }); }
      else removes.push('gsi1pk', 'gsi1sk', 'listedAt', 'listingMsg');
    }
    if (patch.qty !== undefined) {
      const n = parseInt(patch.qty, 10);
      if (!(n >= 1 && n <= LIMITS.maxQty)) throw err(400, `Quantity must be 1 to ${LIMITS.maxQty}.`);
      fields.qty = n;
    }
    if (patch.note !== undefined) fields.note = clean(patch.note, 120);
    if (Object.keys(fields).length === 1) throw err(400, 'Nothing to change.');
    const x = setParts(fields);
    removes.forEach(k => { x.names['#' + k] = k; });
    const r = await db.send(new UpdateCommand({ TableName: VT, Key: { pk: userPk(owner), sk: 'CARD#' + cardId }, UpdateExpression: 'SET ' + x.set + (removes.length ? ' REMOVE ' + removes.map(k => '#' + k).join(', ') : ''),
      ConditionExpression: 'attribute_exists(sk)', ExpressionAttributeNames: x.names, ExpressionAttributeValues: x.vals, ReturnValues: 'ALL_NEW' }))
      .catch(e => { if (e.name === 'ConditionalCheckFailedException') throw err(404, 'That card is not in your vault.'); throw e; });
    return { ...pub(r.Attributes), wasForTrade: !!old.forTrade, unlisted: patch.forTrade === false && old.listingMsg ? old.listingMsg : null };
  }

  async function remove(owner, cardId) {
    const r = await db.send(new DeleteCommand({ TableName: VT, Key: { pk: userPk(owner), sk: 'CARD#' + cardId }, ConditionExpression: 'attribute_exists(sk)', ReturnValues: 'ALL_OLD' }))
      .catch(e => { if (e.name === 'ConditionalCheckFailedException') throw err(404, 'That card is not in your vault.'); throw e; });
    return { ok: true, unlisted: (r.Attributes && r.Attributes.listingMsg) || null };
  }

  // Remembers the #trades post for a listed card so it can be deleted when the card comes off trade.
  // Returns false if the card is gone or no longer for trade (the caller then deletes the post right away).
  async function saveListing(owner, cardId, ref) {
    return db.send(new UpdateCommand({ TableName: VT, Key: { pk: userPk(owner), sk: 'CARD#' + cardId }, UpdateExpression: 'SET #lm = :r',
      ConditionExpression: 'attribute_exists(sk) AND #ft = :yes', ExpressionAttributeNames: { '#lm': 'listingMsg', '#ft': 'forTrade' }, ExpressionAttributeValues: { ':r': ref, ':yes': true } }))
      .then(() => true, e => { if (e.name === 'ConditionalCheckFailedException') return false; throw e; });
  }

  const board = async () => (await query({ TableName: VT, IndexName: 'trade', KeyConditionExpression: 'gsi1pk = :g', ExpressionAttributeValues: { ':g': 'TRADE' }, ScanIndexForward: false })).map(pub);

  // ---------- trades ----------
  const effective = (t) => (t.status === 'requested' && t.expiresAt < now() ? { ...t, status: 'expired' } : t);
  const allTrades = async () => (await query({ TableName: VT, KeyConditionExpression: 'pk = :p', ExpressionAttributeValues: { ':p': 'TRADES' } })).map(effective);
  const myTrades = async (me) => (await allTrades()).filter(t => t.from.id === me || t.to.id === me).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const getTrade = async (id) => { const t = (await db.send(new GetCommand({ TableName: VT, Key: { pk: 'TRADES', sk: 'T#' + id } }))).Item; if (!t) throw err(404, 'Trade not found.'); return effective(t); };
  const cardRef = (c) => ({ id: c.sk.slice(5), name: c.name, set: c.set, setName: c.setName, number: c.number, finish: c.finish, image: c.image });

  // League player linked to a Discord account on the site (Shop > link accounts), and their points left.
  async function linkedPlayer(discordId) {
    const users = await query({ TableName: PT, KeyConditionExpression: 'pk = :p AND begins_with(sk, :s)', ExpressionAttributeValues: { ':p': podPk, ':s': 'USER#' } });
    const u = users.find(x => x.discordId === discordId && x.player);
    return u ? u.player : '';
  }
  async function pointsLeft(player) {
    const purchases = await query({ TableName: PT, KeyConditionExpression: 'pk = :p AND begins_with(sk, :s)', ExpressionAttributeValues: { ':p': podPk, ':s': 'PUR#' } });
    return (START[player] || 0) - purchases.filter(p => p.player === player).reduce((a, p) => a + (p.cost || 0), 0);
  }

  async function request(me, meName, input) {
    if (!/^\d{15,22}$/.test(String(me))) throw err(403, 'Sign in with Discord to trade.');
    const owner = String(input.owner || ''), cardId = String(input.cardId || '');
    if (owner === me) throw err(400, 'That card is already yours.');
    const card = await getCard(owner, cardId);
    if (!card || !card.forTrade || !(card.qty >= 1)) throw err(409, 'That card is no longer up for trade.');
    const o = input.offer || {}, offer = { type: o.type };
    if (o.type === 'card') {
      const mine = await getCard(me, String(o.cardId || ''));
      if (!mine || !(mine.qty >= 1)) throw err(400, 'Pick a card from your own vault to offer.');
      offer.card = cardRef(mine);
    } else if (o.type === 'points') {
      const p = parseInt(o.points, 10);
      if (!(p >= 1 && p <= LIMITS.maxPoints)) throw err(400, `Offer 1 to ${LIMITS.maxPoints} points.`);
      const [mineP, theirP] = await Promise.all([linkedPlayer(me), linkedPlayer(owner)]);
      if (!mineP) throw err(409, 'Your account is not linked to a league player yet, so you have no points to offer. Ask the host.');
      if (!theirP) throw err(409, `${card.ownerName || 'The owner'} is not linked to a league player yet, so they can't receive points. Offer a card or cash instead.`);
      if (await pointsLeft(mineP) < p) throw err(409, 'You do not have that many points left.');
      offer.points = p;
    } else if (o.type === 'cash') {
      const c = Math.round(Number(String(o.cash || '').replace(/[$,\s]/g, '')) * 100) / 100;
      if (!(c > 0 && c <= LIMITS.maxCash)) throw err(400, 'Enter a cash amount, like 20.');
      offer.cash = c;
    } else throw err(400, 'Choose what you are offering: a card, points or cash.');

    const open = (await allTrades()).filter(t => t.from.id === me && OPEN.includes(t.status));
    if (open.some(t => t.to.id === owner && t.card.id === cardId)) throw err(409, 'You already have an open request for that card.');
    await bump(me, 'requests', 1, LIMITS.requestsPerDay);
    const t = now(), id = crypto.randomBytes(6).toString('hex');
    const trade = { pk: 'TRADES', sk: 'T#' + id, id, status: 'requested', createdAt: t, updatedAt: t, expiresAt: new Date(Date.now() + LIMITS.expireDays * 86400e3).toISOString(),
      from: { id: me, name: clean(meName, 60) }, to: { id: owner, name: card.ownerName || '' }, card: cardRef(card), offer, note: clean(input.note, LIMITS.noteChars),
      doneBy: [], history: [{ at: t, by: me, what: 'requested' }] };
    await db.send(new PutCommand({ TableName: VT, Item: trade }));
    return trade;
  }

  async function setStatus(t, me, from, to, extra = {}) {
    const at = now();
    const r = await db.send(new UpdateCommand({ TableName: VT, Key: { pk: 'TRADES', sk: 'T#' + t.id }, UpdateExpression: 'SET #s = :to, updatedAt = :at, #hist = list_append(#hist, :h)' + Object.keys(extra).map(k => `, ${k} = :${k}`).join(''),
      ConditionExpression: '#s = :from', ExpressionAttributeNames: { '#s': 'status', '#hist': 'history' },
      ExpressionAttributeValues: { ':to': to, ':from': from, ':at': at, ':h': [{ at, by: me, what: to }], ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [':' + k, v])) }, ReturnValues: 'ALL_NEW' }))
      .catch(e => { if (e.name === 'ConditionalCheckFailedException') throw err(409, 'That trade changed. Refresh and try again.'); throw e; });
    return r.Attributes;
  }

  async function respond(me, id, accept) {
    const t = await getTrade(id);
    if (t.to.id !== me) throw err(403, 'Only the card owner can answer this request.');
    if (t.status !== 'requested') throw err(409, `This request is ${t.status}.`);
    return setStatus(t, me, 'requested', accept ? 'accepted' : 'declined');
  }

  async function cancel(me, id) {
    const t = await getTrade(id);
    if (t.status === 'requested' && t.from.id !== me) throw err(403, 'Only the person who asked can cancel. Decline it instead.');
    if (t.status === 'accepted' && t.from.id !== me && t.to.id !== me) throw err(403, 'Not your trade.');
    if (!OPEN.includes(t.status)) throw err(409, `This trade is ${t.status}.`);
    return setStatus(t, me, t.status, 'cancelled');
  }

  // Moves one copy from `from` to `to` inside a transaction. Returns the transaction items.
  async function moveItems(fromId, toId, toName, cardId) {
    const c = await getCard(fromId, cardId);
    if (!c || !(c.qty >= 1)) throw err(409, `${c ? c.name : 'A card in this trade'} is no longer in the vault. Cancel this trade.`);
    const t = now();
    const take = c.qty === 1
      ? { Delete: { TableName: VT, Key: { pk: c.pk, sk: c.sk }, ConditionExpression: '#qty = :one', ExpressionAttributeNames: { '#qty': 'qty' }, ExpressionAttributeValues: { ':one': 1 } } }
      : { Update: { TableName: VT, Key: { pk: c.pk, sk: c.sk }, UpdateExpression: 'SET #qty = #qty - :one, updatedAt = :t', ConditionExpression: '#qty = :cur', ExpressionAttributeNames: { '#qty': 'qty' }, ExpressionAttributeValues: { ':one': 1, ':cur': c.qty, ':t': t } } };
    const x = setParts({ name: c.name, set: c.set, setName: c.setName, number: c.number, finish: c.finish, rarity: c.rarity || '', image: c.image, imageBack: c.imageBack || '', price: c.price === undefined ? null : c.price, ownerName: clean(toName, 60), updatedAt: t },
      { addedAt: 'if_not_exists(#addedAt, :updatedAt)', forTrade: 'if_not_exists(#forTrade, :no)' });
    const give = { Update: { TableName: VT, Key: { pk: userPk(toId), sk: c.sk }, UpdateExpression: `ADD #qty :one SET ${x.set}`,
      ExpressionAttributeNames: { ...x.names, '#qty': 'qty' }, ExpressionAttributeValues: { ...x.vals, ':one': 1, ':no': false } } };
    return Object.assign([take, give], { unlisted: c.qty === 1 && c.listingMsg ? c.listingMsg : null });
  }

  async function complete(me, id) {
    const t = await getTrade(id);
    if (t.from.id !== me && t.to.id !== me) throw err(403, 'Not your trade.');
    if (t.status !== 'accepted') throw err(409, `This trade is ${t.status}.`);
    const doneBy = [...new Set([...(t.doneBy || []), me])];
    if (doneBy.length < 2) {
      const at = now();
      const r = await db.send(new UpdateCommand({ TableName: VT, Key: { pk: 'TRADES', sk: t.sk }, UpdateExpression: 'SET doneBy = :d, updatedAt = :at, #hist = list_append(#hist, :h)',
        ConditionExpression: '#s = :acc', ExpressionAttributeNames: { '#s': 'status', '#hist': 'history' }, ExpressionAttributeValues: { ':d': doneBy, ':at': at, ':acc': 'accepted', ':h': [{ at, by: me, what: 'marked done' }] }, ReturnValues: 'ALL_NEW' }));
      return { trade: r.Attributes, settled: false };
    }
    // Both sides are done: move the cards, settle points, close the trade, all or nothing.
    const m1 = await moveItems(t.to.id, t.from.id, t.from.name, t.card.id), items = [...m1], unlisted = [m1.unlisted];
    if (t.offer.type === 'card') { const m2 = await moveItems(t.from.id, t.to.id, t.to.name, t.offer.card.id); items.push(...m2); unlisted.push(m2.unlisted); }
    if (t.offer.type === 'points') {
      const [payer, payee] = await Promise.all([linkedPlayer(t.from.id), linkedPlayer(t.to.id)]);
      if (!payer || !payee) throw err(409, 'Both players need to be linked to league players for a points trade.');
      if (await pointsLeft(payer) < t.offer.points) throw err(409, `${payer} no longer has ${t.offer.points} points.`);
      const at = now(), tag = Math.random().toString(36).slice(2, 8);
      const rec = (player, cost, side) => ({ Put: { TableName: PT, Item: { pk: podPk, sk: `PUR#${at}#${tag}${side}`, id: `PUR#${at}#${tag}${side}`, player, itemId: 'trade', itemName: `Trade: ${t.card.name} (${side === 'a' ? 'to ' + payee : 'from ' + payer})`, cost, at, by: 'trade:' + t.id, byName: 'Player trade', forPlayer: false, override: false, tradeId: t.id } } });
      items.push(rec(payer, t.offer.points, 'a'), rec(payee, -t.offer.points, 'b'));
    }
    const at = now();
    items.push({ Update: { TableName: VT, Key: { pk: 'TRADES', sk: t.sk }, UpdateExpression: 'SET #s = :c, doneBy = :d, updatedAt = :at, completedAt = :at, #hist = list_append(#hist, :h)',
      ConditionExpression: '#s = :acc', ExpressionAttributeNames: { '#s': 'status', '#hist': 'history' }, ExpressionAttributeValues: { ':c': 'completed', ':d': doneBy, ':at': at, ':acc': 'accepted', ':h': [{ at, by: me, what: 'completed' }] } } });
    await db.send(new TransactWriteCommand({ TransactItems: items }))
      .catch(e => { if (e.name === 'TransactionCanceledException') throw err(409, 'Something in this trade changed (a card moved or was removed). Refresh and try again.'); throw e; });
    return { trade: { ...t, status: 'completed', doneBy, completedAt: at }, settled: true, unlisted: unlisted.filter(Boolean) };
  }

  const offerText = (o) => (o.type === 'card' ? `${o.card.name} (${o.card.set} #${o.card.number}, ${FINISH_LABEL[o.card.finish] || o.card.finish})` : o.type === 'points' ? `${o.points} league points` : `$${Number(o.cash).toFixed(2).replace(/\.00$/, '')} cash`);

  return { resolve: (rows) => resolve(rows, fetchFn), addResolved, bulk, list, update, remove, saveListing, board, myTrades, getTrade, request, respond, cancel, complete, linkedPlayer, pointsLeft, offerText };
};
module.exports.parseCollectionCsv = parseCollectionCsv;
module.exports.moxfieldDeck = moxfieldDeck;
module.exports.normFinish = normFinish;
module.exports.FINISH_LABEL = FINISH_LABEL;
module.exports.LIMITS = LIMITS;
