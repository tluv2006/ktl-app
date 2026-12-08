import { Link } from 'react-router-dom';
import { rules } from '../data/rules.js';

const color = { warning: 'text-warning', accent: 'text-accent', '': '' };
const jump = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

function Card({ c }) {
  const inner = (
    <div className={'card bg-base-200 h-full ' + (c.href || c.jump ? 'border border-base-300 hover:border-warning transition-colors' : '')}>
      <div className="card-body gap-2"><div className="font-bold text-lg">{c.title}</div><p className="opacity-80">{c.text}</p></div>
    </div>
  );
  if (c.href) return <a href={c.href} target="_blank" rel="noreferrer" className="block">{inner}</a>;
  if (c.jump) return <button type="button" onClick={() => jump(c.jump)} className="block text-left w-full">{inner}</button>;
  return inner;
}

export default function Rules() {
  return (
    <>
      <div>
        <h1 className="text-4xl sm:text-5xl">Tournament Rules</h1>
        <p className="mt-3 text-base sm:text-lg opacity-75 max-w-2xl">The short version of how the week plays. Open it at the table when a question comes up. Items marked [TBD] are still to be decided.</p>
      </div>
      <div className="sticky top-16 z-20 bg-base-100 py-2 flex flex-wrap gap-2">
        {rules.map(s => <button key={s.id} className="btn btn-sm btn-ghost rounded-full bg-base-200" onClick={() => jump(s.id)}>{s.tab}</button>)}
      </div>
      {rules.map(s => (
        <section key={s.id} id={s.id} className="flex flex-col gap-4 scroll-mt-32">
          <h2 className={'text-3xl font-bold ' + color[s.tint]}>{s.title}</h2>
          {s.intro && <div className="card bg-base-200"><div className="card-body"><p className="opacity-80">{s.intro}</p></div></div>}
          {s.cards.length > 0 && <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">{s.cards.map(c => <Card key={c.title} c={c} />)}</div>}
          {s.notes.map(n => <p key={n} className="text-sm opacity-60">{n}</p>)}
          {s.links.length > 0 && <div className="flex flex-wrap gap-2">{s.links.map(l => <Link key={l.to} to={l.to} className="btn btn-outline btn-sm">{l.label}</Link>)}</div>}
        </section>
      ))}
    </>
  );
}
