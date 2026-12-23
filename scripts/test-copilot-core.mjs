// Copilot core, without PoB2: registry, stores, XML/metric helpers, the engine over a fake PoB worker, the build tools
// and the MCP server over an in-memory transport. The real engine is covered by test-copilot-engine.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const { CopilotError, CODES, isCopilotError, toCopilotError } = require('../main/src/copilot/errors.cjs');
const { createToolbox, validateSchema } = require('../main/src/copilot/tools/registry.cjs');
const { createJsonStore } = require('../main/src/copilot/store/json-store.cjs');
const { createBuildStore, slugify } = require('../main/src/copilot/store/build-store.cjs');
const xml = require('../main/src/copilot/engine/xml.cjs');
const metrics = require('../main/src/copilot/engine/metrics.cjs');
const { createEngine } = require('../main/src/copilot/engine/engine.cjs');
const { createCopilot, resolveDataDir } = require('../main/src/copilot/index.cjs');
const { createMcpServer } = require('../main/src/copilot/mcp/server.cjs');
const { configSignature, BRIDGE_ALLOW } = require('../main/src/copilot/engine/host-handlers.cjs');
const { TESTED_POB_VERSIONS, BUILD_PLANNER_EXPORT_SINCE, parseVersion, compareVersions, classifyPobVersion, pobVersionInfo } = require('../main/src/pob/pob-versions.cjs');
const { parseSkillSets } = require('../main/src/pob/pob-build-data.cjs');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
  } catch (err) {
    failed++;
    console.error(`FALHOU: ${name}\n  ${err?.stack || err}`);
  }
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-copilot-core-'));
const FIX = path.join(ROOT, 'scripts', 'fixtures', 'copilot');
const fixture = (name) => fs.readFileSync(path.join(FIX, name), 'utf8');
const TITAN = fixture('builds/warrior-titan.xml');
const DEADEYE = fixture('builds/ranger-deadeye.xml');
const RING = fixture('items/anel-vida-resist.txt');

// ---- fake PoB folder (validatePobPath only checks that the files exist) -------------------------------------------
const FAKE_POB = path.join(TMP, 'pob');
for (const rel of ['Launch.lua', 'Modules/Main.lua', 'Modules/Build.lua', 'Data/ModItem.lua', 'lua51.dll', 'lua/xml.lua']) {
  fs.mkdirSync(path.dirname(path.join(FAKE_POB, rel)), { recursive: true });
  fs.writeFileSync(path.join(FAKE_POB, rel), '');
}

// ---- fake worker: canned PoB answers, records every request --------------------------------------------------------
const BASE_RAW = {
  CharacterLevel: 90, CombinedDPS: 1000, TotalDPS: 900, TotalDot: 100, FullDPS: 0, Life: 2000, LifeUnreserved: 2000, EnergyShield: 100, Mana: 500, ManaUnreserved: 400,
  Spirit: 100, SpiritUnreserved: 10, TotalEHP: 20000, Armour: 1000, Evasion: 5000, FireResist: 75, FireResistMax: 75, MissingFireResist: 0, ColdResist: 70, ColdResistMax: 75, MissingColdResist: 5,
  LightningResist: 75, LightningResistMax: 75, MissingLightningResist: 0, ChaosResist: 10, ChaosResistMax: 75, MissingChaosResist: 65, Str: 100, Dex: 150, Int: 80, ReqStr: 90, ReqDex: 150, ReqInt: 80,
  PhysicalMaximumHitTaken: 4000, FireMaximumHitTaken: 9000, ColdMaximumHitTaken: 8000, LightningMaximumHitTaken: 9000, ChaosMaximumHitTaken: 3000, ManaPerSecondCost: 10, ManaRegenRecovery: 20, MovementSpeedMod: 1.3,
};
function fakeWorker({ raw = BASE_RAW, fail, unrecognizedGems } = {}) {
  const calls = [];
  const info = { class: 'Warrior', ascendancy: 'Titan', level: 90, main_socket_group: 1, main_skill: '', main_skill_identity: { display_label: 'Tempest Flurry', gems: ['Tempest Flurry'] }, primary_metric: 'CombinedDPS' };
  const equipment = [
    { slot: 'Ring 1', equipped: true, item_id: 3, name: 'Old Loop, Ruby Ring', base_name: 'Ruby Ring', rarity: 'RARE', type: 'Ring', raw: 'Rarity: RARE\nOld Loop\nRuby Ring\n+20 to maximum Life' },
    { slot: 'Ring 2', equipped: false },
    { slot: 'Boots', equipped: true, item_id: 4, name: 'Quickslip Shoes', base_name: 'Quickslip Shoes', rarity: 'NORMAL', type: 'Boots', raw: 'Rarity: NORMAL\nQuickslip Shoes' },
  ];
  let pendingBase = null;
  // The skill groups as the bridge returns them (copilot_bridge.lua skill_groups): here every group of the file is
  // loaded, in the file's order (the real engine, which renumbers some builds, is in test-copilot-scenarios-engine).
  const skillGroupsOf = (file) => {
    let xmlText = '';
    try {
      xmlText = fs.readFileSync(file, 'utf8');
    } catch {}
    const set = parseSkillSets(xmlText).find((x) => x.active) || { groups: [] };
    const gone = new Set((unrecognizedGems || []).map((g) => `${g.group}:${g.gem_index}`));
    return {
      main: info.main_socket_group,
      file_checked: true,
      unloaded: [],
      groups: set.groups.map((g, i) => ({
        group: i + 1,
        label: g.label,
        enabled: g.enabled,
        main: i + 1 === info.main_socket_group,
        source: g.source || undefined,
        file_position: i + 1,
        gems: g.gems.map((x, j) => ({ gem_index: j + 1, name: x.name, support: x.support, level: x.level, quality: x.quality, enabled: x.enabled, ...(gone.has(`${i + 1}:${j + 1}`) ? { unrecognized: true } : {}) })),
      })),
    };
  };
  return {
    calls,
    getStatus: () => ({ state: 'fake', running: true }),
    async shutdown() {},
    async request(method, params) {
      calls.push({ method, params });
      if (fail) return fail(method, params);
      const session = params.session || {};
      if (method === 'copilot_session') {
        const isPending = /pending-/.test(session.build_path || '');
        const eq = isPending && pendingBase ? equipment.map((e) => (e.slot === 'Ring 2' ? { slot: 'Ring 2', equipped: true, base_name: pendingBase, name: pendingBase } : e)) : equipment;
        return { ok: true, data: { build: info, metrics: { ...raw }, equipment: eq, skill_groups: skillGroupsOf(session.build_path), ...(unrecognizedGems ? { unrecognized_gems: unrecognizedGems } : {}), slots: eq.map((e) => e.slot), presets: { item_sets: {}, tree_sets: {}, loadouts: {} }, tree: params.with_tree ? { tree_version: '0_5', keystones: [{ name: 'Resolute Technique' }], notables: [{ name: 'Thrill of Battle' }], ascendancy_nodes: [], jewel_sockets: [], points_used: 100 } : undefined, host_ms: 1 } };
      }
      if (method === 'copilot_bridge') {
        if (params.method === 'parse_item') {
          if (/Rarity: Rare\s*$/m.test(params.params.item_raw) && !/Ring/.test(params.params.item_raw)) return { ok: false, code: 'ITEM_PARSE_FAILED', error: 'cannot parse' };
          return { ok: true, data: { result: { compatible_slots: ['Ring 1', 'Ring 2'], item: { name: 'Storm Coil, Sapphire Ring', base_name: 'Sapphire Ring', rarity: 'RARE', type: 'Ring', req_str: 0, req_dex: 0, req_int: 0 } } } };
        }
        if (params.method === 'evaluate_item_slots') {
          const slots = params.params.slots.map((slot) => ({
            slot,
            slot_item: equipment.find((e) => e.slot === slot),
            candidate: { metrics: { ...raw, Life: raw.Life + (slot === 'Ring 1' ? 70 : 90), LifeUnreserved: raw.LifeUnreserved + 70, CombinedDPS: raw.CombinedDPS - (slot === 'Ring 1' ? 0 : 5), ColdResist: 60, MissingColdResist: 15 } },
          }));
          return { ok: true, data: { result: { baseline: { metrics: { ...raw } }, slots } } };
        }
        return { ok: true, data: { result: {} } };
      }
      if (method === 'copilot_lua') {
        if (params.method === 'normalize_item') {
          pendingBase = 'Sapphire Ring';
          return { ok: true, data: { result: { raw: 'Rarity: RARE\nStorm Coil\nSapphire Ring\n+89 to maximum Life', name: 'Storm Coil', base_name: 'Sapphire Ring', rarity: 'RARE' } } };
        }
        if (params.method === 'apply_changes') {
          // The lab's changes as PoB2 applies them; here only equip (what equip_item sends), written into the build file
          // the session loaded. Ring 1 stands for a slot PoB2 refuses.
          const ops = params.params.ops || [];
          const rows = ops.map((op, i) => (op.op === 'equip' && op.slot !== 'Ring 1' ? { index: i + 1, op: op.op, status: 'applied', detail: { item: op.item_raw.split('\n')[1] } } : { index: i + 1, op: op.op, status: 'failed', reason: op.op === 'equip' ? 'SLOT_INCOMPATIBLE' : 'UNKNOWN_OP' }));
          const applied = rows.filter((r) => r.status === 'applied').length;
          let out = fs.readFileSync(session.build_path, 'utf8');
          for (const op of ops) if (op.op === 'equip' && op.slot !== 'Ring 1') out = xml.setSlotItem(out, op.slot, op.item_raw).xml;
          return { ok: true, data: { result: { before: { ...raw }, after: { ...raw }, ops: rows, applied, build: info, hypothetical: [], full_dps: { groups: [], entries: [], marks: [] }, ...(params.params.with_xml && applied ? { xml: out } : {}) } } };
        }
        if (params.method === 'find_nodes') {
          return { ok: true, data: { result: { results: params.params.queries.map((q) => (q === 'Nope' ? { query: q, matches: [] } : { query: q, matches: [{ id: 101, name: String(q), allocated: q === 'Thrill of Battle' }] })) } } };
        }
        if (params.method === 'passives_eval') {
          return { ok: true, data: { result: { allocated: params.params.allocate.map((id) => ({ id, name: 'X', cost: 2 })), deallocated: [], points_used: 102, before: { ...raw }, after: { ...raw, CombinedDPS: raw.CombinedDPS * 1.1, TotalDPS: raw.TotalDPS * 1.1 } } } };
        }
        if (params.method === 'gem_swap_eval') {
          if (params.params.new_gem === 'Nope') return { ok: false, code: 'GEM_NOT_FOUND', error: "Unrecognised gem name 'Nope'" };
          return { ok: true, data: { result: { before: { ...raw }, after: { ...raw, CombinedDPS: raw.CombinedDPS * 1.05, TotalDPS: raw.TotalDPS * 1.05 }, replaced: { name: 'Defy II', level: 1, quality: 0 }, added: { name: params.params.new_gem, level: 1, quality: 0 } } } };
        }
      }
      return { ok: false, code: 'UNKNOWN', error: `fake worker: ${method}` };
    },
  };
}

function newEngine(opts = {}) {
  const dir = fs.mkdtempSync(path.join(TMP, 'eng-'));
  const worker = opts.worker || fakeWorker();
  const engine = createEngine({ dataDir: dir, pobPath: opts.pobPath ?? FAKE_POB, worker, env: {}, discover: false, ...opts.engine });
  return { engine, worker, dir };
}

// =====================================================================================================================
await test('CopilotError: toJSON, duck typing and conversion', () => {
  const e = new CopilotError(CODES.NOT_FOUND, 'x', { a: 1 });
  assert.deepEqual(e.toJSON(), { name: 'CopilotError', code: 'NOT_FOUND', message: 'x', details: { a: 1 } });
  assert.ok(isCopilotError(e));
  assert.equal(toCopilotError(Object.assign(new Error('boom'), { name: 'PobError', code: 'CALC_FAILED' })).code, CODES.ENGINE_ERROR);
  assert.equal(toCopilotError(Object.assign(new Error('stop'), { name: 'AbortError' })).code, CODES.CANCELLED);
  assert.equal(toCopilotError(new Error('plain')).code, CODES.INTERNAL);
});

await test('validateSchema: types, enums, required, additionalProperties, defaults, anyOf', () => {
  const schema = {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 2, pattern: '^[a-z]+$' },
      n: { type: 'integer', minimum: 1, maximum: 5, default: 3 },
      mode: { type: 'string', enum: ['a', 'b'] },
      list: { type: 'array', items: { type: ['integer', 'string'] }, maxItems: 2 },
      maybe: { type: ['number', 'null'] },
      either: { anyOf: [{ type: 'string' }, { type: 'boolean' }] },
    },
    required: ['name'],
    additionalProperties: false,
  };
  const check = (v) => {
    const r = validateSchema(schema, v);
    return { valid: r.errors.length === 0, value: r.value, text: r.errors.map((e) => `${e.path} ${e.message}`).join('; ') };
  };
  const ok = check({ name: 'abc', list: [1, 'x'], maybe: null, either: true });
  assert.ok(ok.valid, ok.text);
  assert.equal(ok.value.n, 3, 'default filled');
  const cases = [
    [{}, /required/],
    [{ name: 'a' }, /minLength|at least/i],
    [{ name: 'ABC' }, /must match/],
    [{ name: 'abc', n: 2.5 }, /integer/],
    [{ name: 'abc', n: 9 }, /maximum|<=/],
    [{ name: 'abc', mode: 'c' }, /enum|one of/i],
    [{ name: 'abc', list: [1, 2, 3] }, /maxItems|at most/i],
    [{ name: 'abc', extra: 1 }, /not an allowed property/],
    [{ name: 'abc', either: 3 }, /anyOf|match/i],
  ];
  for (const [value, re] of cases) {
    const r = check(value);
    assert.equal(r.valid, false, JSON.stringify(value));
    assert.match(r.text, re, JSON.stringify(value));
  }
});

await test('toolbox: list, call, unknown tool, invalid args, thrown errors, never throws', async () => {
  const logs = [];
  const tb = createToolbox({
    groups: [
      () => [
        { name: 'echo', description: 'Echo.', inputSchema: { type: 'object', properties: { x: { type: 'integer' } }, required: ['x'], additionalProperties: false }, handler: async (a) => ({ x: a.x }) },
        { name: 'boom', description: 'Throws.', inputSchema: { type: 'object', properties: {} }, handler: async () => { throw new Error('kaput'); } },
        { name: 'denied', description: 'CopilotError.', inputSchema: { type: 'object', properties: {} }, handler: async () => { throw new CopilotError(CODES.NOT_FOUND, 'nope', { k: 1 }); } },
        { name: 'bigint', description: 'Not JSON.', inputSchema: { type: 'object', properties: {} }, handler: async () => ({ v: 10n }) },
      ],
      'no_such_group',
    ],
    log: (msg, meta) => logs.push([msg, meta]),
  });
  assert.deepEqual(tb.list().map((t) => t.name), ['echo', 'boom', 'denied', 'bigint']);
  const ok = await tb.call('echo', { x: 2 });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.data, { x: 2 });
  assert.equal(typeof ok.duration_ms, 'number');
  assert.equal((await tb.call('nope', {})).code, CODES.UNKNOWN_TOOL);
  const bad = await tb.call('echo', { x: 'a' });
  assert.equal(bad.code, CODES.INVALID_ARGS);
  assert.equal((await tb.call('boom', {})).code, CODES.INTERNAL);
  const denied = await tb.call('denied', {});
  assert.equal(denied.code, CODES.NOT_FOUND);
  assert.deepEqual(denied.details, { k: 1 });
  assert.equal((await tb.call('bigint', {})).code, CODES.INTERNAL);
  assert.equal((await tb.call('echo', null)).code, CODES.INVALID_ARGS);
  const groups = tb.groups();
  assert.equal(groups.find((g) => g.name === 'no_such_group').status, 'missing', 'optional group without file is reported, not fatal');
  assert.ok(logs.some(([msg]) => /tool/.test(msg)), 'calls are logged');
});

await test('toolbox: a tool that says it is not available is left out of list(), kept in list({ all }) and still callable', async () => {
  let on = false;
  const logs = [];
  const schema = { type: 'object', properties: {}, additionalProperties: false };
  const tb = createToolbox({
    groups: [
      () => [
        { name: 'always', description: 'Always.', inputSchema: schema, handler: async () => 1 },
        { name: 'switched', description: 'By a setting.', inputSchema: schema, available: (ctx) => ctx.services.flag(), handler: async () => { if (!on) throw new CopilotError(CODES.UNAVAILABLE, 'off'); return 2; } },
        { name: 'broken_check', description: 'Its check throws.', inputSchema: schema, available: () => { throw new Error('boom'); }, handler: async () => 3 },
      ],
    ],
    services: { flag: () => on },
    log: (msg, meta) => logs.push([msg, meta]),
  });
  assert.deepEqual(tb.list().map((t) => t.name), ['always', 'broken_check'], 'a check that throws keeps the tool on offer');
  assert.ok(logs.some(([msg, meta]) => /available\(\) failed/.test(msg) && meta.tool === 'broken_check'));
  assert.deepEqual(tb.list({ all: true }).map((t) => t.name), ['always', 'switched', 'broken_check']);
  assert.deepEqual(tb.list({ group: 'custom' }).length, 2);
  assert.equal(tb.has('switched'), true);
  assert.equal((await tb.call('switched', {})).code, CODES.UNAVAILABLE, 'the handler is the second barrier');
  on = true;
  assert.deepEqual(tb.list().map((t) => t.name), ['always', 'switched', 'broken_check'], 'read again on every list()');
  assert.equal((await tb.call('switched', {})).data, 2);
});

await test('toolbox: timeout and cancellation', async () => {
  const tb = createToolbox({
    groups: [() => [{ name: 'slow', description: 'Slow.', timeoutMs: 50, inputSchema: { type: 'object', properties: {} }, handler: (_a, ctx) => new Promise((resolve) => { const t = setTimeout(() => resolve({ late: true }), 2000); ctx.signal.addEventListener('abort', () => clearTimeout(t)); }) }]],
  });
  const t0 = Date.now();
  const res = await tb.call('slow', {});
  assert.equal(res.code, CODES.TIMEOUT);
  assert.ok(Date.now() - t0 < 1500);
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 20);
  const cancelled = await tb.call('slow', {}, { timeoutMs: 5000, signal: ac.signal });
  assert.equal(cancelled.code, CODES.CANCELLED);
});

await test('toolbox: broken group and bad tool definitions do not break the others', async () => {
  const tb = createToolbox({
    groups: [
      { name: 'broken', createTools: () => { throw new Error('bad group'); } },
      () => [{ name: 'Bad Name', description: 'x', inputSchema: { type: 'object' }, handler: () => 1 }, { name: 'fine', description: 'Fine.', inputSchema: { type: 'object', properties: {} }, handler: () => ({ ok: 1 }) }],
    ],
  });
  assert.equal(tb.groups().find((g) => g.name === 'broken').status, 'failed');
  assert.deepEqual(tb.list().map((t) => t.name), ['fine']);
  assert.equal((await tb.call('fine', {})).ok, true);
});

await test('json store: atomic writes, list, no path traversal', () => {
  const store = createJsonStore({ dir: path.join(TMP, 'store') });
  store.writeJson('a/b.json', { x: 1 });
  assert.deepEqual(store.readJson('a/b.json'), { x: 1 });
  assert.equal(store.readJson('missing.json', 'fb'), 'fb');
  assert.ok(store.list('a').includes('b.json'));
  assert.throws(() => store.resolve('../escape.json'));
  assert.throws(() => store.writeText('../../x.txt', 'no'));
});

await test('build store: create, revisions, refs, rename, remove', () => {
  let t = 0;
  const builds = createBuildStore({ store: createJsonStore({ dir: path.join(TMP, 'bstore') }), now: () => new Date(Date.UTC(2026, 11, 14, 0, 0, t++)) });
  const a = builds.create({ xml: TITAN, name: 'Titan Lv 90', info: { class: 'Warrior', ascendancy: 'Titan', level: 90 } });
  const b = builds.create({ xml: DEADEYE, name: 'Deadeye Lv 97', info: { class: 'Ranger', ascendancy: 'Deadeye', level: 97 } });
  assert.match(a.id, /^titan-lv-90-[0-9a-f]{6}$/);
  assert.equal(a.current_revision, 'r1');
  assert.equal(builds.readXml(a.id).xml, TITAN);
  const r2 = builds.addRevision(a.id, TITAN.replace('level="90"', 'level="91"'), { label: 'lvl', reason: 'external' });
  assert.equal(r2.revision.id, 'r2');
  assert.equal(r2.revision.parent, 'r1');
  assert.equal(builds.get(a.id).current_revision, 'r2');
  assert.match(builds.readXml(a.id, 'r1').xml, /level="90"/, 'old revision untouched');
  assert.equal(builds.resolveRef('Titan Lv 90').id, a.id);
  assert.equal(builds.resolveRef('dead').id, b.id);
  assert.throws(() => builds.resolveRef('zzz'), (e) => e.code === CODES.NOT_FOUND);
  builds.create({ xml: TITAN, name: 'Titan Lv 90 copy' });
  assert.throws(() => builds.resolveRef('titan'), (e) => e.code === CODES.CONFLICT);
  assert.equal(builds.rename(b.id, 'Arqueira').name, 'Arqueira');
  builds.remove(b.id);
  assert.throws(() => builds.get(b.id), (e) => e.code === CODES.NOT_FOUND);
  assert.equal(slugify('Ação & Cia!'), 'acao-cia');
});

await test('xml: PoB code round trip, invalid codes, saved stats, config, setSlotItem', () => {
  const code = xml.encodePobCode(TITAN);
  assert.match(code, /^[A-Za-z0-9_-]+=*$/);
  assert.equal(xml.decodePobCode(code), TITAN);
  assert.throws(() => xml.decodePobCode('not a code!'), (e) => e.code === CODES.IMPORT_FAILED);
  assert.throws(() => xml.decodePobCode('AAAA'), (e) => e.code === CODES.IMPORT_FAILED);
  const stats = xml.parsePlayerStats(TITAN);
  assert.equal(stats.Life, 2328);
  const cfg = xml.parseConfigInputs('<Config activeConfigSet="2"><ConfigSet id="1"><Input name="enemyIsBoss" string="Boss"/></ConfigSet><ConfigSet id="2"><Input name="enemyIsBoss" string="None"/><Input name="enemyLevel" number="80"/><Input name="conditionStationary" boolean="true"/></ConfigSet></Config>');
  assert.deepEqual(cfg, { enemyIsBoss: 'None', enemyLevel: 80, conditionStationary: true });

  const item = 'Rarity: RARE\nCost $1 & <More>\nSapphire Ring\n+10 to maximum Life';
  const out = xml.setSlotItem(TITAN, 'Ring 1', item);
  assert.ok(out.itemId > 0);
  assert.match(out.xml, new RegExp(`<Item id="${out.itemId}">\\nRarity: RARE\\nCost \\$1 &amp; &lt;More&gt;`));
  assert.match(out.xml, new RegExp(`<Slot[^>]*name="Ring 1"[^>]*itemId="${out.itemId}"`));
  // Everything outside <Items> stays byte-identical.
  const outside = (s) => s.replace(/<Items\b[\s\S]*<\/Items>/, '');
  assert.equal(outside(out.xml), outside(TITAN));
  const added = xml.setSlotItem(TITAN, 'Ring 9', item);
  assert.match(added.xml, new RegExp(`<Slot name="Ring 9" itemId="${added.itemId}"/>`));
  assert.throws(() => xml.setSlotItem('<PathOfBuilding2/>', 'Ring 1', item), (e) => e.code === CODES.ENGINE_ERROR);
});

