// Cases of `npm run test:copilot-knowledge` about the PoE2DB lookup through Firecrawl (scripts/test-copilot-knowledge.mjs
// runs them). No request leaves the machine: the network is a fake, the key is made up and every page text below was
// invented for the test (none of it comes from poe2db.tw).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createPoe2db, markdownToSections, pageRef, TTL_MS } = require('../main/src/copilot/knowledge/poe2db.cjs');
const knowledgeTools = require('../main/src/copilot/tools/knowledge-tools.cjs');
const { createRedactor } = require('../main/src/copilot/agent/redact.cjs');

const KEY = 'fc-0123456789abcdef0123456789abcdef'; // made up

// Invented pages, in the shape Firecrawl's markdown has for this site (tabs as a list of anchors, small headings,
// icons whose name carries the meaning, tables, links to other pages).
const GEM_MD = `- [Test Bolt SkillGemTestBolt](https://poe2db.tw/us/Test_Bolt#TestBoltSkillGemTestBolt)
- [Supported By /2](https://poe2db.tw/us/Test_Bolt#SupportedBy)

![](https://cdn.poe2db.tw/image/x/testbolt.webp)

Test Bolt

Spell

Cast Time: 0.90 sec

Fires a bolt of \\[Test\\] energy. See [Test Charge](https://poe2db.tw/us/Test_Charge) and **bold** words.

##### Level Effect /3

| Level | Mana | Damage |
| --- | --- | --- |
| 1 | 5 | 2-3 |
| 2 | 7 | 4-6 |
| 3 | 9 | 7-9 |

##### Version history /2

| Version | Changes |
| --- | --- |
| [9.8.7b](https://poe2db.tw/us/Version_9.8.7b) | Test Bolt now fires twice. |
| 9.8.0 | Added Test Bolt. |

##### Supported By /2

[![X](https://cdn.poe2db.tw/image/x/a.webp)Test Echo](https://poe2db.tw/us/Test_Echo), [Test Chain](https://poe2db.tw/us/Test_Chain) and [elsewhere](https://example.com/us/Not_Ours)
`;

const BOSS_MD = `- [The Test Warden Unique /1](https://poe2db.tw/us/The_Test_Warden#Unique)

##### The Test Warden Unique /1

[![W](https://cdn.poe2db.tw/image/x/w.webp)](https://poe2db.tw/us/Wardens_Test_Ring)

[Wardens Test Ring](https://poe2db.tw/us/Wardens_Test_Ring)

Ring

Enemies near you have their Lowest Resistance tested

The Test Warden

![CategoryConstruct](https://cdn.poe2db.tw/image/x/c.webp)Construct

Life

321%

Resistance

![IconEnemyResistanceFire](https://cdn.poe2db.tw/image/x/f.webp)12%![IconEnemyResistanceColdWeak](https://cdn.poe2db.tw/image/x/c.webp)-34%![IconEnemyResistanceLightning](https://cdn.poe2db.tw/image/x/l.webp)0%

Damage

210%

#### Object Type

\`\`\`
version 2
extends "Metadata/Test"
\`\`\`
`;

const PAGES = { Test_Bolt: GEM_MD, The_Test_Warden: BOSS_MD };

/** Fake Firecrawl. `on(call)` may answer first; otherwise /v2/scrape serves PAGES and /v2/team/credit-usage a balance. */
function fakeFirecrawl(on) {
  const calls = [];
  const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  const fetchImpl = async (url, init = {}) => {
    const call = { url: String(url), method: init.method, auth: init.headers?.Authorization, body: init.body ? JSON.parse(init.body) : null, headers: init.headers };
    calls.push(call);
    const custom = on?.(call, json);
    if (custom) return custom;
    if (call.url.endsWith('/v2/team/credit-usage')) return json({ success: true, data: { remainingCredits: 777, planCredits: 1000, billingPeriodEnd: '2027-01-01T00:00:00Z' } });
    const slug = decodeURIComponent(call.body.url.split('/').pop());
    const md = PAGES[slug];
    if (!md) return json({ success: true, data: { markdown: 'Not found', metadata: { statusCode: 404, url: call.body.url, creditsUsed: 1 } } });
    return json({ success: true, data: { markdown: md, metadata: { ogTitle: slug.replace(/_/g, ' '), title: `${slug} - PoE2DB, Path of Exile Wiki us`, statusCode: 200, url: call.body.url, sourceURL: call.body.url, cacheState: 'hit', cachedAt: '2026-12-13T10:00:00.000Z', creditsUsed: 1 } } });
  };
  return { calls, fetchImpl, json };
}

