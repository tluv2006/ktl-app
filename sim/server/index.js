// KTL Deck Lab: sign-in, KTL battle decks, playtester API, practice vault + ante battles, Forge.
const express = require('express');
const path = require('path');
const fs = require('fs');
const { parseText, moxId, fetchMoxfield, totals, slug, DeckStore } = require('./decks');
const { CardCache } = require('./cards');
const { Forge } = require('./forge');
const { Auth } = require('./auth');
const { KtlSync } = require('./ktl');
const { Vault } = require('./vault');

const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const KTL_API = process.env.KTL_API || 'https://07e6qhx5ld.execute-api.us-east-1.amazonaws.com';
const POD = process.env.KTL_POD || 'ktl-2026';
const PORT = +process.env.PORT || 8088;
const SITE = process.env.KTL_SITE || 'https://ktl.gridconnectllc.com';
const ROSTER = (process.env.KTL_PLAYERS || 'Jaxon,Uncle T,Josiah,Uncle Tim,Trace,Kobe').split(',').map(s => s.trim()).filter(Boolean);

fs.mkdirSync(DATA, { recursive: true });
const store = new DeckStore(path.join(DATA, 'decks'));
const cards = new CardCache(path.join(DATA, 'cards.json'));
const forge = new Forge({ forgeDir: process.env.FORGE_DIR || '/forge', userDir: process.env.FORGE_USER_DIR || path.join(DATA, 'forge-home', '.forge'), dataDir: DATA });
const auth = new Auth(DATA);
const ktl = new KtlSync({ store, cards, forge, apiUrl: KTL_API, pod: POD, gapMs: +(process.env.KTL_SYNC_GAP_MS || 1500) });
const vault = new Vault(DATA, { apiUrl: KTL_API, pod: POD, forge, store, cards });

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));
app.use(auth.middleware());
const wrap = fn => (req, res) => Promise.resolve(fn(req, res)).catch(e => res.status(e.status || 500).json({ error: e.message }));
const bad = msg => Object.assign(new Error(msg), { status: 400 });
const deny = msg => Object.assign(new Error(msg), { status: 403 });
const user = auth.need('user');
const admin = auth.need('admin');

const canEdit = (u, d) => u.admin || (d.owner && d.owner === u.id) || (!d.owner && d.player && d.player === u.player && d.source && d.source.type !== 'ktl');
const canEditList = (u, d) => u.admin || canEdit(u, d) || (d.player && d.player === u.player);

async function withCards(deck) {
  const { cards: info, missing } = await cards.lookup([...deck.commanders, ...deck.main].map(c => c.name));
  return { info, missing };
}
function warnings(deck, missing) {
  const w = [];
  if (deck.status === 'needs-list') w.push(`Moxfield didn't hand over this list${deck.error ? ` (${deck.error})` : ''}. Paste the deck's plain-text export below so it can be played.`);
  const n = totals(deck);
  if (!deck.commanders.length) w.push('No commander found. Pick one from the list.');
  if (deck.status !== 'needs-list' && n !== 100) w.push(`The deck has ${n} cards. Commander decks have exactly 100.`);
  if (missing.length) w.push(`Scryfall could not find: ${missing.join(', ')}`);
  return w;
}
async function full(deck, u) {
  const { info, missing } = await withCards(deck);
  return { deck, cards: info, missing, warnings: warnings(deck, missing), canEdit: !!u && canEdit(u, deck), canEditList: !!u && canEditList(u, deck) };
}

