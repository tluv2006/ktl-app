import { useEffect, useMemo, useRef, useState } from 'react';
import { players } from '../data/index.js';
import { useDecks } from '../data/useDecks.js';
import { cardFor } from '../data/cards.js';
import { DeckCard } from './Decks.jsx';
import { sfx, SoundToggle } from '../lib/sfx.jsx';
import Burst from '../components/Burst.jsx';

const ALL = 'All Decks';
const R = 188, CX = 200, CY = 200, HUB = 46;
const TINTS = [['#1d4fd8', '#0a1a4a'], ['#c2410c', '#3a0d02'], ['#7c3aed', '#1e0b45'], ['#0f766e', '#032925'], ['#b45309', '#2e1602'], ['#be123c', '#3b0511']];
const BULBS = 28;
const easeOut = (t) => 1 - Math.pow(1 - t, 4);

const polar = (deg, r) => { const a = (deg - 90) * Math.PI / 180; return [CX + r * Math.cos(a), CY + r * Math.sin(a)]; };
function arc(a0, a1) {
  const [x0, y0] = polar(a0, R), [x1, y1] = polar(a1, R), [h0x, h0y] = polar(a0, HUB - 4), [h1x, h1y] = polar(a1, HUB - 4);
  const big = a1 - a0 > 180 ? 1 : 0;
  return `M${h0x},${h0y} L${x0},${y0} A${R},${R} 0 ${big} 1 ${x1},${y1} L${h1x},${h1y} A${HUB - 4},${HUB - 4} 0 ${big} 0 ${h0x},${h0y} Z`;
}

