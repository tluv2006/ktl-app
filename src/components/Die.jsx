import { useEffect, useMemo, useRef, useState } from 'react';
import Burst from './Burst.jsx';
import { sfx, SoundToggle } from '../lib/sfx.jsx';

const FRAMES = Array.from({ length: 9 }, (_, i) => `/dice/d${i + 1}.webp`);
const FLAT = [0, 8]; // frames where a face points at the camera, so a label can sit on it

// Shared rolling die. items: [{short, title, blurb}]. onLand(index) fires when it stops.
export default function Die({ items, onLand, onStart }) {
  const [rolling, setRolling] = useState(false);
  const [frame, setFrame] = useState(0);
  const [landed, setLanded] = useState(-1);
  const [burst, setBurst] = useState(0);
  const [shake, setShake] = useState(0);
  const [history, setHistory] = useState([]);
  const body = useRef(null);
  const busy = useRef(false);
  const reduce = useMemo(() => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const motes = useMemo(() => Array.from({ length: 26 }, (_, i) => ({ id: i, left: Math.random() * 100, size: 5 + Math.random() * 14, dur: 7 + Math.random() * 9, delay: -Math.random() * 14, dx: (Math.random() - .5) * 120, t: i % 3 === 0 ? ' t' : i % 3 === 1 ? ' e' : '' })), []);

  useEffect(() => { FRAMES.forEach(s => { const i = new Image(); i.src = s; }); }, []);

  function roll() {
    if (busy.current) return;
    busy.current = true;
    const final = Math.floor(Math.random() * items.length);
    const flat = FLAT[Math.floor(Math.random() * 2)];
    setRolling(true); setLanded(-1); onStart && onStart();
    sfx.rattle();
    const dur = reduce ? 600 : 2600;
    if (body.current && !reduce && body.current.animate) {
      const side = Math.random() < 0.5 ? -1 : 1;
      body.current.animate([
        { transform: 'translate(0,0) rotate(0deg) scale(1)', filter: 'blur(0px)' },
        { transform: `translate(${side * -70}px,-190px) rotate(${side * 320}deg) scale(1.3)`, filter: 'blur(1.5px)', offset: .28 },
        { transform: `translate(${side * 80}px,-130px) rotate(${side * 660}deg) scale(1.22)`, filter: 'blur(1.5px)', offset: .55 },
        { transform: `translate(0,12px) rotate(${side * 990}deg) scale(.92)`, filter: 'blur(.5px)', offset: .8 },
        { transform: `translate(0,-26px) rotate(${side * 1070}deg) scale(1.06)`, filter: 'blur(0px)', offset: .9 },
        { transform: `translate(0,0) rotate(${side * 1080}deg) scale(1)`, filter: 'blur(0px)' }
      ], { duration: dur, easing: 'cubic-bezier(.3,.6,.3,1)' });
    }
    let step = 0, cur = 0;
    const stepsTotal = Math.round(dur / 75);
    const iv = setInterval(() => {
      step++;
      cur = (cur + 1 + (step % 3)) % 9; setFrame(cur);
      if (step === Math.round(stepsTotal * 0.8)) sfx.thud();
      if (step >= stepsTotal) {
        clearInterval(iv);
        setFrame(flat); setLanded(final); setRolling(false); setBurst(b => b + 1); setShake(s => s + 1); busy.current = false;
        setHistory(h => [{ i: final, at: Date.now() }, ...h].slice(0, 8));
        sfx.thud(); setTimeout(sfx.win, 120);
        onLand(final);
      }
    }, 75);
  }

  const showLabel = !rolling && FLAT.includes(frame);
  const label = landed >= 0 ? items[landed].short : 'Tap to roll';

  return (
    <div className="flex flex-col gap-6">
      <div className="flex justify-end -mb-3"><SoundToggle /></div>
      <div className={'dice-stage ' + (shake ? 'shake-' + (shake % 2) : '')}>
        <div className="dice-aurora" />
        {motes.map(m => <span key={m.id} className={'dice-mote' + m.t} style={{ left: m.left + '%', width: m.size, height: m.size, animationDuration: m.dur + 's', animationDelay: m.delay + 's', '--dx': m.dx + 'px' }} />)}
        <div className="dice-floor" />
        <div className={'die-glow ' + (landed >= 0 ? 'on' : '')} />
        <div className={'die-ring ' + (rolling ? 'on' : '')} />
        <Burst trigger={burst} y={0.42} />
        <div className="flex flex-col items-center py-10 relative z-10">
          <div className={rolling ? '' : 'die-float'}>
            <div ref={body} className="relative cursor-pointer select-none" onClick={roll} role="button" tabIndex={0} aria-label="Roll the die"
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); roll(); } }} style={{ width: 'min(260px, 62vw)' }}>
              <img src={FRAMES[frame]} alt="" draggable="false" className="w-full h-auto block drop-shadow-[0_18px_28px_rgba(0,0,0,.55)]" />
              {showLabel && (
                <div key={label} className="die-label absolute inset-0 flex items-center justify-center px-[18%] text-center font-display font-bold text-[#1b1f2a] leading-tight"
                  style={{ fontSize: label.length > 14 ? 'clamp(13px,4vw,18px)' : 'clamp(16px,5vw,22px)', transform: frame === 8 ? 'translateY(2%)' : 'none' }}>{label}</div>
              )}
            </div>
          </div>
          <div className="die-shadow" />
          <button className="btn btn-warning btn-lg mt-6" onClick={roll} disabled={rolling}>{rolling ? 'Rolling...' : 'Roll the dice'}</button>
        </div>
      </div>
      <div key={landed >= 0 ? 'r' + burst : 'idle'} className={'frame p-5 sm:p-6 flex flex-col gap-2 ' + (landed >= 0 ? 'reveal glow-gold' : '')}>
        <div className="font-arcade text-xs uppercase tracking-[.25em] text-secondary">{landed >= 0 ? 'The die has spoken' : rolling ? 'Rolling' : 'Ready'}</div>
        <div className="font-display text-2xl sm:text-3xl font-bold text-primary">{landed >= 0 ? items[landed].title : rolling ? '...' : 'Waiting for a roll'}</div>
        <div className="text-base sm:text-lg opacity-80">{landed >= 0 ? items[landed].blurb : items.hint}</div>
        {history.length > 1 && (
          <div className="mt-2">
            <div className="text-xs uppercase tracking-wider opacity-60 font-arcade mb-2">Earlier rolls</div>
            <div className="flex flex-wrap gap-2">{history.slice(1).map(h => <span key={h.at} className="badge border-secondary/40 bg-secondary/10">{items[h.i].short}</span>)}</div>
          </div>)}
      </div>
    </div>
  );
}
