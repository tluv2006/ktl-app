// Runs the real API handler (api/index.js) against an in-memory DynamoDB stand-in.
// Usage: node api/build.mjs && node --test api/test/tournament.test.js
const test = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');

// ---- in-memory DynamoDB ----
const table = new Map(); // key "pk|sk" -> item
const key = (k) => k.pk + '|' + k.sk;
class Cmd { constructor(input) { this.input = input; } }
class PutCommand extends Cmd {} class GetCommand extends Cmd {} class QueryCommand extends Cmd {} class DeleteCommand extends Cmd {} class UpdateCommand extends Cmd {}
const fakeDb = { async send(c) {
  const i = c.input;
  if (c instanceof PutCommand) { table.set(key(i.Item), structuredClone(i.Item)); return {}; }
  if (c instanceof GetCommand) { const it = table.get(key(i.Key)); return { Item: it && structuredClone(it) }; }
  if (c instanceof DeleteCommand) { table.delete(key(i.Key)); return {}; }
  if (c instanceof QueryCommand) { const p = i.ExpressionAttributeValues[':p'], s = i.ExpressionAttributeValues[':s']; return { Items: [...table.values()].filter(x => x.pk === p && x.sk.startsWith(s)).map(x => structuredClone(x)) }; }
  if (c instanceof UpdateCommand) { const k = key(i.Key); const cur = table.get(k) || { ...i.Key }; const v = i.ExpressionAttributeValues || {}; const n = i.ExpressionAttributeNames || {};
    for (const part of i.UpdateExpression.replace(/^SET /, '').split(', ')) { const [a, b] = part.split(' = '); cur[n[a] || a] = v[b]; } table.set(k, cur); return {}; }
  throw new Error('unexpected command');
} };
const stubs = {
  '@aws-sdk/client-dynamodb': { DynamoDBClient: class {} },
  '@aws-sdk/lib-dynamodb': { DynamoDBDocumentClient: { from: () => fakeDb }, PutCommand, GetCommand, QueryCommand, DeleteCommand, UpdateCommand },
  '@aws-sdk/client-lambda': { LambdaClient: class { async send() {} }, InvokeCommand: class {} }
};
const load = Module._load;
Module._load = function (req, ...rest) { return stubs[req] || load.call(this, req, ...rest); };
process.env.TABLE = 'test';
const { handler } = require('../index.js');

const POD = 'ktl-2026', PK = 'POD#' + POD;
const call = async (routeKey, { body, sub, admin, name } = {}) => {
  const claims = sub ? { sub, name: name || sub, 'cognito:groups': admin ? '[admin]' : '' } : {};
  const r = await handler({ routeKey, pathParameters: { pod: POD }, body: body ? JSON.stringify(body) : undefined, requestContext: { authorizer: sub ? { jwt: { claims } } : undefined } });
  return { status: r.statusCode, body: JSON.parse(r.body) };
};
const link = (sub, player) => table.set(PK + '|USER#' + sub, { pk: PK, sk: 'USER#' + sub, player });

test.beforeEach(() => {
  table.clear();
  link('host', 'Uncle T'); link('jax', 'Jaxon'); link('jo', 'Josiah'); link('kobe', '');
  table.set(PK + '|DECK#abc', { pk: PK, sk: 'DECK#abc', moxId: 'abc', name: 'Vamps', commander: 'Edgar Markov', art: 'https://example.test/a.jpg', player: 'Uncle T' });
  table.set(PK + '|DECK#def', { pk: PK, sk: 'DECK#def', moxId: 'def', name: 'Vivi slap', commander: 'Vivi Ornitier', player: 'Josiah' });
  table.set(PK + '|DECK#hid', { pk: PK, sk: 'DECK#hid', moxId: 'hid', name: 'Hidden', hidden: true });
});

test('leader points: everyone starts at 0, public read needs no sign-in', async () => {
  const r = await call('GET /pods/{pod}/leader');
  assert.equal(r.status, 200);
  assert.deepEqual(Object.values(r.body.totals), [0, 0, 0, 0, 0, 0]);
  assert.equal(r.body.entries.length, 0);
});

test('leader points: only the admin can add', async () => {
  const r = await call('POST /pods/{pod}/leader', { sub: 'jax', body: { action: 'add', player: 'Jaxon', points: 50 } });
  assert.equal(r.status, 403);
});

