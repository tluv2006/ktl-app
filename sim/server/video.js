// Renders a Forge game replay to MP4 on the server: frames are drawn with @napi-rs/canvas and piped
// into ffmpeg (H.264, yuv420p, faststart) so the file plays everywhere. Finished videos are cached on disk.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');

const RENDER_VERSION = 3; // bump when the look changes so cached videos are redrawn
const W = 1920, H = 1080, FPS = 30;
const SPEEDS = [800, 1600, 2600]; // ms per turn: Fast, Normal, Slow (same as the replay page)
const COLORS = ['#f4c34d', '#4ee6d0', '#ff5fa2', '#8fa8ff', '#61e48a', '#ff9b54'];
const C = { bg: '#0b0915', panel: '#1a1530', panel2: '#221c3d', line: '#3a2f63', text: '#ece8ff', muted: '#a49cc8', gold: '#f4c34d', red: '#ff6b6b', green: '#61e48a' };
const CARD = 488 / 680;
const UA = 'KTL-DeckLab/0.1 (homelab replay renderer)';

// Each weight is registered under its own family name: with one shared name Skia always picks the same file.
const FONT_DIR = process.env.FONT_DIR || path.join(__dirname, 'fonts');
for (const f of fs.existsSync(FONT_DIR) ? fs.readdirSync(FONT_DIR) : []) {
  const m = /^(\w+)-(\d+)\.ttf$/.exec(f);
  if (m) GlobalFonts.registerFromPath(path.join(FONT_DIR, f), m[1] + m[2]);
}
const font = (family, weight, size) => `${size}px ${family}${weight}, sans-serif`;
const F = {
  title: s => font('Cinzel', 700, s), label: s => font('Oxanium', 700, s),
  body: s => font('Inter', 500, s), semi: s => font('Inter', 600, s), bold: s => font('Inter', 700, s)
};

const HOW = { exiled: 'Exiled', destroyed: 'Destroyed', bounced: 'Bounced', 'died in combat': 'Killed', 'killed by damage': 'Killed', died: 'Dies', 'put into library': 'Tucked' };
function eventText(e, players) {
  const nm = i => (players && players[i] ? players[i].name : '');
  switch (e.type) {
    case 'counter': return ['Countered', `${e.card} counters ${e.target}`];
    case 'removal': return [HOW[e.how] || 'Removed', `${nm(e.victim)}'s ${e.card}${e.by ? ` (${e.by})` : ''}`];
    case 'poison': return ['Poison', `${nm(e.target)} +${e.n} poison (${e.total}/10)${e.card ? ` from ${e.card}` : e.combat ? ' in combat' : ''}`];
    case 'land': return ['Land', `plays ${e.card}`];
    case 'cast': return [e.commander ? 'Commander' : 'Cast', `casts ${e.card}`];
    case 'activate': return ['Ability', `activates ${e.card}`];
    case 'trigger': return ['Trigger', `${e.card} triggers`];
    case 'mana': return ['Ramp', `${e.card} adds ${e.n} mana`];
    case 'attack': return ['Attack', `${e.cards.join(', ')} → ${e.target}${(e.unblockable || []).length ? " (can't be blocked)" : ''}`];
    case 'block': return ['Block', e.cards ? `${e.cards.join(', ')} blocks ${e.target}` : e.text];
    case 'damage': return [e.self ? 'Self' : e.combat ? 'Combat' : 'Damage', `${e.card} deals ${e.n} to ${e.target}`];
    case 'life': return ['Life', `${e.from} → ${e.to}`];
    case 'leaves': return [e.to === 'Graveyard' ? 'Dies' : e.to, e.card];
    case 'discard': return ['Discard', e.card];
    case 'note': return ['Effect', e.text];
    default: return null;
  }
}

