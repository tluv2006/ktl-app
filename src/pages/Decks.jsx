import { useState } from 'react';
import { players } from '../data/index.js';
import { cardFor } from '../data/cards.js';
import { useDecks } from '../data/useDecks.js';
import { useAuth } from '../auth.jsx';

const COLOR_NAME = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };
const POD = 'ktl-2026';

export function Pips({ ci }) {
  const list = ci ? ci.split('') : ['C'];
  return (
    <span className="flex gap-0.5 shrink-0" aria-label={ci ? list.map(c => COLOR_NAME[c]).join(', ') : 'Colorless'}>
      {list.map(c => <span key={c} className={`pip pip-${c}`} title={COLOR_NAME[c] || 'Colorless'} />)}
    </span>
  );
}

// ci/art/artist come with decks found in the Discord forum; the hand-entered decks look them up.
export function DeckCard({ commander, name, link, owner, ci, art, artist, isNew, fromDiscord, children }) {
  const c = cardFor(commander) || {};
  const pips = ci !== undefined && ci !== null && (art || ci) ? ci : c.ci;
  const pic = art || c.art;
  const by = artist || c.artist;
  const short = commander.split(' // ')[0];
  return (
    <article className="mtg">
      {isNew && <span className="tile-tag" style={{ '--tc': '#ff5a2e', left: 'auto', right: 10, top: -8 }}>New</span>}
      <div className="mtg-inner">
        <div className="mtg-title"><b title={commander}>{short}</b><Pips ci={pips || ''} /></div>
        <div className="mtg-art" style={pic ? { backgroundImage: `url(${pic})` } : undefined} role="img" aria-label={`Art for ${short}`} />
        <div className="mtg-type">Legendary Commander · {owner}</div>
        <div className="mtg-box">
          <div className="font-display font-bold text-[.95rem] leading-tight">{name}</div>
          <div className="flex items-center justify-between gap-2 mt-auto">
            <span className="text-[11px] uppercase tracking-wider font-arcade opacity-70">{fromDiscord ? 'From Discord' : 'Bracket: not scored'}</span>
            {link ? <a className="btn btn-xs btn-warning" href={'https://moxfield.com/decks/' + link} target="_blank" rel="noreferrer">Moxfield</a>
              : <span className="text-[11px] opacity-60">no link</span>}
          </div>
          {children}
        </div>
        <div className="mtg-foot"><span>KTL · 2026</span><span className="truncate ml-2">{by ? `Illus. ${by}` : ''}</span></div>
      </div>
    </article>
  );
}

function ago(iso) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

// Admin-only: move a forum deck to a player, or hide it from the site.
function DeckAdmin({ d, busy, onSave }) {
  return (
    <div className="flex flex-wrap gap-1 items-center pt-1 border-t border-black/10">
      <select className="select select-xs bg-white/70 text-black flex-1 min-w-0" value={d.player || ''} disabled={busy} onChange={e => onSave({ player: e.target.value })} aria-label={'Owner of ' + d.name}>
        <option value="">Unassigned</option>{players.map(p => <option key={p}>{p}</option>)}
      </select>
      <button className="btn btn-xs btn-outline text-black border-black/30" disabled={busy} onClick={() => onSave({ hidden: !d.hidden })}>{d.hidden ? 'Show' : 'Hide'}</button>
    </div>
  );
}

export default function Decks() {
  const [who, setWho] = useState('All');
  const { user, api } = useAuth();
  const admin = !!(user && user.isAdmin);
  const { byPlayer, unassigned, hidden, lastCheck, refresh } = useDecks();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const names = who === 'All' ? players : [who];

  async function save(d, body) {
    setBusy(true);
    try { await api(`/pods/${POD}/decks/${encodeURIComponent(d.link)}`, { method: 'PUT', body: JSON.stringify(body) }); refresh(); }
    catch (e) { setMsg(String(e.message || e)); } finally { setBusy(false); }
  }
  async function checkNow() {
    setBusy(true); setMsg('');
    try { await api(`/pods/${POD}/decks/sync`, { method: 'POST', body: '{}' }); setMsg('Checking the Discord decks forum now. New decks show up in about a minute.'); setTimeout(refresh, 60000); }
    catch (e) { let m = String(e.message || e); try { m = JSON.parse(m).error || m; } catch { /* plain */ } setMsg(m); } finally { setBusy(false); }
  }
  const card = (d) => <DeckCard key={d.link || d.commander + d.name} {...d}>{admin && d.fromDiscord && <DeckAdmin d={d} busy={busy} onSave={b => save(d, b)} />}</DeckCard>;

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl sm:text-5xl">Decks</h1>
          <p className="mt-3 text-base sm:text-lg opacity-75 max-w-2xl">Every player's decks. New decks posted in the Discord decks forum show up here on their own, checked every hour.</p>
        </div>
        <div className="flex flex-col items-end gap-2">
          {lastCheck && <span className="text-xs font-arcade uppercase tracking-wider opacity-60">Discord checked {ago(lastCheck.finished)}</span>}
          {admin && <button className="btn btn-sm btn-outline" disabled={busy} onClick={checkNow}>Check Discord now</button>}
        </div>
      </div>
      {msg && <div role="status" className="alert"><span>{msg}</span><button className="btn btn-xs btn-ghost" onClick={() => setMsg('')}>Dismiss</button></div>}
      {admin && lastCheck && lastCheck.errors && lastCheck.errors.length > 0 && <div role="alert" className="alert alert-warning"><span>Last Discord check had problems: {lastCheck.errors.slice(0, 3).join(' · ')}</span></div>}
      <div className="flex flex-wrap gap-2">
        {['All', ...players].map(n => <button key={n} className={'btn btn-sm sm:btn-md ' + (who === n ? 'btn-warning' : 'btn-outline')} onClick={() => setWho(n)}>{n}</button>)}
      </div>
      {names.map(n => (
        <section key={n} className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <h2 className="text-2xl sm:text-3xl font-bold">{n}</h2>
            <span className="badge border-primary/50 text-primary bg-primary/10">{byPlayer[n].length} decks</span>
            {byPlayer[n].some(d => d.isNew) && <span className="badge badge-accent">{byPlayer[n].filter(d => d.isNew).length} new</span>}
            <div className="flex-1 h-px bg-gradient-to-r from-primary/50 to-transparent" />
          </div>
          <div className="grid gap-5 grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{byPlayer[n].map(card)}</div>
        </section>
      ))}
      {who === 'All' && unassigned.length > 0 && (
        <section className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <h2 className="text-2xl sm:text-3xl font-bold">New from Discord</h2>
            <span className="badge border-secondary/50 text-secondary bg-secondary/10">{unassigned.length}</span>
            <div className="flex-1 h-px bg-gradient-to-r from-secondary/50 to-transparent" />
          </div>
          <p className="opacity-70 text-sm -mt-2">Posted by someone whose Discord account isn't linked to a player yet. {admin ? 'Pick an owner on the card, or link their account in the Cash Shop.' : 'Tluv will sort these out.'}</p>
          <div className="grid gap-5 grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{unassigned.map(card)}</div>
        </section>
      )}
      {admin && hidden.length > 0 && (
        <details className="collapse collapse-arrow frame">
          <summary className="collapse-title font-bold">Hidden decks ({hidden.length})</summary>
          <div className="collapse-content grid gap-5 grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{hidden.map(card)}</div>
        </details>
      )}
    </>
  );
}
