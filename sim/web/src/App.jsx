import { useEffect, useState } from 'react';
import DeckLab from './DeckLab.jsx';
import Playtest from './Playtest.jsx';
import ForgePage from './ForgePage.jsx';
import Replay from './Replay.jsx';

function useHash() {
  const [h, setH] = useState(location.hash.slice(1));
  useEffect(() => { const f = () => setH(location.hash.slice(1)); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return [h, v => { location.hash = v; }];
}

export default function App() {
  const [hash, go] = useHash();
  const [page, arg] = hash.split('/');
  const view = page || 'decks';
  return (
    <div className="app">
      <header className="nav">
        <a href="#decks" className="brand"><img src="/ktl.png" alt="" /><span>Deck Lab</span></a>
        <nav>
          <a href="#decks" className={view === 'decks' ? 'on' : ''}>Decks</a>
          <a href={arg && view === 'play' ? location.hash : '#decks'} className={view === 'play' ? 'on' : ''}>Playtest</a>
          <a href="#forge" className={view === 'forge' || view === 'replay' ? 'on' : ''}>Forge AI</a>
        </nav>
      </header>
      <main>
        {view === 'decks' && <DeckLab selected={arg || null} setSelected={id => go(id ? 'decks/' + id : 'decks')} onPlay={id => go('play/' + id)} />}
        {view === 'play' && <Playtest key={arg} deckId={arg} onBack={() => go('decks/' + arg)} />}
        {view === 'forge' && <ForgePage />}
        {view === 'replay' && <Replay runId={arg} gameNo={hash.split('/')[2] || 1} go={go} />}
      </main>
    </div>
  );
}