function fit(ctx, text, max) {
  text = String(text || '');
  if (ctx.measureText(text).width <= max) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ctx.measureText(text.slice(0, m) + '…').width <= max) lo = m; else hi = m - 1; }
  return text.slice(0, lo) + '…';
}
function rrect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function panel(ctx, x, y, w, h, border) {
  rrect(ctx, x, y, w, h, 16); ctx.fillStyle = C.panel; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = border || C.line; ctx.stroke();
}
function card(ctx, img, name, x, y, h, glow) {
  const w = h * CARD;
  ctx.save();
  if (glow) { ctx.shadowColor = glow; ctx.shadowBlur = 22; }
  rrect(ctx, x, y, w, h, h * 0.045); ctx.fillStyle = C.panel2; ctx.fill();
  ctx.restore();
  ctx.save(); rrect(ctx, x, y, w, h, h * 0.045); ctx.clip();
  if (img) ctx.drawImage(img, x, y, w, h);
  else { ctx.fillStyle = C.text; ctx.font = F.semi(Math.max(11, Math.round(h * 0.09))); ctx.fillText(fit(ctx, name, w - 8), x + 4, y + h * 0.15); }
  ctx.restore();
  if (glow) { rrect(ctx, x, y, w, h, h * 0.045); ctx.lineWidth = 3; ctx.strokeStyle = glow; ctx.stroke(); }
}
function cardRow(ctx, cards, x, y, maxW, h, imgs, glowOf) {
  const w = h * CARD, gap = 8;
  const step = cards.length > 1 ? Math.min(w + gap, (maxW - w) / (cards.length - 1)) : 0;
  cards.forEach((c, k) => card(ctx, imgs[c.name], c.name, x + k * step, y, h, glowOf(c)));
}

function lifeChart(ctx, players, at, x, y, w, h) {
  panel(ctx, x, y, w, h);
  ctx.fillStyle = C.muted; ctx.font = F.label(20); ctx.fillText('LIFE', x + 20, y + 32);
  const px = x + 50, py = y + 48, pw = w - 80, ph = h - 70;
  const n = Math.max(...players.map(p => p.byTurn.life.length), 2);
  const all = players.flatMap(p => p.byTurn.life).filter(v => v != null);
  const max = Math.max(1, ...all), min = Math.min(0, ...all);
  const X = i => px + (i / (n - 1)) * pw, Y = v => py + ph - ((v - min) / (max - min || 1)) * ph;
  ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(px, Y(0)); ctx.lineTo(px + pw, Y(0)); ctx.stroke();
  ctx.fillStyle = C.muted; ctx.font = F.body(16); ctx.fillText(String(max), x + 12, Y(max) + 5); ctx.fillText(String(min), x + 12, Y(min) + 5);
  ctx.strokeStyle = 'rgba(244,195,77,.6)'; ctx.beginPath(); ctx.moveTo(X(at), py - 6); ctx.lineTo(X(at), py + ph + 6); ctx.stroke();
  players.forEach((p, i) => {
    const v = p.byTurn.life;
    ctx.strokeStyle = COLORS[i % COLORS.length]; ctx.lineWidth = 3; ctx.beginPath();
    let started = false;
    v.forEach((val, k) => { if (k > at || val == null) return; if (!started) { ctx.moveTo(X(k), Y(val)); started = true; } else ctx.lineTo(X(k), Y(val)); });
    ctx.stroke();
    if (v[at] != null) { ctx.fillStyle = COLORS[i % COLORS.length]; ctx.beginPath(); ctx.arc(X(at), Y(v[at]), 6, 0, Math.PI * 2); ctx.fill(); }
  });
}

