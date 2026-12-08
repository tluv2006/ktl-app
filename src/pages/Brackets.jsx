import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const blank = () => ({ gc: 0, combo2: 0, comboLong: 0, fastMana: 0, ramp: 6, tutors: 1, extraTurns: 0, mld: 0, stax: 0, poison: 0, winTurn: 11, loadBearing: 6 });
const preset = (i) => {
  const base = {
    w: { gc: 6, combo2: 10, comboLong: 3, fastMana: 3, ramp: 1, tutors: 2, extraTurns: 3, mld: 12, stax: 2, poison: 10, winTurn: 2, ratio: 8 },
    t: [10, 25, 45, 70], ratioMin: 15, cap: 3,
    fl: { f1: [true, 3], f2: [true, 4], f3: [true, 3], f4: [true, 4], f5: [true, 3], f6: [true, 4], f7: [true, 3], f8: [true, 3] }
  };
  if (i === 0) { base.cap = 2; base.t = [8, 18, 32, 55]; base.fl.f3 = [true, 4]; base.fl.f5 = [true, 4]; base.fl.f1 = [true, 4]; }
  if (i === 2) { base.cap = 5; base.t = [12, 28, 48, 70]; base.fl.f5 = [false, 3]; }
  return JSON.parse(JSON.stringify(base));
};
const SIG = [
  { k: 'gc', label: 'Game Changers', hint: 'Cards on the official Game Changers list', max: 12 },
  { k: 'combo2', label: 'Two-card infinite combos', hint: 'Two cards that win or loop on their own', max: 6 },
  { k: 'comboLong', label: 'Longer combos', hint: 'Three or more pieces that win the game', max: 6 },
  { k: 'fastMana', label: 'Fast mana', hint: 'Sol Ring, Moxen, Mana Crypt, Chrome Mox and similar', max: 12 },
  { k: 'ramp', label: 'Other ramp', hint: 'Rocks, dorks and land ramp', max: 25 },
  { k: 'tutors', label: 'Tutors', hint: 'Cards that search for any card', max: 12 },
  { k: 'extraTurns', label: 'Extra-turn spells', hint: 'Time Warp style cards', max: 8 },
  { k: 'mld', label: 'Mass land destruction', hint: 'Armageddon, Ravages of War and similar', max: 5 },
  { k: 'stax', label: 'Stax and lock pieces', hint: 'Cards that stop other players from playing', max: 10 },
  { k: 'poison', label: 'Poison or infect plan', hint: 'The deck wins with poison counters', max: 1 },
  { k: 'loadBearing', label: 'Load-bearing cards', hint: 'Cards the deck needs to do its main thing', max: 20 },
  { k: 'winTurn', label: 'Goldfish win turn', hint: 'Turn the deck wins alone against no one', max: 14, min: 3 }
];
const WL = [['gc', 'Game Changer'], ['combo2', 'Two-card combo'], ['comboLong', 'Longer combo'], ['fastMana', 'Fast mana piece'], ['ramp', 'Other ramp piece'], ['tutors', 'Tutor'], ['extraTurns', 'Extra-turn spell'], ['mld', 'Mass land destruction'], ['stax', 'Stax piece'], ['poison', 'Poison plan (flat)'], ['winTurn', 'Each turn faster than turn 10'], ['ratio', 'Mana-heavy for few load-bearing cards (flat)']];
const TL = ['Bracket 2 (Core) starts at', 'Bracket 3 (Upgraded) starts at', 'Bracket 4 (Optimized) starts at', 'Bracket 5 (cEDH) starts at'];
const NAMES = ['', 'Exhibition', 'Core', 'Upgraded', 'Optimized', 'cEDH'];
const FL = [
  ['f1', 'Any Game Changer', c => c.gc >= 1], ['f2', 'Four or more Game Changers', c => c.gc >= 4], ['f3', 'Any two-card infinite combo', c => c.combo2 >= 1],
  ['f4', 'Two-card combo plus 4 or more fast mana', c => c.combo2 >= 1 && c.fastMana >= 4], ['f5', 'Poison or infect plan', c => !!c.poison],
  ['f6', 'Any mass land destruction', c => c.mld >= 1], ['f7', 'Three or more extra-turn spells', c => c.extraTurns >= 3], ['f8', 'Five or more tutors', c => c.tutors >= 5]
];
const S = (o) => ({ ...blank(), ...o });
const SAMPLES = [
  ['Precon-style', S({ ramp: 9, tutors: 0, winTurn: 12, loadBearing: 8 })],
  ['Upgraded midrange', S({ gc: 2, comboLong: 1, fastMana: 1, ramp: 10, tutors: 3, winTurn: 9, loadBearing: 8 })],
  ['Fast combo, no Game Changers', S({ combo2: 1, fastMana: 4, ramp: 10, tutors: 2, winTurn: 5, loadBearing: 3 })],
  ['Poison deck', S({ ramp: 8, poison: 1, winTurn: 9, loadBearing: 6 })],
  ['Reset', blank()]
];

