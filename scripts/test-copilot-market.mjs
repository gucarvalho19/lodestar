// Usage: npm run test:copilot-market
// Copilot market layer with a fake fetch and recorded poe.ninja answers (scripts/fixtures/copilot-market): cache and age,
// conversion, uniques, rares (no value), history, budget, network error, rate limit, pluggable provider. No network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createMarket, MAX_FETCH_PER_CALL } = require('../main/src/copilot/market/market.cjs');
const { createHttpClient, retryAfterMs, rateLimitBlockMs } = require('../main/src/copilot/market/http-client.cjs');
const { createCxProvider } = require('../main/src/copilot/market/providers/currency-exchange.cjs');
const { parseLeagues } = require('../main/src/copilot/market/providers/ninja.cjs');
const marketTools = require('../main/src/copilot/tools/market-tools.cjs');

const FIX = path.join(import.meta.dirname, 'fixtures', 'copilot-market');
const fixture = (n) => fs.readFileSync(path.join(FIX, n), 'utf8');

let checked = 0;
let errors = 0;
const test = async (name, fn) => {
  checked++;
  try {
    await fn();
  } catch (err) {
    errors++;
    console.error(`FALHOU: ${name}\n  ${err.stack || err.message}`);
  }
};

const T0 = Date.parse('2026-12-14T03:45:00Z');
const tmpDirs = [];
function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-market-'));
  tmpDirs.push(d);
  return d;
}

/** Fake network: routes by URL; `mode` lets a test switch to errors. Records every call. */
function fakeNet(clock) {
  const net = { calls: [], mode: 'ok', status: 200, headers: {} };
  net.fetch = async (url, init) => {
    net.calls.push({ url, ua: init?.headers?.['User-Agent'] });
    if (net.mode === 'down') throw new TypeError('fetch failed');
    const date = new Date(clock.t).toUTCString();
    if (net.mode === '429') return new Response('{"error":"slow down"}', { status: 429, headers: { 'retry-after': '120', date } });
    if (net.mode === 'restricted') {
      return new Response(fixture('ninja-currency.json'), {
        status: 200,
        headers: { date, 'x-rate-limit-rules': 'ip', 'x-rate-limit-ip': '10:5:60', 'x-rate-limit-ip-state': '11:5:30' },
      });
    }
    const u = new URL(url);
    let body = null;
    if (u.pathname.endsWith('/economy/leagues')) body = fixture('economy-leagues.json');
    else if (u.pathname.includes('/exchange/current/overview') && u.searchParams.get('type') === 'Currency') body = fixture('ninja-currency.json');
    else if (u.pathname.includes('/stash/current/item/overview') && u.searchParams.get('type') === 'UniqueArmours') {
      const j = JSON.parse(fixture('ninja-unique-armours.json'));
      // A corrupted line of the same unique, cheaper: the uncorrupted one must stay the reference.
      const kaom = j.lines.find((l) => l.name === "Kaom's Heart");
      j.lines.push({ ...kaom, id: 9999, corrupted: true, primaryValue: 0.2, listingCount: 3 });
      body = JSON.stringify(j);
    } else if (u.pathname.includes('/overview')) body = JSON.stringify({ core: { items: [], rates: {}, primary: 'divine' }, lines: [], items: [] });
    if (!body) return new Response('not found', { status: 404, headers: { date } });
    return new Response(body, { status: 200, headers: { date, age: '60', 'content-type': 'application/json' } });
  };
  return net;
}

function setup({ dir = tmp(), clock = { t: T0 }, net, providers } = {}) {
  const n = net || fakeNet(clock);
  const market = createMarket({
    dataDir: dir,
    fetchImpl: n.fetch,
    now: () => clock.t,
    sleep: async (ms) => {
      clock.t += ms;
    },
    providers,
  });
  return { market, net: n, clock, dir };
}

