import { schedule } from '../data/index.js';
export default function Schedule() {
  return (
    <>
      <div>
        <h1 className="text-4xl sm:text-5xl">Week Schedule</h1>
        <p className="mt-3 text-base sm:text-lg opacity-75 max-w-2xl">Seven days in Alaska, Dec 26 to Jan 1. Game modes can rotate within any day with the gambit die. Times are TBD.</p>
      </div>
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {schedule.map(d => (
          <div className={`frame frame-hover ${d.day === 'Day 7' ? 'glow-gold md:col-span-2 lg:col-span-1' : ''}`} key={d.day}>
            <div className="card-body gap-2">
              <div className="flex items-baseline justify-between gap-2 flex-wrap">
                <h2 className="font-arcade uppercase tracking-[.2em] text-sm text-secondary">{d.day}</h2>
                <span className={'badge badge-sm ' + (d.locked ? 'border-primary/60 text-primary bg-primary/10' : 'border-secondary/50 text-secondary bg-secondary/10')}>{d.locked ? 'Locked' : 'Flexible'}</span>
              </div>
              <div className="text-sm opacity-70">{d.date}</div>
              <div className="font-display text-xl font-bold text-[#f5ecd5]">{d.title}</div>
              <p className="opacity-85">{d.text}</p>
              <ul className="list-disc pl-5 opacity-70 text-sm marker:text-primary">{d.items.map(i => <li key={i}>{i}</li>)}</ul>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
