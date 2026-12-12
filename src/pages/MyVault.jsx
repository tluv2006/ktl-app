import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { parseCollectionCsv, FINISH, errMsg } from '../lib/collection.js';

const CHUNK = 75;
const money = (n) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;

function Importer({ api, onDone }) {
  const [tab, setTab] = useState('import');
  const [rows, setRows] = useState(null); // { source, format, cards }
  const [useTradelist, setUseTradelist] = useState(false);
  const [link, setLink] = useState('');
  const [prog, setProg] = useState(null); // { done, total, missing: [] }
  const [err, setErr] = useState('');
  const [one, setOne] = useState({ name: '', set: '', number: '', finish: 'nonfoil', qty: 1 });

  async function readFile(f) {
    setErr(''); setProg(null);
    if (!f) return;
    if (f.size > 5e6) { setErr('That file is over 5 MB. Export only the cards you want to add.'); return; }
    const p = parseCollectionCsv(await f.text());
    if (!p.cards.length) { setErr('Could not find cards in that file. Use the CSV export from ManaBox or Moxfield (it needs a Name column).'); return; }
    setRows({ source: f.name, ...p });
  }
  async function readLink() {
    setErr(''); setProg(null);
    try { const d = await api('/vault/me', { method: 'POST', body: JSON.stringify({ action: 'parse-moxfield', url: link }) }); setRows({ source: d.name, format: 'Moxfield deck', cards: d.cards }); }
    catch (e) { setErr(errMsg(e)); }
  }
  async function send(cards) {
    setErr('');
    const st = { done: 0, total: cards.length, missing: [], added: 0 };
    setProg({ ...st });
    for (let i = 0; i < cards.length; i += CHUNK) {
      const part = cards.slice(i, i + CHUNK).map(c => ({ ...c, forTrade: useTradelist && !!c.tradelist }));
      try {
        const r = await api('/vault/me', { method: 'POST', body: JSON.stringify({ action: 'bulk', cards: part, announce: i + CHUNK >= cards.length }) });
        st.added += r.added.length; st.missing.push(...r.missing);
      } catch (e) { setErr(`Stopped after ${st.done} of ${st.total}: ${errMsg(e)}`); break; }
      st.done = Math.min(cards.length, i + CHUNK);
      setProg({ ...st });
    }
    onDone();
  }
  const copies = rows ? rows.cards.reduce((a, c) => a + c.qty, 0) : 0;
  const onTradelist = rows ? rows.cards.filter(c => c.tradelist).length : 0;
  return (
    <section className="frame glow-blue p-5 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">Add cards</h2>
        <div role="tablist" className="tabs tabs-box tabs-sm">
          {[['import', 'Import a collection'], ['one', 'One card'], ['discord', 'From Discord']].map(([k, l]) => <button key={k} role="tab" className={'tab ' + (tab === k ? 'tab-active' : '')} onClick={() => setTab(k)}>{l}</button>)}
        </div>
      </div>
      {err && <div role="alert" className="alert alert-error py-2"><span>{err}</span></div>}

      {tab === 'discord' && <div className="flex flex-col gap-2 opacity-90">
        <p>Post cards in the <b>#vaults</b> channel with double brackets: <code className="px-1.5 py-0.5 rounded bg-base-300">[[Sol Ring]]</code>, or <code className="px-1.5 py-0.5 rounded bg-base-300">[[2x Sol Ring]]</code> for more than one. The bot replies with the printings. Pick yours and its finish, and it lands here.</p>
        <p className="text-sm opacity-70">Exact printing: <code className="px-1.5 py-0.5 rounded bg-base-300">[[Forest|EOE|371]]</code>. In any channel, <code>/vault show</code> lists your vault and <code>/vault dm</code> sends you the full list.</p>
      </div>}

      {tab === 'one' && <form className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end" onSubmit={async e => { e.preventDefault(); if (!one.name.trim() && !(one.set && one.number)) return; await send([{ ...one, name: one.name.trim() }]); setOne({ ...one, name: '', number: '' }); }}>
        <label className="flex flex-col gap-1 col-span-2"><span className="label-text text-xs">Card name</span><input className="input input-bordered input-sm w-full" value={one.name} onChange={e => setOne({ ...one, name: e.target.value })} placeholder="Sol Ring" /></label>
        <label className="flex flex-col gap-1"><span className="label-text text-xs">Set code</span><input className="input input-bordered input-sm w-full" value={one.set} onChange={e => setOne({ ...one, set: e.target.value })} placeholder="optional" /></label>
        <label className="flex flex-col gap-1"><span className="label-text text-xs">Number</span><input className="input input-bordered input-sm w-full" value={one.number} onChange={e => setOne({ ...one, number: e.target.value })} placeholder="optional" /></label>
        <label className="flex flex-col gap-1"><span className="label-text text-xs">Finish</span><select className="select select-bordered select-sm w-full" value={one.finish} onChange={e => setOne({ ...one, finish: e.target.value })}>{Object.entries(FINISH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <div className="flex gap-2"><input type="number" min="1" max="999" aria-label="Quantity" className="input input-bordered input-sm w-16" value={one.qty} onChange={e => setOne({ ...one, qty: e.target.value })} /><button className="btn btn-sm btn-warning flex-1">Add</button></div>
      </form>}

      {tab === 'import' && <div className="flex flex-col gap-3">
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="bg-base-300 rounded-box p-4 flex flex-col gap-2 cursor-pointer">
            <span className="font-bold">ManaBox or Moxfield CSV</span>
            <span className="text-xs opacity-70">ManaBox: Collection › Export › CSV. Moxfield: Collection › More › Export CSV.</span>
            <input type="file" accept=".csv,text/csv" className="file-input file-input-bordered file-input-sm w-full" onChange={e => readFile(e.target.files[0])} />
          </label>
          <div className="bg-base-300 rounded-box p-4 flex flex-col gap-2">
            <span className="font-bold">Moxfield deck link</span>
            <span className="text-xs opacity-70">Adds every card in a public deck. Moxfield sometimes blocks this; the CSV always works.</span>
            <div className="join"><input className="input input-bordered input-sm join-item flex-1" placeholder="https://moxfield.com/decks/…" value={link} onChange={e => setLink(e.target.value)} /><button className="btn btn-sm join-item" disabled={!link} onClick={readLink}>Read</button></div>
          </div>
        </div>
        {rows && <div className="bg-base-200 rounded-box p-4 flex flex-col gap-3">
          <div><b>{rows.source}</b> · {rows.format || 'CSV'} · {rows.cards.length} rows, {copies} cards</div>
          <div className="text-sm opacity-70">First rows: {rows.cards.slice(0, 6).map(c => `${c.qty}× ${c.name}${c.set ? ` (${c.set.toUpperCase()}${c.number ? ' #' + c.number : ''})` : ''}${c.finish !== 'nonfoil' ? ' ' + FINISH[c.finish] : ''}`).join(' · ')}{rows.cards.length > 6 ? ' …' : ''}</div>
          {onTradelist > 0 && <label className="label cursor-pointer justify-start gap-2"><input type="checkbox" className="checkbox checkbox-sm" checked={useTradelist} onChange={e => setUseTradelist(e.target.checked)} /><span className="label-text">Put the {onTradelist} cards on my Moxfield tradelist up for trade (everything else starts with trade off)</span></label>}
          <div className="flex gap-2"><button className="btn btn-warning btn-sm" disabled={!!(prog && prog.done < prog.total)} onClick={() => send(rows.cards)}>Add {copies} cards to my vault</button><button className="btn btn-ghost btn-sm" onClick={() => { setRows(null); setProg(null); }}>Clear</button></div>
        </div>}
      </div>}

      {prog && <div className="flex flex-col gap-1">
        <progress className="progress progress-warning w-full" value={prog.done} max={prog.total} />
        <div className="text-sm">{prog.done < prog.total ? `Adding… ${prog.done} of ${prog.total}` : `Done: ${prog.added} printings added or stacked.`}{prog.missing.length > 0 && ` ${prog.missing.length} not found on Scryfall: ${prog.missing.slice(0, 8).join(', ')}${prog.missing.length > 8 ? '…' : ''}`}</div>
      </div>}
    </section>
  );
}

export function CardTile({ c, children, sub }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="slab-thumb" style={{ backgroundImage: `url(${c.image})` }} role="img" aria-label={c.name} />
      <div className="leading-tight">
        <div className="font-display font-bold">{c.qty > 1 && <span className="text-primary">{c.qty}× </span>}{c.name}</div>
        <div className="text-xs opacity-70">{c.set} #{c.number} · {FINISH[c.finish] || c.finish}{c.price ? ` · ~$${c.price}` : ''}</div>
        {sub}
      </div>
      {children}
    </div>
  );
}

export default function MyVault() {
  const { user, cfg, api } = useAuth();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [onlyTrade, setOnlyTrade] = useState(false);
  const [sort, setSort] = useState('name');
  const [show, setShow] = useState(120);
  const [busy, setBusy] = useState('');
  const load = useCallback(async () => {
    if (!cfg || !user) return;
    try { setData(await api('/vault/me')); setErr(''); } catch (e) { setErr(errMsg(e)); }
  }, [cfg, user]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  async function act(body, id) {
    setBusy(id);
    try { const r = await api('/vault/me', { method: 'POST', body: JSON.stringify(body) }); setData(d => ({ ...d, cards: body.action === 'remove' ? d.cards.filter(c => c.id !== body.cardId) : d.cards.map(c => (c.id === r.id ? r : c)) })); }
    catch (e) { setErr(errMsg(e)); }
    finally { setBusy(''); }
  }
  const cards = useMemo(() => {
    const all = data ? data.cards : [];
    const t = q.trim().toLowerCase();
    const f = all.filter(c => (!onlyTrade || c.forTrade) && (!t || c.name.toLowerCase().includes(t) || c.set.toLowerCase() === t));
    const by = { name: (a, b) => a.name.localeCompare(b.name), new: (a, b) => (a.addedAt < b.addedAt ? 1 : -1), value: (a, b) => (b.price || 0) * b.qty - (a.price || 0) * a.qty };
    return f.sort(by[sort]);
  }, [data, q, onlyTrade, sort]);
  const all = data ? data.cards : [];
  const total = all.reduce((a, c) => a + c.qty, 0), value = all.reduce((a, c) => a + (c.price || 0) * c.qty, 0), forTrade = all.filter(c => c.forTrade).length;

  return (
    <>
      <div>
        <h1 className="text-4xl sm:text-5xl">My Vault</h1>
        <p className="mt-3 text-base sm:text-lg opacity-75 max-w-2xl">Your own card collection. Only you can see this page. Cards you mark <b>up for trade</b> show on the <Link className="link" to="/trades">Trades</Link> board with your name, and anyone can ask for them.</p>
      </div>
      {!user && <div className="frame glow-blue p-4 flex flex-wrap gap-3 items-center justify-between"><span>Sign in with Discord to open your vault.</span><Link to="/signin" className="btn btn-warning btn-sm">Sign in</Link></div>}
      {err && <div role="alert" className="alert alert-error"><span>{err}</span><button className="btn btn-xs btn-ghost" onClick={() => setErr('')}>Dismiss</button></div>}
      {user && data && <>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[['Cards', total], ['Printings', all.length], ['Up for trade', forTrade], ['Est. value', money(value)]].map(([k, v]) => <div key={k} className="frame p-4"><div className="text-xs uppercase opacity-60 font-arcade tracking-wider">{k}</div><div className="text-2xl font-bold">{v}</div></div>)}
        </div>
        <Importer api={api} onDone={load} />
        <section className="frame p-5 sm:p-6 flex flex-col gap-4">
          <div className="flex flex-wrap gap-2 items-center">
            <input className="input input-bordered input-sm flex-1 min-w-48" placeholder="Search your vault (name or set code)" value={q} onChange={e => setQ(e.target.value)} />
            <label className="label cursor-pointer gap-2"><input type="checkbox" className="toggle toggle-sm toggle-warning" checked={onlyTrade} onChange={e => setOnlyTrade(e.target.checked)} /><span className="label-text">Only up for trade</span></label>
            <select className="select select-bordered select-sm" value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort"><option value="name">A to Z</option><option value="new">Newest</option><option value="value">Value</option></select>
          </div>
          {all.length === 0 ? <p className="opacity-70">Your vault is empty. Import a collection above, or post <code>[[Card Name]]</code> in #vaults on Discord.</p> : cards.length === 0 ? <p className="opacity-70">No cards match.</p> : null}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-5">
            {cards.slice(0, show).map(c => (
              <CardTile key={c.id} c={c}>
                <label className="label cursor-pointer justify-start gap-2 py-0"><input type="checkbox" className="toggle toggle-sm toggle-success" checked={c.forTrade} disabled={busy === c.id} onChange={e => act({ action: 'update', cardId: c.id, forTrade: e.target.checked }, c.id)} /><span className={'label-text text-sm ' + (c.forTrade ? 'text-success' : '')}>{c.forTrade ? 'Up for trade' : 'Trade off'}</span></label>
                <div className="flex gap-1 items-center">
                  <select className="select select-bordered select-xs w-16" aria-label={`Quantity of ${c.name}`} value={c.qty} disabled={busy === c.id} onChange={e => act({ action: 'update', cardId: c.id, qty: Number(e.target.value) }, c.id)}>{Array.from({ length: Math.max(20, c.qty) }, (_, k) => k + 1).map(n => <option key={n}>{n}</option>)}</select>
                  <button className="btn btn-xs btn-ghost text-error" disabled={busy === c.id} onClick={() => window.confirm(`Remove ${c.name} from your vault?`) && act({ action: 'remove', cardId: c.id }, c.id)}>Remove</button>
                </div>
              </CardTile>
            ))}
          </div>
          {cards.length > show && <button className="btn btn-sm btn-outline self-center" onClick={() => setShow(s => s + 120)}>Show more ({cards.length - show} left)</button>}
        </section>
      </>}
      {user && !data && !err && <div className="flex justify-center p-10"><span className="loading loading-spinner loading-lg" /></div>}
    </>
  );
}
