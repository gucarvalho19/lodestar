'use strict';
/**
 * Official Currency Exchange history (GGG): the pure part, with no Electron and no network, so scripts/test-currency-exchange.mjs
 * can test it. Hour math, the compact copy kept on disk, the price of each item and the rate-limit headers.
 *
 * What one digest is (observed 2026-12-07, see docs/pesquisa/apis-oficiais-poe2.md): GET .../poe2/<X> answers the hour [X, X+1h)
 * with next_change_id = X+1h; the hour still open answers 404 with next_change_id = X. Each market is a pair of base item ids
 * ("Metadata/Items/..."), per league, with volume_traded, lowest/highest_stock and lowest/highest_ratio of each side. The ratios
 * are whole-number pairs as in the game (e.g. {Divine: 1, Exalted: 477}); a market with no trades has ratio 0:0.
 */

const HOUR = 3600;
/** Version of the compact copy on disk: another number = the file is thrown away and downloaded again. */
const FORMAT = 1;

/** Base item ids of the currencies used as price references (Divine Orb, Exalted Orb, Chaos Orb). */
const REF = {
  divine: 'Metadata/Items/Currency/CurrencyModValues',
  exalted: 'Metadata/Items/Currency/CurrencyAddModToRare',
  chaos: 'Metadata/Items/Currency/CurrencyRerollRare',
};
const REF_IDS = new Set(Object.values(REF));

/** Columns of one market in the compact copy: item a, item b, then each field for a and for b. */
const A = 0;
const VOL = 2;
const LOW_STOCK = 4;
const HIGH_STOCK = 6;
const LOW_RATIO = 8;
const HIGH_RATIO = 10;

/** Start (unix s) of the hour that contains `sec`. */
const hourOf = (sec) => Math.floor(sec / HOUR) * HOUR;

/**
 * Newest hour whose digest should already be out at `nowSec` (server time). The digest of [X, X+1h) shows up a few minutes
 * after X+1h (observed: 3:18 to 5:09), so the hour that just closed only counts `readySec` after it closed.
 */
function latestPublishedHour(nowSec, readySec) {
  return hourOf(nowSec - readySec) - HOUR;
}

/**
 * The digest as it is kept (about 10% of the original size): item ids listed once, each market as 12 numbers.
 * Nothing personal is in it: only leagues, item ids and totals of the hour.
 */
function compactHour(raw, id) {
  if (!raw || !Array.isArray(raw.markets)) throw new Error('digest without markets');
  const items = [];
  const index = new Map();
  const ix = (p) => {
    let i = index.get(p);
    if (i === undefined) {
      i = items.length;
      items.push(p);
      index.set(p, i);
    }
    return i;
  };
  const num = (o, k) => {
    const v = Number(o?.[k]);
    return Number.isFinite(v) && v >= 0 ? v : 0;
  };
  const leagues = {};
  for (const m of raw.markets) {
    const pair = Array.isArray(m?.market_pair) ? m.market_pair : String(m?.market_id ?? '').split('|');
    if (pair.length !== 2 || typeof m?.league !== 'string' || typeof pair[0] !== 'string' || typeof pair[1] !== 'string') continue;
    const [a, b] = pair;
    const row = [ix(a), ix(b)];
    for (const field of ['volume_traded', 'lowest_stock', 'highest_stock', 'lowest_ratio', 'highest_ratio']) row.push(num(m[field], a), num(m[field], b));
    (leagues[m.league] ??= []).push(row);
  }
  return { v: FORMAT, id, next: Number(raw.next_change_id) || 0, items, leagues };
}

/** Is this a compact copy of hour `id` in the current format? */
function isCompact(c, id) {
  return !!c && c.v === FORMAT && c.id === id && Array.isArray(c.items) && !!c.leagues && typeof c.leagues === 'object';
}

/**
 * Prices of one league in one hour, in Divine.
 *
 * Price of a pair = total of one side / total of the other (volume_traded): that is the average of every trade of the hour
 * weighted by its size. lowest_ratio and highest_ratio are only the extremes of the hour (one odd trade moves them), so they
 * become the "range", not the price.
 *
 * 1) Value of the references: Divine = 1; Exalted and Chaos from their markets with Divine (or with each other, if one is missing).
 * 2) Item X: every market of X against a reference R with known value and with trades:
 *      price(X) = Σ volume(R) × value(R) / Σ volume(X)
 *    i.e. all the Divine-value paid for X in the hour over all the X traded. Markets between two other items are left out
 *    (few, and with no reference to convert).
 * Items without a name in `names` stay under their id (and are listed in `unmapped`).
 */
