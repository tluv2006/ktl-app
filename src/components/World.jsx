import { useEffect, useRef } from 'react';

// Site-wide backdrop: blue arcane sparks drift up on the left, embers on the right,
// gold motes everywhere. Matches the banner. Off for reduced motion.
export default function World() {
  const ref = useRef(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = cv.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    let w = 0, h = 0, raf = 0, last = performance.now();
    const pal = [['#7fb4ff', '#3d8bff'], ['#ffb27a', '#ff5a2e'], ['#ffe39a', '#f4b942'], ['#c9a2ff', '#9b5cff']];
    const size = () => { w = window.innerWidth; h = window.innerHeight; cv.width = w * dpr; cv.height = h * dpr; cv.style.width = w + 'px'; cv.style.height = h + 'px'; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
    size();
    const count = Math.round(Math.min(90, Math.max(30, (w * h) / 22000)));
    const spawn = (p, fresh) => {
      const side = Math.random();
      const kind = side < 0.36 ? 0 : side < 0.72 ? 1 : side < 0.94 ? 2 : 3;
      p.k = kind;
      p.x = kind === 0 ? Math.random() * w * 0.55 : kind === 1 ? w * 0.45 + Math.random() * w * 0.55 : Math.random() * w;
      p.y = fresh ? Math.random() * h : h + 10;
      p.r = kind === 2 ? 0.8 + Math.random() * 1.4 : 1 + Math.random() * 2.2;
      p.vy = -(12 + Math.random() * (kind === 1 ? 46 : 28));
      p.vx = (Math.random() - 0.5) * 10;
      p.ph = Math.random() * Math.PI * 2;
      p.life = 0;
      p.max = 6 + Math.random() * 10;
    };
    const ps = Array.from({ length: count }, () => { const p = {}; spawn(p, true); return p; });
    const tick = (t) => {
      const dt = Math.min(0.05, (t - last) / 1000); last = t;
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';
      for (const p of ps) {
        p.life += dt; p.ph += dt * 2;
        p.x += (p.vx + Math.sin(p.ph) * 8) * dt; p.y += p.vy * dt;
        if (p.y < -20 || p.life > p.max) spawn(p, false);
        const fade = Math.min(1, p.life / 1.2) * Math.min(1, (p.max - p.life) / 2);
        const flick = p.k === 1 ? 0.6 + Math.sin(p.ph * 5) * 0.4 : 0.85 + Math.sin(p.ph) * 0.15;
        const a = Math.max(0, fade * flick);
        const [core, glow] = pal[p.k];
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 5);
        g.addColorStop(0, core); g.addColorStop(0.25, glow + 'aa'); g.addColorStop(1, glow + '00');
        ctx.globalAlpha = a * 0.75; ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 5, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(tick);
    };
    const vis = () => { cancelAnimationFrame(raf); if (!document.hidden) { last = performance.now(); raf = requestAnimationFrame(tick); } };
    raf = requestAnimationFrame(tick);
    window.addEventListener('resize', size);
    document.addEventListener('visibilitychange', vis);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', size); document.removeEventListener('visibilitychange', vis); };
  }, []);
  return (<><div className="world-bg" aria-hidden="true" /><canvas ref={ref} className="world-canvas" aria-hidden="true" /></>);
}
