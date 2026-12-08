import { useEffect, useState } from 'react';

// Slab pools and the timed "slab of the hour". Saved in this browser until sign-in and shared saving exist.
const KEY = 'ktl.slabs.v1';
const empty = () => ({ surprise: [], battle: [], active: null, awards: [] });
export const loadSlabs = () => { try { return { ...empty(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return empty(); } };

export function useSlabs() {
  const [s, setS] = useState(loadSlabs);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage unavailable */ } }, [s]);
  return [s, setS];
}
export function useNow(ms = 1000) {
  const [n, setN] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setN(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return n;
}