test('leader points: admin adds draft results, totals add up, a new name joins the board', async () => {
  for (const [player, points] of [['Jaxon', 8], ['Uncle T', 6], ['Josiah', 6], ['Jacob', 2]]) {
    const r = await call('POST /pods/{pod}/leader', { sub: 'host', admin: true, name: 'Tluv', body: { action: 'add', player, points, event: 'Mystery Booster sealed draft' } });
    assert.equal(r.status, 201);
  }
  const r = await call('GET /pods/{pod}/leader');
  assert.equal(r.body.totals.Jaxon, 8); assert.equal(r.body.totals['Uncle T'], 6); assert.equal(r.body.totals.Josiah, 6); assert.equal(r.body.totals.Jacob, 2);
  assert.equal(r.body.totals.Kobe, 0);
  assert.equal(r.body.entries[0].byName, 'Tluv');
  assert.equal(r.body.entries[0].event, 'Mystery Booster sealed draft');
});

test('leader points: a correction can be negative, an entry can be removed, bad points are refused', async () => {
  await call('POST /pods/{pod}/leader', { sub: 'host', admin: true, body: { action: 'add', player: 'Josiah', points: 6 } });
  let r = await call('POST /pods/{pod}/leader', { sub: 'host', admin: true, body: { action: 'add', player: 'Josiah', points: -2, note: 'fix' } });
  assert.equal(r.body.totals.Josiah, 4);
  r = await call('POST /pods/{pod}/leader', { sub: 'host', admin: true, body: { action: 'remove', id: r.body.entries[1].id } });
  assert.equal(r.body.totals.Josiah, 6);
  for (const points of [0, 1.5, 'x', 500]) {
    r = await call('POST /pods/{pod}/leader', { sub: 'host', admin: true, body: { action: 'add', player: 'Josiah', points } });
    assert.equal(r.status, 400, 'points ' + points);
  }
});

test('leader points never change the yearly league points in the shop', async () => {
  const before = await call('GET /pods/{pod}/shop', { sub: 'jax' });
  await call('POST /pods/{pod}/leader', { sub: 'host', admin: true, body: { action: 'add', player: 'Jaxon', points: 8 } });
  const after = await call('GET /pods/{pod}/shop', { sub: 'jax' });
  assert.deepEqual(after.body.balances, before.body.balances);
  assert.equal(after.body.balances.Jaxon.left, 167);
});

test('votes: closed by default, sign-in required', async () => {
  assert.equal((await call('GET /pods/{pod}/votes')).status, 401);
  const r = await call('GET /pods/{pod}/votes', { sub: 'jax' });
  assert.equal(r.status, 200);
  assert.equal(r.body.open, false);
  assert.deepEqual(r.body.categories.map(c => c.name), ['Top art', 'Top deck to play with', 'Top deck to play against', 'Top player to play']);
  const ids = r.body.choices.decks.map(d => d.id);
  assert.ok(ids.includes('abc') && ids.includes('def') && !ids.includes('hid')); // forum decks in, hidden ones left out
  assert.equal(r.body.results, null);
  const v = await call('POST /pods/{pod}/votes', { sub: 'jax', body: { action: 'vote', category: 'art', choice: 'abc' } });
  assert.equal(v.status, 409);
});

test('votes: only the admin opens voting; players vote once per category and can change it', async () => {
  assert.equal((await call('POST /pods/{pod}/votes', { sub: 'jax', body: { action: 'state', open: true } })).status, 403);
  assert.equal((await call('POST /pods/{pod}/votes', { sub: 'host', admin: true, body: { action: 'state', open: true } })).status, 200);
  await call('POST /pods/{pod}/votes', { sub: 'jax', body: { action: 'vote', category: 'deck-with', choice: 'abc' } });
  await call('POST /pods/{pod}/votes', { sub: 'jax', body: { action: 'vote', category: 'deck-with', choice: 'def' } });
  await call('POST /pods/{pod}/votes', { sub: 'jo', body: { action: 'vote', category: 'deck-with', choice: 'def' } });
  const mine = await call('GET /pods/{pod}/votes', { sub: 'jax' });
  assert.deepEqual(mine.body.mine, { 'deck-with': 'def' });
  assert.equal(mine.body.voters, 2);
  assert.equal(mine.body.results, null, 'players do not see results before the reveal');
  const host = await call('GET /pods/{pod}/votes', { sub: 'host', admin: true });
  assert.deepEqual(host.body.results['deck-with'], [{ choice: 'def', votes: 2 }]);
});

