import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { reducer, newGame, face, kind, info } from './game.js';
import { api } from './api.js';

const BACK = 'https://backs.scryfall.io/large/0/a/0aeebaf5-8c7d-4636-9e82-8c27447861f7.jpg';
const ZONE_LABEL = { library: 'Library', hand: 'Hand', battlefield: 'Battlefield', graveyard: 'Graveyard', exile: 'Exile', command: 'Command zone' };

function Card({ s, id, size = 'md', onClick, onMenu, onHover, draggable = true, dim }) {
  const longPress = useRef(null);
  const c = s.cards[id];
  if (!c) return null;
  const f = face(s, c);
  return (
    <div
      className={`card card-${size}${c.tapped ? ' tapped' : ''}${c.token ? ' token' : ''}${dim ? ' dim' : ''}`}
      draggable={draggable}
      onDragStart={e => { e.dataTransfer.setData('text/card', id); e.dataTransfer.effectAllowed = 'move'; }}
      onClick={e => { e.stopPropagation(); onClick && onClick(id, e); }}
      onContextMenu={e => { e.preventDefault(); e.stopPropagation(); onMenu && onMenu(id, e); }}
      onTouchStart={e => { const t = e.touches[0]; longPress.current = setTimeout(() => onMenu && onMenu(id, { clientX: t.clientX, clientY: t.clientY }), 450); }}
      onTouchEnd={() => clearTimeout(longPress.current)}
      onTouchMove={() => clearTimeout(longPress.current)}
      onMouseEnter={() => onHover && onHover(id)}
      title={f.name}
      data-name={f.name}
    >
      {f.img ? <img src={f.img.normal} alt={f.name} loading="lazy" draggable={false} /> : c.faceDown ? <img src={BACK} alt="Face-down" draggable={false} /> :
        <div className="card-text"><b>{f.name}</b><span>{f.type}</span>{f.data.power != null && <em>{f.data.power}/{f.data.toughness}</em>}</div>}
      {c.counters !== 0 && <span className={`ctr ${c.counters > 0 ? 'plus' : 'minus'}`}>{c.counters > 0 ? '+' : ''}{c.counters}</span>}
      {c.token && <span className="tok">token</span>}
      {c.commander && c.zone === 'command' && s.tax[id] > 0 && <span className="tax">+{s.tax[id]}</span>}
    </div>
  );
}

function Drop({ zone, dispatch, className, children, index }) {
  const [over, setOver] = useState(false);
  return (
    <div className={`${className || ''}${over ? ' over' : ''}`}
      onDragOver={e => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); const id = e.dataTransfer.getData('text/card'); if (id) dispatch({ type: 'move', id, to: zone, pos: 'top', index }); }}>
      {children}
    </div>
  );
}

function Menu({ s, menu, dispatch, close, openZone }) {
  if (!menu) return null;
  const c = s.cards[menu.id];
  if (!c) return null;
  const d = info(s, c);
  const go = (to, pos) => { dispatch({ type: 'move', id: c.uid, to, pos }); close(); };
  const items = [];
  if (c.zone === 'battlefield') {
    items.push([c.tapped ? 'Untap' : 'Tap', () => { dispatch({ type: 'tap', id: c.uid }); close(); }]);
    items.push(['+1/+1 counter', () => dispatch({ type: 'counter', id: c.uid, delta: 1 })]);
    items.push(['−1 counter', () => dispatch({ type: 'counter', id: c.uid, delta: -1 })]);
    items.push(['Copy (token)', () => { dispatch({ type: 'clone', id: c.uid }); close(); }]);
  }
  if (d.faces && d.faces.length > 1) items.push(['Transform / flip', () => { dispatch({ type: 'flip', id: c.uid }); close(); }]);
  if (c.zone === 'battlefield' || c.zone === 'exile') items.push([c.faceDown ? 'Turn face up' : 'Turn face down', () => { dispatch({ type: 'faceDown', id: c.uid }); close(); }]);
  const moves = [['battlefield', 'Battlefield'], ['hand', 'Hand'], ['graveyard', 'Graveyard'], ['exile', 'Exile']];
  for (const [z, l] of moves) if (z !== c.zone) items.push([`To ${l}`, () => go(z)]);
  items.push(['Top of library', () => go('library', 'top')]);
  items.push(['Bottom of library', () => go('library', 'bottom')]);
  if (c.commander && c.zone !== 'command') items.push(['Back to command zone', () => go('command')]);
  const x = Math.min(menu.x, window.innerWidth - 220), y = Math.min(menu.y, window.innerHeight - items.length * 34 - 60);
  return (
    <div className="menu-back" onClick={close} onContextMenu={e => { e.preventDefault(); close(); }}>
      <div className="menu" style={{ left: x, top: Math.max(8, y) }} onClick={e => e.stopPropagation()}>
        <div className="menu-title">{face(s, c).name}{c.counters ? ` (${c.counters > 0 ? '+' : ''}${c.counters})` : ''}</div>
        {items.map(([l, fn]) => <button key={l} onClick={fn}>{l}</button>)}
      </div>
    </div>
  );
}

