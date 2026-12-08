// KTL Discord bot. One Lambda, three jobs:
//  1. Interactions endpoint (Function URL): /battle start, /battle winner, and the buttons on slab entries.
//     Every request is checked against the app's Ed25519 public key before anything else happens.
//  2. Every minute: read new messages in the slab-entry channel, and for each [[Card Name]] reply with the
//     printings so the poster can confirm the one they own. Confirmed cards go into the vault.
//  3. Announcements from the site's API (winner picked, slab revealed) posted in the battle-request channel.
const crypto = require('crypto');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { SSMClient, GetParameterCommand } = require('@aws-sdk/client-ssm');
const battles = require('./battles.js');
const catalog = require('./catalog.json');

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const ssm = new SSMClient({});
const E = process.env;
const T = E.TABLE;
const pk = 'POD#' + E.POD;
const PLAYERS = catalog.players.map(p => p.name);
const ADMINS = String(E.ADMIN_DISCORD_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
const API = 'https://discord.com/api/v10';
const UA = 'KTLBot/1.0 (+https://ktl.gridconnectllc.com)';
const SITE = E.SITE_URL || 'https://ktl.gridconnectllc.com';
const EPHEMERAL = 64;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ---------- helpers ----------
let token;
const botToken = async () => token || (token = (await ssm.send(new GetParameterCommand({ Name: E.TOKEN_PARAM, WithDecryption: true }))).Parameter.Value);
async function discord(method, path, body, tries = 3) {
  const r = await fetch(API + path, { method, headers: { Authorization: 'Bot ' + await botToken(), 'User-Agent': UA, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 429 && tries > 0) { const j = await r.json().catch(() => ({})); await sleep((j.retry_after || 1) * 1000 + 100); return discord(method, path, body, tries - 1); }
  if (!r.ok) throw Object.assign(new Error(`Discord ${r.status} ${method} ${path.split('?')[0]}`), { status: r.status });
  return r.status === 204 ? null : r.json();
}
const q = async (prefix) => {
  const out = []; let k;
  do { const r = await db.send(new QueryCommand({ TableName: T, KeyConditionExpression: 'pk = :p AND begins_with(sk, :s)', ExpressionAttributeValues: { ':p': pk, ':s': prefix }, ExclusiveStartKey: k })); out.push(...r.Items); k = r.LastEvaluatedKey; } while (k);
  return out;
};
const reply = (data, ephemeral) => ({ statusCode: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 4, data: { ...data, flags: ephemeral ? EPHEMERAL : 0 } }) });
const update = (data) => ({ statusCode: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 7, data }) });
const json = (code, o) => ({ statusCode: code, headers: { 'content-type': 'application/json' }, body: JSON.stringify(o) });

function verify(event, raw) {
  const h = event.headers || {};
  const sig = h['x-signature-ed25519'], ts = h['x-signature-timestamp'];
  if (!sig || !ts || !E.PUBLIC_KEY) return false;
  try {
    const key = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(E.PUBLIC_KEY, 'hex')]), format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.from(ts + raw), key, Buffer.from(sig, 'hex'));
  } catch { return false; }
}

// Discord user -> the league player linked to that account on the site, else their server nickname.
async function nameFor(users, members, id) {
  const linked = (await q('USER#')).find(u => u.discordId === id && u.player);
  if (linked) return linked.player;
  const m = (members || {})[id] || {}, u = (users || {})[id] || {};
  return m.nick || u.global_name || u.username || 'Player';
}

