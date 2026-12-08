import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../auth.jsx';
import { AddSlab } from '../components/SlabBattles.jsx';

const POD = 'ktl-2026';

function Slab({ v, onFlip, face }) {
  const img = face && v.imageBack ? v.imageBack : v.image;
  return (
    <div className="flex flex-col gap-2">
      <button type="button" className="slab-case frame-hover text-left" onClick={v.imageBack ? onFlip : undefined} aria-label={v.imageBack ? `Flip ${v.name}` : v.name}>
        <div className="slab-thumb" style={{ backgroundImage: `url(${img})` }} role="img" aria-label={v.name} />
      </button>
      <div className="leading-tight">
        <div className="font-display font-bold">{v.name.split(' // ')[face] || v.name}</div>
        <div className="text-xs opacity-70">{v.setName || v.set} · {v.set} #{v.number}</div>
        {(v.finish || v.note) && <div className="text-xs text-primary mt-0.5">{[v.finish, v.note].filter(Boolean).join(' · ')}</div>}
        {v.ownerName && <div className="text-xs opacity-60 mt-0.5">Entered by {v.ownerName}</div>}
      </div>
    </div>
  );
}

export default function Vault() {
  const { user, cfg, api } = useAuth();
  const admin = !!(user && user.isAdmin);
  const [data, setData] = useState(null);
  const [faces, setFaces] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    if (!cfg) return;
    try { const r = await fetch(`${cfg.apiUrl}/pods/${POD}/battles`); if (r.ok) setData(await r.json()); } catch { /* offline */ }
  }, [cfg]);
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);
  async function vault(body) {
    setBusy(true); setErr('');
    try { await api(`/pods/${POD}/vault`, { method: 'POST', body: JSON.stringify(body) }); await load(); return true; }
    catch (e) { let m = String(e.message || e); try { m = JSON.parse(m).error || m; } catch { /* plain */ } setErr(m); return false; }
    finally { setBusy(false); }
  }
  const all = data ? data.vault : [];
  const avail = all.filter(v => v.status === 'available').sort((a, b) => (a.addedAt < b.addedAt ? 1 : -1));
  const held = all.filter(v => v.status === 'held');
  const won = all.filter(v => v.status === 'won');
  const flip = (id) => setFaces(f => ({ ...f, [id]: f[id] ? 0 : 1 }));
  return (
    <>
      <div>
        <h1 className="text-4xl sm:text-5xl">The Vault</h1>
        <p className="mt-3 text-base sm:text-lg opacity-75 max-w-2xl">Every slab up for grabs. Each slab battle winner gets one of these at random, revealed on the Life Counter.</p>
      </div>
      {err && <div role="alert" className="alert alert-error"><span>{err}</span><button className="btn btn-xs btn-ghost" onClick={() => setErr('')}>Dismiss</button></div>}

      <section className="frame glow-blue p-5 flex flex-col gap-2">
        <h2 className="text-xl font-bold">Add a slab from Discord</h2>
        <p className="opacity-80">Post the card in the slab-entry channel with double brackets: <code className="px-1.5 py-0.5 rounded bg-base-300">[[Norman Osborn]]</code>. The bot replies with the printings. Pick the one you own and its finish, and it lands here.</p>
        <p className="text-sm opacity-70">Know the exact printing? Add the set code and number: <code className="px-1.5 py-0.5 rounded bg-base-300">[[Forest|EOE|371]]</code>.</p>
      </section>

      <section className="frame p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <h2 className="text-2xl font-bold">Up for grabs</h2>
          <span className="badge border-primary/50 text-primary bg-primary/10">{avail.length}</span>
          <div className="flex-1 h-px bg-gradient-to-r from-primary/50 to-transparent" />
        </div>
        {!data ? <div className="opacity-60">Loading...</div> : avail.length === 0 ? <div className="opacity-60">The vault is empty. Add a slab from Discord.</div> : (
          <div className="grid gap-5 grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {avail.map(v => (
              <div key={v.id} className="flex flex-col gap-1">
                <Slab v={v} face={faces[v.id] || 0} onFlip={() => flip(v.id)} />
                {admin && <div className="flex gap-1">
                  <button className="btn btn-xs btn-outline" disabled={busy} onClick={() => vault({ action: 'hold', id: v.id })} title="Keep this slab out of the random draw">Hold back</button>
                  <button className="btn btn-xs btn-ghost" disabled={busy} onClick={() => { if (window.confirm(`Remove ${v.name} from the vault?`)) vault({ action: 'remove', id: v.id }); }}>Remove</button>
                </div>}
              </div>))}
          </div>)}
        {admin && <div className="border-t border-base-300 pt-4"><div className="text-sm font-bold mb-2">Add one by hand</div><AddSlab busy={busy} onAdd={(f) => vault({ action: 'add', ...f })} /></div>}
      </section>

      {admin && held.length > 0 && (
        <section className="frame glow-ember p-5 sm:p-6 flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <span className="badge badge-warning">Admin</span>
            <h2 className="text-2xl font-bold">Held back</h2>
            <span className="badge border-accent/50 text-accent bg-accent/10">{held.length}</span>
          </div>
          <p className="text-sm opacity-75 -mt-2">Players don't see these, and they're never drawn at random. You can still hand one to a winner with <b>Swap prize</b> on a battle, or release it back into the draw.</p>
          <div className="grid gap-5 grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {held.map(v => (
              <div key={v.id} className="flex flex-col gap-1 opacity-90">
                <Slab v={v} face={faces[v.id] || 0} onFlip={() => flip(v.id)} />
                <div className="flex gap-1">
                  <button className="btn btn-xs btn-warning" disabled={busy} onClick={() => vault({ action: 'release', id: v.id })}>Release</button>
                  <button className="btn btn-xs btn-ghost" disabled={busy} onClick={() => { if (window.confirm(`Remove ${v.name} from the vault?`)) vault({ action: 'remove', id: v.id }); }}>Remove</button>
                </div>
              </div>))}
          </div>
        </section>
      )}

      {won.length > 0 && (
        <section className="frame p-5 flex flex-col gap-3">
          <h2 className="text-xl font-bold">Already won</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {won.map(v => (
              <div key={v.id} className="flex items-center gap-3 rounded-box bg-base-100/50 p-2">
                <div className="w-12 shrink-0"><div className="slab-thumb" style={{ backgroundImage: `url(${v.image})` }} /></div>
                <div className="text-sm leading-tight"><b>{v.name.split(' // ')[0]}</b><div className="opacity-70">Won by {v.awardedTo}</div></div>
              </div>))}
          </div>
        </section>
      )}
    </>
  );
}
