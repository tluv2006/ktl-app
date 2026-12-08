// stock: null = unlimited. Prices are suggestions.
export const shopItems = [
  { id: 'seat', tier: 1, name: 'Seat choice', cost: 5, stock: null, text: 'Pick your seat in the turn order for one game.' },
  { id: 'booster', tier: 1, name: 'Booster pack', cost: 8, stock: 40, text: 'One sealed booster pack to keep. About 40 in stock.' },
  { id: 'lotr', tier: 1, name: 'Lord of the Rings play booster pack', cost: 10, stock: null, text: 'One play booster pack from Tales of Middle-earth, not the box.' },
  { id: 'rf', tier: 1, name: 'Reality Fractured play booster pack', cost: 10, stock: null, text: 'One play booster pack from Reality Fractured, not the box.' },
  { id: 'proxy', tier: 1, name: 'Proxy pass', cost: 8, stock: null, text: 'One proxy card allowed in your deck for a single game, per the house proxy rules.' },
  { id: 'mulligan', tier: 1, name: 'Free mulligan', cost: 12, stock: null, text: 'One extra free mulligan in a game of your choice.' },
  { id: 'foil', tier: 1, name: 'Foil upgrade', cost: 15, stock: null, text: 'Swap one card in your deck for its foil version from the prize stock.' },
  { id: 'playmat', tier: 2, name: 'Long playmat', cost: 20, stock: 4, text: 'One long playmat. 4 available.' },
  { id: 'sealed', tier: 2, name: 'Extra sealed booster', cost: 25, stock: null, text: 'Add one extra booster to your pool in a sealed draft.' },
  { id: 'twist', tier: 2, name: 'Table rule twist', cost: 30, stock: null, text: 'Name one house-rule twist for a single game, with the table’s consent.' },
  { id: 'deck', tier: 3, name: 'Commander deck', cost: 40, stock: 1, text: 'A ready-to-play Commander deck. 1 available. [Which deck to be confirmed.]' },
  { id: 'case', tier: 3, name: 'Eight-deck storage container', cost: 45, stock: 1, text: 'Carrying case that holds eight decks. 1 available.' },
  { id: 'avatar', tier: 3, name: 'Avatar booster bundle box', cost: 50, stock: 1, text: 'Boxed bundle of Avatar boosters. 1 available.' },
  { id: 'slab', tier: 3, name: 'Slab card', cost: 55, stock: 6, text: 'One graded slab, some worth $30 or more. About 6 slots; names and prices to fill in per slab.' },
  { id: 'cmdbox', tier: 3, name: 'Commander booster box 2026', cost: 60, stock: 1, text: 'Sealed Commander booster box. 1 available.' }
];
export const tiers = { 1: 'Tier 1 · Perks and packs (5 to 15 pts)', 2: 'Tier 2 · Mid (20 to 30 pts)', 3: 'Tier 3 · Big prizes (40 to 60 pts)' };
