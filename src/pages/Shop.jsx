import { useCallback, useEffect, useState } from 'react';
import { spendable } from '../data/index.js';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { shopItems, tiers } from '../data/shop.js';
import { useSlabs, useNow } from '../data/slabs.js';

const fmt = (n) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;

function Pool({ title, hint, items, onAdd, onRemove }) {
  const [v, setV] = useState('');
  const add = () => { const t = v.trim(); if (t && !items.includes(t)) onAdd(t); setV(''); };
  return (
    <div className="bg-base-300 rounded-box p-4 flex flex-col gap-2">
      <div className="font-bold">{title}</div><div className="text-xs opacity-60">{hint}</div>
      <div className="flex flex-wrap gap-2">{items.length === 0 ? <span className="opacity-50 text-sm">Empty. Add slabs below.</span> : items.map(x => <span key={x} className="badge badge-lg badge-outline gap-2">{x}<button className="opacity-60 hover:opacity-100" aria-label={'Remove ' + x} onClick={() => onRemove(x)}>x</button></span>)}</div>
      <div className="join"><input className="input input-bordered input-sm join-item flex-1" placeholder="Slab name" value={v} onChange={e => setV(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()} /><button className="btn btn-sm btn-warning join-item" onClick={add}>Add</button></div>
    </div>
  );
}

const POD = 'ktl-2026';
const PLAYERS = spendable.map(p => p.name);

function Presentation({ items, left, onClose }) {
  const [i, setI] = useState(0);
  const [auto, setAuto] = useState(true);
  useEffect(() => { const k = (e) => { if (e.key === 'Escape') onClose(); if (e.key === 'ArrowRight') setI(x => (x + 1) % items.length); if (e.key === 'ArrowLeft') setI(x => (x - 1 + items.length) % items.length); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [items.length, onClose]);
  useEffect(() => { if (!auto) return; const t = setInterval(() => setI(x => (x + 1) % items.length), 6000); return () => clearInterval(t); }, [auto, items.length]);
  const it = items[i];
  const n = left(it);
  return (
    <div className="fixed inset-0 z-50 bg-base-100 flex flex-col p-6 md:p-10 gap-6" style={{ background: 'radial-gradient(ellipse at 50% 30%, #2a3350 0%, #0c0f1a 70%)' }}>
      <div className="flex justify-between items-center">
        <div className="brand text-2xl font-bold tracking-wide">KTL CASH SHOP</div>
        <div className="flex gap-2"><button className="btn btn-sm btn-outline" onClick={() => setAuto(!auto)}>{auto ? 'Pause' : 'Auto-play'}</button><button className="btn btn-sm btn-warning" onClick={onClose}>Close (Esc)</button></div>
      </div>
      <div className="flex-1 flex flex-col items-center justify-center text-center gap-5" key={it.id} style={{ animation: 'fadein .6s' }}>
        <img src={`/shop/${it.id}.webp`} alt="" className="max-h-[34vh] rounded-box shadow-2xl border border-base-300" />
        <div className="badge badge-lg badge-outline">Tier {it.tier}</div>
        <div className="text-4xl md:text-6xl font-bold max-w-4xl leading-tight">{it.name}</div>
        <div className="text-6xl md:text-7xl font-bold text-warning">{it.cost} pts</div>
        <p className="text-xl md:text-2xl opacity-80 max-w-3xl">{it.text}</p>
        <div className={'badge badge-lg ' + (n === 0 ? 'badge-error' : 'badge-accent')}>{n === null ? 'Plenty available' : n === 0 ? 'Sold out' : n + ' left'}</div>
      </div>
      <div className="flex gap-1 justify-center flex-wrap">{items.map((x, k) => <button key={x.id} aria-label={x.name} onClick={() => setI(k)} className={'h-2 rounded-full transition-all ' + (k === i ? 'w-8 bg-warning' : 'w-3 bg-base-content/30')} />)}</div>
      <style>{'@keyframes fadein{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}'}</style>
    </div>
  );
}

function Accounts({ users, busy, onLink }) {
  const taken = new Set(users.filter(u => u.player).map(u => u.player));
  return (
    <details className="collapse collapse-arrow frame" open={users.some(u => !u.player)}>
      <summary className="collapse-title font-bold">Accounts: link Discord sign-ins to players ({users.filter(u => !u.player).length} unlinked)</summary>
      <div className="collapse-content flex flex-col gap-2">
        <p className="text-xs opacity-60">Someone shows up here after they sign in and open the Cash Shop once. Each player can be linked to one account.</p>
        {users.length === 0 && <p className="opacity-60 text-sm">Nobody has signed in yet.</p>}
        {users.map(u => (
          <div key={u.sub} className="flex flex-wrap items-center gap-3 bg-base-100/60 rounded-box px-3 py-2">
            <div className="avatar"><div className="w-8 rounded-full bg-base-300">{u.picture ? <img src={u.picture} alt="" referrerPolicy="no-referrer" /> : <span className="grid place-items-center h-full text-xs">{(u.name || '?')[0]}</span>}</div></div>
            <div className="flex-1 min-w-[8rem]"><div className="font-semibold">{u.name}</div><div className="text-xs opacity-60">{u.email}</div></div>
            <select className="select select-bordered select-sm" value={u.player} disabled={busy} onChange={e => onLink(u.sub, e.target.value)} aria-label={'Player for ' + u.name}>
              <option value="">Not linked</option>
              {PLAYERS.map(n => <option key={n} value={n} disabled={taken.has(n) && u.player !== n}>{n}{taken.has(n) && u.player !== n ? ' (taken)' : ''}</option>)}
            </select>
          </div>))}
      </div>
    </details>
  );
}

export default function Shop() {
  const { user, api, cfg } = useAuth();
  const admin = !!(user && user.isAdmin);
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [who, setWho] = useState(PLAYERS[0]);
  const [override, setOverride] = useState(false);
  const [show, setShow] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [sl, setSl] = useSlabs();
  const now = useNow();
  const [drop, setDrop] = useState({ slab: '', price: 40, mins: 60, mystery: false });

  const reload = useCallback(async () => {
    if (!user || !cfg) return;
    try { setData(await api(`/pods/${POD}/shop`)); setErr(''); }
    catch (e) { const m = String(e.message || e); setErr(/401|nauthorized/.test(m) ? 'Your sign-in has expired. Sign out and sign in again.' : m); }
  }, [user, cfg, api]);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => { if (!user) return undefined; const t = setInterval(reload, 20000); return () => clearInterval(t); }, [user, reload]);

  // Whose points are being spent: a player is locked to their own linked player; the admin picks anyone.
  const mePlayer = data && data.me.player;
  const spender = admin ? who : mePlayer;
  const open = !!(data && data.open);
  const balOf = (n) => (data && data.balances[n] ? data.balances[n].left : (spendable.find(p => p.name === n) || {}).pts || 0);
  const bal = spender ? balOf(spender) : 0;
  const left = (it) => (data ? data.left[it.id] : it.stock);
  const canBuy = (it) => !!data && !!spender && !busy && left(it) !== 0 && (admin ? (override || bal >= it.cost) : (open && bal >= it.cost));
  const label = (it) => {
    if (left(it) === 0) return 'Sold out';
    if (!user) return 'Sign in';
    if (!data) return '...';
    if (!spender) return 'Not linked';
    if (!admin && !open) return 'Closed';
    if (bal < it.cost && !(admin && override)) return 'Not enough';
    return admin && spender !== mePlayer ? `Buy for ${spender.split(' ').pop()}` : 'Buy';
  };

  async function post(path, body, method = 'POST') {
    setBusy(true);
    try { await api(`/pods/${POD}${path}`, { method, body: JSON.stringify(body) }); await reload(); return true; }
    catch (e) { let m = String(e.message || e); try { m = JSON.parse(m).error || m; } catch { /* plain text */ } setErr(m); return false; }
    finally { setBusy(false); }
  }
  async function buy(it) {
    const ok = await post('/shop/buy', admin ? { itemId: it.id, player: spender, override } : { itemId: it.id });
    if (ok) setConfirm(null);
  }

  const purchases = data ? data.purchases.filter(p => p.player === spender) : [];
  const act = sl.active;
  const live = !!act && !act.sold && now < act.end;
  const secs = live ? Math.max(0, Math.ceil((act.end - now) / 1000)) : 0;
  const canFlash = admin && live && !!spender && !busy && (override || bal >= act.price);
  const startDrop = () => { const slab = drop.slab || sl.surprise[0]; if (!slab) return; setSl(x => ({ ...x, active: { slab, price: +drop.price, end: Date.now() + drop.mins * 60000, mystery: drop.mystery, sold: null } })); };
  async function buyFlash() {
    const ok = await post('/shop/buy', { custom: { name: 'Slab of the hour: ' + act.slab, cost: act.price }, player: spender, override });
    if (ok) setSl(x => ({ ...x, active: { ...x.active, sold: { player: spender } }, surprise: x.surprise.filter(n => n !== x.active.slab) }));
  }

  return (
    <>
      {show && <Presentation items={shopItems} left={left} onClose={() => setShow(false)} />}
      <div className="flex flex-wrap gap-6 items-end justify-between">
        <div className="max-w-2xl">
          <h1 className="text-4xl sm:text-5xl">Cash Shop</h1>
          <p className="mt-3 text-base sm:text-lg opacity-75">Spend your own league points. The top price is 60 pts, so the third and fourth players can still afford the biggest prizes.</p>
        </div>
        <div className="frame glow-gold min-w-[220px]"><div className="card-body gap-1 py-4">
          {admin ? <select className="select select-bordered select-sm" value={who} onChange={e => setWho(e.target.value)} aria-label="Spend as player">{PLAYERS.map(n => <option key={n}>{n}</option>)}</select>
            : <div className="font-display font-bold text-lg">{!user ? 'Your points' : spender || 'Not linked yet'}</div>}
          <div className="font-arcade text-xs uppercase tracking-[.2em] opacity-60 mt-1">Balance</div>
          <div className="price text-4xl">{!user ? '--' : !data ? '...' : spender ? bal : '--'} <span className="text-sm opacity-70">PTS</span></div>
          {data && spender && <div className="text-xs opacity-60">Started with {data.balances[spender].start}, spent {data.balances[spender].spent}</div>}
        </div></div>
      </div>

      {err && <div role="alert" className="alert alert-error"><span>{err}</span><button className="btn btn-xs btn-ghost" onClick={() => setErr('')}>Dismiss</button></div>}

      {!user && <div className="frame glow-blue p-4 flex flex-wrap gap-3 items-center justify-between">
        <span>Sign in with Discord to see your points and buy prizes.</span>
        <Link to="/signin" className="btn btn-warning btn-sm">Sign in</Link>
      </div>}
      {user && data && !admin && !mePlayer && <div className="frame glow-ember p-4">
        <b>Your account is not linked to a player yet.</b> <span className="opacity-80">Tluv links each Discord account to its player name. Once linked, your balance shows here and you can buy.</span>
      </div>}
      {user && data && !admin && mePlayer && <div className="flex flex-wrap gap-3 items-center frame p-4">
        <span className={'badge badge-lg ' + (open ? 'badge-success' : 'badge-warning')}>{open ? 'Shop open' : 'Closed until sealed night 1 is done'}</span>
        <span className="text-sm opacity-70">{open ? 'Buys come off your own balance. The host hands over the prize.' : 'Browse the list and plan what to save for.'}</span>
      </div>}

      {admin && <div className="flex flex-wrap gap-3 items-center frame p-4 border border-warning/40">
        <span className="badge badge-warning">Admin view</span>
        <button className="btn btn-warning" onClick={() => setShow(true)}>Presentation mode</button>
        <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" className="toggle toggle-warning" checked={open} disabled={!data || busy} onChange={e => post('/shop/state', { open: e.target.checked }, 'PUT')} /><span>Shop open for players</span></label>
        <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" className="toggle toggle-error" checked={override} onChange={e => setOverride(e.target.checked)} /><span>Override balance</span></label>
        <span className="text-sm opacity-60 basis-full">Players can only spend their own points, and only while the shop is open. You can buy for anyone at any time. Override lets a buy go through even without enough points. Everything saves to the server.</span>
      </div>}
      {admin && data && <Accounts users={data.users} busy={busy} onLink={(sub, player) => post('/links/' + encodeURIComponent(sub), { player }, 'PUT')} />}

      {act && (
        <div className={'card border-2 ' + (live ? 'border-warning bg-base-200' : 'border-base-300 bg-base-200')}><div className="card-body gap-2">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-xs uppercase tracking-wider text-warning font-bold">Slab of the hour</div>
              <div className="text-3xl font-bold">{live && act.mystery ? 'Mystery slab' : act.slab}</div>
              {live && <div className="opacity-70 text-sm mt-1">{act.price} pts, one copy. First to buy during the window takes it.</div>}
              {!live && act.sold && <div className="text-accent font-bold mt-1">Claimed by {act.sold.player}</div>}
              {!live && !act.sold && <div className="opacity-70 mt-1">The window closed. {act.slab} stays in the pool.</div>}
            </div>
            {live && <div className="text-center"><div className="text-6xl font-bold text-warning tabular-nums">{fmt(secs)}</div><div className="text-xs opacity-60">left</div></div>}
            <div className="flex flex-col gap-2">
              {live && admin && <button className="btn btn-warning btn-lg" disabled={!canFlash} onClick={buyFlash}>{bal < act.price && !override ? 'Not enough' : `Sell to ${spender} for ${act.price}`}</button>}
              {live && !admin && <span className="text-sm opacity-70 max-w-[14rem]">Tell the host you want it. First to ask during the window takes it.</span>}
              {admin && !live && <button className="btn btn-sm btn-outline" onClick={() => setSl(x => ({ ...x, active: null }))}>Clear</button>}
            </div>
          </div>
        </div></div>
      )}

      {admin && <details className="collapse collapse-arrow bg-base-200">
        <summary className="collapse-title font-bold">Host controls: slab pools and timed drop</summary>
        <div className="collapse-content flex flex-col gap-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Pool title="Surprise pool" hint="Slabs that can be dropped in the shop for a flash price." items={sl.surprise} onAdd={n => setSl(x => ({ ...x, surprise: [...x.surprise, n] }))} onRemove={n => setSl(x => ({ ...x, surprise: x.surprise.filter(k => k !== n) }))} />
            <Pool title="Battle prize pool" hint="Slabs won by the Bounty Hunter table winner. Free, no points." items={sl.battle} onAdd={n => setSl(x => ({ ...x, battle: [...x.battle, n] }))} onRemove={n => setSl(x => ({ ...x, battle: x.battle.filter(k => k !== n) }))} />
          </div>
          <div className="bg-base-300 rounded-box p-4 flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm">Slab<select className="select select-bordered select-sm" value={drop.slab || sl.surprise[0] || ''} onChange={e => setDrop({ ...drop, slab: e.target.value })}>{sl.surprise.length === 0 && <option value="">Add a slab to the surprise pool</option>}{sl.surprise.map(n => <option key={n}>{n}</option>)}</select></label>
            <label className="flex flex-col gap-1 text-sm">Flash price<input type="number" min="1" className="input input-bordered input-sm w-24" value={drop.price} onChange={e => setDrop({ ...drop, price: e.target.value })} /></label>
            <label className="flex flex-col gap-1 text-sm">Minutes<input type="number" min="1" className="input input-bordered input-sm w-24" value={drop.mins} onChange={e => setDrop({ ...drop, mins: e.target.value })} /></label>
            <label className="flex items-center gap-2 text-sm pb-1"><input type="checkbox" className="checkbox checkbox-sm" checked={drop.mystery} onChange={e => setDrop({ ...drop, mystery: e.target.checked })} />Hide the name until sold</label>
            <button className="btn btn-warning" disabled={sl.surprise.length === 0} onClick={startDrop}>Start the drop</button>
          </div>
          <p className="text-xs opacity-60">Saved on this device. The drop starts now and runs for the minutes you set. After it sells, the slab leaves the pool.</p>
        </div>
      </details>}

      {[1, 2, 3].map(t => (
        <section key={t} className="flex flex-col gap-4">
          <div className="flex items-center gap-3"><h2 className="text-xl sm:text-2xl font-bold">{tiers[t]}</h2><div className="flex-1 h-px bg-gradient-to-r from-primary/50 to-transparent" /></div>
          <div className="grid gap-5 grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-3">
            {shopItems.filter(i => i.tier === t).map(it => { const n = left(it); return (
              <div key={it.id} className={`frame tile tile-${it.tier} frame-hover flex flex-col`}>
                <span className="tile-tag">Tier {it.tier}</span>
                <figure className="bg-black aspect-[4/3] overflow-hidden rounded-t-[var(--radius-box)] relative"><img src={`/shop/${it.id}.webp`} alt={it.name} loading="lazy" className="w-full h-full object-cover" /><div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#0b1020] to-transparent" /></figure>
                <div className="card-body gap-2 pt-3">
                <div className="flex justify-between gap-2"><div className="font-display font-bold text-lg leading-snug">{it.name}</div>
                  {n !== null && <span className={'badge ' + (n === 0 ? 'badge-error' : 'badge-ghost')}>{n === 0 ? 'Sold out' : n + ' left'}</span>}</div>
                <p className="opacity-70 text-sm flex-1">{it.text}</p>
                <div className="flex items-center justify-between"><span className="price">{it.cost} <span className="text-xs opacity-70">PTS</span></span>
                  <button className="btn btn-warning" disabled={!canBuy(it)} onClick={() => setConfirm(it)}>{label(it)}</button></div>
              </div></div>); })}
          </div>
        </section>
      ))}

      <section className="card bg-base-200"><div className="card-body gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="card-title">Slabs won in battle</h2>
          {admin && <button className="btn btn-xs btn-ghost" disabled={!sl.awards.length} onClick={() => window.confirm('Clear the slab awards list?') && setSl(x => ({ ...x, awards: [] }))}>Clear</button>}</div>
        {sl.awards.length === 0 ? <p className="opacity-60 text-sm">None yet. The winner of a Bounty Hunter game takes a slab from the battle pool, set up in the Life Counter.</p> :
          sl.awards.map(a => <div key={a.at} className="flex flex-wrap justify-between gap-2 bg-base-300 rounded-box px-4 py-3"><div><b>{a.player}</b> won <b>{a.slab}</b></div><div className="text-sm opacity-60">{a.source} · {new Date(a.at).toLocaleString()}</div></div>)}
      </div></section>

      <section className="card bg-base-200"><div className="card-body gap-2">
        <h2 className="card-title">Still to add</h2>
        <p className="opacity-70 text-sm">Anything else from the two prize boxes sent to Alaska, plus any deck boxes. Once the boxes are unpacked, the list gets checked against what is inside.</p>
      </div></section>

      {user && spender && <section className="frame"><div className="card-body gap-3">
        <h2 className="card-title">Purchases: {spender}</h2>
        {purchases.length === 0 ? <p className="opacity-60 text-sm">Nothing bought yet. Each buy comes off the balance and lands here, so the host can hand over the item.</p> :
          purchases.map(p => (
            <div key={p.id} className="flex flex-wrap justify-between items-center gap-2 bg-base-100/60 rounded-box px-4 py-3">
              <div><b>{p.itemName}</b>{p.forPlayer && <span className="badge badge-sm ml-2 border-primary/50 text-primary">by host</span>}{p.override && <span className="badge badge-sm badge-error ml-2">override</span>}</div>
              <div className="text-sm opacity-60">{p.cost} pts · {new Date(p.at).toLocaleString()}</div>
              {admin && <button className="btn btn-xs btn-outline" disabled={busy} onClick={() => window.confirm(`Refund ${p.itemName} to ${p.player}?`) && post('/shop/refund', { id: p.id })}>Refund</button>}
            </div>))}
      </div></section>}

      {confirm && (
        <dialog className="modal modal-open"><div className="modal-box">
          <h3 className="font-bold text-xl">Buy {confirm.name}?</h3>
          <p className="py-3 opacity-80">{spender} pays {confirm.cost} pts and goes from {bal} to {bal - confirm.cost}.{admin && !open && <> The shop is closed for players; this is a host buy.</>}</p>
          <div className="modal-action"><button className="btn btn-ghost" onClick={() => setConfirm(null)}>Cancel</button><button className="btn btn-warning" disabled={busy} onClick={() => buy(confirm)}>{busy ? 'Buying...' : 'Confirm'}</button></div>
        </div><div className="modal-backdrop" onClick={() => setConfirm(null)} /></dialog>
      )}
    </>
  );
}