await test('metrics: resistances, max hits, attributes, deltas, calcStats', () => {
  const res = metrics.resistances(BASE_RAW);
  assert.deepEqual(res.cold, { value: 70, cap: 75, total_uncapped: null, overcap: null, missing_to_cap: 5, at_cap: false });
  assert.equal(res.fire.at_cap, true);
  assert.deepEqual(metrics.maxHits(BASE_RAW).worst, { type: 'chaos', value: 3000 });
  assert.deepEqual(metrics.attributes({ ...BASE_RAW, ReqStr: 120 }).requirements.unmet, [{ attribute: 'str', have: 100, need: 120, missing: 20 }]);
  const d = metrics.deltas(BASE_RAW, { ...BASE_RAW, CombinedDPS: 1100, Life: 1900 }, { primaryField: 'CombinedDPS' });
  const dps = d.find((x) => x.field === 'CombinedDPS');
  assert.deepEqual([dps.abs, dps.pct, dps.direction], [100, 10, 'better']);
  assert.equal(d.find((x) => x.field === 'Life').direction, 'worse');
  assert.ok(!d.some((x) => x.field === 'Mana'), 'unchanged fields are left out');
  const s = metrics.calcStats(BASE_RAW, { primary_metric: 'CombinedDPS' });
  assert.equal(s.defense.life, 2000);
  assert.equal(s.movement_speed_pct, 30);
});

await test('host handlers: config signature is order-independent, allowlist excludes mutating bridge calls', () => {
  assert.equal(configSignature({ set: { a: 1, b: 2 }, unset: ['y', 'x'] }), configSignature({ set: { b: 2, a: 1 }, unset: ['x', 'y'] }));
  assert.notEqual(configSignature({ set: { a: 1 } }), configSignature({ set: { a: 2 } }));
  assert.ok(BRIDGE_ALLOW.has('evaluate_item_slots'));
  for (const m of ['load_build', 'unload_build', 'set_context', 'apply_item_set']) assert.ok(!BRIDGE_ALLOW.has(m), m);
});

await test('PoB2 versions: compared by number, classified against the checked list', () => {
  assert.deepEqual(parseVersion('0.26.0'), [0, 26, 0]);
  assert.deepEqual(parseVersion(' v0.26.1-beta '), [0, 26, 1]);
  for (const bad of ['unknown', '', null, undefined, 'beta', {}, '.5']) assert.equal(parseVersion(bad), null, String(bad));
  assert.equal(compareVersions('0.9.0', '0.26.0'), -1, 'by number: as text "0.9.0" would come after "0.26.0"');
  assert.equal(compareVersions('0.100.0', '0.26.0'), 1);
  assert.equal(compareVersions('0.26', '0.26.0'), 0);
  assert.equal(compareVersions('1.0.0', '0.26.9'), 1);
  assert.equal(compareVersions('unknown', '0.26.0'), null);

  assert.deepEqual([...TESTED_POB_VERSIONS], ['0.25.0', '0.26.0', '0.27.0'], 'the checked versions: update this test together with the list');
  for (const v of TESTED_POB_VERSIONS) assert.equal(classifyPobVersion(v), 'yes');
  assert.equal(classifyPobVersion('0.26'), 'yes');
  assert.equal(classifyPobVersion('0.26.1'), 'older', 'between two checked versions');
  assert.equal(classifyPobVersion('0.27.1'), 'newer');
  assert.equal(classifyPobVersion('0.28.0'), 'newer');
  assert.equal(classifyPobVersion('0.100.0'), 'newer');
  assert.equal(classifyPobVersion('1.0.0'), 'newer');
  assert.equal(classifyPobVersion('0.24.0'), 'older');
  assert.equal(classifyPobVersion('0.9.0'), 'older');
  assert.equal(classifyPobVersion('0.25.3'), 'older', 'a release between two checked ones was not checked and is not newer');
  assert.equal(classifyPobVersion('unknown'), 'unknown');
  assert.equal(classifyPobVersion(null), 'unknown');
  // The order of the list does not matter, and another list can be given.
  assert.equal(classifyPobVersion('0.26.0', ['0.26.0', '0.25.0']), 'yes');
  assert.equal(pobVersionInfo('0.3.0', ['0.10.0', '0.9.0']).tested_latest, '0.10.0');
  assert.equal(classifyPobVersion('0.11.0', ['0.10.0', '0.9.0']), 'newer');

  assert.deepEqual(pobVersionInfo('0.28.0'), { tested: 'newer', tested_latest: '0.27.0', build_planner_export: true, build_planner_export_since: BUILD_PLANNER_EXPORT_SINCE });
  assert.equal(pobVersionInfo('0.24.0').build_planner_export, true);
  assert.deepEqual(pobVersionInfo('0.23.9'), { tested: 'older', tested_latest: '0.27.0', build_planner_export: false, build_planner_export_since: '0.24.0' });
  assert.deepEqual(pobVersionInfo('unknown'), { tested: 'unknown', tested_latest: '0.27.0', build_planner_export: null, build_planner_export_since: '0.24.0' });
});

await test('engine: PoB2 not configured gives a clear error; build is still saved', async () => {
  const { engine } = newEngine({ pobPath: '' });
  await assert.rejects(() => engine.snapshot(), (e) => e.code === CODES.NO_BUILD_LOADED);
  assert.throws(() => engine.resolvePobPath(), (e) => e.code === CODES.POB_NOT_CONFIGURED && /LODESTAR_POB_PATH/.test(e.message));
  const res = await engine.importBuild({ input: TITAN });
  assert.equal(res.snapshot, null);
  assert.match(res.warnings[0], /not configured/);
  assert.equal(engine.listBuilds().length, 1);
  const st = await engine.status();
  assert.equal(st.pob_error.code, CODES.POB_NOT_CONFIGURED);
  await assert.rejects(() => engine.setPobPath(path.join(TMP, 'nowhere')), (e) => e.code === CODES.INVALID_ARGS);
  const set = await engine.setPobPath(FAKE_POB);
  assert.equal(path.resolve(set.path), path.resolve(FAKE_POB));
  assert.equal(engine.resolvePobPath().source, 'config');
});

await test('engine: PoB path order argument > config > env', async () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'order-'));
  const env = { LODESTAR_POB_PATH: FAKE_POB };
  const e1 = createEngine({ dataDir: dir, pobPath: '', worker: fakeWorker(), env, discover: false });
  assert.equal(e1.resolvePobPath().source, 'env');
  const e2 = createEngine({ dataDir: dir, pobPath: () => FAKE_POB, worker: fakeWorker(), env, discover: false });
  assert.equal(e2.resolvePobPath().source, 'argument');
  const e3 = createEngine({ dataDir: dir, pobPath: '', worker: fakeWorker(), env: {}, discover: () => FAKE_POB });
  assert.equal(e3.resolvePobPath().source, 'discovery');
});

await test('engine: idleMs says when no PoB2 call is running; the folder is asked again after shutdown (managed copy, D36)', async () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'idle-'));
  const other = path.join(dir, 'outra-pasta');
  fs.cpSync(FAKE_POB, other, { recursive: true });
  let folder = FAKE_POB;
  const worker = fakeWorker();
  let release;
  const gate = new Promise((r) => (release = r));
  const request = worker.request.bind(worker);
  let started = false;
  worker.request = async (method, params) => {
    started = true;
    await gate;
    return request(method, params);
  };
  const engine = createEngine({ dataDir: dir, pobPath: () => folder, worker, env: {}, discover: false });
  assert.equal(engine.idleMs(), Infinity, 'no call yet');
  const running = engine.importBuild({ input: TITAN });
  for (let i = 0; i < 400 && !started; i++) await new Promise((r) => setTimeout(r, 5));
  const during = engine.idleMs();
  release();
  await running;
  assert.ok(started, 'the PoB2 call started');
  assert.equal(during, 0, 'a call is running');
  const after = engine.idleMs();
  assert.ok(after >= 0 && after < 5000, `just ended: ${after}`);
  // Another folder (the managed copy changed version): the engine stays usable after shutdown and reads the new one.
  assert.equal(path.resolve(engine.resolvePobPath().path), path.resolve(FAKE_POB));
  folder = other;
  await engine.shutdown();
  assert.equal(path.resolve(engine.resolvePobPath().path), path.resolve(other));
});

await test('engine: import (XML and code), naming, active build, cache, serialization', async () => {
  const { engine, worker } = newEngine();
  const a = await engine.importBuild({ input: TITAN });
  assert.equal(a.build.name, 'Titan Lv 90 · Tempest Flurry');
  assert.equal(engine.activeBuild().id, a.build.id);
  const b = await engine.importBuild({ input: xml.encodePobCode(DEADEYE), name: 'Minha Deadeye', activate: false });
  assert.equal(b.build.name, 'Minha Deadeye');
  assert.equal(engine.activeBuild().id, a.build.id, 'activate:false keeps the active build');
  await assert.rejects(() => engine.importBuild({ input: '<PathOfBuilding2><Build>' }), (e) => e.code === CODES.IMPORT_FAILED);
  await assert.rejects(() => engine.importBuild({ input: 'hello world, not a build' }), (e) => e.code === CODES.IMPORT_FAILED);
  const before = worker.calls.length;
  const s1 = await engine.snapshot();
  const s2 = await engine.snapshot();
  assert.equal(s1.build.id, a.build.id);
  assert.equal(s2.timings.cached, true);
  assert.equal(worker.calls.length, before, 'import already computed the active build: cached');
  // Calls are serialized: the worker never sees two requests at once.
  let inflight = 0;
  let maxInflight = 0;
  const slowWorker = fakeWorker();
  const orig = slowWorker.request;
  slowWorker.request = async (m, p) => {
    inflight++;
    maxInflight = Math.max(maxInflight, inflight);
    await new Promise((r) => setTimeout(r, 5));
    try {
      return await orig(m, p);
    } finally {
      inflight--;
    }
  };
  const { engine: e2 } = newEngine({ worker: slowWorker });
  await e2.importBuild({ input: TITAN });
  await Promise.all([e2.snapshot(undefined, { fresh: true }), e2.snapshot(undefined, { fresh: true }), e2.bridge('get_metrics', {}), e2.snapshot(undefined, { fresh: true })]);
  assert.equal(maxInflight, 1);
});

await test('engine: no active build with several saved builds asks to choose', async () => {
  const { engine } = newEngine();
  await engine.importBuild({ input: TITAN, activate: false });
  await engine.importBuild({ input: DEADEYE, activate: false });
  await assert.rejects(() => engine.snapshot(), (e) => e.code === CODES.NO_BUILD_LOADED && e.details.builds.length === 2);
});

await test('engine: simulation contexts become session overrides (MAP, BOSS, BUILD, raw config)', async () => {
  const { engine, worker } = newEngine();
  const custom = TITAN.replace(/<Config\b[\s\S]*?<\/Config>/, '<Config activeConfigSet="1"><ConfigSet id="1" title="Default"><Input name="enemyIsBoss" string="Uber"/><Input name="enemyLevel" number="83"/></ConfigSet></Config>');
  assert.notEqual(custom, TITAN, 'fixture has a Config section');
  await engine.importBuild({ input: custom });
  const lastSession = () => worker.calls.filter((c) => c.method === 'copilot_session').at(-1).params.session;
  assert.deepEqual(lastSession().config, { set: {}, unset: [] });
  assert.equal(lastSession().context, 'MAP');
  await engine.setSimulationConfig({ context: 'BUILD' });
  await engine.snapshot();
  const s = lastSession();
  assert.equal(s.config.set.enemyIsBoss, 'Uber');
  assert.equal(s.config.set.enemyLevel, 83);
  assert.deepEqual(s.config.unset.sort(), ['enemyChaosResist', 'enemyColdResist', 'enemyFireResist', 'enemyLightningResist']);
  await engine.setSimulationConfig({ context: 'BOSS', boss: 'Pinnacle', enemy_resists: { fire: 60 }, pob_config: { conditionStationary: true } });
  const snap = await engine.snapshot();
  const b = lastSession();
  assert.equal(b.context, 'BOSS');
  assert.deepEqual(b.config.set, { enemyIsBoss: 'Pinnacle', enemyFireResist: 60, conditionStationary: true });
  assert.equal(snap.assumptions.enemy.enemyIsBoss, 'Pinnacle');
  assert.equal(snap.assumptions.enemy.enemyLevel, 84);
  await engine.setSimulationConfig({ pob_config: { conditionStationary: null } });
  await engine.snapshot();
  assert.ok(lastSession().config.unset.includes('conditionStationary'));
  await assert.rejects(() => engine.setSimulationConfig({ context: 'RAID' }), (e) => e.code === CODES.INVALID_ARGS);
  const reset = await engine.setSimulationConfig({ reset: true });
  assert.deepEqual(reset, { context: 'MAP', boss: null, enemy_level: null, enemy_resists: null, pob_config: {} });
});

await test('engine: revisions (checkpoint, external, restore) and export', async () => {
  const { engine } = newEngine();
  const { build } = await engine.importBuild({ input: TITAN });
  const cp = await engine.saveRevision(build.id, { label: 'antes do boss' });
  assert.equal(cp.revision.id, 'r2');
  assert.equal(cp.revision.reason, 'checkpoint');
  const ext = await engine.saveRevision(build.id, { code: xml.encodePobCode(TITAN.replace('level="90"', 'level="92"')) });
  assert.equal(ext.revision.reason, 'external');
  assert.equal(engine.getBuild(build.id).level, 92);
  const restored = await engine.restoreRevision(build.id, 'r1');
  assert.equal(restored.revision.id, 'r4');
  assert.equal(restored.revision.sha256, engine.listRevisions(build.id).revisions.find((r) => r.id === 'r1').sha256);
  assert.equal((await engine.restoreRevision(build.id, 'r4')).unchanged, true);
  const exp = engine.exportBuild(build.id, { revision: 'r3' });
  assert.match(xml.decodePobCode(exp.code), /level="92"/);
  await assert.rejects(() => engine.restoreRevision(build.id, 'r99'), (e) => e.code === CODES.NOT_FOUND);
});

await test('engine: equip_item writes a verified revision; failure keeps the build untouched', async () => {
  const { engine, worker } = newEngine();
  const { build } = await engine.importBuild({ input: TITAN });
  const out = await engine.equipItem({ itemText: RING, slot: 'Ring 2' });
  assert.equal(out.revision.id, 'r2');
  assert.equal(out.revision.reason, 'equip_item');
  assert.match(engine.exportBuild(build.id).xml, /Storm Coil\nSapphire Ring/);
  // PoB2 equips the item and writes the build (the lab's equip change), not an edit of the file's text.
  const sent = worker.calls.filter((c) => c.method === 'copilot_lua' && c.params.method === 'apply_changes');
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].params.params.ops, [{ op: 'equip', slot: 'Ring 2', item_raw: 'Rarity: RARE\nStorm Coil\nSapphire Ring\n+89 to maximum Life' }]);
  assert.equal(sent[0].params.params.with_xml, true);
  assert.ok(!fs.readdirSync(engine.store.resolve(`builds/${build.id}`)).some((f) => f.startsWith('pending-')), 'pending file removed');
  await assert.rejects(() => engine.equipItem({ itemText: RING, slot: 'Helmet' }), (e) => e.code === CODES.INVALID_ARGS);
  await assert.rejects(() => engine.equipItem({ itemText: RING, slot: 'Ring 1' }), (e) => e.code === CODES.ENGINE_ERROR && e.details.reason === 'SLOT_INCOMPATIBLE', 'PoB2 did not equip it: nothing saved');
  assert.equal(engine.getBuild(build.id).current_revision, 'r2');
  assert.equal(engine.getBuild(build.id).revisions.length, 2);
});

await test('engine: engine errors map to copilot codes', async () => {
  const fail = (code, error) => () => ({ ok: false, code, error });
  for (const [engineCode, expected] of [['POB_BOOT_FAILED', CODES.POB_NOT_CONFIGURED], ['POB_FIRST_RUN', CODES.POB_NOT_CONFIGURED], ['BUILD_PARSE_FAILED', CODES.IMPORT_FAILED], ['WORKER_UNHEALTHY', CODES.TIMEOUT]]) {
    const { engine } = newEngine({ worker: fakeWorker({ fail: fail(engineCode, 'Timeout after 1 ms') }) });
    const res = await engine.importBuild({ input: TITAN }).catch((e) => e);
    if (expected === CODES.POB_NOT_CONFIGURED) {
      assert.equal(res.snapshot, null, engineCode);
      // PoB2 installed but never opened (the Upgrader's POB_FIRST_RUN): the build is kept and the answer says what to do.
      if (engineCode === 'POB_FIRST_RUN') assert.match(res.warnings.join(' '), /never opened on this PC.*open Path of Building 2 once/i);
    } else {
      assert.equal(res.code, CODES.IMPORT_FAILED, engineCode);
      assert.equal(engine.listBuilds().length, 0, 'failed import leaves nothing behind');
    }
  }
});

// ---- tools over the fake engine ------------------------------------------------------------------------------------
const dataDir = fs.mkdtempSync(path.join(TMP, 'copilot-'));
const copilot = createCopilot({ dataDir, pobPath: FAKE_POB, engineOptions: { worker: fakeWorker(), env: {}, discover: false } });
const call = (name, args = {}) => copilot.toolbox.call(name, args);

