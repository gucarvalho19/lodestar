'use strict';
/**
 * Market intelligence for the copilot: prices of what the sources cover (currency-like items and uniques), conversion,
 * history/trend and the economic side of "what fits my budget". Pure Node.js (no Electron); the network function is injected.
 *
 * - Pluggable providers (providers/ninja.cjs today; providers/currency-exchange.cjs when GGG's official exchange lands).
 *   A provider is { id, label, categories: [{ id, kind }], quotes(league, category), leagues?() }.
 * - Disk cache with the age of every quote (<dataDir>/copilot/market). Fetches only when a tool asks (never on a timer),
 *   at most a few categories per call, never more often than MIN_REFRESH_MS per category.
 * - Never uses the trade site search API (/api/trade2): for a specific rare the answer is confidence 'none' and a pointer
 *   to the app's price check / Upgrader, which search the trade site under the player's own login.
 */
const path = require('node:path');
const { CopilotError } = require('../errors.cjs');
const { readJson, writeJsonAtomic } = require('../knowledge/json-store.cjs');
const { norm } = require('../knowledge/text.cjs');
const { createHttpClient } = require('./http-client.cjs');
const { createQuoteCache } = require('./quote-cache.cjs');
const { createNinjaProvider, EXCHANGE_TYPES, STASH_TYPES } = require('./providers/ninja.cjs');

const TTL_MS = 20 * 60_000;
const MIN_REFRESH_MS = 5 * 60_000;
const LEAGUES_TTL_MS = 6 * 3600_000;
/** Older than this, a cached quote is shown as stale even when the network is fine (it means the source has no newer one). */
const VERY_OLD_MS = 48 * 3600_000;
const MAX_FETCH_PER_CALL = 4;
const MAX_ITEMS = 25;
const MAX_CANDIDATES = 50;
const REPO = path.resolve(__dirname, '..', '..', '..', '..');

const RARE_NOTE =
  'Aggregated prices exist only for currency-like items and uniques. A rare (or magic) item is priced by its own mods, so there is no reliable aggregate: no value is given. Use the app\'s price check (hotkey on the item) or the Upgrader, which search the trade site with the player\'s own login.';

/** Short names players use, English and Portuguese -> English name. */
const ALIASES = {
  div: 'Divine Orb',
  divs: 'Divine Orb',
  divine: 'Divine Orb',
  divines: 'Divine Orb',
  divina: 'Divine Orb',
  divinas: 'Divine Orb',
  ex: 'Exalted Orb',
  exa: 'Exalted Orb',
  exalt: 'Exalted Orb',
  exalts: 'Exalted Orb',
  exalted: 'Exalted Orb',
  exaltado: 'Exalted Orb',
  exaltados: 'Exalted Orb',
  c: 'Chaos Orb',
  chaos: 'Chaos Orb',
  caos: 'Chaos Orb',
  alch: 'Orb of Alchemy',
  alchemy: 'Orb of Alchemy',
  alquimia: 'Orb of Alchemy',
  regal: 'Regal Orb',
  regalia: 'Regal Orb',
  vaal: 'Vaal Orb',
  annul: 'Orb of Annulment',
  anulacao: 'Orb of Annulment',
  mirror: 'Mirror of Kalandra',
  espelho: 'Mirror of Kalandra',
  gcp: "Gemcutter's Prism",
};
/** Name patterns -> the poe.ninja category to try first (a guess; the learned catalog wins). */
const NAME_HINTS = [
  [/\bRune\b/i, 'Runes'],
  [/Soul Core/i, 'SoulCores'],
  [/Essence/i, 'Essences'],
  [/\bOmen\b/i, 'Ritual'],
  [/\bIdol\b/i, 'Idols'],
  [/^Uncut /i, 'UncutGems'],
  [/Splinter|Breachstone|Catalyst/i, 'Breach'],
  [/Simulacrum|Distilled|Liquid /i, 'Delirium'],
  [/Artifact|Logbook|Expedition|Exotic Coinage|Broken Circle|Black Scythe|Order Artifact|Sun Artifact/i, 'Expedition'],
  [/Abyss|Ulaman|Amanamu|Kurgal|Gnawed|Preserved/i, 'Abyss'],
  [/Verisium/i, 'Verisium'],
  [/Fragment|Key\b|Crest|Relic|Barya|Ultimatum|Inscribed/i, 'Fragments'],
];
const UNIT_NAMES ={ divine: 'Divine Orb', exalted: 'Exalted Orb', chaos: 'Chaos Orb' };

