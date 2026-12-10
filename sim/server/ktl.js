// Keeps Deck Lab's battle decks in step with the decks posted in the KTL Discord decks forum (as listed on the site).
const { fetchMoxfield, toForgeDck, slug } = require('./decks');
const fs = require('fs');
const path = require('path');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const DAY = 864e5;

class KtlSync {
  constructor({ store, cards, forge, apiUrl, pod, fetchMox = fetchMoxfield, gapMs = 1500 }) {
    Object.assign(this, { store, cards, forge, apiUrl, pod, fetchMox, gapMs });
    this.last = null; this.running = null;
  }
  idFor(moxId) { return 'ktl-' + String(moxId).replace(/[^\w-]/g, ''); }
  async siteDecks() {
    const r = await fetch(`${this.apiUrl}/pods/${this.pod}/decks`);
    if (!r.ok) throw new Error('KTL site said ' + r.status);
    return ((await r.json()).decks || []).filter(d => d.moxId && !d.hidden);
  }
  run(opts = {}) {
    if (!this.running) this.running = this._run(opts).finally(() => { this.running = null; });
    return this.running;
  }
  async _run({ force = false } = {}) {
    const out = { started: new Date().toISOString(), listed: 0, added: 0, refreshed: 0, kept: 0, needsList: 0, removed: 0, errors: [] };
    try {
      const listed = await this.siteDecks();
      out.listed = listed.length;
      const keep = new Set();
      let first = true;
      for (const d of listed) {
        const id = this.idFor(d.moxId);
        keep.add(id);
        const prev = this.store.get(id);
        const meta = { id, name: d.name || (prev && prev.name) || d.commander, player: d.player || d.authorName || (prev && prev.player) || '', art: d.art || '', ci: d.ci || '', source: { type: 'ktl', moxId: d.moxId, url: `https://moxfield.com/decks/${d.moxId}` } };
        const fresh = prev && prev.status === 'ok' && prev.fetchedAt && Date.now() - Date.parse(prev.fetchedAt) < DAY;
        if (fresh && !force) { this.store.save({ ...prev, ...meta, name: prev.manualName ? prev.name : meta.name }); out.kept++; continue; }
        if (!first) await sleep(this.gapMs);
        first = false;
        try {
          const m = await this.fetchMox(d.moxId);
          this.store.save({ ...(prev || {}), ...meta, commanders: m.commanders, main: m.main, status: 'ok', fetchedAt: new Date().toISOString(), error: '' });
          prev ? out.refreshed++ : out.added++;
        } catch (e) {
          if (prev && prev.status === 'ok') { this.store.save({ ...prev, ...meta }); out.kept++; }
          else {
            this.store.save({ ...(prev || {}), ...meta, commanders: (prev && prev.commanders && prev.commanders.length) ? prev.commanders : [{ qty: 1, name: d.commander }], main: (prev && prev.main) || [], status: 'needs-list', error: e.message });
            out.needsList++;
          }
          out.errors.push(`${d.name}: ${e.message}`);
        }
      }
      for (const d of this.store.all()) if (d.source && d.source.type === 'ktl' && !keep.has(d.id)) { this.store.remove(d.id); out.removed++; }
      await this.exportAll(out);
    } catch (e) { out.errors.push(e.message); }
    out.finished = new Date().toISOString();
    this.last = out;
    return out;
  }
  // Every playable deck goes into Forge's Commander folder: "KTL - Player - Deck" for battle decks, "Lab - Player - Deck" for test decks.
  async exportAll(out = {}) {
    const dir = path.join(this.forge.userDir, 'decks', 'commander');
    fs.mkdirSync(dir, { recursive: true });
    const want = new Set();
    for (const d of this.store.all()) {
      if (d.status === 'needs-list' || !d.main || !d.main.length) continue;
      const { cards } = await this.cards.lookup([...d.commanders, ...d.main].map(c => c.name));
      const label = `${d.source && d.source.type === 'ktl' ? 'KTL' : 'Lab'} - ${d.player || 'Unassigned'} - ${d.name}`;
      const file = `${slug(label)}.dck`;
      want.add(file);
      fs.writeFileSync(path.join(dir, file), toForgeDck({ ...d, name: label }, cards));
    }
    for (const f of fs.readdirSync(dir)) if (/^(ktl|lab)-.*\.dck$/.test(f) && !want.has(f)) fs.unlinkSync(path.join(dir, f));
    out.forgeDecks = want.size;
    return want.size;
  }
}
module.exports = { KtlSync };
