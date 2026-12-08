// Quick end-to-end check on the homelab: imports two small decks, has Forge play one game, prints the result.
// Run inside the container:  docker compose exec sim node smoke.js
const B = 'http://127.0.0.1:' + (process.env.PORT || 8088);
const A = 'Commander\n1 Krenko, Mob Boss\nDeck\n1 Sol Ring\n1 Lightning Bolt\n1 Goblin Instigator\n1 Legion Warboss\n95 Mountain\n';
const C = 'Commander\n1 Talrand, Sky Summoner\nDeck\n1 Sol Ring\n1 Counterspell\n1 Opt\n1 Brainstorm\n95 Island\n';
const call = async (m, u, b) => { const r = await fetch(B + u, { method: m, headers: { 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j; };
(async () => {
  const f = await call('GET', '/api/forge');
  console.log(f.installed ? `Forge ${f.version} found.` : 'Forge is NOT installed. Run: docker compose run --rm forge-fetch');
  if (!f.installed) process.exit(1);
  const a = await call('POST', '/api/decks/import', { name: 'Smoke Test Goblins', text: A });
  const c = await call('POST', '/api/decks/import', { name: 'Smoke Test Islands', text: C });
  for (const d of [a, c]) console.log(`Imported ${d.deck.name}: ${d.warnings.length ? d.warnings.join(' ') : 'no warnings'}`);
  const job = await call('POST', '/api/forge/sims', { decks: [a.deck.id, c.deck.id], games: 1, timeout: 300 });
  process.stdout.write('Forge is playing one game');
  let j;
  for (let i = 0; i < 200; i++) {
    await new Promise(r => setTimeout(r, 3000));
    j = await call('GET', '/api/forge/sims/' + job.id);
    if (!['running', 'queued'].includes(j.status)) break;
    process.stdout.write('.');
  }
  console.log('\nStatus:', j.status, j.error ? '- ' + j.error : '');
  if (j.summary) for (const d of j.summary.decks) console.log(`  ${d.name}: ${d.wins} win(s)${d.avgWinRound ? `, won on round ${d.avgWinRound}` : ''}`);
  if (j.summary && j.summary.draws) console.log(`  Draws: ${j.summary.draws}`);
  for (const d of [a, c]) await call('DELETE', '/api/decks/' + d.deck.id);
  const ok = j.status === 'done' && j.summary && j.summary.played === 1;
  console.log(ok ? 'SMOKE TEST PASSED' : `SMOKE TEST FAILED. Log: GET ${B}/api/forge/sims/${job.id}/log`);
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error('SMOKE TEST FAILED:', e.message); process.exit(1); });
