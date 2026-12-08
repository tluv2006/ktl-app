import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { players } from '../data/index.js';
import { SoundToggle } from '../lib/sfx.jsx';
import VaultReveal from '../components/VaultReveal.jsx';

const POD = 'ktl-2026';
const STATUS = { open: ['Sign-ups open', 'badge-success'], voting: ['Voting', 'badge-warning'], done: ['Finished', 'badge-ghost'] };
const HOW = { vote: 'Won the pod vote', 'tie-draw': 'Tied vote, settled by a random draw', admin: 'Winner set by the host' };
const seenKey = (id) => 'ktl.reveal.' + id;
const seen = (id) => { try { return localStorage.getItem(seenKey(id)) === '1'; } catch { return false; } };
const markSeen = (id) => { try { localStorage.setItem(seenKey(id), '1'); } catch { /* storage blocked */ } };

function Chip({ name, me, onRemove }) {
  return (
    <span className={'badge badge-lg gap-1 ' + (name === me ? 'border-primary text-primary bg-primary/10' : 'border-secondary/50 bg-secondary/10')}>
      {name}{name === me && ' (you)'}
      {onRemove && <button className="ml-1 opacity-70 hover:opacity-100" onClick={onRemove} aria-label={'Remove ' + name}>×</button>}
    </span>
  );
}

function AddSlab({ busy, onAdd }) {
  const [f, setF] = useState({ name: '', set: '', number: '', finish: '', note: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_1.4fr_auto] items-end" onSubmit={async e => { e.preventDefault(); if (await onAdd(f)) setF({ name: '', set: '', number: '', finish: '', note: '' }); }}>
      <label className="flex flex-col gap-1 text-xs"><span className="opacity-70">Card name</span><input className="input input-bordered input-sm" value={f.name} onChange={set('name')} placeholder="Norman Osborn" /></label>
      <label className="flex flex-col gap-1 text-xs"><span className="opacity-70">Set code</span><input className="input input-bordered input-sm" value={f.set} onChange={set('set')} placeholder="SPM" /></label>
      <label className="flex flex-col gap-1 text-xs"><span className="opacity-70">Number</span><input className="input input-bordered input-sm" value={f.number} onChange={set('number')} placeholder="39" /></label>
      <label className="flex flex-col gap-1 text-xs"><span className="opacity-70">Finish / grade</span><input className="input input-bordered input-sm" value={f.finish} onChange={set('finish')} placeholder="Galaxy foil, PSA 10" /></label>
      <button className="btn btn-warning btn-sm" disabled={busy || (!f.name && !(f.set && f.number))}>Add to vault</button>
      <p className="text-xs opacity-60 sm:col-span-5">Set code plus number picks the exact printing. A name alone finds the card's default printing.</p>
    </form>
  );
}

function NewBattle({ busy, onCreate }) {
  const [f, setF] = useState({ title: '', when: '', maxPlayers: 4 });
  return (
    <form className="grid gap-2 sm:grid-cols-[2fr_1.2fr_.8fr_auto] items-end" onSubmit={async e => { e.preventDefault(); if (await onCreate(f)) setF({ title: '', when: '', maxPlayers: 4 }); }}>
      <label className="flex flex-col gap-1 text-xs"><span className="opacity-70">Battle name</span><input className="input input-bordered input-sm" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="Night 1 slab battle" required /></label>
      <label className="flex flex-col gap-1 text-xs"><span className="opacity-70">When</span><input className="input input-bordered input-sm" value={f.when} onChange={e => setF({ ...f, when: e.target.value })} placeholder="Dec 26, 7pm" /></label>
      <label className="flex flex-col gap-1 text-xs"><span className="opacity-70">Players</span><select className="select select-bordered select-sm" value={f.maxPlayers} onChange={e => setF({ ...f, maxPlayers: +e.target.value })}>{[2, 3, 4, 5, 6].map(n => <option key={n}>{n}</option>)}</select></label>
      <button className="btn btn-warning btn-sm" disabled={busy}>Create battle</button>
    </form>
  );
}

