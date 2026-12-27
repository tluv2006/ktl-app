// Writes api/catalog.json from the site's own data, so prices, stock and starting
// points have one source of truth (src/data). Run before zipping the API Lambda.
import { writeFileSync } from 'node:fs';
import { shopItems } from '../src/data/shop.js';
import { spendable, decks } from '../src/data/index.js';

const catalog = {
  items: shopItems.map(({ id, name, cost, stock }) => ({ id, name, cost, stock })),
  players: spendable.map(({ name, pts }) => ({ name, pts })),
  // The hand-entered decks, so votes can list them. The id is the Moxfield link id; a deck without one gets player:commander.
  decks: Object.entries(decks).flatMap(([player, list]) => list.map(([commander, name, link]) => ({ id: link || `${player}:${commander}`, name, commander, player })))
};
writeFileSync(new URL('./catalog.json', import.meta.url), JSON.stringify(catalog, null, 1));
console.log(`catalog: ${catalog.items.length} items, ${catalog.players.length} players`);
