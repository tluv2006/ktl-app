// Writes api/catalog.json from the site's own data, so prices, stock and starting
// points have one source of truth (src/data). Run before zipping the API Lambda.
import { writeFileSync } from 'node:fs';
import { shopItems } from '../src/data/shop.js';
import { spendable } from '../src/data/index.js';

const catalog = {
  items: shopItems.map(({ id, name, cost, stock }) => ({ id, name, cost, stock })),
  players: spendable.map(({ name, pts }) => ({ name, pts }))
};
writeFileSync(new URL('./catalog.json', import.meta.url), JSON.stringify(catalog, null, 1));
console.log(`catalog: ${catalog.items.length} items, ${catalog.players.length} players`);
