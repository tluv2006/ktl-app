// Tiny synthesized sound effects (no audio files). Muted state is remembered per browser.
import { useEffect, useState } from 'react';

const KEY = 'ktl.sound';
let ctx = null;
let muted = (() => { try { return localStorage.getItem(KEY) === 'off'; } catch { return false; } })();
const subs = new Set();

function ac() {
  if (muted) return null;
  try {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  } catch { return null; }
}

function tone({ f = 440, f2, d = 0.08, type = 'sine', v = 0.08, at = 0 }) {
  const a = ac(); if (!a) return;
  const t = a.currentTime + at;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + d);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(g).connect(a.destination); o.start(t); o.stop(t + d + 0.02);
}

function noise({ d = 0.15, v = 0.08, f = 1200, q = 1, at = 0 }) {
  const a = ac(); if (!a) return;
  const t = a.currentTime + at;
  const buf = a.createBuffer(1, Math.ceil(a.sampleRate * d), a.sampleRate);
  const ch = buf.getChannelData(0); for (let i = 0; i < ch.length; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / ch.length);
  const s = a.createBufferSource(); s.buffer = buf;
  const bp = a.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
  const g = a.createGain(); g.gain.value = v;
  s.connect(bp).connect(g).connect(a.destination); s.start(t);
}

export const sfx = {
  tick: () => tone({ f: 1800, f2: 900, d: 0.03, type: 'square', v: 0.025 }),
  whoosh: () => noise({ d: 0.5, v: 0.06, f: 700, q: 0.7 }),
  rattle: () => { for (let i = 0; i < 6; i++) noise({ d: 0.05, v: 0.05, f: 2500 + Math.random() * 1500, q: 4, at: i * 0.11 + Math.random() * 0.04 }); },
  thud: () => { tone({ f: 140, f2: 50, d: 0.25, type: 'sine', v: 0.25 }); noise({ d: 0.12, v: 0.08, f: 400, q: 1 }); },
  rumble: () => { tone({ f: 55, f2: 40, d: 1.1, type: 'sawtooth', v: 0.05 }); noise({ d: 1.0, v: 0.07, f: 180, q: 0.8 }); },
  crack: () => { noise({ d: 0.09, v: 0.16, f: 3200, q: 2 }); tone({ f: 900, f2: 300, d: 0.08, type: 'square', v: 0.03 }); },
  shatter: () => { noise({ d: 0.7, v: 0.22, f: 1800, q: 0.6 }); noise({ d: 0.35, v: 0.12, f: 5200, q: 3, at: 0.05 }); tone({ f: 110, f2: 40, d: 0.5, type: 'sine', v: 0.3 }); },
  spinUp: () => { tone({ f: 220, f2: 1400, d: 1.8, type: 'triangle', v: 0.05 }); noise({ d: 1.7, v: 0.05, f: 900, q: 0.5 }); },
  pop: () => { tone({ f: 180, f2: 60, d: 0.3, type: 'sine', v: 0.3 }); noise({ d: 0.25, v: 0.14, f: 2400, q: 0.7 }); },
  firework: () => { noise({ d: 0.5, v: 0.05 + Math.random() * 0.04, f: 900 + Math.random() * 1500, q: 0.6 }); for (let i = 0; i < 5; i++) noise({ d: 0.03, v: 0.03, f: 5000, q: 4, at: 0.15 + Math.random() * 0.5 }); },
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone({ f, d: 0.35, type: 'triangle', v: 0.07, at: i * 0.09 }))
};

export function setMuted(m) {
  muted = m;
  try { localStorage.setItem(KEY, m ? 'off' : 'on'); } catch { /* storage blocked */ }
  subs.forEach(fn => fn(m));
}

export function useMuted() {
  const [m, setM] = useState(muted);
  useEffect(() => { subs.add(setM); return () => subs.delete(setM); }, []);
  return [m, setMuted];
}

export function SoundToggle() {
  const [m, set] = useMuted();
  return (
    <button type="button" className="btn btn-sm btn-outline gap-2" onClick={() => set(!m)} aria-pressed={!m} title={m ? 'Sound is off' : 'Sound is on'}>
      <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 9v6h4l5 4V5L8 9z" />{m ? <path d="M17 9l5 6M22 9l-5 6" /> : <path d="M16 8a5 5 0 0 1 0 8M19 5a9 9 0 0 1 0 14" />}
      </svg>{m ? 'Sound off' : 'Sound on'}
    </button>
  );
}