function aggregateHour(hour, league, names) {
  const rows = hour?.leagues?.[league];
  if (!rows) return null;
  const ids = hour.items;
  const value = new Map([[REF.divine, 1]]);
  const learn = (r) => {
    const a = ids[r[A]];
    const b = ids[r[A + 1]];
    if (!REF_IDS.has(a) || !REF_IDS.has(b) || !(r[VOL] > 0 && r[VOL + 1] > 0)) return;
    if (value.has(a) && !value.has(b)) value.set(b, (r[VOL] * value.get(a)) / r[VOL + 1]);
    else if (value.has(b) && !value.has(a)) value.set(a, (r[VOL + 1] * value.get(b)) / r[VOL]);
  };
  // Direct markets with Divine first, then whatever is left (e.g. Chaos only traded against Exalted).
  for (const r of rows) if (ids[r[A]] === REF.divine || ids[r[A + 1]] === REF.divine) learn(r);
  for (const r of rows) learn(r);

  const out = new Map();
  const unmapped = new Set();
  const entry = (id) => {
    const name = names[id];
    if (!name) unmapped.add(id);
    const key = (name || id).toLowerCase();
    let e = out.get(key);
    if (!e) out.set(key, (e = { name: name || id, qty: 0, value: 0, stockLo: 0, stockHi: 0, top: null, fixed: null }));
    return e;
  };
  /** Units of `ref` per unit of the item, from the whole-number ratios (0:0 = no trade). */
  const ratio = (r, side, col) => (r[col + side] > 0 && r[col + 1 - side] > 0 ? r[col + 1 - side] / r[col + side] : null);
  const range = (r, side, ref) => {
    const v = [ratio(r, side, LOW_RATIO), ratio(r, side, HIGH_RATIO)].filter((x) => x !== null);
    return v.length ? { ref, lo: Math.min(...v), hi: Math.max(...v) } : null;
  };

  for (const r of rows) {
    for (const side of [0, 1]) {
      const x = ids[r[A + side]];
      const ref = ids[r[A + 1 - side]];
      if (REF_IDS.has(x)) continue;
      const rv = value.get(ref);
      if (rv === undefined) continue;
      const e = entry(x);
      e.stockLo += r[LOW_STOCK + side];
      e.stockHi += r[HIGH_STOCK + side];
      const vx = r[VOL + side];
      const vr = r[VOL + 1 - side];
      if (!(vx > 0 && vr > 0)) continue;
      e.qty += vx;
      e.value += vr * rv;
      // The range shown is the one of the market where the most value changed hands.
      if (!e.top || vr * rv > e.top.w) e.top = { w: vr * rv, range: range(r, side, ref) };
    }
  }

  // The references themselves: price fixed by step 1; volume, stock and range of their market with Divine
  // (Divine: its market with Exalted, so its range reads "Exalted per Divine").
  for (const [id, v] of value) {
    const other = id === REF.divine ? REF.exalted : REF.divine;
    const r = rows.find((m) => (ids[m[A]] === id && ids[m[A + 1]] === other) || (ids[m[A]] === other && ids[m[A + 1]] === id));
    const e = entry(id);
    e.fixed = v;
    if (!r) continue;
    const side = ids[r[A]] === id ? 0 : 1;
    e.qty = r[VOL + side];
    e.value = e.qty * v;
    e.stockLo = r[LOW_STOCK + side];
    e.stockHi = r[HIGH_STOCK + side];
    e.top = { w: e.value, range: range(r, side, other) };
  }
  return { value, items: out, unmapped };
}

/** Price in Divine of one entry of aggregateHour, or null when it had no trades in that hour. */
function priceOf(e) {
  if (!e) return null;
  if (e.fixed !== null) return e.fixed;
  return e.qty > 0 ? e.value / e.qty : null;
}