await test('createCopilot: data dir, services, build tools registered, no electron', () => {
  assert.throws(() => resolveDataDir('', {}), (e) => e.code === CODES.INVALID_ARGS);
  assert.equal(copilot.services.engine, copilot.engine);
  assert.equal(copilot.toolbox.list({ group: 'build' }).length, 30);
  // Knowledge and market are registered by default (services and tools); nothing is fetched or indexed until a call.
  assert.ok(copilot.services.knowledge && copilot.services.market, 'knowledge and market services');
  const groups = Object.fromEntries(copilot.toolbox.groups().map((g) => [g.name, g]));
  assert.equal(groups.knowledge.status, 'loaded');
  assert.equal(groups.market.status, 'loaded');
  // The plan group (optimization, diagnosis, progression, game planner) reads knowledge and market from the same services.
  assert.equal(groups.plan.status, 'loaded');
  assert.equal(copilot.toolbox.list({ group: 'plan' }).length, groups.plan.tools);
  assert.ok(copilot.toolbox.list({ group: 'plan' }).some((t) => t.name === 'optimize_supports'));
  assert.equal(copilot.toolbox.services, copilot.services, 'every handler gets these services (ctx.services)');
  // The total is the sum of the groups, whatever each front adds (tools not on offer now, like PoE2DB's, included).
  const loaded = copilot.toolbox.groups().filter((g) => g.status === 'loaded');
  assert.equal(copilot.toolbox.list({ all: true }).length, loaded.reduce((n, g) => n + g.tools, 0));
  const src = fs.readFileSync(path.join(ROOT, 'main/src/copilot/index.cjs'), 'utf8') + fs.readFileSync(path.join(ROOT, 'main/src/copilot/engine/engine.cjs'), 'utf8');
  const code = src.split('\n').filter((l) => !/^\s*(\*|\/\/)/.test(l)).join('\n');
  assert.ok(!/require\(['"]electron['"]\)/.test(code));
});

await test('tools: import_build, list_builds, calc_stats, get_defenses (with source, as_of, warnings)', async () => {
  const imp = await call('import_build', { input: TITAN });
  assert.ok(imp.ok, JSON.stringify(imp));
  assert.equal(imp.data.summary.main_skill, 'Tempest Flurry');
  assert.equal(imp.data.summary.primary_dps.value, BASE_RAW[imp.data.summary.primary_dps.field]);
  assert.match(imp.data.source, /PoB2 headless/);
  const list = await call('list_builds');
  assert.equal(list.data.builds.length, 1);
  const stats = await call('calc_stats');
  assert.ok(stats.ok);
  assert.equal(stats.data.stats.defense.life, 2000);
  assert.ok(stats.data.as_of && stats.data.assumptions.context === 'MAP');
  assert.ok(stats.data.warnings.some((w) => /RESIST_BELOW_CAP: cold/.test(w)));
  const def = await call('get_defenses');
  assert.equal(def.data.defenses.elemental_below_cap[0].element, 'cold');
});

await test('tools: simulate_item returns deltas, verdict and warnings without changing the build', async () => {
  const res = await call('simulate_item', { item_text: RING });
  assert.ok(res.ok, JSON.stringify(res));
  const d = res.data;
  assert.equal(d.saved_build_changed, false);
  assert.deepEqual(d.compatible_slots, ['Ring 1', 'Ring 2']);
  assert.equal(d.item.name, 'Storm Coil');
  const r1 = d.results.find((r) => r.slot === 'Ring 1');
  assert.equal(r1.replaces.name, 'Old Loop');
  assert.ok(r1.deltas.some((x) => x.field === 'Life' && x.abs === 70));
  assert.ok(typeof r1.verdict === 'string' && r1.verdict_label);
  assert.ok(r1.warnings.some((w) => /cold/.test(w)), 'cold resist drop is flagged');
  assert.equal(d.results.find((r) => r.slot === 'Ring 2').replaces, null, 'empty slot');
  assert.ok(d.recommended_slot);
  const one = await call('simulate_item', { item_text: RING, slot: 'Helmet' });
  assert.ok(one.data.warnings.some((w) => /SLOT_INCOMPATIBLE/.test(w)));
  const pt = await call('simulate_item', { item_text: 'Classe do Item: Anéis\nRaridade: Raro\nAnel de Safira\n+10 de Vida máxima' });
  assert.equal(pt.code, CODES.ITEM_PARSE_FAILED);
  assert.equal(pt.details.reason, 'UNSUPPORTED_GAME_LANGUAGE');
  assert.equal(copilot.engine.getBuild().current_revision, 'r1');
});

await test('tools: summary, skills, items, validate, character state, compare', async () => {
  const sum = await call('get_build_summary', {});
  assert.ok(sum.ok, JSON.stringify(sum));
  assert.equal(sum.data.ascendancy, 'Titan');
  assert.deepEqual(sum.data.tree.keystones, ['Resolute Technique']);
  assert.ok(sum.data.skill_groups.length > 0);
  const skills = await call('list_skills', {});
  assert.ok(skills.data.groups[0].gems[0].name);
  const items = await call('list_items', { include_text: true });
  assert.equal(items.data.items.find((i) => i.slot === 'Ring 1').mods.explicit[0], '+20 to maximum Life');
  const val = await call('validate_build', {});
  assert.ok(val.data.issues.some((i) => i.code === 'RESIST_BELOW_CAP'));
  assert.ok(val.data.issues.some((i) => i.code === 'EMPTY_SLOT' && i.data.slot === 'Helmet'));
  const st = await call('get_character_state', {});
  assert.ok(st.data.unknown.some((u) => /does not read the game/.test(u)));
  assert.ok(st.data.blocks.every((b) => b.source && b.updated_at));
  await call('save_revision', { label: 'cp' });
  const cmp = await call('compare_builds', { a: { revision: 'r1' }, b: { revision: 'r2' } });
  assert.ok(cmp.ok, JSON.stringify(cmp));
  assert.equal(cmp.data.primary.abs, 0);
  const same = await call('compare_builds', { a: { revision: 'r2' }, b: {} });
  assert.equal(same.code, CODES.INVALID_ARGS);
});

await test('gems the PoB2 version does not know: warning on every build answer, flagged in list_skills and validate_build', async () => {
  // PoB2 keeps a gem it cannot resolve (renamed or removed by a PoB2 update) with an error and counts nothing for it.
  const gone = [{ group: 3, gem_index: 3, name: 'Lightning Penetration', enabled: true, message: "Unrecognised gem name 'Lightning Penetration'" }];
  const dir = fs.mkdtempSync(path.join(TMP, 'copilot-gems-'));
  const withGone = createCopilot({ dataDir: dir, pobPath: FAKE_POB, engineOptions: { worker: fakeWorker({ unrecognizedGems: gone }), discover: false } });
  const plain = createCopilot({ dataDir: fs.mkdtempSync(path.join(TMP, 'copilot-gems-')), pobPath: FAKE_POB, engineOptions: { worker: fakeWorker(), discover: false } });
  try {
    const imp = await withGone.toolbox.call('import_build', { input: TITAN });
    assert.ok(imp.ok, JSON.stringify(imp));
    for (const res of [imp, await withGone.toolbox.call('calc_stats', {}), await withGone.toolbox.call('get_defenses', {})]) {
      const w = res.data.warnings.filter((x) => x.startsWith('UNRECOGNIZED_GEMS'));
      assert.equal(w.length, 1, JSON.stringify(res.data.warnings));
      assert.match(w[0], /'Lightning Penetration' \(skill group 3, gem 3\)/);
      assert.match(w[0], /PoB2 \S+ does not know/);
    }
    const skills = (await withGone.toolbox.call('list_skills', {})).data;
    const flagged = skills.groups.flatMap((g) => g.gems.filter((x) => x.unrecognized).map((x) => `${g.index}:${x.gem_index}:${x.name}`));
    assert.deepEqual(flagged, ['3:3:Lightning Penetration']);
    const val = (await withGone.toolbox.call('validate_build', {})).data;
    const issue = val.issues.find((i) => i.code === 'UNRECOGNIZED_GEM');
    assert.equal(issue.severity, 'warning');
    assert.equal(issue.data.name, 'Lightning Penetration');
    // A build PoB2 knows entirely carries none of it.
    const clean = await plain.toolbox.call('import_build', { input: TITAN });
    assert.ok(!clean.data.warnings.some((x) => x.startsWith('UNRECOGNIZED_GEMS')));
    assert.ok(!(await plain.toolbox.call('list_skills', {})).data.groups.some((g) => g.gems.some((x) => 'unrecognized' in x)));
    assert.ok(!(await plain.toolbox.call('validate_build', {})).data.issues.some((i) => i.code === 'UNRECOGNIZED_GEM'));
  } finally {
    await withGone.shutdown();
    await plain.shutdown();
  }
});

await test('tools: passives and gem swap (simulated), equip_item and revisions', async () => {
  const p = await call('simulate_passives', { allocate: ['Iron Will', 'Nope'], deallocate: ['Thrill of Battle'] });
  assert.ok(p.ok, JSON.stringify(p));
  assert.equal(p.data.primary.pct, 10);
  assert.ok(p.data.warnings.some((w) => /Nope/.test(w)));
  assert.equal((await call('simulate_passives', {})).code, CODES.INVALID_ARGS);
  const g = await call('simulate_gem_swap', { group: 1, gem_index: 2, new_gem: 'Elemental Focus' });
  assert.equal(g.data.replaced.name, 'Defy II');
  assert.equal(g.data.primary.pct, 5);
  assert.equal((await call('simulate_gem_swap', { group: 1, new_gem: 'Nope' })).code, CODES.NOT_FOUND);
  const eq = await call('equip_item', { item_text: RING, slot: 'Ring 2', label: 'anel novo' });
  assert.ok(eq.ok, JSON.stringify(eq));
  assert.equal(eq.data.saved_build_changed, true);
  assert.equal(eq.data.equipped.name, 'Storm Coil');
  const revs = await call('list_revisions', {});
  assert.deepEqual(revs.data.revisions.map((r) => r.id), ['r3', 'r2', 'r1']);
  const back = await call('restore_revision', { revision: 'r1' });
  assert.equal(back.data.revision.id, 'r4');
  const exp = await call('export_build', { format: 'both' });
  assert.ok(exp.data.code && exp.data.xml);
});

await test('tools: simulation config and engine status', async () => {
  const set = await call('set_simulation_config', { context: 'BOSS', enemy_level: 85 });
  assert.equal(set.data.simulation.enemy_level, 85);
  const get = await call('get_simulation_config', {});
  assert.equal(get.data.effective.enemy.enemyLevel, 85);
  assert.equal((await call('set_simulation_config', { boss: 'Raid' })).code, CODES.INVALID_ARGS);
  const st = await call('get_engine_status', {});
  assert.equal(st.data.build_count, 1);
  assert.equal(st.data.pob.source, 'argument');
  // The fake folder has no manifest: the version is unreadable, which is said, not guessed.
  assert.deepEqual([st.data.pob.tested, st.data.pob.tested_latest, st.data.pob.build_planner_export], ['unknown', '0.27.0', null]);
  assert.equal(st.data.pob_change, null);
  assert.equal(copilot.engine.pobVersionNote(), null);
  const described = copilot.toolbox.list().find((t) => t.name === 'get_engine_status').description;
  assert.match(described, /pob\.tested/);
});

await test('MCP: lists and calls tools over an in-memory transport', async () => {
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');
  const server = createMcpServer(copilot.toolbox);
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await server.connect(serverT);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientT);
  const { tools } = await client.listTools();
  assert.equal(tools.length, copilot.toolbox.list().length);
  assert.ok(tools.every((t) => t.inputSchema?.type === 'object' && t.description));
  const ok = await client.callTool({ name: 'calc_stats', arguments: {} });
  assert.ok(!ok.isError);
  assert.equal(JSON.parse(ok.content[0].text).stats.defense.life, 2000);
  const bad = await client.callTool({ name: 'simulate_item', arguments: {} });
  assert.equal(bad.isError, true);
  assert.equal(JSON.parse(bad.content[0].text).code, CODES.INVALID_ARGS);
  const unknown = await client.callTool({ name: 'nope', arguments: {} });
  assert.equal(JSON.parse(unknown.content[0].text).code, CODES.UNKNOWN_TOOL);
  await client.close();
  await server.close();
});

await test('wiki off (createCopilot wiki: false or a getter): the two wiki tools leave the toolbox and the MCP list', async () => {
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');
  let on = false;
  const c = createCopilot({ dataDir: path.join(TMP, 'wiki-off'), wiki: () => on, market: false, engineOptions: { worker: fakeWorker(), env: {}, discover: false } });
  const names = () => c.toolbox.list().map((t) => t.name);
  const total = c.toolbox.list({ all: true }).filter((t) => !/poe2db/.test(t.name)).length; // PoE2DB is off here
  assert.ok(!names().includes('search_wiki') && !names().includes('get_wiki_page'));
  // The three patch-note tools read the wiki's version pages: they leave with the same switch (D34).
  for (const n of ['list_game_patches', 'get_patch_notes', 'search_patch_notes']) assert.ok(!names().includes(n), n);
  assert.equal(names().length, total - 5);
  assert.ok(names().includes('search_game_knowledge'), 'the local game data stays');
  assert.equal((await c.toolbox.call('search_wiki', { query: 'Freeze' })).code, CODES.UNAVAILABLE);
  const server = createMcpServer(c.toolbox);
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await server.connect(serverT);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientT);
  assert.ok(!(await client.listTools()).tools.some((t) => /wiki/.test(t.name)));
  on = true;
  assert.equal(names().length, total);
  assert.ok((await client.listTools()).tools.some((t) => t.name === 'search_wiki'), 'the MCP list follows the setting');
  await client.close();
  await server.close();
  await c.shutdown();
  const fixed = createCopilot({ dataDir: path.join(TMP, 'wiki-off-2'), wiki: false, market: false, engineOptions: { worker: fakeWorker(), env: {}, discover: false } });
  assert.ok(!fixed.toolbox.list().some((t) => /wiki/.test(t.name)));
  await fixed.shutdown();
});

// ---- player notes (memory between conversations, docs/decisoes.md D15) ------------------------------------------------
const { createNotes, renderBlock, LIMITS: NOTE_LIMITS } = require('../main/src/copilot/notes/notes.cjs');
const rejects = async (promise, code) => {
  const err = await promise.then(() => null, (e) => e);
  assert.ok(err && isCopilotError(err), 'a CopilotError was expected, code ' + code);
  assert.equal(err.code, code, err.message);
  return err;
};
// A build register the test controls: which builds exist and which one is active.
function fakeBuilds(initial = {}) {
  const state = { builds: new Map(Object.entries(initial)), active: null };
  return {
    state,
    resolve(ref) {
      const id = ref || state.active;
      if (!id) throw new CopilotError(CODES.NO_BUILD_LOADED, 'No active build.');
      const byName = [...state.builds].find(([, name]) => name === id);
      const hit = state.builds.has(id) ? id : byName?.[0];
      if (!hit) throw new CopilotError(CODES.NOT_FOUND, 'Build not found.');
      return { id: hit, name: state.builds.get(hit) };
    },
    has: (id) => state.builds.has(id),
  };
}

await test('notes: files, shape of a note, add/update/remove/restore, one line of plain text', async () => {
  const dir = path.join(TMP, 'notes-a');
  const builds = fakeBuilds({ 'pob-1': 'Titan' });
  const notes = createNotes({ dir, builds });
  const changes = [];
  notes.onChange((c) => changes.push(c));
  assert.deepEqual(await notes.list({ scope: 'player' }), { scope: 'player', build: null, notes: [], chars: 0, unreadable: false });
  assert.ok(!fs.existsSync(dir), 'reading creates nothing');

  const a = (await notes.add({ scope: 'player', text: '  Jogo SSF\r\n hardcore\t\u0007 ', origin: 'player' })).note;
  assert.equal(a.text, 'Jogo SSF hardcore', 'line breaks, tabs and control characters become one space');
  assert.match(a.id, /^n_[a-z0-9]{10}$/);
  assert.deepEqual(Object.keys(a).sort(), ['created_at', 'id', 'origin', 'scope', 'text', 'updated_at']);
  assert.equal(a.origin, 'player');
  assert.equal(a.scope, 'player');
  assert.equal(a.created_at, a.updated_at);
  assert.ok(!Number.isNaN(Date.parse(a.created_at)));
  const b = (await notes.add({ scope: 'build', build: 'pob-1', text: 'Objetivo: mapas T15 com Tempest Flurry', origin: 'copilot' })).note;
  assert.equal(b.build_id, 'pob-1');
  assert.equal(b.origin, 'copilot');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['builds', 'player.json']);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'builds')), ['pob-1.json']);
  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'builds', 'pob-1.json'), 'utf8'));
  assert.deepEqual({ v: onDisk.v, scope: onDisk.scope, build_id: onDisk.build_id, n: onDisk.notes.length }, { v: 1, scope: 'build', build_id: 'pob-1', n: 1 });
  assert.deepEqual(Object.keys(onDisk.notes[0]).sort(), ['created_at', 'id', 'origin', 'text', 'updated_at']);

  // The same text is not saved twice; scope 'build' without a build is the active one.
  assert.equal((await notes.add({ scope: 'player', text: 'jogo ssf HARDCORE', origin: 'copilot' })).duplicate, true);
  assert.equal((await notes.list({ scope: 'player' })).notes.length, 1);
  await rejects(notes.add({ scope: 'build', text: 'x', origin: 'copilot' }), CODES.NO_BUILD_LOADED);
  builds.state.active = 'pob-1';
  assert.equal((await notes.list({ scope: 'build' })).build.name, 'Titan');

  // update: the origin becomes who wrote the new text; restore puts the old note back exactly.
  const up = await notes.update({ scope: 'player', id: a.id, text: 'Jogo trade softcore', origin: 'copilot' });
  assert.equal(up.note.origin, 'copilot');
  assert.equal(up.previous.text, 'Jogo SSF hardcore');
  assert.equal(up.note.created_at, a.created_at);
  assert.equal((await notes.update({ scope: 'player', id: a.id, text: 'Jogo trade softcore', origin: 'player' })).unchanged, true);
  const back = await notes.restore({ scope: 'player', note: up.previous });
  assert.deepEqual(back.note, a);
  assert.deepEqual((await notes.list({ scope: 'player' })).notes, [a]);
  const gone = await notes.remove({ scope: 'player', id: a.id, origin: 'copilot' });
  assert.deepEqual(gone.removed, a);
  assert.equal((await notes.list({ scope: 'player' })).notes.length, 0);
  await notes.restore({ scope: 'player', note: gone.removed });
  assert.deepEqual((await notes.list({ scope: 'player' })).notes, [a], 'a removed note comes back with its id, origin and dates');

  await rejects(notes.update({ scope: 'player', id: 'n_000000', text: 'x', origin: 'player' }), CODES.NOT_FOUND);
  await rejects(notes.remove({ scope: 'player', id: 'n_000000', origin: 'player' }), CODES.NOT_FOUND);
  await rejects(notes.add({ scope: 'player', text: '   ', origin: 'player' }), CODES.INVALID_ARGS);
  await rejects(notes.add({ scope: 'player', text: 42, origin: 'player' }), CODES.INVALID_ARGS);
  await rejects(notes.add({ scope: 'other', text: 'x', origin: 'player' }), CODES.INVALID_ARGS);
  await rejects(notes.add({ scope: 'player', text: 'x', origin: 'system' }), CODES.INVALID_ARGS);
  await rejects(notes.add({ scope: 'build', build: '../player', text: 'x', origin: 'player' }), CODES.NOT_FOUND);
  await rejects(notes.restore({ scope: 'player', note: { id: 'n_abcdef', text: 'x' } }), CODES.INVALID_ARGS);

  assert.deepEqual(changes.map((c) => c.action + ':' + c.by), ['add:player', 'add:copilot', 'update:copilot', 'restore:player', 'remove:copilot', 'restore:player']);
  assert.equal(changes[1].build_id, 'pob-1');
  assert.equal(changes[2].previous.text, 'Jogo SSF hardcore');
  assert.equal(changes[4].note, null);
});

await test('notes: firm limits refuse with a clear error and save nothing', async () => {
  const dir = path.join(TMP, 'notes-limits');
  const notes = createNotes({ dir });
  assert.deepEqual(NOTE_LIMITS, { note_chars: 280, scope_notes: 20, scope_chars: 2000 });
  const long = await rejects(notes.add({ scope: 'player', text: 'a'.repeat(281), origin: 'player' }), 'NOTE_TOO_LONG');
  assert.deepEqual(long.details, { limit: 280, length: 281 });
  assert.match(long.message, /281 characters; the limit is 280/);
  assert.ok(!fs.existsSync(path.join(dir, 'player.json')), 'a refused note writes nothing');
  assert.ok((await notes.add({ scope: 'player', text: 'ç'.repeat(280), origin: 'player' })).note, 'the limit counts characters, not bytes');

  // Total of the scope: 7 notes of 280 characters fit in 2000, the 8th does not; a short one still does.
  for (let i = 1; i < 7; i++) await notes.add({ scope: 'player', text: String(i).padEnd(280, 'x'), origin: 'copilot' });
  const before = fs.readFileSync(path.join(dir, 'player.json'), 'utf8');
  const full = await rejects(notes.add({ scope: 'player', text: 'z'.repeat(280), origin: 'copilot' }), 'NOTES_FULL');
  assert.deepEqual({ limit_notes: full.details.limit_notes, limit_chars: full.details.limit_chars, notes: full.details.notes, chars: full.details.chars }, { limit_notes: 20, limit_chars: 2000, notes: 8, chars: 2240 });
  assert.match(full.message, /Nothing was saved/);
  assert.equal(fs.readFileSync(path.join(dir, 'player.json'), 'utf8'), before, 'the file is untouched after a refusal');
  const short = (await notes.add({ scope: 'player', text: 'curta', origin: 'copilot' })).note;
  await rejects(notes.update({ scope: 'player', id: short.id, text: 'y'.repeat(100), origin: 'copilot' }), 'NOTES_FULL');
  assert.equal((await notes.list({ scope: 'player' })).notes.at(-1).text, 'curta', 'an update that does not fit changes nothing');

  // Number of notes: the 21st is refused.
  const many = createNotes({ dir: path.join(TMP, 'notes-count') });
  for (let i = 0; i < 20; i++) await many.add({ scope: 'player', text: 'nota ' + i, origin: 'player' });
  const count = await rejects(many.add({ scope: 'player', text: 'nota 20', origin: 'player' }), 'NOTES_FULL');
  assert.equal(count.details.notes, 21);
  assert.equal((await many.list({ scope: 'player' })).notes.length, 20);

  // What goes to the model stays small: the two fullest scopes possible, rendered.
  const big = (n) => Array.from({ length: 20 }, (_, i) => ({ id: 'n_' + String(i).padStart(10, '0'), text: '<'.repeat(100), origin: 'copilot', updated_at: '2026-12-14T00:00:00.000Z' })).slice(0, n);
  const worst = renderBlock({ player: big(20), build: { id: 'pob-1', name: 'N'.repeat(200), notes: big(20) } });
  assert.ok(worst.length < 6500, 'worst-case block has ' + worst.length + ' characters');
  assert.equal(worst.split('<').length - 1, 2, 'a note cannot open or close a tag: only the block tags have <');
  assert.ok(worst.startsWith('<player_notes>\n') && worst.endsWith('\n</player_notes>'));
});

await test('notes: concurrent writes are serialized and atomic', async () => {
  const dir = path.join(TMP, 'notes-race');
  const notes = createNotes({ dir });
  const added = await Promise.all(Array.from({ length: 20 }, (_, i) => notes.add({ scope: 'player', text: 'paralela ' + i, origin: i % 2 ? 'player' : 'copilot' })));
  const listed = (await notes.list({ scope: 'player' })).notes;
  assert.equal(listed.length, 20, 'no write was lost');
  assert.equal(new Set(listed.map((n) => n.id)).size, 20);
  assert.deepEqual(listed.map((n) => n.text).sort(), added.map((a) => a.note.text).sort());
  await Promise.all([...listed.slice(0, 10).map((n) => notes.remove({ scope: 'player', id: n.id, origin: 'player' })), ...listed.slice(10).map((n) => notes.update({ scope: 'player', id: n.id, text: n.text + '!', origin: 'player' }))]);
  const after = JSON.parse(fs.readFileSync(path.join(dir, 'player.json'), 'utf8'));
  assert.equal(after.notes.length, 10);
  assert.ok(after.notes.every((n) => n.text.endsWith('!')));
  assert.deepEqual(fs.readdirSync(dir), ['player.json'], 'no temp file left behind');
});

await test('notes: an unreadable file does not break anything; it is reported and kept aside on the next write', async () => {
  const dir = path.join(TMP, 'notes-bad');
  const logs = [];
  const builds = fakeBuilds({ 'pob-1': 'Titan' });
  builds.state.active = 'pob-1';
  const notes = createNotes({ dir, builds, log: (msg, meta) => logs.push(msg + ' ' + JSON.stringify(meta || {})) });
  fs.mkdirSync(path.join(dir, 'builds'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'player.json'), '{"v":1,"notes":[{"id":"n_abc', 'utf8');
  fs.writeFileSync(path.join(dir, 'builds', 'pob-1.json'), JSON.stringify({ v: 1, notes: [{ id: 'n_good000001', text: 'boa', origin: 'player', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z' }, { id: 'bad', text: 5 }, null] }), 'utf8');

  const p = await notes.list({ scope: 'player' });
  assert.deepEqual({ notes: p.notes, unreadable: p.unreadable }, { notes: [], unreadable: true });
  assert.ok(logs.some((l) => /unreadable file/.test(l) && l.includes('player.json')), logs.join('\n'));
  const b = await notes.list({ scope: 'build' });
  assert.deepEqual(b.notes.map((n) => n.id), ['n_good000001'], 'valid notes of a partly bad file are kept');
  assert.ok(logs.some((l) => /invalid entries ignored/.test(l)));
  const block = await notes.contextBlock();
  assert.match(block.text, /About the player \(every build\):\n\(no notes yet\)/);
  assert.match(block.text, /boa/);
  assert.deepEqual(block.info, { player: 0, build: 1, build_id: 'pob-1' });
  assert.equal((await notes.overview()).player.unreadable, true);

  const added = await notes.add({ scope: 'player', text: 'nova', origin: 'player' });
  assert.equal(added.note.text, 'nova');
  const files = fs.readdirSync(dir).filter((n) => n.startsWith('player.json'));
  assert.equal(files.length, 2, files.join(', '));
  const aside = files.find((n) => /^player\.json\.corrupt-\d+$/.test(n));
  assert.equal(fs.readFileSync(path.join(dir, aside), 'utf8'), '{"v":1,"notes":[{"id":"n_abc', 'the bad file is kept, not thrown away');
  assert.equal((await notes.list({ scope: 'player' })).unreadable, false);
});

await test('notes: a build that no longer exists keeps its file but is never in the model context nor reachable', async () => {
  const dir = path.join(TMP, 'notes-orphan');
  const builds = fakeBuilds({ 'pob-1': 'Titan', 'pob-2': 'Deadeye' });
  builds.state.active = 'pob-1';
  const notes = createNotes({ dir, builds });
  const t = (await notes.add({ scope: 'build', text: 'Titan: foco em armadura', origin: 'copilot' })).note;
  await notes.add({ scope: 'build', build: 'Deadeye', text: 'Deadeye: Lightning Arrow', origin: 'player' });
  await notes.add({ scope: 'player', text: 'Orçamento: até 5 divines por peça', origin: 'player' });
  let block = await notes.contextBlock();
  assert.match(block.text, /About the active build "Titan" \(build id pob-1\):\n- \[n_[a-z0-9]+ \| copilot \| \d{4}-\d{2}-\d{2}\] Titan: foco em armadura/);
  assert.match(block.text, /- \[n_[a-z0-9]+ \| player \| \d{4}-\d{2}-\d{2}\] Orçamento: até 5 divines por peça/);
  assert.ok(!block.text.includes('Lightning Arrow'), 'only the active build goes in the block');
  assert.equal((await notes.overview()).orphans.length, 0);
  await rejects(notes.clearOrphan('pob-1'), CODES.CONFLICT);

  // The player deletes the Titan in the Upgrader: its notes are orphans.
  builds.state.builds.delete('pob-1');
  builds.state.active = null;
  block = await notes.contextBlock();
  assert.ok(!block.text.includes('armadura') && !block.text.includes('Lightning Arrow'));
  assert.match(block.text, /there is no active build/);
  assert.deepEqual(block.info, { player: 1, build: 0, build_id: null });
  await rejects(notes.list({ scope: 'build', build: 'pob-1' }), CODES.NOT_FOUND);
  await rejects(notes.find(t.id, { build: 'pob-1' }), CODES.NOT_FOUND);
  await rejects(notes.find(t.id), CODES.NOT_FOUND);
  assert.ok(fs.existsSync(path.join(dir, 'builds', 'pob-1.json')), 'the file stays until the player clears it');
  const view = await notes.overview();
  assert.equal(view.build, null);
  assert.deepEqual(view.orphans.map((o) => [o.build_id, o.notes.map((n) => n.text)]), [['pob-1', ['Titan: foco em armadura']]]);
  assert.deepEqual((await notes.overview({ build: 'pob-2' })).build.notes.map((n) => n.text), ['Deadeye: Lightning Arrow']);
  // The build comes back (the same Upgrader profile restored): so do its notes.
  builds.state.builds.set('pob-1', 'Titan');
  assert.equal((await notes.overview()).orphans.length, 0);
  builds.state.builds.delete('pob-1');
  assert.deepEqual(await notes.clearOrphan('pob-1'), { build_id: 'pob-1', removed: 1 });
  assert.ok(!fs.existsSync(path.join(dir, 'builds', 'pob-1.json')));
  assert.equal((await notes.overview()).orphans.length, 0);
});

await test('poe2db (createCopilot poe2db: { enabled, getKey }): off by default; its two tools join the toolbox and the MCP list only with the switch and a key', async () => {
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');
  const POE2DB = ['search_poe2db', 'get_poe2db_page'];
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ success: true, data: { markdown: 'Invented text of a test page.', metadata: { statusCode: 200, url: JSON.parse(init.body).url, creditsUsed: 1 } } }), { status: 200 });
  };
  const plain = createCopilot({ dataDir: path.join(TMP, 'poe2db-default'), market: false, fetchImpl, engineOptions: { worker: fakeWorker(), env: {}, discover: false } });
  assert.ok(!plain.toolbox.list().some((t) => POE2DB.includes(t.name)), 'not offered unless the app passes the switch and the key');
  assert.deepEqual([plain.services.poe2db.status().enabled, plain.services.poe2db.status().reason], [false, 'OFF']);
  assert.equal((await plain.toolbox.call('get_poe2db_page', { name: 'Test Page' })).code, CODES.UNAVAILABLE);
  await plain.shutdown();

  let on = false;
  let key = '';
  const c = createCopilot({ dataDir: path.join(TMP, 'poe2db-on'), market: false, fetchImpl, poe2db: { enabled: () => on, getKey: () => key }, engineOptions: { worker: fakeWorker(), env: {}, discover: false } });
  const names = () => c.toolbox.list().map((t) => t.name);
  const total = c.toolbox.list({ all: true }).length;
  const server = createMcpServer(c.toolbox);
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await server.connect(serverT);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientT);
  const offered = async () => [names().filter((n) => POE2DB.includes(n)).length, (await client.listTools()).tools.filter((t) => POE2DB.includes(t.name)).length];
  assert.deepEqual(await offered(), [0, 0]);
  on = true;
  assert.deepEqual(await offered(), [0, 0], 'the switch without a key is not enough');
  assert.equal((await c.toolbox.call('get_poe2db_page', { name: 'Test Page' })).details.reason, 'NO_KEY');
  key = 'fc-madeupkeyforthetest00';
  assert.deepEqual(await offered(), [2, 2]);
  assert.equal(names().length, total);
  assert.equal(calls.length, 0, 'offering the tools asks nothing');
  const r = await c.toolbox.call('get_poe2db_page', { name: 'Test Page' });
  assert.deepEqual([r.ok, r.data.credits_used, r.data.url, calls[0]], [true, 1, 'https://poe2db.tw/us/Test_Page', 'https://api.firecrawl.dev/v2/scrape'], JSON.stringify(r));
  assert.ok(!JSON.stringify(r).includes(key));
  on = false;
  assert.deepEqual(await offered(), [0, 0]);
  await client.close();
  await server.close();
  await c.shutdown();
});

