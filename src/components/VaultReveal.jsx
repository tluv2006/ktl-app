import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { sfx } from '../lib/sfx.jsx';

// Magic card back, served by Scryfall like the card images.
export const CARD_BACK = 'https://backs.scryfall.io/large/0/a/0aeebaf5-8c7d-4636-9e82-8c27447861f7.jpg';
const SPIN_MS = 1700;  // spins showing only the card back
const FLIP_MS = 800;   // then one slow turn to the face
const reduceMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

// Deep-space backdrop: twinkling stars drifting slowly, with the odd shooting star.
function Space() {
  const ref = useRef(null);
  useEffect(() => {
    const cv = ref.current; if (!cv) return undefined;
    const ctx = cv.getContext('2d'); const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = 0, h = 0, raf = 0, t = 0;
    const size = () => { w = cv.clientWidth; h = cv.clientHeight; cv.width = w * dpr; cv.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
    size();
    const stars = Array.from({ length: 260 }, () => ({ x: Math.random(), y: Math.random(), z: 0.2 + Math.random() * 0.8, ph: Math.random() * 6.28, c: ['#ffffff', '#cfe0ff', '#ffe9c4', '#e5d4ff'][(Math.random() * 4) | 0] }));
    let shoot = null;
    const still = reduceMotion();
    const draw = () => {
      t += 1; ctx.clearRect(0, 0, w, h);
      for (const s of stars) {
        if (!still) { s.x -= 0.00004 * s.z; if (s.x < 0) s.x += 1; }
        const tw = still ? 0.8 : 0.55 + Math.sin(t * 0.04 * s.z + s.ph) * 0.45;
        ctx.globalAlpha = tw * s.z; ctx.fillStyle = s.c;
        const r = s.z * 1.5; ctx.beginPath(); ctx.arc(s.x * w, s.y * h, r, 0, 6.28); ctx.fill();
        if (s.z > 0.9 && tw > 0.85) { ctx.globalAlpha = (tw - 0.85) * 4; ctx.fillRect(s.x * w - 5, s.y * h - 0.4, 10, 0.8); ctx.fillRect(s.x * w - 0.4, s.y * h - 5, 0.8, 10); }
      }
      if (!still) {
        if (!shoot && Math.random() < 0.004) shoot = { x: Math.random() * w, y: Math.random() * h * 0.4, vx: -7 - Math.random() * 4, vy: 3 + Math.random() * 2, life: 0 };
        if (shoot) {
          shoot.life++; shoot.x += shoot.vx; shoot.y += shoot.vy;
          const g = ctx.createLinearGradient(shoot.x, shoot.y, shoot.x - shoot.vx * 10, shoot.y - shoot.vy * 10);
          g.addColorStop(0, '#ffffffcc'); g.addColorStop(1, '#ffffff00');
          ctx.globalAlpha = Math.max(0, 1 - shoot.life / 50); ctx.strokeStyle = g; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(shoot.x, shoot.y); ctx.lineTo(shoot.x - shoot.vx * 10, shoot.y - shoot.vy * 10); ctx.stroke();
          if (shoot.life > 50) shoot = null;
        }
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(draw);
    };
    draw();
    window.addEventListener('resize', size);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', size); };
  }, []);
  return <canvas ref={ref} className="absolute inset-0 w-full h-full" aria-hidden="true" />;
}

// Fireworks behind the card: rockets climb, burst into sparks that fall and fade. Runs while `on`.
function Fireworks({ on }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!on || reduceMotion()) return undefined;
    const cv = ref.current; if (!cv) return undefined;
    const ctx = cv.getContext('2d'); const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = cv.clientWidth, h = cv.clientHeight; cv.width = w * dpr; cv.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const palettes = [['#ffe39a', '#f4b942', '#fff6d8'], ['#7fb4ff', '#3d8bff', '#d6e6ff'], ['#ff9a6b', '#ff5a2e', '#ffd2b8'], ['#c9a2ff', '#9b5cff', '#efe2ff'], ['#7dffb0', '#3ddc97', '#d9ffe9'], ['#ff8ac6', '#ff4fa3', '#ffe0f0']];
    const rockets = [], sparks = [], flashes = [];
    let raf = 0, frame = 0, nextAt = 20;
    const launch = (big) => {
      const x = w * (0.15 + Math.random() * 0.7);
      rockets.push({ x, y: h + 10, vx: (Math.random() - 0.5) * 2, vy: -(15 + Math.random() * 5) * Math.max(0.75, h / 850), ty: h * (0.1 + Math.random() * 0.35), pal: palettes[(Math.random() * palettes.length) | 0], big });
    };
    const explode = (r) => {
      const n = r.big ? 180 : 110 + ((Math.random() * 50) | 0); const ring = Math.random() < 0.35;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + Math.random() * 0.2; const sp = (ring ? 5 + Math.random() * 0.7 : Math.random() * 6.2 + 1) * Math.max(0.8, Math.min(1.5, w / 900));
        sparks.push({ x: r.x, y: r.y, px: r.x, py: r.y, vx: Math.cos(a) * sp * (r.big ? 1.3 : 1), vy: Math.sin(a) * sp * (r.big ? 1.3 : 1), life: 0, max: 70 + Math.random() * 45, c: r.pal[(Math.random() * 3) | 0], tw: Math.random() < 0.4 });
      }
      flashes.push({ x: r.x, y: r.y, life: 0, c: r.pal[0] });
      sfx.firework();
    };
    // the pop: bursts right around the card the moment it turns over, then rockets keep the show going
    const opening = [[0.5, 0.2], [0.28, 0.32], [0.72, 0.3], [0.2, 0.62], [0.8, 0.6], [0.5, 0.12]].map(([fx, fy], i) =>
      setTimeout(() => explode({ x: w * fx, y: h * fy, pal: palettes[i % palettes.length], big: true }), i * 110));
    const tick = () => {
      frame++;
      ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = 'rgba(0,0,0,0.16)'; ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';
      // a busy opening barrage, then a slower show that keeps going while the card is up
      if (frame >= nextAt) { launch(false); nextAt = frame + (frame < 300 ? 10 + Math.random() * 12 : 40 + Math.random() * 45); }
      for (let i = rockets.length - 1; i >= 0; i--) {
        const r = rockets[i]; const ox = r.x, oy = r.y; r.x += r.vx; r.y += r.vy; r.vy *= 0.975;
        ctx.globalAlpha = 0.9; ctx.strokeStyle = r.pal[2]; ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(r.x, r.y); ctx.stroke();
        if (r.y <= r.ty || r.vy > -2.5) { explode(r); rockets.splice(i, 1); }
      }
      for (let i = sparks.length - 1; i >= 0; i--) {
        const p = sparks[i]; p.life++; p.px = p.x; p.py = p.y; p.vx *= 0.965; p.vy = p.vy * 0.965 + 0.06; p.x += p.vx; p.y += p.vy;
        const k = 1 - p.life / p.max; if (k <= 0) { sparks.splice(i, 1); continue; }
        ctx.globalAlpha = p.tw ? k * (0.4 + Math.random() * 0.6) : k; ctx.strokeStyle = p.c; ctx.lineWidth = 2.6 * k + 0.8; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(p.px, p.py); ctx.lineTo(p.x, p.y); ctx.stroke();
        if (p.life < 14) { ctx.globalAlpha = (1 - p.life / 14) * 0.5; ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(p.x, p.y, 3.5, 0, 6.28); ctx.fill(); }
      }
      for (let i = flashes.length - 1; i >= 0; i--) {
        const f = flashes[i]; f.life++; if (f.life > 12) { flashes.splice(i, 1); continue; }
        const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, 90); g.addColorStop(0, f.c); g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = (1 - f.life / 12) * 0.55; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(f.x, f.y, 90, 0, 6.28); ctx.fill();
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => { cancelAnimationFrame(raf); opening.forEach(clearTimeout); };
  }, [on]);
  return <canvas ref={ref} className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true" />;
}

