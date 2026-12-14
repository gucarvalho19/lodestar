'use strict';
/**
 * Adapter for GGG's official Currency Exchange history (main/src/economy/currency-exchange.cjs, branch feat/currency-exchange,
 * docs/decisoes.md D10). It does not download anything itself: it wraps the app's CurrencyExchange instance (`cx.get(league)`
 * returns a CxLeague: hourly volume-weighted prices in Divine for every exchange item, plus a 24 h series).
 *
 * Until that branch is merged the market runs without this provider; when it is, the integrator passes
 * `createCxProvider({ cx })` in `createMarket({ providers })` (or calls market.addProvider) and nothing else changes.
 */
const HOUR_S = 3600;
const round = (v, sig = 4) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toPrecision(sig)) : null);

/** Liquidity from the Divine value traded in the hour. */
function cxConfidence(value) {
  if (!(value > 0)) return 'low';
  if (value >= 50) return 'high';
  if (value >= 5) return 'medium';
  return 'low';
}

/** CxLeague (ipc/types.ts on feat/currency-exchange) -> provider quotes. */
function quotesFromCxLeague(data) {
  const quotes = [];
  const hours = Array.isArray(data?.hours) ? data.hours : [];
  for (const it of Object.values(data?.items || {})) {
    if (!it || !Number.isFinite(it.div)) continue;
    const series = Array.isArray(it.series) ? it.series : [];
    quotes.push({
      key: it.name.toLowerCase(),
      name: it.name,
      category: 'exchange',
      kind: 'currency',
      price: round(it.div, 5),
      price_exalted: it.ex != null ? round(it.ex) : null,
      volume: it.volume ?? null,
      volume_unit: 'units traded in the hour (official exchange)',
      value_traded_divine: round(it.value ?? null),
      range: it.range || null,
      hour_start: it.at ? new Date(it.at * 1000).toISOString() : null,
      as_of: it.at ? new Date((it.at + HOUR_S) * 1000).toISOString() : null,
      series: series.map((v, i) => (hours[i] ? { t: new Date(hours[i] * 1000).toISOString(), price: v == null ? null : round(v) } : null)).filter(Boolean),
      confidence: cxConfidence(it.value),
    });
  }
  return quotes;
}

function createCxProvider({ cx }) {
  if (!cx || typeof cx.get !== 'function') throw new Error('cx with get(league) is required');
  return {
    id: 'ggg-currency-exchange',
    label: 'GGG official Currency Exchange (hourly history)',
    updateInterval: 'hourly; the hour still open is not published',
    categories: [{ id: 'exchange', kind: 'currency' }],
    async quotes(league, category) {
      if (category !== 'exchange') return null;
      const data = await cx.get(league, false);
      if (!data?.found) return { quotes: [], made_at: null, missing_league: true };
      return { quotes: quotesFromCxLeague(data), made_at: data.hour ? (data.hour + HOUR_S) * 1000 : null };
    },
  };
}

module.exports = { createCxProvider, quotesFromCxLeague, cxConfidence };