test('votes: no voting for yourself, bad picks refused, unlinked accounts refused', async () => {
  await call('POST /pods/{pod}/votes', { sub: 'host', admin: true, body: { action: 'state', open: true } });
  let r = await call('POST /pods/{pod}/votes', { sub: 'jax', body: { action: 'vote', category: 'player', choice: 'Jaxon' } });
  assert.equal(r.status, 400);
  r = await call('POST /pods/{pod}/votes', { sub: 'jax', body: { action: 'vote', category: 'player', choice: 'Nobody' } });
  assert.equal(r.status, 400);
  r = await call('POST /pods/{pod}/votes', { sub: 'jax', body: { action: 'vote', category: 'deck-against', choice: 'hid' } });
  assert.equal(r.status, 400);
  r = await call('POST /pods/{pod}/votes', { sub: 'kobe', body: { action: 'vote', category: 'player', choice: 'Jaxon' } });
  assert.equal(r.status, 403);
  r = await call('POST /pods/{pod}/votes', { sub: 'jax', body: { action: 'vote', category: 'player', choice: 'Josiah' } });
  assert.equal(r.status, 200);
});

test('votes: reveal shows results to everyone; closing stops new votes', async () => {
  await call('POST /pods/{pod}/votes', { sub: 'host', admin: true, body: { action: 'state', open: true } });
  await call('POST /pods/{pod}/votes', { sub: 'jo', body: { action: 'vote', category: 'player', choice: 'Uncle T' } });
  await call('POST /pods/{pod}/votes', { sub: 'host', admin: true, body: { action: 'state', open: false, reveal: true } });
  const r = await call('GET /pods/{pod}/votes', { sub: 'jax' });
  assert.deepEqual(r.body.results.player, [{ choice: 'Uncle T', votes: 1 }]);
  const late = await call('POST /pods/{pod}/votes', { sub: 'jax', body: { action: 'vote', category: 'player', choice: 'Josiah' } });
  assert.equal(late.status, 409);
});

test('votes: open until the end of Dec 29 Alaska time, then closed by itself', async (t) => {
  await call('POST /pods/{pod}/votes', { sub: 'host', admin: true, body: { action: 'state', open: true } });
  const real = Date.now;
  t.after(() => { Date.now = real; });
  Date.now = () => Date.parse('2026-12-29T23:00:00-09:00'); // 11 PM Dec 29 in Alaska
  let r = await call('GET /pods/{pod}/votes', { sub: 'jax' });
  assert.equal(r.body.closesAt, '2026-12-30T08:59:59Z');
  assert.equal(r.body.open, true);
  assert.equal((await call('POST /pods/{pod}/votes', { sub: 'jax', body: { action: 'vote', category: 'player', choice: 'Josiah' } })).status, 200);
  assert.equal((await call('POST /pods/{pod}/votes', { sub: 'jax', body: { action: 'vote', category: 'player', choice: 'Uncle T' } })).status, 200, 'still changeable');
  Date.now = () => Date.parse('2026-12-30T00:01:00-09:00'); // just after midnight
  r = await call('GET /pods/{pod}/votes', { sub: 'jax' });
  assert.equal(r.body.open, false);
  assert.equal((await call('POST /pods/{pod}/votes', { sub: 'jax', body: { action: 'vote', category: 'player', choice: 'Josiah' } })).status, 409);
  assert.deepEqual(r.body.mine, { player: 'Uncle T' });
});

test('votes: built-in decks are listed under their owner and can be voted for', async () => {
  const catalog = require('../catalog.json');
  await call('POST /pods/{pod}/votes', { sub: 'host', admin: true, body: { action: 'state', open: true, closesAt: '2099-01-01T00:00:00Z' } });
  table.delete(PK + '|DECK#abc');
  const r = await call('GET /pods/{pod}/votes', { sub: 'jax' });
  for (const d of catalog.decks) assert.equal(r.body.choices.decks.find(x => x.id === d.id).player, d.player);
  assert.equal(new Set(r.body.choices.decks.map(d => d.id)).size, r.body.choices.decks.length, 'ids are unique');
  const noLink = catalog.decks.find(d => d.id.includes(':'));
  assert.equal((await call('POST /pods/{pod}/votes', { sub: 'jax', body: { action: 'vote', category: 'art', choice: noLink.id } })).status, 200);
});

test('votes: the host can move the closing time or close early', async () => {
  await call('POST /pods/{pod}/votes', { sub: 'host', admin: true, body: { action: 'state', open: true, closesAt: '2026-12-31T08:59:59Z' } });
  let r = await call('GET /pods/{pod}/votes', { sub: 'jax' });
  assert.equal(r.body.closesAt, '2026-12-31T08:59:59.000Z');
  assert.equal((await call('POST /pods/{pod}/votes', { sub: 'host', admin: true, body: { action: 'state', closesAt: 'soon' } })).status, 400);
  await call('POST /pods/{pod}/votes', { sub: 'host', admin: true, body: { action: 'state', open: false } });
  assert.equal((await call('POST /pods/{pod}/votes', { sub: 'jax', body: { action: 'vote', category: 'player', choice: 'Josiah' } })).status, 409);
});