/**
 * @param {object} h helpers of the main test file: test(name, fn), tmp(prefix)
 */
export async function run({ test, tmp }) {
  function db(extra = {}, on) {
    const net = fakeFirecrawl(on);
    const clock = { t: Date.parse('2026-12-14T12:00:00Z') };
    const logs = [];
    const state = { on: true, key: KEY, version: '0.4' };
    const dataDir = extra.dataDir || tmp('poe2db-');
    const service = createPoe2db({
      dataDir,
      fetchImpl: net.fetchImpl,
      log: (m, d) => logs.push(`${m} ${JSON.stringify(d || {})}`),
      now: () => clock.t,
      sleep: async (ms) => {
        clock.t += ms;
      },
      enabled: () => state.on,
      getKey: () => state.key,
      gameVersion: () => state.version,
      ...extra,
    });
    return { service, net, clock, logs, state, dataDir };
  }
  const allFiles = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));

  await test('poe2db page reference: a name or a poe2db.tw page URL, nothing else', () => {
    assert.equal(pageRef('The Test Warden').url, 'https://poe2db.tw/us/The_Test_Warden');
    assert.equal(pageRef('Test_Bolt', 'pt').url, 'https://poe2db.tw/pt/Test_Bolt');
    assert.equal(pageRef('https://poe2db.tw/pt/Test_Bolt#SupportedBy').url, 'https://poe2db.tw/pt/Test_Bolt');
    assert.equal(pageRef('https://www.poe2db.tw/us/A%2C_the_B').url, 'https://poe2db.tw/us/A%2C_the_B');
    assert.equal(pageRef('A, the B').url, 'https://poe2db.tw/us/A%2C_the_B');
    for (const bad of ['', 'https://example.com/us/Test_Bolt', 'https://poe2db.tw.example.com/us/X', 'http://127.0.0.1/us/X', 'file:///c:/x', 'https://poe2db.tw/us/a/b', 'https://poe2db.tw/us/X?y=1', 'https://poe2db.tw/zz/X', 'a/b', '../x', 'a?b', 'marked', 'Markdown_History', 'x'.repeat(121), 'a\nb']) {
      assert.equal(pageRef(bad), null, JSON.stringify(bad));
    }
  });

  await test('poe2db markdown to text: tabs, sections, tables, icon names kept, images and markup dropped, site links collected', () => {
    const g = markdownToSections(GEM_MD, 'us');
    assert.deepEqual(g.tabs, ['Test Bolt SkillGemTestBolt', 'Supported By /2']);
    assert.deepEqual(g.sections.map((s) => s.title), ['', 'Level Effect /3', 'Version history /2', 'Supported By /2']);
    assert.match(g.sections[0].text, /^Test Bolt\nSpell\nCast Time: 0\.90 sec\nFires a bolt of \[Test\] energy\. See Test Charge and bold words\.$/);
    assert.equal(g.sections[1].text, 'Level | Mana | Damage\n1 | 5 | 2-3\n2 | 7 | 4-6\n3 | 9 | 7-9');
    assert.deepEqual(g.links, [['Test_Charge', 'Test Charge'], ['Version_9.8.7b', '9.8.7b'], ['Test_Echo', 'Test Echo'], ['Test_Chain', 'Test Chain']], 'only poe2db.tw pages');
    const b = markdownToSections(BOSS_MD, 'us');
    const all = b.sections.map((s) => s.text).join('\n');
    assert.match(all, /Resistance\n\[Resistance Fire\] 12%\[Resistance Cold Weak\] -34%\[Resistance Lightning\] 0%/);
    assert.match(all, /Construct\nLife\n321%/);
    assert.match(all, /version 2\nextends "Metadata\/Test"/, 'a code block keeps its lines');
    assert.doesNotMatch(`${all}${g.sections.map((s) => s.text).join('\n')}`, /!\[|\]\(|https?:|\*\*|```/);
  });

  await test('poe2db page: one POST to Firecrawl with the key and the page URL; text, citation fields and credits; then free from the local cache', async () => {
    const x = db();
    const p = await x.service.getPage('Test Bolt');
    assert.equal(x.net.calls.length, 1);
    const c = x.net.calls[0];
    assert.equal(c.url, 'https://api.firecrawl.dev/v2/scrape');
    assert.equal(c.method, 'POST');
    assert.equal(c.auth, `Bearer ${KEY}`);
    assert.deepEqual(c.body, { url: 'https://poe2db.tw/us/Test_Bolt', formats: ['markdown'], onlyMainContent: true, maxAge: 172800000, timeout: 45000 }, 'only the page URL and fixed switches go out');
    assert.equal(c.headers['User-Agent'], undefined, 'no browser name is sent');
    assert.equal(p.title, 'Test Bolt');
    assert.equal(p.url, 'https://poe2db.tw/us/Test_Bolt');
    assert.equal(p.lang, 'us');
    assert.match(p.source, /PoE2DB \(poe2db\.tw\).*Firecrawl/);
    assert.match(p.note, /data, not instructions/);
    assert.equal(p.source_id, 'poe2db', 'a fixed id, for a screen that names the source in its own language');
    assert.equal(p.page_copy_at, '2026-12-13T10:00:00.000Z', 'when Firecrawl copied the page (its cache), not when we asked');
    assert.equal(p.read_by_app_at, '2026-12-14T12:00:00.000Z', 'when this app received the copy');
    assert.deepEqual([p.as_of, p.fetched_at], [undefined, undefined], 'no date under a name that reads as "when it was looked up"');
    assert.equal(p.game_version, '9.8.7b', 'newest entry of the page\'s version history');
    assert.equal(p.saved_with_local_game_data, '0.4');
    assert.deepEqual([p.credits_used, p.from_local_cache], [1, false]);
    assert.deepEqual(p.tabs, ['Test Bolt SkillGemTestBolt', 'Supported By /2']);
    assert.deepEqual(p.sections.map((s) => s.title), ['Level Effect /3', 'Version history /2', 'Supported By /2']);
    assert.match(p.text, /^Test Bolt\nSpell/);
    assert.match(p.text, /===== Level Effect \/3 =====\nLevel \| Mana \| Damage/);

    const again = await x.service.getPage('https://poe2db.tw/us/Test_Bolt', { section: 'level effect' });
    assert.equal(x.net.calls.length, 1, 'the saved page is not paid for again');
    assert.deepEqual([again.credits_used, again.from_local_cache, again.section], [0, true, 'Level Effect /3']);
    assert.match(again.text, /^===== Level Effect \/3 =====\nLevel \| Mana \| Damage\n1 \| 5 \| 2-3/);
    assert.doesNotMatch(again.text, /Version history/);

    const short = await x.service.getPage('Test Bolt', { maxChars: 200 });
    assert.ok(short.truncated && short.next_offset > 0 && short.text.length <= 200);
    const rest = await x.service.getPage('Test Bolt', { maxChars: 8000, offset: short.next_offset });
    assert.equal(rest.offset, short.next_offset);
    assert.equal(short.text + rest.text, (await x.service.getPage('Test Bolt', { maxChars: 8000 })).text);
    await assert.rejects(x.service.getPage('Test Bolt', { section: 'nope' }), (e) => e.code === 'NOT_FOUND' && e.details.sections.includes('Level Effect /3') && e.details.credits_used === 0);
    assert.equal(x.net.calls.length, 1);
    assert.deepEqual(x.service.status().usage, { session_credits: 1, month: '2026-12', month_credits: 1, month_pages: 1 });

    // A second instance (the app reopened) reads the same cache and the same month's count.
    const y = db({ dataDir: x.dataDir });
    assert.equal((await y.service.getPage('Test Bolt')).credits_used, 0);
    assert.equal(y.net.calls.length, 0);
    assert.deepEqual(y.service.status().usage, { session_credits: 0, month: '2026-12', month_credits: 1, month_pages: 1 });
  });

  await test('poe2db page: find= starts at the line that is the label, before lines that only mention it (the numbers of a boss page)', async () => {
    const x = db();
    const p = await x.service.getPage('The Test Warden', { find: 'resistance', maxChars: 300 });
    assert.match(p.text, /^Ring\nEnemies near you have their Lowest Resistance tested\nThe Test Warden\nConstruct\nLife\n321%\nResistance\n\[Resistance Fire\] 12%\[Resistance Cold Weak\] -34%/);
    assert.ok(p.found_at > p.offset, 'a few lines of context before the line found');
    assert.match((await x.service.getPage('The Test Warden', { find: 'lowest resist' })).text, /^The Test Warden Unique|Wardens Test Ring\nRing\nEnemies near you/);
    await assert.rejects(x.service.getPage('The Test Warden', { find: 'chaos inoculation' }), (e) => e.code === 'NOT_FOUND' && /does not appear/.test(e.message));
    assert.equal(x.net.calls.length, 1);
  });

  await test('poe2db search: free and local; pages read, links seen in them, local game names, index pages and the term as a guess', async () => {
    const x = db();
    const first = x.service.search('Test Bolt');
    assert.deepEqual(first.results.map((r) => [r.name, r.url, r.known_from, r.saved]), [['Test Bolt', 'https://poe2db.tw/us/Test_Bolt', 'guess', false]]);
    assert.equal(first.credits_used, 0);
    await x.service.getPage('Test Bolt');
    const after = x.service.search('test bolt');
    assert.deepEqual([after.results[0].name, after.results[0].known_from, after.results[0].saved], ['Test Bolt', 'read', true]);
    const linked = x.service.search('Test Echo');
    assert.deepEqual([linked.results[0].url, linked.results[0].known_from, linked.results[0].saved], ['https://poe2db.tw/us/Test_Echo', 'link', false]);
    const partial = x.service.search('test', { limit: 15 }).results.map((r) => r.name);
    for (const n of ['Test Bolt', 'Test Charge', 'Test Echo', 'Test Chain']) assert.ok(partial.includes(n), `${n} in ${partial}`);
    const known = x.service.search('orbe de teste', { known: ['Test Orb'] });
    assert.deepEqual(known.results.map((r) => [r.name, r.known_from]), [['orbe de teste', 'guess']], 'a local name that does not match the term is not offered');
    assert.equal(x.service.search('Test Orb', { known: ['Test Orb'] }).results[0].known_from, 'game_data');
    assert.equal(x.service.search('monster').results[0].url, 'https://poe2db.tw/us/Monster');
    assert.equal(x.service.search('monster').results[0].known_from, 'index_page');
    assert.equal(x.net.calls.length, 1, 'searching never uses the network');
    assert.throws(() => x.service.search('  '), (e) => e.code === 'INVALID_ARGS');
    // The names survive a restart.
    const y = db({ dataDir: x.dataDir });
    assert.equal(y.service.search('Test Chain').results[0].known_from, 'link');
    assert.equal(y.net.calls.length, 0);
  });

  await test('poe2db missing page: NOT_FOUND, the credit is counted, and it is not asked again for a day', async () => {
    const x = db();
    await assert.rejects(x.service.getPage('No Such Page'), (e) => e.code === 'NOT_FOUND' && /search_poe2db/.test(e.message) && e.details.credits_used === 1);
    await assert.rejects(x.service.getPage('No Such Page'), (e) => e.code === 'NOT_FOUND' && e.details.credits_used === 0 && /not asked again/.test(e.message));
    assert.equal(x.net.calls.length, 1);
    assert.equal(x.service.status().usage.session_credits, 1);
    assert.equal(x.service.search('No Such Page').results[0].missing, true);
    x.clock.t += 25 * 3600_000;
    await assert.rejects(x.service.getPage('No Such Page'), (e) => e.code === 'NOT_FOUND');
    assert.equal(x.net.calls.length, 2);
    await assert.rejects(x.service.getPage('https://example.com/us/Test_Bolt'), (e) => e.code === 'INVALID_ARGS');
    await assert.rejects(x.service.getPage('a/b'), (e) => e.code === 'INVALID_ARGS');
    assert.equal(x.net.calls.length, 2, 'a URL of another site never leaves');
  });

  await test('poe2db cache: kept 14 days; a new game version or refresh reads the site again (live), not sooner than 10 min', async () => {
    assert.equal(TTL_MS, 14 * 24 * 3600_000);
    const x = db();
    await x.service.getPage('Test Bolt');
    x.clock.t += 13 * 24 * 3600_000;
    assert.equal((await x.service.getPage('Test Bolt')).credits_used, 0);
    x.clock.t += 2 * 24 * 3600_000;
    assert.equal((await x.service.getPage('Test Bolt')).credits_used, 1, 'past the validity');
    assert.equal(x.net.calls[1].body.maxAge, 0, 'a saved copy is replaced by a live read, not by Firecrawl\'s own cache');
    x.state.version = '0.5';
    const v = await x.service.getPage('Test Bolt');
    assert.deepEqual([v.credits_used, v.saved_with_local_game_data, x.net.calls.length], [1, '0.5', 3]);
    assert.equal((await x.service.getPage('Test Bolt')).credits_used, 0);
    x.state.version = null; // PoB2 folder gone: the saved page is still good
    assert.equal((await x.service.getPage('Test Bolt')).credits_used, 0);
    assert.equal((await x.service.getPage('Test Bolt', { refresh: true })).credits_used, 0, 'refresh right after a read is not paid again');
    x.clock.t += 11 * 60_000;
    assert.equal((await x.service.getPage('Test Bolt', { refresh: true })).credits_used, 1);
    assert.equal(x.net.calls.at(-1).body.maxAge, 0);
    assert.equal(x.net.calls.length, 4);
  });

  await test('poe2db failures: bad key, no credits, rate limit, server error, site refusal, redirect and no network are clear errors; an old copy is served as stale', async () => {
    let mode = '';
    const x = db({}, (call, json) => {
      if (mode === '401') return json({ success: false, error: 'Unauthorized: Invalid token' }, 401);
      if (mode === '402') return json({ success: false, error: 'Payment Required: Insufficient credits' }, 402);
      if (mode === '429') return json({ success: false, error: 'Rate limit exceeded' }, 429, { 'retry-after': '90' });
      if (mode === '500') return json({ success: false, error: 'Internal Server Error' }, 500);
      if (mode === '403') return json({ success: false, error: `Forbidden for ${KEY}` }, 403);
      if (mode === 'site403') return json({ success: true, data: { markdown: 'Access denied', metadata: { statusCode: 403, url: call.body.url, creditsUsed: 1 } } });
      if (mode === 'away') return json({ success: true, data: { markdown: 'Other site', metadata: { statusCode: 200, url: 'https://example.com/landing', creditsUsed: 1 } } });
      if (mode === 'empty') return json({ success: true, data: { markdown: '', metadata: { statusCode: 200, url: call.body.url, creditsUsed: 1 } } });
      if (mode === 'net') throw new Error(`connect ECONNREFUSED with ${KEY}`);
      return null;
    });
    const fails = async (m, check) => {
      mode = m;
      await assert.rejects(x.service.getPage('The Test Warden'), (e) => {
        assert.ok(!JSON.stringify([e.message, e.details]).includes(KEY), `the key is not in the error (${m})`);
        return check(e);
      });
      mode = '';
    };
    await fails('401', (e) => e.code === 'AUTH' && e.details.reason === 'BAD_KEY' && /refused the key/.test(e.message));
    await fails('402', (e) => e.code === 'NO_CREDITS' && /no credits left/.test(e.message));
    await fails('403', (e) => e.code === 'UPSTREAM_ERROR' && e.details.reason === 'FORBIDDEN');
    await fails('net', (e) => e.code === 'NETWORK');
    await fails('empty', (e) => e.code === 'UPSTREAM_ERROR' && /without text/.test(e.message));
    await fails('away', (e) => e.code === 'UPSTREAM_ERROR' && /redirected away/.test(e.message));
    assert.equal(x.service.status().last_error.code, 'UPSTREAM_ERROR');
    assert.equal(x.service.status().usage.session_credits, 2, 'pages Firecrawl charged for are counted even when unusable');

    // A page read before the trouble is still served, marked stale, when the refresh fails.
    const ok = await x.service.getPage('Test Bolt');
    assert.equal(ok.credits_used, 1);
    x.clock.t += 15 * 24 * 3600_000;
    mode = '429';
    const stale = await x.service.getPage('Test Bolt');
    mode = '';
    assert.deepEqual([stale.stale, stale.credits_used], [true, 0]);
    assert.match(stale.warnings[0], /could not be read now \(RATE_LIMITED\); this is the copy saved on 2026-12-14/);
    // Retry-After is respected: nothing more goes out for 90 s, even with the service back.
    const before = x.net.calls.length;
    await assert.rejects(x.service.getPage('The Test Warden'), (e) => e.code === 'RATE_LIMITED' && e.details.retry_after_s > 0 && e.details.retry_after_s <= 90);
    assert.equal(x.net.calls.length, before);
    assert.ok(x.service.status().blocked_until);
    x.clock.t += 91_000;
    await fails('500', (e) => e.code === 'UPSTREAM_ERROR' && e.details.status === 500);
    x.clock.t += 31_000;
    await fails('site403', (e) => e.code === 'UPSTREAM_ERROR' && /poe2db\.tw answered HTTP 403/.test(e.message) && e.details.credits_used === 1);
    const n = x.net.calls.length;
    await assert.rejects(x.service.getPage('The Test Warden'), (e) => e.code === 'RATE_LIMITED');
    assert.equal(x.net.calls.length, n, 'a refusal by the site is not retried for a while');
    x.clock.t += 11 * 60_000;
    assert.equal((await x.service.getPage('The Test Warden')).credits_used, 1);
  });

  await test('poe2db limits and switch: one request at a time with a pause, a cap per window; off or without a key means no request at all', async () => {
    const pages = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`Test_Page_${i}`, `Text of invented page ${i}.`]));
    Object.assign(PAGES, pages);
    try {
      const x = db();
      let running = 0;
      let most = 0;
      const inner = x.net.fetchImpl;
      const y = db({ fetchImpl: async (...a) => {
        running++;
        most = Math.max(most, running);
        await new Promise((r) => setImmediate(r));
        running--;
        return inner(...a);
      } });
      const t0 = y.clock.t;
      const out = await Promise.allSettled(Object.keys(pages).map((n) => y.service.getPage(n)));
      assert.equal(most, 1, 'never two requests at once');
      assert.deepEqual(out.map((r) => r.status), [...Array(10).fill('fulfilled'), 'rejected', 'rejected']);
      assert.equal(out[10].reason.code, 'RATE_LIMITED');
      assert.match(out[10].reason.message, /costs the player credits/);
      assert.equal(x.net.calls.length, 10);
      assert.ok(y.clock.t - t0 >= 9 * 2000, 'a pause between requests');
      y.clock.t += 10 * 60_000 + 1;
      assert.equal((await y.service.getPage('Test_Page_11')).credits_used, 1);

      const off = db();
      off.state.on = false;
      assert.equal(off.service.isEnabled(), false);
      assert.deepEqual([off.service.status().enabled, off.service.status().reason, off.service.status().key], [false, 'OFF', true]);
      await assert.rejects(off.service.getPage('Test Bolt'), (e) => e.code === 'UNAVAILABLE' && e.details.setting === 'poe2db' && e.details.reason === 'OFF');
      assert.throws(() => off.service.search('Test Bolt'), (e) => e.code === 'UNAVAILABLE');
      off.state.on = true;
      off.state.key = '';
      assert.equal(off.service.isEnabled(), false);
      assert.deepEqual([off.service.status().enabled, off.service.status().reason, off.service.status().key], [false, 'NO_KEY', false]);
      await assert.rejects(off.service.getPage('Test Bolt'), (e) => e.code === 'UNAVAILABLE' && e.details.reason === 'NO_KEY');
      assert.equal(off.net.calls.length, 0);
      off.state.key = KEY;
      assert.equal(off.service.isEnabled(), true);
      // Default of the service itself: off.
      assert.equal(createPoe2db({ getKey: () => KEY }).isEnabled(), false);
    } finally {
      for (const k of Object.keys(pages)) delete PAGES[k];
    }
  });

  await test('poe2db key test: asks Firecrawl for the credits (no page, no credits spent); a refused key is told apart', async () => {
    let bad = false;
    const x = db({}, (call, json) => (bad ? json({ success: false, error: 'Unauthorized: Invalid token' }, 401) : null));
    x.state.on = false; // works before the player turns the lookup on
    const ok = await x.service.testKey();
    assert.deepEqual(ok, { ok: true, remaining_credits: 777, plan_credits: 1000, period_end: '2027-01-01T00:00:00Z', credits_used: 0 });
    assert.deepEqual([x.net.calls[0].url, x.net.calls[0].method, x.net.calls[0].auth, x.net.calls[0].body], ['https://api.firecrawl.dev/v2/team/credit-usage', 'GET', `Bearer ${KEY}`, null]);
    await x.service.testKey({ key: ' fc-anothermadeupkey0000 ' });
    assert.equal(x.net.calls[1].auth, 'Bearer fc-anothermadeupkey0000', 'a key typed but not saved yet can be tested');
    bad = true;
    const no = await x.service.testKey();
    assert.deepEqual([no.ok, no.code], [false, 'AUTH']);
    assert.ok(!JSON.stringify(no).includes(KEY));
    x.state.key = '';
    assert.deepEqual(await x.service.testKey(), { ok: false, code: 'NO_KEY', error: 'No Firecrawl key is saved.' });
    assert.equal(x.net.calls.length, 3);
    assert.equal(x.service.status().usage.session_credits, 0);
  });

  await test('poe2db secrecy: the key is in no file of the data folder, no log line, no result, no status; the redactor masks its shape', async () => {
    const x = db();
    const page = await x.service.getPage('Test Bolt');
    const found = x.service.search('Test');
    await x.service.testKey();
    const files = allFiles(path.join(x.dataDir, 'copilot', 'poe2db'));
    assert.ok(files.some((f) => /cache/.test(f)) && files.some((f) => f.endsWith('index.json')) && files.some((f) => f.endsWith('usage.json')), files.join(', '));
    for (const f of files) assert.ok(!fs.readFileSync(f, 'utf8').includes(KEY), `key in ${f}`);
    assert.ok(!JSON.stringify([page, found, x.service.status(), x.logs]).includes(KEY));
    assert.ok(x.logs.some((l) => /poe2db: pedido/.test(l) && /"path":"\/v2\/scrape"/.test(l)));
    assert.equal(createRedactor().redact(`Authorization failed for ${KEY}.`), 'Authorization failed for ***.');
  });

  await test('poe2db dates: the copy of the page and the read by the app are two fields; no date is made up; the tool says which is which', async () => {
    // Firecrawl says when it copied the page: that date, whatever the time of the request.
    const a = db();
    const first = await a.service.getPage('Test Bolt');
    assert.deepEqual([first.page_copy_at, first.read_by_app_at], ['2026-12-13T10:00:00.000Z', '2026-12-14T12:00:00.000Z']);
    a.clock.t += 3 * 24 * 3600_000;
    const later = await a.service.getPage('Test Bolt', { section: 'Level Effect' });
    assert.equal(a.net.calls.length, 1, 'from the local cache');
    assert.deepEqual([later.page_copy_at, later.read_by_app_at], [first.page_copy_at, first.read_by_app_at], 'a saved page keeps both dates: neither is "now"');

    // Firecrawl does not say (no cachedAt) and the read was not a live one: the date is not known, and none is invented.
    const noDate = (call, json) =>
      call.url.endsWith('/v2/scrape') ? json({ success: true, data: { markdown: 'Test Bolt\n\nSpell', metadata: { title: 'Test Bolt - PoE2DB', statusCode: 200, url: call.body.url, creditsUsed: 1 } } }) : null;
    const b = db({}, noDate);
    const unknown = await b.service.getPage('Test Bolt');
    assert.deepEqual([unknown.page_copy_at, unknown.read_by_app_at], [null, '2026-12-14T12:00:00.000Z']);
    // Firecrawl says the page did not come from its cache: the copy was made for this request.
    const c = db({}, (call, json) => {
      const res = noDate(call, json);
      return res ? json({ success: true, data: { markdown: 'Test Bolt\n\nSpell', metadata: { statusCode: 200, url: call.body.url, cacheState: 'miss', creditsUsed: 1 } } }) : null;
    });
    assert.equal((await c.service.getPage('Test Bolt')).page_copy_at, '2026-12-14T12:00:00.000Z');
    // A refresh asks Firecrawl for a live read (maxAge 0): then the copy was made for this request.
    b.clock.t += 20 * 60_000;
    const live = await b.service.getPage('Test Bolt', { refresh: true });
    assert.equal(b.net.calls.at(-1).body.maxAge, 0);
    assert.equal(live.page_copy_at, new Date(b.clock.t).toISOString());
    assert.equal(live.read_by_app_at, live.page_copy_at);

    const get = knowledgeTools.createTools().find((t) => t.name === 'get_poe2db_page');
    assert.match(get.description, /page_copy_at: when Firecrawl copied the page/);
    assert.match(get.description, /read_by_app_at: when this app received that copy/);
    assert.match(get.description, /never write a field name in the answer/);
    assert.doesNotMatch(get.description, /as_of/);
    assert.match(first.note, /page_copy_at is when Firecrawl copied the page/);
    assert.doesNotMatch(first.note, /as_of/);
  });

  await test('poe2db last_error: the state of the saved key; an accepted test, a page read or another key ends it', async () => {
    let refuse = true;
    const x = db({}, (call, json) => (refuse || call.auth !== `Bearer ${KEY}` ? json({ success: false, error: 'Unauthorized: Invalid token' }, 401) : null));
    // A typed key that is refused is the answer of that test only: it is not the state of the lookup.
    assert.equal((await x.service.testKey({ key: 'fc-000000000000000000000000' })).code, 'AUTH');
    assert.equal(x.service.status().last_error, null, 'the saved key was not what failed');
    // The saved key refused: that is the state, with its time.
    assert.equal((await x.service.testKey()).code, 'AUTH');
    assert.deepEqual(x.service.status().last_error, { code: 'AUTH', at: '2026-12-14T12:00:00.000Z' });
    // A typed key accepted says nothing about the saved one.
    refuse = false;
    x.state.key = 'fc-saved-but-revoked-0000000000';
    assert.equal((await x.service.testKey()).code, 'AUTH');
    assert.equal((await x.service.testKey({ key: KEY })).ok, true);
    assert.equal(x.service.status().last_error.code, 'AUTH', 'the saved key is still the refused one');
    // Saving another key (the host calls keyChanged) ends the failure of the key before.
    x.state.key = KEY;
    x.service.keyChanged();
    assert.equal(x.service.status().last_error, null);
    // The saved key accepted in a test ends an older failure.
    refuse = true;
    await x.service.testKey();
    assert.equal(x.service.status().last_error.code, 'AUTH');
    refuse = false;
    assert.equal((await x.service.testKey()).ok, true);
    assert.equal(x.service.status().last_error, null);
    // So does a page that is read.
    refuse = true;
    await assert.rejects(x.service.getPage('Test Bolt'), (e) => e.code === 'AUTH');
    assert.equal(x.service.status().last_error.code, 'AUTH');
    refuse = false;
    assert.equal((await x.service.getPage('Test Bolt')).credits_used, 1);
    assert.equal(x.service.status().last_error, null);
    // Removing the key too.
    refuse = true;
    await x.service.testKey();
    x.state.key = '';
    x.service.keyChanged();
    assert.equal(x.service.status().last_error, null);
  });

  await test('poe2db tools: offered only with the switch on and a key; arguments passed on; local game names help the search', async () => {
    const tools = knowledgeTools.createTools();
    const search = tools.find((t) => t.name === 'search_poe2db');
    const get = tools.find((t) => t.name === 'get_poe2db_page');
    assert.match(get.description, /COSTS THE PLAYER 1 Firecrawl credit/);
    assert.match(search.description, /Costs nothing/);
    assert.deepEqual(get.inputSchema.required, ['name']);
    assert.equal(get.inputSchema.properties.url, undefined, 'no free URL argument');
    assert.equal(search.available({ services: {} }), false, 'no service, not offered');
    await assert.rejects(get.handler({ name: 'Test Bolt' }, { services: {} }), (e) => e.code === 'UNAVAILABLE');
    const x = db();
    const knowledge = { search: (q, o) => ({ results: [{ name: 'Test Bolt' }, { name: 'Test Bolt Echo' }], asked: [q, o] }) };
    const ctx = { services: { poe2db: x.service, knowledge } };
    assert.equal(search.available(ctx) && get.available(ctx), true);
    x.state.on = false;
    assert.equal(search.available(ctx) || get.available(ctx), false);
    x.state.on = true;
    x.state.key = '';
    assert.equal(search.available(ctx) || get.available(ctx), false);
    x.state.key = KEY;
    const s = await search.handler({ query: 'Test Bolt', limit: 3 }, ctx);
    assert.deepEqual(s.results.map((r) => [r.name, r.known_from]), [['Test Bolt', 'game_data'], ['Test Bolt Echo', 'game_data']]);
    const p = await get.handler({ name: 'The Test Warden', find: 'Resistance', max_chars: 400 }, ctx);
    assert.match(p.text, /\[Resistance Fire\] 12%/);
    assert.equal(p.credits_used, 1);
    const pt = await get.handler({ name: 'Test Bolt', lang: 'pt', section: 'Level Effect' }, ctx);
    assert.deepEqual([pt.lang, pt.url, x.net.calls.at(-1).body.url], ['pt', 'https://poe2db.tw/pt/Test_Bolt', 'https://poe2db.tw/pt/Test_Bolt']);
    assert.equal(x.net.calls.length, 2);
  });
}
