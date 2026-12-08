import { useEffect, useRef } from 'react';

// Celebration burst: a shockwave ring, streaking sparks and slow falling glitter.
// Fires each time `trigger` changes (skip 0). Sits over its parent; parent needs position: relative.
export default function Burst({ trigger, x = 0.5, y = 0.5 }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!trigger) return;
    const cv = ref.current; if (!cv) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = cv.clientWidth, h = cv.clientHeight;
    cv.width = w * dpr; cv.height = h * dpr;
    const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cx = w * x, cy = h * y;
    const cols = ['#ffe39a', '#f4b942', '#ff7a45', '#7fb4ff', '#c9a2ff'];
    const sparks = Array.from({ length: 70 }, () => { const a = Math.random() * Math.PI * 2, s = 4 + Math.random() * 9;
      return { x: cx, y: cy, px: cx, py: cy, vx: Math.cos(a) * s, vy: Math.sin(a) * s, c: cols[(Math.random() * cols.length) | 0], w: 1.5 + Math.random() * 2 }; });
    const glitter = Array.from({ length: 50 }, () => ({ x: cx + (Math.random() - 0.5) * w * 0.7, y: cy - Math.random() * h * 0.4, vy: 0.6 + Math.random() * 1.4, ph: Math.random() * 6, r: 1 + Math.random() * 2.2, c: cols[(Math.random() * 3) | 0] }));
    let t = 0, raf;
    const T = 95;
    const tick = () => {
      t++; ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';
      if (t < 30) { const k = t / 30; ctx.globalAlpha = (1 - k) * 0.9; ctx.strokeStyle = '#ffe39a'; ctx.lineWidth = 6 * (1 - k) + 1;
        ctx.beginPath(); ctx.arc(cx, cy, 20 + k * Math.max(w, h) * 0.45, 0, Math.PI * 2); ctx.stroke(); }
      for (const p of sparks) {
        p.px = p.x; p.py = p.y; p.x += p.vx; p.y += p.vy; p.vx *= 0.955; p.vy = p.vy * 0.955 + 0.12;
        ctx.globalAlpha = Math.max(0, 1 - t / 60); ctx.strokeStyle = p.c; ctx.lineWidth = p.w; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(p.px - p.vx * 2, p.py - p.vy * 2); ctx.lineTo(p.x, p.y); ctx.stroke();
      }
      for (const gl of glitter) {
        gl.y += gl.vy; gl.ph += 0.2; const tw = 0.5 + Math.sin(gl.ph) * 0.5;
        ctx.globalAlpha = Math.max(0, Math.min(1, (T - t) / 30)) * tw; ctx.fillStyle = gl.c;
        ctx.beginPath(); ctx.arc(gl.x + Math.sin(gl.ph * 0.5) * 3, gl.y, gl.r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (t < T) raf = requestAnimationFrame(tick); else ctx.clearRect(0, 0, w, h);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [trigger, x, y]);
  return <canvas ref={ref} className="absolute inset-0 w-full h-full pointer-events-none z-20" aria-hidden="true" />;
}
