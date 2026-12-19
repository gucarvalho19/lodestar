'use strict';
/**
 * poe.ninja economy provider (community source; https://poe.ninja/docs/api). Only the economy endpoints poe.ninja declares
 * public for third parties: economy leagues, exchange overview (currency-like items) and stash item overview (uniques).
 * Character/build/profile endpoints are internal and are NOT used. Prices come in Divine Orb (`core.primary`).
 *
 * Provider interface (shared with the other providers, see market.cjs):
 *   { id, label, categories: [{ id, kind }], leagues(), quotes(league, category), history?(league, category, name) }
 */
const BASE = 'https://poe.ninja/poe2/api';
const HOST = 'poe.ninja';

/** Exchange overview types (stackable / exchange items). */
const EXCHANGE_TYPES = ['Currency', 'Fragments', 'Abyss', 'UncutGems', 'LineageSupportGems', 'Essences', 'SoulCores', 'Idols', 'Runes', 'Ritual', 'Expedition', 'Delirium', 'Breach', 'Verisium'];
/** Stash item overview types (uniques and tablets). */
const STASH_TYPES = ['UniqueWeapons', 'UniqueArmours', 'UniqueAccessories', 'UniqueFlasks', 'UniqueCharms', 'UniqueJewels', 'UniqueSanctumRelics', 'UniqueTablets', 'PrecursorTablets'];

const round = (v, sig = 4) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toPrecision(sig)) : null);

/** Liquidity of an exchange line from its traded volume (in Divine). */
function exchangeConfidence(volume) {
  if (!(volume > 0)) return 'low';
  if (volume >= 50) return 'high';
  if (volume >= 5) return 'medium';
  return 'low';
}

/** Liquidity of a unique from its number of listings; an expensive unique with few listings is noisy. */
function stashConfidence(listings, price) {
  if (!(listings > 0)) return 'low';
  if (listings < 5 || (price > 50 && listings < 10)) return 'low';
  if (listings < 20) return 'medium';
  return 'high';
}

function parseExchange(j, type) {
  const items = new Map((j?.items || []).map((i) => [i.id, i]));
  const rates = j?.core?.rates || {};
  const quotes = [];
  for (const l of j?.lines || []) {
    const it = items.get(l.id);
    const price = Number(l.primaryValue);
    if (!it || !Number.isFinite(price)) continue;
    quotes.push({
      key: it.id,
      name: it.name || it.id,
      category: type,
      kind: 'currency',
      price: round(price, 5),
      price_exalted: rates.exalted ? round(price * rates.exalted) : null,
      volume: l.volumePrimaryValue ?? null,
      volume_unit: 'divine traded (poe.ninja volumePrimaryValue)',
      change_7d_pct: l.sparkline?.totalChange ?? null,
      spark: Array.isArray(l.sparkline?.data) ? l.sparkline.data : [],
      confidence: exchangeConfidence(l.volumePrimaryValue),
    });
  }
  // Divine Orb has no line of its own: it is the unit.
  const primary = j?.core?.primary || 'divine';
  const pit = items.get(primary) || (j?.core?.items || []).find((i) => i.id === primary);
  if (pit && !quotes.some((q) => q.key === primary)) {
    quotes.push({ key: primary, name: pit.name || 'Divine Orb', category: type, kind: 'currency', price: 1, price_exalted: rates.exalted ? round(rates.exalted) : null, volume: null, change_7d_pct: null, spark: [], confidence: 'high' });
  }
  return { quotes, rates, primary };
}

function parseStash(j, type) {
  const rates = j?.core?.rates || {};
  const quotes = [];
  for (const l of j?.lines || []) {
    const price = Number(l.primaryValue);
    if (!l?.name || !Number.isFinite(price)) continue;
    quotes.push({
      key: String(l.detailsId || l.id),
      name: l.name,
      base: l.baseType || null,
      category: type,
      kind: 'unique',
      item_class: l.category || null,
      corrupted: !!l.corrupted,
      ...(l.variant ? { variant: l.variant } : {}),
      level_required: l.levelRequired ?? null,
      price: round(price, 5),
      price_exalted: rates.exalted ? round(price * rates.exalted) : null,
      listings: l.listingCount ?? null,
      change_7d_pct: l.sparkLine?.totalChange ?? l.sparkline?.totalChange ?? null,
      spark: Array.isArray((l.sparkLine || l.sparkline)?.data) ? (l.sparkLine || l.sparkline).data : [],
      confidence: stashConfidence(l.listingCount, price),
    });
  }
  return { quotes, rates, primary: j?.core?.primary || 'divine' };
}

/**
 * Documented league list (GET /poe2/api/economy/leagues): a plain array of { id, name }. Per the docs, "the first entry is
 * the current temporary challenge league". There is no hardcore flag; HC leagues are told apart by their name prefix.
 */
function parseLeagues(json) {
  const arr = Array.isArray(json) ? json : [];
  return arr
    .filter((l) => typeof l?.id === 'string' && l.id)
    .map((l, i) => ({ id: l.id, name: l.name || l.id, hardcore: isHardcoreName(l.id), current: i === 0 }));
}

function isHardcoreName(id) {
  return /^(HC|Hardcore)\b/i.test(String(id));
}

function createNinjaProvider({ http }) {
  return {
    id: 'poe.ninja',
    label: 'poe.ninja (community, economy API)',
    host: HOST,
    updateInterval: 'about hourly (poe.ninja docs)',
    categories: [...EXCHANGE_TYPES.map((id) => ({ id, kind: 'currency' })), ...STASH_TYPES.map((id) => ({ id, kind: 'unique' }))],

    async leagues() {
      const { json, made_at } = await http.getJson(`${BASE}/economy/leagues`);
      return { leagues: parseLeagues(json), made_at };
    },

    async quotes(league, category) {
      const q = `league=${encodeURIComponent(league)}&type=${encodeURIComponent(category)}`;
      if (EXCHANGE_TYPES.includes(category)) {
        const { json, made_at } = await http.getJson(`${BASE}/economy/exchange/current/overview?${q}`);
        return { ...parseExchange(json, category), made_at };
      }
      if (STASH_TYPES.includes(category)) {
        const { json, made_at } = await http.getJson(`${BASE}/economy/stash/current/item/overview?${q}`);
        return { ...parseStash(json, category), made_at };
      }
      return null;
    },
  };
}

module.exports = { createNinjaProvider, parseExchange, parseStash, parseLeagues, isHardcoreName,EXCHANGE_TYPES, STASH_TYPES, exchangeConfidence, stashConfidence, HOST };
