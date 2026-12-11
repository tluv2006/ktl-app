// KTL deck simulator: playtester API, deck import, Scryfall cache and Forge simulations.
const express = require('express');
const path = require('path');
const fs = require('fs');
const { parseText, moxId, fetchMoxfield, totals, slug, DeckStore } = require('./decks');
const { CardCache } = require('./cards');
const { Forge } = require('./forge');
const { Combos } = require('./combos');
const { Games } = require('./games');
const { Videos } = require('./video');
const { Rules } = require('./rules');

const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const KTL_API = process.env.KTL_API || 'https://07e6qhx5ld.execute-api.us-east-1.amazonaws.com';
const POD = process.env.KTL_POD || 'ktl-2026';
const PORT = +process.env.PORT || 8088;

const store = new DeckStore(path.join(DATA, 'decks'));
const cards = new CardCache(path.join(DATA, 'cards.json'));
const forge = new Forge({ forgeDir: process.env.FORGE_DIR || '/forge', userDir: process.env.FORGE_USER_DIR || path.join(DATA, 'forge-home', '.forge'), dataDir: DATA });

const combos = new Combos(path.join(DATA, 'combos'));
const games = new Games({ forge, store, cards, combos });
const videos = new Videos({ games, dataDir: DATA });
const rules = new Rules({ url: process.env.MTG_MCP_URL || '', cards, dataDir: DATA });

const app = express();
app.use(express.json({ limit: '2mb' }));
const wrap = fn => (req, res) => Promise.resolve(fn(req, res)).catch(e => res.status(e.status || 500).json({ error: e.message }));
const bad = msg => Object.assign(new Error(msg), { status: 400 });

async function withCards(deck) {
  const names = [...deck.commanders, ...deck.main].map(c => c.name);
  const { cards: info, missing } = await cards.lookup(names);
  return { info, missing };
}

function warnings(deck, missing) {
  const w = [];
  const n = totals(deck);
  if (!deck.commanders.length) w.push('No commander found. Pick one from the list.');
  if (n !== 100) w.push(`The deck has ${n} cards. Commander decks have exactly 100.`);
  if (missing.length) w.push(`Scryfall could not find: ${missing.join(', ')}`);
  return w;
}

async function finishImport(deck, name) {
  deck.name = (name || deck.name || 'Imported deck').trim();
  deck.id = slug(deck.name);
  const { info, missing } = await withCards(deck);
  const saved = store.save(deck);
  return { deck: saved, cards: info, missing, warnings: warnings(saved, missing) };
}

app.get('/api/health', (req, res) => res.json({ ok: true, decks: store.list().length, forge: forge.status() }));
app.get('/api/decks', (req, res) => res.json(store.list()));
app.get('/api/decks/:id', wrap(async (req, res) => {
  const deck = store.get(req.params.id);
  if (!deck) return res.status(404).json({ error: 'No such deck' });
  const { info, missing } = await withCards(deck);
  res.json({ deck, cards: info, missing, warnings: warnings(deck, missing) });
}));

// body: { text } pasted list / ManaBox export, or { url } Moxfield link, plus optional { name }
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
  res.json(await finishImport(deck, name || deck.name));
}));

// Change the name or which cards are the commanders.
app.put('/api/decks/:id', wrap(async (req, res) => {
  const deck = store.get(req.params.id);
  if (!deck) return res.status(404).json({ error: 'No such deck' });
  const { name, commanders } = req.body || {};
  if (Array.isArray(commanders)) {
    const all = [...deck.commanders, ...deck.main];
    const want = new Set(commanders.map(s => s.toLowerCase()));
    deck.commanders = all.filter(c => want.has(c.name.toLowerCase())).map(c => ({ ...c, qty: 1 }));
    deck.main = all.filter(c => !want.has(c.name.toLowerCase()));
  }
  if (name && name.trim() && name.trim() !== deck.name) { store.remove(deck.id); deck.name = name.trim(); deck.id = slug(deck.name); }
  const saved = store.save(deck);
  const { info, missing } = await withCards(saved);
  res.json({ deck: saved, cards: info, missing, warnings: warnings(saved, missing) });
}));
app.delete('/api/decks/:id', (req, res) => { store.remove(req.params.id); res.json({ ok: true }); });

// Decks posted in the KTL Discord decks forum, as listed on the site.
app.get('/api/ktl/decks', wrap(async (req, res) => {
  const r = await fetch(`${KTL_API}/pods/${POD}/decks`);
  if (!r.ok) throw new Error('KTL site said ' + r.status);
  const d = await r.json();
  res.json((d.decks || []).filter(x => !x.hidden).map(x => ({ moxId: x.moxId, name: x.name, commander: x.commander, player: x.player || x.authorName || '', art: x.art })));
}));
app.post('/api/ktl/import', wrap(async (req, res) => {
  const { moxId: id, name } = req.body || {};
  if (!id) throw bad('moxId required');
  const deck = await fetchMoxfield(id);
  res.json(await finishImport(deck, name || deck.name));
}));

app.get('/api/cards', wrap(async (req, res) => {
  const names = String(req.query.names || '').split('|').map(s => s.trim()).filter(Boolean).slice(0, 300);
  res.json(await cards.lookup(names));
}));
app.get('/api/tokens', wrap(async (req, res) => res.json(await cards.tokens(String(req.query.q || '').slice(0, 60)))));

