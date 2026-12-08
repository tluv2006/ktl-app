// Deck watcher. Runs every hour (and on demand from the site's "Check now").
// Reads every post in the Discord decks forum with a read-only bot, pulls the Moxfield links
// out of each post's first message, looks up the deck and commander, and saves one DECK# row per
// Moxfield deck in the pod's table. Rows it saved before and that have not changed are left alone.
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { SSMClient, GetParameterCommand } = require('@aws-sdk/client-ssm');

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const ssm = new SSMClient({});
const { TABLE, POD, GUILD_ID, CHANNEL_ID, TOKEN_PARAM } = process.env;
const pk = 'POD#' + POD;
const DISCORD = 'https://discord.com/api/v10';
const UA = 'KTLDeckWatcher/1.0 (+https://ktl.gridconnectllc.com)';
const MOX = /moxfield\.com\/decks\/([A-Za-z0-9_-]{6,})/g;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

let token;
async function botToken() {
  if (!token) token = (await ssm.send(new GetParameterCommand({ Name: TOKEN_PARAM, WithDecryption: true }))).Parameter.Value;
  return token;
}

async function discord(path, tries = 3) {
  const r = await fetch(DISCORD + path, { headers: { Authorization: 'Bot ' + await botToken(), 'User-Agent': UA } });
  if (r.status === 429 && tries > 0) { const j = await r.json().catch(() => ({})); await sleep(((j.retry_after || 1) * 1000) + 100); return discord(path, tries - 1); }
  if (!r.ok) throw Object.assign(new Error(`Discord ${r.status} on ${path.split('?')[0]}`), { status: r.status });
  return r.json();
}

// Every post (thread) in the forum: the active ones from the server list, plus archived ones page by page.
async function forumThreads() {
  const active = (await discord(`/guilds/${GUILD_ID}/threads/active`)).threads.filter(t => t.parent_id === CHANNEL_ID);
  const archived = [];
  let before = '';
  for (let page = 0; page < 20; page++) {
    const r = await discord(`/channels/${CHANNEL_ID}/threads/archived/public?limit=100${before ? '&before=' + encodeURIComponent(before) : ''}`);
    archived.push(...r.threads);
    if (!r.has_more || !r.threads.length) break;
    before = r.threads[r.threads.length - 1].thread_metadata.archive_timestamp;
  }
  const seen = new Set();
  return [...active, ...archived].filter(t => (seen.has(t.id) ? false : seen.add(t.id)));
}

// Moxfield blocks some cloud addresses; when it does, the post title stands in for the deck name.
async function moxfield(id) {
  try {
    const r = await fetch(`https://api2.moxfield.com/v3/decks/all/${id}`, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (!r.ok) return null;
    const d = await r.json();
    const cmd = Object.values((d.boards && d.boards.commanders && d.boards.commanders.cards) || {}).map(c => c.card && c.card.name).filter(Boolean);
    return { name: d.name, commanders: cmd, format: d.format };
  } catch { return null; }
}

async function scryfall(name) {
  try {
    const r = await fetch('https://api.scryfall.com/cards/named?exact=' + encodeURIComponent(name), { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (!r.ok) return null;
    const c = await r.json();
    const face = c.image_uris ? c : (c.card_faces || [])[0] || {};
    return { name: c.name, ci: 'WUBRG'.split('').filter(x => (c.color_identity || []).includes(x)).join(''), art: face.image_uris ? face.image_uris.art_crop : '', artist: c.artist || '' };
  } catch { return null; }
}

// "Commander: Name" in the post wins; otherwise the part of the title before " - " or ":".
function commanderHint(content, title) {
  const m = /commander\s*[:\-]\s*(.+)/i.exec(content || '');
  if (m) return m[1].split('\n')[0].replace(/[*_`]/g, '').trim();
  const t = (title || '').split(/\s[-–|]\s|:/)[0].trim();
  return t || '';
}

exports.handler = async () => {
  const started = new Date().toISOString();
  const out = { started, threads: 0, decks: 0, added: 0, updated: 0, unchanged: 0, errors: [] };
  try {
    const threads = await forumThreads();
    out.threads = threads.length;
    for (const t of threads) {
      let msg;
      try { msg = await discord(`/channels/${t.id}/messages/${t.id}`); }
      catch (e) { out.errors.push(`${t.name}: ${e.message}`); continue; }
      const ids = [...new Set([...((msg.content || '') + ' ' + (msg.embeds || []).map(e => e.url || '').join(' ')).matchAll(MOX)].map(m => m[1]))];
      const stamp = msg.edited_timestamp || msg.timestamp;
      for (const id of ids) {
        out.decks++;
        const key = { pk, sk: 'DECK#' + id };
        const prev = (await db.send(new GetCommand({ TableName: TABLE, Key: key }))).Item;
        if (prev && prev.stamp === stamp && prev.threadName === t.name && prev.commander) { out.unchanged++; continue; }
        const mox = await moxfield(id);
        const hint = (mox && mox.commanders[0]) || commanderHint(msg.content, t.name);
        const card = hint ? await scryfall(hint) : null;
        const item = {
          ...key, moxId: id, source: 'discord',
          name: (mox && mox.name) || t.name,
          commander: card ? card.name : hint || t.name,
          partners: mox ? mox.commanders.slice(1) : [],
          ci: card ? card.ci : '', art: card ? card.art : '', artist: card ? card.artist : '',
          discordUserId: t.owner_id || (msg.author && msg.author.id) || '',
          authorName: (msg.author && (msg.author.global_name || msg.author.username)) || '',
          threadId: t.id, threadName: t.name, stamp,
          postedAt: msg.timestamp, firstSeen: prev ? prev.firstSeen : started, checkedAt: started,
          hidden: prev ? !!prev.hidden : false, player: prev ? prev.player || '' : '',
          lookup: mox ? 'moxfield' : 'post'
        };
        await db.send(new PutCommand({ TableName: TABLE, Item: item }));
        prev ? out.updated++ : out.added++;
        await sleep(120); // be gentle with Moxfield and Scryfall
      }
    }
  } catch (e) {
    out.errors.push(e.message);
  }
  out.finished = new Date().toISOString();
  await db.send(new PutCommand({ TableName: TABLE, Item: { pk, sk: 'WATCH#decks', ...out, errors: out.errors.slice(0, 10) } }));
  console.log(JSON.stringify(out));
  return out;
};