function background(ctx) {
  ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
  const g = ctx.createRadialGradient(W * 0.7, -100, 0, W * 0.7, -100, 1100);
  g.addColorStop(0, 'rgba(42,29,87,.9)'); g.addColorStop(1, 'rgba(42,29,87,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
}

// Turn feed geometry, shared by the drawing and by the frame loop (which needs to know how many lines can show).
const FEED = { x: 1290, y: 116, h: 600 };
function feedLines(game, at) {
  const t = game.turns[at];
  const combos = (game.combos || []).filter(c => c.assembledTurn === t.n);
  const lines = t.events.map(e => [e, eventText(e, game.players)]).filter(x => x[1]);
  const top = FEED.y + 78 + combos.length * 30;
  const room = Math.max(1, Math.floor((FEED.y + FEED.h - 20 - top) / 30));
  return { combos, lines, top, room, visible: Math.min(lines.length, room) };
}

// Draws turn `at` with the first `shown` feed lines visible.
function drawTurn(ctx, game, title, gameNo, imgs, at, shown) {
  const t = game.turns[at], players = game.players, prev = at > 0 ? game.turns[at - 1].board : null;
  background(ctx);

  ctx.fillStyle = C.text; ctx.font = F.title(40); ctx.fillText(fit(ctx, title, 1100), 40, 62);
  ctx.fillStyle = C.muted; ctx.font = F.label(22); ctx.fillText(`GAME ${gameNo}`, 40, 92);
  const who = players[t.player];
  ctx.textAlign = 'right';
  ctx.font = F.label(30); ctx.fillStyle = C.gold; ctx.fillText(`ROUND ${t.round} · TURN ${t.n}`, W - 40, 58);
  if (who) { ctx.font = F.semi(24); ctx.fillStyle = COLORS[t.player % COLORS.length]; ctx.fillText(`${who.name}'s turn`, W - 40, 92); }
  ctx.textAlign = 'left';

  const bx = 40, bw = 1220, top = 116, bottom = H - 30, gap = 14;
  const bh = (bottom - top - gap * (players.length - 1)) / players.length;
  players.forEach((p, i) => {
    const col = COLORS[i % COLORS.length];
    const y = top + i * (bh + gap), board = t.board[i] || [];
    const isNew = c => !prev || !(prev[i] || []).some(x => (c.id ? x.id === c.id : x.name === c.name && !x.id));
    panel(ctx, bx, y, bw, bh, col);
    ctx.fillStyle = col; ctx.font = F.label(26); ctx.fillText(fit(ctx, p.name, 640), bx + 20, y + 38);
    ctx.fillStyle = C.muted; ctx.font = F.body(18); ctx.fillText(fit(ctx, p.commander || '', 640), bx + 20, y + 62);
    const out = p.eliminated && t.n >= p.eliminated.turn && !p.won;
    ctx.textAlign = 'right';
    ctx.fillStyle = C.muted; ctx.font = F.label(16); ctx.fillText('LIFE', bx + bw - 110, y + 46);
    ctx.fillStyle = out ? C.red : C.text; ctx.font = F.label(52); ctx.fillText(String(t.life[i] ?? ''), bx + bw - 20, y + 58);
    const poison = t.zones && t.zones[i] && t.zones[i].poison != null ? t.zones[i].poison : (p.byTurn.poison || [])[at];
    if (poison) { ctx.fillStyle = C.green; ctx.font = F.label(16); ctx.fillText('POISON', bx + bw - 190, y + 30); ctx.font = F.label(32); ctx.fillText(`${poison}/10`, bx + bw - 190, y + 62); }
    ctx.textAlign = 'left';
    const lands = board.filter(x => x.land), other = board.filter(x => !x.land);
    const glowOf = c => (isNew(c) ? col : null);
    const inner = bh - 84, permH = Math.min(260, inner * 0.66), landH = Math.min(120, inner - permH - 12);
    if (other.length) cardRow(ctx, other, bx + 20, y + 76, bw - 40, permH, imgs, glowOf);
    else { ctx.fillStyle = C.muted; ctx.font = F.body(18); ctx.fillText('No permanents yet.', bx + 20, y + 76 + 30); }
    if (lands.length && landH > 30) cardRow(ctx, lands, bx + 20, y + 76 + permH + 12, bw - 40, landH, imgs, glowOf);
    if (out) { ctx.fillStyle = 'rgba(11,9,21,.6)'; rrect(ctx, bx, y, bw, bh, 16); ctx.fill(); ctx.fillStyle = C.red; ctx.font = F.label(44); ctx.textAlign = 'center'; ctx.fillText('ELIMINATED', bx + bw / 2, y + bh / 2 + 14); ctx.textAlign = 'left'; }
  });

  const fx = FEED.x, fy = FEED.y, fw = W - fx - 40, fh = FEED.h;
  panel(ctx, fx, fy, fw, fh);
  ctx.fillStyle = C.text; ctx.font = F.title(28); ctx.fillText(`Turn ${t.n}`, fx + 20, fy + 42);
  const big = game.bigTurns.filter(b => b.turn === t.n).sort((a, b) => b.damage - a.damage)[0];
  if (big) { ctx.fillStyle = C.gold; ctx.font = F.label(18); ctx.fillText(`BIG TURN${big.damage ? ` · ${big.damage} DMG` : ''}`, fx + 170, fy + 40); }
  const { combos, lines, top: feedTop, room } = feedLines(game, at);
  let ly = fy + 78;
  for (const c of combos) { ctx.fillStyle = C.green; ctx.font = F.bold(18); ctx.fillText(fit(ctx, `Combo: ${c.uses.join(' + ')}`, fw - 40), fx + 20, ly); ly += 30; }
  ly = feedTop;
  for (let k = 0; k < Math.min(shown, room, lines.length); k++) {
    const [e, [tag, text]] = lines[k];
    const last = k === room - 1 && lines.length > room;
    const col = e.p >= 0 ? COLORS[e.p % COLORS.length] : null;
    ctx.font = F.label(15);
    const tw = ctx.measureText(tag.toUpperCase()).width + 14;
    rrect(ctx, fx + 20, ly - 18, tw, 24, 6); ctx.fillStyle = col ? col + '33' : C.panel2; ctx.fill();
    ctx.fillStyle = col || C.muted; ctx.fillText(tag.toUpperCase(), fx + 27, ly);
    ctx.fillStyle = C.text; ctx.font = F.body(18);
    ctx.fillText(fit(ctx, last ? `+${lines.length - room + 1} more` : text, fw - tw - 50), fx + 30 + tw, ly);
    ly += 30;
  }
  if (!lines.length) { ctx.fillStyle = C.muted; ctx.font = F.body(18); ctx.fillText('Nothing happened this turn.', fx + 20, ly); }

  lifeChart(ctx, players, at, fx, fy + fh + 14, fw, H - 30 - (fy + fh + 14));
}

function drawEnd(ctx, game) {
  ctx.fillStyle = 'rgba(11,9,21,.78)'; ctx.fillRect(0, 0, W, H);
  const w = game.players.findIndex(p => p.won);
  ctx.textAlign = 'center';
  ctx.fillStyle = w >= 0 ? COLORS[w % COLORS.length] : C.text; ctx.font = F.title(84);
  ctx.fillText(w >= 0 ? `${game.players[w].name} wins` : 'Draw', W / 2, H / 2);
  ctx.fillStyle = C.muted; ctx.font = F.label(30);
  const last = game.turns[game.turns.length - 1];
  ctx.fillText(`ROUND ${last.round} · ${game.turns.length} TURNS`, W / 2, H / 2 + 60);
  ctx.textAlign = 'left';
}

class Videos {
  constructor({ games, dataDir, ffmpeg = process.env.FFMPEG || 'ffmpeg' }) {
    Object.assign(this, { games, ffmpeg });
    this.dir = path.join(dataDir, 'videos');
    this.imgDir = path.join(dataDir, 'card-img');
    fs.mkdirSync(this.dir, { recursive: true }); fs.mkdirSync(this.imgDir, { recursive: true });
    this.jobs = new Map(); // key -> { status, progress, error }
    this.queue = Promise.resolve(); // one render at a time: it's CPU heavy
  }
  static speed(v) { const n = +v; return SPEEDS.includes(n) ? n : 1600; }
  key(id, n, speed) { return `${id}-g${n}-s${speed}-v${RENDER_VERSION}`.replace(/[^\w.-]/g, '_'); }
  file(key) { return path.join(this.dir, key + '.mp4'); }

  state(id, n, speed) {
    const key = this.key(id, n, speed);
    if (fs.existsSync(this.file(key))) return { status: 'done', progress: 1 };
    return this.jobs.get(key) || { status: 'none', progress: 0 };
  }

  start(id, n, speed) {
    const key = this.key(id, n, speed);
    const s = this.state(id, n, speed);
    if (s.status === 'done' || s.status === 'queued' || s.status === 'rendering') return s;
    const job = { status: 'queued', progress: 0 };
    this.jobs.set(key, job);
    this.queue = this.queue.then(async () => {
      job.status = 'rendering';
      try { await this.render(id, n, speed, this.file(key), p => { job.progress = p; }); this.jobs.delete(key); }
      catch (e) { job.status = 'error'; job.error = e.message; console.error('video render failed', key, e); }
    });
    return job;
  }

  // Card art from Scryfall's CDN, cached on disk.
  async image(url) {
    if (!url) return null;
    const f = path.join(this.imgDir, crypto.createHash('sha1').update(url).digest('hex') + '.jpg');
    try {
      if (!fs.existsSync(f)) {
        const r = await fetch(url, { headers: { 'User-Agent': UA } });
        if (!r.ok) return null;
        fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
      }
      return await loadImage(fs.readFileSync(f));
    } catch { return null; }
  }

  async render(id, n, speed, out, onProgress) {
    const run = await this.games.build(id);
    const game = run && run.games.find(g => g.game === +n);
    if (!game) throw new Error('No such game');
    const title = run.decks.map(d => d.name).join(' vs ');

    const names = [...new Set(game.turns.flatMap(t => t.board.flat().map(x => x.name)))];
    const imgs = {};
    for (let i = 0; i < names.length; i += 6) {
      await Promise.all(names.slice(i, i + 6).map(async nm => { imgs[nm] = await this.image(run.images[nm] && run.images[nm].img); }));
    }

    const canvas = createCanvas(W, H), ctx = canvas.getContext('2d');
    const tmp = out + '.part';
    const ff = spawn(this.ffmpeg, ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-f', 'mp4', tmp], { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    ff.stderr.on('data', d => { stderr += d; });
    ff.stdin.on('error', () => {}); // EPIPE if ffmpeg dies; the exit code below carries the real error
    const exited = new Promise((res, rej) => { ff.on('error', rej); ff.on('close', code => (code === 0 ? res() : rej(new Error('ffmpeg failed: ' + (stderr.trim().split('\n').pop() || 'exit ' + code))))); });
    exited.catch(() => {}); // surfaced below
    const write = buf => (ff.stdin.write(buf) ? null : new Promise(r => ff.stdin.once('drain', r)));

    const perTurn = Math.max(1, Math.round((speed / 1000) * FPS)), endFrames = 3 * FPS;
    const total = game.turns.length * perTurn + endFrames;
    let f = 0, lastKey = null, buf = null;
    const frame = async (key, draw) => {
      if (key !== lastKey) { draw(); buf = Buffer.from(ctx.getImageData(0, 0, W, H).data.buffer); lastKey = key; }
      const w = write(buf); if (w) await Promise.race([w, exited]);
      if (++f % 30 === 0) onProgress(f / total);
    };
    try {
      for (let at = 0; at < game.turns.length; at++) {
        const { visible } = feedLines(game, at);
        for (let k = 0; k < perTurn; k++) {
          // Feed lines appear one by one over the first 60% of the turn.
          const shown = Math.ceil(visible * Math.min(1, (k + 1) / (perTurn * 0.6)));
          await frame(`${at}:${shown}`, () => drawTurn(ctx, game, title, n, imgs, at, shown));
        }
      }
      await frame('end', () => { drawTurn(ctx, game, title, n, imgs, game.turns.length - 1, Infinity); drawEnd(ctx, game); });
      for (let k = 1; k < endFrames; k++) await frame('end');
      ff.stdin.end();
      await exited;
      fs.renameSync(tmp, out);
      onProgress(1);
    } catch (e) {
      ff.kill('SIGKILL');
      fs.rmSync(tmp, { force: true });
      throw e;
    }
  }
}

module.exports = { Videos, SPEEDS };
