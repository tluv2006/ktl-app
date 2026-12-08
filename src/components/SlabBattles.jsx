import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { players } from '../data/index.js';
import VaultReveal from './VaultReveal.jsx';

// Slab battles live on the Life Counter page. Only the host switches one on. Players sign up,
// the pod votes (or the host picks), and only the winner gets to crack the vault.
const POD = 'ktl-2026';
const STATUS = { locked: ['Locked in from Discord', 'badge-info'], open: ['Sign-ups open', 'badge-success'], voting: ['Voting', 'badge-warning'], done: ['Finished', 'badge-ghost'] };
const HOW = { vote: 'Won the pod vote', 'tie-draw': 'Tied vote, settled by a random draw', admin: 'Winner set by the host' };
const stamp = () => new Date().toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function Chip({ name, me, onRemove }) {
  return (
    <span className={'badge badge-lg gap-1 ' + (name === me ? 'border-primary text-primary bg-primary/10' : 'border-secondary/50 bg-secondary/10')}>
      {name}{name === me && ' (you)'}
      {onRemove && <button className="ml-1 opacity-70 hover:opacity-100" onClick={onRemove} aria-label={'Remove ' + name}>×</button>}
    </span>
  );
}

export function AddSlab({ busy, onAdd }) {
  const [f, setF] = useState({ name: '', set: '', number: '', finish: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_1.4fr_auto] items-end" onSubmit={async e => { e.preventDefault(); if (await onAdd(f)) setF({ name: '', set: '', number: '', finish: '' }); }}>
      <label className="flex flex-col gap-1 text-xs"><span className="opacity-70">Card name</span><input className="input input-bordered input-sm" value={f.name} onChange={set('name')} placeholder="Norman Osborn" /></label>
      <label className="flex flex-col gap-1 text-xs"><span className="opacity-70">Set code</span><input className="input input-bordered input-sm" value={f.set} onChange={set('set')} placeholder="SPM" /></label>
      <label className="flex flex-col gap-1 text-xs"><span className="opacity-70">Number</span><input className="input input-bordered input-sm" value={f.number} onChange={set('number')} placeholder="39" /></label>
      <label className="flex flex-col gap-1 text-xs"><span className="opacity-70">Finish / grade</span><input className="input input-bordered input-sm" value={f.finish} onChange={set('finish')} placeholder="Galaxy foil, PSA 10" /></label>
      <button className="btn btn-warning btn-sm" disabled={busy || (!f.name && !(f.set && f.number))}>Add to vault</button>
      <p className="text-xs opacity-60 sm:col-span-5">Set code plus number picks the exact printing. A name alone finds the card's default printing.</p>
    </form>
  );
}