export default function Wheel() {
  const [who, setWho] = useState('Uncle T');
  const [spinning, setSpinning] = useState(false);
  const [result, setResult] = useState(null);
  const [burst, setBurst] = useState(0);
  const [history, setHistory] = useState([]);
  const rot = useRef(0);
  const g = useRef(null);
  const flap = useRef(null);
  const raf = useRef(0);
  const drag = useRef(null);
  const reduce = useMemo(() => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);

  const { byPlayer } = useDecks();
  const stamp = players.map(p => byPlayer[p].map(d => d.link || d.name).join(',')).join('|');
  // Rebuilt only when the player or the deck list changes, so a refresh never moves slices under the pointer.
  const list = useMemo(() => (who === ALL ? players.flatMap(o => byPlayer[o]) : byPlayer[who]), [who, stamp]); // eslint-disable-line react-hooks/exhaustive-deps
  const n = list.length, seg = 360 / n;
  const useArt = n <= 12;
  const fontSize = n <= 6 ? 15 : n <= 10 ? 13 : n <= 18 ? 11 : 8;

  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const paint = () => { if (g.current) g.current.setAttribute('transform', `rotate(${rot.current} ${CX} ${CY})`); };

  function spin(power = 1) {
    if (spinning || !n) return;
    const win = Math.floor(Math.random() * n);
    const off = 0.18 + Math.random() * 0.64;
    const want = ((360 - (win + off) * seg) % 360 + 360) % 360;
    const start = rot.current;
    const base = start - (((start % 360) + 360) % 360);
    const turns = reduce ? 1 : Math.round(5 + power * 2 + Math.random() * 2);
    const end = base + turns * 360 + want;
    const dur = reduce ? 900 : 5200 + power * 600;
    const t0 = performance.now();
    let lastSeg = Math.floor(start / seg);
    setSpinning(true); setResult(null);
    sfx.whoosh();
    const step = (now) => {
      const t = Math.min(1, (now - t0) / dur);
      rot.current = start + (end - start) * easeOut(t);
      paint();
      const s = Math.floor(rot.current / seg);
      if (s !== lastSeg) {
        lastSeg = s; sfx.tick();
        if (flap.current && !reduce) { flap.current.style.transition = 'none'; flap.current.style.transform = 'rotate(-24deg)'; requestAnimationFrame(() => { if (flap.current) { flap.current.style.transition = 'transform .12s ease-out'; flap.current.style.transform = 'rotate(0deg)'; } }); }
      }
      if (t < 1) { raf.current = requestAnimationFrame(step); return; }
      const landed = list[win];
      setSpinning(false); setResult({ ...landed, idx: win }); setBurst(b => b + 1);
      setHistory(h => [{ ...landed, at: Date.now() }, ...h].slice(0, 6));
      sfx.win();
    };
    raf.current = requestAnimationFrame(step);
  }

  // Flick the wheel to spin: a fast drag counts as a spin, harder flicks spin longer.
  const down = (e) => { if (spinning) return; try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* old browser */ } drag.current = { x: e.clientX, y: e.clientY, t: performance.now() }; };
  const up = (e) => {
    const d = drag.current; drag.current = null; if (!d || spinning) return;
    const dist = Math.hypot(e.clientX - d.x, e.clientY - d.y), dt = Math.max(1, performance.now() - d.t);
    if (dist < 8) return spin(1);
    const v = dist / dt; if (v > 0.25) spin(Math.min(2, v));
  };

  const pick = (name) => { if (spinning) return; setWho(name); setResult(null); };

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl sm:text-5xl">Spin Wheel</h1>
          <p className="mt-3 text-base sm:text-lg opacity-75 max-w-2xl">Pick a player, or All Decks for the chaos wheel. Tap the wheel, flick it, or hit Spin.</p>
        </div>
        <SoundToggle />
      </div>
      <div className="flex flex-wrap gap-2">
        {[...players, ALL].map(p => <button key={p} disabled={spinning} className={'btn btn-sm sm:btn-md ' + (who === p ? 'btn-warning' : 'btn-outline')} onClick={() => pick(p)}>{p}</button>)}
      </div>

      <div className="wheel-stage">
        <div className="dice-aurora" />
        <Burst trigger={burst} />
        <div className={'wheel-wrap ' + (spinning ? 'is-spinning' : result ? 'is-won' : '')}>
          <svg viewBox="0 0 400 430" className="wheel-svg" onPointerDown={down} onPointerUp={up} role="button" aria-label="Spin the wheel" tabIndex={0}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); spin(1); } }}>
            <defs>
              <radialGradient id="rim" cx="50%" cy="50%" r="50%"><stop offset="88%" stopColor="#3a2608" /><stop offset="94%" stopColor="#f4b942" /><stop offset="97%" stopColor="#ffe39a" /><stop offset="100%" stopColor="#7a4a0c" /></radialGradient>
              <radialGradient id="hub" cx="40%" cy="35%" r="70%"><stop offset="0%" stopColor="#fff3c4" /><stop offset="45%" stopColor="#f4b942" /><stop offset="100%" stopColor="#7a4a0c" /></radialGradient>
              <radialGradient id="shade" cx="50%" cy="50%" r="50%"><stop offset="25%" stopColor="#000" stopOpacity=".55" /><stop offset="70%" stopColor="#000" stopOpacity=".1" /><stop offset="100%" stopColor="#000" stopOpacity=".45" /></radialGradient>
              {TINTS.map(([a, b], i) => <radialGradient key={i} id={'t' + i} cx="50%" cy="50%" r="50%"><stop offset="20%" stopColor={b} /><stop offset="100%" stopColor={a} /></radialGradient>)}
              {useArt && list.map((d, i) => { const c = cardFor(d.commander) || (d.art ? { art: d.art } : null); const mid = (i + 0.5) * seg; const [px, py] = polar(mid, R * 0.62);
                return c && c.art ? <pattern key={i} id={'art' + i} patternUnits="userSpaceOnUse" x={px - 130} y={py - 95} width="260" height="190">
                  <image href={c.art} x="0" y="0" width="260" height="190" preserveAspectRatio="xMidYMid slice" /></pattern> : null; })}
              <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="4" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
            </defs>
            <g transform="translate(0,22)">
              <circle cx={CX} cy={CY} r={R + 14} fill="url(#rim)" />
              <g ref={g} transform={`rotate(${rot.current} ${CX} ${CY})`}>
                {list.map((d, i) => {
                  const a0 = i * seg, a1 = (i + 1) * seg, c = cardFor(d.commander) || (d.art ? { art: d.art } : null), win = result && result.idx === i;
                  return (
                    <g key={i} className={win ? 'seg-win' : ''}>
                      <path d={arc(a0, a1)} fill={`url(#t${i % TINTS.length})`} />
                      {useArt && c && c.art && <path d={arc(a0, a1)} fill={`url(#art${i})`} opacity=".85" />}
                      <path d={arc(a0, a1)} fill={`url(#t${i % TINTS.length})`} opacity={useArt ? 0.35 : 0} />
                      <path d={arc(a0, a1)} fill="none" stroke="#f4b942" strokeOpacity=".55" strokeWidth="1.2" />
                      {win && <path d={arc(a0, a1)} fill="#fff" className="seg-flash" />}
                    </g>);
                })}
                <circle cx={CX} cy={CY} r={R} fill="url(#shade)" pointerEvents="none" />
                {list.map((d, i) => {
                  const mid = (i + 0.5) * seg; const label = d.commander.split(/[,/]/)[0].trim();
                  return (
                    <g key={'l' + i} transform={`rotate(${mid - 90} ${CX} ${CY})`}>
                      <text x={CX + R - 14} y={CY} dominantBaseline="middle" textAnchor="end" className="wheel-label" fontSize={fontSize}>
                        {label.length > (n > 18 ? 16 : 20) ? label.slice(0, n > 18 ? 15 : 19) + '…' : label}
                      </text>
                    </g>);
                })}
              </g>
              {Array.from({ length: BULBS }, (_, i) => { const [x, y] = polar(i * 360 / BULBS, R + 7);
                return <circle key={i} cx={x} cy={y} r="3.6" className="bulb" style={{ animationDelay: `${(i % 4) * 0.12}s` }} />; })}
              <circle cx={CX} cy={CY} r={HUB} fill="url(#hub)" stroke="#ffe39a" strokeWidth="2" />
              <circle cx={CX} cy={CY} r={HUB - 6} fill="#0b0f1c" />
              <image href="/img/ktl.png" x={CX - 26} y={CY - 34} width="52" height="66" preserveAspectRatio="xMidYMid meet" />
            </g>
            <g ref={flap} style={{ transformOrigin: '200px 14px', transformBox: 'view-box' }}>
              <path d="M200 52 L184 10 Q200 0 216 10 Z" fill="url(#hub)" stroke="#2a1804" strokeWidth="2" filter="url(#glow)" />
              <circle cx="200" cy="14" r="5" fill="#2a1804" />
            </g>
          </svg>
        </div>
        <button className="btn btn-warning btn-lg relative z-10 mt-2" onClick={() => spin(1)} disabled={spinning}>{spinning ? 'Spinning...' : 'Spin'}</button>
      </div>

      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_260px] items-start">
        <div className={'frame p-5 sm:p-6 ' + (result ? 'reveal glow-gold' : '')} key={result ? result.idx + '-' + burst : 'idle'}>
          <div className="font-arcade text-xs uppercase tracking-[.25em] text-secondary">{result ? 'The wheel has spoken' : spinning ? 'Spinning' : 'Ready'}</div>
          <div className="font-display text-2xl sm:text-3xl font-bold mt-1 text-primary">
            {result ? (who === ALL ? `${result.owner}'s ${result.commander.split(',')[0]}` : `${who} plays ${result.commander.split(',')[0]}`) : spinning ? '...' : 'Spin to choose a deck'}
          </div>
          {result && <p className="opacity-80 mt-1">{result.name}</p>}
          {history.length > 1 && (
            <div className="mt-4">
              <div className="text-xs uppercase tracking-wider opacity-60 font-arcade mb-2">Earlier spins</div>
              <div className="flex flex-wrap gap-2">{history.slice(1).map(h => <span key={h.at} className="badge border-secondary/40 bg-secondary/10">{h.commander.split(',')[0]}</span>)}</div>
            </div>)}
        </div>
        {result && <div className="reveal-card max-w-[260px] w-full mx-auto" key={'c' + burst}><DeckCard {...result} /></div>}
      </div>
    </>
  );
}