/**
 * What the Economy tab shows for one league, from the hours in the window (compact copies, oldest first; the last one is
 * the newest hour available). Each item gets the price of the newest hour in which it was traded and the series of the
 * window in Divine (null = no trades that hour); `exValue` (Divine per Exalted, per hour) lets the screen show a series
 * in Exalted (Divine itself is always 1 Divine).
 */
function summarize(hours, league, names) {
  const latest = hours[hours.length - 1];
  const per = hours.map((h) => aggregateHour(h, league, names));
  const keys = new Set();
  const unmapped = new Set();
  for (const p of per) {
    if (!p) continue;
    for (const k of p.items.keys()) keys.add(k);
    for (const u of p.unmapped) unmapped.add(u);
  }
  const items = {};
  for (const k of keys) {
    const series = per.map((p) => {
      const v = priceOf(p?.items.get(k));
      return v === null ? null : round(v);
    });
    let i = series.length - 1;
    while (i >= 0 && series[i] === null) i--;
    if (i < 0) continue; // stock only, never traded in the window
    const e = per[i].items.get(k);
    const exValue = per[i].value.get(REF.exalted);
    const div = priceOf(e);
    const r = e.top?.range;
    items[k] = {
      name: e.name,
      div: round(div),
      ex: exValue ? round(div / exValue) : null,
      volume: e.qty,
      value: round(e.value),
      stock: [e.stockLo, e.stockHi],
      range: r ? { ref: names[r.ref] || r.ref, lo: round(r.lo), hi: round(r.hi) } : null,
      at: hours[i].id,
      series,
    };
  }
  return {
    hour: latest ? latest.id : 0,
    hours: hours.map((h) => h.id),
    exValue: per.map((p) => {
      const v = p?.value.get(REF.exalted);
      return v ? round(v) : null;
    }),
    found: per.some(Boolean),
    leagues: latest ? Object.keys(latest.leagues).sort() : [],
    items,
    unmapped: [...unmapped].sort(),
  };
}

/** Six significant digits are plenty for the screen and keep the reply small. */
function round(v) {
  return v === 0 || !Number.isFinite(v) ? v : Number(v.toPrecision(6));
}

/** Retry-After in ms: seconds or an HTTP date (0 when absent or invalid). */
function retryAfterMs(value, nowMs) {
  if (!value) return 0;
  const s = Number(value);
  if (Number.isFinite(s)) return Math.max(0, s * 1000);
  const d = Date.parse(value);
  return Number.isFinite(d) ? Math.max(0, d - nowMs) : 0;
}

/**
 * How long to wait (ms) before the next request, from the headers of a response (GGG format, D-IDX):
 * Retry-After; X-Rate-Limit-Rules with X-Rate-Limit-<rule> "max:period:restriction" and X-Rate-Limit-<rule>-State
 * "hits:period:active restriction". A rule already at its maximum waits its whole period. 0 = free.
 * `get(name)` reads one header (lowercase name).
 */
function rateLimitWaitMs(get, nowMs) {
  let wait = retryAfterMs(get('retry-after'), nowMs);
  const rules = String(get('x-rate-limit-rules') || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  for (const n of rules) {
    const limits = String(get(`x-rate-limit-${n}`) || '').split(',');
    const states = String(get(`x-rate-limit-${n}-state`) || '').split(',');
    limits.forEach((part, i) => {
      const [max, period] = part.split(':').map(Number);
      const [hits, , restricted] = (states[i] || '').split(':').map(Number);
      if (restricted > 0) wait = Math.max(wait, restricted * 1000);
      else if (max > 0 && period > 0 && hits >= max) wait = Math.max(wait, period * 1000);
    });
  }
  return wait;
}

/** Cached hours to delete: older than `keepHours` before `nowHour`, then the oldest beyond `maxFiles`. */
function hoursToPrune(ids, nowHour, keepHours, maxFiles) {
  const sorted = [...new Set(ids)].sort((a, b) => a - b);
  const min = nowHour - keepHours * HOUR;
  const drop = sorted.filter((id) => id < min);
  const kept = sorted.filter((id) => id >= min);
  while (kept.length > maxFiles) drop.push(kept.shift());
  return drop;
}

module.exports = { HOUR, FORMAT, REF, hourOf, latestPublishedHour, compactHour, isCompact, aggregateHour, priceOf, summarize, retryAfterMs, rateLimitWaitMs, hoursToPrune };
