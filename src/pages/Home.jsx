import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { schedule, players } from '../data/index.js';

const START = new Date(2026, 11, 26);   // Dec 26, 2026
const END = new Date(2027, 0, 2);       // end of Jan 1, 2027

const tiles = [
  ['/schedule', 'Schedule', 'Seven days, Dec 26 to Jan 1. See what is locked.'],
  ['/rules', 'Rules', 'Which rules apply, points, prizes and fair play.'],
  ['/decks', 'Decks', 'Every player’s decks, with Moxfield links.'],
  ['/wheel', 'Spin Wheel', 'Spin for a deck, or the All Decks chaos wheel.'],
  ['/life', 'Life Counter', 'Track life, poison and turns. Logs who won, with what, and when.'],
  ['/gambit', 'Gambit Dice', 'Day 1: how you get your opponent’s deck.'],
  ['/modes', 'Mode Dice', 'Roll the table format, with rulings and roles.'],
  ['/brackets', 'Bracket Scorer', 'Grade a deck against your pod’s bar.'],
  ['/standings', 'Standings', 'Leader points and spendable points.'],
  ['/shop', 'Cash Shop', 'Spend your yearly points. Opens after sealed night 1.']
];

function Countdown({ target }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const ms = Math.max(0, target - now), sec = Math.floor(ms / 1000);
  const parts = [['days', Math.floor(sec / 86400)], ['hours', Math.floor(sec / 3600) % 24], ['minutes', Math.floor(sec / 60) % 60], ['seconds', sec % 60]];
  return (
    <div className="flex flex-col items-center gap-2 w-full">
      <div className="grid grid-cols-4 gap-2 sm:gap-4 text-center w-full max-w-md">
        {parts.map(([l, v]) => (
          <div key={l} className="cd-box flex flex-col items-center py-3 px-1 min-w-0">
            <span className="cd-num">{String(v).padStart(2, '0')}</span>
            <span className="font-arcade text-[10px] sm:text-xs uppercase tracking-[.18em] opacity-70 mt-1.5">{l}</span>
          </div>))}
      </div>
      <div className="font-arcade uppercase tracking-[.25em] text-xs opacity-70">until Day 1</div>
    </div>);
}

export default function Home() {
  const now = new Date();
  const days = Math.ceil((START - now) / 86400000);
  const during = now >= START && now < END;
  const dayIdx = during ? Math.min(6, Math.floor((now - START) / 86400000)) : -1;
  const today = dayIdx >= 0 ? schedule[dayIdx] : null;
  const next = schedule[0];

  return (
    <>
      <div className="hero frame py-10 sm:py-14 px-2 relative overflow-hidden">
        <img src="/img/arcane.webp" alt="" aria-hidden="true" className="absolute inset-0 m-auto h-full max-h-[34rem] w-auto object-contain opacity-25 pointer-events-none select-none animate-[pulse_6s_ease-in-out_infinite]" />
        <div className="hero-content text-center flex-col gap-4 relative w-full px-2 sm:px-4">
          <div className="badge badge-outline border-primary/60 text-primary badge-lg tracking-[.2em] uppercase">Fairbanks, Alaska</div>
          <h1 className="text-4xl sm:text-5xl md:text-7xl leading-tight">KTL Commander Week</h1>
          <p className="text-base sm:text-lg opacity-80 max-w-xl">Seven days of Commander, sealed drafts and slab battles. Dec 26, 2026 to Jan 1, 2027.</p>
          {!during && days > 0 && <Countdown target={START.getTime()} />}
          {during && <div className="text-2xl font-bold text-accent">The week is on. It is {today.day}.</div>}
          {!during && days <= 0 && <div className="text-2xl font-bold text-accent">The week is done. See you next year.</div>}
          <div className="flex flex-wrap gap-2 justify-center">
            <Link to="/schedule" className="btn btn-warning btn-lg">See the schedule</Link>
            <Link to="/rules" className="btn btn-outline btn-lg">Read the rules</Link>
          </div>
        </div>
      </div>

      <div className="frame glow-blue"><div className="card-body gap-1">
        <div className="font-arcade text-xs uppercase tracking-[.2em] text-secondary">{during ? 'Today' : 'First up'}</div>
        <h2 className="card-title text-2xl">{(today || next).day} · {(today || next).title}</h2>
        <div className="text-sm opacity-60">{(today || next).date}</div>
        <p className="opacity-80 mt-1">{(today || next).text}</p>
      </div></div>

      <div>
        <h2 className="text-2xl font-bold mb-3">Choose your path</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {tiles.map(([to, name, text]) => (
            <Link key={to} to={to} className="frame frame-hover">
              <div className="card-body gap-1"><div className="font-display font-bold text-lg text-primary">{name}</div><p className="opacity-70 text-sm">{text}</p></div>
            </Link>
          ))}
        </div>
      </div>

      <div className="card bg-base-200"><div className="card-body gap-2">
        <h2 className="card-title">At the table</h2>
        <div className="flex flex-wrap gap-2">{players.map(p => <span key={p} className="badge badge-lg border-secondary/50 bg-secondary/10 text-base-content">{p}</span>)}</div>
      </div></div>
    </>
  );
}
