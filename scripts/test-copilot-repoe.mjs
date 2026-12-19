// RePoE game data export (main/src/copilot/knowledge/repoe.cjs) over a network that does not exist.
// Every table here is made up for the test: no game data is committed (docs/decisoes.md D29).
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createRepoe } = require('../main/src/copilot/knowledge/repoe.cjs');
const { createCopilot } = require('../main/src/copilot/index.cjs');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-repoe-'));
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FALHOU  ${name}\n   ${err?.stack || err}`);
  }
}

const TABLES = {
  'keywords.min.json': { Zeal: { term: 'Zeal', definition: 'Zeal is a [Resource|resource] spent by test Skills.\r\nIt fades after 9 seconds.' }, Empty: { term: 'Empty', definition: '' } },
  'mods.min.json': {
    TestLife1: { name: 'Hale', domain: 'item', generation_type: 'prefix', required_level: 1, groups: ['TestLife'], implicit_tags: ['life'], text: '+(10-19) to maximum Life', stats: [{ id: 'base_maximum_life', min: 10, max: 19 }], spawn_weights: [{ tag: 'ring', weight: 1 }, { tag: 'wand', weight: 0 }, { tag: 'default', weight: 0 }] },
    TestLife2: { name: 'Healthy', domain: 'item', generation_type: 'prefix', required_level: 30, groups: ['TestLife'], implicit_tags: ['life'], text: '+(20-29) to maximum [Life]', stats: [{ id: 'base_maximum_life', min: 20, max: 29 }], spawn_weights: [{ tag: 'ring', weight: 1 }, { tag: 'default', weight: 0 }] },
    TestRes1: { name: 'of Tests', domain: 'item', generation_type: 'suffix', required_level: 5, groups: ['TestRes'], implicit_tags: ['fire'], text: '+(6-10)% to [FireResistance|Fire Resistance]', stats: [], spawn_weights: [{ tag: 'ring', weight: 1 }] },
    MonsterThing: { name: '', domain: 'monster', generation_type: 'unique', required_level: 1, groups: [], text: 'Monsters have maximum Life of a test', stats: [], spawn_weights: [] },
  },
  'mods_by_base.min.json': { Rings: { 'ring,default': { bases: ['Metadata/Items/Rings/TestRing'], mods: { prefix: { TestLife: { TestLife1: 1, TestLife2: 30 } }, suffix: { TestRes: { TestRes1: 5 } } } } } },
  'base_items.min.json': {
    'Metadata/Items/Rings/TestRing': { name: 'Test Ring', item_class: 'Ring', drop_level: 1, domain: 'item', release_state: 'released', tags: ['ring', 'default'], properties: {}, requirements: { level: 1 }, implicits: [] },
    'Metadata/Items/SoulCores/TestRune': { name: 'Test Rune', item_class: 'SoulCore', release_state: 'released', tags: [] },
    'Metadata/Items/Rings/Hidden': { name: 'Hidden Ring', item_class: 'Ring', release_state: 'unreleased', tags: [] },
  },
  'augments.min.json': { 'Metadata/Items/SoulCores/TestRune': { type_name: '[Rune|Rune]', required_level: 10, categories: { Wand: { stat_text: ['Adds 1 to 2 [Fire] Damage'], target: ['Wands'] }, Armour: { stat_text: ['+5 to Zeal'], target: 'Armour' } } } },
  'buffs.min.json': { test_buff: { name: 'Test Fervour', description: 'You deal more test damage', stats: ['x'], removable: true }, hidden: { name: '', description: '' } },
  'skill_gems.min.json': { 'Metadata/Items/Gems/TestGem': { base_item: { display_name: 'Test Bolt', release_state: 'released' }, gem_type: 'active', tags: ['spell', 'fire'], grants_skills: ['TestBolt'] } },
};

function fakeNet({ version = '9.9.1' } = {}) {
  const net = { calls: [], version, fail: false };
  net.fetch = async (url, init) => {
    net.calls.push({ url, headers: init.headers });
    if (net.fail) throw new Error('offline');
    const file = url.replace('https://repoe-fork.github.io/poe2/', '');
    const res = (status, text) => ({ ok: status >= 200 && status < 300, status, headers: { get: (k) => (k === 'etag' ? '"t"' : null) }, text: async () => text });
    if (file === '') return res(200, `<html><title>RePoE - PoE2 version ${net.version}</title></html>`);
    return TABLES[file] ? res(200, JSON.stringify(TABLES[file])) : res(404, 'nope');
  };
  return net;
}
const files = (net) => net.calls.map((c) => c.url.split('/poe2/')[1]);

await test('desligado: nenhum pedido sai e a ferramenta não é oferecida', async () => {
  const net = fakeNet();
  const r = createRepoe({ dataDir: path.join(TMP, 'off'), fetchImpl: net.fetch, enabled: () => false, userAgent: 'Lodestar-test' });
  await assert.rejects(() => r.search('life'), (e) => e.code === 'UNAVAILABLE');
  assert.equal(net.calls.length, 0);
  assert.equal(r.status().enabled, false);
});

await test('busca: baixa só as tabelas pedidas, limpa as marcas do texto e carimba versão e fonte', async () => {
  const net = fakeNet();
  const r = createRepoe({ dataDir: path.join(TMP, 'a'), fetchImpl: net.fetch, userAgent: 'Lodestar-test' });
  const out = await r.search('zeal', { kinds: ['keyword'] });
  assert.deepEqual(files(net), ['', 'keywords.min.json']);
  assert.equal(net.calls[0].headers['User-Agent'], 'Lodestar-test');
  assert.equal(out.results[0].definition, 'Zeal is a resource spent by test Skills.\nIt fades after 9 seconds.');
  assert.equal(out.game_version, '9.9.1');
  assert.match(out.source, /RePoE/);
  assert.ok(out.as_of);
  // The same question again reads the copy in memory.
  await r.search('zeal', { kinds: ['keyword'] });
  assert.equal(net.calls.length, 2);
});

await test('mods: por padrão só os que um item pode rolar; "all" inclui os de monstro; registro completo por id', async () => {
  const net = fakeNet();
  const r = createRepoe({ dataDir: path.join(TMP, 'b'), fetchImpl: net.fetch, userAgent: 'Lodestar-test' });
  const a = await r.search('maximum life', { kinds: ['mod'] });
  assert.deepEqual(a.results.map((m) => m.id).sort(), ['TestLife1', 'TestLife2']);
  assert.equal(a.results[0].text.includes('['), false);
  const b = await r.search('maximum life', { kinds: ['mod'], modScope: 'all' });
  assert.equal(b.total, 3);
  const full = await r.getEntry('mod', 'TestLife1');
  assert.deepEqual(full.stats, [{ id: 'base_maximum_life', min: 10, max: 19 }]);
  assert.deepEqual(full.can_roll_on_tags, ['ring']);
  assert.deepEqual(full.cannot_roll_on_tags, ['wand']);
});

await test('mods de uma base: famílias com níveis, filtro por nível de item e por texto; base desconhecida sugere nomes', async () => {
  const net = fakeNet();
  const r = createRepoe({ dataDir: path.join(TMP, 'c'), fetchImpl: net.fetch, userAgent: 'Lodestar-test' });
  const all = await r.modsForBase('test ring');
  assert.equal(all.base.name, 'Test Ring');
  assert.deepEqual(all.families.map((f) => `${f.affix}:${f.family}:${f.tiers.length}`), ['prefix:TestLife:2', 'suffix:TestRes:1']);
  assert.equal(all.families[1].tiers[0].text, '+(6-10)% to Fire Resistance');
  const low = await r.modsForBase('Test Ring', { itemLevel: 4 });
  assert.deepEqual(low.families.map((f) => `${f.family}:${f.tiers.length}/${f.tiers_total}`), ['TestLife:1/2']);
  const fire = await r.modsForBase('Test Ring', { query: 'fire' });
  assert.equal(fire.total, 1);
  await assert.rejects(() => r.modsForBase('Test Rin'), (e) => e.code === 'NOT_FOUND' && e.details.did_you_mean.includes('Test Ring'));
  const none = await r.modsForBase('Test Rune');
  assert.ok(none.warning);
});

await test('runas, buffs e gemas: efeito por tipo de item; o que não tem nome ou não saiu fica fora', async () => {
  const net = fakeNet();
  const r = createRepoe({ dataDir: path.join(TMP, 'd'), fetchImpl: net.fetch, userAgent: 'Lodestar-test' });
  const rune = await r.getEntry('augment', 'Test Rune');
  assert.deepEqual(rune.effects, [{ on: 'Wands', text: 'Adds 1 to 2 Fire Damage' }, { on: 'Armour', text: '+5 to Zeal' }]);
  const any = await r.search('test');
  assert.ok(any.results.some((x) => x.kind === 'buff' && x.name === 'Test Fervour'));
  assert.ok(any.results.some((x) => x.kind === 'gem' && x.name === 'Test Bolt'));
  assert.ok(!any.results.some((x) => x.name === 'Hidden Ring'));
});

await test('cache em disco: outra sessão não baixa de novo; versão nova baixa; sem rede usa a cópia e avisa', async () => {
  const dir = path.join(TMP, 'e');
  let clock = Date.parse('2026-12-17T12:00:00Z');
  const net = fakeNet();
  const mk = () => createRepoe({ dataDir: dir, fetchImpl: net.fetch, userAgent: 'Lodestar-test', now: () => clock });
  await mk().search('zeal', { kinds: ['keyword'] });
  assert.equal(net.calls.length, 2);
  await mk().search('zeal', { kinds: ['keyword'] });
  assert.equal(net.calls.length, 2, 'dentro de 12 h nem a versão é perguntada de novo');
  clock += 13 * 3600_000;
  net.version = '9.9.2';
  const fresh = mk();
  const out = await fresh.search('zeal', { kinds: ['keyword'] });
  assert.deepEqual(files(net).slice(2), ['', 'keywords.min.json']);
  assert.equal(out.game_version, '9.9.2');
  clock += 13 * 3600_000;
  net.fail = true;
  const offline = await mk().search('zeal', { kinds: ['keyword'] });
  assert.equal(offline.results[0].name, 'Zeal');
  assert.equal(offline.game_version, '9.9.2');
  const empty = createRepoe({ dataDir: path.join(TMP, 'f'), fetchImpl: net.fetch, userAgent: 'Lodestar-test' });
  await assert.rejects(() => empty.search('zeal'), (e) => e.code === 'NETWORK');
  assert.equal(empty.status().last_error.code, 'NETWORK');
});

await test('ferramentas: as três aparecem ligadas e somem desligadas', async () => {
  const net = fakeNet();
  let on = true;
  const copilot = createCopilot({ dataDir: path.join(TMP, 'g'), pobPath: null, engine: false, market: false, fetchImpl: net.fetch, repoe: () => on, wiki: false });
  const names = () => copilot.toolbox.list().map((t) => t.name);
  for (const n of ['search_game_data', 'get_game_data_entry', 'get_base_item_mods']) assert.ok(names().includes(n), n);
  const out = await copilot.toolbox.call('get_base_item_mods', { base: 'Test Ring', affix: 'suffix' });
  assert.equal(out.ok, true, JSON.stringify(out).slice(0, 300));
  assert.equal(out.data.families[0].family, 'TestRes');
  assert.equal(out.data.game_version, '9.9.1');
  on = false;
  assert.ok(!names().includes('search_game_data'));
  await copilot.shutdown?.();
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} ok, ${failed} falharam`);
process.exit(failed ? 1 : 0);
