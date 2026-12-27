import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth.jsx';

const POD = 'ktl-2026';

// End-of-week votes: top art, top deck to play with, top deck to play against, top player to play.
// One vote per category per player, changeable while voting is open. Results stay hidden until the host reveals them.
export default function Votes() {
  const { user, api, ready } = useAuth();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setData(await api(`/pods/${POD}/votes`)); setErr(''); } catch (e) { setErr(String(e.message || e)); }
  }, [api]);
  useEffect(() => { if (user) load(); }, [user, load]);
  const post = async (b) => {
    setBusy(true);
    try { await api(`/pods/${POD}/votes`, { method: 'POST', body: JSON.stringify(b) }); await load(); }
    catch (e) { setErr(String(e.message || e)); }
    finally { setBusy(false); }
  };

  if (!ready) return null;
  if (!user) return (
    <div className="frame p-8 text-center flex flex-col gap-4 items-center">
      <h1 className="text-4xl">Tournament Votes</h1>
      <p className="opacity-75">Sign in to vote for top art, top decks and the top player to play.</p>
      <Link className="btn btn-primary" to="/signin">Sign in</Link>
    </div>
  );
  if (!data) return <div className="frame p-8">{err || 'Loading votes...'}</div>;

  const deckLabel = (id) => { const d = data.choices.decks.find(x => x.id === id); return d ? `${d.name}${d.player ? ' (' + d.player + ')' : ''}` : id; };
  const label = (cat, choice) => (cat.kind === 'player' ? choice : deckLabel(choice));
  const deckGroups = [...data.choices.players, ''].map(p => [p || 'Other', data.choices.decks.filter(d => (data.choices.players.includes(d.player) ? d.player : '') === p)]).filter(([, list]) => list.length);
  const canVote = data.open && !!data.me.player;
  const closes = new Date(data.closesAt).toLocaleString('en-US', { timeZone: 'America/Anchorage', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });

  return (
    <>
      <div>
        <h1 className="text-4xl sm:text-5xl">Tournament Votes</h1>
        <p className="mt-3 text-base sm:text-lg opacity-75 max-w-2xl">One vote per category. You can change your votes until {closes}. Results are revealed at the ceremony.</p>
        <div className="mt-3 flex flex-wrap gap-2 items-center">
          <span className={'badge badge-lg ' + (data.open ? 'badge-success' : 'badge-warning')}>{data.open ? 'Voting open' : 'Voting closed'}</span>
          <span className="badge badge-lg badge-outline">{data.voters} {data.voters === 1 ? 'player has' : 'players have'} voted</span>
          {data.reveal && <span className="badge badge-lg badge-accent">Results revealed</span>}
        </div>
      </div>
      {err && <div className="alert alert-warning">{err}</div>}
      {!data.me.player && <div className="alert alert-info">Your account isn't linked to a player yet. Ask the host to link it, then you can vote.</div>}

      {data.me.isAdmin && (
        <div className="frame p-4 flex flex-wrap gap-2 items-center">
          <span className="font-bold mr-2">Host controls</span>
          <button className="btn btn-sm" disabled={busy} onClick={() => post({ action: 'state', open: !data.open })}>{data.open ? 'Close voting' : 'Open voting'}</button>
          <button className="btn btn-sm" disabled={busy} onClick={() => post({ action: 'state', reveal: !data.reveal })}>{data.reveal ? 'Hide results' : 'Reveal results'}</button>
        </div>)}

      <div className="grid gap-4 lg:grid-cols-2">
        {data.categories.map(cat => {
          const options = cat.kind === 'player' ? data.choices.players.filter(p => p !== data.me.player).map(p => [p, p]) : data.choices.decks.map(d => [d.id, deckLabel(d.id)]);
          const mine = data.mine[cat.id] || '';
          const results = data.results && data.results[cat.id];
          const pickedDeck = cat.id === 'art' && mine ? data.choices.decks.find(d => d.id === mine) : null;
          return (
            <div key={cat.id} className="frame"><div className="card-body">
              <h2 className="card-title text-primary">{cat.name}</h2>
              <p className="opacity-70 text-sm">{cat.hint}</p>
              <select className="select select-bordered w-full mt-2" disabled={!canVote || busy} value={mine} onChange={e => e.target.value && post({ action: 'vote', category: cat.id, choice: e.target.value })}>
                <option value="">{mine ? 'Change your vote' : 'Pick one'}</option>
                {cat.kind === 'player' ? options.map(([v, l]) => <option key={v} value={v}>{l}</option>) : deckGroups.map(([owner, list]) => (
                  <optgroup key={owner} label={owner}>{list.map(d => <option key={d.id} value={d.id}>{d.name} - {d.commander}</option>)}</optgroup>))}
              </select>
              {mine && <div className="text-sm mt-1">Your vote: <b>{label(cat, mine)}</b></div>}
              {pickedDeck && pickedDeck.art && <img src={pickedDeck.art} alt={pickedDeck.commander} className="rounded-box mt-2 max-h-40 object-cover" />}
              {results && (
                <div className="mt-3">
                  <div className="text-xs uppercase tracking-widest opacity-60 mb-1">{data.reveal ? 'Results' : 'Results (only the host sees these)'}</div>
                  {results.length === 0 ? <div className="opacity-60 text-sm">No votes yet.</div> : results.map((r, i) => (
                    <div key={r.choice} className="flex justify-between px-3 py-1.5 rounded bg-base-100/50 text-sm mb-1">
                      <span>{i === 0 ? '🏆 ' : ''}{label(cat, r.choice)}</span><span className="font-arcade font-bold">{r.votes}</span>
                    </div>))}
                </div>)}
            </div></div>
          );
        })}
      </div>
    </>
  );
}
