import { players, spendable } from '../data/index.js';

// Two letters from the name's last word, so Jaxon/Josiah and Uncle T/Uncle Tim stay distinct.
const initials = (n) => { const w = n.split(' ').pop(); return w.length === 1 ? w.toUpperCase() : w[0].toUpperCase() + w[1]; };

function Podium({ rows, unit }) {
  const [a, b, c] = rows;
  const col = (p, place) => p && (
    <div className="podium-col flex-1 min-w-0" key={place}>
      {place === 1 && <svg className="crown w-9 h-9 text-primary mb-1" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 8l4.5 3.5L12 4l4.5 7.5L21 8l-2 11H5z" /></svg>}
      <div className={`medal medal-${place} ${place === 1 ? 'w-20 h-20 sm:w-24 sm:h-24 text-3xl' : 'w-16 h-16 sm:w-20 sm:h-20'}`}>{initials(p.name)}</div>
      <div className="font-display font-bold mt-3 text-center truncate max-w-full">{p.name}</div>
      <div className="price text-lg mb-2">{p.pts} <span className="text-xs opacity-70">{unit}</span></div>
      <div className={`podium-step step-${place}`}>{place}</div>
    </div>
  );
  return <div className="flex items-end gap-2 sm:gap-4 max-w-xl mx-auto w-full px-2">{col(b, 2)}{col(a, 1)}{col(c, 3)}</div>;
}

export default function Standings() {
  const ranked = [...spendable].sort((x, y) => y.pts - x.pts);
  return (
    <>
      <div>
        <h1 className="text-4xl sm:text-5xl">Standings</h1>
        <p className="mt-3 text-base sm:text-lg opacity-75 max-w-2xl">Leader points decide the ceremony. Spendable points are the cash shop balance.</p>
      </div>

      <section className="frame p-5 sm:p-8 overflow-hidden">
        <div className="text-center mb-6">
          <div className="font-arcade text-xs uppercase tracking-[.25em] text-secondary">League points through November</div>
          <h2 className="text-2xl sm:text-3xl font-bold mt-1">Top of the league</h2>
        </div>
        <Podium rows={ranked} unit="pts" />
        <div className="mt-6 flex flex-col gap-2 max-w-xl mx-auto">
          {ranked.slice(3).map((p, i) => (
            <div key={p.name} className="flex items-center gap-3 rounded-box px-4 py-3 bg-base-100/60 border border-base-300">
              <span className="font-arcade font-bold text-lg w-6 text-center opacity-60">{i + 4}</span>
              <span className="w-9 h-9 rounded-full grid place-items-center bg-secondary/20 text-secondary font-display font-bold text-sm border border-secondary/40">{initials(p.name)}</span>
              <span className="font-semibold flex-1">{p.name}</span>
              <span className="price text-lg">{p.pts}</span>
            </div>))}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="frame glow-ember"><div className="card-body">
          <h2 className="card-title text-accent">Leader Points</h2>
          <p className="opacity-70 text-sm">Everyone starts at 0 for the week. Tournament play fills this in, and it decides the belt.</p>
          <div className="flex flex-col gap-1.5 mt-2">
            {players.map(n => (
              <div key={n} className="flex justify-between items-center px-3 py-2 rounded-lg bg-base-100/50">
                <span className="font-semibold">{n}</span><span className="font-arcade font-bold text-accent">0</span>
              </div>))}
          </div>
        </div></div>
        <div className="frame glow-gold"><div className="card-body">
          <h2 className="card-title text-primary">Spendable Points</h2>
          <p className="opacity-70 text-sm">Yearly league total, through November. Spent in the cash shop.</p>
          <div className="flex flex-col gap-2 mt-2">
            {ranked.map(p => (
              <div key={p.name}>
                <div className="flex justify-between text-sm mb-1"><span className="font-semibold">{p.name}</span><span className="font-arcade font-bold text-primary">{p.pts}</span></div>
                <div className="h-2 rounded-full bg-base-100 overflow-hidden"><div className="h-full rounded-full bg-gradient-to-r from-secondary via-primary to-accent" style={{ width: `${(p.pts / ranked[0].pts) * 100}%` }} /></div>
              </div>))}
          </div>
        </div></div>
      </div>
    </>
  );
}
