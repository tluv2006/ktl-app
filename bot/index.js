// KTL Discord bot. One Lambda, four jobs (the fourth: player vaults and trades, see the end of this file):
//  1. Interactions endpoint (Function URL): /battle start, /battle winner, and the buttons on slab entries.
//     Every request is checked against the app's Ed25519 public key before anything else happens.
//  2. Every minute: read new messages in the slab-entry channel, and for each [[Card Name]] reply with the
//     printings so the poster can confirm the one they own. Confirmed cards go into the vault.
//  3. Announcements from the site's API (winner picked, slab revealed) posted in the battle-request channel.
const crypto = require('crypto');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { SSMClient, GetParameterCommand } = require('@aws-sdk/client-ssm');
const { LambdaClient, InvokeCommand } = require('@aws-sdk/client-lambda');
const battles = require('./battles.js');
const catalog = require('./catalog.json');
const playerVault = require('./playervault.js');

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
  const rows = [], pre = p.kind === 'pv' ? 'pv' : 'slab', qty = p.qty > 1 ? `${p.qty}× ` : '';
  if (p.prints.length > 1) rows.push({ type: 1, components: [{ type: 3, custom_id: `${pre}:print:${p.id}`, placeholder: 'Pick the printing you own',
    options: p.prints.map((x, k) => ({ label: `${x.setName}`.slice(0, 90), description: `${x.set} #${x.number}${x.promo ? ' · ' + x.promo : ''} · ${x.year}`.slice(0, 95), value: String(k), default: k === pick })) }] });
  rows.push({ type: 1, components: [...c.finishes.slice(0, 3).map(f => ({ type: 2, style: 3, custom_id: `${pre}:ok:${p.id}:${f}`, label: `Add ${qty}${FINISH[f] || f}` })),
    { type: 2, style: 4, custom_id: `${pre}:no:${p.id}`, label: 'Not mine' }] });
  return {
    content: note || (pre === 'pv' ? `<@${p.discordId}> adding ${qty}**${p.name}** to your vault. Pick the printing, then the finish.` : `<@${p.discordId}> is this the card you own? Pick the printing, then the finish.`),
    embeds: [{ title: p.name, description: `${c.setName} (${c.set} #${c.number})${c.promo ? `\n${c.promo}` : ''}\nOnly <@${p.discordId}> can confirm.`, image: { url: c.image }, color: 0x3d8bff }],
    components: rows, allowed_mentions: { users: [p.discordId] }
  };
}

