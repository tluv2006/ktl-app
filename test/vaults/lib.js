// Test harness: real DynamoDB semantics (moto server), real API and bot handlers, fake Scryfall/Discord/Moxfield.
const path = require('path'), fs = require('fs'), crypto = require('crypto');
const REPO = path.resolve(__dirname, '../..');
const B = path.join(require('os').tmpdir(), 'ktl-vault-test-build');
process.env.AWS_REGION = 'us-east-1'; process.env.AWS_ACCESS_KEY_ID = 'test'; process.env.AWS_SECRET_ACCESS_KEY = 'test';
process.env.AWS_ENDPOINT_URL_DYNAMODB = process.env.AWS_ENDPOINT_URL_DYNAMODB || 'http://127.0.0.1:5011';
const RUN = Date.now().toString(36);
const E = { TABLE: 'ktl-' + RUN, VAULT_TABLE: 'pv-' + RUN, POD: 'ktl-2026', BOT_FN: 'bot', SELF_FN: 'bot', GUILD_ID: 'g', TOKEN_PARAM: '/x', SITE_URL: 'https://ktl.example',
  SLAB_CHANNEL_ID: 'C_SLAB', BATTLE_CHANNEL_ID: 'C_BATTLE', VAULTS_CHANNEL_ID: 'C_VAULTS', REQUESTS_CHANNEL_ID: 'C_REQ', TRADES_CHANNEL_ID: 'C_TRADES', ADMIN_DISCORD_IDS: '1174175901014032457' };
const keys = crypto.generateKeyPairSync('ed25519');
E.PUBLIC_KEY = keys.publicKey.export({ format: 'der', type: 'spki' }).slice(-32).toString('hex');
Object.assign(process.env, E);

// Assemble the two Lambda packages exactly as the deploy scripts zip them.
fs.rmSync(B, { recursive: true, force: true });
for (const [dir, files] of Object.entries({ api: ['api/index.js', 'api/battles.js', 'api/playervault.js', 'api/catalog.json', 'api/package.json'], bot: ['bot/index.js', 'bot/package.json', 'api/battles.js', 'api/playervault.js', 'api/catalog.json'] })) {
  fs.mkdirSync(path.join(B, dir), { recursive: true });
  for (const f of files) fs.copyFileSync(path.join(REPO, f), path.join(B, dir, path.basename(f)));
}

// ---- fake Scryfall from real card data cached by Deck Lab ----
const cache = JSON.parse(fs.readFileSync(path.join(__dirname, 'cards.json')));
const SETNAME = { cmm: 'Commander Masters', soc: 'Secrets of Strixhaven Commander', otj: 'Outlaws of Thunder Junction', m21: 'Core Set 2021' };
const SF = Object.values(cache).filter(c => c.img && c.img.normal && /front\/.\/.\/([0-9a-f-]{36})/.test(c.img.normal)).map((c, k) => ({
  object: 'card', id: /front\/.\/.\/([0-9a-f-]{36})/.exec(c.img.normal)[1], name: c.name, set: c.set, set_name: SETNAME[c.set] || c.set.toUpperCase(), collector_number: String(c.cn),
  finishes: ['nonfoil', 'foil'], rarity: ['common', 'uncommon', 'rare', 'mythic'][k % 4], image_uris: { normal: c.img.normal, large: c.img.normal },
  prices: { usd: (1 + (k * 37 % 400) / 10).toFixed(2), usd_foil: (2 + (k * 53 % 600) / 10).toFixed(2) }, released_at: '2024-01-01'
}));
const low = s => String(s || '').toLowerCase();
const byName = n => SF.find(c => low(c.name) === low(n) || low(c.name).split(' // ')[0] === low(n));

const discordLog = []; let msgSeq = 1000;
const channelMsgs = {}; // channelId -> messages the poller should read
const moxDecks = {};
global.fetch = async (url, opts = {}) => {
  const u = new URL(url), method = opts.method || 'GET';
  const ok = (j, status = 200) => ({ ok: status < 400, status, json: async () => j, text: async () => JSON.stringify(j) });
  if (u.host === 'api.scryfall.com') {
    if (u.pathname === '/cards/collection') {
      const ids = JSON.parse(opts.body).identifiers;
      if (ids.length > 75) return ok({ details: 'too many' }, 400);
      const data = [], not_found = [];
      for (const i of ids) {
        const c = i.id ? SF.find(x => x.id === i.id) : i.collector_number ? SF.find(x => x.set === i.set && x.collector_number === i.collector_number) : i.set ? SF.find(x => x.set === i.set && byName(i.name) && x.name === byName(i.name).name) : byName(i.name);
        if (c) data.push(c); else not_found.push(i);
      }
      return ok({ data, not_found });
    }
    if (u.pathname === '/cards/named') { const c = byName(u.searchParams.get('fuzzy') || u.searchParams.get('exact')); return c ? ok(c) : ok({}, 404); }
    if (u.pathname === '/cards/search') { const m = /!"([^"]+)"/.exec(u.searchParams.get('q')); const list = SF.filter(c => m && c.name === m[1]); return list.length ? ok({ data: list }) : ok({}, 404); }
  }
  if (u.host === 'api2.moxfield.com') { const id = u.pathname.split('/').pop(); return moxDecks[id] ? ok(moxDecks[id]) : ok({}, 404); }
  if (u.host === 'discord.com') {
    const p = u.pathname.replace('/api/v10', ''), body = opts.body ? JSON.parse(opts.body) : null;
    discordLog.push({ method, path: p, body });
    if (method === 'POST' && p === '/users/@me/channels') return ok({ id: 'DM_' + body.recipient_id });
    if (method === 'GET' && /\/channels\/[^/]+\/messages/.test(p)) {
      const ch = p.split('/')[2], after = u.searchParams.get('after');
      const list = (channelMsgs[ch] || []).filter(m => !after || BigInt(m.id) > BigInt(after));
      return ok(u.searchParams.get('limit') === '1' ? list.slice(-1) : list);
    }
    if (method === 'POST' && /\/messages$/.test(p)) return ok({ id: String(++msgSeq), channel_id: p.split('/')[2] });
    if (method === 'PATCH') return ok({ id: p.split('/').pop() });
    return ok({});
  }
  throw new Error('unexpected fetch ' + url);
};