const round = (v, sig = 4) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toPrecision(sig)) : null);
const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const LEVEL = { none: 0, low: 1, medium: 2, high: 3 };
const lower = (c) => (c === 'high' ? 'medium' : c === 'medium' ? 'low' : c);

function minConfidence(...cs) {
  return cs.filter(Boolean).reduce((a, b) => (LEVEL[b] < LEVEL[a] ? b : a), 'high');
}

/** Portuguese names the app already has (names-pt.json: items, uniques) reversed: Portuguese -> English. */
function loadPtNames(dirs) {
  const out = new Map();
  for (const d of dirs) {
    const j = readJson(path.join(d, 'names-pt.json'));
    if (!j) continue;
    for (const group of ['items', 'uniques']) for (const [en, pt] of Object.entries(j[group] || {})) if (pt) out.set(norm(pt), en);
    break;
  }
  return out;
}

/**
 * @param {object} o
 * @param {string} [o.dataDir] data folder (userData in the app); cache in <dataDir>/copilot/market
 * @param {Function} [o.fetchImpl] network (Electron net.fetch in the app; global fetch by default)
 * @param {string|(() => string)} [o.league] league to use when a call names none (default: poe.ninja's current league)
 * @param {object[]} [o.providers] providers to use instead of the default (poe.ninja)
 */