await test('leagues: current trade league suggested; app User-Agent, only poe.ninja', async () => {
  const { market, net } = setup();
  const l = await market.listLeagues();
  assert.equal(l.suggested, 'Conquerors of Wraeclast');
  assert.ok(l.leagues.some((x) => x.id === 'Standard'));
  assert.equal(l.source, 'poe.ninja');
  assert.equal(net.calls.length, 1);
  assert.match(net.calls[0].ua, /^Lodestar\/\S+ \(\+https:\/\/github\.com\//);
  assert.doesNotMatch(net.calls[0].ua, /Mozilla|Chrome/);
  assert.ok(net.calls.every((c) => new URL(c.url).hostname === 'poe.ninja'));
  assert.ok(net.calls.every((c) => !c.url.includes('/api/trade2')));
  // Only the economy endpoints poe.ninja documents for third parties (https://poe.ninja/docs/api).
  assert.ok(net.calls.every((c) => new URL(c.url).pathname.startsWith('/poe2/api/economy/')));
});

await test('leagues: documented list; first entry is current, HC told apart by name', async () => {
  const l = parseLeagues(JSON.parse(fixture('economy-leagues.json')));
  assert.deepEqual(l.map((x) => x.id), ['Conquerors of Wraeclast', 'HC Conquerors of Wraeclast', 'Standard', 'Hardcore', 'Early Access', 'HC Early Access']);
  assert.deepEqual(l.filter((x) => x.current).map((x) => x.id), ['Conquerors of Wraeclast']);
  assert.deepEqual(l.filter((x) => x.hardcore).map((x) => x.id), ['HC Conquerors of Wraeclast', 'Hardcore', 'HC Early Access']);
  assert.deepEqual(parseLeagues({ economyLeagues: [] }), []);
  assert.deepEqual(parseLeagues([{ name: 'sem id' }, null]), []);
});

await test('leagues: a cache written before the switch (no `current`) still suggests the challenge league', async () => {
  const old = [
    { id: 'Standard', name: 'Standard', hardcore: false, indexed: false },
    { id: 'HC Conquerors of Wraeclast', name: 'HC Conquerors of Wraeclast', hardcore: true, indexed: false },
    { id: 'Conquerors of Wraeclast', name: 'Conquerors of Wraeclast', hardcore: false, indexed: true },
  ];
  const provider = { id: 'old', label: 'old', categories: [], leagues: async () => ({ leagues: old, made_at: T0 }) };
  const market = createMarket({ dataDir: tmp(), now: () => T0, providers: [provider] });
  assert.equal((await market.listLeagues()).suggested, 'Conquerors of Wraeclast');
});

await test('prices: Divine is the unit, Exalted from the rate, aliases and Portuguese names', async () => {
  const { market } = setup();
  const r = await market.getPrices({ league: 'Conquerors of Wraeclast', items: [{ name: 'Divine Orb' }, { name: 'ex' }, { name: 'Orbe Divino' }] });
  const [div, ex, pt] = r.results;
  assert.equal(div.price, 1);
  assert.equal(div.unit, 'divine');
  assert.equal(div.price_exalted, 117.2);
  assert.equal(ex.name, 'Exalted Orb');
  assert.ok(Math.abs(ex.price * 117.2 - 1) < 0.01, `exalted ${ex.price}`);
  assert.equal(pt.name, 'Divine Orb');
  for (const q of r.results) {
    assert.equal(q.source, 'poe.ninja');
    assert.ok(q.as_of && !Number.isNaN(Date.parse(q.as_of)));
    assert.ok(['high', 'medium', 'low'].includes(q.confidence));
  }
  // as_of = Date header minus Age (60 s)
  assert.equal(div.as_of, new Date(Math.floor(T0 / 1000) * 1000 - 60_000).toISOString());
});

await test('cache: second call served from memory, disk cache survives a restart, refreshed after the TTL', async () => {
  const clock = { t: T0 };
  const dir = tmp();
  const a = setup({ dir, clock });
  await a.market.getPrices({ league: 'L', items: ['Chaos Orb'] });
  const n1 = a.net.calls.length;
  await a.market.getPrices({ league: 'L', items: ['Regal Orb'] });
  assert.equal(a.net.calls.length, n1, 'same category from cache');
  clock.t += 10 * 60_000;
  const b = setup({ dir, clock });
  const r = await b.market.getPrices({ league: 'L', items: ['Chaos Orb'] });
  assert.equal(b.net.calls.length, 0, 'disk cache after restart');
  assert.ok(r.results[0].age_minutes >= 10, `age ${r.results[0].age_minutes}`);
  clock.t += 15 * 60_000; // older than 20 min now
  await b.market.getPrices({ league: 'L', items: ['Chaos Orb'] });
  assert.equal(b.net.calls.length, 1, 'refetched after TTL');
  // refresh inside the 5-minute minimum: no new request
  await b.market.getPrices({ league: 'L', items: ['Chaos Orb'], refresh: true });
  assert.equal(b.net.calls.length, 1);
});

await test('network error: stale cache with warning and lower confidence; no cache = NETWORK error', async () => {
  const clock = { t: T0 };
  const s = setup({ clock });
  await s.market.getPrices({ league: 'L', items: ['Divine Orb'] });
  s.net.mode = 'down';
  clock.t += 30 * 60_000;
  const r = await s.market.getPrices({ league: 'L', items: ['Divine Orb'] });
  assert.equal(r.results[0].stale, true);
  assert.equal(r.results[0].confidence, 'medium'); // high -> medium
  assert.ok(r.results[0].warnings?.some((w) => /Could not refresh/.test(w)));
  const fresh = setup({ clock: { t: T0 } });
  fresh.net.mode = 'down';
  await assert.rejects(fresh.market.getPrices({ league: 'L', category: 'Currency' }), (e) => e.name === 'CopilotError' && e.code === 'NETWORK');
});

await test('rate limit: 429 Retry-After blocks the host without new requests until it passes', async () => {
  const clock = { t: T0 };
  const s = setup({ clock });
  s.net.mode = '429';
  await assert.rejects(s.market.getPrices({ league: 'L', category: 'Currency' }), (e) => e.code === 'RATE_LIMITED' && e.details.retry_after_s === 120);
  const calls = s.net.calls.length;
  s.net.mode = 'ok';
  await assert.rejects(s.market.getPrices({ league: 'L', category: 'Currency' }), (e) => e.code === 'RATE_LIMITED');
  assert.equal(s.net.calls.length, calls, 'blocked locally, nothing sent');
  clock.t += 121_000;
  const r = await s.market.getPrices({ league: 'L', category: 'Currency' });
  assert.ok(r.total > 0);
});

await test('rate limit: X-Rate-Limit restricted state blocks the next requests', async () => {
  const clock = { t: T0 };
  const s = setup({ clock });
  s.net.mode = 'restricted';
  await s.market.getPrices({ league: 'L', category: 'Currency' });
  s.net.mode = 'ok';
  clock.t += 21 * 60_000; // cache expired, but the host said 30 s restricted... long gone; check the parser directly instead
  const h = new Headers({ 'x-rate-limit-rules': 'ip', 'x-rate-limit-ip': '10:5:60', 'x-rate-limit-ip-state': '11:5:30' });
  assert.equal(rateLimitBlockMs(h), 30_000);
  assert.equal(rateLimitBlockMs(new Headers({ 'x-rate-limit-rules': 'ip', 'x-rate-limit-ip': '10:5:60', 'x-rate-limit-ip-state': '10:5:0' })), 5_000);
  assert.equal(retryAfterMs('7', 0), 7000);
  assert.equal(retryAfterMs(new Date(T0 + 9000).toUTCString(), T0), 9000);
  const client = createHttpClient({ fetchImpl: s.net.fetch, userAgent: 'x', allowedHosts: ['poe.ninja'], now: () => clock.t, sleep: async () => {} });
  s.net.mode = 'restricted';
  await client.getJson('https://poe.ninja/poe2/api/economy/exchange/current/overview?league=L&type=Currency');
  await assert.rejects(client.getJson('https://poe.ninja/poe2/api/data/index-state'), (e) => e.code === 'RATE_LIMITED' && e.details.retry_after_s === 30);
});

await test('http client: closed host list, https only', async () => {
  const s = setup();
  const client = createHttpClient({ fetchImpl: s.net.fetch, userAgent: 'x', allowedHosts: ['poe.ninja'], sleep: async () => {} });
  await assert.rejects(client.getJson('https://www.pathofexile.com/api/trade2/search/poe2/Standard'), (e) => e.code === 'FORBIDDEN_HOST');
  await assert.rejects(client.getJson('http://poe.ninja/poe2/api/data/index-state'), (e) => e.code === 'FORBIDDEN_HOST');
  assert.equal(s.net.calls.length, 0);
});

await test('convert: div <-> ex at the market rate, with source, as_of and confidence', async () => {
  const { market } = setup();
  const a = await market.convert({ amount: 3, from: 'div', to: 'ex', league: 'L' });
  assert.equal(a.from, 'Divine Orb');
  assert.equal(a.to, 'Exalted Orb');
  assert.ok(Math.abs(a.result - 351.6) < 0.5, `3 div = ${a.result} ex`);
  assert.equal(a.source, 'poe.ninja');
  assert.ok(a.as_of);
  const b = await market.convert({ amount: 117.2, from: 'Exalted Orb', to: 'divine', league: 'L' });
  assert.ok(Math.abs(b.result - 1) < 0.01);
  const c = await market.convert({ amount: 10, from: 'caos', to: 'exaltado', league: 'L' });
  assert.ok(c.result > 0 && c.from === 'Chaos Orb');
  await assert.rejects(market.convert({ amount: 1, from: 'Nonexistent Orb', to: 'div', league: 'L', }), (e) => e.code === 'NOT_FOUND');
  await assert.rejects(market.convert({ amount: -1, from: 'div', to: 'ex', league: 'L' }), (e) => e.code === 'INVALID_ARGS');
});

await test('rares: confidence none, no value, no request', async () => {
  const { market, net } = setup();
  const r = await market.getPrices({ league: 'L', items: [{ name: 'Doom Loop', rarity: 'rare' }, { name: 'Whatever', rarity: 'magic' }] });
  for (const q of r.results) {
    assert.equal(q.confidence, 'none');
    assert.equal(q.price, null);
    assert.match(q.reason, /price check|Upgrader/);
  }
  assert.equal(net.calls.length, 0);
});

await test('uniques: uncorrupted line is the reference; few listings = low confidence', async () => {
  const { market } = setup();
  const r = await market.getPrices({ league: 'L', items: [{ name: "Kaom's Heart", category: 'UniqueArmours' }, { name: 'Temporalis', category: 'UniqueArmours' }] });
  const [kaom, temp] = r.results;
  assert.equal(kaom.price, 0.4613);
  assert.equal(kaom.listings, 61);
  assert.equal(kaom.confidence, 'high');
  assert.ok(kaom.other_lines?.some((l) => l.corrupted && l.price === 0.2));
  assert.equal(temp.confidence, 'low'); // 450 div with 8 listings
});

await test('unknown name: stops after the per-call fetch limit and says how to narrow it', async () => {
  const { market, net } = setup();
  await market.listLeagues();
  const before = net.calls.length;
  const r = await market.getPrices({ league: 'L', items: ['Totally Unknown Thing'] });
  assert.equal(r.results[0].confidence, 'none');
  assert.equal(net.calls.length - before, MAX_FETCH_PER_CALL);
  assert.match(r.results[0].reason, /category/);
});

await test('category listing: sorted by price, paged, with source and as_of', async () => {
  const { market } = setup();
  const r = await market.getPrices({ league: 'L', category: 'Currency', limit: 3 });
  assert.equal(r.results.length, 3);
  assert.ok(r.total >= 10);
  assert.ok(r.results[0].price >= r.results[1].price);
  assert.equal(r.source, 'poe.ninja');
  assert.ok(r.as_of);
});

await test('history: 7-day sparkline turned into prices, trend up for a rising item', async () => {
  const { market } = setup();
  const h = await market.history({ name: 'Orb of Alchemy', league: 'L' });
  assert.equal(h.trend, 'up');
  const pts = h.series[0].points.filter((p) => p.price != null);
  assert.ok(Math.abs(pts[pts.length - 1].price - 0.0125) < 1e-6, 'last point = current price');
  assert.equal(h.series[0].source, 'poe.ninja');
  const none = await market.history({ name: 'x', rarity: 'rare', league: 'L' });
  assert.equal(none.confidence, 'none');
});

await test('budget: what fits cheapest first, over budget, unpriced rares, gain per cost passed through', async () => {
  const { market } = setup();
  const r = await market.estimateBudget({
    league: 'L',
    budget: { amount: 100, currency: 'exalted' },
    candidates: [
      { name: "Kaom's Heart", category: 'UniqueArmours', gain: 10, gain_label: 'EHP %' },
      { name: 'Temporalis', category: 'UniqueArmours' },
      { name: 'Rare boots', rarity: 'rare' },
      { name: 'Cheap thing', price: 20, currency: 'ex', gain: 2 },
      { name: 'Div thing', price: 0.5, currency: 'divine' },
    ],
  });
  assert.equal(r.budget.currency, 'Exalted Orb');
  assert.deepEqual(r.fits.map((x) => x.name), ['Cheap thing', 'Kaom\'s Heart', 'Div thing']);
  assert.ok(r.fits[1].cost > 50 && r.fits[1].cost < 60, `kaom ${r.fits[1].cost} ex`);
  assert.equal(r.over_budget[0].name, 'Temporalis');
  assert.equal(r.unpriced[0].confidence, 'none');
  assert.equal(r.fits[1].gain, 10);
  assert.ok(r.fits[1].gain_per_cost > 0);
  assert.deepEqual(r.cheapest_first_together.items, ['Cheap thing', "Kaom's Heart"]);
});

await test('pluggable provider: GGG exchange adapter adds a second source and an hourly series', async () => {
  const H = Math.floor(T0 / 3_600_000) * 3600 - 3600; // the last closed hour (unix s)
  const cx = {
    get: async () => ({
      league: 'L',
      hour: H,
      hours: [H - 3600, H],
      exValue: [0.0086, 0.0085],
      found: true,
      leagues: ['L'],
      items: {
        'divine orb': { name: 'Divine Orb', div: 1, ex: 117, volume: 900, value: 900, stock: [1, 2], range: null, at: H, series: [1, 1] },
        'orb of alchemy': { name: 'Orb of Alchemy', div: 0.012, ex: 1.4, volume: 4000, value: 48, stock: [1, 2], range: { ref: 'Exalted Orb', lo: 1.3, hi: 1.5 }, at: H, series: [0.011, 0.012] },
      },
    }),
  };
  const { market } = setup();
  market.addProvider(createCxProvider({ cx }));
  const r = await market.getPrices({ league: 'L', items: ['Orb of Alchemy'] });
  const q = r.results[0];
  assert.equal(q.source, 'poe.ninja');
  assert.equal(q.other_sources?.[0]?.source, 'ggg-currency-exchange');
  assert.equal(q.other_sources[0].price, 0.012);
  assert.equal(q.other_sources[0].as_of, new Date((H + 3600) * 1000).toISOString());
  assert.equal(q.other_sources[0].confidence, 'medium'); // 48 div traded
  const only = setup({ providers: [createCxProvider({ cx })] });
  const h = await only.market.history({ name: 'Orb of Alchemy', league: 'L' });
  assert.equal(h.series[0].resolution, 'hour');
  assert.equal(h.series[0].points.length, 2);
});

await test('tools: schemas, service missing = UNAVAILABLE, knowledge hint marks plain bases as rare', async () => {
  const tools = marketTools.createTools();
  const names = tools.map((t) => t.name);
  assert.deepEqual(names, ['list_leagues', 'get_market_prices', 'convert_currency', 'get_price_history', 'estimate_budget_options']);
  for (const t of tools) {
    assert.equal(t.inputSchema.type, 'object');
    assert.equal(t.inputSchema.additionalProperties, false);
    assert.ok(t.description.length > 40);
    JSON.stringify(t.inputSchema);
  }
  const get = (n) => tools.find((t) => t.name === n);
  await assert.rejects(get('convert_currency').handler({ amount: 1, from: 'div', to: 'ex' }, { services: {} }), (e) => e.code === 'UNAVAILABLE');
  const { market, net } = setup();
  const knowledge = {
    find: (kind, name) => (kind === 'item_base' && name === 'Sapphire Ring' ? { id: 'x' } : null),
    getUniqueItem: () => null,
  };
  const r = await get('get_market_prices').handler({ items: [{ name: 'Sapphire Ring' }], league: 'L' }, { services: { market, knowledge } });
  assert.equal(r.results[0].confidence, 'none');
  assert.equal(net.calls.length, 0);
  assert.ok(get('get_market_prices').description.includes('rare'));
});

for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
console.log(errors ? `\n${errors} de ${checked} testes falharam.` : `mercado do copiloto: ${checked} testes OK`);
process.exit(errors ? 1 : 0);
