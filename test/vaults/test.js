const L = require('./lib.js');
const { PEOPLE: P, call, interact, discordLog, E } = L;
let pass = 0, fail = 0;
const ok = (cond, msg, extra) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ ' + msg, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ''); } };
const since = (n) => discordLog.slice(n);
const T = (s) => console.log('\n' + s);

(async () => {
  await L.tables(); await L.link();
  const sol = L.byName('Sol Ring') || L.SF[0];
  const cards = L.SF.slice(0, 8);

  T('1. Import a ManaBox CSV and a Moxfield CSV');
  const { parseCollectionCsv } = require(require('path').join(require('os').tmpdir(), 'ktl-vault-test-build/api/playervault.js'));
  const manabox = 'Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID,Purchase price,Misprint,Altered,Condition,Language,Purchase price currency\n' +
    cards.slice(0, 4).map((c, k) => `"${c.name}",${c.set},"${c.set_name}",${c.collector_number},${k === 1 ? 'foil' : 'normal'},rare,${k + 1},1${k},${c.id},1.00,false,false,near_mint,en,USD`).join('\n') + '\nNot A Real Card,xxx,X,1,normal,common,1,99,,0,false,false,nm,en,USD\n';
  const mb = parseCollectionCsv(manabox);
  ok(mb.format === 'ManaBox' && mb.cards.length === 5 && mb.cards[1].finish === 'foil' && mb.cards[3].qty === 4, 'ManaBox CSV parsed (format, finish, quantity)', mb);
  const mox = 'Count,Tradelist Count,Name,Edition,Condition,Language,Foil,Tags,Last Modified,Collector Number,Alter,Proxy,Purchase Price\n' +
    `"2","1","${cards[4].name}","${cards[4].set}","Near Mint","English","","","2026-12-01","${cards[4].collector_number}","False","False",""\n"1","0","${cards[5].name}","${cards[5].set}","Near Mint","English","etched","","2026-12-01","${cards[5].collector_number}","False","False",""`;
  const mx = parseCollectionCsv(mox);
  ok(mx.format === 'Moxfield' && mx.cards[0].tradelist === true && mx.cards[0].qty === 2 && mx.cards[1].finish === 'etched', 'Moxfield CSV parsed (tradelist, count, etched)', mx);
  // browser copy must agree with the server copy
  const web = await import(require('path').resolve(__dirname, '../../src/lib/collection.js'));
  ok(JSON.stringify(web.parseCollectionCsv(manabox)) === JSON.stringify(mb) && JSON.stringify(web.parseCollectionCsv(mox)) === JSON.stringify(mx), 'Site parser and API parser give identical results');

  let r = await call(P.jaxon, 'POST /vault/me', { action: 'bulk', cards: mb.cards });
  ok(r.status === 200 && r.body.added.length === 4 && r.body.missing.length === 1 && r.body.missing[0] === 'Not A Real Card', 'Bulk add: 4 found, 1 reported missing', r.body.missing);
  ok(r.body.added.every(c => c.forTrade === false), 'New cards default to trade OFF');
  r = await call(P.jaxon, 'POST /vault/me', { action: 'bulk', cards: [mb.cards[0]] });
  r = await call(P.jaxon, 'GET /vault/me');
  const j0 = r.body.cards.find(c => c.name === cards[0].name);
  ok(r.body.cards.length === 4 && j0.qty === 2, 'Same printing + finish stacks into one row (qty 2)', r.body.cards.map(c => [c.name, c.qty]));
  r = await call(P.jaxon, 'POST /vault/me', { action: 'bulk', cards: Array.from({ length: 76 }, () => mb.cards[0]) });
  ok(r.status === 400, 'More than 75 cards per call is refused (keeps each call short)');
  r = await call(P.josiah, 'POST /vault/me', { action: 'bulk', cards: mx.cards.map(c => ({ ...c, forTrade: c.tradelist })) });
  ok(r.status === 200 && r.body.added.find(c => c.name === cards[4].name).forTrade === true && r.body.added.find(c => c.name === cards[5].name).forTrade === false, 'Moxfield tradelist option marks only tradelist cards for trade');

  T('2. Privacy');
  r = await call(P.emailUser, 'GET /vault/me');
  ok(r.status === 403, 'Non-Discord sign-in cannot open a vault');
  r = await call(P.josiah, 'GET /vault/me');
  ok(r.body.cards.every(c => c.owner === P.josiah.discord) && !r.body.cards.some(c => c.name === cards[0].name), 'Josiah sees only his own vault');
  r = await call(P.josiah, 'POST /vault/me', { action: 'update', cardId: j0.id, forTrade: true });
  ok(r.status === 404, "Josiah cannot change Jaxon's card (it is not in his partition)");
  r = await call(P.josiah, 'POST /vault/me', { action: 'remove', cardId: j0.id });
  ok(r.status === 404, "Josiah cannot remove Jaxon's card");

  T('3. Put a card up for trade -> board + #trades feed');
  let n = discordLog.length;
  r = await call(P.jaxon, 'POST /vault/me', { action: 'update', cardId: j0.id, forTrade: true });
  ok(r.status === 200 && r.body.forTrade, 'Jaxon turns trade on');
  const feed = since(n).find(x => x.path === '/channels/C_TRADES/messages');
  ok(feed && feed.body.content.includes(cards[0].name) && feed.body.allowed_mentions.parse.length === 0, '#trades gets a listing post (no pings)', feed);
  r = await call(P.josiah, 'GET /trades');
  ok(r.body.board.some(c => c.id === j0.id && c.ownerName === 'Jaxon'), 'Up for Trades board shows the card with owner name', r.body.board.map(c => [c.name, c.ownerName]));
  ok(!r.body.board.some(c => c.name === cards[1].name), 'Cards with trade off stay off the board');

  T('4. Card-for-card request -> #requests + DM, owner-only buttons');
  const jos5 = (await call(P.josiah, 'GET /vault/me')).body.cards.find(c => c.name === cards[5].name);
  n = discordLog.length;
  r = await call(P.josiah, 'POST /trades', { action: 'request', owner: P.jaxon.discord, cardId: j0.id, offer: { type: 'card', cardId: jos5.id }, note: 'Swap at the table? @everyone <script>' });
  ok(r.status === 200 && r.body.status === 'requested' && r.body.from.name === 'Josiah' && r.body.to.name === 'Jaxon', 'Request saved with both names', r.body);
  const t1 = r.body.id;
  const post = since(n).find(x => x.path === '/channels/C_REQ/messages');
  ok(post && post.body.content.includes(`<@${P.jaxon.discord}>`) && post.body.content.includes(`<@${P.josiah.discord}>`) && post.body.components[0].components.map(b => b.custom_id).join() === `tr:accept:${t1},tr:decline:${t1}`, '#requests post names the requester (name + Discord) with Accept/Decline', post && post.body.content);
  ok(post && JSON.stringify(post.body.allowed_mentions) === JSON.stringify({ users: [P.jaxon.discord] }), 'Only the owner is pinged (no @everyone)');
  ok(since(n).some(x => x.path === `/channels/DM_${P.jaxon.discord}/messages`), 'Owner gets a DM too');
  r = await call(P.josiah, 'POST /trades', { action: 'request', owner: P.jaxon.discord, cardId: j0.id, offer: { type: 'cash', cash: '5' } });
  ok(r.status === 409, 'One open request per card per person');
  r = await call(P.jaxon, 'POST /trades', { action: 'request', owner: P.jaxon.discord, cardId: j0.id, offer: { type: 'cash', cash: '5' } });
  ok(r.status === 400, 'Cannot request your own card');
  r = await call(P.josiah, 'POST /trades', { action: 'request', owner: P.jaxon.discord, cardId: (await call(P.jaxon, 'GET /vault/me')).body.cards.find(c => c.name === cards[1].name).id, offer: { type: 'cash', cash: '5' } });
  ok(r.status === 409, 'Cannot request a card that is not up for trade');

  let res = await interact(P.josiah, { custom_id: `tr:accept:${t1}`, component_type: 2 }, 3);
  ok(res.data.flags === 64 && /Only the card owner/.test(res.data.content), 'Requester pressing Accept is refused (owner-only)', res);
  n = discordLog.length;
  res = await interact(P.jaxon, { custom_id: `tr:accept:${t1}`, component_type: 2 }, 3);
  ok(/Accepted/.test(res.data.content), 'Owner accepts from Discord', res);
  ok(since(n).some(x => x.method === 'PATCH' && x.body.content.includes('Accepted')), 'Original request message is edited to Accepted (buttons removed)');
  const acc = since(n).find(x => x.method === 'POST' && x.path === '/channels/C_REQ/messages');
  ok(acc && acc.body.components[0].components.some(b => b.custom_id === `tr:done:${t1}`), 'Follow-up post has Mark done / Cancel');

  T('5. Both mark done -> cards move');
  r = await call(P.jaxon, 'POST /trades', { action: 'complete', id: t1 });
  ok(r.status === 200 && r.body.status === 'accepted' && r.body.doneBy.length === 1, 'First Mark done waits for the other side');
  n = discordLog.length;
  res = await interact(P.josiah, { custom_id: `tr:done:${t1}`, component_type: 2 }, 3);
  ok(/Trade complete/.test(res.data.content), 'Second Mark done (from Discord) completes it', res);
  const jx = (await call(P.jaxon, 'GET /vault/me')).body.cards, js = (await call(P.josiah, 'GET /vault/me')).body.cards;
  ok(jx.find(c => c.id === j0.id).qty === 1, 'Jaxon now has 1 of the 2 copies');
  ok(js.some(c => c.id === j0.id && c.qty === 1 && c.forTrade === false), 'Josiah received the card (trade off in his vault)');
  ok(jx.some(c => c.id === jos5.id && c.qty === 1) && !js.some(c => c.id === jos5.id), 'Josiah\'s offered card moved to Jaxon (row removed at 0)');
  ok(since(n).some(x => x.path === '/channels/C_TRADES/messages' && x.body.content.includes('Trade complete')), '#trades announces the completed trade');
  r = await call(P.jaxon, 'POST /trades', { action: 'complete', id: t1 });
  ok(r.status === 409, 'A completed trade cannot be completed twice');

  T('6. Points trade settles in the shop balances');
  const j2 = jx.find(c => c.name === cards[2].name);
  await call(P.jaxon, 'POST /vault/me', { action: 'update', cardId: j2.id, forTrade: true });
  r = await call(P.josiah, 'POST /trades', { action: 'request', owner: P.jaxon.discord, cardId: j2.id, offer: { type: 'points', points: 500 } });
  ok(r.status === 409 && /points/.test(r.body.error), 'Offering more points than you have is refused', r.body);
  r = await call(P.trace, 'POST /trades', { action: 'request', owner: P.jaxon.discord, cardId: j2.id, offer: { type: 'points', points: 5 } });
  ok(r.status === 409 && /not linked/.test(r.body.error), 'Unlinked player cannot offer points', r.body);
  r = await call(P.josiah, 'POST /trades', { action: 'request', owner: P.jaxon.discord, cardId: j2.id, offer: { type: 'points', points: 20 } });
  const t2 = r.body.id;
  await call(P.jaxon, 'POST /trades', { action: 'accept', id: t2 });
  await call(P.jaxon, 'POST /trades', { action: 'complete', id: t2 });
  r = await call(P.josiah, 'POST /trades', { action: 'complete', id: t2 });
  ok(r.status === 200 && r.body.status === 'completed', 'Points trade completed', r.body);
  const shop = await L.db.send(new L.QueryCommand({ TableName: E.TABLE, KeyConditionExpression: 'pk = :p AND begins_with(sk, :s)', ExpressionAttributeValues: { ':p': 'POD#ktl-2026', ':s': 'PUR#' } }));
  const recs = shop.Items.filter(x => x.tradeId === t2);
  ok(recs.length === 2 && recs.find(x => x.player === 'Josiah').cost === 20 && recs.find(x => x.player === 'Jaxon').cost === -20, 'Two shop records: Josiah -20 points, Jaxon +20', recs);
  r = await call(P.josiah, 'GET /trades');
  ok(r.body.me.points === 76 - 20, `Josiah's balance is now ${76 - 20}`, r.body.me);

  T('7. Cash offer, decline, cancel, expiry, limits');
  const j3 = jx.find(c => c.name === cards[3].name);
  await call(P.jaxon, 'POST /vault/me', { action: 'update', cardId: j3.id, forTrade: true });
  r = await call(P.trace, 'POST /trades', { action: 'request', owner: P.jaxon.discord, cardId: j3.id, offer: { type: 'cash', cash: '$25' } });
  ok(r.status === 200 && r.body.offer.cash === 25, 'Unlinked player can still offer cash ($25 recorded)', r.body);
  const t3 = r.body.id;
  r = await call(P.trace, 'POST /trades', { action: 'accept', id: t3 });
  ok(r.status === 403, 'Requester cannot accept their own request on the site either');
  n = discordLog.length;
  r = await call(P.jaxon, 'POST /trades', { action: 'decline', id: t3 });
  ok(r.body.status === 'declined' && since(n).some(x => x.path === `/channels/DM_${P.trace.discord}/messages` && /declined/.test(x.body.content)), 'Decline DMs the requester');
  r = await call(P.trace, 'POST /trades', { action: 'request', owner: P.jaxon.discord, cardId: j3.id, offer: { type: 'cash', cash: '30' } });
  const t4 = r.body.id;
  r = await call(P.jaxon, 'POST /trades', { action: 'cancel', id: t4 });
  ok(r.status === 403, 'Owner cannot cancel a pending request (they decline instead)');
  r = await call(P.trace, 'POST /trades', { action: 'cancel', id: t4 });
  ok(r.body.status === 'cancelled', 'Requester cancels');
  r = await call(P.trace, 'POST /trades', { action: 'request', owner: P.jaxon.discord, cardId: j3.id, offer: { type: 'cash', cash: '31' } });
  const t5 = r.body.id;
  await L.db.send(new L.UpdateCommand({ TableName: E.VAULT_TABLE, Key: { pk: 'TRADES', sk: 'T#' + t5 }, UpdateExpression: 'SET expiresAt = :x', ExpressionAttributeValues: { ':x': '2026-01-01T00:00:00.000Z' } }));
  r = await call(P.jaxon, 'POST /trades', { action: 'accept', id: t5 });
  ok(r.status === 409 && /expired/.test(r.body.error), 'Requests expire after 7 days', r.body);
  await L.db.send(new L.PutCommand({ TableName: E.VAULT_TABLE, Item: { pk: 'USER#' + P.trace.discord, sk: 'DAY#' + new Date().toISOString().slice(0, 10), requests: 10 } }));
  r = await call(P.trace, 'POST /trades', { action: 'request', owner: P.jaxon.discord, cardId: j3.id, offer: { type: 'cash', cash: '32' } });
  ok(r.status === 429, '11th request in a day is refused', r.body);

  T('8. #vaults channel intake with quantity');
  L.channelMsgs.C_VAULTS = [{ id: '900', content: 'old', author: { id: '1' } }];
  L.channelMsgs.C_SLAB = [{ id: '800', content: 'old', author: { id: '1' } }];
  await L.bot().handler({ task: 'slab-poll' }); // first run sets cursors
  const c6 = cards[6];
  L.channelMsgs.C_VAULTS.push({ id: '901', channel_id: 'C_VAULTS', content: `adding [[3x ${c6.name}]] and [[Nope Not Real]]`, author: { id: P.trace.discord, username: 'trace' }, member: { nick: 'Trace D' } });
  n = discordLog.length;
  const out = await L.bot().handler({ task: 'slab-poll' });
  ok(out.vaults && out.vaults.handled === 1, '#vaults poll handled one card', out);
  const entry = since(n).find(x => x.body && x.body.components);
  ok(entry && entry.body.components.at(-1).components[0].custom_id.startsWith('pv:ok:') && /Add 3×/.test(entry.body.components.at(-1).components[0].label), 'Entry buttons are vault buttons with quantity 3', entry && entry.body.components);
  ok(since(n).some(x => x.body && /couldn't find/.test(x.body.content || '')), 'Unknown card gets a not-found reply');
  const okBtn = entry.body.components.at(-1).components.find(b => b.custom_id.endsWith(':foil')).custom_id;
  res = await interact(P.jaxon, { custom_id: okBtn, component_type: 2 }, 3);
  ok(res.data.flags === 64, 'Someone else pressing Add is refused');
  res = await interact(P.trace, { custom_id: okBtn, component_type: 2 }, 3);
  ok(res.type === 7 && /Added to/.test(res.data.content) && /Trade is \*\*off\*\*/.test(res.data.content), 'Poster confirms; message says trade is off', res);
  r = await call(P.trace, 'GET /vault/me');
  ok(r.body.cards.some(c => c.name === c6.name && c.qty === 3 && c.finish === 'foil'), 'Card landed in Trace\'s vault: 3 foil', r.body.cards);
  ok(out.slab && out.slab.read === 0, 'Slab channel poll still runs alongside');

  T('9. /vault commands');
  res = await interact(P.trace, { name: 'vault', options: [{ type: 1, name: 'show' }] });
  ok(res.data.flags === 64 && res.data.content.includes(c6.name) && /3 cards/.test(res.data.content), '/vault show lists the vault privately', res.data.content);
  n = discordLog.length;
  res = await interact(P.jaxon, { name: 'vault', options: [{ type: 1, name: 'dm' }] });
  ok(/DMs/.test(res.data.content) && since(n).some(x => x.path === `/channels/DM_${P.jaxon.discord}/messages`), '/vault dm sends the list by DM');
  res = await interact(P.trace, { name: 'vault', options: [{ type: 1, name: 'trade', options: [{ name: 'card', value: c6.name.slice(0, 3).toLowerCase(), focused: true }] }] }, 4);
  const tid = (res.data.choices || [])[0];
  ok(res.type === 8 && tid && tid.name.startsWith(c6.name), 'Autocomplete suggests cards from your own vault', res);
  n = discordLog.length;
  res = await interact(P.trace, { name: 'vault', options: [{ type: 1, name: 'trade', options: [{ name: 'card', value: tid.value }] }] });
  ok(/Up for trade/.test(res.data.content) && since(n).some(x => x.path === '/channels/C_TRADES/messages'), '/vault trade turns it on and posts in #trades', res.data.content);
  res = await interact(P.jaxon, { name: 'vault', options: [{ type: 1, name: 'player', options: [{ name: 'user', value: P.trace.discord }] }] });
  ok(res.data.content.includes(c6.name), '/vault player shows another player\'s cards up for trade');
  res = await interact(P.trace, { name: 'vault', options: [{ type: 1, name: 'trades' }] });
  ok(/No open trades|open trades/.test(res.data.content), '/vault trades answers', res.data.content);
  res = await interact(P.trace, { name: 'vault', options: [{ type: 1, name: 'remove', options: [{ name: 'card', value: tid.value }] }] });
  ok(/Removed/.test(res.data.content), '/vault remove works');
  r = await call(P.jaxon, 'GET /trades');
  ok(!r.body.board.some(c => c.name === c6.name && c.owner === P.trace.discord), 'Removed card left the board');

  T('10. Moxfield deck link');
  L.moxDecks.abc123xyz = { name: 'Test Deck', boards: { commanders: { cards: { a: { quantity: 1, finish: 'foil', card: { scryfall_id: cards[7].id, name: cards[7].name, set: cards[7].set, cn: cards[7].collector_number } } } },
    mainboard: { cards: { b: { quantity: 2, finish: 'nonFoil', card: { scryfall_id: cards[0].id, name: cards[0].name, set: cards[0].set, cn: cards[0].collector_number } } } }, maybeboard: { cards: { c: { quantity: 1, card: { name: 'Skip Me' } } } } } };
  r = await call(P.trace, 'POST /vault/me', { action: 'parse-moxfield', url: 'https://moxfield.com/decks/abc123xyz' });
  ok(r.status === 200 && r.body.cards.length === 2 && r.body.cards[0].finish === 'foil' && !r.body.cards.some(c => c.name === 'Skip Me'), 'Deck link read (commander foil, maybeboard skipped)', r.body);
  r = await call(P.trace, 'POST /vault/me', { action: 'parse-moxfield', url: 'https://moxfield.com/decks/private1' });
  ok(r.status === 502, 'Private or blocked deck gives a clear message');

  T('11. Signature check still enforced');
  const bad = L.signed({ type: 1 }); bad.headers['x-signature-ed25519'] = '00'.repeat(64);
  ok((await L.bot().handler(bad)).statusCode === 401, 'Bad signature rejected');

  T('12. Trade buttons in Discord');
  // #vaults confirmation -> owner puts it up for trade with one click
  L.channelMsgs.C_VAULTS.push({ id: '902', channel_id: 'C_VAULTS', content: `[[${cards[7].name}]]`, author: { id: P.josiah.discord, username: 'jos' }, member: { nick: 'Josiah K' } });
  n = discordLog.length; await L.bot().handler({ task: 'slab-poll' });
  const e2 = since(n).find(x => x.body && x.body.components);
  const add2 = e2.body.components.at(-1).components[0].custom_id;
  res = await interact(P.josiah, { custom_id: add2, component_type: 2 }, 3);
  const putBtn = res.data.components[0].components[0];
  ok(putBtn.custom_id.startsWith('pt:') && /Put up for trade/.test(putBtn.label), 'Added-card message has a "Put up for trade" button');
  res = await interact(P.trace, { custom_id: putBtn.custom_id, component_type: 2 }, 3, { message: { content: res.data.content, embeds: res.data.embeds } });
  ok(res.data.flags === 64, 'Only the owner can put it up for trade');
  n = discordLog.length;
  res = await interact(P.josiah, { custom_id: putBtn.custom_id, component_type: 2 }, 3, { message: { content: 'x\nTrade is **off**. To offer it: …', embeds: [] } });
  ok(res.type === 7 && /Up for trade/.test(res.data.content) && res.data.components.length === 0, 'Owner click lists it and removes the button', res.data);
  const listing = since(n).find(x => x.path === '/channels/C_TRADES/messages');
  const reqBtn = listing && listing.body.components[0].components.find(b => b.custom_id && b.custom_id.startsWith('tq:'));
  ok(reqBtn && listing.body.components[0].components.some(b => b.style === 5), '#trades listing has "Request trade" and "Open Trades" buttons', listing && listing.body.components);
  ok(reqBtn.custom_id.length <= 100, 'Button id fits Discord\'s 100-character limit');
  // Josiah can't request his own; Jaxon gets a private offer menu
  res = await interact(P.josiah, { custom_id: reqBtn.custom_id, component_type: 2 }, 3);
  ok(res.data.flags === 64 && /your own/.test(res.data.content), 'Owner pressing Request trade is told it is their own card');
  res = await interact(P.jaxon, { custom_id: reqBtn.custom_id, component_type: 2 }, 3);
  const menu = res.data.components;
  ok(res.data.flags === 64 && menu[0].components[0].type === 3 && menu[0].components[0].options.length > 0 && menu[1].components.some(b => /points/.test(b.label)) && menu[1].components.some(b => /cash/.test(b.label)), 'Requester gets a private menu: pick a card, points or cash', res.data);
  // card offer via the select
  n = discordLog.length;
  const offerId = menu[0].components[0].options[0].value;
  res = await interact(P.jaxon, { custom_id: menu[0].components[0].custom_id, component_type: 3, values: [offerId] }, 3);
  ok(res.type === 7 && /Request sent/.test(res.data.content), 'Picking a card sends the request', res.data);
  ok(since(n).some(x => x.path === '/channels/C_REQ/messages' && x.body.components), '#requests gets the request with Accept/Decline');
  res = await interact(P.jaxon, { custom_id: menu[0].components[0].custom_id, component_type: 3, values: [offerId] }, 3);
  ok(res.data.flags === 64 && /already/.test(res.data.content), 'A second request for the same card is refused');
  // cash via the pop-up form (Trace has no other request for this card)
  res = await interact(P.trace, { custom_id: reqBtn.custom_id, component_type: 2 }, 3);
  const cashBtn = res.data.components.at(-1).components.find(b => /cash/.test(b.label));
  res = await interact(P.trace, { custom_id: cashBtn.custom_id, component_type: 2 }, 3);
  ok(res.type === 9 && res.data.components.length === 2, 'Cash button opens a pop-up form (amount + note)', res);
  await L.db.send(new L.PutCommand({ TableName: E.VAULT_TABLE, Item: { pk: 'USER#' + P.trace.discord, sk: 'DAY#' + new Date().toISOString().slice(0, 10), requests: 0 } }));
  res = await interact(P.trace, { custom_id: res.data.custom_id, components: [{ type: 1, components: [{ type: 4, custom_id: 'amount', value: '15' }] }, { type: 1, components: [{ type: 4, custom_id: 'note', value: 'Cash at the venue' }] }] }, 5);
  ok(res.data.flags === 64 && /\$15 cash/.test(res.data.content), 'Form submit sends a $15 cash request', res.data);
  const tr = (await call(P.josiah, 'GET /trades')).body.mine.filter(t => t.status === 'requested' && t.to.id === P.josiah.discord);
  ok(tr.length === 2 && tr.some(t => t.note === 'Cash at the venue'), 'Owner sees both requests (with the note) on the site');

  T('13. Coming off trade deletes the #trades post');
  const delOf = (from, id) => since(from).some(x => x.method === 'DELETE' && x.path === `/channels/C_TRADES/messages/${id}`);
  const postId = (from) => { const i = discordLog.slice(from).findIndex(x => x.method === 'POST' && x.path === '/channels/C_TRADES/messages'); return i < 0 ? null : String(1000 + discordLog.slice(0, from + i + 1).filter(x => x.method === 'POST' && /\/messages$/.test(x.path)).length); };
  await call(P.trace, 'POST /vault/me', { action: 'bulk', cards: [{ scryfallId: cards[2].id }, { scryfallId: cards[3].id }, { scryfallId: cards[4].id, qty: 1 }] });
  const tv = (await call(P.trace, 'GET /vault/me')).body.cards;
  const a = tv.find(c => c.name === cards[2].name), b = tv.find(c => c.name === cards[3].name), d = tv.find(c => c.name === cards[4].name);
  // site: list then remove
  n = discordLog.length; await call(P.trace, 'POST /vault/me', { action: 'update', cardId: a.id, forTrade: true });
  const ida = postId(n);
  let row = await L.db.send(new L.GetCommand({ TableName: E.VAULT_TABLE, Key: { pk: 'USER#' + P.trace.discord, sk: 'CARD#' + a.id } }));
  ok(ida && row.Item.listingMsg && row.Item.listingMsg.messageId === ida, 'Listing post id is remembered on the card', row.Item.listingMsg);
  n = discordLog.length; await call(P.trace, 'POST /vault/me', { action: 'update', cardId: a.id, forTrade: true });
  ok(!since(n).some(x => x.path === '/channels/C_TRADES/messages'), 'Turning trade on again does not post a duplicate');
  n = discordLog.length; r = await call(P.trace, 'POST /vault/me', { action: 'remove', cardId: a.id });
  ok(r.status === 200 && delOf(n, ida), 'Removing the card on the site deletes its #trades post');
  // site: trade off
  n = discordLog.length; await call(P.trace, 'POST /vault/me', { action: 'update', cardId: b.id, forTrade: true }); const idb = postId(n);
  n = discordLog.length; await call(P.trace, 'POST /vault/me', { action: 'update', cardId: b.id, forTrade: false });
  ok(delOf(n, idb), 'Turning trade off on the site deletes the post');
  // Discord: /vault trade on, then /vault remove
  n = discordLog.length; await interact(P.trace, { name: 'vault', options: [{ type: 1, name: 'trade', options: [{ name: 'card', value: b.id }] }] }); const idb2 = postId(n);
  n = discordLog.length; await interact(P.trace, { name: 'vault', options: [{ type: 1, name: 'trade', options: [{ name: 'card', value: b.id }, { name: 'on', value: false }] }] });
  ok(idb2 && delOf(n, idb2), '/vault trade on:false deletes the post');
  n = discordLog.length; await interact(P.trace, { name: 'vault', options: [{ type: 1, name: 'trade', options: [{ name: 'card', value: b.id }] }] }); const idb3 = postId(n);
  n = discordLog.length; await interact(P.trace, { name: 'vault', options: [{ type: 1, name: 'remove', options: [{ name: 'card', value: b.id }] }] });
  ok(delOf(n, idb3), '/vault remove deletes the post');
  // traded away (last copy) -> post deleted
  n = discordLog.length; await call(P.trace, 'POST /vault/me', { action: 'update', cardId: d.id, forTrade: true }); const idd = postId(n);
  await L.db.send(new L.PutCommand({ TableName: E.VAULT_TABLE, Item: { pk: 'USER#' + P.jaxon.discord, sk: 'DAY#' + new Date().toISOString().slice(0, 10), requests: 0 } }));
  r = await call(P.jaxon, 'POST /trades', { action: 'request', owner: P.trace.discord, cardId: d.id, offer: { type: 'cash', cash: 10 } });
  await call(P.trace, 'POST /trades', { action: 'accept', id: r.body.id }); await call(P.trace, 'POST /trades', { action: 'complete', id: r.body.id });
  n = discordLog.length; const fin = await call(P.jaxon, 'POST /trades', { action: 'complete', id: r.body.id });
  ok(fin.body.status === 'completed' && delOf(n, idd), 'When the last copy is traded away, its #trades post is deleted', fin.body);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