async function slabPoll() {
  const out = {};
  if (E.SLAB_CHANNEL_ID) out.slab = await pollChannel(E.SLAB_CHANNEL_ID, 'slab');
  if (E.VAULTS_CHANNEL_ID && E.VAULT_TABLE) out.vaults = await pollChannel(E.VAULTS_CHANNEL_ID, 'pv').catch(e => { console.error('vaults poll', e); return { error: e.message }; });
  return out;
}
async function pollChannel(channelId, kind) {
  const curKey = { pk, sk: kind === 'pv' ? 'CURSOR#vaults' : 'CURSOR#slab' };
  const cur = (await db.send(new GetCommand({ TableName: T, Key: curKey }))).Item;
  if (!cur) { // first run: start from now, don't replay old messages
    const last = await discord('GET', `/channels/${channelId}/messages?limit=1`);
    await db.send(new PutCommand({ TableName: T, Item: { ...curKey, after: last[0] ? last[0].id : '0' } }));
    return { started: true };
  }
  const msgs = (await discord('GET', `/channels/${channelId}/messages?limit=50&after=${cur.after}`)).sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
  let handled = 0;
  for (const m of msgs) {
    if (!m.author || m.author.bot) continue;
    const asks = [...(m.content || '').matchAll(/\[\[([^\]]{2,80})\]\]/g)].map(x => x[1]).slice(0, 3);
    for (const [k, raw] of asks.entries()) {
      // In #vaults, "[[2x Sol Ring]]" or "[[2 Sol Ring]]" adds two copies.
      const qm = kind === 'pv' ? /^\s*(\d{1,3})\s*x?\s+(.+)$/i.exec(raw) : null;
      const ask = qm ? qm[2] : raw, qty = qm ? Math.max(1, Math.min(99, Number(qm[1]))) : 1;
      const found = await printings(ask);
      if (found.error) { await discord('POST', `/channels/${m.channel_id}/messages`, { content: found.error, message_reference: { message_id: m.id }, allowed_mentions: { parse: [] } }); continue; }
      const p = { id: `${m.id}-${k}`, kind, qty, discordId: m.author.id, authorName: m.member && m.member.nick || m.author.global_name || m.author.username, ...found, pick: 0 };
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

// ---------- player vaults and trades ----------
// The vault data lives in its own table (VAULT_TABLE); the rules are in playervault.js, shared with the site's API.
// Channels: #vaults (VAULTS_CHANNEL_ID) for [[card]] intake, #requests (REQUESTS_CHANNEL_ID) for trade requests with
// Accept/Decline buttons only the owner can use, #trades (TRADES_CHANNEL_ID) as the public feed of listings and done deals.
const lambda = new LambdaClient({});
const FL = playerVault.FINISH_LABEL;
const pv = () => playerVault({ db, VT: E.VAULT_TABLE, PT: T, pod: E.POD });
// Slow follow-ups (posts, DMs, message edits) run in a second, async invocation so buttons answer Discord within 3 seconds.
const later = (msg) => (E.SELF_FN ? lambda.send(new InvokeCommand({ FunctionName: E.SELF_FN, InvocationType: 'Event', Payload: Buffer.from(JSON.stringify({ task: 'trade', ...msg })) })) : tradeTask(msg));
const userOf = (i) => (i.member && i.member.user) || i.user || {};
const displayName = (i) => { const u = userOf(i); return nameFor({ [u.id]: u }, { [u.id]: i.member || {} }, u.id); };
const cardLine = (c) => `${c.qty > 1 ? c.qty + '× ' : ''}**${c.name}** · ${c.set} #${c.number}${c.finish !== 'nonfoil' ? ' · ' + (FL[c.finish] || c.finish) : ''}${c.forTrade ? ' 🔁' : ''}`;
const errText = (e) => { if (e.code >= 400 && e.code < 600) return e.message; throw e; };
const NONE = { parse: [] };

async function pvButton(i) {
  const [, act, id, finish] = i.data.custom_id.split(':');
  const user = userOf(i);
  const p = (await db.send(new GetCommand({ TableName: T, Key: { pk, sk: 'PENDING#' + id } }))).Item;
  if (!p) return reply({ content: 'This entry has expired. Post the [[card]] again.' }, true);
  if (user.id !== p.discordId) return reply({ content: `Only <@${p.discordId}> can add this one to their vault.`, allowed_mentions: NONE }, true);
  if (act === 'print') {
    const pick = Number(i.data.values[0]) || 0;
    await db.send(new UpdateCommand({ TableName: T, Key: { pk, sk: 'PENDING#' + id }, UpdateExpression: 'SET pick = :k', ExpressionAttributeValues: { ':k': pick } }));
    return update(entryMessage(p, pick));
  }
  if (act === 'no') {
    await db.send(new DeleteCommand({ TableName: T, Key: { pk, sk: 'PENDING#' + id } }));
    return update({ content: 'Skipped. Post another [[card]] any time.', embeds: [], components: [], allowed_mentions: NONE });
  }
  if (act === 'ok') {
    const c = p.prints[p.pick || 0];
    const name = await nameFor({}, {}, p.discordId).catch(() => p.authorName);
    let added;
    try {
      added = await pv().addResolved(p.discordId, name === 'Player' ? p.authorName : name, [{ sid: c.id, name: p.name, set: c.set, setName: c.setName, number: c.number, finish: finish || 'nonfoil', rarity: '', image: c.image, imageBack: c.imageBack, price: null, qty: p.qty || 1, forTrade: false }]);
    } catch (e) { return reply({ content: errText(e) }, true); }
    await db.send(new DeleteCommand({ TableName: T, Key: { pk, sk: 'PENDING#' + id } }));
    return update({ content: `✅ Added to <@${p.discordId}>'s vault: ${p.qty > 1 ? p.qty + '× ' : ''}**${p.name}** · ${c.setName} (${c.set} #${c.number}) · ${FINISH[finish] || finish}\nTrade is **off**. To offer it: \`/vault trade\` or ${SITE}/#/my-vault`,
      embeds: [{ title: p.name, image: { url: c.image }, color: 0x3ddc97 }],
      components: added && added[0] && !added[0].forTrade ? [{ type: 1, components: [btn(`pt:${added[0].id}`, '🔁 Put up for trade', 1)] }] : [], allowed_mentions: NONE });
  }
  return reply({ content: 'Unknown button.' }, true);
}

async function vaultAutocomplete(i) {
  const sub = (i.data.options || [])[0] || {};
  const focused = (sub.options || []).find(o => o.focused) || {};
  const typed = String(focused.value || '').toLowerCase();
  const cards = (await pv().list(userOf(i).id)).filter(c => !typed || c.name.toLowerCase().includes(typed)).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 25);
  return json(200, { type: 8, data: { choices: cards.map(c => ({ name: `${c.name} · ${c.set} #${c.number} · ${FL[c.finish] || c.finish}${c.qty > 1 ? ' ×' + c.qty : ''}${c.forTrade ? ' (for trade)' : ''}`.slice(0, 100), value: c.id })) } });
}

async function vaultCommand(i) {
  if (!E.VAULT_TABLE) return reply({ content: 'Player vaults are not set up yet.' }, true);
  const sub = (i.data.options || [])[0] || {};
  const opts = Object.fromEntries((sub.options || []).map(o => [o.name, o.value]));
  const me = userOf(i).id;
  const store = pv();
  const pick = async (val) => { const all = await store.list(me); const exact = all.filter(c => c.id === val); return exact.length ? exact : all.filter(c => c.name.toLowerCase() === String(val || '').toLowerCase()); };
  try {
    if (sub.name === 'show') {
      const cards = (await store.list(me)).sort((a, b) => a.name.localeCompare(b.name));
      if (!cards.length) return reply({ content: `Your vault is empty. Post cards like \`[[Sol Ring]]\` in ${E.VAULTS_CHANNEL_ID ? `<#${E.VAULTS_CHANNEL_ID}>` : '#vaults'}, or import a ManaBox or Moxfield CSV at ${SITE}/#/my-vault` }, true);
      const total = cards.reduce((a, c) => a + c.qty, 0), ft = cards.filter(c => c.forTrade).length;
      return reply({ content: `**Your vault:** ${total} cards (${cards.length} printings), ${ft} up for trade 🔁\n${cards.slice(0, 20).map(cardLine).join('\n')}${cards.length > 20 ? `\n…and ${cards.length - 20} more. \`/vault dm\` sends the full list.` : ''}\n${SITE}/#/my-vault`, allowed_mentions: NONE }, true);
    }
    if (sub.name === 'dm') {
      const cards = (await store.list(me)).sort((a, b) => a.name.localeCompare(b.name));
      const lines = cards.length ? cards.map(cardLine) : ['Your vault is empty.'];
      const chunks = []; let cur = `**Your KTL vault** (${cards.reduce((a, c) => a + c.qty, 0)} cards)\n`;
      for (const l of lines) { if ((cur + l).length > 1900) { chunks.push(cur); cur = ''; } cur += l + '\n'; }
      chunks.push(cur + `\n${SITE}/#/my-vault`);
      try {
        const dm = await discord('POST', '/users/@me/channels', { recipient_id: me });
        for (const c of chunks.slice(0, 8)) { await discord('POST', `/channels/${dm.id}/messages`, { content: c, allowed_mentions: NONE }); await sleep(200); }
        if (chunks.length > 8) await discord('POST', `/channels/${dm.id}/messages`, { content: `That's the first part. See the whole vault at ${SITE}/#/my-vault` });
      } catch { return reply({ content: 'I could not DM you. Allow direct messages from server members (Privacy Settings) and try again.' }, true); }
      return reply({ content: 'Sent your vault list to your DMs. 📬' }, true);
    }
    if (sub.name === 'trade') {
      const on = opts.on !== false;
      const hits = await pick(opts.card);
      if (!hits.length) return reply({ content: 'That card is not in your vault. Start typing and pick it from the list.' }, true);
      const done = [];
      for (const c of hits) done.push(await store.update(me, c.id, { forTrade: on }));
      const fresh = done.filter(c => !c.wasForTrade), gone = done.map(c => c.unlisted).filter(Boolean);
      if (on && fresh.length) await later({ kind: 'listed', owner: me, ownerName: fresh[0].ownerName || await displayName(i), cards: fresh.map(c => c.name).slice(0, 5), count: fresh.length, card: fresh.length === 1 ? fresh[0] : null });
      if (gone.length) await later({ kind: 'unlisted', refs: gone });
      return reply({ content: `${on ? '🔁 Up for trade' : 'Trade off'}: ${done.map(cardLine).join(', ')}${on ? `\nPeople can request it at ${SITE}/#/trades` : ''}`, allowed_mentions: NONE }, true);
    }
    if (sub.name === 'remove') {
      const hits = await pick(opts.card);
      if (!hits.length) return reply({ content: 'That card is not in your vault.' }, true);
      const rm = await store.remove(me, hits[0].id);
      if (rm.unlisted) await later({ kind: 'unlisted', refs: [rm.unlisted] });
      return reply({ content: `Removed from your vault: ${cardLine(hits[0])}`, allowed_mentions: NONE }, true);
    }
    if (sub.name === 'player') {
      const who = opts.user;
      const cards = (await store.board()).filter(c => c.owner === who).sort((a, b) => a.name.localeCompare(b.name));
      if (!cards.length) return reply({ content: `<@${who}> has nothing up for trade right now.`, allowed_mentions: NONE }, true);
      return reply({ content: `**<@${who}>'s cards up for trade:**\n${cards.slice(0, 25).map(cardLine).join('\n')}${cards.length > 25 ? `\n…and ${cards.length - 25} more.` : ''}\nRequest one at ${SITE}/#/trades`, allowed_mentions: NONE }, true);
    }
    if (sub.name === 'trades') {
      const ts = (await store.myTrades(me)).filter(t => ['requested', 'accepted'].includes(t.status));
      if (!ts.length) return reply({ content: `No open trades. Browse what's up for trade at ${SITE}/#/trades` }, true);
      return reply({ content: `**Your open trades**\n${ts.slice(0, 15).map(t => `• ${t.status === 'requested' ? '📨' : '🤝'} **${t.card.name}**: ${t.from.id === me ? `you asked ${t.to.name || `<@${t.to.id}>`}` : `${t.from.name} asked you`}, for ${store.offerText(t.offer)} (${t.status}${t.status === 'accepted' && (t.doneBy || []).includes(me) ? ', you marked done' : ''})`).join('\n')}\n${SITE}/#/trades`, allowed_mentions: NONE }, true);
    }
  } catch (e) { return reply({ content: errText(e) }, true); }
  return reply({ content: 'Unknown command.' }, true);
}

async function tradeButton(i) {
  if (!E.VAULT_TABLE) return reply({ content: 'Player vaults are not set up yet.' }, true);
  const [, act, id] = i.data.custom_id.split(':');
  const me = userOf(i).id, store = pv();
  try {
    let t, kind;
    if (act === 'accept' || act === 'decline') { t = await store.respond(me, id, act === 'accept'); kind = t.status; }
    else if (act === 'cancel') { t = await store.cancel(me, id); kind = 'cancelled'; }
    else if (act === 'done') { const r = await store.complete(me, id); t = r.trade; kind = r.settled ? 'completed' : 'done-one'; if (r.unlisted && r.unlisted.length) await later({ kind: 'unlisted', refs: r.unlisted }); }
    else return reply({ content: 'Unknown button.' }, true);
    await later({ kind, id: t.id, by: me });
    const msg = { accepted: '✅ Accepted. Meet up and swap, then both press **Mark done**.', declined: 'Declined. They will get a note.', cancelled: 'Trade cancelled.',
      'done-one': '👍 Marked done. Waiting on the other player.', completed: '🎉 Trade complete. The cards have moved between your vaults.' }[kind];
    return reply({ content: msg }, true);
  } catch (e) { return reply({ content: errText(e) }, true); }
}

// Posts and edits for trade events. Called async (never inside a 3-second interaction).
const tradeText = (t, store) => `**${t.from.name}** (<@${t.from.id}>) wants **${t.card.name}** · ${t.card.setName || t.card.set} (${t.card.set} #${t.card.number}) · ${FL[t.card.finish] || t.card.finish}\n` +
  `from **${t.to.name || 'you'}** (<@${t.to.id}>)\nOffer: **${store.offerText(t.offer)}**${t.offer.type === 'cash' ? ' (settled between you)' : ''}${t.note ? `\nNote: "${t.note}"` : ''}`;
const btn = (id, label, style) => ({ type: 2, style, custom_id: id, label });
async function dm(userId, body) { try { const c = await discord('POST', '/users/@me/channels', { recipient_id: userId }); await discord('POST', `/channels/${c.id}/messages`, body); } catch (e) { console.log('dm failed', userId, e.message); } }
async function deleteMsg(ref) { if (ref && ref.channelId && ref.messageId) await discord('DELETE', `/channels/${ref.channelId}/messages/${ref.messageId}`).catch(e => console.log('delete failed', e.message)); }
async function edit(ref, body) { if (ref && ref.channelId && ref.messageId) await discord('PATCH', `/channels/${ref.channelId}/messages/${ref.messageId}`, body).catch(e => console.log('edit failed', e.message)); }
const saveRef = (t, field, ref) => db.send(new UpdateCommand({ TableName: E.VAULT_TABLE, Key: { pk: 'TRADES', sk: 'T#' + t.id }, UpdateExpression: `SET ${field} = :r`, ExpressionAttributeValues: { ':r': ref } }));

async function tradeTask(ev) {
  if (!E.VAULT_TABLE) return;
  const store = pv();
  if (ev.kind === 'listed') {
    if (!E.TRADES_CHANNEL_ID) return;
    const what = ev.count > 1 ? `put **${ev.count} cards** up for trade${ev.cards && ev.cards.length ? `, including ${ev.cards.slice(0, 3).map(n => `**${n}**`).join(', ')}` : ''}` : `put **${(ev.cards || [])[0] || 'a card'}** up for trade`;
    const posted = await discord('POST', `/channels/${E.TRADES_CHANNEL_ID}/messages`, { content: `🔁 **${ev.ownerName || 'A player'}** (<@${ev.owner}>) ${what}.\nRequest it: ${SITE}/#/trades`,
      embeds: ev.card && ev.card.image ? [{ title: ev.card.name, description: `${ev.card.set} #${ev.card.number} · ${FL[ev.card.finish] || ev.card.finish}`, image: { url: ev.card.image }, color: 0x3d8bff }] : [],
      components: [{ type: 1, components: [...(ev.card && ev.card.id ? [btn(`tq:${ev.owner}:${ev.card.id}`, '📨 Request trade', 1)] : []), { type: 2, style: 5, label: 'Open Trades', url: `${SITE}/#/trades` }] }], allowed_mentions: NONE });
    if (ev.card && ev.card.id && posted && posted.id) {
      const ref = { channelId: E.TRADES_CHANNEL_ID, messageId: posted.id };
      if (!await store.saveListing(ev.owner, ev.card.id, ref)) await deleteMsg(ref); // taken off trade while we were posting
    }
    return;
  }
  if (ev.kind === 'unlisted') { for (const ref of ev.refs || []) await deleteMsg(ref); return; }
  const t = await store.getTrade(ev.id);
  const embed = [{ title: t.card.name, image: { url: t.card.image }, color: 0xf4b942, url: `${SITE}/#/trades` }];
  const reqCh = E.REQUESTS_CHANNEL_ID;
  if (ev.kind === 'requested') {
    const body = { content: `📨 **Trade request** for <@${t.to.id}>\n${tradeText(t, store)}\nOnly <@${t.to.id}> can answer. Expires in 7 days.`, embeds: embed,
      components: [{ type: 1, components: [btn(`tr:accept:${t.id}`, 'Accept', 3), btn(`tr:decline:${t.id}`, 'Decline', 4)] }], allowed_mentions: { users: [t.to.id] } };
    if (reqCh) { const m = await discord('POST', `/channels/${reqCh}/messages`, body); await saveRef(t, 'requestMsg', { channelId: reqCh, messageId: m.id }); }
    await dm(t.to.id, { ...body, content: `📨 Someone wants a card from your KTL vault.\n${tradeText(t, store)}\nAnswer here or at ${SITE}/#/trades`, allowed_mentions: NONE });
    return;
  }
  const closed = (label) => ({ content: `${label}\n${tradeText(t, store)}`, embeds: embed, components: [], allowed_mentions: NONE });
  if (ev.kind === 'accepted') {
    await edit(t.requestMsg, closed(`✅ **Accepted** by ${t.to.name || `<@${t.to.id}>`}`));
    const body = { content: `🤝 <@${t.from.id}> <@${t.to.id}> trade accepted: **${t.card.name}** for **${store.offerText(t.offer)}**.\nMeet up and swap. When it's done, you **both** press **Mark done** and the cards move between your vaults${t.offer.type === 'points' ? ' and the points move between your balances' : ''}.`,
      components: [{ type: 1, components: [btn(`tr:done:${t.id}`, 'Mark done', 3), btn(`tr:cancel:${t.id}`, 'Cancel trade', 2)] }], allowed_mentions: { users: [t.from.id, t.to.id] } };
    if (reqCh) { const m = await discord('POST', `/channels/${reqCh}/messages`, { ...body, message_reference: t.requestMsg ? { message_id: t.requestMsg.messageId } : undefined }); await saveRef(t, 'acceptMsg', { channelId: reqCh, messageId: m.id }); }
    await dm(t.from.id, { content: `✅ ${t.to.name || 'The owner'} accepted your request for **${t.card.name}**. Meet up and swap, then press **Mark done** here or at ${SITE}/#/trades`,
      components: [{ type: 1, components: [btn(`tr:done:${t.id}`, 'Mark done', 3), btn(`tr:cancel:${t.id}`, 'Cancel trade', 2)] }], allowed_mentions: NONE });
    return;
  }
  if (ev.kind === 'declined') { await edit(t.requestMsg, closed('❌ **Declined**')); await dm(t.from.id, { content: `${t.to.name || 'The owner'} declined your request for **${t.card.name}**. Browse other cards at ${SITE}/#/trades`, allowed_mentions: NONE }); return; }
  if (ev.kind === 'cancelled') {
    await edit(t.requestMsg, closed('🚫 **Cancelled**'));
    await edit(t.acceptMsg, { content: `🚫 Trade for **${t.card.name}** was cancelled.`, components: [], allowed_mentions: NONE });
    const other = ev.by === t.from.id ? t.to.id : t.from.id;
    await dm(other, { content: `🚫 The trade for **${t.card.name}** was cancelled.`, allowed_mentions: NONE });
    return;
  }
  if (ev.kind === 'done-one') {
    const who = ev.by === t.from.id ? t.from.name : t.to.name, wait = ev.by === t.from.id ? t.to.id : t.from.id;
    await edit(t.acceptMsg, { content: `🤝 Trade accepted: **${t.card.name}** for **${store.offerText(t.offer)}**.\n👍 ${who} marked it done. Waiting on <@${wait}> to press **Mark done**.`,
      components: [{ type: 1, components: [btn(`tr:done:${t.id}`, 'Mark done', 3), btn(`tr:cancel:${t.id}`, 'Cancel trade', 2)] }], allowed_mentions: NONE });
    return;
  }
  if (ev.kind === 'completed') {
    await edit(t.acceptMsg, { content: `✅ **Trade complete:** **${t.card.name}** for **${store.offerText(t.offer)}**. Cards have moved between vaults.`, components: [], allowed_mentions: NONE });
    if (E.TRADES_CHANNEL_ID) await discord('POST', `/channels/${E.TRADES_CHANNEL_ID}/messages`, { content: `🤝 **Trade complete!** **${t.from.name}** got **${t.card.name}** from **${t.to.name}** for **${store.offerText(t.offer)}**.`, embeds: embed, allowed_mentions: NONE });
  }
}

// ---------- trade buttons on Discord posts ----------
// pt:<cardId>                 owner puts a card from a #vaults confirmation up for trade
// tq:<owner>:<cardId>         "Request trade" on a #trades listing -> private menu of what to offer
// to:c|p|$:<owner>:<cardId>   offer one of your cards (select) / points / cash (pop-up form)
// tm:p|$:<owner>:<cardId>     the points / cash form submitted
async function putUpButton(i) {
  const cardId = i.data.custom_id.slice(3), me = userOf(i).id, store = pv();
  const mine = (await store.list(me)).find(c => c.id === cardId);
  if (!mine) return reply({ content: 'Only the card\'s owner can put it up for trade.' }, true);
  try {
    const c = await store.update(me, cardId, { forTrade: true });
    if (!c.wasForTrade) await later({ kind: 'listed', owner: me, ownerName: c.ownerName || await displayName(i), cards: [c.name], count: 1, card: c });
    const msg = i.message || {};
    return update({ content: String(msg.content || '').replace(/Trade is \*\*off\*\*\..*$/s, `🔁 **Up for trade.** Listed in ${E.TRADES_CHANNEL_ID ? `<#${E.TRADES_CHANNEL_ID}>` : '#trades'}.`), embeds: msg.embeds || [], components: [], allowed_mentions: NONE });
  } catch (e) { return reply({ content: errText(e) }, true); }
}

async function offerMenu(i) {
  const [, owner, ...rest] = i.data.custom_id.split(':'); const cardId = rest.join(':');
  const me = userOf(i).id, store = pv();
  if (me === owner) return reply({ content: 'That\'s your own card. 🙂' }, true);
  const all = await store.board();
  const card = all.find(c => c.owner === owner && c.id === cardId);
  if (!card) return reply({ content: 'That card is no longer up for trade.' }, true);
  const mine = (await store.list(me)).sort((a, b) => a.name.localeCompare(b.name));
  const rows = [];
  if (mine.length) rows.push({ type: 1, components: [{ type: 3, custom_id: `to:c:${owner}:${cardId}`, placeholder: 'Offer one of your cards…',
    options: mine.slice(0, 25).map(c => ({ label: c.name.slice(0, 100), description: `${c.set} #${c.number} · ${FL[c.finish] || c.finish}${c.qty > 1 ? ' · ×' + c.qty : ''}`.slice(0, 100), value: c.id })) }] });
  rows.push({ type: 1, components: [btn(`to:p:${owner}:${cardId}`, '🪙 Offer points', 2), btn(`to:$:${owner}:${cardId}`, '💵 Offer cash', 2), { type: 2, style: 5, label: 'More options on the site', url: `${SITE}/#/trades` }] });
  return reply({ content: `What do you offer **${card.ownerName || 'them'}** for **${card.name}** (${card.set} #${card.number}, ${FL[card.finish] || card.finish})?` +
    (mine.length > 25 ? '\n_Showing your first 25 cards (A to Z). For others, use the site._' : mine.length ? '' : '\n_Your vault is empty, so offer points or cash, or add cards in #vaults first._'),
    components: rows, allowed_mentions: NONE }, true);
}

async function offerPick(i) {
  const [, kind, owner, ...rest] = i.data.custom_id.split(':'); const cardId = rest.join(':');
  if (kind === 'c') return sendRequest(i, owner, cardId, { type: 'card', cardId: (i.data.values || [])[0] }, '', true);
  const pts = kind === 'p';
  return json(200, { type: 9, data: { custom_id: `tm:${kind}:${owner}:${cardId}`, title: pts ? 'Offer league points' : 'Offer cash',
    components: [
      { type: 1, components: [{ type: 4, custom_id: 'amount', style: 1, label: pts ? 'Points' : 'Cash amount ($)', placeholder: pts ? '20' : '25', required: true, max_length: 8 }] },
      { type: 1, components: [{ type: 4, custom_id: 'note', style: 2, label: 'Note (optional)', placeholder: 'Swap at the table on Day 2?', required: false, max_length: 300 }] }] } });
}

async function offerForm(i) {
  const [, kind, owner, ...rest] = i.data.custom_id.split(':'); const cardId = rest.join(':');
  const f = Object.fromEntries((i.data.components || []).flatMap(r => r.components || []).map(c => [c.custom_id, c.value]));
  const offer = kind === 'p' ? { type: 'points', points: f.amount } : { type: 'cash', cash: f.amount };
  return sendRequest(i, owner, cardId, offer, f.note || '', false);
}

async function sendRequest(i, owner, cardId, offer, note, edit) {
  const me = userOf(i).id, store = pv();
  try {
    const t = await store.request(me, await displayName(i), { owner, cardId, offer, note });
    await later({ kind: 'requested', id: t.id, by: me });
    const msg = { content: `📨 Request sent to **${t.to.name || 'the owner'}** for **${t.card.name}**, offering **${store.offerText(t.offer)}**. You'll get a DM when they answer. Track it with \`/vault trades\`.`, components: [], allowed_mentions: NONE };
    return edit ? update(msg) : reply(msg, true);
  } catch (e) { return reply({ content: errText(e) }, true); }
}

// ---------- entry ----------
exports.handler = async (event) => {
  if (event && event.task === 'slab-poll') return slabPoll();
  if (event && event.task === 'announce') { await announceFromSite(event); return { ok: true }; }
  if (event && event.task === 'trade') { await tradeTask(event); return { ok: true }; }
  if (!event || !event.requestContext || !event.requestContext.http) return { ignored: true };
  const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '');
  if (!verify(event, raw)) return { statusCode: 401, body: 'invalid request signature' };
  const i = JSON.parse(raw);
  try {
    if (i.type === 1) return json(200, { type: 1 }); // Discord's endpoint check
    if (i.type === 2 && i.data.name === 'battle') return await battleCommand(i);
    if (i.type === 3 && String(i.data.custom_id).startsWith('slab:')) return await slabButton(i);
    if (i.type === 3 && String(i.data.custom_id).startsWith('pv:')) return await pvButton(i);
    if (i.type === 3 && String(i.data.custom_id).startsWith('tr:')) return await tradeButton(i);
    if (i.type === 3 && String(i.data.custom_id).startsWith('pt:')) return await putUpButton(i);
    if (i.type === 3 && String(i.data.custom_id).startsWith('tq:')) return await offerMenu(i);
    if (i.type === 3 && String(i.data.custom_id).startsWith('to:')) return await offerPick(i);
    if (i.type === 5 && String(i.data.custom_id).startsWith('tm:')) return await offerForm(i);
    if (i.type === 2 && i.data.name === 'vault') return await vaultCommand(i);
    if (i.type === 4 && i.data.name === 'vault') return await vaultAutocomplete(i);
    return reply({ content: 'Not sure what to do with that.' }, true);
  } catch (e) {
    console.error(e);
    return reply({ content: 'Something went wrong on our side. Try again in a moment.' }, true);
  }
};
exports._test = { verify, printings, entryMessage, slabPoll, tradeTask, vaultCommand, tradeButton, pvButton, putUpButton, offerMenu, offerPick, offerForm };