function ZoneModal({ s, zone, dispatch, close, onHover }) {
  const [q, setQ] = useState('');
  if (!zone) return null;
  const isLib = zone === 'library';
  const ids = s.order[zone].filter(id => !q || face(s, s.cards[id]).name.toLowerCase().includes(q.toLowerCase()));
  const list = isLib ? [...ids].sort((a, b) => face(s, s.cards[a]).name.localeCompare(face(s, s.cards[b]).name)) : ids;
  const act = (id, to, pos) => dispatch({ type: 'move', id, to, pos });
  return (
    <div className="modal-back" onClick={close}>
      <div className="modal wide" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <h3>{isLib ? 'Search your library' : ZONE_LABEL[zone]} <small>{s.order[zone].length} cards</small></h3>
          <input autoFocus placeholder="Filter by name" value={q} onChange={e => setQ(e.target.value)} />
          <button className="btn" onClick={() => { if (isLib) dispatch({ type: 'shuffle' }); close(); }}>{isLib ? 'Shuffle and close' : 'Close'}</button>
        </div>
        <div className="grid-cards">
          {list.map(id => (
            <div key={id} className="pick">
              <Card s={s} id={id} size="sm" draggable={false} onHover={onHover} />
              <div className="pick-btns">
                {zone !== 'hand' && <button onClick={() => act(id, 'hand')}>Hand</button>}
                {zone !== 'battlefield' && <button onClick={() => act(id, 'battlefield')}>Battlefield</button>}
                {zone !== 'graveyard' && <button onClick={() => act(id, 'graveyard')}>Graveyard</button>}
                {zone !== 'exile' && <button onClick={() => act(id, 'exile')}>Exile</button>}
                {!isLib && <button onClick={() => act(id, 'library', 'top')}>Library top</button>}
                {isLib && <button onClick={() => act(id, 'library', 'top')}>To top</button>}
              </div>
            </div>
          ))}
          {!list.length && <p className="muted">Nothing here.</p>}
        </div>
      </div>
    </div>
  );
}

