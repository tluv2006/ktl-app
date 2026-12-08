import { useEffect, useMemo, useState } from 'react';
import { decks, players } from '../data/index.js';
import { useAuth } from '../auth.jsx';
import SlabBattles from '../components/SlabBattles.jsx';

const KEY = 'ktl.matches.v1';
const SEATS = ['border-warning', 'border-accent', 'border-info', 'border-secondary', 'border-success', 'border-error'];
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const write = (m) => { try { localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* storage unavailable */ } };
const deckLabel = (d) => (d ? `${d[0]}${d[1] && d[1] !== d[0] ? ' · ' + d[1] : ''}` : '');

// Per-deck stats from logged matches. Suggest only: nothing here changes a bracket.
export function deckStats(matches) {
  const m = {};
  matches.forEach(g => g.players.forEach(p => {
    if (!p.deck) return;
    const k = p.deck;
    m[k] = m[k] || { deck: k, games: 0, wins: 0, winTurns: [] };
    m[k].games++;
    if (p.name === g.winner && p.deck === g.winnerDeck) { m[k].wins++; m[k].winTurns.push(g.turn); }
  }));
  return Object.values(m).map(s => {
    const avg = s.winTurns.length ? s.winTurns.reduce((a, b) => a + b, 0) / s.winTurns.length : null;
    let tip = '';
    if (s.wins >= 3 && avg <= 7) tip = `Wins fast (avg turn ${avg.toFixed(1)} over ${s.wins} wins). Consider bumping its bracket up one.`;
    else if (s.wins >= 3 && avg <= 9) tip = `Winning on a quick clock (avg turn ${avg.toFixed(1)}). Watch it.`;
    return { ...s, avg, tip };
  }).sort((a, b) => b.wins - a.wins || b.games - a.games);
}

// Bounty Hunter: the bonus leader is the slab battle pick. Ties draw at random. The host confirms it in the Slab Battle panel.
function BountyPrize({ players, onPick, onClose }) {
  const max = Math.max(...players.map(p => p.bonus));
  const leaders = players.filter(p => p.bonus === max);
  const [winner, setWinner] = useState(max > 0 && leaders.length === 1 ? leaders[0].name : null);
  useEffect(() => { if (winner) onPick({ winner, source: 'Bounty Hunter bonus leader', why: `${max} bonus` }); }, [winner]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <dialog className="modal modal-open"><div className="modal-box">
      <h3 className="font-bold text-2xl">Bounty Hunter results</h3>
      <div className="py-3 flex flex-col gap-1">{[...players].sort((a, b) => b.bonus - a.bonus).map(p => <div key={p.name} className="flex justify-between"><span>{p.name}</span><b>{p.bonus} bonus</b></div>)}</div>
      {max === 0 && <p className="text-warning">Nobody earned bonus points this game.</p>}
      {max > 0 && !winner && <div><p className="mb-2">Tie between {leaders.map(l => l.name).join(', ')}. Draw at random.</p><button className="btn btn-warning" onClick={() => setWinner(leaders[Math.floor(Math.random() * leaders.length)].name)}>Draw the winner</button></div>}
      {winner && <p><b className="text-accent">{winner}</b> leads on bonus points. If a slab battle is on, the host can make them the winner in the Slab Battle panel, and they crack the vault.</p>}
      <div className="modal-action"><button className="btn" onClick={onClose}>Done</button></div>
    </div></dialog>
  );
}

