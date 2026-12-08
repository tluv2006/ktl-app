import { useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import { handOdds } from './game.js';

const pct = x => Math.round(x * 100) + '%';
const GROUPS = [['Creature', /Creature/], ['Planeswalker', /Planeswalker/], ['Instant', /Instant/], ['Sorcery', /Sorcery/], ['Artifact', /Artifact/], ['Enchantment', /Enchantment/], ['Battle', /Battle/], ['Land', /Land/]];
const groupOf = t => (GROUPS.find(([, re]) => re.test(t || '')) || ['Other'])[0];

function Import({ onDone }) {
  const [tab, setTab] = useState('paste');
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [ktl, setKtl] = useState(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => { if (tab === 'ktl' && !ktl) api.get('/api/ktl/decks').then(setKtl).catch(e => setErr(e.message)); }, [tab]);
  const run = async (label, fn) => { setBusy(label); setErr(''); try { onDone(await fn()); setText(''); setUrl(''); setName(''); } catch (e) { setErr(e.message); } setBusy(''); };
  const file = async e => { const f = e.target.files[0]; if (!f) return; setText(await f.text()); if (!name) setName(f.name.replace(/\.(csv|txt)$/i, '')); };
  return (
    <div className="panel">
      <h3>Add a deck</h3>
      <div className="tabs">
        {[['paste', 'Paste list or ManaBox'], ['mox', 'Moxfield link'], ['ktl', 'KTL site decks']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'paste' && <div className="stack">
        <input placeholder="Deck name" value={name} onChange={e => setName(e.target.value)} />
        <textarea rows={9} placeholder={'Paste a list from Moxfield (Export > Copy as plain text), ManaBox (Share > Text) or anywhere else.\n\nCommander\n1 Zurgo, Thunder\'s Decree\n\nDeck\n1 Sol Ring\n...'} value={text} onChange={e => setText(e.target.value)} />
        <div className="row"><label className="btn file">Upload ManaBox CSV or TXT<input type="file" accept=".csv,.txt,text/plain,text/csv" onChange={file} hidden /></label>
          <button className="btn gold" disabled={!!busy || !text.trim()} onClick={() => run('paste', () => api.post('/api/decks/import', { text, name }))}>{busy === 'paste' ? 'Looking up cards…' : 'Import'}</button></div>
      </div>}
      {tab === 'mox' && <div className="stack">
        <input placeholder="https://moxfield.com/decks/…" value={url} onChange={e => setUrl(e.target.value)} />
        <div className="row"><button className="btn gold" disabled={!!busy || !url.trim()} onClick={() => run('mox', () => api.post('/api/decks/import', { url }))}>{busy === 'mox' ? 'Fetching…' : 'Import from Moxfield'}</button>
          <span className="muted tiny">If Moxfield blocks the request, paste the deck's plain-text export instead.</span></div>
      </div>}
      {tab === 'ktl' && <div className="ktl-list">
        {!ktl && !err && <p className="muted">Loading decks from ktl.gridconnectllc.com…</p>}
        {ktl && ktl.map(d => (
          <div key={d.moxId} className="ktl-deck" style={d.art ? { backgroundImage: `linear-gradient(90deg, rgba(10,8,20,.95) 45%, rgba(10,8,20,.55)), url(${d.art})` } : null}>
            <div><b>{d.name}</b><small>{d.commander}{d.player ? ` · ${d.player}` : ''}</small></div>
            <button className="btn" disabled={!!busy} onClick={() => run(d.moxId, () => api.post('/api/ktl/import', { moxId: d.moxId, name: d.name }))}>{busy === d.moxId ? 'Importing…' : 'Import'}</button>
          </div>
        ))}
      </div>}
      {err && <p className="err">{err}</p>}
    </div>
  );
}

function DeckView({ id, onPlay, onDeleted, refresh }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => { setD(null); setMsg(''); api.get('/api/decks/' + id).then(setD).catch(e => setErr(e.message)); }, [id]);
  const odds = useMemo(() => d && handOdds(d.deck, d.cards), [d]);
  if (err) return <div className="panel"><p className="err">{err}</p></div>;
  if (!d) return <div className="panel"><p className="muted">Loading…</p></div>;
  const all = [...d.deck.commanders.map(c => ({ ...c, cmd: true })), ...d.deck.main];
  const groups = {};
  for (const c of d.deck.main) { const info = d.cards[c.name.toLowerCase()]; (groups[groupOf(info && info.type_line)] ||= []).push(c); }
  const setCommander = async (name, on) => {
    const cur = d.deck.commanders.map(c => c.name);
    const next = on ? [...cur, name] : cur.filter(n => n !== name);
    setD(await api.put('/api/decks/' + id, { commanders: next })); refresh();
  };
  const toForge = async () => { try { const r = await api.post('/api/forge/export/' + id); setMsg('Saved for Forge as ' + r.file.split('/').pop()); } catch (e) { setMsg(e.message); } };
  const del = async () => { if (confirm(`Delete ${d.deck.name}?`)) { await api.del('/api/decks/' + id); onDeleted(); } };
  const maxCurve = Math.max(1, ...Object.values(odds.curve));
  return (
    <div className="panel">
      <div className="deck-head">
        <div><h2>{d.deck.name}</h2><p className="muted">{d.deck.commanders.map(c => c.name).join(' + ') || 'No commander picked'} · {all.reduce((n, c) => n + c.qty, 0)} cards</p></div>
        <div className="row">
          <button className="btn gold" onClick={() => onPlay(id)}>Playtest</button>
          <button className="btn" onClick={toForge} title="Writes the deck into Forge's Commander deck folder">Send to Forge</button>
          <button className="btn danger" onClick={del}>Delete</button>
        </div>
      </div>
      {msg && <p className="ok">{msg}</p>}
      {d.warnings.map(w => <p key={w} className="warn">{w}</p>)}
      <div className="odds">
        <div className="stat"><b>{pct(odds.keepable)}</b><span>opening hands with 2 to 4 lands</span></div>
        <div className="stat"><b>{pct(odds.cheapPlay)}</b><span>have a spell costing 2 or less</span></div>
        <div className="stat"><b>{pct(odds.threeLandsByT3)}</b><span>hit 3 lands by turn 3 (on the draw)</span></div>
        <div className="stat"><b>{odds.lands}</b><span>lands in {odds.size} cards</span></div>
        <div className="curve">{[0, 1, 2, 3, 4, 5, 6, 7].map(k => <div key={k} className="bar"><i style={{ height: ((odds.curve[k] || 0) / maxCurve * 100) + '%' }} /><span>{odds.curve[k] || 0}</span><em>{k === 7 ? '7+' : k}</em></div>)}</div>
      </div>
      <p className="muted tiny">Tick a card to make it the commander. Odds come from 4,000 shuffled opening hands.</p>
      <div className="deck-cols">
        {d.deck.commanders.length > 0 && <div className="grp"><h4>Commander</h4>{d.deck.commanders.map(c => <label key={c.name} className="line"><input type="checkbox" checked onChange={() => setCommander(c.name, false)} /> {c.name}</label>)}</div>}
        {Object.entries(groups).map(([g, list]) => (
          <div key={g} className="grp"><h4>{g} · {list.reduce((n, c) => n + c.qty, 0)}</h4>
            {list.map(c => <label key={c.name} className={`line${d.missing.includes(c.name.toLowerCase()) ? ' miss' : ''}`}>{c.qty === 1 && g !== 'Land' ? <input type="checkbox" checked={false} onChange={() => setCommander(c.name, true)} /> : <span className="cb" />} {c.qty > 1 ? c.qty + ' ' : ''}{c.name}</label>)}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function DeckLab({ onPlay, selected, setSelected }) {
  const [decks, setDecks] = useState([]);
  const load = () => api.get('/api/decks').then(setDecks).catch(() => {});
  useEffect(() => { load(); }, []);
  return (
    <div className="lab">
      <div className="side">
        <Import onDone={r => { load(); setSelected(r.deck.id); }} />
        <div className="panel">
          <h3>Your decks · {decks.length}</h3>
          {!decks.length && <p className="muted">No decks yet. Add one above.</p>}
          {decks.map(d => (
            <button key={d.id} className={`deck-item${selected === d.id ? ' on' : ''}`} onClick={() => setSelected(d.id)}>
              <b>{d.name}</b><small>{d.commanders.join(' + ') || 'no commander'} · {d.count}</small>
            </button>
          ))}
        </div>
      </div>
      <div className="main">{selected ? <DeckView key={selected} id={selected} onPlay={onPlay} refresh={load} onDeleted={() => { setSelected(null); load(); }} /> : <div className="panel hero"><h2>Deck Lab</h2><p>Import a deck from Moxfield, ManaBox or the KTL site, then goldfish it here or send it to Forge to play against the AI.</p></div>}</div>
    </div>
  );
}