await test('tools: rename_build and delete_build (revisions and experiments go, notes stay, the agent asks first)', async () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'manage-builds-'));
  const c = createCopilot({ dataDir: dir, pobPath: FAKE_POB, engineOptions: { worker: fakeWorker(), env: {}, discover: false } });
  try {
    const tcall = (name, args = {}) => c.toolbox.call(name, args, { source: 'ui' });
    const one = (await tcall('import_build', { input: TITAN, name: 'Primeira' })).data.build.id;
    const two = (await tcall('import_build', { input: TITAN, name: 'Segunda' })).data.build.id;
    const ren = await tcall('rename_build', { build: one, name: '  Titã   de teste ' });
    assert.deepEqual([ren.data.build, ren.data.previous_name], [{ id: one, name: 'Titã de teste' }, 'Primeira']);
    assert.equal((await tcall('rename_build', { build: one, name: '   ' })).code, CODES.INVALID_ARGS);
    assert.equal((await tcall('rename_build', { build: 'nope', name: 'x' })).code, CODES.NOT_FOUND);
    assert.deepEqual((await tcall('list_builds')).data.builds.map((b) => b.name).sort(), ['Segunda', 'Titã de teste']);

    // An experiment and a note of the build that goes, and an experiment of the one that stays.
    const expDir = path.join(dir, 'copilot', 'experiments');
    fs.mkdirSync(path.join(expDir, 'exp-aaaaaaaaaa'), { recursive: true });
    fs.writeFileSync(path.join(expDir, 'exp-aaaaaaaaaa', 'c1.xml'), '<x/>');
    fs.writeFileSync(path.join(expDir, 'exp-aaaaaaaaaa.json'), JSON.stringify({ id: 'exp-aaaaaaaaaa', build: { id: two }, status: 'done', candidates: [] }));
    fs.writeFileSync(path.join(expDir, 'exp-bbbbbbbbbb.json'), JSON.stringify({ id: 'exp-bbbbbbbbbb', build: { id: one }, status: 'done', candidates: [] }));
    await c.services.notes.add({ scope: 'build', build: two, text: 'nota da segunda', origin: 'player' });

    assert.equal((await tcall('delete_build', { build: 'nope' })).code, CODES.NOT_FOUND);
    const del = await tcall('delete_build', { build: two });
    assert.equal(del.ok, true, JSON.stringify(del));
    assert.deepEqual([del.data.deleted, del.data.name, del.data.experiments_removed, del.data.active], [two, 'Segunda', 1, null]);
    assert.ok(!fs.existsSync(path.join(dir, 'copilot', 'builds', two)));
    assert.deepEqual(fs.readdirSync(expDir), ['exp-bbbbbbbbbb.json']);
    assert.ok(fs.existsSync(path.join(dir, 'copilot', 'notes', 'builds', two + '.json')), 'the notes stay until the player clears them');
    assert.deepEqual((await tcall('list_builds')).data.builds.map((b) => b.id), [one]);
    assert.equal((await tcall('delete_build', { build: two })).code, CODES.NOT_FOUND);
    // In a conversation the model only deletes after the player confirms; a rename does not ask.
    const { DEFAULTS, isWriteTool } = require('../main/src/copilot/agent/config.cjs');
    const asks = (name) => isWriteTool({ name }, DEFAULTS.writeTools);
    assert.deepEqual([asks('delete_build'), asks('rename_build')], [true, false]);
  } finally {
    await c.shutdown();
  }
});

await test('build roles (D40): reference and character, one build per role, set at import or later; a build without role stays valid', async () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'roles-'));
  const c = createCopilot({ dataDir: dir, pobPath: FAKE_POB, engineOptions: { worker: fakeWorker(), env: {}, discover: false } });
  try {
    const tcall = (name, args = {}) => c.toolbox.call(name, args, { source: 'ui' });
    const roles = async () => Object.fromEntries((await tcall('list_builds')).data.builds.map((b) => [b.name, b.role ?? null]));
    const plain = await tcall('import_build', { input: TITAN, name: 'Sem papel' });
    assert.deepEqual([plain.data.role, plain.data.imported.role, plain.data.role_taken_from], [undefined, undefined, undefined], 'no role asked, none given');
    const guide = await tcall('import_build', { input: DEADEYE, name: 'Guia', role: 'reference' });
    assert.deepEqual([guide.data.role, guide.data.imported.role, guide.data.role_taken_from], ['reference', 'reference', undefined]);
    const mine = await tcall('import_build', { input: TITAN, name: 'Meu', role: 'character' });
    assert.equal(mine.data.role, 'character');
    assert.deepEqual(await roles(), { 'Sem papel': null, Guia: 'reference', Meu: 'character' });

    // Later, from the Manage menu: the role moves, and the build that had it is named.
    const before = c.engine.getBuild(plain.data.build.id);
    const moved = await tcall('set_build_role', { build: plain.data.build.id, role: 'reference' });
    assert.equal(moved.ok, true, JSON.stringify(moved));
    assert.deepEqual([moved.data.role, moved.data.previous_role, moved.data.role_taken_from], ['reference', null, { id: guide.data.build.id, name: 'Guia' }]);
    assert.deepEqual(await roles(), { 'Sem papel': 'reference', Guia: null, Meu: 'character' });
    const after = c.engine.getBuild(plain.data.build.id);
    assert.deepEqual([after.updated_at, after.revisions.length, after.current_revision], [before.updated_at, 1, 'r1'], 'only the label changed');
    // One role per build: the character that becomes the reference stops being the character.
    const swap = await tcall('set_build_role', { build: mine.data.build.id, role: 'reference' });
    assert.deepEqual([swap.data.previous_role, swap.data.role_taken_from.name], ['character', 'Sem papel']);
    assert.deepEqual(await roles(), { 'Sem papel': null, Guia: null, Meu: 'reference' });
    const none = await tcall('set_build_role', { build: mine.data.build.id, role: 'none' });
    assert.deepEqual([none.data.role, none.data.previous_role, none.data.role_taken_from], [null, 'reference', null]);
    assert.deepEqual(await roles(), { 'Sem papel': null, Guia: null, Meu: null });
    assert.ok(!('role' in JSON.parse(fs.readFileSync(path.join(dir, 'copilot', 'builds', mine.data.build.id, 'meta.json'), 'utf8'))), 'no role is no field');

    assert.equal((await tcall('set_build_role', { build: mine.data.build.id, role: 'boss' })).code, CODES.INVALID_ARGS);
    assert.equal((await tcall('set_build_role', { build: 'nope', role: 'reference' })).code, CODES.NOT_FOUND);
    assert.equal((await tcall('import_build', { input: TITAN, role: 'boss' })).code, CODES.INVALID_ARGS);
    assert.equal((await tcall('list_builds')).data.builds.length, 3, 'a refused role imports nothing');
    // Renaming, and a role written by hand that is not one of the two, do not confuse the list.
    await tcall('set_build_role', { build: 'Guia', role: 'reference' });
    await tcall('rename_build', { build: 'Guia', name: 'Guia novo' });
    c.engine.builds.patch(plain.data.build.id, { role: 'qualquer' });
    assert.deepEqual(await roles(), { 'Sem papel': null, 'Guia novo': 'reference', Meu: null });
    const { DEFAULTS, isWriteTool } = require('../main/src/copilot/agent/config.cjs');
    assert.equal(isWriteTool({ name: 'set_build_role' }, DEFAULTS.writeTools), false, 'a label: the agent does not ask first');
  } finally {
    await c.shutdown();
  }
});

await test('import_build with update (D40): a new revision of the same build on its main line; nothing overwritten, nothing saved when refused', async () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'update-'));
  let failNext = false;
  const worker = fakeWorker();
  const request = worker.request;
  worker.request = async (method, params) => (failNext && /pending[\\/]import-/.test(params?.session?.build_path || '') ? { ok: false, code: 'BUILD_LOAD_FAILED', error: 'cannot load' } : request(method, params));
  const c = createCopilot({ dataDir: dir, pobPath: FAKE_POB, engineOptions: { worker, env: {}, discover: false } });
  try {
    const tcall = (name, args = {}) => c.toolbox.call(name, args, { source: 'ui' });
    const level = (n) => TITAN.replace('<Build level="90"', `<Build level="${n}"`);
    const first = await tcall('import_build', { input: level(40), name: 'Meu Titã', role: 'character' });
    const id = first.data.build.id;
    const file = (rev) => fs.readFileSync(path.join(dir, 'copilot', 'builds', id, `${rev}.xml`), 'utf8');
    const r1 = file('r1');
    const guide = await tcall('import_build', { input: DEADEYE, name: 'Guia', role: 'reference' });

    // The character leveled up: the new export is r2 of the same build, and r1 is still there, byte for byte.
    const up = await tcall('import_build', { input: xml.encodePobCode(level(47)), update: id });
    assert.equal(up.ok, true, JSON.stringify(up));
    assert.deepEqual([up.data.import_outcome, up.data.build.id, up.data.build.revision, up.data.role], ['updated', id, 'r2', 'character']);
    assert.deepEqual(up.data.updated, { revision: 'r2', previous_revision: 'r1', branch: 'main' });
    assert.equal((await tcall('list_builds')).data.builds.length, 2, 'no build was created');
    const meta = c.engine.getBuild(id);
    assert.deepEqual([meta.level, meta.name, meta.current_revision, meta.revisions.map((r) => [r.id, r.reason, r.parent])], [47, 'Meu Titã', 'r2', [['r1', 'import', null], ['r2', 'import', 'r1']]]);
    assert.equal(file('r1'), r1, 'no revision is overwritten');
    assert.match(file('r2'), /<Build level="47"/);
    assert.equal(c.engine.activeBuild().id, id, 'the updated build is the active one');

    // The same export again: nothing is written.
    const same = await tcall('import_build', { input: level(47), update: 'Meu Titã' });
    assert.deepEqual([same.data.import_outcome, same.data.updated, c.engine.getBuild(id).revisions.length], ['unchanged', { revision: 'r2', previous_revision: null, branch: 'main' }, 2]);

    // On a "what if" branch: the real character goes to the main line, and the build returns to it.
    await tcall('create_build_branch', { build: id, name: 'ideia', checkout: true });
    await tcall('save_revision', { build: id, label: 'na branch' });
    assert.deepEqual([c.engine.getBuild(id).current_branch, c.engine.getBuild(id).current_revision], ['ideia', 'r3']);
    const back = await tcall('import_build', { input: level(52), update: id });
    assert.deepEqual(back.data.updated, { revision: 'r4', previous_revision: 'r2', branch: 'main', left_branch: 'ideia' });
    const m2 = c.engine.getBuild(id);
    assert.deepEqual([m2.current_branch, m2.current_revision, m2.branches.main.head, m2.branches.ideia.head, m2.revisions.find((r) => r.id === 'r4').parent], ['main', 'r4', 'r4', 'r3', 'r2']);

    // Refusals save nothing: another class, a guide by stages, a planner file, PoB2 cannot load it, no such build.
    const count = () => c.engine.getBuild(id).revisions.length;
    const other = await tcall('import_build', { input: DEADEYE, update: id });
    assert.deepEqual([other.code, other.details.reason, other.details.have, other.details.got, count()], [CODES.INVALID_ARGS, 'update-other-class', 'Warrior', 'Ranger', 4]);
    const plannerText = JSON.stringify({ name: 'x', passives: ['a'] });
    assert.deepEqual([(await tcall('import_build', { input: plannerText, update: id })).details.reason, (await tcall('import_build', { files: [{ name: 'a.build', text: plannerText }], update: id })).details.reason], ['update-planner-file', 'update-planner-file']);
    c.engine.builds.patch(guide.data.build.id, { planner: { format: 'poe2-build-planner', stages: [{ index: 1, revision: 'r1', label: 'Ato 1', level: 12 }] } });
    assert.equal((await tcall('import_build', { input: DEADEYE.replace('level="97"', 'level="98"'), update: guide.data.build.id })).details.reason, 'update-staged-build');
    failNext = true;
    const broken = await tcall('import_build', { input: level(60), update: id });
    failNext = false;
    assert.deepEqual([broken.code, count(), fs.readdirSync(path.join(dir, 'copilot')).includes('pending') ? fs.readdirSync(path.join(dir, 'copilot', 'pending')) : []], [CODES.IMPORT_FAILED, 4, []]);
    assert.equal((await tcall('import_build', { input: level(60), update: 'nope' })).code, CODES.NOT_FOUND);
    assert.equal((await tcall('list_builds')).data.builds.length, 2);

    // Without PoB2 the update is saved with a warning, as a first import is.
    const bare = createCopilot({ dataDir: fs.mkdtempSync(path.join(TMP, 'update-nopob-')), pobPath: '', engineOptions: { worker: fakeWorker(), env: {}, discover: false } });
    try {
      const b1 = await bare.toolbox.call('import_build', { input: level(10) });
      const b2 = await bare.toolbox.call('import_build', { input: level(11), update: b1.data.build.id });
      assert.deepEqual([b2.ok, b2.data.import_outcome, b2.data.validated, b2.data.updated.revision], [true, 'updated', false, 'r2']);
      assert.ok(b2.data.warnings.some((w) => /Saved without engine validation/.test(w)));
    } finally {
      await bare.shutdown();
    }
  } finally {
    await c.shutdown();
  }
});

