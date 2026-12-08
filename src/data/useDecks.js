import { useEffect, useState } from 'react';
import { decks as staticDecks, players } from './index.js';
import { useAuth } from '../auth.jsx';

const POD = 'ktl-2026';
const WEEK = 7 * 24 * 3600 * 1000;
let cache = null;     // { at, data } shared by every page for this visit
let inflight = null;

async function fetchForum(apiUrl, force) {
  if (!force && cache && Date.now() - cache.at < 5 * 60 * 1000) return cache.data;
  if (!force && inflight) return inflight;
  inflight = fetch(`${apiUrl}/pods/${POD}/decks`).then(r => (r.ok ? r.json() : null)).catch(() => null)
    .then(d => { inflight = null; if (d) cache = { at: Date.now(), data: d }; return d; });
  return inflight;
}

// Every deck as an object: the hand-entered list plus anything new from the Discord decks forum.
// A forum deck whose Moxfield link is already in the list is not shown twice.
export function useDecks() {
  const { cfg } = useAuth();
  const [forum, setForum] = useState(cache ? cache.data : null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!cfg || !cfg.apiUrl) return;
    let live = true;
    fetchForum(cfg.apiUrl, tick > 0).then(d => { if (live && d) setForum(d); });
    return () => { live = false; };
  }, [cfg, tick]);

  const known = new Set();
  const byPlayer = Object.fromEntries(players.map(p => [p, staticDecks[p].map(([commander, name, link]) => {
    if (link) known.add(link);
    return { commander, name, link, owner: p };
  })]));
  const unassigned = [], hidden = [];
  for (const d of (forum && forum.decks) || []) {
    if (known.has(d.moxId)) continue;
    const deck = { commander: d.commander, name: d.name, link: d.moxId, owner: d.player || d.authorName || 'Unknown', ci: d.ci, art: d.art, artist: d.artist,
      fromDiscord: true, isNew: Date.now() - Date.parse(d.firstSeen || d.postedAt || 0) < WEEK, player: d.player, authorName: d.authorName, hidden: d.hidden };
    if (d.hidden) hidden.push(deck);
    else if (d.player && byPlayer[d.player]) byPlayer[d.player].push(deck);
    else unassigned.push(deck);
  }
  for (const p of players) byPlayer[p].sort((a, b) => Number(!!b.isNew) - Number(!!a.isNew));
  return { byPlayer, unassigned, hidden, lastCheck: forum ? forum.lastCheck : null, loaded: !!forum, refresh: () => setTick(t => t + 1) };
}
