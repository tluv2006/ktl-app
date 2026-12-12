import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { FINISH, errMsg } from '../lib/collection.js';
import { CardTile } from './MyVault.jsx';

const offerText = (o) => (o.type === 'card' ? `${o.card.name} (${o.card.set} #${o.card.number}, ${FINISH[o.card.finish] || o.card.finish})` : o.type === 'points' ? `${o.points} league points` : `$${o.cash} cash`);
const BADGE = { requested: 'badge-info', accepted: 'badge-warning', completed: 'badge-success', declined: 'badge-error', cancelled: 'badge-ghost', expired: 'badge-ghost' };
const when = (s) => new Date(s).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function RequestDialog({ card, me, api, onClose, onSent }) {
  const [type, setType] = useState('card');
  const [mine, setMine] = useState(null);
  const [cardId, setCardId] = useState('');
  const [points, setPoints] = useState('');
  const [cash, setCash] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { api('/vault/me').then(d => setMine(d.cards.sort((a, b) => a.name.localeCompare(b.name)))).catch(e => setErr(errMsg(e))); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function send() {
    setBusy(true); setErr('');
    try {
      await api('/trades', { method: 'POST', body: JSON.stringify({ action: 'request', owner: card.owner, cardId: card.id, note, offer: { type, cardId, points, cash } }) });
      onSent();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  }
  const ok = type === 'card' ? !!cardId : type === 'points' ? Number(points) > 0 : Number(cash) > 0;
  return (
    <dialog className="modal modal-open"><div className="modal-box max-w-xl flex flex-col gap-4">
      <h3 className="text-xl font-bold">Ask {card.ownerName || 'the owner'} for {card.name}</h3>
      <div className="flex gap-4">
        <div className="slab-thumb w-28 shrink-0" style={{ backgroundImage: `url(${card.image})` }} />
        <div className="flex flex-col gap-2 flex-1">
          <div className="text-sm opacity-70">{card.setName} ({card.set} #{card.number}) · {FINISH[card.finish]}</div>
          <div className="font-bold">What are you offering?</div>
          <div className="join">{[['card', 'A card'], ['points', 'Points'], ['cash', 'Cash']].map(([k, l]) => <button key={k} className={'btn btn-sm join-item ' + (type === k ? 'btn-warning' : '')} onClick={() => setType(k)}>{l}</button>)}</div>
          {type === 'card' && (mine === null ? <span className="loading loading-dots" /> : mine.length === 0 ? <span className="text-sm opacity-70">Your vault is empty. <Link className="link" to="/my-vault">Add cards</Link> first, or offer points or cash.</span>
            : <select className="select select-bordered select-sm w-full" value={cardId} onChange={e => setCardId(e.target.value)}><option value="">Pick one of your cards…</option>{mine.map(c => <option key={c.id} value={c.id}>{c.name} · {c.set} #{c.number} · {FINISH[c.finish]}{c.qty > 1 ? ` (×${c.qty})` : ''}</option>)}</select>)}
          {type === 'points' && <div className="flex flex-col gap-1"><input type="number" min="1" className="input input-bordered input-sm" placeholder="Points" value={points} onChange={e => setPoints(e.target.value)} /><span className="text-xs opacity-70">{me.player ? `You have ${me.points} points left. They move only when you both mark the trade done.` : 'Your account is not linked to a league player yet, so you have no points. Ask the host.'}</span></div>}
          {type === 'cash' && <div className="flex flex-col gap-1"><label className="input input-bordered input-sm flex items-center gap-1">$<input type="number" min="1" className="grow" placeholder="20" value={cash} onChange={e => setCash(e.target.value)} /></label><span className="text-xs opacity-70">Recorded only. You pay each other directly.</span></div>}
        </div>
      </div>
      <label className="flex flex-col gap-1"><span className="label-text text-sm">Note (optional)</span><textarea className="textarea textarea-bordered w-full" maxLength={300} rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="Happy to meet at the table on Day 2" /></label>
      <p className="text-xs opacity-60">{card.ownerName || 'The owner'} gets a message in #requests and a DM with your name and Discord, and can accept or decline.</p>
      {err && <div role="alert" className="alert alert-error py-2"><span>{err}</span></div>}
      <div className="modal-action mt-0"><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-warning" disabled={!ok || busy} onClick={send}>{busy ? 'Sending…' : 'Send request'}</button></div>
    </div><div className="modal-backdrop" onClick={onClose} /></dialog>
  );
}

function TradeRow({ t, me, act, busy }) {
  const incoming = t.to.id === me.id, other = incoming ? t.from : t.to, iDone = (t.doneBy || []).includes(me.id);
  return (
    <div className="bg-base-300 rounded-box p-3 flex gap-3 items-start">
      <div className="slab-thumb w-16 shrink-0" style={{ backgroundImage: `url(${t.card.image})` }} />
      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2"><span className={'badge badge-sm ' + (BADGE[t.status] || '')}>{t.status}</span><span className="text-xs opacity-60">{incoming ? 'Incoming' : 'You asked'} · {when(t.createdAt)}</span></div>
        <div>{incoming ? <><b>{other.name}</b> wants your <b>{t.card.name}</b></> : <>You asked <b>{other.name}</b> for <b>{t.card.name}</b></>} <span className="opacity-70">({t.card.set} #{t.card.number}, {FINISH[t.card.finish]})</span></div>
        <div className="text-sm">Offer: <b>{offerText(t.offer)}</b>{t.offer.type === 'cash' && <span className="opacity-60"> (settled between you)</span>}</div>
        {t.note && <div className="text-sm opacity-80 italic">“{t.note}”</div>}
        {t.status === 'accepted' && <div className="text-sm text-warning">{iDone ? `You marked it done. Waiting on ${other.name}.` : (t.doneBy || []).length ? `${other.name} marked it done. Your turn once you have swapped.` : 'Meet up and swap, then both press Mark done.'}</div>}
        <div className="flex flex-wrap gap-2 mt-1">
          {t.status === 'requested' && incoming && <><button className="btn btn-xs btn-success" disabled={busy} onClick={() => act('accept', t)}>Accept</button><button className="btn btn-xs btn-error btn-outline" disabled={busy} onClick={() => act('decline', t)}>Decline</button></>}
          {t.status === 'requested' && !incoming && <button className="btn btn-xs btn-outline" disabled={busy} onClick={() => act('cancel', t)}>Cancel request</button>}
          {t.status === 'accepted' && <><button className="btn btn-xs btn-success" disabled={busy || iDone} onClick={() => act('complete', t)}>{iDone ? 'Marked done' : 'Mark done'}</button><button className="btn btn-xs btn-outline" disabled={busy} onClick={() => window.confirm('Cancel this trade?') && act('cancel', t)}>Cancel trade</button></>}
        </div>
      </div>
    </div>
  );
}

export default function Trades() {
  const { user, cfg, api } = useAuth();
  const [data, setData] = useState(null);
  const [tab, setTab] = useState('board');
  const [q, setQ] = useState('');
  const [owner, setOwner] = useState('');
  const [ask, setAsk] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const load = useCallback(async () => {
    if (!cfg || !user) return;
    try { setData(await api('/trades')); setErr(''); } catch (e) { setErr(errMsg(e)); }
  }, [cfg, user]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);
  async function act(action, t) {
    setBusy(true); setErr('');
    try { const r = await api('/trades', { method: 'POST', body: JSON.stringify({ action, id: t.id }) }); setNote(r.status === 'completed' ? `Trade complete: ${t.card.name} moved.` : ''); await load(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  }
  const owners = useMemo(() => data ? [...new Map(data.board.map(c => [c.owner, c.ownerName || 'Player'])).entries()].sort((a, b) => a[1].localeCompare(b[1])) : [], [data]);
  const board = useMemo(() => {
    if (!data) return [];
    const t = q.trim().toLowerCase();
    return data.board.filter(c => (!owner || c.owner === owner) && (!t || c.name.toLowerCase().includes(t)));
  }, [data, q, owner]);
  const mine = data ? data.mine : [];
  const open = mine.filter(t => ['requested', 'accepted'].includes(t.status));
  const waiting = open.filter(t => (t.status === 'requested' && t.to.id === data.me.id) || (t.status === 'accepted' && !(t.doneBy || []).includes(data.me.id))).length;
  const asked = new Set(open.filter(t => t.from.id === (data && data.me.id)).map(t => t.to.id + '/' + t.card.id));

  return (
    <>
      <div>
        <h1 className="text-4xl sm:text-5xl">Trades</h1>
        <p className="mt-3 text-base sm:text-lg opacity-75 max-w-2xl">Cards players have put up for trade. Ask for one with a card from your vault, league points, or cash. The owner gets your request on Discord and can accept or decline.</p>
      </div>
      {!user && <div className="frame glow-blue p-4 flex flex-wrap gap-3 items-center justify-between"><span>Sign in with Discord to see and request trades.</span><Link to="/signin" className="btn btn-warning btn-sm">Sign in</Link></div>}
      {err && <div role="alert" className="alert alert-error"><span>{err}</span><button className="btn btn-xs btn-ghost" onClick={() => setErr('')}>Dismiss</button></div>}
      {note && <div role="status" className="alert alert-success"><span>{note}</span></div>}
      {user && data && <>
        <div role="tablist" className="tabs tabs-box w-fit">
          <button role="tab" className={'tab ' + (tab === 'board' ? 'tab-active' : '')} onClick={() => setTab('board')}>Up for trade ({data.board.length})</button>
          <button role="tab" className={'tab gap-2 ' + (tab === 'mine' ? 'tab-active' : '')} onClick={() => setTab('mine')}>My trades {waiting > 0 && <span className="badge badge-warning badge-sm">{waiting}</span>}</button>
        </div>
        {tab === 'board' && <section className="frame p-5 sm:p-6 flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            <input className="input input-bordered input-sm flex-1 min-w-48" placeholder="Search cards" value={q} onChange={e => setQ(e.target.value)} />
            <select className="select select-bordered select-sm" value={owner} onChange={e => setOwner(e.target.value)} aria-label="Player"><option value="">All players</option>{owners.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>
          </div>
          {board.length === 0 && <p className="opacity-70">{data.board.length ? 'No cards match.' : <>Nothing is up for trade yet. Put your own cards up from <Link className="link" to="/my-vault">My Vault</Link>.</>}</p>}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-5">
            {board.slice(0, 200).map(c => {
              const own = c.owner === data.me.id, pending = asked.has(c.owner + '/' + c.id);
              return <CardTile key={c.owner + c.id} c={c} sub={<div className="text-xs mt-0.5"><span className="opacity-60">Owner: </span><b>{own ? 'You' : c.ownerName || 'Player'}</b></div>}>
                {own ? <Link className="btn btn-xs btn-ghost" to="/my-vault">Yours</Link> : <button className="btn btn-xs btn-warning" disabled={pending} onClick={() => setAsk(c)}>{pending ? 'Requested' : 'Request trade'}</button>}
              </CardTile>;
            })}
          </div>
        </section>}
        {tab === 'mine' && <section className="frame p-5 sm:p-6 flex flex-col gap-3">
          {mine.length === 0 && <p className="opacity-70">No trades yet.</p>}
          {mine.map(t => <TradeRow key={t.id} t={t} me={data.me} act={act} busy={busy} />)}
        </section>}
      </>}
      {user && !data && !err && <div className="flex justify-center p-10"><span className="loading loading-spinner loading-lg" /></div>}
      {ask && <RequestDialog card={ask} me={data.me} api={api} onClose={() => setAsk(null)} onSent={() => { setAsk(null); setNote(`Request sent to ${ask.ownerName || 'the owner'}. They get it on Discord.`); setTab('mine'); load(); }} />}
    </>
  );
}