// ---- auth + profile ----
auth.routes(app);
app.get('/api/health', (req, res) => res.json({ ok: true, decks: store.list().length, forge: forge.status(), auth: auth.cfg.mode }));
app.get('/api/config', (req, res) => res.json({ mode: auth.cfg.mode, site: SITE, roster: [...new Set([...ROSTER, ...store.list().map(d => d.player).filter(Boolean)])], forgeGuiUrl: process.env.FORGE_GUI_URL || '' }));
app.use('/api', (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Sign in first.' })));

// ---- decks ----
app.get('/api/decks', (req, res) => res.json(store.list()));
app.get('/api/decks/:id', wrap(async (req, res) => {
  const deck = store.get(req.params.id);
  if (!deck) return res.status(404).json({ error: 'No such deck' });
  res.json(await full(deck, req.user));
}));
// Test decks: pasted list / ManaBox export / Moxfield link. Filed under the signed-in player.
app.post('/api/decks/import', wrap(async (req, res) => {
  const { text, url, name } = req.body || {};
  let deck;
  if (url) {
    const id = moxId(url);
    if (!id) throw bad('That does not look like a Moxfield deck link.');
    deck = await fetchMoxfield(id);
  } else if (text && text.trim()) {
    const p = parseText(text);
    if (!p.main.length && !p.commanders.length) throw bad('No cards found in that text.');
    deck = { ...p, name: name || 'Pasted deck', source: { type: 'paste' } };
  } else throw bad('Paste a deck list or a Moxfield link.');
  deck.name = (name || deck.name || 'Imported deck').trim();
  deck.id = slug((req.user.player || req.user.name) + '-' + deck.name);
  const prev = store.get(deck.id);
  if (prev && !canEdit(req.user, prev)) throw deny('Someone else already has a deck with that name.');
  deck.owner = req.user.id; deck.player = req.user.player || ''; deck.status = 'ok';
  const saved = store.save(deck);
  ktl.exportAll().catch(() => {});
  res.json(await full(saved, req.user));
}));
app.put('/api/decks/:id', wrap(async (req, res) => {
  const deck = store.get(req.params.id);
  if (!deck) return res.status(404).json({ error: 'No such deck' });
  const { name, commanders, text } = req.body || {};
  if (text != null) {
    if (!canEditList(req.user, deck)) throw deny('Only the deck\'s player can change its list.');
    const p = parseText(text);
    if (!p.main.length) throw bad('No cards found in that text.');
    deck.main = p.main; if (p.commanders.length) deck.commanders = p.commanders;
    deck.status = 'ok'; deck.error = ''; deck.pasted = true;
  }
  if (Array.isArray(commanders)) {
    if (!canEditList(req.user, deck)) throw deny('Only the deck\'s player can change its commander.');
    const all = [...deck.commanders, ...deck.main];
    const want = new Set(commanders.map(s => s.toLowerCase()));
    deck.commanders = all.filter(c => want.has(c.name.toLowerCase())).map(c => ({ ...c, qty: 1 }));
    deck.main = all.filter(c => !want.has(c.name.toLowerCase()));
  }
  if (name && name.trim() && name.trim() !== deck.name) {
    if (!canEdit(req.user, deck)) throw deny('Battle deck names come from the Discord forum.');
    store.remove(deck.id); deck.name = name.trim(); deck.id = slug((deck.player || req.user.name) + '-' + deck.name);
  }
  const saved = store.save(deck);
  ktl.exportAll().catch(() => {});
  res.json(await full(saved, req.user));
}));
app.delete('/api/decks/:id', (req, res) => {
  const d = store.get(req.params.id);
  if (!d) return res.json({ ok: true });
  if (d.source && d.source.type === 'ktl' && !req.user.admin) return res.status(403).json({ error: 'Battle decks come from the Discord forum. Remove the post there, or ask Tluv to hide it on the site.' });
  if (!canEdit(req.user, d)) return res.status(403).json({ error: 'You can only delete your own decks.' });
  store.remove(d.id); ktl.exportAll().catch(() => {});
  res.json({ ok: true });
});
app.get('/api/ktl/sync', (req, res) => res.json({ last: ktl.last, running: !!ktl.running }));
app.post('/api/ktl/sync', admin, wrap(async (req, res) => res.json(await ktl.run({ force: !!(req.body && req.body.force) }))));

app.get('/api/cards', wrap(async (req, res) => {
  const names = String(req.query.names || '').split('|').map(s => s.trim()).filter(Boolean).slice(0, 300);
  res.json(await cards.lookup(names));
}));
app.get('/api/tokens', wrap(async (req, res) => res.json(await cards.tokens(String(req.query.q || '').slice(0, 60)))));

// ---- practice vault + ante battles ----
app.get('/api/vault', (req, res) => res.json(vault.listItems()));
app.post('/api/vault/copy-live', admin, wrap(async (req, res) => res.json(await vault.copyLive({ reset: !!(req.body && req.body.reset) }))));
app.post('/api/vault/items', admin, wrap(async (req, res) => res.json(vault.addItem(req.body || {}))));
app.put('/api/vault/items/:id', admin, wrap(async (req, res) => res.json(vault.updateItem(req.params.id, req.body || {}))));
app.delete('/api/vault/items/:id', admin, wrap(async (req, res) => { vault.removeItem(req.params.id); res.json({ ok: true }); }));
app.get('/api/antes', (req, res) => res.json(vault.listAntes()));
app.post('/api/antes', wrap(async (req, res) => res.json(vault.create(req.user, req.body || {}))));
app.post('/api/antes/:id/:action', wrap(async (req, res) => res.json(vault.act(req.user, req.params.id, req.params.action, req.body || {}))));

// ---- Forge ----
app.get('/api/forge', (req, res) => res.json({ ...forge.status(), guiUrl: process.env.FORGE_GUI_URL || '' }));
app.post('/api/forge/export/:id', wrap(async (req, res) => {
  const deck = store.get(req.params.id);
  if (!deck) return res.status(404).json({ error: 'No such deck' });
  await ktl.exportAll();
  res.json({ ok: true, name: `${deck.source && deck.source.type === 'ktl' ? 'KTL' : 'Lab'} - ${deck.player || 'Unassigned'} - ${deck.name}` });
}));
app.post('/api/forge/sims', wrap(async (req, res) => {
  const { decks = [], games, timeout } = req.body || {};
  const list = decks.map(id => store.get(id));
  if (list.some(d => !d)) throw bad('One of those decks no longer exists.');
  if (list.some(d => d.status === 'needs-list')) throw bad('One of those decks still needs its card list.');
  const info = {};
  for (const d of list) Object.assign(info, (await withCards(d)).info);
  try { res.json(forge.start({ decks: list, games, timeout, cardInfo: info, meta: { by: req.user.player || req.user.name } })); }
  catch (e) { throw bad(e.message); }
}));
app.get('/api/forge/sims', (req, res) => res.json(forge.list()));
app.get('/api/forge/sims/:id', (req, res) => { const j = forge.get(req.params.id); j ? res.json(j) : res.status(404).json({ error: 'No such run' }); });
app.get('/api/forge/sims/:id/log', (req, res) => res.type('text/plain').send(forge.log(req.params.id)));
app.post('/api/forge/sims/:id/stop', (req, res) => {
  const j = forge.get(req.params.id);
  if (!j) return res.status(404).json({ error: 'No such run' });
  if (!req.user.admin && !(j.meta && j.meta.by === (req.user.player || req.user.name))) return res.status(403).json({ error: 'Only whoever started it (or Tluv) can stop it.' });
  res.json(forge.stop(req.params.id));
});

const web = process.env.WEB_DIR || path.join(__dirname, '..', 'web', 'dist');
if (fs.existsSync(web)) {
  app.use(express.static(web));
  app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(web, 'index.html')));
}

function startSync() {
  const every = +(process.env.KTL_SYNC_MINUTES || 60);
  const go = () => ktl.run().then(r => console.log(`KTL sync: ${r.listed} listed, ${r.added} added, ${r.refreshed} refreshed, ${r.needsList} need a list, ${r.removed} removed`)).catch(e => console.error('KTL sync failed', e.message));
  setTimeout(go, 3000);
  if (every > 0) setInterval(go, every * 60e3);
}

if (require.main === module) {
  app.listen(PORT, () => console.log(`KTL Deck Lab on http://0.0.0.0:${PORT} (sign-in: ${auth.cfg.mode})`));
  if (process.env.KTL_SYNC !== 'off') startSync();
}
module.exports = { app, store, cards, forge, auth, ktl, vault };
