import { useState } from 'react';
import Die from '../components/Die.jsx';

const G = [
  ['Spin the wheel', 'The spin wheel picks one deck from an opponent. Open the Spin Wheel page and spin for the player.'],
  ['Opponent’s choice', 'One opponent of your choice picks which of their own decks you play.'],
  ['Table’s choice', 'The whole table votes on your deck. Ties go to the host.'],
  ['High-bracket option', 'You get the strongest deck of an opponent, and everyone else at the table plays a deck at the same bracket or higher. Bracket rules: [TBD].'],
  ['Your choice + free mulligan', 'Pick any opponent’s deck yourself and take one free mulligan.'],
  ['Wild card', '[TBD] The host makes a gambit up on the spot.']
];
const items = G.map(([title, blurb], i) => ({ short: title, title: `${i + 1} · ${title}`, blurb }));
items.hint = 'Each player rolls once at the start of Day 1. The rolled gambit decides how they get an opponent’s deck.';

export default function Gambit() {
  const [landed, setLanded] = useState(-1);
  return (
    <>
      <div>
        <h1 className="text-4xl sm:text-5xl">Gambit Dice</h1>
        <p className="mt-3 text-base sm:text-lg opacity-75 max-w-2xl">Day 1 rule: nobody plays a deck they own. Roll the die to see how each player gets their opponent's deck.</p>
      </div>
      <Die items={items} onLand={setLanded} onStart={() => setLanded(-1)} />
      <section className="flex flex-col gap-4">
        <h2 className="text-2xl font-bold">The six gambits</h2>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {G.map(([t, text], i) => (
            <div key={t} className={'card bg-base-200 border ' + (landed === i ? 'border-warning' : 'border-base-300')}>
              <div className="card-body gap-2"><div className="font-bold text-warning">{i + 1} · {t}</div><p className="opacity-80">{text}</p></div>
            </div>
          ))}
        </div>
        <p className="text-sm opacity-60">Face 6 is a wild slot. Swap any gambit on the fly in Alaska.</p>
      </section>
    </>
  );
}
