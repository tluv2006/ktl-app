import { useEffect, useState } from 'react';
import { api } from './api.js';

const pct = x => Math.round(x * 100) + '%';
// Forge's AI profiles, in plain words.
const STYLE_HELP = {
  Default: 'Balanced',
  Cautious: 'Careful: avoids bad attacks, holds back',
  Reckless: 'Aggressive: attacks into trades, all-in',
  Experimental: 'Newer AI logic: kills unblockable threats early',
  Hard: 'Holds up mana for instant-speed answers',
  Hardest: 'Holds up the most mana for answers'
};

function Run({ id }) {
  const [j, setJ] = useState(null);
  const [log, setLog] = useState(null);
  useEffect(() => {
    let on = true;
    const tick = async () => { try { const r = await api.get('/api/forge/sims/' + id); if (!on) return; setJ(r); if (r.status === 'running' || r.status === 'queued') setTimeout(tick, 2500); } catch { /* ignore */ } };
    tick();
    return () => { on = false; };
  }, [id]);
  if (!j) return null;
  const s = j.summary || { decks: j.decks.map(d => ({ ...d, wins: 0, winRate: 0 })), played: 0, draws: 0 };
  return (
    <div className="panel run">
      <div className="deck-head"><div><h3>{j.decks.map(d => d.name).join(' vs ')}</h3>
        <p className="muted">{j.status} · {s.played}/{j.games} games{s.draws ? ` · ${s.draws} draws` : ''}{s.avgSeconds ? ` · about ${s.avgSeconds}s a game` : ''}</p></div>
        <div className="row">{(j.status === 'running' || j.status === 'queued') && <button className="btn danger" onClick={() => api.post(`/api/forge/sims/${id}/stop`)}>Stop</button>}
          {j.results.length > 0 && <a className="btn gold" href={`#replay/${id}/1`}>Watch replays</a>}
          <button className="btn" onClick={async () => setLog(log ? null : await fetch(`/api/forge/sims/${id}/log`).then(r => r.text()))}>{log ? 'Hide raw log' : 'Raw log'}</button></div></div>
      {j.status === 'running' && <div className="progress"><i style={{ width: (s.played / j.games * 100) + '%' }} /></div>}
      {j.error && <p className="err">{j.error}</p>}
      {j.missingCards && j.missingCards.length > 0 && <p className="warn">Forge did not know: {j.missingCards.join(', ')}</p>}
      <table className="tbl"><thead><tr><th>Deck</th><th>Wins</th><th>Win rate</th><th>Avg win round</th><th>Fastest</th></tr></thead>
        <tbody>{s.decks.map((d, i) => <tr key={i}><td><b>{d.name}</b><small>{d.commander}{j.decks[i] && j.decks[i].profile ? ` · AI: ${j.decks[i].profile}` : ''}</small></td><td>{d.wins}</td><td><div className="wr"><i style={{ width: pct(d.winRate) }} />{pct(d.winRate)}</div></td><td>{d.avgWinRound ?? '–'}</td><td>{d.fastestWin ?? '–'}</td></tr>)}</tbody></table>
      {j.results.length > 0 && <div className="chips">{j.results.map(r => <a key={r.game} className="chip-link" href={`#replay/${id}/${r.game}`}>Game {r.game}: {r.draw ? 'draw' : (j.decks[r.winner] ? j.decks[r.winner].name : '?')}{r.rounds ? ` · round ${r.rounds}` : ''} ▶</a>)}</div>}
      {log != null && <pre className="logbox">{log.slice(-20000) || 'No output yet.'}</pre>}
    </div>
  );
}

export default function ForgePage() {
  const [st, setSt] = useState(null);
  const [decks, setDecks] = useState([]);
  const [pick, setPick] = useState([]);
  const [games, setGames] = useState(10);
  const [styles, setStyles] = useState({}); // deck id -> AI play style
  const [runs, setRuns] = useState([]);
  const [err, setErr] = useState('');
  const load = () => { api.get('/api/forge').then(setSt).catch(e => setErr(e.message)); api.get('/api/forge/sims').then(setRuns).catch(() => {}); };
  useEffect(() => { load(); api.get('/api/decks').then(setDecks); }, []);
  const gui = st && (st.guiUrl || `${location.protocol}//${location.hostname}:5800`);
  const toggle = id => setPick(pick.includes(id) ? pick.filter(x => x !== id) : pick.length < 6 ? [...pick, id] : pick);
  const start = async () => { setErr(''); try { await api.post('/api/forge/sims', { decks: pick, games, profiles: pick.map(id => styles[id] || '') }); load(); } catch (e) { setErr(e.message); } };
  const profiles = (st && st.profiles) || [];
  return (
    <div className="forge">
      <div className="panel">
        <h2>Forge AI</h2>
        <p className="muted">Forge is a free Magic rules engine with computer opponents. It enforces every rule, so this is where you play real games against the AI.</p>
        <p>{st ? (st.installed ? <span className="ok">Forge {st.version || ''} is installed.</span> : <span className="warn">Forge isn't installed yet. Run the forge-fetch step from the install guide.</span>) : '…'}</p>
        <div className="two">
          <div className="box">
            <h3>Play against the AI</h3>
            <ol>
              <li>On the Decks tab, open your deck and press <b>Send to Forge</b>.</li>
              <li>Open Forge below. It runs in your browser.</li>
              <li>Choose <b>Commander</b>, pick your "KTL - …" deck for you and any decks for the AI seats, then <b>Start</b>.</li>
            </ol>
            <a className="btn gold" href={gui} target="_blank" rel="noreferrer">Open Forge</a>
          </div>
          <div className="box">
            <h3>AI vs AI test run</h3>
            <p className="muted tiny">Forge plays your decks against each other and reports win rates and win turns. Pick 2 to 6 decks.</p>
            <div className="chips">{decks.map(d => <button key={d.id} className={pick.includes(d.id) ? 'on' : ''} onClick={() => toggle(d.id)}>{d.name}</button>)}</div>
            {pick.length > 0 && profiles.length > 0 && <div className="style-pick">
              <span className="muted tiny">AI play style for each deck. Aggressive and answer-holding styles make games more interactive.</span>
              {pick.map(id => { const d = decks.find(x => x.id === id); return d && (
                <label key={id}><span>{d.name}</span>
                  <select value={styles[id] || ''} onChange={e => setStyles({ ...styles, [id]: e.target.value })} title={STYLE_HELP[styles[id]] || ''}>
                    <option value="">Default</option>
                    {profiles.filter(p => p !== 'Default').map(p => <option key={p} value={p}>{p}{STYLE_HELP[p] ? ` · ${STYLE_HELP[p]}` : ''}</option>)}
                  </select></label>); })}
            </div>}
            <div className="row"><label className="inline">Games <input type="number" min="1" max="200" value={games} onChange={e => setGames(+e.target.value || 1)} style={{ width: 80 }} /></label>
              <button className="btn gold" disabled={pick.length < 2 || !(st && st.installed)} onClick={start}>Start run</button></div>
            {err && <p className="err">{err}</p>}
          </div>
        </div>
      </div>
      {runs.map(r => <Run key={r.id} id={r.id} />)}
    </div>
  );
}