// phases: float (card back drifting in space) -> spin (back on both sides) -> flip (one turn to the face) -> done (pop, fireworks)
export default function VaultReveal({ prize, winner, battleTitle, onClose, onCrack, canCrack = true }) {
  const [phase, setPhase] = useState('float');
  const [face, setFace] = useState(0);
  const timers = useRef([]);
  const reduce = useMemo(reduceMotion, []);
  const sparkles = useMemo(() => Array.from({ length: 22 }, (_, i) => ({ i, x: Math.random() * 100, y: Math.random() * 100, s: 6 + Math.random() * 12, d: Math.random() * 3, dur: 1.6 + Math.random() * 2.4 })), []);
  useEffect(() => { [CARD_BACK, prize && prize.image, prize && prize.imageBack].filter(Boolean).forEach(s => { const i = new Image(); i.src = s; }); }, [prize]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  useEffect(() => { const k = (e) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);

  function reveal() {
    if (phase !== 'float' || !canCrack || !prize) return;
    if (onCrack) onCrack();
    if (reduce) { setPhase('done'); sfx.win(); return; }
    setPhase('spin'); sfx.spinUp();
    timers.current.push(setTimeout(() => setPhase('flip'), SPIN_MS));
    timers.current.push(setTimeout(() => { setPhase('done'); sfx.pop(); setTimeout(sfx.win, 150); }, SPIN_MS + FLIP_MS));
  }

  const img = face && prize && prize.imageBack ? prize.imageBack : prize && prize.image;
  const title = prize ? (prize.name.split(' // ')[face] || prize.name) : '';
  return createPortal(
    <div className={`fixed inset-0 z-[60] vr-overlay vr-${phase} flex flex-col items-center justify-center p-4 overflow-hidden`} role="dialog" aria-modal="true" aria-label="Slab reveal">
      <div className="vr-nebula" aria-hidden="true" />
      <Space />
      <Fireworks on={phase === 'done'} />
      <button className="btn btn-sm btn-outline absolute top-4 right-4 z-30" onClick={onClose}>Close</button>

      <div className="text-center mb-5 relative z-10">
        <div className="font-arcade text-xs uppercase tracking-[.3em] text-secondary">{battleTitle || 'Slab battle'}</div>
        <div className="font-display text-2xl sm:text-4xl font-bold text-primary mt-1">{phase === 'done' ? `${winner} pulled from the vault` : `${winner} won the battle`}</div>
      </div>

      <div className="vr-stage relative z-10">
        <div className="vr-halo" aria-hidden="true" />
        <div className="vr-float">
          <div className="vr-card-wrap" onClick={() => (phase === 'float' ? reveal() : phase === 'done' && prize && prize.imageBack ? setFace(f => 1 - f) : null)}
            role="button" tabIndex={0} onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && phase === 'float') { e.preventDefault(); reveal(); } }}
            aria-label={phase === 'float' ? 'Card back' : title}>
            <div className="vr-card">
              <img className="vr-face vr-back" src={CARD_BACK} alt="Magic card back" draggable="false" />
              <img className="vr-face vr-front" src={(phase === 'float' || phase === 'spin') ? CARD_BACK : (img || CARD_BACK)} alt={prize ? prize.name : 'Mystery card'} draggable="false" />
            </div>
            {phase !== 'done' && sparkles.map(s => <span key={s.i} className="vr-sparkle" style={{ left: s.x + '%', top: s.y + '%', width: s.s, height: s.s, animationDelay: s.d + 's', animationDuration: s.dur + 's' }} />)}
          </div>
        </div>
        <div className={'vr-label ' + (phase === 'done' ? 'on' : '')}>
          <span className="font-arcade">KTL VAULT</span>
          <b className="font-display">{title}</b>
          <span className="font-arcade">{prize ? `${prize.set} #${prize.number}${prize.finish ? ' · ' + prize.finish : ''}` : ''}</span>
        </div>
      </div>

      <div className="relative z-10 mt-6 min-h-[3.5rem] flex flex-col items-center gap-2 text-center">
        {phase === 'float' && canCrack && <button className="btn btn-warning btn-lg px-10 vr-reveal-btn" onClick={reveal} disabled={!prize}>{prize ? 'Reveal' : 'No slab yet'}</button>}
        {phase === 'float' && !canCrack && <div className="opacity-80">Waiting for {winner} to reveal it.</div>}
        {phase === 'done' && prize && <div className="opacity-75 text-sm">{prize.setName || prize.set}{prize.imageBack ? ' · tap the card to flip it' : ''}</div>}
      </div>
    </div>,
    document.body
  );
}