function Battle({ b, me, myDiscordId, admin, busy, act, onReveal, suggest, vault = [] }) {
  const [label, cls] = STATUS[b.status] || STATUS.open;
  const ids = b.entrantIds || {};
  const inIt = (!!me && b.entrants.includes(me)) || (!!myDiscordId && Object.values(ids).includes(myDiscordId));
  const locked = b.status === 'locked';
  const [declare, setDeclare] = useState('');
  const [swap, setSwap] = useState('');
  const swappable = vault.filter(v => v.status === 'available' || v.status === 'held');
  const full = b.entrants.length >= b.maxPlayers;
  const [pickWinner, setPickWinner] = useState('');
  const [addWho, setAddWho] = useState('');
  const isWinner = b.status === 'done' && ((!!me && b.winner === me) || (!!myDiscordId && myDiscordId === b.winnerDiscordId));
  return (
    <article className={'frame p-5 flex flex-col gap-4 ' + (b.status === 'done' ? 'glow-gold' : b.status === 'voting' ? 'glow-ember' : 'glow-blue')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h3 className="font-display text-xl font-bold">{b.title}</h3>{b.when && <div className="text-sm opacity-70">{b.when}</div>}</div>
        <span className={'badge ' + cls}>{label}</span>
      </div>

      <div className="flex flex-wrap gap-2 items-center">
        {b.entrants.length === 0 && <span className="opacity-60 text-sm">No one has signed up yet.</span>}
        {b.entrants.map(n => <Chip key={n} name={n} me={inIt && (n === me || (myDiscordId && ids[n] === myDiscordId)) ? n : ''} onRemove={admin && !locked && b.status !== 'done' ? () => act('leave', b, { player: n }) : null} />)}
        {b.status === 'open' && <span className="text-xs opacity-60 font-arcade uppercase tracking-wider">{b.maxPlayers - b.entrants.length} seats left</span>}
      </div>

      {locked && <div className="text-sm opacity-80">Line-up locked in from Discord. {admin ? 'When the game is over, declare the winner.' : 'When the game is over, Tluv declares the winner, and only the winner can reveal the slab.'}</div>}
      {locked && admin && (
        <div className="flex flex-wrap items-center gap-2">
          <select className="select select-bordered select-sm" value={declare} onChange={e => setDeclare(e.target.value)} aria-label="Declare the winner">
            <option value="">Pick the winner...</option>{b.entrants.map(p => <option key={p}>{p}</option>)}
          </select>
          <button className="btn btn-warning btn-sm" disabled={busy || !declare} onClick={() => { if (window.confirm(`Declare ${declare} the winner of ${b.title}? A random slab is drawn for them.`)) act('set-winner', b, { player: declare }); }}>Declare winner</button>
        </div>
      )}

      {b.status === 'open' && (
        <div className="flex flex-wrap gap-2">
          {me && !inIt && <button className="btn btn-warning" disabled={busy || full} onClick={() => act('join', b)}>{full ? 'Full' : 'Sign up'}</button>}
          {me && inIt && <button className="btn btn-outline btn-sm" disabled={busy} onClick={() => act('leave', b)}>Drop out</button>}
          {(inIt || admin) && <button className="btn btn-outline btn-sm" disabled={busy || b.entrants.length < 2} onClick={() => act('start-voting', b)}>Game's over: vote</button>}
        </div>
      )}

      {b.status === 'voting' && (
        <div className="flex flex-col gap-2">
          <div className="text-sm"><b>{b.voted.length}</b> of {b.entrants.length} votes in. {inIt ? (b.voted.includes(me) ? 'You voted. You can change it until everyone has voted.' : 'Who won?') : 'Players in the battle vote on the winner.'}</div>
          {inIt && <div className="flex flex-wrap gap-2">{b.entrants.map(n => <button key={n} className="btn btn-sm btn-warning" disabled={busy} onClick={() => act('vote', b, { for: n })}>{n}</button>)}</div>}
          {b.voted.length > 0 && <div className="text-xs opacity-60">Voted: {b.voted.join(', ')}</div>}
        </div>
      )}

      {admin && b.status !== 'done' && suggest && suggest.winner && b.entrants.includes(suggest.winner) && (
        <div className="flex flex-wrap items-center gap-2 rounded-box bg-primary/10 border border-primary/40 px-3 py-2 text-sm">
          <span>{suggest.source}: <b>{suggest.winner}</b>{suggest.why ? ` (${suggest.why})` : ''}.</span>
          <button className="btn btn-xs btn-warning" disabled={busy} onClick={() => act('set-winner', b, { player: suggest.winner })}>Make {suggest.winner} the winner</button>
        </div>
      )}

      {b.status === 'done' && (
        <div className="flex flex-wrap gap-4 items-center">
          <div className="slab-case w-24 shrink-0"><div className="slab-thumb" style={b.revealed && b.prize ? { backgroundImage: `url(${b.prize.image})` } : { backgroundImage: 'url(https://backs.scryfall.io/large/0/a/0aeebaf5-8c7d-4636-9e82-8c27447861f7.jpg)' }} role="img" aria-label={b.revealed && b.prize ? b.prize.name : 'Sealed slab'} /></div>
          <div className="flex-1 min-w-[12rem]">
            <div className="font-arcade text-xs uppercase tracking-[.2em] text-secondary">Winner</div>
            <div className="font-display text-2xl font-bold text-primary">{b.winner}</div>
            <div className="text-sm opacity-80">
              {!b.prize ? 'No slab yet: the vault was empty.' : b.revealed ? <>Won <b>{b.prize.name}</b>{b.prize.finish ? ` (${b.prize.finish})` : ''}</> : isWinner ? 'Your slab is sealed in the vault. Reveal it!' : `Waiting for ${b.winner} to reveal it...`}
            </div>
            <div className="text-xs opacity-60 mt-1">{HOW[b.decidedBy] || ''}{b.tally && Object.keys(b.tally).length ? ' · Votes: ' + Object.entries(b.tally).map(([k, v]) => `${k} ${v}`).join(', ') : ''}</div>
          </div>
          {b.prize && (b.revealed ? <button className="btn btn-outline" onClick={() => onReveal(b, false)}>Watch the reveal</button>
            : isWinner ? <button className="btn btn-warning btn-lg" onClick={() => onReveal(b, true)}>Reveal</button> : null)}
        </div>
      )}

      {admin && (
        <details className="collapse collapse-arrow bg-base-100/50 rounded-box">
          <summary className="collapse-title text-sm font-bold min-h-0 py-2">Host controls</summary>
          <div className="collapse-content flex flex-wrap gap-2 items-center text-sm">
            {b.status === 'open' && <>
              <select className="select select-bordered select-xs" value={addWho} onChange={e => setAddWho(e.target.value)} aria-label="Add a player">
                <option value="">Add a player...</option>{players.filter(p => !b.entrants.includes(p)).map(p => <option key={p}>{p}</option>)}
              </select>
              <button className="btn btn-xs btn-outline" disabled={busy || !addWho} onClick={() => { act('join', b, { player: addWho }); setAddWho(''); }}>Add</button>
            </>}
            {!locked && <><select className="select select-bordered select-xs" value={pickWinner} onChange={e => setPickWinner(e.target.value)} aria-label="Set the winner">
              <option value="">Set winner...</option>{(b.entrants.length ? b.entrants : players).map(p => <option key={p}>{p}</option>)}
            </select>
            <button className="btn btn-xs btn-warning" disabled={busy || !pickWinner} onClick={() => { if (window.confirm(`Make ${pickWinner} the winner of ${b.title}?`)) act('set-winner', b, { player: pickWinner }); }}>Override winner</button></>}
            {b.status === 'done' && !b.revealed && swappable.length > 0 && <span className="basis-full flex flex-wrap items-center gap-2 border-t border-base-300 pt-2 mt-1">
              <span className="opacity-70">{b.prize ? <>Sealed prize: <b>{b.prize.name.split(' // ')[0]}</b>.</> : 'No prize yet.'}</span>
              <select className="select select-bordered select-xs" value={swap} onChange={e => setSwap(e.target.value)} aria-label="Swap the prize">
                <option value="">Swap prize for...</option>
                {swappable.map(v => <option key={v.id} value={v.id}>{v.name.split(' // ')[0]} ({v.set} #{v.number}){v.status === 'held' ? ' · held' : ''}</option>)}
              </select>
              <button className="btn btn-xs btn-warning" disabled={busy || !swap} onClick={() => { const v = swappable.find(x => x.id === swap); if (window.confirm(`Give ${b.winner} ${v.name} instead${b.prize ? ` of ${b.prize.name}` : ''}?${b.prize ? ' The current slab goes back to the vault.' : ''}`)) { act('swap-prize', b, { slabId: swap }); setSwap(''); } }}>Swap prize</button>
            </span>}
            {b.status === 'done' && b.prize && !b.revealed && <button className="btn btn-xs btn-outline" disabled={busy} onClick={() => { if (window.confirm(`Reveal for ${b.winner}? Only use this if they can't sign in.`)) onReveal(b, true); }}>Reveal for {b.winner}</button>}
            {b.status === 'done' && !b.prize && <button className="btn btn-xs btn-outline" disabled={busy} onClick={() => act('award', b)}>Award a slab now</button>}
            {b.status !== 'open' && !locked && <button className="btn btn-xs btn-outline" disabled={busy} onClick={() => { if (window.confirm(b.source === 'discord' ? 'Undo the result? The winner is cleared and the slab goes back to the vault.' : 'Reopen sign-ups? Votes are cleared and any slab goes back to the vault.')) act('reopen', b); }}>{b.source === 'discord' ? 'Undo result' : 'Reopen'}</button>}
            <button className="btn btn-xs btn-outline btn-error" disabled={busy} onClick={() => { if (window.confirm(`Delete ${b.title}? Any slab it awarded goes back to the vault.`)) act('delete', b); }}>Delete</button>
          </div>
        </details>
      )}
    </article>
  );
}

// suggest: { winner, source, why } from the Life Counter, offered to the host as a one-tap winner.
export default function SlabBattles({ suggest, gameRunning }) {
  const { user, cfg, api } = useAuth();
  const admin = !!(user && user.isAdmin);
  const [data, setData] = useState(null);
  const [me, setMe] = useState('');
  const [myDiscordId, setMyDiscordId] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [reveal, setReveal] = useState(null);
  const [showVault, setShowVault] = useState(false);
  const autoShown = useRef(new Set());

  const load = useCallback(async () => {
    if (!cfg) return;
    try { const r = await fetch(`${cfg.apiUrl}/pods/${POD}/battles`); if (r.ok) setData(await r.json()); } catch { /* offline; keep what we have */ }
  }, [cfg]);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);
  useEffect(() => { if (user && cfg) api(`/pods/${POD}/shop`).then(d => { setMe(d.me.player || ''); setMyDiscordId(d.me.discordId || ''); }).catch(() => {}); }, [user, cfg]); // eslint-disable-line react-hooks/exhaustive-deps

  // The winner is handed the vault as soon as they win (once per visit), unless a game is on screen.
  useEffect(() => {
    if (!data || (!me && !myDiscordId) || reveal || gameRunning) return;
    const mine = data.battles.find(b => b.status === 'done' && (b.winner === me || (myDiscordId && b.winnerDiscordId === myDiscordId)) && b.prize && !b.revealed && !autoShown.current.has(b.id));
    if (mine) { autoShown.current.add(mine.id); setReveal({ b: mine, crack: true }); }
  }, [data, me, myDiscordId, gameRunning]); // eslint-disable-line react-hooks/exhaustive-deps

  async function call(path, body) {
    setBusy(true); setErr('');
    try { const r = await api(`/pods/${POD}${path}`, { method: 'POST', body: JSON.stringify(body) }); await load(); return r || true; }
    catch (e) { let m = String(e.message || e); try { m = JSON.parse(m).error || m; } catch { /* plain */ } setErr(m); return false; }
    finally { setBusy(false); }
  }
  const act = async (action, b, extra = {}) => {
    const r = await call('/battles', { action, battleId: b.id, ...extra });
    if (r && r.finished && r.winner === me && r.prize) { autoShown.current.add(b.id); setReveal({ b: { ...b, status: 'done', winner: r.winner, prize: r.prize }, crack: true }); }
  };

  // The overlay stays up even if the battle it belongs to leaves this panel mid-animation.
  const overlay = reveal && <VaultReveal prize={reveal.b.prize} winner={reveal.b.winner} battleTitle={reveal.b.title} canCrack={!reveal.crack || reveal.b.winner === me || (!!myDiscordId && reveal.b.winnerDiscordId === myDiscordId) || admin}
    onCrack={reveal.crack ? () => call('/battles', { action: 'reveal', battleId: reveal.b.id }) : undefined} onClose={() => setReveal(null)} />;
  if (!data) return overlay || null;
  const vault = data.vault;
  const avail = vault.filter(v => v.status === 'available');
  const live = data.battles.filter(b => b.status !== 'done' || (b.prize && !b.revealed));
  const past = data.battles.filter(b => !live.includes(b));
  if (!admin && live.length === 0 && past.length === 0) return overlay || null; // nothing to show players until the host turns one on

  return (
    <section className="frame p-5 sm:p-6 flex flex-col gap-4 border border-primary/30">
      {overlay}
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-2xl font-bold">Slab Battle</h2>
        <Link to="/vault" className="badge border-primary/50 text-primary bg-primary/10">{avail.length} slabs in the vault</Link>
        <div className="flex-1 h-px bg-gradient-to-r from-primary/50 to-transparent" />
        {admin && <button className="btn btn-sm btn-warning" disabled={busy} onClick={() => call('/battles', { action: 'create', title: 'Slab battle', when: stamp(), maxPlayers: 4 })}>Start one here</button>}
      </div>
      <p className="text-sm opacity-70 -mt-2">{admin ? 'Battles start in Discord with /battle start (players locked in). You declare the winner here or with /battle winner, and only the winner can reveal the slab.' : 'Battles start in Discord. When one ends, Tluv declares the winner and only the winner can reveal the slab.'}</p>
      {err && <div role="alert" className="alert alert-error py-2"><span>{err}</span><button className="btn btn-xs btn-ghost" onClick={() => setErr('')}>Dismiss</button></div>}
      {!user && <div className="flex flex-wrap gap-3 items-center justify-between rounded-box bg-base-100/50 px-4 py-3"><span>Sign in with Discord to sign up and vote.</span><Link to="/signin" className="btn btn-warning btn-sm">Sign in</Link></div>}
      {user && !me && !admin && <div className="rounded-box bg-base-100/50 px-4 py-3 text-sm"><b>Your account is not linked to a player yet.</b> Tluv links it in the Cash Shop.</div>}

      {showVault && (
        <div className="flex flex-col gap-3 rounded-box bg-base-100/40 p-4">
          {avail.length === 0 ? <div className="opacity-60 text-sm">The vault is empty right now.</div> : (
            <div className="grid gap-4 grid-cols-3 sm:grid-cols-4 md:grid-cols-6">
              {avail.map(v => (
                <div key={v.id} className="flex flex-col gap-1">
                  <div className="slab-case p-1.5"><div className="slab-thumb" style={{ backgroundImage: `url(${v.image})` }} role="img" aria-label={v.name} /></div>
                  <div className="text-xs leading-tight"><b>{v.name.split(' // ')[0]}</b><div className="opacity-60">{v.set} #{v.number}{v.finish ? ' · ' + v.finish : ''}</div></div>
                  {admin && <button className="btn btn-xs btn-ghost" disabled={busy} onClick={() => { if (window.confirm(`Remove ${v.name} from the vault?`)) call('/vault', { action: 'remove', id: v.id }); }}>Remove</button>}
                </div>))}
            </div>)}
          {admin && <div className="border-t border-base-300 pt-3"><AddSlab busy={busy} onAdd={(f) => call('/vault', { action: 'add', ...f })} /></div>}
        </div>
      )}

      {live.length === 0 && admin && <div className="opacity-60 text-sm">No slab battle running.</div>}
      <div className="grid gap-4 lg:grid-cols-2">
        {live.map(b => <Battle key={b.id} b={b} vault={data.vault} me={me} myDiscordId={myDiscordId} admin={admin} busy={busy} act={act} suggest={suggest} onReveal={(x, crack) => setReveal({ b: x, crack })} />)}
      </div>
      {past.length > 0 && (
        <details className="collapse collapse-arrow bg-base-100/40 rounded-box">
          <summary className="collapse-title font-bold min-h-0 py-3">Past battles ({past.length})</summary>
          <div className="collapse-content grid gap-4 lg:grid-cols-2">
            {past.map(b => <Battle key={b.id} b={b} vault={data.vault} me={me} myDiscordId={myDiscordId} admin={admin} busy={busy} act={act} onReveal={(x, crack) => setReveal({ b: x, crack })} />)}
          </div>
        </details>
      )}
    </section>
  );
}