function Setup({ onStart }) {
  const [n, setN] = useState(4);
  const [life, setLife] = useState(40);
  const [mode, setMode] = useState('standard');
  const [seats, setSeats] = useState(() => Array.from({ length: 6 }, (_, i) => ({ name: players[i] || '', deckIdx: -1, custom: '' })));
  const upd = (i, patch) => setSeats(s => s.map((x, j) => j === i ? { ...x, ...patch } : x));
  const active = seats.slice(0, n);
  const ready = active.every(s => s.name.trim());
  return (
    <div className="card bg-base-200"><div className="card-body gap-4">
      <h2 className="text-2xl font-bold">New game</h2>
      <div className="flex flex-wrap gap-6 items-center">
        <div className="flex items-center gap-2"><span className="opacity-70">Players</span>
          {[2, 3, 4, 5, 6].map(k => <button key={k} className={'btn btn-sm ' + (n === k ? 'btn-warning' : 'btn-outline')} onClick={() => setN(k)}>{k}</button>)}</div>
        <div className="flex items-center gap-2"><span className="opacity-70">Mode</span>
          <button className={'btn btn-sm ' + (mode === 'standard' ? 'btn-warning' : 'btn-outline')} onClick={() => setMode('standard')}>Standard</button>
          <button className={'btn btn-sm ' + (mode === 'bounty' ? 'btn-warning' : 'btn-outline')} onClick={() => setMode('bounty')}>Bounty Hunter</button></div>
        <div className="flex items-center gap-2"><span className="opacity-70">Starting life</span>
          {[20, 30, 40, 50].map(k => <button key={k} className={'btn btn-sm ' + (life === k ? 'btn-warning' : 'btn-outline')} onClick={() => setLife(k)}>{k}</button>)}</div>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {active.map((s, i) => {
          const list = decks[s.name] || [];
          return (
            <div key={i} className={'rounded-box bg-base-300 p-4 flex flex-col gap-2 border-l-4 ' + SEATS[i]}>
              <div className="text-xs uppercase tracking-wider opacity-60">Seat {i + 1}</div>
              <select className="select select-bordered w-full" value={players.includes(s.name) ? s.name : '__custom'} onChange={e => upd(i, { name: e.target.value === '__custom' ? '' : e.target.value, deckIdx: -1 })}>
                {players.map(p => <option key={p}>{p}</option>)}<option value="__custom">Someone else...</option>
              </select>
              {!players.includes(s.name) && <input className="input input-bordered w-full" placeholder="Player name" value={s.name} onChange={e => upd(i, { name: e.target.value })} />}
              {list.length > 0 ? (
                <select className="select select-bordered w-full" value={s.deckIdx} onChange={e => upd(i, { deckIdx: +e.target.value, custom: '' })}>
                  <option value={-1}>Pick a deck</option>{list.map((d, j) => <option key={j} value={j}>{deckLabel(d)}</option>)}<option value={-2}>Other deck...</option>
                </select>
              ) : null}
              {(list.length === 0 || s.deckIdx === -2) && <input className="input input-bordered w-full" placeholder="Commander / deck name" value={s.custom} onChange={e => upd(i, { custom: e.target.value })} />}
            </div>
          );
        })}
      </div>
      <button className="btn btn-warning btn-lg self-start" disabled={!ready} onClick={() => onStart(active.map(s => {
        const list = decks[s.name] || [];
        const d = s.deckIdx >= 0 ? list[s.deckIdx] : null;
        return { name: s.name.trim(), deck: d ? deckLabel(d) : s.custom.trim(), life, poison: 0, out: false, bonus: 0 };
      }), life, mode)}>Start game</button>
    </div></div>
  );
}