await test('notes tools: 4 tools in the toolbox, origin copilot, the real build register, data dir isolation', async () => {
  const dirA = fs.mkdtempSync(path.join(TMP, 'notes-tools-a-'));
  const dirB = fs.mkdtempSync(path.join(TMP, 'notes-tools-b-'));
  const a = createCopilot({ dataDir: dirA, pobPath: FAKE_POB, engineOptions: { worker: fakeWorker(), env: {}, discover: false } });
  const b = createCopilot({ dataDir: dirB, pobPath: FAKE_POB, engineOptions: { worker: fakeWorker(), env: {}, discover: false } });
  try {
    const groups = Object.fromEntries(a.toolbox.groups().map((g) => [g.name, g]));
    assert.deepEqual({ status: groups.notes.status, tools: groups.notes.tools }, { status: 'loaded', tools: 4 });
    assert.deepEqual(a.toolbox.list({ group: 'notes' }).map((t) => t.name), ['list_notes', 'add_note', 'update_note', 'remove_note']);
    // Default offer: build, lab, knowledge, market, plan and notes; the 2 PoE2DB tools only with the switch on and a key.
    const perGroup = Object.fromEntries(a.toolbox.groups().map((g) => [g.name, g.tools]));
    assert.deepEqual([perGroup.knowledge, perGroup.market, perGroup.plan, perGroup.notes], [19, 5, 16, 4], JSON.stringify(perGroup));
    assert.equal(a.toolbox.list({ all: true }).length - a.toolbox.list().length, 2, 'the 2 PoE2DB tools are held back');
    assert.ok(a.toolbox.groups().every((g) => g.status === 'loaded'), JSON.stringify(a.toolbox.groups()));
    const tcall = (name, args = {}) => a.toolbox.call(name, args, { conversationId: 'c_test', source: 'agent' });
    const changes = [];
    a.services.notes.onChange((c) => changes.push(c));

    // No build yet: player notes work, build notes say why not.
    const p = await tcall('add_note', { scope: 'player', text: 'Prefere builds de arco; não gosta de minions' });
    assert.equal(p.ok, true, JSON.stringify(p));
    assert.equal(p.data.note.origin, 'copilot');
    assert.equal(p.data.saved, true);
    assert.deepEqual(p.data.usage, { notes: 1, chars: 44, limit_notes: 20, limit_chars: 2000 });
    assert.match(p.data.summary, /^nota salva \(jogador\): "Prefere builds de arco/);
    // The same summary as fields: the screen writes it in the interface language (D21).
    assert.deepEqual([p.data.summary_id, p.data.summary_values], ['note_saved', { scope: 'player', text: 'Prefere builds de arco; não gosta de minions' }]);
    assert.equal(changes[0].conversation_id, 'c_test', 'the change says which conversation wrote it');
    assert.equal((await tcall('add_note', { scope: 'build', text: 'x' })).code, CODES.NO_BUILD_LOADED);
    assert.equal((await tcall('list_notes')).data.build, null);

    const imp = await tcall('import_build', { input: TITAN });
    assert.equal(imp.ok, true, JSON.stringify(imp).slice(0, 300));
    const buildId = imp.data.build.id;
    const bn = await tcall('add_note', { scope: 'build', text: 'Objetivo: chegar em mapas T15 antes de trocar o corpo' });
    assert.equal(bn.data.note.build_id, buildId);
    assert.equal(bn.data.build.id, buildId);
    assert.ok(fs.existsSync(path.join(dirA, 'copilot', 'notes', 'builds', buildId + '.json')));
    assert.deepEqual([bn.data.summary_id, bn.data.summary_values.scope, bn.data.summary_values.build], ['note_saved', 'build', bn.data.build.name]);
    const dup = await tcall('add_note', { scope: 'build', text: 'objetivo: chegar em mapas T15 antes de trocar o corpo' });
    assert.deepEqual([dup.data.duplicate, dup.data.summary_id], [true, 'note_duplicate']);
    const tmpNote = (await tcall('add_note', { scope: 'player', text: 'nota de passagem' })).data.note.id;
    assert.equal((await tcall('update_note', { id: tmpNote, text: 'nota de passagem' })).data.summary_id, 'note_unchanged');
    const changed = await tcall('update_note', { id: tmpNote, text: 'nota de passagem 2' });
    assert.deepEqual([changed.data.summary_id, changed.data.summary_values], ['note_updated', { scope: 'player', text: 'nota de passagem 2' }]);
    const gone = await tcall('remove_note', { id: tmpNote });
    assert.deepEqual([gone.data.summary_id, gone.data.summary_values], ['note_removed', { scope: 'player', text: 'nota de passagem 2' }]);

    const listed = (await tcall('list_notes')).data;
    assert.deepEqual([listed.player.notes.length, listed.build.notes.length, listed.build.id], [1, 1, buildId]);
    assert.deepEqual(listed.limits, NOTE_LIMITS);
    assert.ok(listed.source && listed.as_of);
    assert.equal((await tcall('list_notes', { scope: 'player' })).data.build, undefined);
    assert.equal((await tcall('list_notes', { build: 'nope' })).code, CODES.NOT_FOUND);

    // Changing a copilot note needs nobody; a note the player wrote asks first (the gate reads confirmationFor).
    const mine = p.data.note.id;
    assert.equal(await a.toolbox.confirmationFor('update_note', { id: mine, text: 'x' }), null);
    assert.equal(await a.toolbox.confirmationFor('remove_note', { id: mine }), null);
    assert.equal(await a.toolbox.confirmationFor('add_note', { scope: 'player', text: 'x' }), null);
    assert.equal(await a.toolbox.confirmationFor('calc_stats', {}), null);
    const theirs = (await a.services.notes.add({ scope: 'player', text: 'Liga: Standard', origin: 'player' })).note.id;
    assert.equal(await a.toolbox.confirmationFor('update_note', { id: theirs, text: 'Liga: a da temporada' }), 'Alterar nota escrita pelo jogador (jogador): "Liga: Standard" → "Liga: a da temporada"');
    assert.equal(await a.toolbox.confirmationFor('remove_note', { id: theirs }), 'Apagar nota escrita pelo jogador (jogador): "Liga: Standard"');
    assert.equal(await a.toolbox.confirmationFor('remove_note', { id: 'n_missing000' }), null, 'a note that is gone is reported by the call itself');

    const up = await tcall('update_note', { id: mine, text: 'Prefere builds de arco' });
    assert.deepEqual([up.data.updated, up.data.note.text, up.data.previous.text, up.data.note.origin], [true, 'Prefere builds de arco', 'Prefere builds de arco; não gosta de minions', 'copilot']);
    const rm = await tcall('remove_note', { id: bn.data.note.id });
    assert.equal(rm.data.removed.text, 'Objetivo: chegar em mapas T15 antes de trocar o corpo');
    assert.equal((await tcall('remove_note', { id: bn.data.note.id })).code, CODES.NOT_FOUND);
    assert.equal((await tcall('update_note', { id: 'bad id', text: 'x' })).code, CODES.INVALID_ARGS);
    const tooLong = await tcall('add_note', { scope: 'player', text: 'x'.repeat(300) });
    assert.deepEqual([tooLong.ok, tooLong.code], [false, 'NOTE_TOO_LONG']);

    // The real register: once the build is removed, its notes leave the context and the tools.
    await tcall('add_note', { scope: 'build', text: 'Decidido: manter o martelo de duas mãos' });
    assert.match((await a.services.notes.contextBlock()).text, /martelo de duas mãos/);
    await a.engine.removeBuild(buildId);
    const block = (await a.services.notes.contextBlock()).text;
    assert.ok(!block.includes('martelo'), block);
    assert.equal((await tcall('list_notes', { build: buildId })).code, CODES.NOT_FOUND);
    assert.equal((await a.services.notes.overview()).orphans[0].build_id, buildId);

    // The other data folder never saw any of it (--data-dir / LODESTAR_COPILOT_DATA isolate the notes).
    assert.deepEqual((await b.toolbox.call('list_notes', {})).data.player.notes, []);
    assert.ok(!fs.existsSync(path.join(dirB, 'copilot', 'notes')));
    assert.equal(a.services.notes.dir, path.join(dirA, 'copilot', 'notes'));
    const viaEnv = createCopilot({ engineOptions: { worker: fakeWorker(), env: { LODESTAR_COPILOT_DATA: dirB }, discover: false } });
    assert.equal(viaEnv.services.notes.dir, path.join(dirB, 'copilot', 'notes'));
    await viaEnv.shutdown();
  } finally {
    await a.shutdown();
    await b.shutdown();
  }
});

// ---- campaign quest rewards across the PoB2 change of model (D36) -----------------------------------------------------
// Invented PoB2 folders: one of the old model (the Configuration tab counts the rewards) and one of the new model
// (quest nodes in the newest tree). The node names and the choice lines are made up; the fixed lines come from the
// module's own table of what the old Configuration tab counted by default.
const quest = require('../main/src/copilot/engine/quest-rewards.cjs');
const QUEST_LINE = (i) => quest.LEGACY_DEFAULTS[i][1];
function questPob(name, { version, model }) {
  const dir = path.join(TMP, name);
  fs.cpSync(FAKE_POB, dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<PoBVersion>\n\t<Version number="${version}" platform="win32"/>\n\t<Source part="default" url="https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/{branch}/"/>\n</PoBVersion>\n`);
  const tree = (nodes) => `return {\n\tnodes={\n${nodes}\n\t}\n}\n`;
  const plainNode = (id, nodeName, line) => `\t\t[${id}]={\n\t\t\tisFreeAllocate=true,\n\t\t\tisQuestReward=true,\n\t\t\tname="${nodeName}",\n\t\t\tskill=${id},\n\t\t\tstats={\n\t\t\t\t[1]="${line}"\n\t\t\t}\n\t\t},`;
  const choiceNode =
    '\t\t[900]={\n\t\t\tisFreeAllocate=true,\n\t\t\tisMultipleChoiceVariant=true,\n\t\t\tisQuestReward=true,\n\t\t\tname="Invented Choice",\n\t\t\toptions={\n' +
    '\t\t\t\t[1]={\n\t\t\t\t\teffectId=9001,\n\t\t\t\t\tname="Option A",\n\t\t\t\t\tstats={\n\t\t\t\t\t\t[1]="10% increased Invented Stat"\n\t\t\t\t\t}\n\t\t\t\t},\n' +
    '\t\t\t\t[2]={\n\t\t\t\t\teffectId=9002,\n\t\t\t\t\tname="Option B",\n\t\t\t\t\tstats={\n\t\t\t\t\t\t[1]="+1 to Invented Slot",\n\t\t\t\t\t\t[2]="20% increased Invented Duration"\n\t\t\t\t\t}\n\t\t\t\t}\n' +
    '\t\t\t},\n\t\t\tskill=900,\n\t\t\tstats={\n\t\t\t}\n\t\t},';
  const ordinary = '\t\t[5]={\n\t\t\tname="Ordinary",\n\t\t\tskill=5,\n\t\t\tstats={\n\t\t\t\t[1]="+5 to Invented Attribute"\n\t\t\t}\n\t\t},';
  fs.mkdirSync(path.join(dir, 'TreeData', '0_5'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'TreeData', '1_0'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'TreeData', '0_5', 'tree.lua'), tree(ordinary));
  if (model === 'config') {
    fs.writeFileSync(path.join(dir, 'Data', 'QuestRewards.lua'), 'return { }\n');
    fs.writeFileSync(path.join(dir, 'TreeData', '1_0', 'tree.lua'), tree(ordinary));
  } else {
    // Quest nodes for the first three fixed rewards, a choice node, and one reward the old model never had.
    const nodes = [ordinary, plainNode(101, 'Invented Wolf', QUEST_LINE(0)), plainNode(102, 'Invented Skull', QUEST_LINE(1)), plainNode(103, 'Invented Essence', QUEST_LINE(2)), choiceNode, plainNode(104, 'Invented Boon', '+7 to Invented Boon')];
    fs.writeFileSync(path.join(dir, 'TreeData', '1_0', 'tree.lua'), tree(nodes.join('\n')));
  }
  return dir;
}
const questBuild = ({ treeVersion, inputs = '', nodes = '5' }) => `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build level="80" className="Warrior" ascendClassName="None" targetVersion="0_1" mainSocketGroup="1">
	</Build>
	<Skills activeSkillSet="1"><SkillSet id="1"/></Skills>
	<Items activeItemSet="1"><ItemSet id="1"/></Items>
	<Tree activeSpec="1">
		<Spec title="Default" treeVersion="${treeVersion}" classId="1" ascendClassId="0" nodes="${nodes}" masteryEffects="">
			<Overrides/>
		</Spec>
	</Tree>
	<Config activeConfigSet="1">
		<ConfigSet id="1" title="Default">
			<Input name="enemyIsBoss" string="None"/>${inputs}
		</ConfigSet>
	</Config>
</PathOfBuilding2>
`;
const OLD_CHOICE =
  '\n\t\t\t<Input name="questAct 9Invented AreaInvented Quest" string="20% increased Invented Duration\n\t+1 to Invented Slot"/>' +
  '\n\t\t\t<Input name="questAct 9Invented AreaOther Quest" string="3% increased Invented Speed"/>';
const UNTICKED = `\n\t\t\t<Input name="${quest.LEGACY_DEFAULTS[2][0]}" boolean="false"/>`;

await test('quest rewards: which model a PoB2 folder has, by its files; a build is flagged only where its rewards do not count', () => {
  const newPob = questPob('pob-quest-new', { version: '0.27.0', model: 'nodes' });
  const oldPob = questPob('pob-quest-old', { version: '0.26.0', model: 'config' });
  const cNew = quest.questCatalog(newPob);
  const cOld = quest.questCatalog(oldPob);
  assert.equal(cNew.has_config, false);
  assert.deepEqual(cNew.quest_trees, ['1_0']);
  assert.deepEqual(cNew.trees['1_0'].map((n) => n.id), [101, 102, 103, 104, 900]);
  assert.deepEqual(cNew.trees['1_0'].find((n) => n.id === 900).options.map((o) => o.effect_id), [9001, 9002]);
  assert.equal(cOld.has_config, true);
  assert.deepEqual(cOld.quest_trees, []);
  assert.equal(quest.questCatalog(FAKE_POB), null, 'a folder without tree data says nothing');
  assert.equal(quest.questCatalog(newPob), cNew, 'read once while the files do not change');

  const oldTree = questBuild({ treeVersion: '0_5', inputs: OLD_CHOICE });
  const bare = questBuild({ treeVersion: '0_5' });
  const newTree = questBuild({ treeVersion: '1_0', inputs: OLD_CHOICE });
  const allocated = questBuild({ treeVersion: '1_0', nodes: '5,101' });
  // Old model: the Configuration tab counts them, nothing to say.
  for (const b of [oldTree, bare, newTree]) assert.equal(quest.assess(cOld, quest.buildFacts(b)), null);
  // New model: every build without a quest node is missing what the old Configuration tab counted.
  const a1 = quest.assess(cNew, quest.buildFacts(oldTree));
  assert.deepEqual([a1.code, a1.evidence, a1.mode, a1.tree_version, a1.legacy_inputs, a1.rewards], ['QUEST_REWARDS_NOT_ALLOCATED', 'legacy_config', 'custom_mods', '0_5', 2, 11]);
  const a2 = quest.assess(cNew, quest.buildFacts(bare));
  assert.deepEqual([a2.evidence, a2.mode, a2.rewards], ['old_tree', 'custom_mods', 9]);
  const a3 = quest.assess(cNew, quest.buildFacts(newTree));
  assert.deepEqual([a3.evidence, a3.mode], ['legacy_config', 'nodes']);
  assert.equal(quest.assess(cNew, quest.buildFacts(questBuild({ treeVersion: '1_0' }))).evidence, 'no_quest_nodes');
  assert.equal(quest.assess(cNew, quest.buildFacts(allocated)), null, 'a build with a quest node allocated is of the new model');
  assert.match(quest.warningLine(a1, '0.27.0'), /^QUEST_REWARDS_NOT_ALLOCATED: the build was saved before PoB2 0\.27\.0/);
  assert.match(quest.warningLine(a2, '0.27.0'), /passive tree 0_5/);
  assert.equal(quest.warningLine(null, '0.27.0'), null);
});

await test('quest rewards: the correction writes a modifier group (old tree) or the quest nodes with their choice (new tree), and nothing else', () => {
  const cNew = quest.questCatalog(questPob('pob-quest-fix', { version: '0.27.0', model: 'nodes' }));
  const cOld = quest.questCatalog(questPob('pob-quest-fix-old', { version: '0.26.0', model: 'config' }));

  // Tree from before the quest nodes: the lines the old Configuration tab applied, minus the one the file unticked.
  const oldTree = questBuild({ treeVersion: '0_5', inputs: OLD_CHOICE + UNTICKED });
  const fixedOld = quest.correct(oldTree, cNew);
  assert.equal(fixedOld.changed, true);
  assert.equal(fixedOld.plan.mode, 'custom_mods');
  assert.equal(fixedOld.plan.skipped.length, 1);
  const blockText = /<CustomModifierBlock title="Quest rewards \(Lodestar\)" enabled="true">([\s\S]*?)<\/CustomModifierBlock>/.exec(fixedOld.xml)[1];
  const lines = blockText.split('\n');
  assert.equal(lines.length, 8 + 2 + 1, '8 fixed rewards (one unticked), a two-line choice and a one-line choice');
  assert.ok(!lines.includes(QUEST_LINE(2)), 'the unticked reward is not written');
  assert.ok(lines.includes('+1 to Invented Slot') && lines.includes('3% increased Invented Speed'));
  assert.equal(fixedOld.xml.replace(/\t<CustomModifierBlock[\s\S]*?<\/CustomModifierBlock>\n\t\t/, ''), oldTree, 'the rest of the file is untouched');
  assert.equal(quest.assess(cNew, quest.buildFacts(fixedOld.xml)), null, 'corrected: no longer flagged');
  assert.equal(quest.correct(fixedOld.xml, cNew).changed, false, 'never written twice');
  // The corrected revision opened in a PoB2 of the old model counts the rewards twice, and says so.
  const twice = quest.assess(cOld, quest.buildFacts(fixedOld.xml));
  assert.equal(twice.code, 'QUEST_REWARDS_COUNTED_TWICE');
  assert.match(quest.warningLine(twice, '0.26.0'), /^QUEST_REWARDS_COUNTED_TWICE: /);

  // Tree with quest nodes: each reward goes to the node with the same lines; the choice picks its option.
  const newTree = questBuild({ treeVersion: '1_0', inputs: OLD_CHOICE });
  const fixedNew = quest.correct(newTree, cNew);
  assert.equal(fixedNew.plan.mode, 'nodes');
  assert.deepEqual(fixedNew.plan.rows.map((r) => r.node.id), [101, 102, 103, 900]);
  assert.deepEqual(fixedNew.plan.rows[3].node, { id: 900, name: 'Invented Choice', effect_id: 9002, option: 'Option B' });
  assert.equal(fixedNew.plan.unmatched.length, 6 + 1, 'six fixed rewards and one choice have no node in this invented tree');
  assert.deepEqual(fixedNew.plan.extra_nodes, [{ id: 104, name: 'Invented Boon', choice: false }], 'a reward the old model never had is left alone');
  assert.match(fixedNew.xml, /nodes="5,101,102,103,900"/);
  assert.match(fixedNew.xml, /<Overrides>\s*<VariantOverride nodeId="900" effectId="9002"\/>\s*<\/Overrides>/);
  assert.ok(!fixedNew.xml.includes('CustomModifierBlock'));
  assert.equal(quest.assess(cNew, quest.buildFacts(fixedNew.xml)), null);
  // A file older than configuration sets, with an empty <Config/>: the group still has where to go.
  const legacyFile = questBuild({ treeVersion: '0_5' }).replace(/<Config activeConfigSet="1">[\s\S]*<\/Config>/, '<Config/>');
  const fixedLegacy = quest.correct(legacyFile, cNew);
  assert.match(fixedLegacy.xml, /<Config>\s*<CustomModifierBlock title="Quest rewards \(Lodestar\)" enabled="true">[^<]+<\/CustomModifierBlock>\s*<\/Config>/);
  assert.equal(quest.assess(cNew, quest.buildFacts(fixedLegacy.xml)), null);
});

await test('quest rewards in the engine: warning with code and fields on every answer, said in the version notice, corrected only as a new revision', async () => {
  const newPob = questPob('pob-quest-eng', { version: '0.27.0', model: 'nodes' });
  const oldPob = questPob('pob-quest-eng-old', { version: '0.26.0', model: 'config' });
  const dir = fs.mkdtempSync(path.join(TMP, 'copilot-quest-'));
  let folder = oldPob;
  // The fake PoB2 answers 20 more life for a build file that carries the correction, as the real one would.
  const worker = fakeWorker();
  const request = worker.request.bind(worker);
  worker.request = async (method, params) => {
    const res = await request(method, params);
    const file = params?.session?.build_path;
    if (method === 'copilot_session' && res.ok && file && /Quest rewards \(Lodestar\)/.test(fs.readFileSync(file, 'utf8'))) res.data.metrics.Life += 20;
    return res;
  };
  const c = createCopilot({ dataDir: dir, pobPath: () => folder, engineOptions: { worker, discover: false } });
  const tcall = async (name, args = {}) => {
    const res = await c.toolbox.call(name, args);
    assert.ok(res.ok, `${name}: ${JSON.stringify(res)}`);
    return res.data;
  };
  try {
    const imp = await tcall('import_build', { input: questBuild({ treeVersion: '0_5', inputs: OLD_CHOICE }), name: 'Antiga' });
    assert.ok(!imp.warnings.some((w) => w.startsWith('QUEST_REWARDS')), 'the old PoB2 counts them: nothing to say');
    assert.equal((await tcall('calc_stats')).quest_rewards, undefined);
    assert.equal((await tcall('get_engine_status')).pob_change, null);
    const idle = await tcall('apply_quest_rewards');
    assert.deepEqual([idle.applicable, idle.status, idle.saved_build_changed], [false, 'OK', false]);

    // The PoB2 folder changes to a version of the new model (the managed copy updated, or the player's own did).
    folder = newPob;
    await c.engine.shutdown();
    const st = await tcall('get_engine_status');
    assert.deepEqual([st.pob_change.from, st.pob_change.to], ['0.26.0', '0.27.0']);
    assert.deepEqual(st.pob_change.quest_rewards, { code: 'QUEST_REWARDS_NOT_ALLOCATED', builds: 1, names: ['Antiga'] });
    for (const name of ['get_build_summary', 'calc_stats', 'get_defenses', 'validate_build', 'diagnose_build']) {
      const data = await tcall(name);
      assert.equal(data.warnings.filter((w) => w.startsWith('QUEST_REWARDS_NOT_ALLOCATED: ')).length, 1, name);
      assert.deepEqual([data.quest_rewards.code, data.quest_rewards.evidence, data.quest_rewards.pob_version], ['QUEST_REWARDS_NOT_ALLOCATED', 'legacy_config', '0.27.0'], name);
    }
    assert.equal((await tcall('validate_build')).issues.find((i) => i.code === 'QUEST_REWARDS_NOT_ALLOCATED').severity, 'warning');
    assert.equal((await tcall('diagnose_build')).problems.find((p) => p.code === 'QUEST_REWARDS_NOT_ALLOCATED').severity, 'high');

    // Measuring: before and after from the engine, nothing saved.
    const preview = await tcall('apply_quest_rewards');
    assert.deepEqual([preview.applicable, preview.mode, preview.saved_build_changed, preview.revision], [true, 'custom_mods', false, null]);
    assert.equal(preview.rewards.length, 11);
    const life = preview.deltas.find((d) => d.field === 'Life');
    assert.deepEqual([life.before, life.after], [2000, 2020]);
    assert.deepEqual(preview.hypotheses.map((h) => h.code), ['DEFAULTS_AS_OLD_POB', 'TREE_WITHOUT_QUEST_NODES']);
    assert.equal((await tcall('list_revisions')).revisions.length, 1);
    assert.equal(await c.toolbox.confirmationFor('apply_quest_rewards', {}), null, 'measuring asks nothing');
    assert.match(await c.toolbox.confirmationFor('apply_quest_rewards', { save: true }), /new revision/);

    // Saving: a new revision with its own reason; the one before it is kept as it was.
    const before = fs.readFileSync(c.engine.builds.xmlPath(imp.build.id, 'r1'), 'utf8');
    const saved = await tcall('apply_quest_rewards', { save: true });
    assert.deepEqual([saved.saved_build_changed, saved.revision, saved.previous_revision, saved.build.revision], [true, 'r2', 'r1', 'r2']);
    assert.ok(!saved.warnings.some((w) => w.startsWith('QUEST_REWARDS')) && saved.quest_rewards === undefined);
    const revs = (await tcall('list_revisions')).revisions;
    assert.deepEqual(revs.map((r) => [r.id, r.reason, r.parent]), [['r2', 'quest_rewards', 'r1'], ['r1', 'import', null]]);
    assert.equal(revs[0].extra.quest_rewards.mode, 'custom_mods');
    assert.equal(fs.readFileSync(c.engine.builds.xmlPath(imp.build.id, 'r1'), 'utf8'), before, 'r1 was not rewritten');
    const after = await tcall('calc_stats');
    assert.ok(!after.warnings.some((w) => w.startsWith('QUEST_REWARDS')) && after.quest_rewards === undefined);
    assert.equal(after.stats.defense.life, 2020);
    assert.equal((await tcall('get_engine_status')).pob_change.quest_rewards, undefined, 'no build left to mention');
    assert.equal((await tcall('apply_quest_rewards', { save: true })).applicable, false, 'nothing left to apply');
    // The revision before the correction still says why its numbers are lower.
    assert.equal((await tcall('calc_stats', { revision: 'r1' })).quest_rewards.code, 'QUEST_REWARDS_NOT_ALLOCATED');

    // Back in a PoB2 of the old model, the corrected revision counts the rewards twice, and says so.
    folder = oldPob;
    await c.engine.shutdown();
    const twice = await tcall('calc_stats');
    assert.equal(twice.quest_rewards.code, 'QUEST_REWARDS_COUNTED_TWICE');
    assert.equal(twice.warnings.filter((w) => w.startsWith('QUEST_REWARDS_COUNTED_TWICE: ')).length, 1);
    assert.equal((await tcall('calc_stats', { revision: 'r1' })).quest_rewards, undefined);
  } finally {
    await c.shutdown();
  }
});

await test('Full DPS (D35): marks travel with the revision, the picture says which groups count and why, sum_of only for a sum', () => {
  const fullDps = require('../main/src/copilot/engine/full-dps.cjs');
  // Marks: only well-formed ones are read; a revision without them (imported, or from before the rule) has none.
  assert.deepEqual(fullDps.marksOf({ extra: { full_dps: { marks: [{ ordinal: 1, lodestar: true, skill: 'SparkPlayer' }, { ordinal: 0 }, null, 'x'] } } }), [{ ordinal: 1, lodestar: true, skill: 'SparkPlayer' }]);
  assert.deepEqual(fullDps.marksOf({ extra: {} }), []);
  assert.deepEqual(fullDps.marksOf(null), []);
  assert.equal(fullDps.withMarks(undefined, []), undefined, 'no marks: extra stays as it was');
  assert.deepEqual(fullDps.withMarks({ quest_rewards: { mode: 'x' } }, [{ ordinal: 2, explicit: true }]), { quest_rewards: { mode: 'x' }, full_dps: { marks: [{ ordinal: 2, explicit: true }] } });

  // The picture: PoB2's rows reshaped, nothing computed here.
  assert.equal(fullDps.picture(null), null);
  assert.equal(fullDps.picture({ error: 'COPILOT_LUA_ERROR' }), null, 'a bridge failure leaves the picture out');
  const pic = fullDps.picture({
    groups: [
      { group: 1, skill: 'Spark', main: true, enabled: true, included: true, reason: 'main', origin: 'lodestar', gems: ['Spark', 'Arcane Surge'] },
      { group: 2, skill: 'Archmage', main: false, enabled: true, included: true, reason: 'explicit', origin: 'lodestar', explicit: true, deals_damage: false, damage_reason: 'NO_DAMAGE_SKILL', gems: ['Archmage'] },
      { group: 3, skill: 'Arc', main: false, enabled: true, included: false, reason: 'not_main', origin: 'lodestar', gems: ['Arc'] },
      { group: 4, skill: 'Explode', label: 'On Kill Monster Explosion', main: false, enabled: true, included: false, reason: 'item', origin: 'item', source: 'Explode', gems: ['On Kill Monster Explosion'] },
      { group: 5, skill: 'Odd', main: false, enabled: false, included: true, reason: 'weird' },
    ],
    entries: [{ name: 'Spark', dps: 58.8612, count: 1 }],
  });
  assert.deepEqual(pic.counted, [1, 2], 'a disabled group does not count, even when marked');
  assert.deepEqual(pic.entries, [{ name: 'Spark', dps: 58.9, count: 1 }]);
  assert.equal(pic.groups[3].granted_by, 'Explode');
  assert.equal(pic.groups[4].reason, 'imported', 'an unknown reason is shown as the player marked it');
  assert.equal(JSON.stringify(pic).includes('"gems"'), false, 'the Full DPS rows carry no gem list');
  const warns = fullDps.warnings(pic);
  assert.equal(warns.length, 1);
  assert.match(warns[0], /^FULL_DPS_NO_DAMAGE: skill group 2 \('Archmage'\) .*NO_DAMAGE_SKILL/);

  // sum_of: only when the primary number is the Full DPS of two or more skills.
  const raw = { FullDPS: 151.31, CombinedDPS: 58.86 };
  assert.deepEqual(metrics.primaryMetric({ full_dps_skills: ['Arc', 'Spark'] }, raw).sum_of, ['Arc', 'Spark']);
  assert.equal(metrics.primaryMetric({ full_dps_skills: ['Spark'] }, raw).sum_of, undefined);
  assert.equal(metrics.primaryMetric({ full_dps_skills: ['Arc', 'Spark'] }, { CombinedDPS: 58.86 }).sum_of, undefined, 'not the Full DPS: no sum');
});

await test('Skill groups (D35 item e): one numbering, PoB2\'s; the file groups PoB2 does not calculate are rows with loaded false and are refused', () => {
  const skillGroups = require('../main/src/copilot/engine/skill-groups.cjs');
  const fullDps = require('../main/src/copilot/engine/full-dps.cjs');
  // References: a group number, or file:N for a group of the build file.
  assert.deepEqual(skillGroups.parseRef(3), { index: 3 });
  assert.deepEqual(skillGroups.parseRef('file:17'), { file_position: 17 });
  for (const bad of [0, -1, 2.5, '3', 'file:0', 'file:x', 'group 3', null, undefined, {}]) assert.equal(skillGroups.parseRef(bad), null, `not a reference: ${JSON.stringify(bad)}`);

  // The bridge failed: no list, and never a list numbered from the file instead.
  assert.equal(skillGroups.picture(null), null);
  assert.equal(skillGroups.picture({ error: 'COPILOT_LUA_ERROR' }), null);
  assert.equal(skillGroups.rows(null, null), null);
  assert.match(skillGroups.warnings(null)[0], /^SKILL_GROUPS_UNAVAILABLE: /);

  // A Deadeye-like build: PoB2 folded the tree's Called Shots into the player's group 1, added a default attack and
  // dropped an item's group whose item is gone.
  const gem = (name, support = false) => ({ name, support, level: 20, quality: 0, enabled: true });
  const raw = {
    main: 2,
    file_checked: true,
    groups: [
      { group: 1, label: '', enabled: true, source: 'Tree:59913', file_position: 2, gems: [gem('Called Shots'), gem("Sniper's Mark", true)] },
      { group: 2, label: ' - Main - ', enabled: true, main: true, file_position: 3, gems: [gem('Lightning Spear'), gem('Lightning Infusion', true)] },
      { group: 3, label: '', enabled: true, source: 'Default Attack', gems: [gem('Spear Stab')] },
    ],
    unloaded: [
      { file_position: 4, reason: 'MERGED', merged_into: 1, label: '', enabled: true, source: 'Tree:59913', gems: [gem('Called Shots')] },
      { file_position: 1, reason: 'SOURCE_GONE', label: '', enabled: true, source: 'Item:9:Pain Edge', gems: [gem('Spear Throw')] },
      { file_position: 5, reason: 'weird', gems: [gem('Ghost Dance')] },
      { file_position: 0, reason: 'DROPPED' },
    ],
  };
  const pic = skillGroups.picture(raw);
  assert.equal(pic.main, 2);
  assert.deepEqual(pic.groups.map((g) => [g.index, g.label, g.source, g.file_position]), [[1, null, 'Tree:59913', 2], [2, 'Main', null, 3], [3, null, 'Default Attack', null]]);
  assert.deepEqual(pic.unloaded.map((u) => [u.file_position, u.reason, u.merged_into]), [[4, 'MERGED', 1], [1, 'SOURCE_GONE', null], [5, 'DROPPED', null]], 'an unknown reason reads DROPPED; a position that is not one is left out');
  assert.deepEqual(skillGroups.warnings(pic), [], 'the groups PoB2 does not calculate are fields, not warnings');
  assert.match(skillGroups.warnings({ ...pic, file_checked: false })[0], /^FILE_GROUPS_NOT_CHECKED: /);

  const fd = fullDps.picture({ groups: [{ group: 1, skill: 'Called Shots', enabled: true, included: false, reason: 'item', origin: 'item', source: 'Tree:59913' }, { group: 2, skill: 'Lightning Spear', main: true, enabled: true, included: true, reason: 'imported' }] });
  const list = skillGroups.rows(pic, fd);
  assert.deepEqual(list.map((r) => r.index), [1, 2, 3, 'file:4', 'file:1', 'file:5'], 'PoB2\'s groups in its order, then the file groups it does not calculate');
  assert.deepEqual(list.map((r) => r.loaded), [true, true, true, false, false, false]);
  assert.deepEqual(list.filter((r) => r.main).map((r) => r.index), [2], 'main is PoB2\'s main group, by the same number');
  assert.deepEqual(list[1].full_dps, { included: true, reason: 'imported' }, 'Full DPS by the same number');
  assert.equal(list[2].full_dps, null);
  assert.equal(list[0].granted_by, 'Tree:59913', 'the origin of a granted group, as before');
  assert.deepEqual(list[3].not_loaded, { reason: 'MERGED', merged_into: 1 });
  assert.deepEqual(list[4].not_loaded, { reason: 'SOURCE_GONE' });
  assert.equal(list[4].granted_by, 'Item:9:Pain Edge');
  assert.equal(list[3].full_dps, null);
  assert.equal(list[3].file_position, 4);
  assert.deepEqual(list[1].gems.map((g) => [g.gem_index, g.name, g.support]), [[1, 'Lightning Spear', false], [2, 'Lightning Infusion', true]]);
  const brief = skillGroups.rows(pic, fd, { brief: true });
  assert.deepEqual([brief[1].skills, brief[1].supports], [['Lightning Spear'], ['Lightning Infusion']]);
  assert.equal(brief[1].gems, undefined);

  // Refusals: a group number goes through; file:N never reaches another group.
  assert.equal(skillGroups.refusal(2, pic), null);
  const merged = skillGroups.refusal('file:4', pic);
  assert.equal(merged.reason, 'GROUP_NOT_LOADED');
  assert.deepEqual(merged.not_loaded, { reason: 'MERGED', merged_into: 1 });
  assert.match(merged.message, /^GROUP_NOT_LOADED: skill group file:4 \('Called Shots', granted by Tree:59913\) .*folded it into group 1/);
  assert.match(skillGroups.refusal('file:1', pic).message, /SOURCE_GONE/);
  assert.match(skillGroups.refusal('file:5', pic).message, /DROPPED/);
  assert.deepEqual(skillGroups.refusal('file:3', pic), { reason: 'GROUP_REF_LOADED', group: 'file:3', use: 2, message: 'skill group file:3 is calculated by PoB2 as group 2: use 2.' });
  assert.equal(skillGroups.refusal('file:99', pic).reason, 'INVALID_GROUP');
  assert.equal(skillGroups.refusal('Lightning Spear', pic).reason, 'INVALID_GROUP');
  assert.equal(skillGroups.refusal('file:4', null).reason, 'INVALID_GROUP', 'without the list a file reference is not guessed');
});

await test('The same skill group in two revisions (D35, PR #31): by identity, gems and order, never by position; ambiguous groups are not paired', () => {
  const groupMatch = require('../main/src/copilot/engine/group-match.cjs');
  const gem = (name, support = true, extra = {}) => ({ name, support, level: 20, quality: 0, enabled: true, ...extra });
  const grp = (index, skill, supports = [], extra = {}) => ({ index, label: '', enabled: true, source: null, slot: null, ...extra, gems: [gem(skill, false), ...supports.map((s) => gem(s))] });
  const a =[grp(1, 'Lightning Spear', ['Fork']), grp(2, 'Herald of Ice', ['Embitter']), grp(3, 'Herald of Ash', ['Acrimony']), grp(4, 'Trinity', [], { source: 'Item:19:Dread Rosary', slot: 'Amulet' })];

  // A group out of the middle: one removal, the next groups only renumbered.
  const b = [a[0], { ...a[2], index: 2 }, { ...a[3], index: 3 }];
  assert.deepEqual(groupMatch.matchGroups(a, b), { pairs: [{ a: 1, b: 1 }, { a: 3, b: 2 }, { a: 4, b: 3 }], removed: [2], added: [], ambiguous: [] });
  const out = groupMatch.diffGroups({ groups: a, main: 1 }, { groups: b, main: 1 });
  assert.deepEqual(out.gems.map((r) => [r.change, r.group, r.group_a, r.group_b, r.skill]), [['removed', 2, 2, null, 'Herald of Ice']]);
  assert.deepEqual(out.gems[0].removed, ['Herald of Ice', 'Embitter']);
  assert.deepEqual(out.renumbered, [{ group_a: 3, group_b: 2, skill: 'Herald of Ash' }, { group_a: 4, group_b: 3, skill: 'Trinity' }], 'a new number is a field, not a change');
  // The same pair the other way: one group added.
  const back = groupMatch.diffGroups({ groups: b, main: 1 }, { groups: a, main: 1 });
  assert.deepEqual(back.gems.map((r) => [r.change, r.group, r.group_a, r.group_b]), [['added', 2, null, 2]]);

  // A changed group: gems added and removed, level, quality and on/off of a gem, the group off, main and Full DPS.
  const c = [grp(1, 'Lightning Spear', ['Fork']), grp(2, 'Herald of Ice', ['Embitter']), { ...grp(3, 'Herald of Ash', ['Fire Mastery']), enabled: false, gems: [gem('Herald of Ash', false, { level: 21, quality: 20 }), gem('Fire Mastery')] }, grp(4, 'Trinity', [], { source: 'Item:19:Dread Rosary', slot: 'Amulet' })];
  const fd = (included) => ({ groups: included.map((x, i) => ({ group: i + 1, included: x })) });
  const changed = groupMatch.diffGroups({ groups: a, main: 1, full_dps: fd([true, false, false, false]) }, { groups: c, main: 3, full_dps: fd([true, false, true, false]) });
  assert.deepEqual(changed.gems.map((r) => [r.change, r.group]), [['changed', 1], ['changed', 3]]);
  assert.deepEqual(changed.gems[0].main, { before: true, after: false });
  const ash = changed.gems[1];
  assert.deepEqual([ash.added, ash.removed], [['Fire Mastery'], ['Acrimony']]);
  assert.deepEqual(ash.gems_changed, [{ name: 'Herald of Ash', level: { before: 20, after: 21 }, quality: { before: 0, after: 20 } }]);
  assert.deepEqual([ash.enabled, ash.main, ash.full_dps], [{ before: true, after: false }, { before: false, after: true }, { before: false, after: true }]);
  assert.deepEqual(changed.renumbered, []);
  assert.deepEqual(groupMatch.diffGroups({ groups: a, main: 1 }, { groups: a.map((g) => ({ ...g })), main: 1 }).gems, [], 'the same groups: nothing');

  // Two groups of one skill: the gems in common decide, then the order; a granted group is never the player's.
  const two = [grp(1, 'Herald of Ash', ['Swift Affliction II', 'Magnified Area II', 'Fire Mastery', 'Acrimony']), grp(2, 'Trinity', ['Lightning Mastery']), grp(3, 'Herald of Ash', ['Magnified Area II']), grp(4, 'Trinity', [], { source: 'Item:19:Dread Rosary', slot: 'Amulet' })];
  const lostFirst = [{ ...two[1], index: 1 }, { ...two[2], index: 2 }, { ...two[3], index: 3 }];
  assert.deepEqual(groupMatch.matchGroups(two, lostFirst), { pairs: [{ a: 2, b: 1 }, { a: 3, b: 2 }, { a: 4, b: 3 }], removed: [1], added: [], ambiguous: [] }, 'the Herald that left is the one whose gems are gone');
  const lostTrinity = [two[0], { ...two[2], index: 2 }, { ...two[3], index: 3 }];
  assert.deepEqual(groupMatch.matchGroups(two, lostTrinity).removed, [2], "the player's Trinity left, the amulet's stays");
  assert.deepEqual(groupMatch.matchGroups(two, two).pairs.map((p) => [p.a, p.b]), [[1, 1], [2, 2], [3, 3], [4, 4]]);

  // Identical twins: as many on both sides pair in order; one of two gone cannot be told apart, so none is paired.
  const twins = [grp(1, 'Herald of Ash', ['Acrimony']), grp(2, 'Herald of Ash', ['Acrimony'])];
  assert.deepEqual(groupMatch.matchGroups(twins, twins.map((g) => ({ ...g }))).pairs, [{ a: 1, b: 1 }, { a: 2, b: 2 }]);
  const one = groupMatch.matchGroups(twins, [twins[0]]);
  assert.deepEqual(one, { pairs: [], removed: [], added: [], ambiguous: [{ skill: 'Herald of Ash', granted_by: null, a: [1, 2], b: [1] }] });
  const shown = groupMatch.diffGroups({ groups: twins }, { groups: [twins[0]] });
  assert.deepEqual(shown.gems.map((r) => [r.change, r.group, r.ambiguous]), [['removed', 1, true], ['added', 1, true], ['removed', 2, true]], 'ambiguous: removed and added, never a guess');
  // A level apart is enough to tell them apart.
  const leveled = [twins[0], { ...twins[1], gems: [gem('Herald of Ash', false, { level: 19 }), gem('Acrimony')] }];
  assert.deepEqual(groupMatch.matchGroups(leveled, [{ ...leveled[1], index: 1 }]), { pairs: [{ a: 2, b: 1 }], removed: [1], added: [], ambiguous: [] });

  // A granted group is identified by source, slot and skill, as PoB2 identifies it.
  const swap = [grp(1, 'Spear Throw', ['Deliberation'], { source: 'Item:9:Pain Edge', slot: 'Weapon 1 Swap' })];
  assert.deepEqual(groupMatch.matchGroups(swap, [{ ...swap[0], source: 'Item:22:Other Spear' }]), { pairs: [], removed: [1], added: [1], ambiguous: [] });
  assert.deepEqual(groupMatch.matchGroups(swap, [{ ...swap[0], slot: 'Weapon 1' }]).pairs, []);
  assert.deepEqual(groupMatch.matchGroups([], swap).added, [1]);
});

await test('The same gem in the same group (D35, gem_index): by name, fields and order, never by position; a recorded change finds its gem on the target or is refused', async () => {
  const groupMatch = require('../main/src/copilot/engine/group-match.cjs');
  const { createLab } = require('../main/src/copilot/lab/lab.cjs');
  const gem = (name, support = true, extra = {}) => ({ name, support, level: 20, quality: 0, enabled: true, ...extra });
  const list = (...names) => names.map((n, i) => gem(n, i > 0));

  // ---- the rule (matchGems), positions 0-based ----
  const a = list('Herald of Ash', 'Swift Affliction II', 'Magnified Area II', 'Fire Mastery', 'Acrimony');
  // A gem out before the others: they are the same gems, one position down.
  assert.deepEqual(groupMatch.matchGems(a, list('Herald of Ash', 'Magnified Area II', 'Fire Mastery', 'Acrimony')), { pairs: [[0, 0], [2, 1], [3, 2], [4, 3]], removed: [1], added: [], ambiguous: [] });
  // A support swapped: the old one is gone, the new one is another gem, even at the same position.
  assert.deepEqual(groupMatch.matchGems(a, list('Herald of Ash', 'Swift Affliction II', 'Elemental Focus', 'Fire Mastery', 'Acrimony')), { pairs: [[0, 0], [1, 1], [3, 3], [4, 4]], removed: [2], added: [2], ambiguous: [] });
  assert.deepEqual(groupMatch.matchGems(a, a.map((x) => ({ ...x, name: x.name.toUpperCase() }))).pairs.length, 5, 'names compare without case');
  // The same name twice: as many on both sides pair in order; one of two gone cannot be told apart.
  const twins = list('Herald of Ash', 'Fire Mastery', 'Acrimony', 'Fire Mastery');
  assert.deepEqual(groupMatch.matchGems(twins, list('Herald of Ash', 'Acrimony', 'Fire Mastery', 'Fire Mastery')).pairs, [[0, 0], [1, 2], [2, 1], [3, 3]]);
  assert.deepEqual(groupMatch.matchGems(twins, list('Herald of Ash', 'Acrimony', 'Fire Mastery')), { pairs: [[0, 0], [2, 1]], removed: [], added: [], ambiguous: [{ name: 'Fire Mastery', a: [1, 3], b: [2] }] });
  // A field apart is enough to tell them apart: the level, or a skill and a support of one name.
  const leveled = [gem('Herald of Ash', false), gem('Fire Mastery', true, { level: 5 }), gem('Fire Mastery')];
  assert.deepEqual(groupMatch.matchGems(leveled, [gem('Herald of Ash', false), gem('Fire Mastery')]), { pairs: [[0, 0], [2, 1]], removed: [1], added: [], ambiguous: [] });
  const unleash = [gem('Unleash', false), gem('Unleash', true)];
  assert.deepEqual(groupMatch.matchGems(unleash, [gem('Unleash', true)]), { pairs: [[1, 0]], removed: [0], added: [], ambiguous: [] });
  // The same object in both lists is the same gem, whatever else has its name.
  const made = { name: 'Fire Mastery', level: null, quality: null, enabled: true, made: true };
  assert.deepEqual(groupMatch.matchGems([gem('Herald of Ash', false), made], [gem('Herald of Ash', false), gem('Fire Mastery'), made]), { pairs: [[0, 0], [1, 2]], removed: [], added: [1], ambiguous: [] });
  assert.deepEqual(groupMatch.matchGems([], a).added, [0, 1, 2, 3, 4]);

  // ---- recorded changes applied on another revision (lab.resolveRecordedOps), over invented skill group pictures ----
  const grp = (index, ...names) => ({ index, label: '', enabled: true, source: null, slot: null, gems: list(...names).map((x, i) => ({ ...x, gem_index: i + 1 })) });
  const pics = {
    // The branch's base and its two revisions; r1 has the gems of the base, the others what the branch made of them.
    r1: [grp(1, 'Lightning Spear', 'Fork'), grp(2, 'Herald of Ash', 'Swift Affliction II', 'Magnified Area II', 'Fire Mastery', 'Acrimony')],
    r2: [grp(1, 'Lightning Spear', 'Fork'), grp(2, 'Herald of Ash', 'Swift Affliction II', 'Magnified Area II', 'Fire Mastery', 'Acrimony', 'Elemental Focus')],
    // Targets: a gem out before position 3, the support at 3 swapped, the group one number down, a twin of Fire Mastery.
    lost: [grp(1, 'Lightning Spear', 'Fork'), grp(2, 'Herald of Ash', 'Magnified Area II', 'Fire Mastery', 'Acrimony')],
    swapped: [grp(1, 'Lightning Spear', 'Fork'), grp(2, 'Herald of Ash', 'Swift Affliction II', 'Elemental Focus', 'Fire Mastery', 'Acrimony')],
    moved: [grp(1, 'Herald of Ash', 'Acrimony', 'Magnified Area II')],
    twin: [grp(1, 'Lightning Spear', 'Fork'), grp(2, 'Herald of Ash', 'Fire Mastery', 'Swift Affliction II', 'Magnified Area II', 'Fire Mastery', 'Acrimony')],
  };
  const asked = [];
  const lab = createLab({
    engine: { helpers: { metrics: {} }, snapshot: async (_build, { revision }) => (asked.push(revision), { skill_groups: pics[revision] ? { groups: pics[revision] } : null }) },
    store: {},
  });
  const resolve = (steps, target) => lab.resolveRecordedOps({ build: 'b', steps, target });
  const step = (ops, parent = 'r1', revision = 'rx') => [{ revision, parent, ops }];

  // The target is the revision the changes were recorded on: sent as they are, nothing read.
  const same = await resolve(step([{ op: 'remove_gem', group: 2, gem_index: 3 }]), 'r1');
  assert.deepEqual([same.ops, same.unresolved, same.moved_gems, asked], [[{ op: 'remove_gem', group: 2, gem_index: 3 }], [], [], []]);

  // Removed and swapped at position 3 ('Magnified Area II'), on a target where that gem sits at 2.
  const rm = await resolve(step([{ op: 'remove_gem', group: 2, gem_index: 3 }]), 'lost');
  assert.deepEqual(rm.ops, [{ op: 'remove_gem', group: 2, gem_index: 2 }]);
  assert.deepEqual(rm.moved_gems, [{ index: 1, revision: 'rx', op: 'remove_gem', group: 2, gem: 'Magnified Area II', gem_index_recorded: 3, gem_index: 2 }]);
  assert.deepEqual([rm.unresolved, rm.moved], [[], []]);
  const set = await resolve(step([{ op: 'set_gem', group: 2, gem_index: 3, gem: 'Elemental Focus' }]), 'lost');
  assert.deepEqual(set.ops, [{ op: 'set_gem', group: 2, gem_index: 2, gem: 'Elemental Focus' }]);
  // A gem added (no gem_index) has no position to find; a change that names no group is not touched.
  const add = await resolve(step([{ op: 'set_gem', group: 2, gem: 'Elemental Focus' }, { op: 'set_level', level: 90 }]), 'lost');
  assert.deepEqual([add.ops, add.moved_gems], [[{ op: 'set_gem', group: 2, gem: 'Elemental Focus' }, { op: 'set_level', level: 90 }], []]);

  // The group under another number and the gem at another position: both are converted.
  const both = await resolve(step([{ op: 'remove_gem', group: 2, gem_index: 5 }]), 'moved');
  assert.deepEqual(both.ops, [{ op: 'remove_gem', group: 1, gem_index: 2 }]);
  assert.deepEqual(both.moved, [{ index: 1, revision: 'rx', op: 'remove_gem', group_recorded: 2, group: 1 }]);
  assert.deepEqual(both.moved_gems.map((c) => [c.group, c.gem, c.gem_index_recorded, c.gem_index]), [[1, 'Acrimony', 5, 2]]);

  // Positions follow the earlier changes of the same list, on both sides: after the first removal the next change's
  // position 3 is 'Fire Mastery', which sits at 2 on the target by then.
  const two = await resolve(step([{ op: 'remove_gem', group: 2, gem_index: 3 }, { op: 'remove_gem', group: 2, gem_index: 3 }]), 'lost');
  assert.deepEqual(two.ops, [{ op: 'remove_gem', group: 2, gem_index: 2 }, { op: 'remove_gem', group: 2, gem_index: 2 }]);
  assert.deepEqual(two.moved_gems.map((c) => [c.index, c.gem]), [[1, 'Magnified Area II'], [2, 'Fire Mastery']]);
  // A gem put by a change and changed by a later one of the same list is the one it put, even with a twin of its name
  // already on the target.
  const put = await resolve(step([{ op: 'set_gem', group: 2, gem: 'Fire Mastery' }, { op: 'set_gem', group: 2, gem_index: 6, gem: 'Deliberation' }]), 'lost');
  assert.deepEqual(put.ops, [{ op: 'set_gem', group: 2, gem: 'Fire Mastery' }, { op: 'set_gem', group: 2, gem_index: 5, gem: 'Deliberation' }]);
  assert.deepEqual(put.unresolved, []);
  // ... and across two revisions of the branch, where the second one's parent is the first as PoB2 saved it.
  const chain = await resolve([{ revision: 'r2', parent: 'r1', ops: [{ op: 'set_gem', group: 2, gem: 'Elemental Focus' }] }, { revision: 'r3', parent: 'r2', ops: [{ op: 'set_gem', group: 2, gem_index: 6, gem: 'Deliberation' }] }], 'swapped');
  assert.deepEqual(chain.ops, [{ op: 'set_gem', group: 2, gem: 'Elemental Focus' }, { op: 'set_gem', group: 2, gem_index: 6, gem: 'Deliberation' }], "the target's own Elemental Focus (position 3) is not the one the branch added");
  assert.deepEqual([chain.unresolved, chain.revisions], [[], ['r2', 'r3']]);
  // A group made by a change, and one of its gems changed later in the same list.
  const group = await resolve(step([{ op: 'add_group', gems: [{ gem: 'Spark' }, { gem: 'Fork' }, { gem: 'Acrimony' }] }, { op: 'remove_gem', group: 3, gem_index: 2 }, { op: 'set_gem', group: 3, gem_index: 2, gem: 'Fork' }]), 'moved');
  assert.deepEqual(group.ops.slice(1), [{ op: 'remove_gem', group: 2, gem_index: 2 }, { op: 'set_gem', group: 2, gem_index: 2, gem: 'Fork' }]);
  assert.deepEqual(group.unresolved, []);

  // The gem is not in the target's group (swapped there): refused, with the fields; the others still resolve.
  const gone = await resolve(step([{ op: 'set_level', level: 90 }, { op: 'remove_gem', group: 2, gem_index: 3 }, { op: 'remove_gem', group: 2, gem_index: 3 }]), 'swapped');
  assert.deepEqual(gone.unresolved.map(({ detail, ...u }) => u), [{ index: 2, type: 'remove_gem', group: 2, revision: 'rx', reason: 'GEM_NOT_IN_TARGET', skill: 'Herald of Ash', granted_by: null, gem: 'Magnified Area II', gem_index: 3, target_group: 2 }]);
  assert.match(gone.unresolved[0].detail, /^gem 3 \('Magnified Area II'\) of group 2 of rx \('Herald of Ash'\) is not in that group of the target revision \(group 2\)/);
  assert.deepEqual([gone.ops, gone.positions], [[{ op: 'set_level', level: 90 }, { op: 'remove_gem', group: 2, gem_index: 4 }], [1, 3]], 'the source list is followed past the refused change: the third change names Fire Mastery');
  // Two of one name on the target for one here: not told apart, with the positions it could be.
  const amb = await resolve(step([{ op: 'remove_gem', group: 2, gem_index: 4 }]), 'twin');
  assert.deepEqual(amb.unresolved.map((u) => [u.reason, u.gem, u.gem_index, u.candidates, u.target_group]), [['GEM_AMBIGUOUS', 'Fire Mastery', 4, [2, 5], 2]]);
  assert.deepEqual(amb.ops, []);
  // A position the source's group never had.
  const bad = await resolve(step([{ op: 'remove_gem', group: 2, gem_index: 9 }]), 'lost');
  assert.deepEqual(bad.unresolved.map((u) => [u.reason, u.gem, u.gem_index]), [['INVALID_GEM_INDEX', null, 9]]);
});

await test('The version graph names the gem a recorded change took out or swapped, read from the revision it was recorded on (D35, seen in PR #33)', async () => {
  const { createLab } = require('../main/src/copilot/lab/lab.cjs');
  const gem = (name, support = true) => ({ name, support, level: 20, quality: 0, enabled: true });
  const grp = (index, ...names) => ({ index, label: '', enabled: true, source: null, slot: null, gems: names.map((n, i) => gem(n, i > 0)) });
  const ash = ['Herald of Ash', 'Swift Affliction II', 'Magnified Area II', 'Fire Mastery', 'Acrimony'];
  // PoB2's groups (engine.snapshot) and the files PoB2 wrote (engine.xmlFacts), by revision. r1 is an import: its
  // file numbers the groups otherwise, so only PoB2's list counts. r2 was written by the lab after its changes.
  const pob = { r1: [grp(1, 'Lightning Spear', 'Fork'), grp(2, ...ash)], r2: [grp(1, 'Lightning Spear', 'Fork'), grp(2, ...ash, 'Elemental Focus')] };
  const files = {
    r1: [grp(1, 'Spear Throw'), grp(2, 'Lightning Spear', 'Fork'), grp(3, ...ash)],
    r2: [grp(1, 'Lightning Spear', 'Fork'), grp(2, ...ash, 'Elemental Focus')],
    // A lab revision whose file names a gem only by its skill id (a skill an item grants): PoB2 names it.
    r5: [grp(1, 'Lightning Spear', 'Fork'), { ...grp(2, ...ash), gems: [gem('', false), ...ash.slice(1).map((n) => gem(n))] }],
  };
  pob.r5 = [grp(1, 'Lightning Spear', 'Fork'), grp(2, 'Thorns', ...ash.slice(1))];
  const revisions = [
    { id: 'r1', reason: 'import', parent: null, branch: 'main', sha256: 's1' },
    { id: 'r2', reason: 'lab', parent: 'r1', branch: 'a', sha256: 's2', changes: [{ op: 'set_gem', group: 2, gem: 'Elemental Focus' }] },
    // On the import: out and swapped by position, two in one list (the second names the list as the first left it).
    { id: 'r3', reason: 'lab', parent: 'r1', branch: 'b', sha256: 's3', changes: [{ op: 'remove_gem', group: 2, gem_index: 3 }, { op: 'set_gem', group: 2, gem_index: 3, gem: 'Deliberation' }] },
    // On a lab revision: a group out moves the next one down; a group made, then one of its gems swapped; the main skill.
    { id: 'r4', reason: 'lab', parent: 'r2', branch: 'a', sha256: 's4', changes: [{ op: 'remove_group', group: 1 }, { op: 'remove_gem', group: 1, gem_index: 6 }, { op: 'add_group', gems: [{ gem: 'Spark' }, { gem: 'Fork' }] }, { op: 'set_gem', group: 2, gem_index: 2, gem: 'Arcane Surge' }, { op: 'set_main_skill', group: 2 }] },
    { id: 'r5', reason: 'lab', parent: 'r2', branch: 'c', sha256: 's5', changes: [{ op: 'set_level', level: 90 }] },
    { id: 'r6', reason: 'lab', parent: 'r5', branch: 'c', sha256: 's6', changes: [{ op: 'remove_gem', group: 2, gem_index: 1 }] },
    // Names that cannot be read: a position past the group's end, a group the revision does not have.
    { id: 'r7', reason: 'lab', parent: 'r2', branch: 'd', sha256: 's7', changes: [{ op: 'remove_gem', group: 2, gem_index: 9 }, { op: 'set_gem', group: 7, gem_index: 1, gem: 'Fork' }, { op: 'set_level', level: 91 }] },
    // Only changes that name no group: nothing is read.
    { id: 'r8', reason: 'lab', parent: 'r7', branch: 'd', sha256: 's8', changes: [{ op: 'set_level', level: 92 }, { op: 'allocate', node: 7, name: 'Precision' }] },
  ];
  const kept = JSON.parse(JSON.stringify(revisions));
  const asked = [];
  let pobDown = false;
  const engine = {
    helpers: { metrics: {} },
    listBranches: () => ({ build: { id: 'b', name: 'B', current_revision: 'r1' }, current: 'main', branches: [], revisions }),
    xmlFacts: (_build, { revision }) => (asked.push(`file:${revision}`), { skillSets: [{ id: 1, active: true, groups: files[revision] || [] }] }),
    snapshot: async (_build, { revision }) => {
      asked.push(`pob:${revision}`);
      if (pobDown) throw new Error('PoB2 is not configured');
      return { skill_groups: { groups: pob[revision] } };
    },
  };
  const lab = createLab({ engine, store: {} });
  const g = await lab.versionGraph('b');
  const of = (id) => g.revisions.find((r) => r.id === id);
  assert.deepEqual(of('r2').change_list, ['+ Elemental Focus (group 2, Herald of Ash)']);
  assert.deepEqual(of('r3').change_list, ['- Magnified Area II (group 2, Herald of Ash)', 'Fire Mastery -> Deliberation (group 2, Herald of Ash)']);
  assert.deepEqual(of('r4').change_list, [
    '- skill group 1 (Lightning Spear + Fork)',
    '- Elemental Focus (group 1, Herald of Ash)',
    '+ skill group 2: Spark + Fork',
    'Fork -> Arcane Surge (group 2, Spark)',
    'main skill = group 2 (Spark)',
  ]);
  assert.deepEqual(of('r6').change_list, ['- Thorns (group 2, Thorns)'], 'a gem the file names only by its skill id: the revision is read from PoB2');
  assert.deepEqual(of('r7').change_list, ['- gem 9 (group 2, Herald of Ash)', 'gem 1 -> Fork (group 7)', 'level 91']);
  assert.deepEqual(of('r7').gem_names_unread, [
    { index: 1, op: 'remove_gem', group: 2, gem_index: 9, reason: 'INVALID_GEM_INDEX' },
    { index: 2, op: 'set_gem', group: 7, gem_index: 1, reason: 'INVALID_GROUP' },
  ]);
  assert.deepEqual(of('r8').change_list, ['level 92', '+ Precision']);
  for (const id of ['r1', 'r2', 'r3', 'r4', 'r6', 'r8']) assert.equal(of(id).gem_names_unread, undefined, id);
  // The import goes to PoB2 once (its file numbers the groups otherwise); lab revisions are read from their files.
  assert.deepEqual([...new Set(asked)].sort(), ['file:r2', 'file:r5', 'pob:r1', 'pob:r5'].sort());
  assert.ok(!asked.includes('file:r1') && !asked.includes('file:r7'), JSON.stringify(asked));
  // Nothing recorded is rewritten.
  assert.deepEqual(revisions, kept);
  // PoB2 cannot read the import: the line keeps the position, and the field says why. A lab revision is still read.
  pobDown = true;
  asked.length = 0;
  const lab2 = createLab({ engine, store: {} });
  const down = await lab2.versionGraph('b');
  const at = (id) => down.revisions.find((r) => r.id === id);
  assert.deepEqual(at('r3').change_list, ['- gem 3 (group 2)', 'gem 3 -> Deliberation (group 2)']);
  assert.deepEqual(at('r3').gem_names_unread, [
    { index: 1, op: 'remove_gem', group: 2, gem_index: 3, reason: 'SKILL_GROUPS_UNAVAILABLE' },
    { index: 2, op: 'set_gem', group: 2, gem_index: 3, reason: 'SKILL_GROUPS_UNAVAILABLE' },
  ]);
  assert.deepEqual(at('r2').change_list, ['+ Elemental Focus (group 2)']);
  assert.equal(at('r2').gem_names_unread, undefined, 'a gem added at the end names no position');
  assert.deepEqual(at('r4').change_list, of('r4').change_list);
});

// ---- Build Planner files (.build) and the .zip of them (docs/decisoes.md D39) ----------------------------------------
// Every file here is invented: no id below exists in the game, and the "PoB2" that assembles the build is the fake
// worker. The real conversion is in test-copilot-plan-engine.mjs, with ids PoB2 itself exports at run time.
const plannerFile = require('../main/src/copilot/engine/planner-file.cjs');
const plannerImport = require('../main/src/copilot/engine/planner-import.cjs');
const { readZip, looksLikeZip, ZipError } = require('../main/src/copilot/engine/zip-read.cjs');
const zlib = require('node:zlib');

const INVENTED_BUILD = {
  name: 'Ato 1 - Trovão de Teste',
  author: 'Autora Inventada',
  link: 'https://example.invalid/guia/trovao',
  description: '<bold>{Guia de teste}\nsegunda linha',
  ascendancy: 'TestAscendancy1',
  passives: ['test_node_1', { id: 'test_node_2', weapon_set: 1 }, { id: 'test_node_3', level_interval: [10, 100] }, 'test_node_1', { id: '' }, 42],
  skills: [
    { id: 'Metadata/Test/SkillGemAlpha', additional_text: 'Level 12, 5% Quality', support_skills: [{ id: 'Metadata/Test/SupportGemOne' }, { nothing: true }] },
    { id: 'Metadata/Test/SkillGemBeta', level_interval: [20, 100], support_skills: [] },
    { additional_text: 'no id', support_skills: ['Metadata/Test/SupportGemTwo'] },
  ],
  inventory_slots: [
    { inventory_id: 'Weapon1', slot_x: 0, slot_y: 0, additional_text: '<rgb(200, 200, 200)>{Arco de Teste}\n1. +10 to maximum Life\n2) Adds 1 to 2 Test Damage' },
    { inventory_id: 'Ring1', slot_x: 1, unique_name: 'Anel Inventado', level_interval: [30, 100] },
    { inventory_id: 'Helm1' },
  ],
};
/** One invented stage: `n` passives, one skill with a support and one item. */
const stageFile = (name, n, over = {}) => ({
  name: `${name.replace(/[\\/]/g, '')}.build`,
  text: JSON.stringify({
    name,
    author: 'Autora Inventada',
    link: 'https://example.invalid/guia/trovao',
    ascendancy: 'TestAscendancy1',
    passives: Array.from({ length: n }, (_, i) => `test_node_${i + 1}`),
    skills: [{ id: 'Metadata/Test/SkillGemAlpha', support_skills: [{ id: 'Metadata/Test/SupportGemOne' }] }],
    inventory_slots: [{ inventory_id: 'Weapon1', slot_x: 0, slot_y: 0, additional_text: 'Arco de Teste\n+10 to maximum Life' }],
    ...over,
  }),
});
const refusal = (reason, code = CODES.IMPORT_FAILED) => (e) => e.code === code && e.details?.reason === reason;

/** A ZIP archive built here (stored or deflated entries), so no archive file lives in the repository. */
function makeZip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data ?? '', 'utf8');
    const method = e.method ?? 8;
    const packed = method === 8 ? zlib.deflateRawSync(data) : data;
    const name = Buffer.from(e.name, 'utf8');
    const crc = (e.crc ?? zlib.crc32(data)) >>> 0;
    const size = e.size ?? data.length;
    const flags = (e.flags ?? 0) | 0x800;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(flags, 8);
    head.writeUInt16LE(method, 10);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(packed.length, 20);
    head.writeUInt32LE(size, 24);
    head.writeUInt16LE(name.length, 28);
    head.writeUInt32LE(offset, 42);
    parts.push(local, name, packed);
    central.push(head, name);
    offset += 30 + name.length + packed.length;
  }
  const index = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, index, end]);
}

/**
 * The fake worker plus the bridge's import_build_planner. `answer(params)` is what PoB2 would say of one file; the
 * default takes every passive whose id does not start with "nope", every gem and every item.
 */
function madeFrom(p, over = {}) {
  const known = p.file.passives.filter((x) => !/^nope/.test(x.id));
  const byPassives = known.length + 1;
  const level = p.level || p.name_level || byPassives;
  return {
    xml: TITAN,
    class: 'Warrior',
    class_source: 'ascendancy',
    ascendancy: 'Titan',
    tree_version: '0_9',
    level: { value: level, source: p.level ? 'given' : p.name_level ? 'name' : 'passives', by_passives: byPassives, ...(p.name_level ? { by_name: p.name_level } : {}) },
    passives: { allocated: known.length, main: known.length, ascendancy: 0, weapon_set_1: 0, weapon_set_2: 0, left_out: p.file.passives.filter((x) => /^nope/.test(x.id)).map((x) => ({ id: x.id, reason: 'UNKNOWN_PASSIVE' })) },
    attributes: { assigned: {}, unassigned: 0 },
    skills: { groups: p.file.skills.length, gems: p.file.skills.reduce((n, s) => n + 1 + s.supports.length, 0), default_levels: 0, rows: [], left_out: [] },
    items: { equipped: p.file.items.length, rows: [], left_out: [] },
    main_skill: { group: 1, skill: 'Tempest Flurry', source: 'highest_dps' },
    full_dps_marks: [],
    ...over,
  };
}
function plannerWorker(answer = (p) => ({ ok: true, data: { result: madeFrom(p) } })) {
  const inner = fakeWorker();
  const asked = [];
  return {
    ...inner,
    asked,
    async request(method, params, timeoutMs) {
      if (method !== 'copilot_blank' || params.method !== 'import_build_planner') return inner.request(method, params, timeoutMs);
      asked.push(params.params);
      return answer(params.params);
    },
  };
}

await test('planner file: what a .build says, cut to size; entries without an id are counted, not dropped in silence', () => {
  const p = plannerFile.parsePlannerFile(JSON.stringify(INVENTED_BUILD), { fileName: 'C:\\algum\\lugar\\Ato 1.build' });
  assert.equal(p.format, 'poe2-build-planner');
  assert.deepEqual([p.name, p.file_name, p.author, p.link, p.ascendancy, p.name_level], ['Ato 1 - Trovão de Teste', 'Ato 1.build', 'Autora Inventada', 'https://example.invalid/guia/trovao', 'TestAscendancy1', null]);
  assert.equal(p.description, 'Guia de teste\nsegunda linha', 'the markup of the game is not text');
  // The same passive twice is one; weapon set and level interval are kept.
  assert.deepEqual(p.file.passives, [{ id: 'test_node_1' }, { id: 'test_node_2', weapon_set: 1 }, { id: 'test_node_3', level_interval: [10, 100] }]);
  assert.deepEqual(p.file.skills, [
    { id: 'Metadata/Test/SkillGemAlpha', level: 12, quality: 5, supports: [{ id: 'Metadata/Test/SupportGemOne' }] },
    { id: 'Metadata/Test/SkillGemBeta', level_interval: [20, 100], supports: [] },
  ]);
  assert.deepEqual(p.file.items, [
    { inventory_id: 'Weapon1', slot_x: 0, slot_y: 0, lines: ['Arco de Teste', '+10 to maximum Life', 'Adds 1 to 2 Test Damage'] },
    { inventory_id: 'Ring1', slot_x: 1, slot_y: 0, level_interval: [30, 100], unique_name: 'Anel Inventado', lines: [] },
  ]);
  assert.deepEqual(p.counts, { passives_listed: 6, passives_repeated: 1, skills_listed: 3, supports_listed: 3, items_listed: 3 });
  assert.deepEqual(p.skipped, { passives: 2, skills: 1, supports: 2, items: 1 });

  // The link is only ever shown: anything that is not a plain http(s) address is dropped.
  for (const link of ['javascript:alert(1)', 'https://example.invalid/a b', 'file:///c:/x', 7]) assert.equal(plannerFile.parsePlannerFile(JSON.stringify({ ...INVENTED_BUILD, link })).link, '', String(link));
  // A BOM in front (a file saved by an editor) is still the file.
  assert.equal(plannerFile.parsePlannerFile(`\uFEFF${JSON.stringify(INVENTED_BUILD)}`).file.passives.length, 3);

  // The level a stage's name says; the file's name only speaks when the build has no name ("5/6" loses its slash there).
  const lv = (name) => plannerFile.levelFromName(name);
  assert.deepEqual(['Level 90 - X', 'Lv. 85', 'nível 70', 'Nível 40 - X', '56 - X', '70 third trial'].map(lv), [90, 85, 70, 40, 56, 70]);
  assert.deepEqual(['1.0 Thunder', '5/6', 'Act 3', 'Level 1', 'Level 101', '', null].map(lv), [null, null, null, null, null, null, null]);
  assert.equal(plannerFile.parsePlannerFile(JSON.stringify({ passives: ['a'] }), { fileName: '90 - guia.build' }).name_level, 90);
  assert.equal(plannerFile.parsePlannerFile(JSON.stringify({ name: '5/6', passives: ['a'] }), { fileName: '56 - guia.build' }).name_level, null);
  assert.equal(plannerFile.parsePlannerFile(JSON.stringify({ passives: ['a'] }), { fileName: 'sem nome.build' }).name, 'sem nome');

  // What is not a Build Planner file is refused with a reason the screen translates.
  const parse = (text) => () => plannerFile.parsePlannerFile(text, { fileName: 'x.build' });
  assert.throws(parse('{not json'), refusal('planner-invalid-json'));
  assert.throws(parse('[1, 2]'), refusal('planner-not-a-build'));
  assert.throws(parse('{"name":"só um nome"}'), refusal('planner-not-a-build'));
  assert.throws(parse(`{"passives":["${'a'.repeat(plannerFile.MAX_FILE_BYTES)}"]}`), (e) => refusal('planner-too-big')(e) && e.details.file === 'x.build' && e.details.max_bytes === plannerFile.MAX_FILE_BYTES);

  assert.ok(plannerFile.looksLikePlannerText('\uFEFF  {"passives":[]}'));
  assert.ok(!plannerFile.looksLikePlannerText('<PathOfBuilding2>') && !plannerFile.looksLikePlannerText('eNrtVVtv2zYU') && !plannerFile.looksLikePlannerText(undefined));

  // Stage labels: the part every name shares is the build's name, the rest is the stage.
  const names = ['Ato 1 - Trovão de Teste', 'Nível 40 - Trovão de Teste'];
  assert.equal(plannerFile.commonName(names), 'Trovão de Teste');
  assert.deepEqual(names.map((n) => plannerFile.stageLabel(n, 'Trovão de Teste')), ['Ato 1', 'Nível 40']);
  assert.equal(plannerFile.commonName(['Act 1 Stormer', 'Act 2 Warmer']), '', 'half a word is not a name');
  assert.equal(plannerFile.commonName(['Um', 'Outro']), '');
  assert.equal(plannerFile.commonName(['Sozinho']), '');
  assert.equal(plannerFile.stageLabel('Trovão de Teste', 'Trovão de Teste'), 'Trovão de Teste', 'a stage named as the build keeps its name');
});

await test('zip reader: only bytes of accepted entries, by file name, within the caps; nothing written to disk', () => {
  const one = JSON.stringify(INVENTED_BUILD);
  const zip = makeZip([
    { name: 'guia/' },
    { name: 'guia/Ato 1.build', data: one },
    { name: '..\\..\\fora/Nível 40.build', data: 'guardado sem compressão', method: 0 },
    { name: 'leia-me.txt', data: 'texto' },
    { name: 'trancado.build', data: 'x', flags: 0x1 },
    { name: 'estranho.build', data: 'x', method: 12 },
    { name: 'quebrado.build', data: 'conteúdo', crc: 1 },
    { name: 'grande.build', data: 'pequeno', size: 5_000_000 },
  ]);
  assert.ok(looksLikeZip(zip) && !looksLikeZip(Buffer.from('{"passives":[]}')) && !looksLikeZip('PK'));
  const before = fs.readdirSync(TMP).length;
  const out = readZip(zip, { accept: (name) => /\.build$/i.test(name) });
  assert.equal(out.listed, 8);
  // An entry's path is never a path: only its last part, as a label.
  assert.deepEqual(out.files.map((f) => [f.name, f.data.toString('utf8')]), [['Ato 1.build', one], ['Nível 40.build', 'guardado sem compressão']]);
  assert.deepEqual(out.skipped, [
    { name: 'leia-me.txt', reason: 'not-accepted' },
    { name: 'trancado.build', reason: 'encrypted' },
    { name: 'estranho.build', reason: 'method' },
    { name: 'quebrado.build', reason: 'corrupt' },
    { name: 'grande.build', reason: 'too-big' },
  ]);
  assert.equal(fs.readdirSync(TMP).length, before);
  assert.ok(!fs.existsSync(path.join(process.cwd(), 'Ato 1.build')) && !fs.existsSync(path.join(process.cwd(), 'guia')));

  const two = makeZip([{ name: 'a.build', data: 'aaaa' }, { name: 'b.build', data: 'bbbb' }, { name: 'c.build', data: 'cccc' }]);
  assert.deepEqual(readZip(two, { maxFiles: 2 }).skipped, [{ name: 'c.build', reason: 'too-many' }]);
  assert.deepEqual(readZip(two, { maxTotalBytes: 6 }).skipped, [{ name: 'b.build', reason: 'total-too-big' }, { name: 'c.build', reason: 'total-too-big' }]);
  const reason = (r) => (e) => e instanceof ZipError && e.reason === r;
  assert.throws(() => readZip(two, { maxEntries: 2 }), reason('too-many-entries'));
  assert.throws(() => readZip(Buffer.from('isto não é um zip')), reason('not-a-zip'));
  assert.throws(() => readZip(two.subarray(0, two.length - 10)), reason('corrupt'), 'cut before its end record');
  const zip64 = Buffer.from(two);
  zip64.writeUInt16LE(0xffff, zip64.length - 22 + 10);
  assert.throws(() => readZip(zip64), reason('unsupported'));
  // An entry that says it is small and inflates to a megabyte stops at the cap instead of growing.
  const bomb = makeZip([{ name: 'bomba.build', data: Buffer.alloc(1024 * 1024), size: 100 }]);
  assert.deepEqual(readZip(bomb, { maxEntryBytes: 1024 }), { files: [], skipped: [{ name: 'bomba.build', reason: 'corrupt' }], listed: 1 });
});

await test('planner report: everything the file lists and the build does not have is named, with code and fields', () => {
  const parsed = plannerFile.parsePlannerFile(JSON.stringify(INVENTED_BUILD), { fileName: 'Ato 1.build' });
  const made = {
    class: 'Warrior',
    class_source: 'start_node',
    class_candidates: ['Warrior', 'Mercenary'],
    ascendancy: null,
    ascendancy_unknown: 'TestAscendancy1',
    tree_version: '0_9',
    level: { value: 12, source: 'passives', by_passives: 12 },
    passives: { allocated: 2, main: 2, ascendancy: 0, weapon_set_1: 1, weapon_set_2: 0, jewel_sockets: 1, out_of_level_range: 1, left_out: [{ id: 'test_node_9', reason: 'UNKNOWN_PASSIVE' }, { id: 'test_node_9', reason: 'UNKNOWN_PASSIVE', weapon_set: 1 }] },
    attributes: { assigned: { str: 1, dex: 0, int: 2 }, unassigned: 3 },
    skills: { groups: 1, gems: 2, default_levels: 1, rows: [{ gems: [{ name: 'Alpha', above_character_level: true }] }], left_out: [{ id: 'Metadata/Test/SkillGemBeta', role: 'skill', reason: 'OUT_OF_LEVEL_RANGE', level_interval: [20, 100], with_supports: 0 }] },
    items: {
      equipped: 1,
      rows: [{ slot: 'Weapon 1', name: 'Arco de Teste', inventory_id: 'Weapon1', slot_x: 0, lines: 2, unverified: [{ line: 'Adds 1 to 2 Test Damage', reason: 'NOT_RECOGNIZED' }] }],
      left_out: [{ inventory_id: 'Ring1', slot_x: 1, unique_name: 'Anel Inventado', reason: 'OUT_OF_LEVEL_RANGE', level_interval: [30, 100] }],
    },
    main_skill: { group: 1, skill: 'Alpha', source: 'first' },
  };
  const r = plannerImport.reportOf(parsed, made);
  assert.deepEqual(r.counts, {
    passives: { listed: 5, in: 2, left_out: 3, out_of_level_range: 1 },
    gems: { listed: 6, in: 2, left_out: 4, groups: 1 },
    items: { listed: 3, in: 1, left_out: 2 },
    item_mods: { listed: 2, unverified: 1 },
  });
  assert.deepEqual(r.level, { value: 12, source: 'passives', inferred: true, by_passives: 12, by_name: null });
  assert.deepEqual(r.left_out, [
    { kind: 'ascendancy', code: 'UNKNOWN_ASCENDANCY', id: 'TestAscendancy1' },
    { kind: 'passive', code: 'UNKNOWN_PASSIVE', id: 'test_node_9' },
    { kind: 'passive', code: 'OUT_OF_LEVEL_RANGE', count: 1 },
    { kind: 'passive', code: 'UNREADABLE_ENTRY', count: 2 },
    { kind: 'gem', code: 'OUT_OF_LEVEL_RANGE', id: 'Metadata/Test/SkillGemBeta', role: 'skill', level_interval: [20, 100] },
    { kind: 'gem', code: 'UNREADABLE_ENTRY', count: 3 },
    { kind: 'item', code: 'OUT_OF_LEVEL_RANGE', inventory_id: 'Ring1', slot_x: 1, unique_name: 'Anel Inventado', level_interval: [30, 100] },
    { kind: 'item', code: 'UNREADABLE_ENTRY', count: 1 },
  ]);
  // A modifier line PoB2 did not read is "not verified": it is listed apart, never as something that does not work.
  assert.deepEqual(r.unverified, [{ kind: 'item_mod', slot: 'Weapon 1', item: 'Arco de Teste', line: 'Adds 1 to 2 Test Damage', reason: 'NOT_RECOGNIZED' }]);
  assert.deepEqual(r.notes.map((n) => n.code), ['LEVEL_INFERRED', 'CLASS_INFERRED', 'GEM_LEVELS_DEFAULT', 'GEMS_ABOVE_CHARACTER_LEVEL', 'ATTRIBUTES_ASSIGNED', 'ATTRIBUTES_UNASSIGNED', 'MAIN_SKILL_INFERRED', 'ITEM_RARITY_INFERRED', 'JEWELS_NOT_IN_FILE', 'WEAPON_SET_PASSIVES']);
  assert.deepEqual(r.notes.find((n) => n.code === 'ATTRIBUTES_ASSIGNED'), { code: 'ATTRIBUTES_ASSIGNED', str: 1, dex: 0, int: 2, rule: 'requirements' });
  const warned = plannerImport.warningsOf(r).map((w) => w.split(':')[0]);
  assert.deepEqual(warned, ['PLANNER_LEFT_OUT', 'PLANNER_NOT_VERIFIED', 'PLANNER_LEVEL_INFERRED', 'PLANNER_GEM_LEVELS_DEFAULT', 'PLANNER_ATTRIBUTES_INFERRED', 'PLANNER_ATTRIBUTES_UNASSIGNED', 'PLANNER_MAIN_SKILL_INFERRED']);
  // A level the player gave is not inferred; a unique PoB2 has comes with its default rolls and the report says so.
  const given = plannerImport.reportOf(parsed, { ...made, level: { value: 30, source: 'given', by_passives: 12 }, items: { equipped: 1, rows: [{ slot: 'Ring 1', name: 'Anel Inventado', unique: true, lines: 0 }] } });
  assert.equal(given.level.inferred, false);
  assert.ok(!given.notes.some((n) => n.code === 'LEVEL_INFERRED') && given.notes.some((n) => n.code === 'UNIQUE_DEFAULT_ROLLS'));
  // The list is capped and says how many more there are.
  const many = plannerImport.reportOf(parsed, { ...made, passives: { allocated: 0, left_out: Array.from({ length: 100 }, (_, i) => ({ id: `nope_${i}`, reason: 'UNKNOWN_PASSIVE' })) } });
  assert.equal(many.left_out.length, plannerImport.MAX_LEFT_OUT);
  // 100 passives + the ascendancy + the unreadable passives + 2 gem lines + 2 item lines = 106 lines.
  assert.equal(many.left_out_more, 106 - plannerImport.MAX_LEFT_OUT);
  // Fewer than half of at least ten passives in the tree: the file is of another tree.
  const share = (listed, inside) => plannerImport.mostlyUnresolved({ counts: { passives: { listed, in: inside } } });
  assert.deepEqual([share(20, 9), share(20, 10), share(9, 0)], [true, false, false]);
  // Passives the file keeps for a later level are not a sign of another tree: a guide read at level 20 is not refused.
  const later = (listed, inside, out) => plannerImport.mostlyUnresolved({ counts: { passives: { listed, in: inside, out_of_level_range: out } } });
  assert.deepEqual([later(87, 28, 42), later(87, 10, 42), later(87, 5, 80)], [false, true, false]);
  assert.equal(plannerImport.reportOf(parsed, { ...made, passives: { ...made.passives, out_of_level_range: 3 } }).counts.passives.out_of_level_range, 3);
  assert.equal('out_of_level_range' in plannerImport.reportOf(parsed, { ...made, passives: { ...made.passives, out_of_level_range: 0 } }).counts.passives, false);
});

await test('engine: Build Planner files become one build, each stage a revision of the main line, earliest first', async () => {
  const worker = plannerWorker();
  const { engine } = newEngine({ worker });
  const realFetch = globalThis.fetch;
  let fetched = 0;
  globalThis.fetch = async () => {
    fetched++;
    throw new Error('no request expected');
  };
  let res;
  try {
    // Given out of order, as a folder lists them.
    res = await engine.importBuild({ files: [stageFile('Nível 40 - Trovão de Teste', 30), stageFile('Ato 1 - Trovão de Teste', 12), stageFile('Ato 2 - Trovão de Teste', 20)] });
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(fetched, 0, "the file's link is its origin: nothing is requested from it");
  assert.equal(res.outcome, 'created');
  assert.deepEqual([res.build.name, res.build.revision_count, res.build.current_revision, res.build.current_branch], ['Trovão de Teste', 3, 'r3', 'main']);
  assert.deepEqual([res.build.source.kind, Object.keys(res.build.source).sort()], ['build-planner', ['imported_at', 'kind']], 'no address is kept as a source to read again');
  assert.deepEqual(
    res.planner.stages.map((s) => [s.index, s.label, s.revision, s.current, s.level.value, s.level.source, s.counts.passives.in]),
    [[1, 'Ato 1', 'r1', false, 13, 'passives', 12], [2, 'Ato 2', 'r2', false, 21, 'passives', 20], [3, 'Nível 40', 'r3', true, 40, 'name', 30]],
  );
  assert.deepEqual([res.planner.format, res.planner.author, res.planner.link, res.planner.files_left_out], ['poe2-build-planner', 'Autora Inventada', 'https://example.invalid/guia/trovao', []]);
  assert.match(res.warnings[0], /^PLANNER_STAGES: 3 stages were imported as revisions r1 to r3/);
  assert.equal(res.stage_snapshots.length, 3);
  assert.equal(res.snapshot.revision.id, 'r3');
  assert.equal(engine.activeBuild().id, res.build.id);
  // Only the stage whose name says a level sends it; no file sends a level the player did not give.
  assert.deepEqual(worker.asked.map((p) => [p.file.passives.length, p.name_level ?? null, p.level ?? null]), [[30, 40, null], [12, null, null], [20, null, null]]);
  const revs = engine.listRevisions(res.build.id).revisions.slice().reverse();
  assert.deepEqual(revs.map((r) => [r.id, r.reason, r.label, r.parent || null]), [['r1', 'stage', 'Ato 1', null], ['r2', 'stage', 'Ato 2', 'r1'], ['r3', 'stage', 'Nível 40', 'r2']]);
  assert.deepEqual(revs[2].extra.stage, { index: 3, label: 'Nível 40', name: 'Nível 40 - Trovão de Teste', file: 'Nível 40 - Trovão de Teste.build', level: 40, level_source: 'name' });
  assert.deepEqual(engine.listBuilds().find((b) => b.id === res.build.id).planner, {
    author: 'Autora Inventada',
    link: 'https://example.invalid/guia/trovao',
    stages: [{ index: 1, revision: 'r1', label: 'Ato 1', level: 13 }, { index: 2, revision: 'r2', label: 'Ato 2', level: 21 }, { index: 3, revision: 'r3', label: 'Nível 40', level: 40 }],
  });

  // The stage of a character's level: the last one not above it.
  const at = (level) => {
    const s = engine.buildStages(res.build.id, { level });
    return [s.at?.index ?? null, s.at?.below_first ?? null, s.next?.index ?? null];
  };
  assert.deepEqual([at(5), at(13), at(25), at(99)], [[1, true, 2], [1, false, 2], [2, false, 3], [3, false, null]]);
  const all = engine.buildStages(res.build.id);
  assert.equal(all.at, undefined);
  assert.deepEqual(all.stages.map((s) => [s.revision, s.current]), [['r1', false], ['r2', false], ['r3', true]]);
});

await test('engine: one Build Planner file is one revision; the level the player gives is not inferred', async () => {
  const worker = plannerWorker();
  const { engine } = newEngine({ worker });
  const prior = await engine.importBuild({ input: TITAN });
  const res = await engine.importBuild({ input: stageFile('Level 30 - Solo de Teste', 10).text, level: 33, spareAttribute: 'dex', className: 'Warrior', activate: false });
  assert.deepEqual(worker.asked.map((p) => [p.level, p.name_level, p.spare_attribute, p.class]), [[33, 30, 'dex', 'Warrior']]);
  assert.deepEqual([res.build.name, res.build.revision_count, res.planner.stages.length], ['Level 30 - Solo de Teste', 1, 1]);
  assert.deepEqual([res.planner.stages[0].level.value, res.planner.stages[0].level.source, res.planner.stages[0].level.inferred, res.planner.stages[0].level.by_name], [33, 'given', false, 30]);
  assert.ok(!res.warnings.some((w) => /^PLANNER_(STAGES|LEVEL_INFERRED)/.test(w)), res.warnings.join('\n'));
  assert.deepEqual(engine.listRevisions(res.build.id).revisions.map((r) => [r.id, r.reason, r.label]), [['r1', 'import', 'import']]);
  assert.equal(engine.activeBuild().id, prior.build.id, 'activate:false keeps the active build');
  assert.deepEqual(engine.buildStages(prior.build.id, { level: 50 }).stages, [], 'a build from a PoB code has no stages');
  // A name the player gives wins over the file's.
  const named = await engine.importBuild({ files: [stageFile('Ato 1 - X de Teste', 5), stageFile('Ato 2 - X de Teste', 8)], name: 'Minha escolha' });
  assert.equal(named.build.name, 'Minha escolha');
});

await test('engine: a Build Planner file that cannot become a build is refused with a reason, and nothing is saved', async () => {
  const mostlyGone = (name) => stageFile(name, 4, { passives: [...Array.from({ length: 4 }, (_, i) => `test_node_${i + 1}`), ...Array.from({ length: 8 }, (_, i) => `nope_${i + 1}`)] });
  const worker = plannerWorker();
  const { engine } = newEngine({ worker });
  const count = () => engine.listBuilds().length;
  await assert.rejects(() => engine.importBuild({ input: '{"name":"só um nome"}' }), refusal('planner-not-a-build'));
  await assert.rejects(() => engine.importBuild({ input: '{isto não é JSON' }), refusal('planner-invalid-json'));
  await assert.rejects(() => engine.importBuild({ files: [stageFile('A - Teste', 3), stageFile('B - Teste', 4)], level: 50 }), refusal('planner-level-many', CODES.INVALID_ARGS));
  await assert.rejects(() => engine.importBuild({ files: [stageFile('A - Teste', 3)], level: 101 }), refusal('planner-level', CODES.INVALID_ARGS));
  await assert.rejects(() => engine.importBuild({ archive: { name: 'vazio.zip', skipped: [{ name: 'leia-me.txt', reason: 'zip-entry-not-accepted' }] } }), (e) => refusal('planner-no-files')(e) && e.details.archive === 'vazio.zip' && e.details.files_left_out.length === 1);
  assert.equal(worker.asked.length, 0, 'none of these reached PoB2');
  // Most passives are not in this PoB2's tree: the file is of another tree, and half a build is not imported.
  await assert.rejects(
    () => engine.importBuild({ files: [mostlyGone('Outra árvore')] }),
    (e) => refusal('planner-mostly-unresolved')(e) && e.details.passives.listed === 12 && e.details.passives.in === 4 && e.details.file === 'Outra árvore.build',
  );
  assert.equal(count(), 0);

  // Among several files, the ones refused are left out and named; the rest is imported.
  const some = await engine.importBuild({ files: [stageFile('Boa de Teste', 9), mostlyGone('Outra árvore'), { name: 'lixo.build', text: '[]' }] });
  assert.deepEqual(some.planner.files_left_out, [{ name: 'lixo.build', reason: 'planner-not-a-build' }, { name: 'Outra árvore.build', reason: 'planner-mostly-unresolved' }]);
  assert.equal(some.planner.stages.length, 1);
  assert.ok(some.warnings.some((w) => /^PLANNER_FILES_LEFT_OUT: 2 files/.test(w)), some.warnings.join('\n'));
  assert.equal(count(), 1);

  // PoB2's own refusals keep their reason; an engine that is down stops the import instead of leaving files out.
  const refusing = newEngine({ worker: plannerWorker(() => ({ ok: false, code: 'PLANNER_NO_PASSIVE_IDS', error: 'no game ids in this tree', details: { tree_version: '0_3' } })) }).engine;
  await assert.rejects(() => refusing.importBuild({ files: [stageFile('A - Teste', 3)] }), (e) => refusal('planner-no-passive-ids')(e) && e.details.tree_version === '0_3' && e.details.file === 'A - Teste.build');
  await assert.rejects(() => refusing.importBuild({ files: [stageFile('A - Teste', 3), stageFile('B - Teste', 4)] }), refusal('planner-no-passive-ids'));
  assert.equal(refusing.listBuilds().length, 0);
  const down = newEngine({ worker: plannerWorker(() => ({ ok: false, code: 'WORKER_UNHEALTHY', error: 'Timeout after 1 ms' })) }).engine;
  await assert.rejects(() => down.importBuild({ files: [stageFile('A - Teste', 3), stageFile('B - Teste', 4)] }), (e) => e.code === CODES.TIMEOUT);
  assert.equal(down.listBuilds().length, 0);
});

await test('tools: import_build takes .build files and a .zip of them; list_build_stages finds the stage of a level', async () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'copilot-planner-'));
  const c = createCopilot({ dataDir: dir, pobPath: FAKE_POB, market: false, engineOptions: { worker: plannerWorker(), env: {}, discover: false } });
  const tcall = (name, args = {}) => c.toolbox.call(name, args);
  try {
    const a = stageFile('Ato 1 - Trovão de Teste', 12);
    const b = stageFile('Level 40 - Trovão de Teste', 30);
    const zip = makeZip([{ name: 'guia/' }, { name: `guia/${b.name}`, data: b.text }, { name: `guia/${a.name}`, data: a.text, method: 0 }, { name: 'guia/leia-me.txt', data: 'texto' }]);
    const imp = await tcall('import_build', { zip_base64: zip.toString('base64'), file_name: 'C:\\Users\\alguem\\Downloads\\guia.zip' });
    assert.ok(imp.ok, JSON.stringify(imp));
    const d = imp.data;
    assert.deepEqual([d.import_outcome, d.validated, d.imported.name, d.imported.revision_count], ['created', true, 'Trovão de Teste', 2]);
    assert.deepEqual(d.planner.archive, { name: 'guia.zip', entries: 4 }, 'the folder of the archive on the player\'s disk is not kept');
    assert.deepEqual(d.planner.files_left_out, [{ name: 'leia-me.txt', reason: 'zip-entry-not-accepted' }]);
    assert.deepEqual(d.planner.stages.map((s) => [s.label, s.revision, s.current, s.level.value, s.file]), [['Ato 1', 'r1', false, 13, a.name], ['Level 40', 'r2', true, 40, b.name]]);
    // Numbers of every stage are PoB2's (here the fake worker's), never the file's.
    for (const s of d.planner.stages) assert.equal(s.summary.primary_dps.value, BASE_RAW[s.summary.primary_dps.field]);
    assert.ok(d.warnings.some((w) => w.startsWith('PLANNER_STAGES')) && d.warnings.some((w) => w.startsWith('PLANNER_FILES_LEFT_OUT')), d.warnings.join('\n'));
    assert.match(d.source, /PoB2 headless/);

    const stages = await tcall('list_build_stages', { level: 20 });
    assert.ok(stages.ok, JSON.stringify(stages));
    assert.deepEqual([stages.data.at, stages.data.next], [{ index: 1, revision: 'r1', label: 'Ato 1', level: 13, below_first: false }, { index: 2, revision: 'r2', label: 'Level 40', level: 40 }]);
    assert.deepEqual(stages.data.planner, { format: 'poe2-build-planner', author: 'Autora Inventada', link: 'https://example.invalid/guia/trovao' });
    assert.equal(stages.data.stages[0].summary, undefined, 'no calculation unless numbers is asked');
    const numbered = await tcall('list_build_stages', { build: d.imported.id, numbers: true });
    assert.deepEqual(numbered.data.stages.map((s) => [s.revision, s.level_source, typeof s.summary.primary_dps.value]), [['r1', 'passives', 'number'], ['r2', 'name', 'number']]);
    assert.equal((await tcall('list_builds')).data.builds[0].planner.stages.length, 2);
    // The other tools take a stage by its revision.
    const early = await tcall('calc_stats', { build: d.imported.id, revision: 'r1' });
    assert.ok(early.ok && early.data.build.revision === 'r1', JSON.stringify(early).slice(0, 300));

    // Files given one by one, and the text of one file pasted.
    const viaFiles = await tcall('import_build', { files: [{ name: a.name, text: a.text }, { name: b.name, text: b.text }], name: 'Pelos arquivos', activate: false });
    assert.deepEqual([viaFiles.data.imported.name, viaFiles.data.planner.stages.length, viaFiles.data.planner.archive], ['Pelos arquivos', 2, undefined]);
    const pasted = await tcall('import_build', { input: a.text, level: 15 });
    assert.deepEqual([pasted.data.planner.stages.length, pasted.data.planner.stages[0].level.source, pasted.data.imported.revision_count], [1, 'given', 1]);
    const plain = await tcall('import_build', { input: TITAN });
    assert.equal(plain.data.planner, undefined);
    assert.deepEqual((await tcall('list_build_stages', { build: plain.data.imported.id, level: 50 })).data.stages, []);

    // Refusals: a code and fields for the screen to write the sentence (D21).
    const failed = async (args, code, reason) => {
      const r = await tcall('import_build', args);
      assert.deepEqual([r.ok, r.code, r.details?.reason], [false, code, reason], JSON.stringify(r).slice(0, 300));
      return r;
    };
    await failed({}, CODES.INVALID_ARGS, 'no-input');
    await failed({ zip_base64: Buffer.from('isto não é um arquivo zip de verdade').toString('base64'), file_name: 'x.zip' }, CODES.IMPORT_FAILED, 'zip-not-a-zip');
    const empty = await failed({ zip_base64: makeZip([{ name: 'leia-me.txt', data: 'só texto, nenhuma build aqui dentro' }]).toString('base64'), file_name: 'vazio.zip' }, CODES.IMPORT_FAILED, 'planner-no-files');
    assert.deepEqual([empty.details.archive, empty.details.files_left_out], ['vazio.zip', [{ name: 'leia-me.txt', reason: 'zip-entry-not-accepted' }]]);
    // An archive past one megabyte is refused before it is opened (what fits in one call of the app's bridge).
    const huge = await failed({ zip_base64: Buffer.concat([makeZip([{ name: a.name, data: a.text }]), Buffer.alloc(1024 * 1024)]).toString('base64'), file_name: 'enorme.zip' }, CODES.IMPORT_FAILED, 'zip-too-big');
    assert.deepEqual([huge.details.archive, huge.details.max_bytes], ['enorme.zip', 1024 * 1024]);
    await failed({ files: [{ name: a.name, text: a.text }, { name: b.name, text: b.text }], level: 50 }, CODES.INVALID_ARGS, 'planner-level-many');
    await failed({ input: '{"name":"só um nome"}' }, CODES.IMPORT_FAILED, 'planner-not-a-build');
    const unsupported = await failed({ input: 'hello world, not a build' }, CODES.IMPORT_FAILED, 'unsupported-input');
    assert.ok(unsupported.details.accepts.includes('build-planner-file') && unsupported.details.accepts.includes('build-planner-zip') && unsupported.details.link_sites.includes('pobb.in'));
    // The bytes of an archive pasted as text are not a build either, and are not echoed back.
    const bytes = await failed({ input: makeZip([{ name: a.name, data: a.text }]).toString('latin1') }, CODES.IMPORT_FAILED, 'unsupported-input');
    assert.ok(bytes.error.length < 400, bytes.error);
    for (const tool of ['import_build', 'list_build_stages']) assert.ok(!/Minha build|My build|Upgrader|Copiloto/.test(c.toolbox.list().find((t) => t.name === tool).description), tool);
  } finally {
    await c.shutdown();
  }
});

await test('site importer: a Mobalytics page without a PoB points to the Build Planner file it offers', async () => {
  const { createSiteImporter } = require('../main/src/copilot/site-importer.cjs');
  const { classifyInput } = require('../main/src/follow/import-input.cjs');
  const links = {
    profile: 'https://mobalytics.gg/poe-2/profile/conta-inventada/builds/trovao-de-teste',
    build: 'https://mobalytics.gg/poe-2/builds/trovao-de-teste',
    vault: 'https://www.poe-vault.com/poe2/warrior/titan/teste-build-guide',
  };
  assert.deepEqual(Object.values(links).map((l) => classifyInput(l).kind), ['mobalytics-profile', 'mobalytics-build', 'poevault-guide']);
  for (const lang of [0, 1]) {
    const logs = [];
    let asked = 0;
    // The page was read and has no PoB in it (the reader returns a build with no PoB XML).
    const site = createSiteImporter({ importBuild: async () => (asked++, {}), pobXmlOf: () => '', tr: (pt, en) => [pt, en][lang], log: (msg, meta) => logs.push(`${msg} ${JSON.stringify(meta)}`), gapMs: 0 });
    for (const [name, link] of Object.entries(links)) {
      const err = await site(link).then(() => assert.fail('refusal expected'), (e) => e);
      assert.deepEqual([err.code, err.details.reason, err.details.planner_file], [CODES.IMPORT_FAILED, 'no-pob', name === 'vault' ? undefined : true], name);
      assert.ok(!/Minha build|My build|Copiloto|Copilot/.test(err.message), err.message);
      assert.equal(/\.build/.test(err.message), name !== 'vault', err.message);
      assert.ok(!err.message.includes('conta-inventada'), 'the link is not echoed');
    }
    assert.equal(asked, 3);
    assert.ok(logs.length >= 3 && logs.every((l) => !l.includes('conta-inventada') && !/copiloto/i.test(l)), logs.join('\n'));
  }
});

await copilot.shutdown();
fs.rmSync(TMP, { recursive: true, force: true });

if (failed) {
  console.error(`\n${failed} teste(s) falharam, ${passed} OK`);
  process.exit(1);
}
console.log(`${passed} testes OK`);
