// KTL API. Every key is pod-scoped (pk = POD#<pod>) so pods stay isolated.
// Auth: API Gateway's JWT authorizer has already checked the Cognito ID token; claims arrive in the event.
//
//   GET  /pods/{pod}/matches            list matches (any signed-in user)
//   POST /pods/{pod}/matches            log a match  (any signed-in user)
//   GET  /pods/{pod}/brackets           list scored decks
//   PUT  /pods/{pod}/brackets/{deck}    set a deck bracket (admin)
//   GET  /pods/{pod}/shop               shop state, balances, my linked player; admins also get all purchases and accounts
//   POST /pods/{pod}/shop/buy           { itemId } as yourself; admin: { itemId, player, override?, custom?: {name, cost} }
//   POST /pods/{pod}/shop/refund        { id } (admin)
//   PUT  /pods/{pod}/shop/state         { open } (admin)
//   PUT  /pods/{pod}/links/{sub}        { player } link a signed-in account to a league player, '' to unlink (admin)
//   GET  /pods/{pod}/decks              decks found in the Discord decks forum, with owner resolved (public, no sign-in)
//   PUT  /pods/{pod}/decks/{id}         { hidden?, player? } hide a deck or set its owner (admin)
//   POST /pods/{pod}/decks/sync         run the deck watcher now (admin)
//   GET  /pods/{pod}/battles            slab battles and the slab vault (public); see battles.js
//   POST /pods/{pod}/battles            battle actions: create, join, leave, start-voting, vote, set-winner, award, reopen, delete
//   POST /pods/{pod}/vault              admin: add, update or remove a slab
//   GET  /pods/{pod}/leader             tournament leader points (public); POST adds or removes an entry (admin); see tournament.js
//   GET  /pods/{pod}/votes              end-of-week votes (signed in); POST votes, or opens/reveals voting (admin)
//   GET  /vault/me                      my private card vault (Discord sign-in only); see playervault.js
//   POST /vault/me                      { action: bulk|update|remove|parse-moxfield, ... } on my own vault only
//   GET  /trades                        { board: every card up for trade, mine: my trades }
//   POST /trades                        { action: request|accept|decline|cancel|complete, ... }
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, PutCommand, QueryCommand, GetCommand, DeleteCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { LambdaClient, InvokeCommand } = require('@aws-sdk/client-lambda');
const catalog = require('./catalog.json');
const battles = require('./battles.js');
const playerVault = require('./playervault.js');
const tournament = require('./tournament.js');

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const lambda = new LambdaClient({});
const T = process.env.TABLE;
const res = (code, body) => ({ statusCode: code, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const PLAYERS = catalog.players.map(p => p.name);
const START = Object.fromEntries(catalog.players.map(p => [p.name, p.pts]));
const ITEMS = Object.fromEntries(catalog.items.map(i => [i.id, i]));

const q = async (pk, prefix) => {
  const out = []; let k;
  do {
    const r = await db.send(new QueryCommand({ TableName: T, KeyConditionExpression: 'pk = :p AND begins_with(sk, :s)', ExpressionAttributeValues: { ':p': pk, ':s': prefix }, ExclusiveStartKey: k }));
    out.push(...r.Items); k = r.LastEvaluatedKey;
  } while (k);
  return out;
};

// Cognito names Discord sign-ins "Discord_<discord user id>".
const discordIdOf = (claims) => { const m = /^discord_(\d+)$/i.exec(String(claims['cognito:username'] || '')); return m ? m[1] : ''; };

async function shopState(pk) {
  const [stateItem, purchases, users] = await Promise.all([
    db.send(new GetCommand({ TableName: T, Key: { pk, sk: 'SHOP' } })).then(r => r.Item || {}),
    q(pk, 'PUR#'),
    q(pk, 'USER#')
  ]);
  const spent = {}, sold = {};
  for (const p of purchases) { spent[p.player] = (spent[p.player] || 0) + p.cost; sold[p.itemId] = (sold[p.itemId] || 0) + 1; }
  const balances = Object.fromEntries(PLAYERS.map(n => [n, { start: START[n], spent: spent[n] || 0, left: START[n] - (spent[n] || 0) }]));
  const left = Object.fromEntries(catalog.items.map(i => [i.id, i.stock === null ? null : Math.max(0, i.stock - (sold[i.id] || 0))]));
  return { open: !!stateItem.open, purchases, users, balances, left };
}

exports.handler = async (e) => {
  const claims = (e.requestContext.authorizer && e.requestContext.authorizer.jwt.claims) || {};
  const isAdmin = String(claims['cognito:groups'] || '').includes('admin');
  const sub = claims.sub;
  const pod = (e.pathParameters || {}).pod;
  const pk = 'POD#' + pod;
  const route = e.routeKey;
  let body = {};
  try { body = e.body ? JSON.parse(e.isBase64Encoded ? Buffer.from(e.body, 'base64').toString() : e.body) : {}; } catch { return res(400, { error: 'bad json' }); }
  if (['GET /vault/me', 'POST /vault/me', 'GET /trades', 'POST /trades'].includes(route)) return vaultRoutes(route, claims, sub, body);

  if (route === 'GET /pods/{pod}/matches') return res(200, await q(pk, 'MATCH#'));
  if (route === 'POST /pods/{pod}/matches') {
    const { deck, winner, winTurn, players } = body;
    if (!deck || !winner || !Number.isInteger(winTurn)) return res(400, { error: 'deck, winner, winTurn required' });
    const item = { pk, sk: 'MATCH#' + new Date().toISOString(), deck, winner, winTurn, players: players || [], by: sub };
    await db.send(new PutCommand({ TableName: T, Item: item }));
    return res(201, item);
  }
  if (route === 'GET /pods/{pod}/brackets') return res(200, await q(pk, 'BRACKET#'));
  if (route === 'PUT /pods/{pod}/brackets/{deck}') {
    if (!isAdmin) return res(403, { error: 'admin only' });
    const item = { pk, sk: 'BRACKET#' + decodeURIComponent(e.pathParameters.deck), bracket: body.bracket, notes: body.notes || '' };
    await db.send(new PutCommand({ TableName: T, Item: item }));
    return res(200, item);
  }

  if (route === 'GET /pods/{pod}/shop') {
    // Remember who has signed in so the admin can link the account to a player. Never overwrites the link.
    await db.send(new UpdateCommand({ TableName: T, Key: { pk, sk: 'USER#' + sub },
      UpdateExpression: 'SET #n = :n, picture = :pic, email = :em, lastSeen = :t, discordId = :d',
      ExpressionAttributeNames: { '#n': 'name' },
      ExpressionAttributeValues: { ':n': String(claims.name || claims.preferred_username || claims.email || 'Player'), ':pic': String(claims.picture || ''), ':em': String(claims.email || ''), ':t': new Date().toISOString(), ':d': discordIdOf(claims) } }));
    const s = await shopState(pk);
    const me = s.users.find(u => u.sub === sub || u.sk === 'USER#' + sub) || {};
    const myPlayer = me.player || '';
    return res(200, {
      open: s.open, balances: s.balances, left: s.left, me: { sub, player: myPlayer, isAdmin, discordId: discordIdOf(claims) },
      purchases: isAdmin ? s.purchases : s.purchases.filter(p => p.player === myPlayer),
      users: isAdmin ? s.users.map(u => ({ sub: u.sk.slice(5), name: u.name, picture: u.picture, email: u.email, player: u.player || '', lastSeen: u.lastSeen })) : undefined
    });
  }

  if (route === 'POST /pods/{pod}/shop/buy') {
    const s = await shopState(pk);
    let player, item;
    if (isAdmin && body.player) {
      if (!PLAYERS.includes(body.player)) return res(400, { error: 'unknown player' });
      player = body.player;
    } else {
      const me = await db.send(new GetCommand({ TableName: T, Key: { pk, sk: 'USER#' + sub } })).then(r => r.Item || {});
      if (!me.player) return res(403, { error: 'Your account is not linked to a player yet. Ask the host.' });
      player = me.player;
    }
    if (isAdmin && body.custom) {
      const cost = Number(body.custom.cost);
      if (!body.custom.name || !Number.isInteger(cost) || cost < 0) return res(400, { error: 'custom item needs name and whole-number cost' });
      item = { id: 'custom', name: String(body.custom.name).slice(0, 120), cost };
    } else {
      item = ITEMS[body.itemId];
      if (!item) return res(400, { error: 'unknown item' });
      if (s.left[item.id] === 0) return res(409, { error: 'Sold out' });
    }
    const override = isAdmin && body.override === true;
    if (!s.open && !isAdmin) return res(409, { error: 'The shop is closed' });
    if (s.balances[player].left < item.cost && !override) return res(409, { error: 'Not enough points' });
    const at = new Date().toISOString();
    const rec = { pk, sk: `PUR#${at}#${Math.random().toString(36).slice(2, 8)}`, player, itemId: item.id, itemName: item.name, cost: item.cost, at, by: sub, byName: String(claims.name || ''), forPlayer: !!(isAdmin && body.player), override };
    rec.id = rec.sk;
    await db.send(new PutCommand({ TableName: T, Item: rec }));
    return res(201, rec);
  }

  if (route === 'POST /pods/{pod}/shop/refund') {
    if (!isAdmin) return res(403, { error: 'admin only' });
    if (!String(body.id || '').startsWith('PUR#')) return res(400, { error: 'id required' });
    await db.send(new DeleteCommand({ TableName: T, Key: { pk, sk: body.id } }));
    return res(200, { ok: true });
  }

  if (route === 'PUT /pods/{pod}/shop/state') {
    if (!isAdmin) return res(403, { error: 'admin only' });
    await db.send(new PutCommand({ TableName: T, Item: { pk, sk: 'SHOP', open: !!body.open, by: sub, at: new Date().toISOString() } }));
    return res(200, { open: !!body.open });
  }

  if (route === 'PUT /pods/{pod}/links/{sub}') {
    if (!isAdmin) return res(403, { error: 'admin only' });
    const target = decodeURIComponent(e.pathParameters.sub);
    const player = String(body.player || '');
    if (player && !PLAYERS.includes(player)) return res(400, { error: 'unknown player' });
    if (player) {
      const users = await q(pk, 'USER#');
      const taken = users.find(u => u.player === player && u.sk !== 'USER#' + target);
      if (taken) return res(409, { error: `${player} is already linked to ${taken.name}` });
    }
    await db.send(new UpdateCommand({ TableName: T, Key: { pk, sk: 'USER#' + target }, UpdateExpression: 'SET player = :p, linkedBy = :b',
      ConditionExpression: 'attribute_exists(sk)', ExpressionAttributeValues: { ':p': player, ':b': sub } })).catch(err => { if (err.name === 'ConditionalCheckFailedException') throw Object.assign(new Error('unknown account'), { code: 404 }); throw err; });
    return res(200, { sub: target, player });
  }

  if (route.endsWith('/battles') || route.endsWith('/vault')) {
    const announce = async (msg) => { if (process.env.BOT_FN) await lambda.send(new InvokeCommand({ FunctionName: process.env.BOT_FN, InvocationType: 'Event', Payload: Buffer.from(JSON.stringify({ task: 'announce', ...msg })) })); };
    const b = battles({ db, T, q, res, pk, claims, isAdmin, sub, body, PLAYERS, myDiscordId: discordIdOf(claims), announce });
    if (route === 'GET /pods/{pod}/battles') return b.list();
    if (!sub) return res(401, { error: 'sign in first' });
    if (route === 'POST /pods/{pod}/battles') return b.act();
    if (route === 'POST /pods/{pod}/vault') return b.vault();
  }

  if (route.endsWith('/leader') || route.endsWith('/votes')) {
    const t = tournament({ db, T, q, res, pk, claims, isAdmin, sub, body, PLAYERS, DECKS: catalog.decks });
    if (route === 'GET /pods/{pod}/leader') return t.getLeader();
    if (route === 'POST /pods/{pod}/leader') return t.postLeader();
    if (route === 'GET /pods/{pod}/votes') return t.getVotes();
    if (route === 'POST /pods/{pod}/votes') return t.postVotes();
  }

  if (route === 'GET /pods/{pod}/decks') {
    const [decks, users, watch] = await Promise.all([q(pk, 'DECK#'), q(pk, 'USER#'), db.send(new GetCommand({ TableName: T, Key: { pk, sk: 'WATCH#decks' } })).then(r => r.Item || null)]);
    const byDiscord = Object.fromEntries(users.filter(u => u.discordId && u.player).map(u => [u.discordId, u.player]));
    return res(200, {
      decks: decks.map(d => ({ moxId: d.moxId, name: d.name, commander: d.commander, partners: d.partners || [], ci: d.ci, art: d.art, artist: d.artist,
        player: d.player || byDiscord[d.discordUserId] || '', authorName: d.authorName, threadName: d.threadName, postedAt: d.postedAt, firstSeen: d.firstSeen, hidden: !!d.hidden })),
      lastCheck: watch ? { finished: watch.finished, threads: watch.threads, decks: watch.decks, added: watch.added, errors: watch.errors || [] } : null
    });
  }
  if (route === 'PUT /pods/{pod}/decks/{id}') {
    if (!isAdmin) return res(403, { error: 'admin only' });
    const id = decodeURIComponent(e.pathParameters.id);
    const sets = [], vals = {};
    if (typeof body.hidden === 'boolean') { sets.push('hidden = :h'); vals[':h'] = body.hidden; }
    if (typeof body.player === 'string') { if (body.player && !PLAYERS.includes(body.player)) return res(400, { error: 'unknown player' }); sets.push('player = :p'); vals[':p'] = body.player; }
    if (!sets.length) return res(400, { error: 'nothing to change' });
    await db.send(new UpdateCommand({ TableName: T, Key: { pk, sk: 'DECK#' + id }, UpdateExpression: 'SET ' + sets.join(', '), ConditionExpression: 'attribute_exists(sk)', ExpressionAttributeValues: vals }))
      .catch(err => { if (err.name === 'ConditionalCheckFailedException') throw Object.assign(new Error('unknown deck'), { code: 404 }); throw err; });
    return res(200, { moxId: id, ...body });
  }
  if (route === 'POST /pods/{pod}/decks/sync') {
    if (!isAdmin) return res(403, { error: 'admin only' });
    if (!process.env.WATCHER_FN) return res(409, { error: 'The deck watcher is not set up yet' });
    await lambda.send(new InvokeCommand({ FunctionName: process.env.WATCHER_FN, InvocationType: 'Event' }));
    return res(202, { started: true });
  }

  return res(404, { error: 'not found' });
};

// ---------- player vaults and trades ----------
const tell = async (msg) => { if (process.env.BOT_FN) await lambda.send(new InvokeCommand({ FunctionName: process.env.BOT_FN, InvocationType: 'Event', Payload: Buffer.from(JSON.stringify({ task: 'trade', ...msg })) })).catch(err => console.error('notify', err)); };
async function vaultRoutes(route, claims, sub, body) {
  if (!process.env.VAULT_TABLE) return res(409, { error: 'Player vaults are not set up yet' });
  const me = discordIdOf(claims);
  if (!me) return res(403, { error: 'Sign in with Discord to use your vault and trades.' });
  const pv = playerVault({ db, VT: process.env.VAULT_TABLE, PT: T, pod: process.env.POD || 'ktl-2026' });
  const u = await db.send(new GetCommand({ TableName: T, Key: { pk: 'POD#' + (process.env.POD || 'ktl-2026'), sk: 'USER#' + sub } })).then(r => r.Item || {});
  const meName = u.player || String(claims.name || claims.preferred_username || 'Player');
  try {
    if (route === 'GET /vault/me') return res(200, { me: { id: me, name: meName, player: u.player || '' }, cards: await pv.list(me) });
    if (route === 'POST /vault/me') {
      if (body.action === 'bulk') {
        const r = await pv.bulk(me, meName, body.cards);
        const listed = r.added.filter(c => c.forTrade);
        if (listed.length && body.announce !== false) await tell({ kind: 'listed', owner: me, ownerName: meName, cards: listed.slice(0, 5).map(c => c.name), count: listed.length });
        return res(200, r);
      }
      if (body.action === 'update') {
        const { wasForTrade, unlisted, ...c } = await pv.update(me, String(body.cardId || ''), body);
        if (body.forTrade === true && !wasForTrade) await tell({ kind: 'listed', owner: me, ownerName: meName, cards: [c.name], count: 1, card: c });
        if (unlisted) await tell({ kind: 'unlisted', refs: [unlisted] });
        return res(200, c);
      }
      if (body.action === 'remove') { const r = await pv.remove(me, String(body.cardId || '')); if (r.unlisted) await tell({ kind: 'unlisted', refs: [r.unlisted] }); return res(200, { ok: true }); }
      if (body.action === 'parse-moxfield') return res(200, await playerVault.moxfieldDeck(body.url));
      return res(400, { error: 'unknown action' });
    }
    if (route === 'GET /trades') {
      const [board, mine, pts] = await Promise.all([pv.board(), pv.myTrades(me), u.player ? pv.pointsLeft(u.player) : null]);
      return res(200, { me: { id: me, name: meName, player: u.player || '', points: pts }, board, mine });
    }
    if (route === 'POST /trades') {
      const a = body.action, id = String(body.id || '');
      let t;
      if (a === 'request') t = await pv.request(me, meName, body);
      else if (a === 'accept' || a === 'decline') t = await pv.respond(me, id, a === 'accept');
      else if (a === 'cancel') t = await pv.cancel(me, id);
      else if (a === 'complete') { const r = await pv.complete(me, id); t = r.trade; if (!r.settled) { await tell({ kind: 'done-one', id: t.id, by: me }); return res(200, t); } if (r.unlisted.length) await tell({ kind: 'unlisted', refs: r.unlisted }); }
      else return res(400, { error: 'unknown action' });
      await tell({ kind: t.status, id: t.id, by: me });
      return res(200, t);
    }
  } catch (err) {
    if (err.code && err.code >= 400 && err.code < 600) return res(err.code, { error: err.message });
    throw err;
  }
  return res(404, { error: 'not found' });
}

// Surface known errors as their status code instead of a 500.
const inner = exports.handler;
exports.handler = async (e) => { try { return await inner(e); } catch (err) { if (err.code === 404) return res(404, { error: err.message }); console.error(err); return res(500, { error: 'server error' }); } };
