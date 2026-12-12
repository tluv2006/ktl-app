// Reads ManaBox and Moxfield collection CSV exports in the browser. Same rules as parseCollectionCsv in api/playervault.js.
export function normFinish(f) {
  const s = String(f || '').toLowerCase().replace(/[^a-z]/g, '');
  if (s.startsWith('etch')) return 'etched';
  if (s === 'foil' || s === 'yes' || s === 'true' || s === 'f') return 'foil';
  return 'nonfoil';
}
function csvRows(text) {
  const out = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out.filter(r => r.some(c => c.trim()));
}
export function parseCollectionCsv(text) {
  const rows = csvRows(String(text || '').replace(/^﻿/, ''));
  if (rows.length < 2) return { format: '', cards: [] };
  const h = rows[0].map(s => s.trim().toLowerCase());
  const col = (...names) => names.map(n => h.indexOf(n)).find(i => i >= 0);
  const iName = col('name', 'card name'), iSet = col('set code', 'edition', 'set'), iNum = col('collector number', 'number', 'card number'),
    iFoil = col('foil', 'finish', 'printing'), iQty = col('quantity', 'count', 'qty'), iSid = col('scryfall id', 'scryfall_id'), iTrade = col('tradelist count');
  if (iName === undefined) return { format: '', cards: [] };
  const format = h.includes('manabox id') ? 'ManaBox' : h.includes('tradelist count') ? 'Moxfield' : 'CSV';
  const cards = rows.slice(1).map(r => ({
    name: (r[iName] || '').trim(), set: iSet !== undefined ? (r[iSet] || '').trim() : '', number: iNum !== undefined ? (r[iNum] || '').trim() : '',
    finish: normFinish(iFoil !== undefined ? r[iFoil] : ''), qty: parseInt(iQty !== undefined ? r[iQty] : '1', 10) || 1,
    scryfallId: iSid !== undefined ? (r[iSid] || '').trim() : '', tradelist: iTrade !== undefined ? parseInt(r[iTrade], 10) > 0 : false
  })).filter(c => c.name);
  return { format, cards };
}
export const FINISH = { nonfoil: 'Nonfoil', foil: 'Foil', etched: 'Etched foil' };
export const errMsg = (e) => { let m = String(e.message || e); try { m = JSON.parse(m).error || m; } catch { /* plain text */ } return m; };
