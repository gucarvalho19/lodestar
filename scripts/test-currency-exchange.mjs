// Official Currency Exchange of GGG (Economy tab): newest hour, volume-weighted price, disk cache and its cleanup,
// Retry-After / X-Rate-Limit, wrong PC clock, timeout and base item id -> name.
// Run: npm run test:cx   (no network: hours recorded on 2026-12-07 in scripts/fixtures/cx/digests.json)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const core = require('../main/src/economy/cx-core.cjs');
const { CurrencyExchange, SERIES_HOURS, KEEP_HOURS, MAX_FILES, READY_SEC } = require('../main/src/economy/currency-exchange.cjs');
const names = require('../main/src/economy/cx-items.json').names;
const fx = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'cx', 'digests.json'), 'utf8'));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const HOUR = 3600;
/** Hours of the recording: 13:00 and 14:00 UTC complete, 15:00 still open (404). */
const H13 = 1796648400;
const H14 = 1796652000;
const H15 = 1796655600;
const DIV = core.REF.divine;
const EX = core.REF.exalted;
const CHAOS = core.REF.chaos;
const FR = 'Forbidden Rites';
const UA = 'Lodestar/9.9.9';
/** Moment of the recording: 2026-12-07 15:31:22 UTC. */
const REC = (H15 + 31 * 60 + 22) * 1000;
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} != ${b}`);

/** Price in Divine straight from the original JSON (written apart from cx-core, to check it). */
function expectedDiv(raw, league, id) {
  const ms = raw.markets.filter((m) => m.league === league);
  const vol = (m, k) => m?.volume_traded?.[k] || 0;
  const pair = (a, b) => ms.find((m) => m.market_pair.includes(a) && m.market_pair.includes(b));
  const val = { [DIV]: 1, [EX]: vol(pair(DIV, EX), DIV) / vol(pair(DIV, EX), EX), [CHAOS]: vol(pair(DIV, CHAOS), DIV) / vol(pair(DIV, CHAOS), CHAOS) };
  let value = 0;
  let qty = 0;
  for (const m of ms) {
    if (!m.market_pair.includes(id)) continue;
    const other = m.market_pair.find((p) => p !== id);
    if (!(other in val) || !vol(m, id) || !vol(m, other)) continue;
    qty += vol(m, id);
    value += vol(m, other) * val[other];
  }
  return value / qty;
}

/** A market as the API writes it. */
const market = (league, a, b, f) => ({
  league,
  market_id: `${a}|${b}`,
  market_pair: [a, b],
  volume_traded: { [a]: f.vol[0], [b]: f.vol[1] },
  lowest_stock: { [a]: f.stock?.[0] ?? 0, [b]: f.stock?.[1] ?? 0 },
  highest_stock: { [a]: f.stock?.[2] ?? 0, [b]: f.stock?.[3] ?? 0 },
  lowest_ratio: { [a]: f.ratio?.[0] ?? 0, [b]: f.ratio?.[1] ?? 0 },
  highest_ratio: { [a]: f.ratio?.[2] ?? 0, [b]: f.ratio?.[3] ?? 0 },
});

/**
 * Fake web.poecdn.com with its own clock: complete hours answer 200 (recorded ones, or a copy of 13:00), the hour still
 * open (and `missing`) 404 with next_change_id = id, like the real one. `status`/`headers` by hour change the answer.
 */
function cdn({ missing = new Set(), status = {}, headers = {}, hang = false } = {}) {
  const s = { now: REC, calls: [], missing, status, headers };
  s.fetch = async (url, init) => {
    s.calls.push({ url, init });
    const u = new URL(url);
    assert.equal(u.host, 'web.poecdn.com');
    assert.equal(u.pathname.split('/').slice(0, -1).join('/'), '/api/currency-exchange/poe2');
    if (hang) {
      return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
    }
    const id = Number(u.pathname.split('/').pop());
    const h = new Headers({ 'content-type': 'application/json', date: new Date(s.now).toUTCString(), ...(s.headers[id] || {}) });
    if (s.status[id]) return new Response('{"error":{"code":3,"message":"Rate limit exceeded"}}', { status: s.status[id], headers: h });
    if (id >= core.hourOf(Math.floor(s.now / 1000)) || s.missing.has(id)) return new Response(JSON.stringify({ next_change_id: id, markets: [] }), { status: 404, headers: h });
    const body = fx.hours[id] ?? { ...fx.hours[H13], next_change_id: id + HOUR };
    return new Response(JSON.stringify(body), { status: 200, headers: h });
  };
  s.ids = (from = 0) => s.calls.slice(from).map((c) => Number(c.url.split('/').pop()));
  return s;
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-cx-'));
const client = (srv, dir, extra = {}) => new CurrencyExchange({ fetch: srv.fetch, dir, userAgent: UA, names, now: () => srv.now + (extra.offset ?? 0), ...extra });
const files = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.json'));

/* ---------- hours ---------- */

test('newest hour: 15:31 -> 14:00; before the digest is out (15:05) -> 13:00; never the open hour', () => {
  assert.equal(core.latestPublishedHour(REC / 1000, READY_SEC), H14);
  assert.equal(core.latestPublishedHour(H15 + 5 * 60, READY_SEC), H13);
  assert.equal(core.latestPublishedHour(H15 + READY_SEC, READY_SEC), H14);
  assert.equal(core.hourOf(H15 + 3599), H15);
  // The recording: the open hour answered 404 with next_change_id = the same id, and a one-year Cache-Control.
  assert.equal(fx.headers[H15].status, 404);
  assert.deepEqual(fx.openHour.body, { next_change_id: H15, markets: [] });
  assert.equal(fx.hours[H14].next_change_id, H15);
  assert.equal(fx.hours[H13].next_change_id, H14);
});

/* ---------- compact copy and price ---------- */

test('compact copy keeps every market and number', () => {
  const raw = fx.hours[H14];
  const c = core.compactHour(raw, H14);
  assert.ok(core.isCompact(c, H14));
  assert.ok(!core.isCompact(c, H13));
  assert.equal(c.next, H15);
  assert.equal(Object.values(c.leagues).reduce((n, l) => n + l.length, 0), raw.markets.length);
  const m = raw.markets.find((x) => x.league === FR);
  const row = c.leagues[FR].find((r) => c.items[r[0]] === m.market_pair[0] && c.items[r[1]] === m.market_pair[1]);
  const [a, b] = m.market_pair;
  assert.deepEqual(row.slice(2), [m.volume_traded[a], m.volume_traded[b], m.lowest_stock[a], m.lowest_stock[b], m.highest_stock[a], m.highest_stock[b], m.lowest_ratio[a], m.lowest_ratio[b], m.highest_ratio[a], m.highest_ratio[b]]);
});

test('price = total value paid / units traded (recorded hour, Forbidden Rites)', () => {
  const raw = fx.hours[H14];
  const h = core.aggregateHour(core.compactHour(raw, H14), FR, names);
  const it = (n) => h.items.get(n);
  // Divine <-> Exalted: 163 Divine for 69349 Exalted in the hour; ratios of the hour between 1:477 and 1:300.
  close(1 / h.value.get(EX), 69349 / 163);
  assert.deepEqual(it('divine orb').top.range, { ref: EX, lo: 300, hi: 477 });
  close(h.value.get(CHAOS), 7734 / 86056);
  close(core.priceOf(it('chaos orb')), 7734 / 86056);
  for (const n of ['Orb of Annulment', 'Greater Orb of Transmutation', 'Mirror of Kalandra', 'Orb of Alchemy', 'Vaal Orb']) {
    const id = Object.keys(names).find((k) => names[k] === n);
    close(core.priceOf(it(n.toLowerCase())), expectedDiv(raw, FR, id));
  }
  assert.equal(h.unmapped.size, 0);
});

test('no trades = stock only; markets without a reference currency left out; unknown id kept by id', () => {
  const X = 'Metadata/Items/Currency/CurrencyRemoveMod';
  const Y = 'Metadata/Items/Currency/CurrencyUpgradeToRare';
  const Z = 'Metadata/Items/Currency/NotARealItem';
  const raw = {
    next_change_id: H14 + HOUR,
    markets: [
      market('L', DIV, EX, { vol: [2, 800], ratio: [1, 350, 1, 450] }),
      market('L', X, EX, { vol: [0, 0], stock: [10, 0, 12, 0] }),
      market('L', X, Y, { vol: [5, 50] }),
      market('L', Z, EX, { vol: [4, 40], ratio: [1, 9, 1, 11] }),
    ],
  };
  const h = core.aggregateHour(core.compactHour(raw, H14), 'L', names);
  const x = h.items.get(names[X].toLowerCase());
  assert.equal(core.priceOf(x), null);
  assert.deepEqual([x.stockLo, x.stockHi], [10, 12]);
  assert.equal(h.items.get(names[Y].toLowerCase()), undefined);
  const z = h.items.get(Z.toLowerCase());
  close(core.priceOf(z), (40 * (2 / 800)) / 4); // 10 Exalted each
  assert.deepEqual(z.top.range, { ref: EX, lo: 9, hi: 11 });
  assert.deepEqual([...h.unmapped], [Z]);
  const s = core.summarize([core.compactHour(raw, H14)], 'L', names);
  assert.equal(s.items[names[X].toLowerCase()], undefined); // never traded: not listed
  assert.deepEqual(s.unmapped, [Z]);
});

test('Chaos with no market against Divine: valued through Exalted', () => {
  const raw = { next_change_id: H14 + HOUR, markets: [market('L', DIV, EX, { vol: [1, 400] }), market('L', CHAOS, EX, { vol: [10, 50] })] };
  const h = core.aggregateHour(core.compactHour(raw, H14), 'L', names);
  close(h.value.get(CHAOS), 5 / 400);
});

test('summary: series of the window, older hour when the newest had no trades, league with no data', () => {
  const s = core.summarize([core.compactHour(fx.hours[H13], H13), core.compactHour(fx.hours[H14], H14)], FR, names);
  assert.equal(s.hour, H14);
  assert.deepEqual(s.hours, [H13, H14]);
  assert.ok(s.found);
  assert.deepEqual(s.leagues, ['Forbidden Rites', 'Standard']);
  const d = s.items['divine orb'];
  assert.equal(d.div, 1);
  close(d.ex, 69349 / 163, 1e-5);
  close(1 / s.exValue[1], 69349 / 163, 1e-5);
  assert.equal(d.series.length, 2);
  assert.equal(d.at, H14);
  const ann = s.items['orb of annulment'];
  close(ann.series[0], expectedDiv(fx.hours[H13], FR, Object.keys(names).find((k) => names[k] === 'Orb of Annulment')), 1e-5);

  const X = 'Metadata/Items/Currency/CurrencyRemoveMod';
  const h1 = { next_change_id: H14, markets: [market('L', DIV, EX, { vol: [1, 400] }), market('L', X, EX, { vol: [2, 100] })] };
  const h2 = { next_change_id: H15, markets: [market('L', DIV, EX, { vol: [1, 500] })] };
  const t = core.summarize([core.compactHour(h1, H13), core.compactHour(h2, H14)], 'L', names);
  const x = t.items[names[X].toLowerCase()];
  assert.equal(x.at, H13);
  assert.deepEqual(x.series, [Number((50 / 400).toPrecision(6)), null]);

  const none = core.summarize([core.compactHour(fx.hours[H14], H14)], 'Liga Que Não Existe', names);
  assert.equal(none.found, false);
  assert.deepEqual(none.items, {});
});

/* ---------- client: network, cache, limits ---------- */

test('first visit: newest hour first, only closed hours, one request per hour, then nothing', async () => {
  const dir = tmp();
  try {
    const srv = cdn();
    const cx = client(srv, dir);
    const d = await cx.get(FR);
    const ids = srv.ids();
    assert.equal(ids.length, SERIES_HOURS);
    assert.equal(ids[0], H14);
    assert.equal(Math.max(...ids), H14); // never the open hour (15:00)
    assert.deepEqual(ids, [...ids].sort((a, b) => b - a)); // newest first
    for (const c of srv.calls) {
      assert.equal(c.init.headers['User-Agent'], UA);
      assert.equal(c.init.cache, 'no-store');
      assert.ok(c.init.signal);
    }
    assert.equal(d.hour, H14);
    assert.equal(d.hours.length, SERIES_HOURS);
    close(d.items['divine orb'].ex, 69349 / 163, 1e-5);
    assert.equal(d.unmapped, undefined);
    // Same hour again (tab reopened, other league): from memory.
    await cx.get(FR);
    await cx.get('Standard', true);
    assert.equal(srv.calls.length, SERIES_HOURS);
    // Another run of the app: from disk.
    const again = client(srv, dir);
    const d2 = await again.get(FR);
    assert.equal(srv.calls.length, SERIES_HOURS);
    assert.deepEqual(d2, d);
    assert.equal(files(dir).length, SERIES_HOURS);
    // Kept on disk: only the compact copy (leagues, item ids, totals).
    const c = JSON.parse(fs.readFileSync(path.join(dir, `poe2-${H14}.json`), 'utf8'));
    assert.deepEqual(Object.keys(c).sort(), ['id', 'items', 'leagues', 'next', 'v']);
    // One hour later: just the new hour.
    srv.now += HOUR * 1000;
    await again.get(FR);
    assert.deepEqual(srv.ids(SERIES_HOURS), [H15]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('two requests at the same time share one download', async () => {
  const dir = tmp();
  try {
    const srv = cdn();
    const cx = client(srv, dir);
    await Promise.all([cx.get(FR), cx.get('Standard'), cx.get(FR)]);
    assert.equal(srv.calls.length, SERIES_HOURS);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('before the digest is out the hour is not asked; a late digest (404) is retried only after 5 min', async () => {
  const dir = tmp();
  try {
    const srv = cdn();
    srv.now = (H15 + 5 * 60) * 1000; // 15:05: 14:00 not out yet
    const cx = client(srv, dir);
    assert.equal((await cx.get(FR)).hour, H13);
    assert.equal(Math.max(...srv.ids()), H13);

    // 16:09, but the 15:00 digest is late: 404, the newest stays 14:00, without error.
    srv.now = (H15 + HOUR + 9 * 60) * 1000;
    const late = cdn({ missing: new Set([H15]) });
    late.now = srv.now;
    const cx2 = client(late, dir);
    const d = await cx2.get(FR);
    assert.equal(d.hour, H14);
    assert.deepEqual(late.ids(), [H15, H14]);
    late.now += 30_000;
    await cx2.get(FR);
    await cx2.get(FR, true); // refresh button: retries sooner, but not within 1 min
    assert.equal(late.calls.length, 2);
    late.now += 5 * 60_000;
    late.missing.clear(); // the digest came out
    const d2 = await cx2.get(FR);
    assert.deepEqual(late.ids(2), [H15]);
    assert.equal(d2.hour, H15);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Retry-After: stops the round, keeps the cached hours, waits before asking again', async () => {
  const dir = tmp();
  try {
    const srv = cdn({ status: { [H13]: 429 }, headers: { [H13]: { 'retry-after': '120' } } });
    const cx = client(srv, dir);
    const d = await cx.get(FR);
    // 14:00 alone, then one round of 3 (13:00 answers 429): no other round.
    assert.equal(srv.calls.length, 4);
    assert.equal(d.hour, H14);
    srv.now += 60_000;
    await cx.get(FR, true);
    assert.equal(srv.calls.length, 4);
    srv.now += 61_000;
    srv.status = {};
    await cx.get(FR);
    const later = srv.ids(4);
    assert.equal(later.length, SERIES_HOURS - 4); // the rest of the window
    assert.ok(!later.includes(H13)); // the hour that failed waits its 5 minutes
    srv.now += 5 * 60_000;
    const before = srv.calls.length;
    const d2 = await cx.get(FR);
    assert.deepEqual(srv.ids(before), [H13]);
    assert.equal(d2.hours.length, SERIES_HOURS);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rate-limit headers: Retry-After (seconds or date) and X-Rate-Limit-*-State', () => {
  const now = Date.UTC(2026, 11, 7, 15, 0, 0);
  const h = (o) => (n) => o[n];
  assert.equal(core.rateLimitWaitMs(h({}), now), 0);
  assert.equal(core.rateLimitWaitMs(h({ 'retry-after': '10' }), now), 10_000);
  assert.equal(core.rateLimitWaitMs(h({ 'retry-after': new Date(now + 30_000).toUTCString() }), now), 30_000);
  // Official example (D-IDX): Client 10:5:10 with state 11:5:10 -> restricted for 10 s.
  assert.equal(core.rateLimitWaitMs(h({ 'x-rate-limit-rules': 'client', 'x-rate-limit-client': '10:5:10', 'x-rate-limit-client-state': '11:5:10' }), now), 10_000);
  // At the maximum, not yet restricted: waits the window (60 s).
  assert.equal(core.rateLimitWaitMs(h({ 'x-rate-limit-rules': 'Ip', 'x-rate-limit-ip': '5:10:60,15:60:300', 'x-rate-limit-ip-state': '1:10:0,15:60:0' }), now), 60_000);
  assert.equal(core.rateLimitWaitMs(h({ 'x-rate-limit-rules': 'Ip', 'x-rate-limit-ip': '5:10:60', 'x-rate-limit-ip-state': '1:10:0' }), now), 0);
});

test('X-Rate-Limit restriction on a 200 also holds the next requests', async () => {
  const dir = tmp();
  try {
    const srv = cdn({ headers: { [H14]: { 'x-rate-limit-rules': 'ip', 'x-rate-limit-ip': '10:60:120', 'x-rate-limit-ip-state': '11:60:120' } } });
    const cx = client(srv, dir);
    const d = await cx.get(FR);
    assert.equal(srv.calls.length, 1);
    assert.equal(d.hour, H14);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cache cleanup: hours past 48 h deleted, at most 60 files, broken file downloaded again', async () => {
  assert.deepEqual(core.hoursToPrune([H14, H14 - KEEP_HOURS * HOUR, H14 - KEEP_HOURS * HOUR - HOUR], H14, KEEP_HOURS, MAX_FILES), [H14 - KEEP_HOURS * HOUR - HOUR]);
  const many = Array.from({ length: MAX_FILES + 5 }, (_, i) => H14 - i * 60); // 65 ids inside the age limit
  assert.deepEqual(core.hoursToPrune(many, H14, KEEP_HOURS, MAX_FILES).sort((a, b) => a - b), many.slice(-5).sort((a, b) => a - b));

  const dir = tmp();
  try {
    const srv = cdn();
    await client(srv, dir).get(FR);
    assert.equal(files(dir).length, SERIES_HOURS);
    // A broken file and a leftover .tmp: deleted, the hour downloaded again.
    fs.writeFileSync(path.join(dir, `poe2-${H13}.json`), '{"v":1,"id":');
    fs.writeFileSync(path.join(dir, `poe2-${H13}.json.tmp`), 'x');
    const before = srv.calls.length;
    await client(srv, dir).get(FR);
    assert.deepEqual(srv.ids(before), [H13]);
    assert.ok(!fs.existsSync(path.join(dir, `poe2-${H13}.json.tmp`)));
    // Three days later: everything old is gone, only the new window stays.
    srv.now += 3 * 24 * HOUR * 1000;
    await client(srv, dir).get(FR);
    const left = files(dir).map((f) => Number(/^poe2-(\d+)\.json$/.exec(f)[1]));
    assert.equal(left.length, SERIES_HOURS);
    assert.ok(Math.min(...left) > Math.floor(srv.now / 1000) - KEEP_HOURS * HOUR);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PC clock 3 h ahead: one 404, then the server clock (Date header) is used', async () => {
  const dir = tmp();
  try {
    const srv = cdn();
    const cx = client(srv, dir, { offset: 3 * HOUR * 1000 });
    const d = await cx.get(FR);
    assert.equal(d.hour, H14);
    const ids = srv.ids();
    assert.ok(ids[0] > H14); // the first guess, by the wrong clock
    assert.equal(ids.filter((id) => id > H14).length, 1);
    assert.equal(ids.length, SERIES_HOURS + 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PC clock 2 h behind: the newest hours are still fetched', async () => {
  const dir = tmp();
  try {
    const srv = cdn();
    const cx = client(srv, dir, { offset: -2 * HOUR * 1000 });
    const d = await cx.get(FR);
    assert.equal(d.hour, H14);
    assert.equal(new Set(srv.ids()).size, srv.calls.length); // no hour asked twice
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('timeout and no connection: clear error when nothing is cached', async () => {
  const dir = tmp();
  try {
    const srv = cdn({ hang: true });
    const cx = client(srv, dir, { timeoutMs: 30 });
    await assert.rejects(cx.get(FR), (err) => err.network === true);
    assert.equal(srv.calls.length, 1); // no connection: the rest of the round is not tried
    const off = cdn();
    off.fetch = async () => {
      throw new TypeError('fetch failed');
    };
    await assert.rejects(client(off, dir).get(FR), /Sem conexão com a bolsa oficial/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------- base item id -> name ---------- */

test('item names: references, every recorded item, and the tier the icon cannot tell apart', () => {
  assert.equal(names[DIV], 'Divine Orb');
  assert.equal(names[EX], 'Exalted Orb');
  assert.equal(names[CHAOS], 'Chaos Orb');
  // Same picture as "Orb of Transmutation" (CurrencyUpgradeToMagic.png); only the id tells them apart.
  assert.equal(names['Metadata/Items/Currency/CurrencyUpgradeToMagic'], 'Orb of Transmutation');
  assert.equal(names['Metadata/Items/Currency/CurrencyUpgradeToMagic2'], 'Greater Orb of Transmutation');
  const ids = new Set(Object.values(fx.hours).flatMap((h) => h.markets.flatMap((m) => m.market_pair)));
  for (const id of ids) assert.ok(names[id], `no name for ${id}`);
  assert.ok(Object.keys(names).length > 1500);
  assert.ok(Object.keys(names).every((k) => k.startsWith('Metadata/Items/')));
});

let checked = 0;
let errors = 0;
// AbortSignal.timeout does not keep Node alive (the app does): without this, the timeout test would end the run early.
const keepAlive = setInterval(() => {}, 1000);
for (const [name, fn] of tests) {
  checked++;
  try {
    await fn();
  } catch (err) {
    errors++;
    console.error(`FALHOU: ${name}\n  ${err.stack || err.message}`);
  }
}
clearInterval(keepAlive);
console.log(errors ? `\n${errors} de ${checked} testes falharam.` : `bolsa oficial (GGG): ${checked} testes OK`);
process.exit(errors ? 1 : 0);
