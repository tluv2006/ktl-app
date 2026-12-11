import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';

const COLORS = ['#f4c34d', '#4ee6d0', '#ff5fa2', '#8fa8ff', '#61e48a', '#ff9b54'];
const pct = x => Math.round(x * 100) + '%';
// Clicking any card opens its Oracle text and official rulings.
const PickCard = createContext(null);
const HOW = { exiled: ['Exiled', 'exile'], destroyed: ['Destroyed', 'kill'], bounced: ['Bounced', 'bounce'], 'died in combat': ['Killed', 'kill'], 'killed by damage': ['Killed', 'kill'], died: ['Dies', 'kill'], 'put into library': ['Tucked', 'bounce'] };

function useImages(images) {
  return name => (name && images && images[name]) || null;
}

function Thumb({ name, img, size = 'sm', glow, onHover, dim, label, tapped, pt, mark, kw }) {
  const c = img(name);
  const pick = useContext(PickCard);
  return (
    <div className={`rthumb rthumb-${size}${glow ? ' glow' : ''}${dim ? ' dim' : ''}${tapped ? ' tapped' : ''}${pick ? ' pickable' : ''}`} onMouseEnter={() => onHover && onHover(name)} onClick={pick ? ev => { ev.stopPropagation(); pick(name); } : undefined}
      title={name + (tapped ? ' (tapped)' : '') + (kw && kw.length ? ` · ${kw.join(', ')}` : '') + (pick ? ' · click for rulings' : '')}>
      {c && c.img ? <img src={c.img} alt={name} loading="lazy" /> : <div className="rthumb-text">{name}</div>}
      {label && <span className="rlabel">{label}</span>}
      {pt && <span className="rpt">{pt}</span>}
      {mark && <span className="rmark">{mark}</span>}
      {kw && kw.length > 0 && size !== 'xs' && <span className="rkw">{kw.map(k => k.replace("Can't be blocked", 'Unblockable')).join(' · ')}</span>}
    </div>
  );
}

// Small SVG line chart: one line per player across turns, a marker on the selected turn.
function LineChart({ series, at, title, max: forceMax, bars }) {
  const W = 520, H = 150, pad = 26;
  const n = Math.max(...series.map(s => s.values.length), 1);
  const all = series.flatMap(s => s.values);
  const max = forceMax || Math.max(1, ...all), min = Math.min(0, ...all);
  const x = i => pad + (i / Math.max(1, n - 1)) * (W - pad * 2);
  const y = v => H - pad - ((v - min) / (max - min || 1)) * (H - pad * 2);
  return (
    <div className="chart">
      <div className="chart-title">{title}</div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <line x1={pad} x2={W - pad} y1={y(0)} y2={y(0)} className="axis" />
        <text x={4} y={y(max) + 4} className="tick">{max}</text>
        <text x={4} y={y(min) + 4} className="tick">{min}</text>
        {at != null && <line x1={x(at)} x2={x(at)} y1={pad / 2} y2={H - pad / 2} className="cursor" />}
        {series.map((s, k) => bars
          ? s.values.map((v, i) => v ? <rect key={k + '-' + i} x={x(i) - 4 + k * 4} y={y(v)} width={4} height={Math.max(1, y(0) - y(v))} fill={s.color} opacity={i === at ? 1 : 0.55} /> : null)
          : <g key={k}><polyline fill="none" stroke={s.color} strokeWidth="2.5" points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />
              {at != null && s.values[at] != null && <circle cx={x(at)} cy={y(s.values[at])} r="4" fill={s.color} />}</g>)}
      </svg>
      <div className="legend">{series.map(s => <span key={s.name}><i style={{ background: s.color }} />{s.name}{at != null && s.values[at] != null ? `: ${s.values[at]}` : ''}</span>)}</div>
    </div>
  );
}

