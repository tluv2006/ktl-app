import { useState } from 'react';
import { Link } from 'react-router-dom';
import Die from '../components/Die.jsx';
import { players as PLAYERS } from '../data/index.js';

const M = [
  { name: 'Commander free-for-all', short: 'Free-for-all', players: '3 to 6', decks: 'Your own deck, or the deck the gambit die gave you.', life: '40', points: '1 to play, 2 to win the table.',
    rules: ['Standard Commander rules.', 'Each player plays one 99-card singleton deck with a commander.', 'Table winner earns 2 leader points, everyone else 1.'], roles: [] },
  { name: 'Two-Headed Giant', short: 'Two-Headed Giant', players: '4 or 6 (teams of 2)', decks: 'Two decks per team, one per player.', life: '30 shared per team', points: 'Both teammates earn the win points.',
    rules: ['Teams share one life total and sit together.', 'Teams take turns together. Each player plays their own deck.', 'A team loses when its life total reaches 0.', 'Teams are picked by the host or by the die. A younger player is paired with an adult.'],
    roles: [{ name: 'Teammate', text: 'Plays your own deck and helps your partner. You win or lose together.' }] },
  { name: 'Planechase', short: 'Planechase', players: '3 to 6', decks: 'Your usual deck plus one shared planar deck.', life: '40', points: '1 to play, 2 to win the table.',
    rules: ['Build one shared planar deck from the lists in the decks forum.', 'On your turn you may roll the planar die for 1 mana, then 1 more each time after.', 'Planeswalk to a new plane, or trigger chaos, when the die says so.', 'Planes affect every player.'], roles: [] },
  { name: 'Archenemy', short: 'Archenemy', players: '4 to 6', decks: 'Your usual deck. The Archenemy also has a scheme deck.', life: '40 each', points: 'Archenemy win: 3 points. Team win: 2 each. Everyone else: 1.',
    rules: ['One player is the Archenemy and plays against the rest of the table.', 'Everyone else is on one team and shares the win.', 'The Archenemy starts each turn by setting a scheme in motion from the scheme deck.', 'Use the schemes list in the decks forum.', 'Who is the Archenemy is rolled fairly. The same player cannot be it twice in a row.'],
    roles: [{ name: 'Archenemy', text: 'Plays alone with the scheme deck, 40 life.' }, { name: 'Heroes', text: 'Team up against the Archenemy. You win together.' }] },
  { name: 'Kingdoms', short: 'Kingdoms', players: '6 (5 works by dropping the Usurper)', decks: 'Your usual deck.', life: '40, Monarch starts at 50', points: 'Winning side earns 2, everyone else 1. [TBD for the Usurper swap]',
    rules: ['Roles are dealt in secret. Only the Monarch is public.', 'The Monarch goes first and plays at 50 life.', 'Roles stay hidden until a win condition triggers or the game ends.', 'Politics are allowed and encouraged. Talk, trade promises and bluff.', 'Source: a fan-made Commander variant, not official.'],
    roles: [{ name: 'Monarch', text: 'Public from the start, 50 life. Wins by being the last player standing.' },
      { name: 'Knight', text: 'Protects the Monarch. If only the Monarch and Knight remain, the Knight reveals and both win.' },
      { name: 'Bandit (two players)', text: 'Wants the Monarch dead. When the Monarch is eliminated, Bandits reveal and win.' },
      { name: 'Assassin', text: 'Wins by being the last player standing. Needs no one dead on their own hit.' },
      { name: 'Usurper', text: 'Wins by landing the killing blow on the Monarch. Then swaps with the old Monarch: new Monarch at 50 life, old one becomes the Usurper at 1 life.' }] },
  { name: 'Bounty Hunter', short: 'Bounty Hunter', players: '4 to 6', decks: 'Your usual deck.', life: '40', points: '1 to play, 2 to win. Plus up to 2 bonus points from hits and bodyguard help. No age handicap for now.',
    rules: ['Everyone gets a secret Target and a secret Ward. Nobody is their own target or ward, and your target is never your ward.', 'Assignments are dealt by the host tool: a random cycle, so every player has exactly one hunter and one bodyguard.',
      'Hit bonus: +1 point if your Target is eliminated. +1 more if you did it.', 'Bodyguard bonus: +1 point if your Ward wins the table. Also +1 once per game if you counter or redirect something aimed at your Ward, or give them an extra card.',
      'Bonus cap: 2 points per game, so luck cannot run away with the standings.', 'Battle prize: the player with the most bonus points takes a slab from the battle pool, free. Ties draw at random. The Life Counter handles it.', 'Politics are the point. Make deals, protect people, then decide whether to keep your word.'],
    roles: [{ name: 'Hunter', text: 'You have a secret Target. Help them get eliminated, or do it yourself, for bonus points.' }, { name: 'Bodyguard', text: 'You have a secret Ward. Keep them alive and help them for bonus points.' }] },
  { name: 'Chaos Wheel', short: 'Chaos Wheel', players: '3 to 6', decks: 'Every player spins the All Decks wheel and plays whatever deck it lands on, from anyone’s collection.', life: '40', points: '1 to play, 2 to win the table.',
    rules: ['Open the Spin Wheel page and pick the All Decks wheel.', 'Each player spins once and plays the deck it lands on.', 'If you land on your own deck, spin again.', 'If a deck is already taken, spin again.', 'Deck owners help explain their deck, in plain words, before the game.'], roles: [] }
];
const items = M.map(m => ({ short: m.short, title: m.name, blurb: m.rules[0] }));
items.hint = 'Roll once per game. The host can re-roll if the table is the wrong size for the result.';

