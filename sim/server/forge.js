// Runs Forge's built-in AI-vs-AI simulation mode and turns its console output into results.
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { toForgeDck, slug } = require('./decks');

class Forge {
  constructor({ forgeDir, userDir, dataDir }) {
    this.forgeDir = forgeDir;          // unpacked Forge release (forge.sh, jar, res/)
    this.userDir = userDir;            // Forge's ~/.forge, shared with the Forge GUI container
    this.jobsDir = path.join(dataDir, 'sims');
    fs.mkdirSync(this.jobsDir, { recursive: true });
    this.queue = [];
    this.running = null;
    this.jobs = new Map();
    for (const f of fs.readdirSync(this.jobsDir).filter(f => f.endsWith('.json'))) {
      try { const j = JSON.parse(fs.readFileSync(path.join(this.jobsDir, f), 'utf8')); if (j.status === 'running' || j.status === 'queued') j.status = 'stopped'; this.jobs.set(j.id, j); } catch { /* skip */ }
    }
  }
  cmd() { return process.env.FORGE_CMD || path.join(this.forgeDir, 'forge.sh'); }
  version() { try { return fs.readFileSync(path.join(this.forgeDir, 'VERSION'), 'utf8').trim(); } catch { return ''; } }
  jar() { try { const f = fs.readdirSync(this.forgeDir).find(n => /^forge-gui-desktop-.*-jar-with-dependencies\.jar$/.test(n)); return f ? path.join(this.forgeDir, f) : ''; } catch { return ''; } }
  status() {
    const installed = fs.existsSync(this.cmd());
    return { installed, version: this.version(), running: this.running ? this.running.id : null, queued: this.queue.length, hands: !!(this.tapState && this.tapState.ok), tapError: this.tapState && this.tapState.error || '', profiles: this.profiles() };
  }
  // Forge's AI play styles (res/ai/*.ai): Default, Cautious, Reckless, Experimental, Hard, Hardest in Forge 2.0.
  profiles() { try { return fs.readdirSync(path.join(this.forgeDir, 'res', 'ai')).filter(f => f.endsWith('.ai')).map(f => f.slice(0, -3)).sort((a, b) => (a === 'Default' ? -1 : b === 'Default' ? 1 : a.localeCompare(b))); } catch { return []; } }
  // KtlSim.java wraps Forge's simulator and records every hand and battlefield each turn.
  // It's compiled once per Forge version; if that fails, runs fall back to Forge's plain sim mode (no hands).
  ensureTap() {
    if (process.env.FORGE_CMD) return null;
    const jar = this.jar();
    const src = [path.join(__dirname, 'forge-tap', 'KtlSim.java'), path.join(__dirname, '..', 'forge-tap', 'src', 'KtlSim.java')].find(f => fs.existsSync(f));
    if (!jar || !src) { this.tapState = { ok: false, error: !jar ? 'Forge jar not found' : 'KtlSim.java missing' }; return null; }
    const dir = path.join(path.dirname(this.jobsDir), 'tap', (this.version() || 'forge').replace(/[^\w.-]/g, '') + '-' + fs.statSync(src).mtimeMs.toFixed(0));
    if (!fs.existsSync(path.join(dir, 'KtlSim.class'))) {
      fs.mkdirSync(dir, { recursive: true });
      const r = spawnSync('javac', ['-nowarn', '--release', '17', '-cp', jar, '-d', dir, src], { encoding: 'utf8', timeout: 180e3 });
      if (r.status !== 0) { this.tapState = { ok: false, error: ((r.error && r.error.message) || r.stderr || 'javac failed').split('\n').slice(0, 4).join(' ') }; console.error('KtlSim compile failed:', this.tapState.error); return null; }
    }
    this.tapState = { ok: true, error: '' };
    return { jar, dir };
  }
  // Puts the deck where the Forge desktop app looks for Commander decks.
  exportDeck(deck, cardInfo) {
    const dir = path.join(this.userDir, 'decks', 'commander');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `KTL - ${slug(deck.name)}.dck`);
    fs.writeFileSync(file, toForgeDck({ ...deck, name: `KTL - ${deck.name}` }, cardInfo));
    return file;
  }
  save(job) { fs.writeFileSync(path.join(this.jobsDir, job.id + '.json'), JSON.stringify(job, null, 2)); }
  list() { return [...this.jobs.values()].sort((a, b) => b.created.localeCompare(a.created)).map(j => ({ id: j.id, status: j.status, created: j.created, games: j.games, decks: j.decks.map(d => d.name), done: j.results.length, summary: j.summary })); }
  get(id) { return this.jobs.get(id) || null; }
  log(id) { const f = path.join(this.jobsDir, id + '.log'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''; }

  start({ decks, games, timeout, cardInfo, profiles = [] }) {
    if (!this.status().installed) throw new Error('Forge is not installed yet. Run the forge-fetch service (see the install guide).');
    if (decks.length < 2 || decks.length > 6) throw new Error('Pick 2 to 6 decks.');
    const known = this.profiles();
    const styles = decks.map((d, i) => { const p = String(profiles[i] || '').trim(); if (p && known.length && !known.includes(p)) throw new Error(`Unknown AI play style "${p}".`); return p; });
    const id = new Date().toISOString().replace(/[:.]/g, '-') + '-' + Math.random().toString(36).slice(2, 6);
    const dir = path.join(this.jobsDir, id);
    fs.mkdirSync(dir, { recursive: true });
    const files = decks.map((d, i) => {
      const f = `${i + 1}-${slug(d.name)}.dck`;
      fs.writeFileSync(path.join(dir, f), toForgeDck(d, cardInfo));
      return f;
    });
    const job = {
      id, status: 'queued', created: new Date().toISOString(), games: Math.max(1, Math.min(200, games | 0 || 10)), timeout: Math.max(60, Math.min(3600, timeout | 0 || 600)),
      decks: decks.map((d, i) => ({ id: d.id, name: d.name, file: files[i], commander: d.commanders.map(c => c.name).join(' + '), profile: styles[i] })), results: [], summary: null, error: null
    };
    this.jobs.set(id, job);
    this.save(job);
    this.queue.push(job);
    this.next();
    return job;
  }
  stop(id) {
    const job = this.jobs.get(id);
    if (!job) return null;
    if (this.running && this.running.id === id && this.proc) this.proc.kill('SIGTERM');
    this.queue = this.queue.filter(j => j.id !== id);
    if (job.status === 'queued') { job.status = 'stopped'; this.save(job); }
    return job;
  }

  next() {
    if (this.running || !this.queue.length) return;
    const job = this.queue.shift();
    this.running = job;
    job.status = 'running';
    job.started = new Date().toISOString();
    this.save(job);
    const dir = path.join(this.jobsDir, job.id);
    const args = ['sim', '-f', 'Commander', '-n', String(job.games), '-c', String(job.timeout), '-D', dir, '-d', ...job.decks.map(d => d.file)];
    const out = fs.createWriteStream(path.join(this.jobsDir, job.id + '.log'));
    const cmd = this.cmd();
    const tap = this.ensureTap();
    job.hands = !!tap;
    // Play styles need the KTL wrapper; Forge's plain sim mode always uses its default AI.
    if (tap && job.decks.some(d => d.profile)) args.push('-p', job.decks.map(d => d.profile || '').join(','));
    else if (job.decks.some(d => d.profile)) job.profileNote = 'AI play styles need the KTL Forge wrapper, which could not be built, so every deck used Forge\'s default AI.';
    const env = { ...process.env, HOME: path.dirname(this.userDir) };
    const proc = tap
      ? spawn('java', [`-Xmx${process.env.SIM_JAVA_XMX || '4096m'}`, '-Dio.netty.tryReflectionSetAccessible=true', '-Dfile.encoding=UTF-8', '-Djava.awt.headless=true', '-cp', `${tap.jar}${path.delimiter}${tap.dir}`, 'KtlSim', ...args], { cwd: this.forgeDir, env })
      : spawn(cmd.endsWith('.sh') ? 'sh' : cmd, cmd.endsWith('.sh') ? [cmd, ...args] : args, { cwd: path.dirname(cmd), env });
    this.proc = proc;
    const parser = makeParser(job, () => this.save(job));
    let buf = '';
    const onData = chunk => {
      out.write(chunk);
      buf += chunk.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { parser(buf.slice(0, i)); buf = buf.slice(i + 1); }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', chunk => out.write(chunk));
    proc.on('error', e => { job.error = e.message; });
    proc.on('close', code => {
      if (buf) parser(buf);
      out.end();
      job.status = job.results.length >= job.games ? 'done' : (job.error ? 'failed' : (code === 0 ? 'done' : 'stopped'));
      if (code && !job.results.length && !job.error) job.error = `Forge exited with code ${code}. See the log.`;
      job.finished = new Date().toISOString();
      job.summary = summarize(job);
      this.save(job);
      this.running = null; this.proc = null;
      this.next();
    });
  }
}

// Forge prints the game log, then "Game Result: Game 3 ended in 51234 ms. Ai(2)-Deck has won!"
function makeParser(job, onResult) {
  const n = job.decks.length;
  let maxTurn = 0, outcomeTurn = 0;
  const missing = new Set();
  return line => {
    const t = line.trim();
    let m;
    if ((m = /^Turn:\s.*?Turn\s+(\d+)/i.exec(t))) maxTurn = Math.max(maxTurn, +m[1]);
    if ((m = /^Game Outcome:\s*Turn\s+(\d+)/i.exec(t))) outcomeTurn = +m[1];
    if ((m = /(?:could not|couldn't|unable to)\s+(?:find|load)\s+card[^:]*:?\s*(.+)$/i.exec(t))) { missing.add(m[1].trim()); job.missingCards = [...missing]; }
    if ((m = /^Could not load deck - (.+?), match cannot start/i.exec(t))) job.error = `Forge could not load the deck "${m[1]}". Check its card names.`;
    if ((m = /^Game Result: Game (\d+) ended in (?:a Draw! Took )?(\d+) ms\.?(?:\s+(.+?) has won!)?/.exec(t))) {
      const winnerName = m[3] || null;
      let winner = -1;
      if (winnerName) { const w = /^Ai\((\d+)\)-/.exec(winnerName); winner = w ? +w[1] - 1 : job.decks.findIndex(d => winnerName.includes(d.name)); }
      // Forge's own "Turn N" assumes two players; rebuild rounds from the raw turn count when we have it.
      const rounds = maxTurn ? Math.ceil(maxTurn / n) : (outcomeTurn ? Math.ceil(outcomeTurn * 2 / n) : null);
      job.results.push({ game: +m[1], winner, draw: !winnerName, ms: +m[2], rounds });
      maxTurn = 0; outcomeTurn = 0;
      job.summary = summarize(job);
      onResult();
    }
    if (/^Stopping slow match as draw/.test(t)) job.timeouts = (job.timeouts || 0) + 1;
  };
}

function summarize(job) {
  const per = job.decks.map((d, i) => {
    const wins = job.results.filter(r => r.winner === i);
    const rounds = wins.map(r => r.rounds).filter(Boolean);
    return { name: d.name, commander: d.commander, wins: wins.length, winRate: job.results.length ? wins.length / job.results.length : 0, avgWinRound: rounds.length ? +(rounds.reduce((a, b) => a + b, 0) / rounds.length).toFixed(1) : null, fastestWin: rounds.length ? Math.min(...rounds) : null };
  });
  const played = job.results.length;
  return { played, draws: job.results.filter(r => r.draw).length, avgSeconds: played ? Math.round(job.results.reduce((a, r) => a + r.ms, 0) / played / 1000) : 0, decks: per };
}

module.exports = { Forge, makeParser, summarize };