function EventRow({ e, players, img, onHover }) {
  const pick = useContext(PickCard);
  const who = e.p >= 0 && players[e.p] ? players[e.p] : null;
  const pname = i => (i >= 0 && players[i] ? <b style={{ color: COLORS[i % COLORS.length] }}>{players[i].name}</b> : null);
  const col = who ? COLORS[e.p % COLORS.length] : 'var(--muted)';
  const tag = (t, cls) => <span className={`etag ${cls || ''}`}>{t}</span>;
  let body;
  switch (e.type) {
    case 'land': body = <>{tag('Land', 'land')}<Thumb name={e.card} img={img} size="xs" onHover={onHover} /> plays <b>{e.card}</b></>; break;
    case 'cast': body = <>{tag(e.commander ? 'Commander' : 'Cast', e.commander ? 'cmd' : 'cast')}<Thumb name={e.card} img={img} size="xs" onHover={onHover} /> casts <b>{e.card}</b></>; break;
    case 'activate': body = <>{tag('Ability', 'act')} activates <b>{e.card}</b></>; break;
    case 'trigger': body = <>{tag('Trigger', 'trig')} <b>{e.card}</b> triggers</>; break;
    case 'mana': body = <>{tag('Ramp', 'mana')} <b>{e.card}</b> adds {e.n} mana</>; break;
    case 'attack': body = <>{tag('Attack', 'atk')} {e.cards.map((c, k) => <span key={c + k} className="atkr">{k > 0 ? ', ' : ''}{c}{(e.commanders || []).includes(c) && <i className="kwb cmd">cmdr</i>}{(e.unblockable || []).includes(c) && <i className="kwb unb">can't be blocked</i>}{((e.kw || {})[c] || []).filter(k => k !== "Can't be blocked").map(k => <i key={k} className={`kwb${/infect|toxic|poison/i.test(k) ? ' psn' : ''}`}>{k}</i>)}</span>)} → <b>{e.target}</b></>; break;
    case 'block': body = e.cards ? <>{tag('Block', 'blk')} <b>{e.cards.join(', ')}</b> blocks <b>{e.target}</b></> : <>{tag('Block', 'blk')} {e.text}</>; break;
    case 'counter': body = <>{tag('Countered', 'ctr')}<Thumb name={e.card} img={img} size="xs" onHover={onHover} /> <b>{e.card}</b> counters {pname(e.victim)}{e.victim >= 0 ? "'s " : ''}<b>{e.target}</b></>; break;
    case 'removal': { const [lbl, cls] = HOW[e.how] || ['Removed', 'kill']; body = <>{tag(lbl, cls)} {pname(e.victim)}'s <b>{e.card}</b>{e.token ? ' (token)' : ''} {e.how === 'died in combat' ? 'died fighting' : e.how === 'died' ? 'died to' : 'by'} {e.by ? <b>{e.by}</b> : 'an effect'}</>; break; }
    case 'poison': body = <>{tag('Poison', 'psn')} {pname(e.target)} gets <b className="num">{e.n}</b> poison <span className="muted">({e.total}/10)</span>{e.card ? <> from <b>{e.card}</b></> : e.combat ? ' in combat' : ''}</>; break;
    case 'damage': body = <>{tag(e.self ? 'Self' : e.combat ? 'Combat' : 'Damage', 'dmg')} <b>{e.card}</b> deals <b className="num">{e.n}</b> to {e.target}</>; break;
    case 'life': body = <>{tag('Life', e.to < e.from ? 'down' : 'up')} {e.from} → <b className="num">{e.to}</b></>; break;
    case 'leaves': body = <>{tag(e.to === 'Graveyard' ? 'Dies' : e.to, 'leaves')} {e.card}</>; break;
    case 'discard': body = <>{tag('Discard', 'leaves')} {e.card}</>; break;
    case 'note': body = <>{tag('Effect', 'note')} <span className="muted">{e.text}</span></>; break;
    default: return null;
  }
  const focus = e.type === 'removal' || e.type === 'counter' ? (e.by || e.card) : e.card || (e.cards && e.cards[0]);
  return <div className={`erow${pick && focus ? ' pickable' : ''}${['counter', 'removal', 'poison', 'block'].includes(e.type) ? ' hot' : ''}`} onMouseEnter={() => focus && onHover(focus)} onClick={() => pick && focus && pick(focus)}><span className="who" style={{ color: col }}>{who ? who.name : ''}</span><span className="what">{body}</span></div>;
}

const rulesCache = {};
const getRules = url => (rulesCache[url] ||= api.get(url).catch(e => { delete rulesCache[url]; throw e; }));

function RuleText({ term }) {
  const [r, setR] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { setR(null); setErr(''); getRules(`/api/rules/term?term=${encodeURIComponent(term)}`).then(setR).catch(e => setErr(e.message)); }, [term]);
  if (err) return <p className="err tiny">{err}</p>;
  if (!r) return <p className="muted tiny">Looking up the rule…</p>;
  return <div className="ruletext">{r.glossary && <p className="tiny">{r.glossary}</p>}{r.text ? <pre>{r.text}</pre> : !r.glossary && <p className="muted tiny">No rule text found for this term.</p>}{r.rule && <small>Comprehensive Rules {r.rule}</small>}</div>;
}

// Side drawer: the card's Oracle text, the rules terms on it, and every official ruling (from the mtg-mcp server).
function RulesDrawer({ focus, img, onClose }) {
  const [c, setC] = useState(null);
  const [err, setErr] = useState('');
  const [term, setTerm] = useState(focus.term || null);
  useEffect(() => {
    setC(null); setErr(''); setTerm(focus.term || null);
    if (focus.card) getRules(`/api/rules/card?name=${encodeURIComponent(focus.card)}`).then(setC).catch(e => setErr(e.message));
  }, [focus]);
  const pic = focus.card && img(focus.card);
  return (
    <aside className="rules-drawer" onClick={e => e.stopPropagation()}>
      <div className="deck-head"><h3>{focus.card || focus.term}</h3><button className="btn" onClick={onClose} title="Close (Esc)">✕</button></div>
      {focus.card && <>
        {pic && pic.img && <img className="rd-img" src={pic.img} alt={focus.card} />}
        {err && <p className="err tiny">{err}</p>}
        {!c && !err && <p className="muted tiny">Looking up rulings…</p>}
        {c && <>
          {c.type && <p className="muted tiny">{c.type}</p>}
          {c.oracle && <p className="oracle">{c.oracle}</p>}
          {c.terms.length > 0 && <div className="chips rd-terms">{c.terms.map(t => <button key={t} className={term === t ? 'on' : ''} onClick={() => setTerm(term === t ? null : t)}>{t}</button>)}</div>}
          {term && <RuleText term={term} />}
          <h4>Official rulings ({c.rulings.length})</h4>
          {c.rulings.length ? c.rulings.map((r, k) => <div key={k} className="ruling"><small>{r.date} · {r.source === 'wotc' ? 'Wizards of the Coast' : r.source}</small>{r.text}</div>) : <p className="muted tiny">No official rulings for this card.</p>}
          {c.note && <p className="warn tiny">{c.note}</p>}
          {c.error && <p className="err tiny">Rulings could not be loaded: {c.error}</p>}
        </>}
      </>}
      {!focus.card && term && <RuleText term={term} />}
      <p className="muted tiny rd-foot">Forge applies all of these rules during the game. Rules text and rulings come from the mtg-mcp server on the homelab.</p>
    </aside>
  );
}

function RunSummary({ run, img, onHover }) {
  const [open, setOpen] = useState(true);
  const s = run.summary;
  const rows = [
    ['Wins', d => `${d.wins} / ${s.games}`],
    ['Kept hand (avg cards)', d => d.avgKeptHand],
    ['Lands by round 3', d => d.landsByRound3],
    ['Lands by round 5', d => d.landsByRound5],
    ['Mana sources by round 5', d => d.sourcesByRound5],
    ['Most mana in one turn (avg)', d => d.avgMaxMana],
    ['First spell (round)', d => d.firstSpellRound],
    ['Commander casts per game', d => d.commanderCasts],
    ['Spells per game', d => d.spells],
    ['Damage to opponents per game', d => d.damageToPlayers],
    ['Counterspells per game', d => d.counters],
    ['Removal per game (opponents\' permanents)', d => d.removal],
    ['Blocks per game', d => d.blocks],
    ['Poison given per game', d => d.poisonGiven],
    ['Won by', d => d.winsBy && Object.keys(d.winsBy).length ? Object.entries(d.winsBy).map(([k, n]) => `${k} ${n}`).join(', ') : null],
    ['Combos assembled', d => d.combosAssembled]
  ];
  return (
    <div className="panel">
      <div className="deck-head"><h3>Run summary · {s.games} games</h3><button className="btn" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'}</button></div>
      {open && <>
        <table className="tbl cmp"><thead><tr><th></th>{run.decks.map((d, i) => <th key={i} style={{ color: COLORS[i] }}>{d.name}<small>{d.commander}</small>{d.profile && <small>AI: {d.profile}</small>}</th>)}</tr></thead>
          <tbody>{rows.map(([l, f]) => <tr key={l}><td>{l}</td>{s.decks.map((d, i) => <td key={i}><b>{f(d) ?? '–'}</b></td>)}</tr>)}</tbody></table>
        <div className="two">
          {s.decks.map((d, i) => (
            <div key={i} className="box">
              <h4 style={{ color: COLORS[i] }}>{run.decks[i].name}</h4>
              <div className="muted tiny">Cast most often (games cast in · in wins)</div>
              <div className="cardlist">{d.mostCast.map(c => <div key={c.card} className="cl" onMouseEnter={() => onHover(c.card)}><Thumb name={c.card} img={img} size="xs" /><span>{c.card}</span><em>{c.games} · {c.inWins}W</em></div>)}</div>
              <div className="muted tiny" style={{ marginTop: 10 }}>Biggest damage sources (all games)</div>
              <div className="cardlist">{d.topDamage.map(c => <div key={c.card} className="cl" onMouseEnter={() => onHover(c.card)}><Thumb name={c.card} img={img} size="xs" /><span>{c.card}</span><em>{c.n} dmg</em></div>)}</div>
              <div className="muted tiny" style={{ marginTop: 10 }}>Combos in the deck (Commander Spellbook)</div>
              {run.decks[i].combos.length ? run.decks[i].combos.slice(0, 6).map(c => <a key={c.id} className="combo-line" href={c.url} target="_blank" rel="noreferrer">{c.uses.join(' + ')} <small>{c.produces.slice(0, 2).join(', ')}</small></a>) : <p className="muted tiny">No complete combos found in this list.</p>}
              {run.decks[i].almost.length > 0 && <details><summary className="muted tiny">One card away ({run.decks[i].almost.length})</summary>{run.decks[i].almost.slice(0, 8).map(c => <a key={c.id} className="combo-line" href={c.url} target="_blank" rel="noreferrer">{c.uses.join(' + ')} <small>{c.produces.slice(0, 2).join(', ')}</small></a>)}</details>}
            </div>
          ))}
        </div>
        {run.comboError && <p className="warn tiny">Commander Spellbook couldn't be reached: {run.comboError}</p>}
        {run.profileNote && <p className="warn tiny">{run.profileNote}</p>}
      </>}
    </div>
  );
}

export default function Replay({ runId, gameNo, go }) {
  const [run, setRun] = useState(null);
  const [g, setG] = useState(null);
  const [err, setErr] = useState('');
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1600);
  const [hover, setHover] = useState(null);
  const [showLog, setShowLog] = useState(false);
  const [focus, setFocus] = useState(null); // { card } or { term } shown in the rulings drawer
  const [exp, setExp] = useState(null); // { progress } while rendering, { error } if it failed
  const timer = useRef(null);
  const expAbort = useRef(null);
  useEffect(() => { setExp(null); return () => expAbort.current && expAbort.current.abort(); }, [runId, gameNo]);

  useEffect(() => { api.get(`/api/forge/sims/${runId}/games`).then(setRun).catch(e => setErr(e.message)); }, [runId]);
  useEffect(() => { setG(null); setAt(0); setPlaying(false); api.get(`/api/forge/sims/${runId}/games/${gameNo}`).then(setG).catch(e => setErr(e.message)); }, [runId, gameNo]);
  useEffect(() => {
    clearTimeout(timer.current);
    if (playing && g) {
      if (at >= g.turns.length - 1) { setPlaying(false); return; }
      timer.current = setTimeout(() => setAt(a => a + 1), speed);
    }
    return () => clearTimeout(timer.current);
  }, [playing, at, g, speed]);
  useEffect(() => {
    const k = e => { if (e.key === 'Escape') setFocus(null); if (!g || /input|textarea/i.test(e.target.tagName)) return; if (e.key === 'ArrowRight') setAt(a => Math.min(g.turns.length - 1, a + 1)); if (e.key === 'ArrowLeft') setAt(a => Math.max(0, a - 1)); if (e.key === ' ') { e.preventDefault(); setPlaying(p => !p); } };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, [g]);

  const runImg = useImages(g && g.images);
  const turn = g && g.turns[at];
  const prevBoard = useMemo(() => (g && at > 0 ? g.turns[at - 1].board : null), [g, at]);
  if (err) return <div className="panel"><p className="err">{err}</p><button className="btn" onClick={() => go('forge')}>Back</button></div>;
  if (!g || !run) return <div className="panel"><p className="muted">Reading the game log…</p></div>;

  const players = g.players;
  const lifeSeries = players.map((p, i) => ({ name: p.name, color: COLORS[i], values: p.byTurn.life }));
  const manaSeries = players.map((p, i) => ({ name: p.name, color: COLORS[i], values: p.byTurn.mana }));
  const srcSeries = players.map((p, i) => ({ name: p.name, color: COLORS[i], values: p.byTurn.sources }));
  const landSeries = players.map((p, i) => ({ name: p.name, color: COLORS[i], values: p.byTurn.lands }));
  const anyPoison = players.some(p => (p.byTurn.poison || []).some(Boolean));
  const poisonSeries = players.map((p, i) => ({ name: p.name, color: COLORS[i], values: p.byTurn.poison || [] }));
  const poisonAt = i => (turn.zones && turn.zones[i] && turn.zones[i].poison != null ? turn.zones[i].poison : (players[i].byTurn.poison || [])[at] || 0);
  // Commander damage taken so far, biggest single commander first.
  const cmdAt = i => { const list = (turn.cmd ? turn.cmd[i] : (players[i].byTurn.cmd || [])[at]) || []; return [...list].sort((a, b) => b.n - a.n); };
  const pickCard = name => name && setFocus({ card: name });
  const ev = g.turns.flatMap(t => t.events);
  const interaction = ev.filter(e => ['counter', 'removal', 'poison', 'block'].includes(e.type)).length;
  const isNew = (pi, card) => !prevBoard || !prevBoard[pi].some(x => (card.id ? x.id === card.id : x.name === card.name && !x.id));
  const big = g.bigTurns.filter(b => b.turn === turn.n).sort((a, b) => b.damage - a.damage)[0];
  const combosNow = (g.combos || []).filter(c => c.assembledTurn === turn.n);
  const hoverCard = hover && g.images[hover];
  // The server renders the MP4 with ffmpeg (cached after the first time); we poll, then download it.
  const exportMp4 = async () => {
    if (exp && exp.progress != null) return;
    setPlaying(false);
    const ac = new AbortController(); expAbort.current = ac;
    const base = `/api/forge/sims/${encodeURIComponent(runId)}/games/${gameNo}/video`;
    try {
      let s = await api.post(base, { speed });
      while (s.status === 'queued' || s.status === 'rendering') {
        setExp({ progress: s.progress || 0, queued: s.status === 'queued' });
        await new Promise(r => setTimeout(r, 1000));
        if (ac.signal.aborted) return;
        s = await api.get(`${base}?speed=${speed}`);
      }
      if (s.status !== 'done') throw new Error(s.error || 'The video could not be made.');
      const a = document.createElement('a'); a.href = s.url; a.download = `forge-game-${gameNo}.mp4`; a.click();
      setExp(null);
    } catch (e) {
      if (!ac.signal.aborted) setExp({ error: e.message });
    }
  };
  const downloadLog = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([g.log], { type: 'text/plain' })); a.download = `forge-game-${gameNo}.txt`; a.click(); };

  return (
    <PickCard.Provider value={pickCard}>
    <div className="replay">
      <div className="topbar">
        <button className="btn" onClick={() => go('forge')}>← Forge AI</button>
        <h2>{run.decks.map(d => d.name).join(' vs ')}</h2>
        <div className="gtabs">{run.games.map(x => { const w = x.players.findIndex(p => p.won); return <button key={x.game} className={x.game === +gameNo ? 'on' : ''} style={{ borderColor: w >= 0 ? COLORS[w] : undefined }} onClick={() => go(`replay/${runId}/${x.game}`)}>Game {x.game}<small>{w >= 0 ? x.players[w].name.split(' ')[0] : 'draw'} · R{x.rounds}</small></button>; })}</div>
      </div>

      <div className="pstrip">
        {players.map((p, i) => (
          <div key={i} className={`pcard${p.won ? ' won' : ''}`} style={{ borderColor: COLORS[i], backgroundImage: run.decks[i] && run.decks[i].art ? `linear-gradient(90deg, rgba(11,9,21,.96) 40%, rgba(11,9,21,.55)), url(${run.decks[i].art.replace('/normal/', '/art_crop/')})` : undefined }}>
            <div><b style={{ color: COLORS[i] }}>{p.name}</b><small>{p.commander}</small><small>{p.won ? 'Won' : `Out on round ${p.eliminated ? p.eliminated.round : '?'}${p.lostReason ? ` · ${p.lostReason}` : ''}`} · kept {p.keptHand}{p.mulligans ? ` (${p.mulligans} mulligan${p.mulligans > 1 ? 's' : ''})` : ''}{p.profile ? ` · AI: ${p.profile}` : ''}</small>
              {cmdAt(i).length > 0 && <small className="cmdd" title="Commander damage taken. 21 from one commander loses the game.">Commander damage: {cmdAt(i).map(d => `${d.from.split(',')[0]} ${d.n}/21`).join(' · ')}</small>}</div>
            <div className="pnums">
              {poisonAt(i) > 0 && <div className="plife psn" title="Poison counters. 10 loses the game."><span>Poison</span><b>{poisonAt(i)}</b></div>}
              <div className="plife"><span>Life</span><b>{turn.life[i]}</b></div>
            </div>
          </div>
        ))}
      </div>

      <div className="controls panel">
        <button className="btn" onClick={() => setAt(0)} title="First turn">⏮</button>
        <button className="btn" onClick={() => setAt(Math.max(0, at - 1))} title="Previous turn (←)">◀</button>
        <button className="btn gold" onClick={() => { if (at >= g.turns.length - 1) setAt(0); setPlaying(!playing); }} title="Space">{playing ? 'Pause' : at >= g.turns.length - 1 ? 'Replay' : 'Play'}</button>
        <button className="btn" onClick={() => setAt(Math.min(g.turns.length - 1, at + 1))} title="Next turn (→)">▶</button>
        <input type="range" min="0" max={g.turns.length - 1} value={at} onChange={e => setAt(+e.target.value)} />
        <span className="pill">Round <b>{turn.round}</b> · Turn <b>{turn.n}</b> · <span style={{ color: COLORS[turn.player] }}>{players[turn.player] ? players[turn.player].name : ''}</span></span>
        <select value={speed} onChange={e => setSpeed(+e.target.value)}><option value={2600}>Slow</option><option value={1600}>Normal</option><option value={800}>Fast</option></select>
        <button className="btn" onClick={exportMp4} disabled={!!(exp && exp.progress != null)} title="Download this game as an MP4 video, at the speed picked here">{exp && exp.progress != null ? (exp.queued ? 'Starting video…' : `Making video ${Math.round(exp.progress * 100)}%`) : 'Export MP4'}</button>
        {exp && exp.error && <span className="err tiny">{exp.error}</span>}
      </div>

      <div className="rgrid">
        <div className="panel feed" key={at}>
          <h3>Turn {turn.n}{big && <span className="badge-big">Big turn{big.damage ? ` · ${big.damage} damage` : ''}{big.triggers ? ` · ${big.triggers} triggers` : ''}</span>}</h3>
          {combosNow.map(c => <div key={c.id} className="combo-hit"><b>Combo assembled:</b> {c.uses.join(' + ')} <small>{c.produces.slice(0, 3).join(', ')}</small></div>)}
          {turn.events.length ? turn.events.map((e, k) => <div key={k} className="fade" style={{ animationDelay: `${Math.min(k, 30) * 40}ms` }}><EventRow e={e} players={players} img={runImg} onHover={setHover} /></div>) : <p className="muted">Nothing happened this turn.</p>}
        </div>
        <div className="boards">
          {players.map((p, i) => {
            const b = turn.board[i] || [];
            const lands = b.filter(x => x.land), other = b.filter(x => !x.land);
            const hand = turn.hands ? turn.hands[i] || [] : null;
            const drew = turn.draws ? turn.draws[i] || [] : [];
            const z = turn.zones && turn.zones[i];
            const thumb = (x, k, size) => <Thumb key={(x.id || x.name) + k} name={x.name} img={runImg} size={size} glow={isNew(i, x)} onHover={setHover} tapped={x.tapped}
              label={x.token ? 'token' : x.commander ? 'cmdr' : null} pt={x.creature && x.p != null ? `${x.p}/${x.t}` : null} mark={x.stolenFrom ? 'stolen' : null} kw={x.kw} />;
            return (
              <div key={i} className="panel board-p" style={{ borderColor: COLORS[i] }}>
                <h4 style={{ color: COLORS[i] }}>{p.name}'s battlefield <span className="muted">· {other.length} permanents · {lands.length} lands{z ? ` · library ${z.library} · graveyard ${z.graveyard}${z.exile ? ` · exile ${z.exile}` : ''}` : ''}</span></h4>
                <div className="bfrow">{other.map((x, k) => thumb(x, k, 'sm'))}{!other.length && <span className="muted tiny">No permanents yet.</span>}</div>
                <div className="bfrow lands">{lands.map((x, k) => thumb(x, k, 'xs'))}</div>
                {hand && <div className="handrow">
                  <span className="hlabel">Hand · {hand.length}</span>
                  <div className="hcards">{hand.map((c, k) => <Thumb key={c + k} name={c} img={runImg} size="sm" onHover={setHover} glow={drew.includes(c)} label={drew.includes(c) ? 'drawn' : null} />)}{!hand.length && <span className="muted tiny">Empty hand.</span>}</div>
                </div>}
              </div>
            );
          })}
          {g.hasHands
            ? <p className="muted tiny">Hands and battlefields are exactly what Forge had at the end of this turn. Cards drawn this turn are marked.</p>
            : <p className="muted tiny">This run was made before hand tracking, so the board is rebuilt from the game log and hands aren't shown. Start a new run to see both hands.</p>}
        </div>
        <div className="side-prev">
          {hoverCard && hoverCard.img ? <img src={hoverCard.img} alt={hover} onClick={() => pickCard(hover)} style={{ cursor: 'pointer' }} /> : <div className="preview-empty">Hover any card to see it large, click it for its rulings. Space plays and pauses, ← → step through turns.</div>}
        </div>
      </div>

      <div className="charts">
        <LineChart title="Life" series={lifeSeries} at={at} />
        <LineChart title="Mana spent or made each turn (ramp)" series={manaSeries} at={at} bars />
        <LineChart title="Mana sources in play (lands, rocks, dorks)" series={srcSeries} at={at} />
        <LineChart title="Lands played" series={landSeries} at={at} />
        {anyPoison && <LineChart title="Poison counters (10 loses)" series={poisonSeries} at={at} max={10} />}
      </div>

      {(g.terms || []).length > 0 && <div className="panel">
        <h3>Rules in this game</h3>
        <p className="muted tiny">Forge enforced these as the game played out. Click one to read the rule; click any card for its rulings. This game had {interaction} interactions: counterspells, removal, blocks and poison.</p>
        <div className="chips">{g.terms.map(t => <button key={t} onClick={() => setFocus({ term: t })}>{t}</button>)}</div>
      </div>}

      <div className="two">
        <div className="panel">
          <h3>Game {gameNo} stats</h3>
          {g.openingHands && <div className="opening">{players.map((p, i) => <div key={i}><div className="tiny" style={{ color: COLORS[i] }}><b>{p.name}</b> opening hand ({p.keptHand}{p.mulligans ? `, ${p.mulligans} mulligan${p.mulligans > 1 ? 's' : ''}` : ''})</div>
            <div className="row">{(g.openingHands[i] || []).map((c, k) => <Thumb key={c + k} name={c} img={runImg} size="xs" onHover={setHover} />)}</div></div>)}</div>}
          <table className="tbl cmp"><thead><tr><th></th>{players.map((p, i) => <th key={i} style={{ color: COLORS[i] }}>{p.name}</th>)}</tr></thead><tbody>
            {[['Result', p => p.won ? 'Won' : 'Lost'], ['Kept hand', p => `${p.keptHand}${p.mulligans ? ` (${p.mulligans} mull.)` : ''}`], ['Lands played', p => p.landsPlayed], ['Mana sources used', p => p.manaSources], ['Most mana in a turn', p => p.maxMana], ['First spell (round)', p => p.firstSpellRound ?? '–'], ['Spells cast', p => p.spells], ['Commander casts', p => p.commanderCasts], ['Abilities activated', p => p.activations], ['Triggers', p => p.triggers], ['Attackers sent', p => p.attacks], ['Blocks', p => p.blocks ?? '–'], ['Combat damage', p => p.damage.combat], ['Other damage', p => p.damage.noncombat],
              ['Spells they countered', p => p.countered ?? '–'], ['Their spells countered', p => p.gotCountered ?? '–'], ["Opponents' permanents removed", p => p.removed ?? '–'], ['Permanents lost to opponents', p => p.lostPermanents ?? '–'],
              ['Poison given', p => p.poisonGiven ?? '–'], ['Poison at the end', p => p.poison ?? '–'], ['Commander damage taken', p => (p.cmdTaken || []).length ? p.cmdTaken.map(d => `${d.from.split(',')[0]} ${d.n}`).join(', ') : '–'],
              ['Cards discarded', p => p.discards], ['Final life', p => p.life], ['AI play style', p => p.profile || 'Default']]
              .map(([l, f]) => <tr key={l}><td>{l}</td>{players.map((p, i) => <td key={i}><b>{f(p)}</b></td>)}</tr>)}
          </tbody></table>
          {players.map((p, i) => p.topDamage.length > 0 && <p key={i} className="tiny"><b style={{ color: COLORS[i] }}>{p.name}</b> damage: {p.topDamage.map(d => `${d.card} ${d.n}`).join(' · ')}</p>)}
          {players.map((p, i) => p.topTriggers.length > 0 && <p key={'t' + i} className="tiny"><b style={{ color: COLORS[i] }}>{p.name}</b> engines: {p.topTriggers.map(d => `${d.card} ×${d.n}`).join(' · ')}</p>)}
        </div>
        <div className="panel">
          <h3>Combos and big turns</h3>
          {(g.combos || []).length ? (g.combos || []).map(c => (
            <div key={c.player + c.id} className="combo-row">
              <div className="row">{c.uses.map(u => <Thumb key={u} name={u} img={runImg} size="xs" onHover={setHover} />)}</div>
              <div><b style={{ color: COLORS[c.player] }}>{players[c.player].name}</b>: {c.uses.join(' + ')}<small>{c.produces.slice(0, 3).join(', ')}</small>
                <small>{c.assembledTurn ? <span className="ok">All pieces in play by round {c.assembledRound} (turn {c.assembledTurn}) <button className="link" onClick={() => setAt(g.turns.findIndex(t => t.n === c.assembledTurn))}>jump</button></span> : `${c.have} of ${c.of} pieces played`} · <a href={c.url} target="_blank" rel="noreferrer">How it works</a></small></div>
            </div>
          )) : <p className="muted tiny">No known combo pieces were played this game.</p>}
          <h4 style={{ marginTop: 14 }}>Big turns</h4>
          {g.bigTurns.length ? g.bigTurns.map(b => <button key={b.turn + '-' + b.player} className="bigturn" onClick={() => setAt(g.turns.findIndex(t => t.n === b.turn))}><b style={{ color: COLORS[b.player] }}>Round {b.round}, {players[b.player].name}{b.onTheirTurn ? '' : ' (on the opponent\'s turn)'}</b>: {b.casts} spells, {b.triggers} triggers, {b.damage} damage{b.hitters.length ? ` · damage from ${b.hitters.map(e => `${e.card} ${e.n}`).join(', ')}` : ''}{b.engines.length ? ` · triggers from ${b.engines.map(e => `${e.card} ×${e.n}`).join(', ')}` : ''}</button>) : <p className="muted tiny">No standout turns.</p>}
        </div>
      </div>

      <RunSummary run={run} img={runImg} onHover={setHover} />

      <div className="panel">
        <div className="deck-head"><h3>Game {gameNo} log</h3><div className="row"><button className="btn" onClick={() => setShowLog(!showLog)}>{showLog ? 'Hide' : 'Show'} log</button><button className="btn" onClick={downloadLog}>Download .txt</button></div></div>
        {showLog && <pre className="logbox">{g.log}</pre>}
      </div>
      {focus && <RulesDrawer focus={focus} img={runImg} onClose={() => setFocus(null)} />}
    </div>
    </PickCard.Provider>
  );
}
