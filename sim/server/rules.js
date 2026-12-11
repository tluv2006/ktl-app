// Card rulings and Comprehensive Rules text for the replay viewer.
// Source: the mtg-mcp server on the homelab (github.com/nathanmartins/mtg-mcp, Streamable HTTP via mcp-proxy),
// set with MTG_MCP_URL. If it can't be reached, rulings fall back to Scryfall and rule text is left out.
const fs = require('fs');
const path = require('path');

// Rules terms worth explaining when they show up on a card or in a game. Matched as whole words in Oracle text.
const TERMS = ['Flying', 'Reach', 'Menace', 'Trample', 'Deathtouch', 'Lifelink', 'First Strike', 'Double Strike', 'Vigilance', 'Haste',
  'Hexproof', 'Shroud', 'Ward', 'Indestructible', 'Protection', 'Defender', 'Flash', 'Infect', 'Toxic', 'Poisonous', 'Proliferate',
  'Wither', 'Shadow', 'Horsemanship', 'Fear', 'Intimidate', 'Skulk', 'Landwalk', 'Cascade', 'Storm', 'Convoke', 'Delve', 'Flashback',
  'Kicker', 'Cycling', 'Equip', 'Annihilator', 'Persist', 'Undying', 'Phasing', 'Amass', 'Surveil', 'Scry', 'Mill', 'Investigate', 'Sacrifice',
  'Exile', 'Counter', 'Regenerate', 'Fight', 'Goad', 'Monarch', 'Treasure', 'Food', 'Clue', 'Myriad', 'Afflict', 'Partner', 'Prowess', 'Ninjutsu'];
// Game situations that have their own rules, for terms that are not single keywords.
const SITUATIONS = {
  'Poison counters': { rule: '104.3d', glossary: 'Poison Counter' },
  'Commander damage': { rule: '903.10a' },
  "Can't be blocked": { rule: '509.1b' },
  'Combat damage': { rule: '510.1' },
  'State-based actions': { rule: '704.5' }
};

function textOf(res) {
  const c = res && res.content;
  return Array.isArray(c) ? c.filter(x => x.type === 'text').map(x => x.text).join('\n') : '';
}

// "1. **2011-01-01 00:00:00 -0800 UTC-8** (wotc)\n   text" -> [{ date, source, text }]
function parseRulings(md) {
  const out = [];
  const re = /^\s*\d+\.\s+\*\*(\d{4}-\d{2}-\d{2})[^*]*\*\*\s*\(([^)]*)\)\s*\n([\s\S]*?)(?=\n\s*\d+\.\s+\*\*|$)/gm;
  let m;
  while ((m = re.exec(md))) out.push({ date: m[1], source: m[2], text: m[3].replace(/\s+/g, ' ').trim() });
  return out;
}