function createMarket({ dataDir, fetchImpl, log = () => {}, league, now = () => Date.now(), userAgent, providers, ttlMs = TTL_MS, sleep, namesDirs, http } = {}) {
  const dir = dataDir ? path.join(dataDir, 'copilot', 'market') : null;
  const cache = createQuoteCache({ dir: dir ? path.join(dir, 'cache') : null, now, log });
  const catalogFile = dir ? path.join(dir, 'catalog.json') : null;
  const catalog = new Map(Object.entries((catalogFile && readJson(catalogFile)?.names) || {}));
  let catalogDirty = false;
  const ptNames = loadPtNames(namesDirs || [path.join(REPO, 'renderer', 'public', 'data'), path.join(REPO, 'dist', 'lodestar', 'browser', 'data')]);

  const ua = userAgent || require('../../app/user-agent.cjs').APP_USER_AGENT;
  const client =
    http ||
    createHttpClient({
      fetchImpl: fetchImpl || globalThis.fetch,
      userAgent: ua,
      allowedHosts: ['poe.ninja'],
      log,
      now,
      sleep,
    });
  const list = providers ? [...providers] : [createNinjaProvider({ http: client })];

  function addProvider(p) {
    if (!p || !p.id || typeof p.quotes !== 'function') throw new Error('provider needs id and quotes()');
    const i = list.findIndex((x) => x.id === p.id);
    if (i >= 0) list[i] = p;
    else list.push(p);
  }

  function saveCatalog() {
    if (!catalogDirty || !catalogFile) return;
    catalogDirty = false;
    try {
      writeJsonAtomic(catalogFile, { v: 1, names: Object.fromEntries(catalog) });
    } catch (err) {
      log('mercado: catálogo não gravado', { msg: err.message });
    }
  }

  // --- leagues ---

  async function listLeagues({ refresh = false } = {}) {
    const p = list.find((x) => typeof x.leagues === 'function');
    if (!p) throw new CopilotError('UNAVAILABLE', 'No market provider lists leagues.');
    const key = `${p.id}|leagues`;
    const hit = cache.get(key);
    let value = hit?.value;
    let made = hit?.made_at;
    let fetched = hit?.fetched_at;
    const warnings = [];
    if (!hit || hit.age_ms > LEAGUES_TTL_MS || (refresh && hit.age_ms > MIN_REFRESH_MS)) {
      try {
        const r = await p.leagues();
        value = r.leagues;
        made = r.made_at;
        fetched = now();
        cache.set(key, value, { made_at: made, fetched_at: fetched });
      } catch (err) {
        if (!hit) throw err;
        warnings.push(`Could not refresh the league list (${err.message}); showing the cached one.`);
      }
    }
    // `current` = first entry of poe.ninja's documented league list (the challenge league). A cache written before that field
    // existed falls back to the first softcore league that is not a permanent one.
    const suggested =
      value.find((l) => l.current && !l.hardcore)?.id ||
      value.find((l) => !l.hardcore && !/^(Standard|Hardcore|Early Access)$/i.test(l.id))?.id ||
      value.find((l) => !l.hardcore)?.id ||
      value[0]?.id ||
      null;
    return { leagues: value, suggested, source: p.id, as_of: iso(made), fetched_at: iso(fetched), ...(warnings.length ? { warnings } : {}) };
  }

  async function resolveLeague(asked) {
    if (asked) return String(asked);
    const configured = typeof league === 'function' ? league() : league;
    if (configured) return String(configured);
    const l = await listLeagues();
    if (!l.suggested) throw new CopilotError('UNAVAILABLE', 'No league known; pass league.');
    return l.suggested;
  }

  // --- categories ---

  /** Quotes of one provider category, from cache or network; `budget.fetches` counts network calls in this tool call. */
  async function loadCategory(p, lg, category, { refresh = false, budget } = {}) {
    const key = `${p.id}|${lg}|${category}`;
    const hit = cache.get(key);
    const ttl = p.cacheTtlMs ?? ttlMs;
    const fresh = hit && hit.age_ms < ttl && !(refresh && hit.age_ms >= MIN_REFRESH_MS);
    if (fresh) return { ...hit.value, made_at: hit.made_at, fetched_at: hit.fetched_at, stale: false };
    if (budget && budget.fetches >= MAX_FETCH_PER_CALL) {
      if (hit) return { ...hit.value, made_at: hit.made_at, fetched_at: hit.fetched_at, stale: true, warning: 'Cached copy (fetch limit of this call reached).' };
      return null;
    }
    if (budget) budget.fetches++;
    try {
      const r = await p.quotes(lg, category);
      if (!r) return null;
      const value = { quotes: r.quotes || [], rates: r.rates || null, missing_league: !!r.missing_league };
      cache.set(key, value, { made_at: r.made_at ?? now(), fetched_at: now() });
      for (const q of value.quotes) {
        const n = norm(q.name);
        if (n && catalog.get(n) !== category && p.id === list[0]?.id) {
          catalog.set(n, category);
          catalogDirty = true;
        }
      }
      saveCatalog();
      const h = cache.get(key);
      return { ...value, made_at: h.made_at, fetched_at: h.fetched_at, stale: false };
    } catch (err) {
      if (!hit) throw err;
      log('mercado: usando cache antigo', { key, msg: err.message });
      return { ...hit.value, made_at: hit.made_at, fetched_at: hit.fetched_at, stale: true, warning: `Could not refresh (${err.message}); cached prices from ${iso(hit.fetched_at)}.` };
    }
  }

  function canonicalName(name) {
    const raw = String(name ?? '').trim();
    const n = norm(raw);
    if (ALIASES[n.replace(/ /g, '')]) return ALIASES[n.replace(/ /g, '')];
    if (ptNames.has(n)) return ptNames.get(n);
    return raw;
  }

  function categoriesFor(p, { category, kind, name }) {
    const cats = p.categories.map((c) => c.id);
    if (category) return cats.includes(category) ? [category] : [];
    const known = catalog.get(norm(name));
    const ordered = [];
    if (known && cats.includes(known)) ordered.push(known);
    if (kind !== 'unique') for (const [re, c] of NAME_HINTS) if (re.test(name) && cats.includes(c) && !ordered.includes(c)) ordered.push(c);
    for (const c of p.categories) {
      if (kind && c.kind !== kind) continue;
      if (!ordered.includes(c.id)) ordered.push(c.id);
    }
    return ordered;
  }

  function pickQuote(quotes, name) {
    const n = norm(name);
    const found = quotes.filter((q) => norm(q.name) === n || norm(q.key) === n);
    if (!found.length) return null;
    // Uniques: one line per base/corruption; the uncorrupted line with the most listings is the reference.
    found.sort((a, b) => Number(a.corrupted) - Number(b.corrupted) || (b.listings ?? b.volume ?? 0) - (a.listings ?? a.volume ?? 0));
    return { quote: found[0], variants: found.slice(1) };
  }

  function present(q, src, cat) {
    const age = now() - (cat.made_at ?? cat.fetched_at);
    const out = {
      name: q.name,
      ...(q.base ? { base: q.base } : {}),
      category: q.category,
      kind: q.kind,
      price: q.price,
      unit: 'divine',
      price_exalted: q.price_exalted ?? null,
    };
    if (q.volume != null) out.volume = round(q.volume);
    if (q.listings != null) out.listings = q.listings;
    if (q.change_7d_pct != null) out.change_7d_pct = round(q.change_7d_pct, 3);
    if (q.corrupted) out.corrupted = true;
    out.source = src.id;
    out.as_of = q.as_of || iso(cat.made_at);
    out.fetched_at = iso(cat.fetched_at);
    out.age_minutes = Math.round(age / 60_000);
    let c = q.confidence || 'low';
    if (cat.stale || age > VERY_OLD_MS) {
      c = lower(c);
      out.stale = true;
    }
    out.confidence = c;
    return out;
  }

  /** Finds one item across providers. kind 'currency'|'unique' narrows the categories searched. */
  async function quoteOne(item, lg, budget, refresh) {
    const asked = String(item?.name ?? '').trim();
    if (!asked) return { name: asked, price: null, confidence: 'none', reason: 'empty name' };
    const rarity = String(item.rarity || '').toLowerCase();
    if (['rare', 'magic', 'normal'].includes(rarity)) return { name: asked, rarity, price: null, confidence: 'none', reason: RARE_NOTE };
    const name = canonicalName(asked);
    const kind = rarity === 'unique' ? 'unique' : rarity === 'currency' ? 'currency' : item.kind || null;
    const warnings = [];
    const searched = [];
    let primary = null;
    const others = [];
    for (const p of list) {
      for (const cat of categoriesFor(p, { category: item.category, kind, name })) {
        let data;
        try {
          data = await loadCategory(p, lg, cat, { refresh, budget });
        } catch (err) {
          warnings.push(`${p.id} ${cat}: ${err.message}`);
          if (err.code === 'RATE_LIMITED') break;
          continue;
        }
        if (!data) continue;
        searched.push(`${p.id}:${cat}`);
        if (data.warning) warnings.push(data.warning);
        const hit = pickQuote(data.quotes, name);
        if (hit) {
          const shown = present(hit.quote, p, data);
          if (hit.variants.length) shown.other_lines = hit.variants.slice(0, 4).map((v) => ({ base: v.base || undefined, corrupted: v.corrupted || undefined, price: v.price, listings: v.listings ?? undefined }));
          if (!primary) primary = shown;
          else others.push(shown);
          break;
        }
      }
    }
    if (!primary) {
      const out = { name: asked, price: null, confidence: 'none', reason: 'Not found in the market sources searched.', searched };
      if (budget.fetches >= MAX_FETCH_PER_CALL) out.reason += ' Fetch limit of this call reached: pass category (e.g. "Currency", "UniqueArmours") to narrow the search.';
      out.hint = 'Only currency-like items and uniques have aggregate prices. For a rare item use the app price check / Upgrader.';
      if (warnings.length) out.warnings = warnings;
      return out;
    }
    if (name !== asked) primary.matched_name = name;
    if (others.length) primary.other_sources = others;
    if (warnings.length) primary.warnings = warnings;
    return primary;
  }

  async function getPrices({ league: lgAsked, items, category, query, limit = 20, offset = 0, refresh = false } = {}) {
    const lg = await resolveLeague(lgAsked);
    const budget = { fetches: 0 };
    if (Array.isArray(items) && items.length) {
      if (items.length > MAX_ITEMS) throw new CopilotError('INVALID_ARGS', `at most ${MAX_ITEMS} items per call`);
      const results = [];
      for (const it of items) results.push(await quoteOne(typeof it === 'string' ? { name: it } : it, lg, budget, refresh));
      return { league: lg, unit: 'divine', results, note: 'Prices are aggregates of the market for currency-like items and uniques; never the price of one specific rare.' };
    }
    if (!category) throw new CopilotError('INVALID_ARGS', 'pass items or a category');
    const p = list.find((x) => x.categories.some((c) => c.id === category));
    if (!p) throw new CopilotError('INVALID_ARGS', `unknown category: ${category}`, { categories: categories() });
    const data = await loadCategory(p, lg, category, { refresh, budget });
    if (!data) throw new CopilotError('UNAVAILABLE', 'No data for that category.');
    let quotes = data.quotes;
    if (query) {
      const q = norm(query);
      quotes = quotes.filter((x) => norm(x.name).includes(q) || norm(x.base || '').includes(q));
    }
    quotes = [...quotes].sort((a, b) => b.price - a.price);
    const lim = Math.max(1, Math.min(50, Number(limit) || 20));
    const off = Math.max(0, Number(offset) || 0);
    return {
      league: lg,
      category,
      unit: 'divine',
      total: quotes.length,
      offset: off,
      limit: lim,
      results: quotes.slice(off, off + lim).map((q) => {
        const { source, as_of, fetched_at, ...rest } = present(q, p, data); // eslint-disable-line no-unused-vars
        return rest;
      }),
      source: p.id,
      as_of: iso(data.made_at),
      fetched_at: iso(data.fetched_at),
      ...(data.stale ? { stale: true, warnings: [data.warning] } : {}),
      ...(data.missing_league ? { warnings: [`${p.id} has no data for league ${lg}.`] } : {}),
    };
  }

  function categories() {
    return list.map((p) => ({ provider: p.id, label: p.label, update_interval: p.updateInterval || null, categories: p.categories.map((c) => c.id) }));
  }

  /** Value in Divine of a unit name (Divine/Exalted/Chaos or any exchange item). */
  async function unitValue(unit, lg, budget, refresh) {
    const name = canonicalName(UNIT_NAMES[String(unit || '').toLowerCase()] || unit);
    if (norm(name) === 'divine orb') return { name: 'Divine Orb', value: 1, quote: null };
    const q = await quoteOne({ name, kind: 'currency' }, lg, budget, refresh);
    if (!(q.price > 0)) throw new CopilotError('NOT_FOUND', `No exchange price for "${unit}".`, { searched: q.searched, warnings: q.warnings });
    return { name: q.name, value: q.price, quote: q };
  }

  async function convert({ amount, from, to, league: lgAsked, refresh = false } = {}) {
    const a = Number(amount);
    if (!Number.isFinite(a) || a < 0) throw new CopilotError('INVALID_ARGS', 'amount must be a number >= 0');
    const lg = await resolveLeague(lgAsked);
    const budget = { fetches: 0 };
    const f = await unitValue(from, lg, budget, refresh);
    const t = await unitValue(to, lg, budget, refresh);
    const quotes = [f.quote, t.quote].filter(Boolean);
    const rate = f.value / t.value;
    return {
      league: lg,
      amount: a,
      from: f.name,
      to: t.name,
      result: round(a * rate, 6),
      rate: round(rate, 6),
      via: 'divine',
      source: quotes[0]?.source || list[0]?.id,
      as_of: quotes.map((q) => q.as_of).sort()[0] || null,
      confidence: quotes.length ? minConfidence(...quotes.map((q) => q.confidence)) : 'high',
      ...(quotes.some((q) => q.stale) ? { stale: true } : {}),
      note: 'Market rate from aggregated trades; a real trade in the exchange may differ (spread, stock).',
    };
  }

  /**
   * Trend of one item: poe.ninja gives a 7-day sparkline of cumulative % change (daily points); the official exchange,
   * when present, gives 24 hourly prices.
   */
  async function history({ name, league: lgAsked, category, rarity, refresh = false } = {}) {
    const lg = await resolveLeague(lgAsked);
    if (['rare', 'magic', 'normal'].includes(String(rarity || '').toLowerCase())) return { name, league: lg, points: [], confidence: 'none', reason: RARE_NOTE };
    const canonical = canonicalName(name);
    const budget = { fetches: 0 };
    const series = [];
    const warnings = [];
    for (const p of list) {
      for (const cat of categoriesFor(p, { category, kind: rarity === 'unique' ? 'unique' : null, name: canonical })) {
        let data;
        try {
          data = await loadCategory(p, lg, cat, { refresh, budget });
        } catch (err) {
          warnings.push(`${p.id} ${cat}: ${err.message}`);
          if (err.code === 'RATE_LIMITED') break;
          continue;
        }
        if (!data) continue;
        const hit = pickQuote(data.quotes, canonical);
        if (!hit) continue;
        const q = hit.quote;
        if (Array.isArray(q.series) && q.series.length) {
          series.push({ source: p.id, resolution: 'hour', unit: 'divine', points: q.series, as_of: q.as_of || iso(data.made_at) });
        } else if (Array.isArray(q.spark) && q.spark.length) {
          // Cumulative % change since the first day; turned into prices relative to today's price.
          const last = q.spark[q.spark.length - 1] ?? 0;
          const end = data.made_at ?? now();
          const n = q.spark.length;
          const points = q.spark.map((pct, i) => ({
            t_approx: iso(end - (n - 1 - i) * 86_400_000),
            price: pct == null ? null : round((q.price * (1 + pct / 100)) / (1 + last / 100)),
          }));
          series.push({ source: p.id, resolution: 'day (approximate)', unit: 'divine', derived_from: '7-day sparkline of % change', points, change_7d_pct: q.change_7d_pct, as_of: iso(data.made_at) });
        }
        break;
      }
    }
    if (!series.length) return { name, league: lg, points: [], confidence: 'none', reason: 'No history for this item in the market sources.', ...(warnings.length ? { warnings } : {}) };
    const main = series[0];
    const vals = main.points.map((x) => x.price).filter((v) => v != null);
    const change = vals.length >= 2 ? ((vals[vals.length - 1] - vals[0]) / vals[0]) * 100 : null;
    const trend = change == null ? 'unknown' : change > 5 ? 'up' : change < -5 ? 'down' : 'flat';
    return { name: canonical, league: lg, trend, change_pct: round(change, 3), series, note: 'Trend is a description of past prices, not a forecast.', ...(warnings.length ? { warnings } : {}) };
  }

  /**
   * Which candidates fit a budget, cheapest first. Prices come from the candidate (`price` + `currency`) or the market.
   * `gain` is passed through from the engine (another tool); this function never computes it.
   */
  async function estimateBudget({ budget: b, candidates, league: lgAsked, refresh = false } = {}) {
    if (!b || !(Number(b.amount) >= 0)) throw new CopilotError('INVALID_ARGS', 'budget.amount is required');
    if (!Array.isArray(candidates) || !candidates.length) throw new CopilotError('INVALID_ARGS', 'candidates is required');
    if (candidates.length > MAX_CANDIDATES) throw new CopilotError('INVALID_ARGS', `at most ${MAX_CANDIDATES} candidates`);
    const lg = await resolveLeague(lgAsked);
    const fetches = { fetches: 0 };
    const cur = await unitValue(b.currency || 'divine', lg, fetches, refresh);
    const fits = [];
    const over = [];
    const unpriced = [];
    const asOf = [];
    for (const c of candidates) {
      const label = c.label || c.name;
      let priceDiv = null;
      let source = 'caller';
      let confidence = c.price != null ? 'medium' : null;
      let quote = null;
      if (c.price != null) {
        const pv = Number(c.price);
        if (!Number.isFinite(pv) || pv < 0) {
          unpriced.push({ name: label, reason: 'invalid price', confidence: 'none' });
          continue;
        }
        const unit = c.currency ? await unitValue(c.currency, lg, fetches, refresh) : cur;
        priceDiv = pv * unit.value;
        if (unit.quote) asOf.push(unit.quote.as_of);
      } else {
        quote = await quoteOne({ name: c.name, category: c.category, rarity: c.rarity }, lg, fetches, refresh);
        if (!(quote.price >= 0) || quote.price == null) {
          unpriced.push({ name: label, confidence: 'none', reason: quote.reason || 'no price' });
          continue;
        }
        priceDiv = quote.price;
        source = quote.source;
        confidence = quote.confidence;
        asOf.push(quote.as_of);
      }
      const cost = priceDiv / cur.value;
      const row = { name: label, cost: round(cost), currency: cur.name, cost_divine: round(priceDiv), share_of_budget: Number(b.amount) > 0 ? round(cost / Number(b.amount), 3) : null, source, confidence };
      if (c.gain != null && Number.isFinite(Number(c.gain))) {
        row.gain = Number(c.gain);
        if (c.gain_label) row.gain_label = String(c.gain_label).slice(0, 60);
        if (cost > 0) row.gain_per_cost = round(Number(c.gain) / cost);
      }
      if (quote?.stale) row.stale = true;
      (cost <= Number(b.amount) ? fits : over).push(row);
    }
    fits.sort((a, x) => a.cost - x.cost);
    over.sort((a, x) => a.cost - x.cost);
    let left = Number(b.amount);
    const together = [];
    for (const r of fits) {
      if (r.cost <= left) {
        together.push(r.name);
        left -= r.cost;
      }
    }
    return {
      league: lg,
      budget: { amount: Number(b.amount), currency: cur.name },
      fits,
      over_budget: over,
      unpriced,
      cheapest_first_together: { items: together, left: round(left), note: 'Greedy cheapest-first: a quick view of what fits together, not the best combination.' },
      ...(fits.some((r) => r.gain_per_cost != null) ? { best_gain_per_cost: [...fits].filter((r) => r.gain_per_cost != null).sort((a, x) => x.gain_per_cost - a.gain_per_cost).slice(0, 5).map((r) => r.name) } : {}),
      as_of: asOf.filter(Boolean).sort()[0] || null,
      note: 'Economic side only: gains are whatever the caller passed (from the build engine), never estimated here.',
    };
  }

  function status() {
    return {
      providers: categories(),
      cache_dir: dir,
      ttl_minutes: Math.round(ttlMs / 60_000),
      min_refresh_minutes: Math.round(MIN_REFRESH_MS / 60_000),
      max_fetches_per_call: MAX_FETCH_PER_CALL,
      known_names: catalog.size,
    };
  }

  return { listLeagues, getPrices, convert, history, estimateBudget, addProvider, categories, status, resolveLeague, RARE_NOTE };
}

module.exports = { createMarket, ALIASES, RARE_NOTE, EXCHANGE_TYPES, STASH_TYPES, TTL_MS, MIN_REFRESH_MS, MAX_FETCH_PER_CALL };