// Forge
app.get('/api/forge', (req, res) => res.json({ ...forge.status(), guiUrl: process.env.FORGE_GUI_URL || '' }));
app.post('/api/forge/export/:id', wrap(async (req, res) => {
  const deck = store.get(req.params.id);
  if (!deck) return res.status(404).json({ error: 'No such deck' });
  const { info } = await withCards(deck);
  res.json({ file: forge.exportDeck(deck, info) });
}));
app.post('/api/forge/sims', wrap(async (req, res) => {
  const { decks = [], games, timeout, profiles = [] } = req.body || {};
  const list = decks.map(id => store.get(id));
  if (list.some(d => !d)) throw bad('One of those decks no longer exists.');
  const info = {};
  for (const d of list) Object.assign(info, (await withCards(d)).info);
  try { res.json(forge.start({ decks: list, games, timeout, cardInfo: info, profiles: Array.isArray(profiles) ? profiles : [] })); }
  catch (e) { throw bad(e.message); }
}));
app.get('/api/forge/sims', (req, res) => res.json(forge.list()));
app.get('/api/forge/sims/:id', (req, res) => { const j = forge.get(req.params.id); j ? res.json(j) : res.status(404).json({ error: 'No such run' }); });
app.get('/api/forge/sims/:id/log', (req, res) => res.type('text/plain').send(forge.log(req.params.id)));
// Replays: per-game turns, cards, ramp, life, damage, combos.
app.get('/api/forge/sims/:id/games', wrap(async (req, res) => {
  const g = await games.build(req.params.id);
  if (!g) return res.status(404).json({ error: 'No such run' });
  res.json({ id: g.id, decks: g.decks, comboError: g.comboError, summary: g.summary,
    games: g.games.map(x => ({ game: x.game, rounds: x.rounds, duration: x.duration, players: x.players.map(p => ({ name: p.name, deck: p.deck, won: p.won, life: p.life, keptHand: p.keptHand, landsPlayed: p.landsPlayed, manaSources: p.manaSources, maxMana: p.maxMana, spells: p.spells, commanderCasts: p.commanderCasts, damage: p.damage, lostReason: p.lostReason, eliminated: p.eliminated })), combos: (x.combos || []).filter(c => c.assembledTurn).length, bigTurns: x.bigTurns.length })) });
}));
app.get('/api/forge/sims/:id/games/:n', wrap(async (req, res) => {
  const g = await games.build(req.params.id);
  const one = g && g.games.find(x => x.game === +req.params.n);
  if (!one) return res.status(404).json({ error: 'No such game' });
  res.json({ id: g.id, decks: g.decks, images: g.images, total: g.games.length, ...one });
}));
// MP4 of one game, rendered on the server with ffmpeg. POST starts it (or returns the cached one), GET reports
// progress, video.mp4 downloads it. ?speed= is ms per turn: 800, 1600 or 2600.
const videoArgs = req => [req.params.id, +req.params.n, Videos.speed((req.body && req.body.speed) || req.query.speed)];
const videoUrl = req => { const [id, n, s] = videoArgs(req); return `/api/forge/sims/${encodeURIComponent(id)}/games/${n}/video.mp4?speed=${s}`; };
app.post('/api/forge/sims/:id/games/:n/video', wrap(async (req, res) => {
  const [id, n] = videoArgs(req);
  const g = await games.build(id);
  if (!g || !g.games.some(x => x.game === n)) return res.status(404).json({ error: 'No such game' });
  res.json({ ...videos.start(...videoArgs(req)), url: videoUrl(req) });
}));
app.get('/api/forge/sims/:id/games/:n/video', (req, res) => res.json({ ...videos.state(...videoArgs(req)), url: videoUrl(req) }));
app.get('/api/forge/sims/:id/games/:n/video.mp4', (req, res) => {
  const [id, n, s] = videoArgs(req);
  if (videos.state(id, n, s).status !== 'done') return res.status(404).json({ error: 'Not rendered yet' });
  res.download(videos.file(videos.key(id, n, s)), `forge-game-${n}.mp4`);
});
// Card rulings and rules text (mtg-mcp on the homelab, Scryfall as the fallback for rulings).
app.get('/api/rules/status', wrap(async (req, res) => res.json(await rules.status())));
app.get('/api/rules/card', wrap(async (req, res) => {
  const name = String(req.query.name || '').trim().slice(0, 150);
  if (!name) throw bad('Which card?');
  res.json(await rules.card(name));
}));
app.get('/api/rules/term', wrap(async (req, res) => {
  const term = String(req.query.term || '').trim().slice(0, 60);
  if (!term) throw bad('Which rule?');
  try { res.json(await rules.term(term)); }
  catch (e) { res.status(502).json({ error: `The rules server could not be reached: ${e.message}` }); }
}));
app.get('/api/decks/:id/combos', wrap(async (req, res) => {
  const deck = store.get(req.params.id);
  if (!deck) return res.status(404).json({ error: 'No such deck' });
  res.json(await combos.forDeck(deck));
}));
app.post('/api/forge/sims/:id/stop', (req, res) => { const j = forge.stop(req.params.id); j ? res.json(j) : res.status(404).json({ error: 'No such run' }); });

const web = process.env.WEB_DIR || path.join(__dirname, '..', 'web', 'dist');
if (fs.existsSync(web)) {
  // index.html must be re-checked on every visit so an update shows up right away; the hashed assets can be cached.
  const fresh = res => res.setHeader('Cache-Control', 'no-cache');
  app.use(express.static(web, { setHeaders: (res, file) => { if (file.endsWith('.html')) fresh(res); } }));
  app.get(/^\/(?!api\/).*/, (req, res) => { fresh(res); res.sendFile(path.join(web, 'index.html')); });
}

if (require.main === module) app.listen(PORT, () => console.log(`KTL sim on http://0.0.0.0:${PORT}`));
module.exports = { app, store, cards, forge, games, combos };