function Game({ initial, startLife, mode, onFinish, onCancel }) {
  const [ps, setPs] = useState(initial);
  const [turn, setTurn] = useState(1);
  const [pick, setPick] = useState(null); // winner index awaiting confirmation
  const set = (i, patch) => setPs(a => a.map((p, j) => j === i ? { ...p, ...patch } : p));
  const bump = (i, d) => setPs(a => a.map((p, j) => j === i ? { ...p, life: p.life + d } : p));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-4 bg-base-200 rounded-box p-4">
        <div className="font-bold text-lg">Turn</div>
        <button className="btn btn-square btn-outline" onClick={() => setTurn(t => Math.max(1, t - 1))}>-</button>
        <div className="text-4xl font-bold w-14 text-center text-warning">{turn}</div>
        <button className="btn btn-square btn-warning" onClick={() => setTurn(t => t + 1)}>+</button>
        <span className="opacity-60 text-sm">Count a full round as one turn. Tap + when the table comes back to seat 1.</span>
        <button className="btn btn-ghost btn-sm ml-auto" onClick={() => confirm('Discard this game?') && onCancel()}>Discard game</button>
      </div>
      <div className={'grid gap-4 ' + (ps.length <= 2 ? 'md:grid-cols-2' : ps.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2 xl:grid-cols-3')}>
        {ps.map((p, i) => (
          <div key={i} className={'card bg-base-200 border-t-4 ' + SEATS[i] + (p.out ? ' opacity-50' : '')}>
            <div className="card-body gap-3 items-center text-center">
              <div className="font-bold text-lg leading-tight">{p.name}</div>
              <div className="text-xs opacity-60 min-h-4">{p.deck}</div>
              <div className={'text-8xl font-bold leading-none ' + (p.life <= 0 ? 'text-error' : p.life <= 10 ? 'text-warning' : '')}>{p.life}</div>
              <div className="grid grid-cols-4 gap-2 w-full">
                {[-5, -1, 1, 5].map(d => <button key={d} className={'btn ' + (d < 0 ? 'btn-outline btn-error' : 'btn-outline btn-success')} onClick={() => bump(i, d)}>{d > 0 ? '+' + d : d}</button>)}
              </div>
              <div className="flex items-center gap-2 text-sm">
                <span className="opacity-70">Poison</span>
                <button className="btn btn-xs btn-outline" onClick={() => set(i, { poison: Math.max(0, p.poison - 1) })}>-</button>
                <b className={p.poison >= 10 ? 'text-error' : ''}>{p.poison}</b>
                <button className="btn btn-xs btn-outline" onClick={() => set(i, { poison: p.poison + 1 })}>+</button>
              </div>
              {mode === 'bounty' && (
                <div className="flex items-center gap-2 text-sm">
                  <span className="opacity-70">Bonus pts (max 2)</span>
                  <button className="btn btn-xs btn-outline" onClick={() => set(i, { bonus: Math.max(0, p.bonus - 1) })}>-</button>
                  <b className="text-warning">{p.bonus}</b>
                  <button className="btn btn-xs btn-outline" onClick={() => set(i, { bonus: Math.min(2, p.bonus + 1) })}>+</button>
                </div>)}
              <div className="flex gap-2">
                <button className={'btn btn-sm ' + (p.out ? 'btn-neutral' : 'btn-ghost')} onClick={() => set(i, { out: !p.out })}>{p.out ? 'Back in' : 'Eliminated'}</button>
                <button className="btn btn-sm btn-warning" onClick={() => setPick(i)}>Won</button>
              </div>
            </div>
          </div>
        ))}
      </div>
      {pick !== null && (
        <dialog className="modal modal-open"><div className="modal-box">
          <h3 className="font-bold text-xl">{ps[pick].name} won on turn {turn}?</h3>
          <p className="py-3 opacity-70">{ps[pick].deck || 'No deck named'} will be logged as the winning deck.</p>
          <div className="modal-action">
            <button className="btn btn-ghost" onClick={() => setPick(null)}>Not yet</button>
            <button className="btn btn-warning" onClick={() => onFinish({ players: ps, winner: ps[pick].name, winnerDeck: ps[pick].deck, turn, startLife, mode })}>Log the win</button>
          </div>
        </div><div className="modal-backdrop" onClick={() => setPick(null)} /></dialog>
      )}
    </div>
  );
}

export default function Life() {
  const [matches, setMatches] = useState(read);
  const [game, setGame] = useState(null);
  const [prize, setPrize] = useState(null);
  const [suggest, setSuggest] = useState(null);
  useEffect(() => { write(matches); }, [matches]);
  const stats = useMemo(() => deckStats(matches), [matches]);

  function finish(r) {
    setMatches(m => [{ id: Date.now(), at: new Date().toISOString(), winner: r.winner, winnerDeck: r.winnerDeck, turn: r.turn, mode: r.mode, players: r.players.map(p => ({ name: p.name, deck: p.deck, life: p.life, poison: p.poison, bonus: p.bonus || 0 })) }, ...m]);
    if (r.winner) setSuggest({ winner: r.winner, source: 'Life Counter', why: `won on turn ${r.turn}` });
    if (r.mode === 'bounty') setPrize(r.players.map(p => ({ name: p.name, bonus: p.bonus || 0 })));
    setGame(null);
  }
  function exportJson() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(matches, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'ktl-matches.json'; a.click(); URL.revokeObjectURL(url);
  }

  return (
    <>
      <div>
        <h1 className="text-4xl sm:text-5xl">Life Counter</h1>
        <p className="mt-3 text-base sm:text-lg opacity-75 max-w-2xl">Track life and poison, count turns, and log who won with which deck and on what turn. Fast wins can suggest a bracket bump on the Brackets page. That is a suggestion only.</p>
      </div>
      {prize && <BountyPrize players={prize} onPick={setSuggest} onClose={() => setPrize(null)} />}
      <SlabBattles suggest={suggest} gameRunning={!!game} />
      {game ? <Game initial={game.players} startLife={game.life} mode={game.mode} onFinish={finish} onCancel={() => setGame(null)} /> : <Setup onStart={(p, life, mode) => setGame({ players: p, life, mode })} />}

      {!game && (
        <>
          <section className="card bg-base-200"><div className="card-body gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-2xl font-bold">Deck results</h2>
              <div className="flex gap-2"><button className="btn btn-sm btn-outline" disabled={!matches.length} onClick={exportJson}>Export JSON</button>
                <button className="btn btn-sm btn-ghost" disabled={!matches.length} onClick={() => confirm('Delete all logged games on this device?') && setMatches([])}>Clear</button></div></div>
            {stats.length === 0 ? <p className="opacity-60">No games logged yet. Play one and it shows up here.</p> : (
              <div className="overflow-x-auto"><table className="table">
                <thead><tr><th>Deck</th><th className="text-right">Games</th><th className="text-right">Wins</th><th className="text-right">Avg win turn</th><th>Bracket suggestion</th></tr></thead>
                <tbody>{stats.map(s => <tr key={s.deck}><td className="font-semibold">{s.deck}</td><td className="text-right">{s.games}</td><td className="text-right">{s.wins}</td>
                  <td className="text-right">{s.avg ? s.avg.toFixed(1) : '-'}</td><td className="text-sm">{s.tip ? <span className="text-warning">{s.tip}</span> : <span className="opacity-40">None yet (needs 3 wins)</span>}</td></tr>)}</tbody>
              </table></div>)}
          </div></section>
          <section className="card bg-base-200"><div className="card-body gap-3">
            <h2 className="text-2xl font-bold">Game log</h2>
            {matches.length === 0 ? <p className="opacity-60">Nothing here yet.</p> : matches.map(g => (
              <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 bg-base-300 rounded-box px-4 py-3">
                <div><b>{g.winner}</b> won with <span className="opacity-80">{g.winnerDeck || 'an unnamed deck'}</span></div>
                <div className="text-sm opacity-60">Turn {g.turn} · {g.players.length} players · {new Date(g.at).toLocaleString()}</div>
                <button className="btn btn-xs btn-ghost" onClick={() => setMatches(m => m.filter(x => x.id !== g.id))}>Delete</button>
              </div>))}
            <p className="text-xs opacity-50">Games are saved in this browser for now. Shared saving across devices comes with sign-in.</p>
          </div></section>
        </>
      )}
    </>
  );
}
