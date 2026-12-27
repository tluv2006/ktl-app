import { useCallback, useEffect, useState } from 'react';
import { players, spendable } from '../data/index.js';
import { useAuth } from '../auth.jsx';

const POD = 'ktl-2026';
const signed = (n) => (n > 0 ? '+' + n : String(n));

// Leader points come from the tournament ledger in the API. They never touch the yearly league points.
function LeaderPanel() {
  const { cfg, user, api } = useAuth();
  const admin = !!(user && user.isAdmin);
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [form, setForm] = useState({ player: '', points: '', event: '', note: '' });
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    if (!cfg) return;
    try { const r = await fetch(`${cfg.apiUrl}/pods/${POD}/leader`); if (!r.ok) throw new Error(r.status); setData(await r.json()); setErr(''); }
    catch { setErr('Could not load leader points right now.'); }
  }, [cfg]);
  useEffect(() => { load(); }, [load]);
  const send = async (b) => {
    setBusy(true);
    try { setData(await api(`/pods/${POD}/leader`, { method: 'POST', body: JSON.stringify(b) })); setErr(''); return true; }
    catch (e) { setErr(String(e.message || e)); return false; }
    finally { setBusy(false); }
  };
  const add = async () => { if (await send({ action: 'add', player: form.player, points: parseInt(form.points, 10), event: form.event, note: form.note })) setForm({ ...form, points: '', note: '' }); };
  const totals = data ? data.totals : Object.fromEntries(players.map(n => [n, 0]));
  const rows = Object.entries(totals).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const roster = data ? data.players : players;
  return (
    <div className="frame glow-ember"><div className="card-body">
      <h2 className="card-title text-accent">Leader Points</h2>
      <p className="opacity-70 text-sm">Everyone starts at 0 for the week. Only sealed drafts and slab battles count here, and it decides the belt. These can't be spent in the shop.</p>
      {err && <div className="alert alert-warning py-2 text-sm">{err}</div>}
      <div className="flex flex-col gap-1.5 mt-2">
        {rows.map(([n, pts], i) => (
          <div key={n} className="flex justify-between items-center px-3 py-2 rounded-lg bg-base-100/50">
            <span className="font-semibold"><span className="opacity-50 mr-2">{i + 1}</span>{n}</span><span className="font-arcade font-bold text-accent">{pts}</span>
          </div>))}
      </div>
      {data && data.entries.length > 0 && (
        <details className="mt-3 text-sm"><summary className="cursor-pointer opacity-80">How the points were earned ({data.entries.length})</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {[...data.entries].reverse().map(e => (
              <li key={e.id} className="flex items-center gap-2 px-2 py-1 rounded bg-base-100/40">
                <span className="font-arcade w-10 text-right text-accent">{signed(e.points)}</span>
                <span className="font-semibold">{e.player}</span>
                <span className="opacity-70 flex-1 truncate">{[e.event, e.note].filter(Boolean).join(' · ')}</span>
                {admin && <button className="btn btn-xs btn-ghost" disabled={busy} onClick={() => send({ action: 'remove', id: e.id })}>Remove</button>}
              </li>))}
          </ul>
        </details>)}
      {admin && (
        <div className="mt-4 p-3 rounded-box bg-base-300 flex flex-col gap-2">
          <div className="font-bold text-sm">Add leader points (host)</div>
          <div className="grid grid-cols-2 gap-2">
            <input className="input input-sm input-bordered" list="leader-roster" placeholder="Player" value={form.player} onChange={e => setForm({ ...form, player: e.target.value })} />
            <input className="input input-sm input-bordered" type="number" placeholder="Points (use - to fix)" value={form.points} onChange={e => setForm({ ...form, points: e.target.value })} />
            <input className="input input-sm input-bordered col-span-2" placeholder="Event, e.g. Mystery Booster sealed draft" value={form.event} onChange={e => setForm({ ...form, event: e.target.value })} />
            <input className="input input-sm input-bordered col-span-2" placeholder="Note (optional)" value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} />
          </div>
          <datalist id="leader-roster">{roster.map(n => <option key={n} value={n} />)}</datalist>
          <button className="btn btn-sm btn-accent" disabled={busy || !form.player || !parseInt(form.points, 10)} onClick={add}>Add points</button>
        </div>)}
    </div></div>
  );
}