// Scry, surveil or just look: each card goes top, bottom or (surveil) graveyard, top order kept.
function TopModal({ s, look, dispatch, close, onHover }) {
  const [pile, setPile] = useState({});
  const [order, setOrder] = useState([]);
  useEffect(() => { if (look) { const ids = s.order.library.slice(0, look.n); setOrder(ids); setPile(Object.fromEntries(ids.map(i => [i, 'top']))); } }, [look]);
  if (!look) return null;
  const set = (id, p) => setPile({ ...pile, [id]: p });
  const up = i => { if (i <= 0) return; const o = order.slice(); [o[i - 1], o[i]] = [o[i], o[i - 1]]; setOrder(o); };
  const done = () => {
    dispatch({ type: 'arrangeTop', label: look.mode === 'surveil' ? 'Surveil' : 'Scry', top: order.filter(i => pile[i] === 'top'), bottom: order.filter(i => pile[i] === 'bottom'), grave: order.filter(i => pile[i] === 'grave') });
    close();
  };
  return (
    <div className="modal-back" onClick={close}>
      <div className="modal wide" onClick={e => e.stopPropagation()}>
        <div className="modal-head"><h3>{look.mode === 'surveil' ? 'Surveil' : 'Scry'} {look.n} <small>left is the top of the library</small></h3><button className="btn gold" onClick={done}>Done</button></div>
        <div className="grid-cards">
          {order.map((id, i) => (
            <div key={id} className={`pick pile-${pile[id]}`}>
              <Card s={s} id={id} size="sm" draggable={false} onHover={onHover} />
              <div className="pick-btns">
                <button className={pile[id] === 'top' ? 'on' : ''} onClick={() => set(id, 'top')}>Top</button>
                <button className={pile[id] === 'bottom' ? 'on' : ''} onClick={() => set(id, 'bottom')}>Bottom</button>
                {look.mode === 'surveil' && <button className={pile[id] === 'grave' ? 'on' : ''} onClick={() => set(id, 'grave')}>Graveyard</button>}
                {i > 0 && <button onClick={() => up(i)}>◀ Move left</button>}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function BottomModal({ s, dispatch, onHover }) {
  const [pick, setPick] = useState([]);
  if (!s.pendingBottom) return null;
  const toggle = id => setPick(pick.includes(id) ? pick.filter(x => x !== id) : pick.length < s.pendingBottom ? [...pick, id] : pick);
  return (
    <div className="modal-back">
      <div className="modal wide">
        <div className="modal-head"><h3>Mulligan: put {s.pendingBottom} on the bottom <small>{pick.length} picked</small></h3>
          <button className="btn gold" disabled={pick.length !== s.pendingBottom} onClick={() => { dispatch({ type: 'bottomFromHand', ids: pick }); setPick([]); }}>Keep this hand</button></div>
        <div className="grid-cards">
          {s.order.hand.map(id => <div key={id} className={`pick${pick.includes(id) ? ' picked' : ''}`}><Card s={s} id={id} size="sm" draggable={false} onClick={toggle} onHover={onHover} /></div>)}
        </div>
      </div>
    </div>
  );
}

function TokenModal({ open, dispatch, close }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState([]);
  const [n, setN] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [custom, setCustom] = useState({ name: '', pt: '1/1' });
  if (!open) return null;
  const search = async e => { e && e.preventDefault(); setBusy(true); setErr(''); try { setRes(await api.get('/api/tokens?q=' + encodeURIComponent(q))); } catch (x) { setErr(x.message); } setBusy(false); };
  const make = card => { dispatch({ type: 'token', card, n }); close(); };
  return (
    <div className="modal-back" onClick={close}>
      <div className="modal wide" onClick={e => e.stopPropagation()}>
        <div className="modal-head"><h3>Create tokens</h3>
          <label className="inline">How many <input type="number" min="1" max="50" value={n} onChange={e => setN(Math.max(1, +e.target.value || 1))} style={{ width: 70 }} /></label>
          <button className="btn" onClick={close}>Close</button></div>
        <form onSubmit={search} className="row"><input autoFocus placeholder="Search Scryfall tokens: Treasure, Soldier, Saproling…" value={q} onChange={e => setQ(e.target.value)} /><button className="btn gold" disabled={busy}>{busy ? 'Searching…' : 'Search'}</button></form>
        {err && <p className="err">{err}</p>}
        <div className="grid-cards">{res.map((c, i) => <div key={i} className="pick" onClick={() => make(c)}>{c.img ? <img className="tok-img" src={c.img.small} alt={c.name} /> : <b>{c.name}</b>}<small>{c.type_line}</small></div>)}</div>
        <form className="row" onSubmit={e => { e.preventDefault(); if (!custom.name) return; const [p, t] = custom.pt.split('/'); make({ name: custom.name, type_line: 'Token Creature', power: p, toughness: t, token: true }); }}>
          <span className="muted">Or make your own:</span>
          <input placeholder="Name" value={custom.name} onChange={e => setCustom({ ...custom, name: e.target.value })} />
          <input placeholder="P/T" value={custom.pt} onChange={e => setCustom({ ...custom, pt: e.target.value })} style={{ width: 70 }} />
          <button className="btn">Create</button>
        </form>
      </div>
    </div>
  );
}

function Counter({ label, value, onDelta, big }) {
  return (
    <div className={`counter${big ? ' big' : ''}`}>
      <span className="lbl">{label}</span>
      <button onClick={() => onDelta(-1)} aria-label={`${label} down`}>−</button>
      <b>{value}</b>
      <button onClick={() => onDelta(1)} aria-label={`${label} up`}>+</button>
    </div>
  );
}

export default function Playtest({ deckId, onBack }) {
  const [s, dispatch] = useReducer(reducer, null);
  const [deck, setDeck] = useState(null);
  const [err, setErr] = useState('');
  const [menu, setMenu] = useState(null);
  const [zone, setZone] = useState(null);
  const [look, setLook] = useState(null);
  const [tokens, setTokens] = useState(false);
  const [hover, setHover] = useState(null);
  const [opts, setOpts] = useState({ drawOnFirst: false, freeMull: true });

  useEffect(() => {
    if (!deckId) return;
    api.get('/api/decks/' + deckId).then(r => { setDeck(r); dispatch({ type: 'load', state: newGame(r.deck, r.cards, opts) }); }).catch(e => setErr(e.message));
  }, [deckId]);

  const restart = () => deck && dispatch({ type: 'load', state: newGame(deck.deck, deck.cards, opts) });

  useEffect(() => {
    const k = e => {
      if (!s || /input|textarea/i.test(e.target.tagName) || e.ctrlKey && e.key !== 'z' || e.metaKey) return;
      const key = e.key.toLowerCase();
      if (e.ctrlKey && key === 'z') { dispatch({ type: 'undo' }); e.preventDefault(); return; }
      if (key === 'd') dispatch({ type: 'draw' });
      else if (key === 'n') dispatch({ type: 'nextTurn' });
      else if (key === 'u') dispatch({ type: 'untapAll' });
      else if (key === 's') dispatch({ type: 'shuffle' });
      else if (key === 'z') dispatch({ type: 'undo' });
      else if (key === 'escape') { setMenu(null); setZone(null); setLook(null); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [s]);

  const rows = useMemo(() => {
    if (!s) return { creature: [], other: [], land: [] };
    const r = { creature: [], other: [], land: [] };
    for (const id of s.order.battlefield) r[kind(s, s.cards[id])].push(id);
    return r;
  }, [s]);

  if (err) return <div className="panel"><p className="err">{err}</p><button className="btn" onClick={onBack}>Back to decks</button></div>;
  if (!s) return <div className="panel"><p className="muted">Shuffling up…</p></div>;

  const openMenu = (id, e) => setMenu({ id, x: e.clientX, y: e.clientY });
  const clickBattlefield = id => dispatch({ type: 'tap', id });
  const clickHand = id => {
    const t = face(s, s.cards[id]).type;
    dispatch({ type: 'move', id, to: /Instant|Sorcery/.test(t) ? 'graveyard' : 'battlefield' });
  };
  const clickCommand = id => dispatch({ type: 'move', id, to: 'battlefield' });
  const hoverCard = hover && s.cards[hover] ? face(s, s.cards[hover]) : null;
  const top = s.order.library[0];
  const lands = s.order.battlefield.filter(id => kind(s, s.cards[id]) === 'land');
  const untappedLands = lands.filter(id => !s.cards[id].tapped).length;

  const CardRow = ({ ids, label, zoneName }) => (
    <Drop zone={zoneName || 'battlefield'} dispatch={dispatch} className="bf-row">
      <span className="row-lbl">{label}{ids.length ? ` · ${ids.length}` : ''}</span>
      <div className="row-cards">{ids.map(id => <Card key={id} s={s} id={id} onClick={clickBattlefield} onMenu={openMenu} onHover={setHover} />)}</div>
    </Drop>
  );

  return (
    <div className="table-wrap">
      <div className="topbar">
        <button className="btn" onClick={onBack}>← Decks</button>
        <h2>{s.deckName}</h2>
        <div className="stats">
          <span className="pill">Turn <b>{s.turn}</b></span>
          <span className="pill">Lands <b>{untappedLands}/{lands.length}</b> untapped</span>
          <Counter label="Life" value={s.life} onDelta={d => dispatch({ type: 'life', delta: d })} big />
          <Counter label="Poison" value={s.poison} onDelta={d => dispatch({ type: 'poison', delta: d })} />
        </div>
        <div className="actions">
          <button className="btn gold" onClick={() => dispatch({ type: 'nextTurn' })} title="N">Next turn</button>
          <button className="btn" onClick={() => dispatch({ type: 'draw' })} title="D">Draw</button>
          <button className="btn" onClick={() => dispatch({ type: 'untapAll' })} title="U">Untap all</button>
          {s.turn === 0 && <button className="btn" onClick={() => dispatch({ type: 'mulligan' })}>Mulligan</button>}
          <button className="btn" onClick={() => setTokens(true)}>Tokens</button>
          <button className="btn" onClick={() => dispatch({ type: 'undo' })} disabled={!s.history.length} title="Z or Ctrl+Z">Undo</button>
          <button className="btn" onClick={restart}>New game</button>
        </div>
      </div>

      <div className="board">
        <div className="field">
          {CardRow({ ids: rows.creature, label: 'Creatures' })}
          {CardRow({ ids: rows.other, label: 'Artifacts, enchantments, planeswalkers' })}
          {CardRow({ ids: rows.land, label: 'Lands' })}
        </div>

        <aside className="zones">
          <div className="zone" onClick={() => dispatch({ type: 'draw' })}>
            <span className="zl">Library · {s.order.library.length}</span>
            <Drop zone="library" dispatch={dispatch} className="pile">{top ? <img src={BACK} alt="Library" draggable={false} /> : <div className="empty">Empty</div>}</Drop>
            <div className="mini" onClick={e => e.stopPropagation()}>
              <button onClick={() => setZone('library')}>Search</button>
              <button onClick={() => setLook({ n: +prompt('Scry how many?', '2') || 0, mode: 'scry' })}>Scry</button>
              <button onClick={() => setLook({ n: +prompt('Surveil how many?', '2') || 0, mode: 'surveil' })}>Surveil</button>
              <button onClick={() => { const n = +prompt('Mill how many?', '1') || 0; if (n) dispatch({ type: 'mill', n }); }}>Mill</button>
              <button onClick={() => { const n = +prompt('Draw how many?', '2') || 0; if (n) dispatch({ type: 'draw', n }); }}>Draw X</button>
              <button onClick={() => dispatch({ type: 'shuffle' })}>Shuffle</button>
            </div>
          </div>
          {['command', 'graveyard', 'exile'].map(z => {
            const ids = s.order[z];
            const last = ids[ids.length - 1];
            return (
              <div className="zone" key={z}>
                <span className="zl">{ZONE_LABEL[z]} · {ids.length}</span>
                <Drop zone={z} dispatch={dispatch} className={`pile${z === 'command' ? ' cmd' : ''}`}>
                  {z === 'command'
                    ? (ids.length ? ids.map(id => <Card key={id} s={s} id={id} size="sm" onClick={clickCommand} onMenu={openMenu} onHover={setHover} />) : <div className="empty">Empty</div>)
                    : (last ? <div onClick={() => setZone(z)}><Card s={s} id={last} size="sm" onMenu={openMenu} onHover={setHover} onClick={() => setZone(z)} /></div> : <div className="empty">Empty</div>)}
                </Drop>
                {z === 'command' && ids.length > 0 && Object.keys(s.tax).length > 0 && <span className="muted tiny">Commander tax shown on the card</span>}
              </div>
            );
          })}
        </aside>

        <div className="preview">
          {hoverCard && hoverCard.img ? <img src={hoverCard.img.normal} alt={hoverCard.name} /> : <div className="preview-empty">Hover a card to see it large.<br /><br /><b>Click</b> a card in hand to play it.<br /><b>Click</b> a permanent to tap it.<br /><b>Right-click</b> (or long-press) for every other move.<br />Drag cards between zones.<br /><br />Keys: N next turn · D draw · U untap · S shuffle · Z undo</div>}
          <div className="log">{s.log.slice(0, 14).map((l, i) => <div key={i}><span>T{l.t}</span> {l.msg}</div>)}</div>
        </div>
      </div>

      <Drop zone="hand" dispatch={dispatch} className="hand">
        <span className="row-lbl">Hand · {s.order.hand.length}</span>
        <div className="row-cards">{s.order.hand.map(id => <Card key={id} s={s} id={id} size="lg" onClick={clickHand} onMenu={openMenu} onHover={setHover} />)}</div>
      </Drop>

      <div className="opts">
        <label><input type="checkbox" checked={opts.drawOnFirst} onChange={e => setOpts({ ...opts, drawOnFirst: e.target.checked })} /> Draw on turn 1</label>
        <label><input type="checkbox" checked={opts.freeMull} onChange={e => setOpts({ ...opts, freeMull: e.target.checked })} /> First mulligan is free</label>
        <span className="muted tiny">Applies when you start a new game.</span>
      </div>

      <Menu s={s} menu={menu} dispatch={dispatch} close={() => setMenu(null)} />
      <ZoneModal s={s} zone={zone} dispatch={dispatch} close={() => setZone(null)} onHover={setHover} />
      <TopModal s={s} look={look && look.n > 0 ? look : null} dispatch={dispatch} close={() => setLook(null)} onHover={setHover} />
      <BottomModal s={s} dispatch={dispatch} onHover={setHover} />
      <TokenModal open={tokens} dispatch={dispatch} close={() => setTokens(false)} />
    </div>
  );
}