function termsIn(oracle) {
  const t = String(oracle || '');
  // "Counter" only for counterspell wording, not "+1/+1 counter" or "hit counter".
  const found = TERMS.filter(k => k !== 'Counter' && new RegExp(`\\b${k.replace(/ /g, '\\s')}\\b`, 'i').test(t));
  if (/\bcounter (?:target|that|it|all|up to)\b/i.test(t)) found.push('Counter');
  if (/can't be blocked/i.test(t)) found.push("Can't be blocked");
  if (/poison counter/i.test(t)) found.push('Poison counters');
  return [...new Set(found)];
}

class Rules {
  constructor({ url = process.env.MTG_MCP_URL || '', cards = null, dataDir = '' } = {}) {
    this.url = url;
    this.cards = cards;
    this.session = null;
    this.id = 1;
    this.file = dataDir ? path.join(dataDir, 'rules-cache.json') : '';
    this.cache = {};
    try { if (this.file) this.cache = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* first run */ }
    this.lastError = '';
  }
  save() { if (!this.file) return; clearTimeout(this.t); this.t = setTimeout(() => { try { fs.writeFileSync(this.file, JSON.stringify(this.cache)); } catch { /* best effort */ } }, 500); }

  async rpc(method, params, notify) {
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
    if (this.session) headers['mcp-session-id'] = this.session;
    const body = notify ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id: this.id++, method, params };
    const r = await fetch(this.url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
    const sid = r.headers.get('mcp-session-id');
    if (sid) this.session = sid;
    if (notify) return null;
    if (!r.ok) { const e = new Error(`mtg-mcp ${r.status}`); e.status = r.status; throw e; }
    const text = await r.text();
    // Either plain JSON or a server-sent-events stream whose "data:" lines carry the JSON-RPC answer.
    const msgs = /^\s*\{/.test(text) ? [text] : text.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trim());
    for (const m of msgs) { try { const j = JSON.parse(m); if (j.id === body.id) { if (j.error) throw new Error(j.error.message || 'mtg-mcp error'); return j.result; } } catch (e) { if (!(e instanceof SyntaxError)) throw e; } }
    throw new Error('mtg-mcp sent no answer');
  }
  async connect() {
    this.session = null;
    await this.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ktl-deck-lab', version: '1' } });
    await this.rpc('notifications/initialized', {}, true);
  }
  // One tool call, cached. A lost session (proxy restart) gets one reconnect.
  async tool(name, args) {
    if (!this.url) throw new Error('No rules server set (MTG_MCP_URL).');
    const key = name + ':' + JSON.stringify(args);
    if (this.cache[key]) return this.cache[key];
    let res;
    try {
      if (!this.session) await this.connect();
      res = await this.rpc('tools/call', { name, arguments: args });
    } catch (e) {
      if (e.status === 400 || e.status === 404) { await this.connect(); res = await this.rpc('tools/call', { name, arguments: args }); }
      else { this.lastError = e.message; throw e; }
    }
    const text = textOf(res);
    if (res && res.isError) throw new Error(text || 'mtg-mcp tool error');
    this.lastError = '';
    this.cache[key] = text; this.save();
    return text;
  }

  async status() {
    if (!this.url) return { ok: false, url: '', error: 'MTG_MCP_URL is not set' };
    try { await this.tool('get_glossary_term', { term: 'Commander' }); return { ok: true, url: this.url }; }
    catch (e) { return { ok: false, url: this.url, error: e.message }; }
  }

  async scryfallRulings(name) {
    if (!this.cards) return [];
    const c = await this.cards.call('/cards/named?exact=' + encodeURIComponent(name));
    if (!c || !c.rulings_uri) return [];
    const r = await this.cards.call(new URL(c.rulings_uri).pathname);
    return ((r && r.data) || []).map(x => ({ date: x.published_at, source: x.source, text: x.comment }));
  }

  // { name, oracle, type, rulings: [{date, source, text}], terms: [names], source }
  async card(name) {
    let info = null;
    try { info = this.cards ? (await this.cards.lookup([name])).cards[name.toLowerCase()] : null; } catch { /* offline */ }
    const oracle = info ? [info.oracle_text, ...(info.faces || []).map(f => f.oracle_text)].filter(Boolean).join('\n') : '';
    const out = { name: info ? info.name : name, type: info ? info.type_line : '', oracle, rulings: [], terms: termsIn(oracle), source: '' };
    try { out.rulings = parseRulings(await this.tool('get_card_rulings', { name: out.name })); out.source = 'mtg-mcp'; }
    catch (e) {
      try { out.rulings = await this.scryfallRulings(out.name); out.source = 'scryfall'; out.note = 'The rules server could not be reached, so these rulings came straight from Scryfall.'; }
      catch { out.error = e.message; }
    }
    return out;
  }

  // { term, glossary, rule, text }: the glossary entry, then the full rule it points to.
  async term(term) {
    const sit = SITUATIONS[term];
    let glossary = '', rule = sit ? sit.rule : '';
    const g = sit ? sit.glossary : term;
    if (g) {
      try { glossary = (await this.tool('get_glossary_term', { term: g })).replace(/^#.*\n+/, '').trim(); } catch { /* not every term is in the glossary */ }
      if (!rule) { const m = /rules? (\d{3}\.\d+[a-z]?)/.exec(glossary); if (m) rule = m[1]; }
    }
    if (!rule && !glossary) {
      const hits = await this.tool('search_rules', { keyword: term, limit: 1 });
      const m = /(\d{3}\.\d+[a-z]?)/.exec(hits); if (m) rule = m[1];
    }
    const text = rule ? (await this.tool('get_rule', { rule })).replace(/^#.*\n+/, '').trim() : '';
    return { term, glossary, rule, text };
  }
}

module.exports = { Rules, parseRulings, termsIn, TERMS, SITUATIONS };