// ---------- /battle ----------
async function battleCommand(i) {
  const sub = (i.data.options || [])[0] || {};
  const opts = Object.fromEntries((sub.options || []).map(o => [o.name, o.value]));
  const user = (i.member && i.member.user) || i.user || {};
  const resolved = i.data.resolved || {};

  if (sub.name === 'start') {
    if (E.BATTLE_CHANNEL_ID && i.channel_id !== E.BATTLE_CHANNEL_ID) return reply({ content: `Start battles in <#${E.BATTLE_CHANNEL_ID}>.` }, true);
    const ids = [...new Set(['player1', 'player2', 'player3', 'player4', 'player5', 'player6'].map(k => opts[k]).filter(Boolean))];
    if (ids.some(id => resolved.users && resolved.users[id] && resolved.users[id].bot)) return reply({ content: 'Bots can\'t battle. Pick people.' }, true);
    if (ids.length < 2) return reply({ content: 'A battle needs at least 2 different players.' }, true);
    const entrants = {};
    for (const id of ids) {
      let name = await nameFor(resolved.users, resolved.members, id);
      while (entrants[name]) name += '*';
      entrants[name] = { discordId: id, sub: '', at: new Date().toISOString() };
    }
    const id = crypto.randomBytes(6).toString('hex');
    const title = String(opts.title || 'Slab battle').slice(0, 80);
    await db.send(new PutCommand({ TableName: T, Item: { pk, sk: 'BATTLE#' + id, id, title, when: new Date().toLocaleString('en-US', { timeZone: 'America/Anchorage', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
      maxPlayers: ids.length, status: 'locked', source: 'discord', entrants, votes: {}, winner: '', prize: null, createdAt: new Date().toISOString(), startedBy: user.id || '', channelId: i.channel_id } }));
    return reply({
      content: `⚔️ **${title}** is locked in: ${ids.map(x => `<@${x}>`).join(', ')}\nPlay it out. When it's over, Tluv names the winner, and only the winner can reveal their slab on the site.`,
      embeds: [{ title: 'Open the Life Counter', url: `${SITE}/#/life`, color: 0xf4b942, description: `${Object.keys(entrants).length} players · prize: a random slab from the vault (${SITE}/#/vault)` }],
      allowed_mentions: { users: ids }
    });
  }

  if (sub.name === 'winner') {
    if (!ADMINS.includes(user.id)) return reply({ content: 'Only Tluv can name the winner.' }, true);
    const who = opts.player;
    const open = (await q('BATTLE#')).filter(b => b.status === 'locked' || b.status === 'open' || b.status === 'voting')
      .filter(b => Object.values(b.entrants || {}).some(e => e && e.discordId === who)).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    if (!open.length) return reply({ content: `<@${who}> isn't in a running battle.`, allowed_mentions: { users: [] } }, true);
    const b = open[0];
    const player = Object.keys(b.entrants).find(k => b.entrants[k].discordId === who);
    const r = await battles({ db, T, q: (_pk, p) => q(p), res: json, pk, claims: {}, isAdmin: true, sub: 'discord:' + user.id, PLAYERS, body: { action: 'set-winner', battleId: b.id, player } }).act();
    if (r.statusCode !== 200) return reply({ content: 'Could not set the winner: ' + JSON.parse(r.body).error }, true);
    const out = JSON.parse(r.body);
    return reply({ content: winnerText(b.title, who, out.prize), allowed_mentions: { users: [who] } });
  }
  return reply({ content: 'Unknown command.' }, true);
}
const winnerText = (title, id, prize) => `🏆 <@${id}> won **${title}**! ${prize ? `A sealed slab is waiting. Only you can reveal it: ${SITE}/#/life` : 'The vault is empty right now; Tluv will award a slab when one is added.'}`;

// ---------- [[card]] slab entries ----------
const FINISH = { nonfoil: 'Nonfoil', foil: 'Foil', etched: 'Etched foil' };
async function printings(query) {
  const [rawName, rawSet, rawNum] = query.split('|').map(s => s.trim());
  const named = await fetch('https://api.scryfall.com/cards/named?fuzzy=' + encodeURIComponent(rawName), { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!named.ok) return { error: `Scryfall couldn't find "${rawName}".` };
  const card = await named.json();
  let qs = `!"${card.name.split(' // ')[0]}" game:paper` + (rawSet ? ` set:${rawSet.toLowerCase()}` : '') + (rawNum ? ` cn:${rawNum}` : '');
  const r = await fetch('https://api.scryfall.com/cards/search?unique=prints&order=released&dir=desc&q=' + encodeURIComponent(qs), { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  const list = r.ok ? (await r.json()).data : [];
  if (!list.length) return { error: rawSet ? `No ${card.name} printing in set ${rawSet.toUpperCase()}${rawNum ? ' #' + rawNum : ''}.` : `No paper printings of ${card.name}.` };
  return {
    name: card.name,
    prints: list.slice(0, 25).map(c => { const f = c.image_uris ? c : (c.card_faces || [])[0] || {}; const b = (c.card_faces || [])[1];
      return { id: c.id, set: (c.set || '').toUpperCase(), setName: c.set_name || '', number: c.collector_number || '', finishes: c.finishes || ['nonfoil'], promo: (c.promo_types || []).join(', '),
        image: f.image_uris ? f.image_uris.large : '', imageBack: b && b.image_uris ? b.image_uris.large : '', year: (c.released_at || '').slice(0, 4) }; })
  };
}
function entryMessage(p, pick, note) {
  const c = p.prints[pick];
  const rows = [];
  if (p.prints.length > 1) rows.push({ type: 1, components: [{ type: 3, custom_id: `slab:print:${p.id}`, placeholder: 'Pick the printing you own',
    options: p.prints.map((x, k) => ({ label: `${x.setName}`.slice(0, 90), description: `${x.set} #${x.number}${x.promo ? ' · ' + x.promo : ''} · ${x.year}`.slice(0, 95), value: String(k), default: k === pick })) }] });
  rows.push({ type: 1, components: [...c.finishes.slice(0, 3).map(f => ({ type: 2, style: 3, custom_id: `slab:ok:${p.id}:${f}`, label: `Add ${FINISH[f] || f}` })),
    { type: 2, style: 4, custom_id: `slab:no:${p.id}`, label: 'Not mine' }] });
  return {
    content: note || `<@${p.discordId}> is this the card you own? Pick the printing, then the finish.`,
    embeds: [{ title: p.name, description: `${c.setName} (${c.set} #${c.number})${c.promo ? `\n${c.promo}` : ''}\nOnly <@${p.discordId}> can confirm.`, image: { url: c.image }, color: 0x3d8bff }],
    components: rows, allowed_mentions: { users: [p.discordId] }
  };
}

async function slabPoll() {
  if (!E.SLAB_CHANNEL_ID) return { skipped: true };
  const curKey = { pk, sk: 'CURSOR#slab' };
  const cur = (await db.send(new GetCommand({ TableName: T, Key: curKey }))).Item;
  if (!cur) { // first run: start from now, don't replay old messages
    const last = await discord('GET', `/channels/${E.SLAB_CHANNEL_ID}/messages?limit=1`);
    await db.send(new PutCommand({ TableName: T, Item: { ...curKey, after: last[0] ? last[0].id : '0' } }));
    return { started: true };
  }
  const msgs = (await discord('GET', `/channels/${E.SLAB_CHANNEL_ID}/messages?limit=50&after=${cur.after}`)).sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
  let handled = 0;
  for (const m of msgs) {
    if (!m.author || m.author.bot) continue;
    const asks = [...(m.content || '').matchAll(/\[\[([^\]]{2,80})\]\]/g)].map(x => x[1]).slice(0, 3);
    for (const [k, ask] of asks.entries()) {
      const found = await printings(ask);
      if (found.error) { await discord('POST', `/channels/${m.channel_id}/messages`, { content: found.error, message_reference: { message_id: m.id }, allowed_mentions: { parse: [] } }); continue; }
      const p = { id: `${m.id}-${k}`, discordId: m.author.id, authorName: m.member && m.member.nick || m.author.global_name || m.author.username, ...found, pick: 0 };
      await db.send(new PutCommand({ TableName: T, Item: { pk, sk: 'PENDING#' + p.id, ...p, at: new Date().toISOString() } }));
      await discord('POST', `/channels/${m.channel_id}/messages`, { ...entryMessage(p, 0), message_reference: { message_id: m.id } });
      handled++;
      await sleep(150);
    }
  }
  if (msgs.length) await db.send(new PutCommand({ TableName: T, Item: { ...curKey, after: msgs[msgs.length - 1].id } }));
  return { read: msgs.length, handled };
}

async function slabButton(i) {
  const [, act, id, finish] = i.data.custom_id.split(':');
  const user = (i.member && i.member.user) || i.user || {};
  const p = (await db.send(new GetCommand({ TableName: T, Key: { pk, sk: 'PENDING#' + id } }))).Item;
  if (!p) return reply({ content: 'This entry has expired. Post the [[card]] again.' }, true);
  if (user.id !== p.discordId) return reply({ content: `Only <@${p.discordId}> can confirm this one.`, allowed_mentions: { parse: [] } }, true);
  if (act === 'print') {
    const pick = Number(i.data.values[0]) || 0;
    await db.send(new UpdateCommand({ TableName: T, Key: { pk, sk: 'PENDING#' + id }, UpdateExpression: 'SET pick = :k', ExpressionAttributeValues: { ':k': pick } }));
    return update(entryMessage(p, pick));
  }
  if (act === 'no') {
    await db.send(new DeleteCommand({ TableName: T, Key: { pk, sk: 'PENDING#' + id } }));
    return update({ content: `Skipped. Post another [[card]] any time.`, embeds: [], components: [], allowed_mentions: { parse: [] } });
  }
  if (act === 'ok') {
    const c = p.prints[p.pick || 0];
    const vid = crypto.randomBytes(6).toString('hex');
    const linked = (await q('USER#')).find(u => u.discordId === p.discordId && u.player);
    await db.send(new PutCommand({ TableName: T, Item: { pk, sk: 'VAULT#' + vid, id: vid, name: p.name, set: c.set, setName: c.setName, number: c.number, image: c.image, imageBack: c.imageBack,
      finish: FINISH[finish] || finish || '', note: c.promo || '', status: 'available', addedAt: new Date().toISOString(), ownerDiscordId: p.discordId, ownerName: linked ? linked.player : p.authorName, source: 'discord' } }));
    await db.send(new DeleteCommand({ TableName: T, Key: { pk, sk: 'PENDING#' + id } }));
    return update({ content: `✅ Added to the vault by <@${p.discordId}>: **${p.name}** · ${c.setName} (${c.set} #${c.number}) · ${FINISH[finish] || finish}\nSee everything up for grabs: ${SITE}/#/vault`,
      embeds: [{ title: p.name, image: { url: c.image }, color: 0x3ddc97 }], components: [], allowed_mentions: { parse: [] } });
  }
  return reply({ content: 'Unknown button.' }, true);
}

// ---------- announcements from the site ----------
async function announceFromSite(ev) {
  if (!E.BATTLE_CHANNEL_ID) return;
  const b = ev.battle || {};
  const who = b.winnerDiscordId ? `<@${b.winnerDiscordId}>` : `**${b.winner}**`;
  const content = ev.kind === 'winner' ? winnerText(b.title, b.winnerDiscordId, b.prize).replace(`<@${b.winnerDiscordId}>`, who)
    : `✨ ${who} revealed their slab from **${b.title}**: **${b.prize ? b.prize.name : 'a mystery card'}**${b.prize ? ` (${b.prize.set} #${b.prize.number}${b.prize.finish ? ', ' + b.prize.finish : ''})` : ''}`;
  await discord('POST', `/channels/${b.channelId || E.BATTLE_CHANNEL_ID}/messages`, { content, embeds: ev.kind === 'revealed' && b.prize ? [{ title: b.prize.name, image: { url: b.prize.image }, color: 0xf4b942 }] : [],
    allowed_mentions: { users: b.winnerDiscordId ? [b.winnerDiscordId] : [] } });
}

// ---------- entry ----------
exports.handler = async (event) => {
  if (event && event.task === 'slab-poll') return slabPoll();
  if (event && event.task === 'announce') { await announceFromSite(event); return { ok: true }; }
  if (!event || !event.requestContext || !event.requestContext.http) return { ignored: true };
  const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '');
  if (!verify(event, raw)) return { statusCode: 401, body: 'invalid request signature' };
  const i = JSON.parse(raw);
  try {
    if (i.type === 1) return json(200, { type: 1 }); // Discord's endpoint check
    if (i.type === 2 && i.data.name === 'battle') return await battleCommand(i);
    if (i.type === 3 && String(i.data.custom_id).startsWith('slab:')) return await slabButton(i);
    return reply({ content: 'Not sure what to do with that.' }, true);
  } catch (e) {
    console.error(e);
    return reply({ content: 'Something went wrong on our side. Try again in a moment.' }, true);
  }
};
exports._test = { verify, printings, entryMessage, slabPoll };