// ---- AWS patches: SSM token, Lambda invoke -> run the bot handler in-process ----
const NODE = process.env.SDK_MODULES || path.join(__dirname, 'node_modules');
const req = (m) => require(path.join(NODE, m));
const { SSMClient } = req('@aws-sdk/client-ssm');
SSMClient.prototype.send = async () => ({ Parameter: { Value: 'x'.repeat(60) } });
const { LambdaClient } = req('@aws-sdk/client-lambda');
const pending = [];
LambdaClient.prototype.send = async (cmd) => { const ev = JSON.parse(Buffer.from(cmd.input.Payload).toString()); pending.push(bot().handler(ev)); return { StatusCode: 202 }; };
const settle = async () => { while (pending.length) await pending.shift(); };

require('module').Module._initPaths();
process.env.NODE_PATH = NODE; require('module').Module._initPaths();
const api = () => require(path.join(B, 'api/index.js'));
const bot = () => require(path.join(B, 'bot/index.js'));

const { DynamoDBClient, CreateTableCommand, UpdateTimeToLiveCommand } = req('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, PutCommand, QueryCommand, GetCommand, UpdateCommand } = req('@aws-sdk/lib-dynamodb');
const raw = new DynamoDBClient({}); const db = DynamoDBDocumentClient.from(raw);
async function tables() {
  const A = (n) => ({ AttributeName: n, AttributeType: 'S' });
  await raw.send(new CreateTableCommand({ TableName: E.TABLE, BillingMode: 'PAY_PER_REQUEST', AttributeDefinitions: [A('pk'), A('sk')], KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'sk', KeyType: 'RANGE' }] }));
  await raw.send(new CreateTableCommand({ TableName: E.VAULT_TABLE, BillingMode: 'PAY_PER_REQUEST', AttributeDefinitions: [A('pk'), A('sk'), A('gsi1pk'), A('gsi1sk')],
    KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'sk', KeyType: 'RANGE' }],
    GlobalSecondaryIndexes: [{ IndexName: 'trade', KeySchema: [{ AttributeName: 'gsi1pk', KeyType: 'HASH' }, { AttributeName: 'gsi1sk', KeyType: 'RANGE' }], Projection: { ProjectionType: 'ALL' } }] }));
  await raw.send(new UpdateTimeToLiveCommand({ TableName: E.VAULT_TABLE, TimeToLiveSpecification: { AttributeName: 'expires', Enabled: true } }));
}

// ---- callers ----
const PEOPLE = {
  jaxon: { discord: '200000000000000001', sub: 'sub-jaxon', name: 'Jax', player: 'Jaxon' },
  josiah: { discord: '200000000000000002', sub: 'sub-josiah', name: 'Josiah K', player: 'Josiah' },
  trace: { discord: '200000000000000003', sub: 'sub-trace', name: 'Trace D', player: '' },
  emailUser: { discord: '', sub: 'sub-email', name: 'Email Only', player: '' }
};
async function link() {
  for (const p of Object.values(PEOPLE)) await db.send(new PutCommand({ TableName: E.TABLE, Item: { pk: 'POD#' + E.POD, sk: 'USER#' + p.sub, name: p.name, discordId: p.discord, player: p.player } }));
}
const claimsOf = (p) => ({ sub: p.sub, name: p.name, 'cognito:username': p.discord ? 'Discord_' + p.discord : p.sub });
async function call(who, routeKey, body) {
  const r = await api().handler({ routeKey, requestContext: { authorizer: { jwt: { claims: claimsOf(who) } } }, body: body ? JSON.stringify(body) : undefined });
  await settle();
  return { status: r.statusCode, body: JSON.parse(r.body) };
}
function signed(obj) {
  const raw = JSON.stringify(obj), ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto.sign(null, Buffer.from(ts + raw), keys.privateKey).toString('hex');
  return { requestContext: { http: { method: 'POST' } }, headers: { 'x-signature-ed25519': sig, 'x-signature-timestamp': ts }, body: raw };
}
async function interact(who, data, type = 2, extra = {}) {
  const r = await bot().handler(signed({ type, data, member: { user: { id: who.discord, username: who.name }, nick: who.name }, channel_id: 'C_ANY', ...extra }));
  await settle();
  return JSON.parse(r.body);
}
module.exports = { E, SF, byName, db, tables, link, call, interact, signed, bot, api, settle, discordLog, channelMsgs, moxDecks, PEOPLE, QueryCommand, GetCommand, PutCommand, UpdateCommand, keys };