function Battle({ b, me, admin, busy, act, onReveal }) {
  const [label, cls] = STATUS[b.status] || STATUS.open;
  const inIt = b.entrants.includes(me);
  const full = b.entrants.length >= b.maxPlayers;
  const myVoteDone = b.voted.includes(me);
  const [pickWinner, setPickWinner] = useState('');
  const [addWho, setAddWho] = useState('');
  return (
    <article className={'frame p-5 flex flex-col gap-4 ' + (b.status === 'done' ? 'glow-gold' : b.status === 'voting' ? 'glow-ember' : '')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-display text-xl font-bold">{b.title}</h3>
          {b.when && <div className="text-sm opacity-70">{b.when}</div>}
        </div>
        <span className={'badge ' + cls}>{label}</span>
      </div>

      <div className="flex flex-wrap gap-2 items-center">
        {b.entrants.length === 0 && <span className="opacity-60 text-sm">No one has signed up yet.</span>}
        {b.entrants.map(n => <Chip key={n} name={n} me={me} onRemove={admin && b.status !== 'done' ? () => act('leave', b, { player: n }) : null} />)}
        {b.status === 'open' && <span className="text-xs opacity-60 font-arcade uppercase tracking-wider">{b.maxPlayers - b.entrants.length} seats left</span>}
      </div>

      {b.status === 'open' && (
        <div className="flex flex-wrap gap-2">
          {me && !inIt && <button className="btn btn-warning" disabled={busy || full} onClick={() => act('join', b)}>{full ? 'Full' : 'Sign up'}</button>}
          {me && inIt && <button className="btn btn-outline btn-sm" disabled={busy} onClick={() => act('leave', b)}>Drop out</button>}
          {(inIt || admin) && <button className="btn btn-outline btn-sm" disabled={busy || b.entrants.length < 2} onClick={() => act('start-voting', b)}>Battle's over: vote</button>}
        </div>
      )}

      {b.status === 'voting' && (
        <div className="flex flex-col gap-2">
          <div className="text-sm"><b>{b.voted.length}</b> of {b.entrants.length} votes in. {inIt ? (myVoteDone ? 'You voted. You can change it until everyone has voted.' : 'Who won?') : 'Players in the battle vote on the winner.'}</div>
          {inIt && <div className="flex flex-wrap gap-2">{b.entrants.map(n => <button key={n} className="btn btn-sm btn-warning" disabled={busy} onClick={() => act('vote', b, { for: n })}>{n}</button>)}</div>}
          {b.voted.length > 0 && <div className="text-xs opacity-60">Voted: {b.voted.join(', ')}</div>}
        </div>
      )}

      {b.status === 'done' && (
        <div className="flex flex-wrap gap-4 items-center">
          {b.prize ? <div className="slab-case w-24 shrink-0"><div className="slab-thumb" style={{ backgroundImage: `url(${b.prize.image})` }} role="img" aria-label={b.prize.name} /></div> : null}
          <div className="flex-1 min-w-[12rem]">
            <div className="font-arcade text-xs uppercase tracking-[.2em] text-secondary">Winner</div>
            <div className="font-display text-2xl font-bold text-primary">{b.winner}</div>
            <div className="text-sm opacity-80">{b.prize ? <>Won <b>{b.prize.name}</b>{b.prize.finish ? ` (${b.prize.finish})` : ''}</> : 'No slab yet: the vault was empty.'}</div>
            <div className="text-xs opacity-60 mt-1">{HOW[b.decidedBy] || ''}{b.tally && Object.keys(b.tally).length ? ' · Votes: ' + Object.entries(b.tally).map(([k, v]) => `${k} ${v}`).join(', ') : ''}</div>
          </div>
          <button className="btn btn-warning" onClick={() => onReveal(b)}>{b.winner === me ? 'Crack your vault' : 'Watch the reveal'}</button>
        </div>
      )}

      {admin && (
        <details className="collapse collapse-arrow bg-base-100/50 rounded-box">
          <summary className="collapse-title text-sm font-bold min-h-0 py-2">Host controls</summary>
          <div className="collapse-content flex flex-wrap gap-2 items-center text-sm">
            {b.status !== 'done' && <>
              <select className="select select-bordered select-xs" value={addWho} onChange={e => setAddWho(e.target.value)} aria-label="Add a player">
                <option value="">Add a player...</option>{players.filter(p => !b.entrants.includes(p)).map(p => <option key={p}>{p}</option>)}
              </select>
              <button className="btn btn-xs btn-outline" disabled={busy || !addWho || b.status !== 'open'} onClick={() => { act('join', b, { player: addWho }); setAddWho(''); }}>Add</button>
            </>}
            <select className="select select-bordered select-xs" value={pickWinner} onChange={e => setPickWinner(e.target.value)} aria-label="Set the winner">
              <option value="">Set winner...</option>{(b.entrants.length ? b.entrants : players).map(p => <option key={p}>{p}</option>)}
            </select>
            <button className="btn btn-xs btn-warning" disabled={busy || !pickWinner} onClick={() => { if (window.confirm(`Make ${pickWinner} the winner of ${b.title}?`)) act('set-winner', b, { player: pickWinner }); }}>Override winner</button>
            {b.status === 'done' && !b.prize && <button className="btn btn-xs btn-outline" disabled={busy} onClick={() => act('award', b)}>Award a slab now</button>}
            {b.status !== 'open' && <button className="btn btn-xs btn-outline" disabled={busy} onClick={() => { if (window.confirm('Reopen sign-ups? Votes are cleared and any slab goes back to the vault.')) act('reopen', b); }}>Reopen</button>}
            <button className="btn btn-xs btn-outline btn-error" disabled={busy} onClick={() => { if (window.confirm(`Delete ${b.title}? Any slab it awarded goes back to the vault.`)) act('delete', b); }}>Delete</button>
          </div>
        </details>
      )}
    </article>
  );
}

export default function Battles() {
  const { user, cfg, api } = useAuth();
  const admin = !!(user && user.isAdmin);
  const [data, setData] = useState(null);
  const [me, setMe] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [reveal, setReveal] = useState(null);

  const load = useCallback(async () => {
    if (!cfg) return;
    try { const r = await fetch(`${cfg.apiUrl}/pods/${POD}/battles`); if (r.ok) setData(await r.json()); } catch { /* offline; keep what we have */ }
  }, [cfg]);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);
  useEffect(() => { if (user && cfg) api(`/pods/${POD}/shop`).then(d => setMe(d.me.player || '')).catch(() => {}); }, [user, cfg]); // eslint-disable-line react-hooks/exhaustive-deps

  // A winner who has not cracked their vault yet gets the reveal straight away, once.
  useEffect(() => {
    if (!data || !me || reveal) return;
    const mine = data.battles.find(b => b.status === 'done' && b.winner === me && b.prize && !seen(b.id));
    if (mine) setReveal({ b: mine, auto: false });
  }, [data, me]); // eslint-disable-line react-hooks/exhaustive-deps

  async function call(path, body) {
    setBusy(true); setErr('');
    try { const r = await api(`/pods/${POD}${path}`, { method: 'POST', body: JSON.stringify(body) }); await load(); return r || true; }
    catch (e) { let m = String(e.message || e); try { m = JSON.parse(m).error || m; } catch { /* plain */ } setErr(m); return false; }
    finally { setBusy(false); }
  }
  const act = async (action, b, extra = {}) => {
    const r = await call('/battles', { action, battleId: b.id, ...extra });
    if (r && r.finished && r.winner === me) { const fresh = { ...b, status: 'done', winner: r.winner, prize: r.prize }; setReveal({ b: fresh }); }
  };
  const closeReveal = () => { if (reveal) markSeen(reveal.b.id); setReveal(null); };

  const vault = data ? data.vault : [];
  const avail = vault.filter(v => v.status === 'available');
  const won = vault.filter(v => v.status !== 'available');
  return (
    <>
      {reveal && <VaultReveal prize={reveal.b.prize} winner={reveal.b.winner} battleTitle={reveal.b.title} onClose={closeReveal} />}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl sm:text-5xl">Slab Battles</h1>
          <p className="mt-3 text-base sm:text-lg opacity-75 max-w-2xl">Sign up for a battle. When it's over, the pod votes on the winner, and the winner cracks the vault for a random slab.</p>
        </div>
        <SoundToggle />
      </div>
      {err && <div role="alert" className="alert alert-error"><span>{err}</span><button className="btn btn-xs btn-ghost" onClick={() => setErr('')}>Dismiss</button></div>}
      {!user && <div className="frame glow-blue p-4 flex flex-wrap gap-3 items-center justify-between"><span>Sign in with Discord to sign up and vote.</span><Link to="/signin" className="btn btn-warning btn-sm">Sign in</Link></div>}
      {user && cfg && data && !me && !admin && <div className="frame glow-ember p-4"><b>Your account is not linked to a player yet.</b> <span className="opacity-80">Tluv links it in the Cash Shop, then you can sign up.</span></div>}

      <section className="frame p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-2xl font-bold">The Vault</h2>
          <span className="badge border-primary/50 text-primary bg-primary/10">{avail.length} up for grabs</span>
          <div className="flex-1 h-px bg-gradient-to-r from-primary/50 to-transparent" />
        </div>
        <p className="text-sm opacity-70 -mt-2">Each battle winner gets one of these at random. Nobody knows which until the vault cracks.</p>
        {!data ? <div className="opacity-60">Loading...</div> : avail.length === 0 ? <div className="opacity-60">The vault is empty right now.</div> : (
          <div className="grid gap-4 grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {avail.map(v => (
              <div key={v.id} className="flex flex-col gap-2">
                <div className="slab-case"><div className="slab-thumb" style={{ backgroundImage: `url(${v.image})` }} role="img" aria-label={v.name} /></div>
                <div className="text-sm leading-tight"><b>{v.name.split(' // ')[0]}</b><div className="text-xs opacity-60">{v.set} #{v.number}{v.finish ? ' · ' + v.finish : ''}</div></div>
                {admin && <button className="btn btn-xs btn-outline" disabled={busy} onClick={() => { if (window.confirm(`Remove ${v.name} from the vault?`)) call('/vault', { action: 'remove', id: v.id }); }}>Remove</button>}
              </div>))}
          </div>)}
        {won.length > 0 && <div className="text-sm opacity-70">Already won: {won.map(v => `${v.name.split(' // ')[0]} (${v.awardedTo})`).join(' · ')}</div>}
        {admin && <div className="border-t border-base-300 pt-4"><AddSlab busy={busy} onAdd={(f) => call('/vault', { action: 'add', ...f })} /></div>}
      </section>

      {admin && <section className="frame p-5 flex flex-col gap-3 border border-warning/40"><div className="flex items-center gap-2"><span className="badge badge-warning">Admin</span><h2 className="text-lg font-bold">New battle</h2></div><NewBattle busy={busy} onCreate={(f) => call('/battles', { action: 'create', ...f })} /></section>}

      <section className="flex flex-col gap-4">
        <h2 className="text-2xl font-bold">Battles</h2>
        {data && data.battles.length === 0 && <div className="frame p-5 opacity-70">No battles yet. {admin ? 'Create one above.' : 'The host will post them here.'}</div>}
        <div className="grid gap-4 lg:grid-cols-2">
          {data && data.battles.map(b => <Battle key={b.id} b={b} me={me} admin={admin} busy={busy} act={act} onReveal={(x) => setReveal({ b: x })} />)}
        </div>
      </section>
    </>
  );
}