const shuffle = (a) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };

export default function Modes() {
  const [idx, setIdx] = useState(-1);
  const [deal, setDeal] = useState(null);
  const [reveal, setReveal] = useState(false);
  const mode = idx >= 0 ? M[idx] : null;
  const canDeal = mode && (mode.name === 'Kingdoms' || mode.name === 'Bounty Hunter');

  function dealRoles() {
    let rows;
    if (mode.name === 'Kingdoms') {
      const roles = shuffle(['Monarch', 'Knight', 'Bandit', 'Bandit', 'Assassin', 'Usurper']);
      rows = PLAYERS.map((p, i) => ({ name: p, pub: roles[i] === 'Monarch' ? 'Monarch' : 'Hidden', secret: roles[i] }));
    } else {
      const p = shuffle(PLAYERS);
      const k = 2 + Math.floor(Math.random() * (p.length - 2));
      const target = {}, ward = {};
      p.forEach((x, i) => { target[x] = p[(i + 1) % p.length]; ward[x] = p[(i + k) % p.length]; });
      rows = PLAYERS.map(x => ({ name: x, pub: 'Hidden', secret: `Target: ${target[x]} | Ward: ${ward[x]}` }));
    }
    setDeal(rows); setReveal(false);
  }

  return (
    <>
      <div>
        <h1 className="text-4xl sm:text-5xl">Game Mode Dice</h1>
        <p className="mt-3 text-base sm:text-lg opacity-75 max-w-2xl">Roll to pick the table format for the next game. Every result shows the decks needed, the roles and the ruling.</p>
      </div>
      <Die items={items} onLand={(i) => { setIdx(i); setDeal(null); setReveal(false); }} onStart={() => { setIdx(-1); setDeal(null); }} />

      {mode && (
        <section className="card bg-base-200"><div className="card-body gap-5">
          <h2 className="text-2xl font-bold">{mode.name}: the ruling</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[['Players', mode.players], ['Decks needed', mode.decks], ['Starting life', mode.life], ['Points', mode.points]].map(([k, v]) => (
              <div key={k} className="bg-base-300 rounded-box p-4"><div className="text-xs uppercase tracking-wider opacity-60">{k}</div><div className="mt-1">{v}</div></div>
            ))}
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="flex flex-col gap-2"><h3 className="text-xl font-bold text-warning">How it plays</h3>
              {mode.rules.map(r => <div key={r} className="pl-3 border-l-4 border-base-300 opacity-90">{r}</div>)}</div>
            {mode.roles.length > 0 && <div className="flex flex-col gap-2"><h3 className="text-xl font-bold text-warning">Roles</h3>
              {mode.roles.map(r => <div key={r.name} className="bg-base-300 rounded-box p-3"><div className="font-bold">{r.name}</div><div className="opacity-80 text-sm mt-1">{r.text}</div></div>)}</div>}
          </div>
          <div className="flex flex-wrap gap-2">
            {mode.name === 'Chaos Wheel' && <Link className="btn btn-accent" to="/wheel">Open the All Decks wheel</Link>}
            <Link className="btn btn-outline" to="/gambit">Roll the Gambit Dice</Link>
            <Link className="btn btn-outline" to="/schedule">See the schedule</Link>
          </div>
        </div></section>
      )}

      {canDeal && (
        <section className="card bg-base-200"><div className="card-body gap-4">
          <h2 className="text-2xl font-bold">Role dealer</h2>
          <p className="opacity-70">{mode.name === 'Kingdoms' ? 'Deals one secret role to each of the six players. Only the Monarch is shown. Use Reveal at the end of a game.' : 'Deals each player a secret Target and a secret Ward. The deal is a random cycle, so it is fair and nobody gets their own name.'}</p>
          <div className="flex flex-wrap gap-3">
            <button className="btn btn-warning" onClick={dealRoles}>Deal roles</button>
            <button className="btn btn-outline" onClick={() => setReveal(!reveal)} disabled={!deal}>{reveal ? 'Hide roles' : 'Reveal all (host only)'}</button>
          </div>
          {deal && <div className="flex flex-col gap-2">{deal.map(d => (
            <div key={d.name} className="flex justify-between gap-3 flex-wrap bg-base-300 rounded-box px-4 py-3"><b>{d.name}</b><span className="opacity-80">{reveal ? d.secret : d.pub}</span></div>))}</div>}
          <p className="text-sm opacity-60">Planned: the Discord bot posts the Monarch in the channel and DMs every other role. Not wired up yet, so today the host deals here and hides the roles.</p>
        </div></section>
      )}
    </>
  );
}