// Pure scoring so the Decks page and the life counter can reuse it later.
export function scoreDeck(c, cfg) {
  const W = cfg.w;
  const lbRatio = (c.fastMana + c.ramp) / Math.max(1, c.loadBearing);
  const cap30 = (n) => Math.min(30, n);
  const pts = {
    gc: cap30(c.gc * W.gc), combo2: cap30(c.combo2 * W.combo2), comboLong: cap30(c.comboLong * W.comboLong), fastMana: cap30(c.fastMana * W.fastMana),
    ramp: cap30(c.ramp * W.ramp), tutors: cap30(c.tutors * W.tutors), extraTurns: cap30(c.extraTurns * W.extraTurns), mld: cap30(c.mld * W.mld), stax: cap30(c.stax * W.stax),
    poison: c.poison ? W.poison : 0, winTurn: Math.max(0, 10 - c.winTurn) * W.winTurn, loadBearing: lbRatio * 10 >= cfg.ratioMin ? W.ratio : 0
  };
  const score = Object.values(pts).reduce((a, b) => a + b, 0);
  const T = cfg.t;
  const softB = score >= T[3] ? 5 : score >= T[2] ? 4 : score >= T[1] ? 3 : score >= T[0] ? 2 : 1;
  let bracket = softB;
  const reasons = [`Soft score ${score} puts it at bracket ${softB}.`];
  FL.forEach(([id, label, test]) => { const o = cfg.fl[id]; if (o[0] && test(c)) { reasons.push(`${label}: at least bracket ${o[1]}.`); bracket = Math.max(bracket, o[1]); } });
  if (cfg.ratioMin && lbRatio * 10 >= cfg.ratioMin) reasons.push(`Lots of mana for few load-bearing cards (ratio ${lbRatio.toFixed(1)}). That makes the deck fast and consistent.`);
  return { pts, score, softB, bracket, reasons };
}

function Stepper({ val, dec, inc }) {
  return (
    <div className="flex items-center gap-2">
      <button className="btn btn-square btn-sm btn-outline" onClick={dec} aria-label="decrease">-</button>
      <div className="min-w-11 text-center font-bold text-lg">{val}</div>
      <button className="btn btn-square btn-sm btn-outline" onClick={inc} aria-label="increase">+</button>
    </div>
  );
}

const KEY = 'ktl.bracket.v1';
function loadSaved() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } }

export default function Brackets() {
  const saved = loadSaved();
  const [presetIdx, setPresetIdx] = useState(saved?.presetIdx ?? 1);
  const [c, setC] = useState(blank());
  const [cfg, setCfg] = useState(saved?.cfg ?? preset(1));
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify({ presetIdx, cfg })); } catch { /* storage unavailable */ } }, [presetIdx, cfg]);

  const { pts, score, softB, bracket, reasons } = scoreDeck(c, cfg);
  const allowed = bracket <= cfg.cap;
  const edit = (fn) => setCfg(prev => { const n = JSON.parse(JSON.stringify(prev)); fn(n); return n; });
  const lbRatio = (c.fastMana + c.ramp) / Math.max(1, c.loadBearing);

  return (
    <>
      <div className="flex flex-col gap-3">
        <h1 className="text-4xl sm:text-5xl">Bracket Scorer</h1>
        <p className="text-lg opacity-70 max-w-3xl">Grade a deck, then check it against your pod. Every weight, floor and limit below is yours to change, so each pod can set its own bar.</p>
        <div className="flex flex-wrap gap-2 items-center">
          <span className="text-sm opacity-60">Pod preset:</span>
          {['New pod', 'Casual pod', 'Open table'].map((n, i) => (
            <button key={n} className={'btn btn-sm rounded-full ' + (presetIdx === i ? 'btn-warning' : 'btn-outline')} onClick={() => { setPresetIdx(i); setCfg(preset(i)); }}>{n}</button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-6 items-start">
        <section className="card bg-base-200 flex-1 min-w-80 basis-[520px]"><div className="card-body gap-3">
          <div className="flex justify-between items-baseline flex-wrap gap-2"><h2 className="text-2xl font-bold text-accent">The deck</h2><span className="text-sm opacity-60">Count what is in the list.</span></div>
          <div className="flex flex-wrap gap-2 items-center"><span className="text-sm opacity-60">Try a sample:</span>
            {SAMPLES.map(([n, v]) => <button key={n} className="btn btn-sm btn-outline" onClick={() => setC(v)}>{n}</button>)}</div>
          {SIG.map(g => (
            <div key={g.k} className="flex justify-between items-center gap-3 flex-wrap border-t border-base-300 pt-3">
              <div className="flex-1 min-w-52"><div className="font-semibold">{g.label}</div><div className="text-xs opacity-60">{g.hint}</div></div>
              <div className="flex items-center gap-3"><div className="text-warning text-sm min-w-14 text-right">+{Math.round(pts[g.k])}</div>
                <Stepper val={g.k === 'poison' ? (c.poison ? 'Yes' : 'No') : c[g.k]}
                  dec={() => setC({ ...c, [g.k]: clamp(c[g.k] - 1, g.min || 0, g.max) })} inc={() => setC({ ...c, [g.k]: clamp(c[g.k] + 1, g.min || 0, g.max) })} /></div>
            </div>
          ))}
        </div></section>

        <section className="flex-1 min-w-80 basis-[400px] lg:sticky lg:top-20">
          <div className={'card bg-base-200 border-2 ' + (allowed ? 'border-accent' : 'border-warning')}><div className="card-body gap-3">
            <div className="text-xs uppercase tracking-wider opacity-60">Result for this pod</div>
            <div className="flex items-baseline gap-4 flex-wrap"><div className="text-8xl font-bold leading-none text-warning">{bracket}</div><div className="text-2xl font-bold">{NAMES[bracket]}</div></div>
            <div className={'rounded-lg px-4 py-3 font-bold ' + (allowed ? 'bg-accent text-accent-content' : 'bg-warning text-warning-content')}>
              {allowed ? `Fits this pod (cap is bracket ${cfg.cap}).` : `Above this pod’s cap of bracket ${cfg.cap}. Needs a pod vote or a downgrade.`}</div>
            <div className="text-sm opacity-60">Soft score {score} of about 75, which alone gives bracket {softB}.</div>
            <progress className="progress progress-accent" value={Math.min(100, Math.round(score / 75 * 100))} max="100" />
            <div className="font-bold mt-1">Why</div>
            {reasons.map(r => <div key={r} className="pl-3 border-l-4 border-base-300 text-sm opacity-90">{r}</div>)}
          </div></div>
        </section>
      </div>

      <section className="card bg-base-200"><div className="card-body gap-5">
        <div><h2 className="text-2xl font-bold text-warning">Pod settings</h2>
          <p className="text-sm opacity-60 mt-1">Change these and the result above updates at once. Floors force a deck up to a minimum bracket, whatever its soft score says. Settings are saved in this browser. After Alaska each pod keeps its own saved set.</p></div>
        <div className="flex flex-wrap gap-3 items-center justify-between bg-base-300 rounded-box p-4">
          <div className="flex-1 min-w-60"><div className="font-bold">Highest bracket this pod allows</div><div className="text-sm opacity-60">A new pod might cap at 2. A deck above the cap needs a pod vote to play.</div></div>
          <Stepper val={cfg.cap} dec={() => edit(n => { n.cap = clamp(n.cap - 1, 1, 5); })} inc={() => edit(n => { n.cap = clamp(n.cap + 1, 1, 5); })} />
        </div>
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="flex flex-col gap-2"><h3 className="text-xl font-bold">Points per card</h3>
            {WL.map(([k, l]) => (
              <div key={k} className="flex justify-between items-center gap-3 border-t border-base-300 pt-2 flex-wrap"><div className="flex-1 min-w-48">{l}</div>
                <Stepper val={cfg.w[k]} dec={() => edit(n => { n.w[k] = clamp(n.w[k] - 1, 0, 30); })} inc={() => edit(n => { n.w[k] = clamp(n.w[k] + 1, 0, 30); })} /></div>))}
          </div>
          <div className="flex flex-col gap-2"><h3 className="text-xl font-bold">Where each bracket starts (soft score)</h3>
            {TL.map((l, i) => (
              <div key={l} className="flex justify-between items-center gap-3 border-t border-base-300 pt-2 flex-wrap"><div className="flex-1 min-w-48">{l}</div>
                <Stepper val={cfg.t[i]} dec={() => edit(n => { n.t[i] = clamp(n.t[i] - 1, 0, 100); })} inc={() => edit(n => { n.t[i] = clamp(n.t[i] + 1, 0, 100); })} /></div>))}
            <div className="flex justify-between items-center gap-3 border-t border-base-300 pt-2 flex-wrap"><div className="flex-1 min-w-48">Mana-heavy ratio: mana sources per load-bearing card</div>
              <Stepper val={(cfg.ratioMin / 10).toFixed(1)} dec={() => edit(n => { n.ratioMin = clamp(n.ratioMin - 1, 0, 40); })} inc={() => edit(n => { n.ratioMin = clamp(n.ratioMin + 1, 0, 40); })} /></div>
          </div>
        </div>
        <div className="flex flex-col gap-2"><h3 className="text-xl font-bold">Floors: automatic minimum bracket</h3>
          {FL.map(([id, label]) => { const o = cfg.fl[id]; return (
            <div key={id} className="flex justify-between items-center gap-3 border-t border-base-300 pt-2 flex-wrap"><div className="flex-1 min-w-60">{label} sets a minimum of bracket</div>
              <div className="flex items-center gap-3 flex-wrap">
                <button className={'btn btn-sm ' + (o[0] ? 'btn-accent' : 'btn-outline')} onClick={() => edit(n => { n.fl[id][0] = !n.fl[id][0]; })}>{o[0] ? 'On' : 'Off'}</button>
                <Stepper val={o[1]} dec={() => edit(n => { n.fl[id][1] = clamp(n.fl[id][1] - 1, 1, 5); })} inc={() => edit(n => { n.fl[id][1] = clamp(n.fl[id][1] + 1, 1, 5); })} /></div></div>); })}
        </div>
      </div></section>

      <section className="card bg-base-200"><div className="card-body gap-3">
        <h2 className="text-xl font-bold">About this tool</h2>
        <p className="opacity-80">The defaults follow the shape of the official Commander Brackets from Wizards of the Coast and the Scroll Vault bracket calculator: hard floors for Game Changers and combos, plus a soft score built from fast mana, tutors, ramp and speed. Scroll Vault grades a real decklist. This tool grades counts you enter by hand. Pulling a decklist from Moxfield is a later step. The official Game Changers list changes over time, so check it on the Wizards site.</p>
        <div className="flex flex-wrap gap-2"><a className="btn btn-outline btn-sm" href="https://scrollvault.net/tools/commander-bracket/" target="_blank" rel="noopener noreferrer">Open Scroll Vault ↗</a><Link className="btn btn-outline btn-sm" to="/rules">Back to the house rules</Link></div>
      </div></section>
    </>
  );
}
