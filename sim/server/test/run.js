const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ktlsim-'));
process.env.DATA_DIR = tmp;
process.env.SCRYFALL_BASE = 'http://127.0.0.1:7911';
process.env.FORGE_CMD = path.join(__dirname, 'fake-forge.sh');
process.env.FORGE_USER_DIR = path.join(tmp, 'home', '.forge');
const { parseText, moxId, toForgeDck } = require('../decks');
const { makeParser, summarize } = require('../forge');

let pass = 0;
const t = (name, fn) => Promise.resolve().then(fn).then(() => { pass++; console.log('ok   ', name); }, e => { console.log('FAIL ', name, '\n', e); process.exitCode = 1; });

(async () => {
  await t('MTGA style with Commander section', () => {
    const d = parseText('Commander\n1 Zurgo, Thunder\'s Decree (TDM) 237\n\nDeck\n1 Sol Ring (C21) 263\n30 Forest\n1 Brazen Borrower // Petty Theft (ELD) 39 *F*\n');
    assert.deepStrictEqual(d.commanders.map(c => c.name), ["Zurgo, Thunder's Decree"]);
    assert.strictEqual(d.main.length, 3);
    assert.strictEqual(d.main[1].qty, 30);
    assert.strictEqual(d.main[2].name, 'Brazen Borrower // Petty Theft');
    assert.strictEqual(d.main[0].set, 'c21');
  });
  await t('Moxfield plain text, commander as tail block', () => {
    const d = parseText('1 Sol Ring\n1x Arcane Signet\n98 Forest\n\n1 Sonic the Hedgehog\n');
    assert.deepStrictEqual(d.commanders.map(c => c.name), ['Sonic the Hedgehog']);
    assert.strictEqual(d.main.length, 3);
  });
  await t('"Commander:" header and sideboard skipped', () => {
    const d = parseText('Commander:\n1 Derevi, Empyrial Tactician\nMainboard:\n1 Sol Ring\nSideboard:\n1 Lightning Bolt\n');
    assert.strictEqual(d.commanders[0].name, 'Derevi, Empyrial Tactician');
    assert.deepStrictEqual(d.main.map(c => c.name), ['Sol Ring']);
  });
  await t('ManaBox CSV export', () => {
    const csv = 'Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID\n"Norman Osborn // Green Goblin",SPM,Marvel\'s Spider-Man,39,normal,mythic,1,1,x\nForest,EOE,Edge of Eternities,371,foil,common,35,2,y\n';
    const d = parseText(csv);
    assert.strictEqual(d.main.length, 2);
    assert.strictEqual(d.main[1].qty, 35);
    assert.strictEqual(d.main[0].name, 'Norman Osborn // Green Goblin');
  });
  await t('Moxfield id from link or bare id', () => {
    assert.strictEqual(moxId('https://moxfield.com/decks/n5fraS2l7EWHpnsAPdKjfg'), 'n5fraS2l7EWHpnsAPdKjfg');
    assert.strictEqual(moxId('n5fraS2l7EWHpnsAPdKjfg'), 'n5fraS2l7EWHpnsAPdKjfg');
    assert.strictEqual(moxId('hello'), null);
  });
  await t('Forge .dck: front face for DFC/adventure, full name for split', () => {
    const dck = toForgeDck({ name: 'Test', commanders: [{ qty: 1, name: 'Sonic the Hedgehog' }], main: [{ qty: 1, name: 'Brazen Borrower // Petty Theft' }, { qty: 1, name: 'Fire // Ice' }] },
      { 'brazen borrower // petty theft': { layout: 'adventure' }, 'fire // ice': { layout: 'split' } });
    assert.match(dck, /\[Commander\]\n1 Sonic the Hedgehog\n\[Main\]\n1 Brazen Borrower\n1 Fire \/\/ Ice/);
    assert.match(dck, /^\[metadata\]\nName=Test/);
  });
  await t('Forge output parser: wins, draws, rounds per player count', () => {
    const job = { decks: [{ name: 'A' }, { name: 'B' }, { name: 'C' }], results: [] };
    const p = makeParser(job, () => {});
    ['Turn: Turn 1 (Ai(1)-A)', 'Turn: Turn 30 (Ai(3)-C)', 'Game Result: Game 1 ended in 4100 ms. Ai(3)-C has won!',
     'Game Outcome: Turn 9', 'Game Result: Game 2 ended in a Draw! Took 120000 ms.'].forEach(p);
    assert.deepStrictEqual(job.results.map(r => [r.winner, r.draw, r.rounds]), [[2, false, 10], [-1, true, 6]]);
    const s = summarize(job);
    assert.strictEqual(s.decks[2].wins, 1);
    assert.strictEqual(s.draws, 1);
  });

  await t('Replay parser on a real Forge game (Rootha vs Vivi)', () => {
    const { parseRun } = require('../replay');
    const decks = [{ name: 'Big Beautiful Casting', commander: 'Rootha, Mastering the Moment' }, { name: 'Vivi bulk build deck', commander: 'Vivi Ornitier' }];
    const [g] = parseRun(fs.readFileSync(path.join(__dirname, 'forge-game1.txt'), 'utf8'), decks, { isLand: n => /Island|Mountain|Peak|Isle|Temple|Bluffs|Building|Reef|Wilds/.test(n) });
    assert.strictEqual(g.turns.length, 18);
    assert.strictEqual(g.rounds, 9);
    const [a, b] = g.players;
    assert.ok(a.won && !b.won);
    assert.strictEqual(b.lostReason, 'life total reached 0');
    assert.strictEqual(a.landsPlayed, 9);
    assert.strictEqual(a.commanderCasts, 1);
    assert.strictEqual(b.casts[0].card, 'Thunderdrum Soloist');
    assert.strictEqual(a.byTurn.life[6], 39);         // Thunderdrum Soloist hit for 1 on turn 7
    assert.ok(a.damage.combat >= 50);
    assert.ok(g.bigTurns.some(x => x.player === 0 && x.damage >= 20));
    assert.ok(g.turns[17].board[0].some(c => c.name === 'Manaform Hellkite'));
    assert.match(g.log, /── Turn 5 \(Vivi bulk build deck\) ──/);
    assert.ok(!/^Phase:/m.test(g.log));
  });
  await t('Hands and exact boards from the KTL Forge tap', () => {
    const { parseRun } = require('../replay');
    const decks = [{ name: 'Big Beautiful Casting', commander: 'Rootha, Mastering the Moment' }, { name: 'Vivi bulk build deck', commander: 'Vivi Ornitier' }];
    const gs = parseRun(fs.readFileSync(path.join(__dirname, 'forge-tap2.txt'), 'utf8'), decks);
    assert.strictEqual(gs.length, 2);
    const g = gs[0];
    assert.ok(g.hasHands);
    assert.deepStrictEqual(g.openingHands[1], ['Essence Scatter', 'Bounce Off', 'Vivid Crag', 'Kid Loki', 'Mountain', 'Mountain', 'Sol Ring']);
    assert.ok(g.turns.every(t => t.hands && t.hands.length === 2));
    assert.deepStrictEqual(g.turns[2].draws[0], ['Sulfur Falls']);
    const last = g.turns[g.turns.length - 1];
    assert.ok(last.board[0].some(c => c.token && c.creature));
    assert.ok(last.board[1].some(c => c.name === 'Vivi Ornitier' && c.commander));
    assert.ok(!/KTLSNAP|KTLDRAW/.test(g.log));
  });
  await t('Interaction: counterspells, removal and who caused it', () => {
    const { parseRun } = require('../replay');
    const decks = [{ name: 'Big Beautiful Casting', commander: 'Rootha, Mastering the Moment' }, { name: 'Vivi bulk build deck', commander: 'Vivi Ornitier' }];
    const g = parseRun(fs.readFileSync(path.join(__dirname, 'forge-tap2.txt'), 'utf8'), decks)[0];
    const ev = g.turns.flatMap(t => t.events);
    const ctr = ev.filter(e => e.type === 'counter');
    assert.ok(ctr.some(e => e.card === 'Essence Scatter' && e.target === 'Rootha, Mastering the Moment' && e.p === 1 && e.victim === 0));
    assert.strictEqual(g.players[1].countered, ctr.filter(e => e.p === 1).length);
    assert.ok(g.players[0].gotCountered > 0);
  });
  await t('Poison, commander damage, blocks, evasion and AI play styles', () => {
    const { parseRun } = require('../replay');
    const decks = [{ name: 'All will be one', commander: "Atraxa, Praetors' Voice" }, { name: 'lethal poison', commander: 'Tekuthal, Inquiry Dominus' }];
    const gs = parseRun(fs.readFileSync(path.join(__dirname, 'forge-tap3.txt'), 'utf8'), decks);
    assert.strictEqual(gs.length, 2);
    const g = gs[1];
    const ev = g.turns.flatMap(t => t.events);
    assert.deepStrictEqual(g.players.map(p => p.profile), ['Reckless', 'Hard']);
    assert.strictEqual(g.players[1].lostReason, '10 poison counters');
    assert.strictEqual(g.players[1].poison, 10);
    assert.strictEqual(g.players[1].byTurn.poison[g.players[1].byTurn.poison.length - 1], 10);
    assert.ok(ev.some(e => e.type === 'poison' && e.p === 0 && e.target === 1));
    assert.deepStrictEqual(g.players[1].cmdTaken, [{ from: "Atraxa, Praetors' Voice", n: 16, by: 0 }]);
    assert.ok(ev.some(e => e.type === 'removal' && e.card === 'Virulent Silencer' && e.how === 'exiled' && e.by === 'Path to Exile' && e.p === 0 && e.victim === 1));
    assert.ok(ev.some(e => e.type === 'removal' && e.card === 'Etrata, the Silencer' && e.how === 'destroyed' && e.by === 'Mortify'));
    assert.ok(ev.some(e => e.type === 'removal' && e.card === 'Necropede' && e.how === 'died in combat' && e.by === 'Vector Asp'));
    assert.ok(ev.some(e => e.type === 'block' && e.p === 1 && e.cards[0] === 'Vector Asp' && e.target === 'Necropede'));
    assert.ok(ev.some(e => e.type === 'attack' && e.kw && e.kw.Necropede && e.kw.Necropede.includes('Infect')));
    assert.ok(g.turns.some(t => t.board[0].some(c => c.kw && c.kw.includes('Infect'))));
    assert.ok(!/KTL[A-Z]+ /.test(g.log));
  });
  await t('Combo marking: assembled only when every piece was played', () => {
    const { combosInGame } = require('../combos');
    const game = { players: [{ won: true }, { won: false }], turns: [
      { n: 1, round: 1, events: [{ type: 'cast', p: 0, card: 'Niv-Mizzet, Parun' }] },
      { n: 3, round: 2, events: [{ type: 'cast', p: 0, card: 'Curiosity' }, { type: 'cast', p: 1, card: 'Isochron Scepter' }] }] };
    const out = combosInGame(game, [[{ id: 'a', uses: ['Curiosity', 'Niv-Mizzet, Parun'], produces: ['Infinite damage'] }], [{ id: 'b', uses: ['Isochron Scepter', 'Dramatic Reversal'], produces: ['Infinite mana'] }]]);
    assert.strictEqual(out.find(c => c.id === 'a').assembledTurn, 3);
    assert.strictEqual(out.find(c => c.id === 'b').assembledTurn, null);
    assert.strictEqual(out.find(c => c.id === 'b').have, 1);
  });

  const mock = await require('./mock-scryfall')(7911);
  const { app, forge } = require('../index');
  const server = app.listen(7912);
  const api = async (m, u, b) => { const r = await fetch('http://127.0.0.1:7912' + u, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };

  let deckA;
  await t('Import pasted deck, looks cards up, warns on size and missing', async () => {
    const r = await api('POST', '/api/decks/import', { name: 'Elf Ball', text: 'Commander\n1 Lathril\nDeck\n1 Sol Ring\n97 Forest\n1 Notacard Thing\n' });
    assert.strictEqual(r.status, 200);
    deckA = r.body.deck;
    assert.strictEqual(deckA.id, 'elf-ball');
    assert.ok(r.body.cards['sol ring'].img.normal);
    assert.deepStrictEqual(r.body.missing, ['notacard thing']);
    assert.ok(r.body.warnings.some(w => /Notacard/i.test(w)));
  });
  await t('Change commander and rename', async () => {
    const r = await api('PUT', '/api/decks/elf-ball', { commanders: ['Sol Ring'], name: 'Ring Ball' });
    assert.strictEqual(r.body.deck.id, 'ring-ball');
    assert.deepStrictEqual(r.body.deck.commanders.map(c => c.name), ['Sol Ring']);
    assert.ok(r.body.deck.main.some(c => c.name === 'Lathril'));
    const l = await api('GET', '/api/decks');
    assert.deepStrictEqual(l.body.map(d => d.id), ['ring-ball']);
  });
  await t('Bad import is a 400', async () => {
    const r = await api('POST', '/api/decks/import', { url: 'https://example.com/x' });
    assert.strictEqual(r.status, 400);
  });
  await t('Export to Forge writes a .dck where Forge looks', async () => {
    const r = await api('POST', '/api/forge/export/ring-ball');
    assert.ok(fs.readFileSync(r.body.file, 'utf8').includes('[Commander]\n1 Sol Ring'));
    assert.ok(r.body.file.includes(path.join('.forge', 'decks', 'commander')));
  });
  await t('Forge sim job runs and summarises', async () => {
    await api('POST', '/api/decks/import', { name: 'Deck Two', text: 'Commander\n1 Sonic the Hedgehog\nDeck\n99 Forest' });
    const r = await api('POST', '/api/forge/sims', { decks: ['ring-ball', 'deck-two'], games: 4 });
    assert.strictEqual(r.status, 200);
    let job;
    for (let i = 0; i < 50; i++) { job = (await api('GET', '/api/forge/sims/' + r.body.id)).body; if (job.status === 'done') break; await new Promise(x => setTimeout(x, 100)); }
    assert.strictEqual(job.status, 'done');
    assert.strictEqual(job.summary.played, 4);
    assert.strictEqual(job.summary.draws, 1);
    assert.strictEqual(job.summary.decks[0].wins + job.summary.decks[1].wins, 3);
    assert.strictEqual(job.results[0].rounds, 12);
  });
  await t('Sim needs 2 to 6 decks', async () => {
    const r = await api('POST', '/api/forge/sims', { decks: ['ring-ball'] });
    assert.strictEqual(r.status, 400);
  });
  await t('Token search', async () => {
    const r = await api('GET', '/api/tokens?q=saproling');
    assert.strictEqual(r.body[0].name, 'Saproling');
    assert.ok(r.body[0].token);
  });
  server.close(); mock.close();
  console.log(`\n${pass} passed`);
})();