// Two letters from the name's last word, so Jaxon/Josiah and Uncle T/Uncle Tim stay distinct.
const initials = (n) => { const w = n.split(' ').pop(); return w.length === 1 ? w.toUpperCase() : w[0].toUpperCase() + w[1]; };

function Podium({ rows, unit }) {
  const [a, b, c] = rows;
  const col = (p, place) => p && (
    <div className="podium-col flex-1 min-w-0" key={place}>
      {place === 1 && <svg className="crown w-9 h-9 text-primary mb-1" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 8l4.5 3.5L12 4l4.5 7.5L21 8l-2 11H5z" /></svg>}
      <div className={`medal medal-${place} ${place === 1 ? 'w-20 h-20 sm:w-24 sm:h-24 text-3xl' : 'w-16 h-16 sm:w-20 sm:h-20'}`}>{initials(p.name)}</div>
      <div className="font-display font-bold mt-3 text-center truncate max-w-full">{p.name}</div>
      <div className="price text-lg mb-2">{p.pts} <span className="text-xs opacity-70">{unit}</span></div>
      <div className={`podium-step step-${place}`}>{place}</div>
    </div>
  );
  return <div className="flex items-end gap-2 sm:gap-4 max-w-xl mx-auto w-full px-2">{col(b, 2)}{col(a, 1)}{col(c, 3)}</div>;
}

export default function Standings() {
  const ranked = [...spendable].sort((x, y) => y.pts - x.pts);
  return (
    <>
      <div>
        <h1 className="text-4xl sm:text-5xl">Standings</h1>
        <p className="mt-3 text-base sm:text-lg opacity-75 max-w-2xl">Leader points decide the ceremony. Spendable points are the cash shop balance.</p>
      </div>

      <section className="frame p-5 sm:p-8 overflow-hidden">
        <div className="text-center mb-6">
          <div className="font-arcade text-xs uppercase tracking-[.25em] text-secondary">League points through November</div>
          <h2 className="text-2xl sm:text-3xl font-bold mt-1">Top of the league</h2>
        </div>
        <Podium rows={ranked} unit="pts" />
        <div className="mt-6 flex flex-col gap-2 max-w-xl mx-auto">
          {ranked.slice(3).map((p, i) => (
            <div key={p.name} className="flex items-center gap-3 rounded-box px-4 py-3 bg-base-100/60 border border-base-300">
              <span className="font-arcade font-bold text-lg w-6 text-center opacity-60">{i + 4}</span>
              <span className="w-9 h-9 rounded-full grid place-items-center bg-secondary/20 text-secondary font-display font-bold text-sm border border-secondary/40">{initials(p.name)}</span>
              <span className="font-semibold flex-1">{p.name}</span>
              <span className="price text-lg">{p.pts}</span>
            </div>))}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <LeaderPanel />
        <div className="frame glow-gold"><div className="card-body">
          <h2 className="card-title text-primary">Spendable Points</h2>
          <p className="opacity-70 text-sm">Yearly league total, through November. Spent in the cash shop.</p>
          <div className="flex flex-col gap-2 mt-2">
            {ranked.map(p => (
              <div key={p.name}>
                <div className="flex justify-between text-sm mb-1"><span className="font-semibold">{p.name}</span><span className="font-arcade font-bold text-primary">{p.pts}</span></div>
                <div className="h-2 rounded-full bg-base-100 overflow-hidden"><div className="h-full rounded-full bg-gradient-to-r from-secondary via-primary to-accent" style={{ width: `${(p.pts / ranked[0].pts) * 100}%` }} /></div>
              </div>))}
          </div>
        </div></div>
      </div>
    </>
  );
}
