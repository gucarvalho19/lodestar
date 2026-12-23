// Copilot plan tools without PoB2: optimize_supports, suggest_passives, rank_upgrade_candidates, diagnose_build,
// progression plans and the in-game Build Planner export/save, over a fake PoB worker (canned Lua answers). The real
// engine is covered by test-copilot-plan-engine.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { CODES } = require('../main/src/copilot/errors.cjs');
const { createCopilot } = require('../main/src/copilot/index.cjs');
const { createToolbox } = require('../main/src/copilot/tools/registry.cjs');
const { LUA_MUTATING } = require('../main/src/copilot/engine/host-handlers.cjs');
const { diagnoseSnapshot } = require('../main/src/copilot/optimize/diagnose.cjs');
const { paretoFront, canonicalCurrency } = require('../main/src/copilot/optimize/upgrades.cjs');
const { requirementWarnings, NOT_GLOBAL_NOTE } = require('../main/src/copilot/optimize/common.cjs');
const { buildCheckpoints, checkpointLevels, bonusAt } = require('../main/src/copilot/planner/progression.cjs');
const { safeFileName, resolvePlannerDir, applyPlanLevels, parseContent } = require('../main/src/copilot/planner/build-planner.cjs');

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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-copilot-plan-'));
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const TITAN = fs.readFileSync(path.join(ROOT, 'scripts', 'fixtures', 'copilot', 'builds', 'warrior-titan.xml'), 'utf8');
const RING = fs.readFileSync(path.join(ROOT, 'scripts', 'fixtures', 'copilot', 'items', 'anel-vida-resist.txt'), 'utf8');

const FAKE_POB = path.join(TMP, 'pob');
for (const rel of ['Launch.lua', 'Modules/Main.lua', 'Modules/Build.lua', 'Data/ModItem.lua', 'lua51.dll', 'lua/xml.lua']) {
  fs.mkdirSync(path.dirname(path.join(FAKE_POB, rel)), { recursive: true });
  fs.writeFileSync(path.join(FAKE_POB, rel), '');
}

const BASE = {
  CharacterLevel: 90, CombinedDPS: 1000, TotalDPS: 1000, Life: 2000, LifeUnreserved: 2000, EnergyShield: 100, Mana: 500, ManaUnreserved: 400, Spirit: 100, SpiritUnreserved: -35,
  TotalEHP: 20000, FireResist: 75, FireResistMax: 75, MissingFireResist: 0, ColdResist: 70, ColdResistMax: 75, MissingColdResist: 5, LightningResist: 75, LightningResistMax: 75,
  MissingLightningResist: 0, ChaosResist: 10, ChaosResistMax: 75, MissingChaosResist: 65, Str: 100, Dex: 150, Int: 80, ReqStr: 90, ReqDex: 150, ReqInt: 80, ManaCost: 20,
  PhysicalMaximumHitTaken: 4000, FireMaximumHitTaken: 9000, ColdMaximumHitTaken: 8000, LightningMaximumHitTaken: 9000, ChaosMaximumHitTaken: 3000, ManaPerSecondCost: 10, ManaRegenRecovery: 20,
};
const scaled = (pct, extra = {}) => ({ ...BASE, CombinedDPS: BASE.CombinedDPS * (1 + pct / 100), TotalDPS: BASE.TotalDPS * (1 + pct / 100), ...extra });

const SEQUENCE = Array.from({ length: 30 }, (_, i) => ({
  id: 1000 + i,
  sid: `node${i}`,
  name: i % 10 === 9 ? `Notable ${i}` : `Small ${i}`,
  type: i % 10 === 9 ? 'Notable' : 'Normal',
  ...(i === 3 ? { attribute: true, attribute_choice: '+5 to Strength' } : {}),
  ...(i === 20 ? { weapon_set: 1 } : {}),
}));

const LUA = {
  support_search: (p) => ({
    group: { index: 1, label: '', active_skill: 'Tempest Flurry', is_main: true, support_count: 5 },
    metric: p.metric,
    objective: p.objective,
    mode: 'replace',
    max_supports: p.max_supports,
    base: { ...BASE },
    current: [
      { index: 4, name: 'Weak Support', level: 1, quality: 0, family: 'Weak', contribution: -0.05, without: scaled(5) },
      { index: 2, name: 'Strong Support', level: 1, quality: 0, family: 'Strong', contribution: 0.2, without: scaled(-16.7) },
    ],
    results: [
      { name: 'Brutality II', family: 'Brutality', level: 1, mode: 'replace', replaces: 'Weak Support', score: 0.3, after: scaled(30) },
      { name: 'Brutality I', family: 'Brutality', level: 1, mode: 'replace', replaces: 'Weak Support', score: 0.2, after: scaled(20) },
      { name: 'Hungry Lineage', family: 'Hungry', level: 1, mode: 'replace', replaces: 'Weak Support', score: 0.25, lineage: true, after: scaled(25, { SpiritUnreserved: -50 }) },
      { name: 'Shared Gem', family: 'Shared', level: 1, mode: 'replace', replaces: 'Weak Support', score: -0.1, used_elsewhere: ['Aura group'], after: scaled(-10) },
    ],
    combos: [{ names: ['Brutality II', 'Hungry Lineage'], mode: 'replace', replaces: ['Weak Support', 'Strong Support'], score: 0.4, after: scaled(40) }],
    skipped: [{ name: 'Strong Support II', reason: 'SAME_FAMILY', family: 'Strong' }],
    compatible_total: 120,
    evaluated: 119,
    pairs_evaluated: 10,
    truncated: false,
    time_ms: 1500,
    time_limit_ms: p.time_limit_ms,
  }),
  passive_search: (p) => ({
    points: p.points,
    points_spent: 3,
    objective: p.objective,
    metric: p.metric,
    attribute_index: 1,
    before: { ...BASE },
    after: scaled(15, { TotalEHP: 21000, PhysicalMaximumHitTaken: 3900 }),
    steps: [
      { target: { id: 1, name: 'Big Notable', type: 'Notable' }, path: [{ id: 2, name: 'Small', type: 'Normal' }, { id: 1, name: 'Big Notable', type: 'Notable' }], cost: 2, predicted_score: 0.1, after: scaled(10) },
      { target: { id: 3, name: 'Tiny', type: 'Normal' }, path: [{ id: 3, name: 'Tiny', type: 'Normal' }], cost: 1, predicted_score: 0.045, after: scaled(15, { TotalEHP: 21000, PhysicalMaximumHitTaken: 3900 }) },
    ],
    strong_tradeoffs: [
      { step: 1, target: { id: 50, name: 'Glass Notable', type: 'Notable' }, path: [], cost: 1, score: 0.08, per_point: 0.08, damage_change: 0.08, defense_change: -0.329, max_hit_change: -0.5, max_hit_type: 'Physical', drops: [{ metric: 'defense', change: -0.329 }, { metric: 'max_hit', change: -0.5, type: 'Physical' }] },
    ],
    first_scan: [
      { target: { id: 1, name: 'Big Notable', type: 'Notable' }, path: [], cost: 2, score: 0.1, per_point: 0.05, damage_change: 0.1, defense_change: null },
      { target: { id: 9, name: 'Far Keystone', type: 'Keystone' }, path: [], cost: 5, score: 0.2, per_point: 0.04, damage_change: 0.2, defense_change: null },
    ],
    evaluated: 300,
    verified: 14,
    unconfirmed: 1,
    verify_top: p.verify_top,
    considered: 600,
    candidates_capped: true,
    truncated: true,
    stop_reason: 'NO_POSITIVE_GAIN',
    time_ms: 2500,
    time_limit_ms: p.time_limit_ms,
  }),
  plan_data: (p) => ({
    character_level: 90,
    points_used: 29,
    sequence: SEQUENCE,
    unreachable: [],
    keys: [{ id: 1009, name: 'Notable 9', type: 'Notable', damage_loss: 0.12, defense_loss: 0 }, { id: 1019, name: 'Notable 19', type: 'Notable', damage_loss: 0, defense_loss: 0.08 }],
    ascendancy_order: [{ id: 5, name: 'Asc One', type: 'Notable' }],
    groups: [
      {
        index: 1, label: '', enabled: true, is_main: true,
        gems: [
          { name: 'Tempest Flurry', game_id: 'Metadata/Items/Gems/SkillGemTempestFlurry', support: false, enabled: true, level: 20, at_levels: p.levels.map((l) => ({ gem_level: Math.min(20, Math.ceil(l / 5)), str: 0, dex: l, int: Math.round(l / 2) })) },
          { name: 'Brutality II', support: true, enabled: true, level: 1, at_levels: p.levels.map(() => ({ gem_level: 1, str: 0, dex: 0, int: 0 })) },
        ],
      },
      { index: 2, label: 'Late skill', enabled: true, is_main: false, gems: [{ name: 'Late Skill', support: false, enabled: true, level: 10, at_levels: p.levels.map((l) => (l >= 40 ? { gem_level: 5, str: 30, dex: 0, int: 0 } : false)) }] },
    ],
    levels: p.levels,
    importance_truncated: false,
    time_ms: 120,
  }),
  export_build_planner: (p) => exportReply(p, { version: '0_5', ids: true }),
  export_build_planner_convert: (p) => exportReply(p, { version: p.convert_tree === 'latest' ? '1_0' : p.convert_tree, ids: p.convert_tree !== 'latest', converted: true }),
};

function exportReply(p, { version, ids, converted }) {
  const passives = ids ? SEQUENCE.slice(0, 5).map((n) => ({ id: n.sid, weapon_set: 0 })) : SEQUENCE.slice(0, 5).map((n) => ({ id: n.name, weapon_set: 0 }));
  const json = JSON.stringify({ name: p.name || 'Unnamed', author: p.author, ascendancy: 'Warrior1', passives, skills: [{ id: 'Metadata/Items/Gems/SkillGemTempestFlurry', support_skills: ['Metadata/Items/Gems/SupportGemBrutalityTwo'] }], inventory_slots: [] }, null, 2);
  return {
    json,
    file_name: `${p.name || 'Unnamed'} [${version.replace('_', '.')}].build`,
    tree_version: version,
    latest_tree_version: '1_0',
    main_passives_in_tree: 5,
    passives_without_game_id: 0,
    passive_ids_equal_names: ids ? 0 : 5,
    passive_ids: Object.fromEntries((ids ? SEQUENCE.slice(0, 5).map((n) => [n.sid, n.id]) : SEQUENCE.slice(0, 5).map((n) => [n.name, n.id]))),
    tree_versions: ['0_1', '0_2', '0_3', '0_4', '0_5', '1_0'],
    ...(converted ? { converted: { from: '0_3', to: version, passives_before: 6, passives_after: 5 } } : {}),
    selection: { tree_set: 1, skill_set: 1, item_set: 1 },
    sets: { trees: [{ id: 1, title: 'Default', tree_version: version, active: true }], skill_sets: [], item_sets: [] },
  };
}

function fakeWorker({ raw = BASE, lua = LUA } = {}) {
  const calls = [];
  const info = { class: 'Warrior', ascendancy: 'Titan', level: 90, main_socket_group: 1, main_skill_identity: { display_label: 'Tempest Flurry', gems: ['Tempest Flurry'] }, primary_metric: 'CombinedDPS' };
  const equipment = [
    { slot: 'Weapon 1', equipped: true, name: 'Storm Staff, Quarterstaff', base_name: 'Quarterstaff', rarity: 'RARE', type: 'Staff' },
    { slot: 'Ring 1', equipped: true, name: 'Old Loop, Ruby Ring', base_name: 'Ruby Ring', rarity: 'RARE', type: 'Ring' },
    { slot: 'Boots', equipped: true, name: 'Quickslip Shoes', base_name: 'Quickslip Shoes', rarity: 'NORMAL', type: 'Boots' },
  ];
  return {
    calls,
    getStatus: () => ({ state: 'fake', running: true }),
    async shutdown() {},
    async request(method, params) {
      calls.push({ method, params });
      if (method === 'copilot_session') return { ok: true, data: { build: info, metrics: { ...raw }, equipment, slots: equipment.map((e) => e.slot), presets: {}, host_ms: 1 } };
      if (method === 'copilot_bridge' && params.method === 'parse_item') {
        if (!/Ring/.test(params.params.item_raw)) return { ok: false, code: 'ITEM_PARSE_FAILED', error: 'cannot parse' };
        return { ok: true, data: { result: { compatible_slots: ['Ring 1', 'Ring 2'], item: { name: 'Storm Coil, Sapphire Ring', base_name: 'Sapphire Ring', rarity: 'RARE', type: 'Ring' } } } };
      }
      if (method === 'copilot_bridge' && params.method === 'evaluate_item_slots') {
        const boost = /\+99 to maximum Life/.test(params.params.item_raw) ? 300 : /Corroded/.test(params.params.item_raw) ? -100 : 100;
        const slots = params.params.slots.map((slot) => ({ slot, slot_item: equipment.find((e) => e.slot === slot), candidate: { metrics: { ...raw, Life: raw.Life + boost, TotalEHP: raw.TotalEHP + boost * 10, CombinedDPS: raw.CombinedDPS + (slot === 'Ring 1' ? 0 : -5) } } }));
        return { ok: true, data: { result: { baseline: { metrics: { ...raw } }, slots } } };
      }
      if (method === 'copilot_lua' && lua[params.method]) return { ok: true, data: { result: lua[params.method](params.params || {}), host_ms: 1 } };
      return { ok: false, code: 'UNKNOWN', error: `fake worker: ${method} ${params?.method || ''}` };
    },
  };
}

const fakeKnowledge = {
  getSkillGem(name) {
    if (name === 'Brutality II') return { name, name_pt: 'Brutalidade II', tier: 2, tags: 'Physical' };
    if (name === 'Hungry Lineage') return { name, tier: 0, tags: 'Lineage' };
    throw Object.assign(new Error('not found'), { code: 'NOT_FOUND' });
  },
};
const fakeMarket = {
  calls: [],
  async convert({ amount, from, to }) {
    this.calls.push({ amount, from, to });
    if (/mirror/i.test(from)) throw Object.assign(new Error('No exchange price for "mirror".'), { code: 'NOT_FOUND' });
    const rate = /div/i.test(from) && /ex/i.test(to) ? 100 : 1;
    return { amount, from, to, result: amount * rate, rate, source: 'fake-market', as_of: '2026-12-14T00:00:00.000Z', confidence: 'high' };
  },
};

async function newCopilot({ worker = fakeWorker(), knowledge, market } = {}) {
  const dataDir = fs.mkdtempSync(path.join(TMP, 'cp-'));
  const extraServices = {};
  if (knowledge) extraServices.knowledge = knowledge;
  if (market) extraServices.market = market;
  // knowledge/market: false = only the fakes given here (createCopilot would build the real ones, and the market goes to the network).
  const c = createCopilot({ dataDir, pobPath: FAKE_POB, extraServices, knowledge: false, market: false, engineOptions: { worker, env: {}, discover: false } });
  const imp = await c.toolbox.call('import_build', { input: TITAN });
  assert.equal(imp.ok, true, JSON.stringify(imp));
  return { c, worker, dataDir };
}
const luaCalls = (worker, method) => worker.calls.filter((x) => x.method === 'copilot_lua' && x.params.method === method);

// =====================================================================================================================
await test('plan group loads its 16 tools next to the other groups', async () => {
  const { c } = await newCopilot();
  const g = c.toolbox.groups().find((x) => x.name === 'plan');
  assert.equal(g.status, 'loaded');
  assert.equal(g.tools, 16);
  const names = c.toolbox.list().map((t) => t.name);
  for (const n of ['optimize_supports', 'suggest_passives', 'rank_upgrade_candidates', 'diagnose_build', 'create_progression_plan', 'get_progression_plan', 'update_progression_plan', 'export_build_planner', 'save_build_planner_file', 'simulate_progression', 'scale_stats', 'rank_reference_changes', 'audit_gear', 'audit_passives', 'list_not_calculated', 'explain_stat']) assert.ok(names.includes(n), n);
  await c.shutdown();
});

await test('mutating Lua searches are unloaded by the host; read-only ones are not', () => {
  for (const m of ['support_search', 'passive_search', 'export_build_planner_convert']) assert.ok(LUA_MUTATING.has(m), m);
  for (const m of ['plan_data', 'export_build_planner']) assert.ok(!LUA_MUTATING.has(m), m);
});

await test('schemas: points required, confirm required, bad tree version rejected', async () => {
  const { c } = await newCopilot();
  let r = await c.toolbox.call('suggest_passives', {});
  assert.equal(r.code, CODES.INVALID_ARGS);
  r = await c.toolbox.call('save_build_planner_file', { content: '{"name":"x"}' });
  assert.equal(r.code, CODES.INVALID_ARGS);
  r = await c.toolbox.call('export_build_planner', { convert_tree: '../x' });
  assert.equal(r.code, CODES.INVALID_ARGS);
  r = await c.toolbox.call('optimize_supports', { objective: 'speed' });
  assert.equal(r.code, CODES.INVALID_ARGS);
  await c.shutdown();
});

await test('plan tools without the engine answer UNAVAILABLE', async () => {
  const tb = createToolbox({ groups: ['plan'], services: {} });
  for (const [name, args] of [['diagnose_build', {}], ['optimize_supports', {}], ['create_progression_plan', {}]]) {
    const r = await tb.call(name, args);
    assert.equal(r.code, CODES.UNAVAILABLE, name);
  }
});

await test('optimize_supports: one row per family, gains vs base, combos, search report', async () => {
  const { c, worker } = await newCopilot({ knowledge: fakeKnowledge });
  const r = await c.toolbox.call('optimize_supports', { top: 5 });
  assert.equal(r.ok, true, JSON.stringify(r));
  const d = r.data;
  const sent = luaCalls(worker, 'support_search')[0].params.params;
  assert.equal(sent.metric, d.damage_metric.field, 'the search ranks by the build\'s own primary metric');
  assert.equal(sent.objective, 'damage');
  assert.equal(sent.time_limit_ms, 20000);
  assert.equal(sent.max_candidates, 300);
  assert.equal(sent.combo, true);
  assert.ok(sent.fields.includes('TotalEHP') && sent.fields.includes(sent.metric));
  assert.deepEqual(d.ranking.map((x) => x.name), ['Brutality II', 'Hungry Lineage', 'Shared Gem']);
  assert.equal(d.ranking[0].other_tiers_evaluated, 1);
  assert.equal(d.ranking[0].damage.pct, 30);
  assert.equal(d.ranking[0].score_pct, 30);
  assert.equal(d.ranking[0].catalog.name_pt, 'Brutalidade II');
  assert.deepEqual(d.ranking[0].warnings, [], 'spirit already over-reserved in the base is not the candidate\'s fault');
  const lineage = d.ranking[1];
  assert.ok(lineage.warnings.some((w) => w.startsWith('LINEAGE_SUPPORT')));
  assert.ok(lineage.warnings.some((w) => w.startsWith('SPIRIT_OVER_RESERVED: unreserved spirit -50')));
  assert.ok(d.ranking[2].warnings.some((w) => w.startsWith('ALSO_USED_IN')));
  assert.equal(d.combos[0].name, 'Brutality II + Hungry Lineage');
  assert.deepEqual(d.combos[0].replaces, ['Weak Support', 'Strong Support']);
  assert.equal(d.current_supports[0].name, 'Weak Support');
  assert.equal(d.current_supports[0].adds_damage_pct, -4.76);
  assert.equal(d.search.candidates_evaluated, 129);
  assert.equal(d.search.singles_evaluated, 119);
  assert.equal(d.search.pairs_evaluated, 10);
  assert.equal(d.search.candidates_considered, 120);
  assert.equal(d.search.same_simulation_config, true);
  assert.equal(d.search.note, NOT_GLOBAL_NOTE);
  assert.match(d.search.note, /not a global optimum/);
  assert.ok(d.warnings.some((w) => w.startsWith('FULL_GROUP')));
  assert.ok(d.assumptions && d.source && d.as_of);
  await c.shutdown();
});

await test('optimize_supports works without the catalog and says so', async () => {
  const { c } = await newCopilot();
  const r = await c.toolbox.call('optimize_supports', { objective: 'balanced', time_limit_s: 5 });
  assert.equal(r.ok, true);
  assert.equal(r.data.ranking[0].catalog, undefined);
  assert.match(r.data.search.catalog, /unavailable/);
  assert.equal(r.data.search.time_limit_ms, 5000);
  await c.shutdown();
});

await test('suggest_passives: measured gains per step, alternatives, points left, not covered', async () => {
  const { c, worker } = await newCopilot();
  const r = await c.toolbox.call('suggest_passives', { points: 5, attribute: 'dex', exclude: [77] });
  assert.equal(r.ok, true, JSON.stringify(r));
  const d = r.data;
  const sent = luaCalls(worker, 'passive_search')[0].params.params;
  assert.equal(sent.points, 5);
  assert.equal(sent.attribute, 'dex');
  assert.deepEqual(sent.exclude, [77]);
  assert.equal(sent.max_candidates, 250);
  assert.equal(sent.verify_top, 6, 'the best estimated candidates of each step are measured for real');
  assert.equal(d.search.full_measurements, 14);
  assert.equal(d.search.estimates_not_confirmed, 1);
  assert.match(d.search.numbers, /full PoB2 measurement/);
  assert.equal(d.steps.length, 2);
  assert.equal(d.steps[0].damage.pct, 10);
  assert.equal(d.steps[0].score_per_point_pct, 5);
  assert.equal(d.steps[1].damage.pct, 4.55, 'second step is measured from the first step, not from the base');
  assert.equal(d.steps[1].points_spent, 3);
  assert.equal(d.total.damage.pct, 15);
  assert.equal(d.alternatives_first_step[1].target.name, 'Far Keystone');
  assert.equal(d.alternatives_first_step[0].defense_pct, null);
  assert.equal(sent.include_keystones, false, 'keystones are left out by default');
  assert.equal(sent.max_tradeoff, 0.05, 'default trade-off limit: 5%');
  assert.equal(d.include_keystones, false);
  assert.equal(d.tradeoff_limit_pct, 5);
  assert.ok(d.not_covered.some((n) => /^Keystones are not targets/.test(n)));
  assert.equal(d.steps[1].max_hit.type, 'physical', 'every step shows the worst max hit change');
  assert.equal(d.steps[1].max_hit.pct, -2.5);
  assert.equal(d.total.max_hit.pct, -2.5);
  assert.equal(d.strong_tradeoffs.length, 1);
  const glass = d.strong_tradeoffs[0];
  assert.equal(glass.target.name, 'Glass Notable');
  assert.equal(glass.damage_pct, 8);
  assert.deepEqual(glass.drops, [{ metric: 'defense', pct: -32.9 }, { metric: 'max_hit', pct: -50, type: 'physical' }]);
  assert.equal(glass.reason, 'drops EHP -32.9%, max physical hit -50% (limit 5%)');
  assert.ok(d.warnings.some((w) => w.startsWith('STRONG_TRADEOFFS: 1 candidate')));
  assert.ok(!d.steps.some((st) => st.target.name === 'Glass Notable'), 'a strong trade-off is never a step');
  assert.ok(d.warnings.some((w) => w.startsWith('POINTS_LEFT: 2 of 5')));
  assert.ok(d.not_covered.length >= 5);
  assert.equal(d.path_attribute_choice, 'dex (requested)');
  assert.equal(d.search.stop_reason, 'NO_POSITIVE_GAIN');
  assert.equal(d.search.candidates_capped, true);
  await c.shutdown();
});

await test('suggest_passives: include_keystones and max_tradeoff_pct reach the engine; the limit is clamped', async () => {
  const { c, worker } = await newCopilot();
  let r = await c.toolbox.call('suggest_passives', { points: 2, include_keystones: true, max_tradeoff_pct: 12, objective: 'balanced' });
  assert.equal(r.ok, true, JSON.stringify(r));
  let sent = luaCalls(worker, 'passive_search').at(-1).params.params;
  assert.equal(sent.include_keystones, true);
  assert.equal(sent.max_tradeoff, 0.12);
  assert.equal(sent.objective, 'balanced');
  assert.ok(r.data.not_covered.some((n) => /^Keystone drawbacks/.test(n)));
  assert.match(r.data.strong_tradeoffs[0].reason, /limit 12%/);
  r = await c.toolbox.call('suggest_passives', { points: 2, max_tradeoff_pct: 150 });
  assert.equal(r.code, CODES.INVALID_ARGS, 'the schema caps the limit at 100');
  await c.shutdown();
});

await test('rank_upgrade_candidates: ranking, conversion, gain per currency, budget, Pareto, failures', async () => {
  const { c } = await newCopilot({ market: fakeMarket });
  const better = RING.replace(/\+\d+ to maximum Life/, '+99 to maximum Life');
  const r = await c.toolbox.call('rank_upgrade_candidates', {
    items: [
      { text: RING, label: 'cheap ring', price: { amount: 2, currency: 'ex' } },
      { text: better, label: 'divine ring', price: { amount: 1, currency: 'div' } },
      { text: 'Rarity: Rare\nNot An Item\nSomething', label: 'junk' },
      { text: RING, label: 'mirror ring', price: { amount: 1, currency: 'mirror' } },
      { text: `${RING}\nCorroded`, label: 'worse ring', price: { amount: 1, currency: 'ex' } },
    ],
    budget: { amount: 50, currency: 'exalted orb' },
    objective: 'defense',
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  const d = r.data;
  assert.equal(d.currency.target, 'exalted orb');
  assert.equal(d.currency.budget_in_target, 50);
  assert.equal(d.ranking[0].label, 'divine ring');
  assert.equal(d.ranking[0].price.in_target, 100);
  assert.equal(d.ranking[0].within_budget, false);
  const cheap = d.ranking.find((x) => x.label === 'cheap ring');
  assert.equal(cheap.within_budget, true);
  assert.ok(cheap.gain_per_unit > 0);
  assert.equal(d.best_gain_per_currency[0].label, 'cheap ring');
  assert.equal(d.ranking.find((x) => x.label === 'mirror ring').price.conversion_error, 'NOT_FOUND');
  assert.deepEqual(d.failed.map((f) => f.label), ['junk']);
  assert.deepEqual(d.pareto_front.items.map((p) => p.label).sort(), ['cheap ring', 'divine ring'], 'the cheapest ring is worse than the current gear: not a choice');
  assert.equal(d.ranking.at(-1).label, 'worse ring');
  assert.equal(d.search.candidates_evaluated, 4);
  assert.equal(d.search.candidates_considered, 5);
  await c.shutdown();
});

await test('rank_upgrade_candidates without the market: no conversion, warning', async () => {
  const { c } = await newCopilot();
  const r = await c.toolbox.call('rank_upgrade_candidates', { items: [{ text: RING, price: { amount: 1, currency: 'div' } }, { text: RING, price: { amount: 3, currency: 'ex' } }], currency: 'ex' });
  assert.equal(r.ok, true);
  assert.equal(r.data.ranking.find((x) => x.price.currency === 'div').price.conversion_error, 'MARKET_UNAVAILABLE');
  assert.ok(r.data.warnings.some((w) => w.startsWith('MARKET_UNAVAILABLE')));
  await c.shutdown();
});

await test('diagnose_build: prioritized problems with numbers and basis', async () => {
  const { c } = await newCopilot();
  const r = await c.toolbox.call('diagnose_build', {});
  assert.equal(r.ok, true, JSON.stringify(r));
  const p = r.data.problems;
  assert.equal(p[0].severity, 'critical');
  assert.equal(p[0].code, 'OVER_RESERVED');
  assert.deepEqual(p.map((x) => x.priority), p.map((_, i) => i + 1));
  const sev = { critical: 0, high: 1, medium: 2, low: 3 };
  for (let i = 1; i < p.length; i++) assert.ok(sev[p[i - 1].severity] <= sev[p[i].severity]);
  const cold = p.find((x) => x.code === 'RESIST_BELOW_CAP');
  assert.deepEqual([cold.evidence.element, cold.evidence.missing, cold.severity, cold.basis], ['cold', 5, 'low', 'engine']);
  const weak = p.filter((x) => x.code === 'WEAK_DAMAGE_TYPE').map((x) => x.evidence.type).sort();
  assert.deepEqual(weak, ['chaos', 'physical']);
  assert.equal(p.find((x) => x.code === 'LOW_POOL').basis, 'heuristic');
  assert.ok(p.some((x) => x.code === 'EMPTY_SLOT' && x.evidence.slot === 'Body Armour' && x.severity === 'high'));
  assert.ok(!p.some((x) => x.code === 'EMPTY_SLOT' && x.evidence.slot === 'Weapon 2'), 'a quarterstaff is two-handed');
  assert.equal(r.data.summary.critical, 1);
  assert.ok(r.data.not_checked.length > 0);
  await c.shutdown();
});

await test('diagnoseSnapshot: unmet attributes and mana cost above the pool are critical', () => {
  const engine = { helpers: { metrics: require('../main/src/copilot/engine/metrics.cjs') } };
  const raw = { ...BASE, SpiritUnreserved: 5, ReqStr: 130, ManaCost: 500, ManaUnreserved: 100, ManaLeechGainRate: 0 };
  const p = diagnoseSnapshot(engine, { raw, info: { primary_metric: 'CombinedDPS' }, equipment: [], build: {} });
  const critical = p.filter((x) => x.severity === 'critical').map((x) => x.code);
  assert.deepEqual(critical.sort(), ['ATTRIBUTE_REQUIREMENT_UNMET', 'MANA_COST_ABOVE_POOL']);
  assert.equal(p.find((x) => x.code === 'ATTRIBUTE_REQUIREMENT_UNMET').evidence.missing, 30);
});

await test('requirementWarnings: only what the change makes worse', () => {
  const before = { Str: 100, ReqStr: 110, SpiritUnreserved: -10, ManaCost: 10, ManaUnreserved: 100 };
  assert.deepEqual(requirementWarnings({ ...before }, '', before), []);
  const worse = requirementWarnings({ ...before, ReqStr: 130, SpiritUnreserved: -20, ManaCost: 200 }, '', before);
  assert.equal(worse.length, 3);
  assert.equal(requirementWarnings({ ...before }).length, 2, 'without before every problem shows');
});

await test('Pareto front and currency names', () => {
  const rows = [{ dmg: 10, def: 0, cost: 5 }, { dmg: 5, def: 5, cost: 5 }, { dmg: 4, def: 4, cost: 6 }, { dmg: 0, def: 0, cost: 1 }];
  assert.deepEqual(paretoFront(rows, { withCost: true }).map((r) => r.dmg), [10, 5, 0]);
  assert.deepEqual(paretoFront(rows, { withCost: false }).map((r) => r.dmg), [10, 5]);
  assert.equal(canonicalCurrency('Ex'), 'exalted orb');
  assert.equal(canonicalCurrency('orbe divino'), 'divine orb');
  assert.equal(canonicalCurrency('Mirror of Kalandra'), 'mirror of kalandra');
});

await test('checkpoints: levels, points, weapon-set nodes, bonus points', () => {
  assert.deepEqual(checkpointLevels(undefined, 50), [12, 24, 36, 48, 50]);
  assert.deepEqual(checkpointLevels([30, 10, 10, 200, 1], 40), [10, 30, 40]);
  assert.deepEqual(checkpointLevels([], 5), [5]);
  assert.equal(bonusAt(1, 24), 0);
  assert.equal(bonusAt(65, 24), 24);
  assert.equal(bonusAt(90, 24), 24);
  assert.equal(bonusAt(33, 24), 12);
  const target = { equipment: [{ slot: 'Weapon 1', name: 'Storm Staff', base: 'Quarterstaff', rarity: 'RARE' }] };
  const data = LUA.plan_data({ levels: [10, 20, 30] });
  const cps = buildCheckpoints(data, { levels: [10, 20, 30], bonus: 0, target, diagnosis: [], tiers: { 'Brutality II': 2 } });
  assert.deepEqual(cps.map((c) => c.passive_points), [9, 19, 29]);
  assert.deepEqual(cps.map((c) => c.passives.count), [9, 10, 11]);
  assert.equal(cps[2].passives.weapon_set_count, 1, 'node 20 is weapon set: it does not use a point');
  assert.deepEqual(cps[0].passives.notables_and_keystones, []);
  assert.deepEqual(cps[1].passives.notables_and_keystones, ['Notable 9']);
  assert.deepEqual(cps[2].passives.notables_and_keystones, ['Notable 19', 'Notable 29']);
  assert.equal(cps[0].passives.new[0].sid, 'node0');
  assert.equal(cps[0].attribute_nodes_so_far.str, 1);
  assert.deepEqual(cps.map((c) => c.gems.groups.length), [1, 1, 1]);
  assert.equal(cps[0].gems.groups[0].supports[0].tier, 2);
  assert.deepEqual(cps[0].attribute_needs_from_gems, { str: 0, dex: 10, int: 5 });
  assert.equal(cps[0].phase, 'campaign');
  assert.ok(cps[0].gear_priorities.some((g) => /Quarterstaff/.test(g.text)));
});

await test('progression plan: create, read, update, regenerate keeps notes', async () => {
  const { c, dataDir, worker } = await newCopilot({ knowledge: fakeKnowledge });
  const r = await c.toolbox.call('create_progression_plan', { title: 'Meu plano' });
  assert.equal(r.ok, true, JSON.stringify(r));
  const plan = r.data.plan;
  assert.match(plan.id, /^plan-[a-z0-9-]+-1$/);
  assert.equal(plan.title, 'Meu plano');
  assert.deepEqual(plan.assumptions.checkpoint_levels, [12, 24, 36, 48, 60, 70, 80, 90]);
  assert.equal(plan.assumptions.bonus_points_inferred, 0);
  assert.equal(plan.checkpoints.at(-1).passive_points, 29);
  assert.equal(plan.checkpoints.reduce((n, cp) => n + cp.passives.count, 0), 30);
  assert.ok(plan.provenance.engine.length && plan.provenance.heuristic.length && plan.provenance.not_covered.length);
  assert.equal(plan.key_nodes_worth[0].name, 'Notable 9');
  assert.equal(plan.key_nodes_worth[0].damage_lost_pct, 12);
  assert.ok(plan.checkpoints[3].gems.newly_usable.includes('Late Skill'));
  assert.ok(fs.existsSync(path.join(dataDir, 'copilot', 'plans', `${plan.id}.json`)));
  assert.deepEqual(luaCalls(worker, 'plan_data')[0].params.params.levels, [12, 24, 36, 48, 60, 70, 80, 90]);

  let g = await c.toolbox.call('get_progression_plan', {});
  assert.equal(g.data.plan.id, plan.id);
  g = await c.toolbox.call('get_progression_plan', { list: true });
  assert.equal(g.data.plans.length, 1);
  g = await c.toolbox.call('get_progression_plan', { plan: 'plan-nope-1' });
  assert.equal(g.code, CODES.NOT_FOUND);

  let u = await c.toolbox.call('update_progression_plan', { plan: plan.id, current_level: 30, checkpoints: [{ index: 2, done: true, notes: 'ok' }] });
  assert.equal(u.ok, true, JSON.stringify(u));
  assert.equal(u.data.current_checkpoint.index, 3);
  assert.equal(u.data.plan.revision, 2);
  assert.deepEqual(u.data.changes, ['current_level 30', 'checkpoint 2 done=true', 'checkpoint 2 notes']);
  u = await c.toolbox.call('update_progression_plan', { plan: plan.id, checkpoints: [{ index: 19 }] });
  assert.equal(u.code, CODES.INVALID_ARGS);
  u = await c.toolbox.call('update_progression_plan', { plan: plan.id });
  assert.equal(u.code, CODES.INVALID_ARGS);
  u = await c.toolbox.call('update_progression_plan', { plan: plan.id, checkpoint_levels: [24, 50], bonus_points: 4 });
  assert.equal(u.ok, true, JSON.stringify(u));
  assert.deepEqual(u.data.plan.checkpoints.map((cp) => cp.level_to), [24, 50, 90]);
  assert.equal(u.data.plan.checkpoints[0].notes, 'ok', 'checkpoint ending at 24 keeps its notes');
  assert.equal(u.data.plan.checkpoints[0].done, true);
  assert.equal(u.data.plan.assumptions.bonus_points, 4);
  assert.ok(u.data.warnings.some((w) => w.startsWith('BONUS_POINTS')));
  assert.equal(u.data.plan.history.length, 2);
  await c.shutdown();
});

await test('export_build_planner: PoB2 content, level intervals from a plan, tree warnings', async () => {
  const docs = path.join(TMP, 'docs-export');
  fs.mkdirSync(path.join(docs, 'BuildPlanner'), { recursive: true });
  process.env.LODESTAR_BUILDPLANNER_DIR = path.join(docs, 'BuildPlanner');
  try {
    const { c, worker } = await newCopilot();
    const plan = (await c.toolbox.call('create_progression_plan', {})).data.plan;
    let r = await c.toolbox.call('export_build_planner', { name: 'Meu Titan', author: 'eu', plan: plan.id });
    assert.equal(r.ok, true, JSON.stringify(r));
    const d = r.data;
    assert.equal(d.file_name, 'Meu Titan [0.5].build');
    assert.equal(d.suggested_path, path.join(docs, 'BuildPlanner', 'Meu Titan [0.5].build'));
    assert.equal(d.file_exists, false);
    const content = JSON.parse(d.content);
    assert.deepEqual(content.passives[0], { id: 'node0', weapon_set: 0, level_interval: [1, 100] });
    assert.equal(d.summary.passives_with_level_interval, 5);
    assert.ok(d.warnings.some((w) => w.startsWith('LEVEL_INTERVALS_FROM_PLAN: 5')));
    assert.equal(d.format.version, '1 (experimental)');
    assert.match(d.next_step, /Nothing was written/);
    assert.equal(luaCalls(worker, 'export_build_planner')[0].params.params.name, 'Meu Titan');

    r = await c.toolbox.call('export_build_planner', { convert_tree: 'latest' });
    assert.equal(r.ok, true);
    assert.equal(luaCalls(worker, 'export_build_planner_convert')[0].params.params.convert_tree, 'latest');
    assert.ok(r.data.warnings.some((w) => w.startsWith('TREE_CONVERTED')));
    assert.ok(r.data.warnings.some((w) => w.startsWith('PASSIVE_IDS_ARE_NAMES') && /2728/.test(w)));
    assert.equal(r.data.tree.passive_ids_equal_names, 5);
    await c.shutdown();
  } finally {
    delete process.env.LODESTAR_BUILDPLANNER_DIR;
  }
});

await test('export_build_planner: a tree without game ids says how to fix it', async () => {
  const lua = { ...LUA, export_build_planner: (p) => ({ ...exportReply(p, { version: '0_3', ids: true }), json: JSON.stringify({ name: 'x', passives: [], skills: [] }), passives_without_game_id: 6, main_passives_in_tree: 6, passive_ids: {} }) };
  const { c } = await newCopilot({ worker: fakeWorker({ lua }) });
  const r = await c.toolbox.call('export_build_planner', {});
  assert.equal(r.ok, true);
  assert.ok(r.data.warnings.some((w) => w.startsWith('TREE_WITHOUT_GAME_IDS: passive tree 0_3') && /convert_tree/.test(w)));
  assert.equal(r.data.tree.passives_in_file, 0);
  await c.shutdown();
});

await test('save_build_planner_file: confirmation, conflict, overwrite with backup', async () => {
  const { c, dataDir } = await newCopilot();
  const dir = fs.mkdtempSync(path.join(TMP, 'bp-'));
  const content = JSON.stringify({ name: 'Meu Titan', passives: ['a'], skills: [] });
  let r = await c.toolbox.call('save_build_planner_file', { content, directory: dir, confirm: false });
  assert.equal(r.code, CODES.INVALID_ARGS);
  assert.equal(r.details.reason, 'CONFIRMATION_REQUIRED');
  assert.deepEqual(fs.readdirSync(dir), []);
  r = await c.toolbox.call('save_build_planner_file', { content, directory: dir, confirm: true, file_name: 'Meu Titan [0.5]' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.path, path.join(dir, 'Meu Titan [0.5].build'));
  assert.equal(r.data.overwritten, false);
  assert.equal(JSON.parse(fs.readFileSync(r.data.path, 'utf8')).name, 'Meu Titan');
  const changed = JSON.stringify({ name: 'Meu Titan', passives: ['b'] });
  r = await c.toolbox.call('save_build_planner_file', { content: changed, directory: dir, confirm: true, file_name: 'Meu Titan [0.5]' });
  assert.equal(r.code, CODES.CONFLICT);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'Meu Titan [0.5].build'), 'utf8')).passives, ['a'], 'not replaced without overwrite');
  r = await c.toolbox.call('save_build_planner_file', { content: changed, directory: dir, confirm: true, overwrite: true, file_name: 'Meu Titan [0.5]' });
  assert.equal(r.ok, true);
  assert.equal(r.data.overwritten, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'Meu Titan [0.5].build'), 'utf8')).passives, ['b']);
  assert.ok(r.data.backup_path.startsWith(path.join(dataDir, 'copilot', 'planner-backups')));
  assert.deepEqual(JSON.parse(fs.readFileSync(r.data.backup_path, 'utf8')).passives, ['a']);
  assert.deepEqual(fs.readdirSync(dir), ['Meu Titan [0.5].build'], 'no temp files left in the game folder');
  for (const [args, code] of [
    [{ content: 'not json', directory: dir, confirm: true }, CODES.INVALID_ARGS],
    [{ content: '[1,2]', directory: dir, confirm: true }, CODES.INVALID_ARGS],
    [{ content: '{"passives":[]}', directory: dir, confirm: true }, CODES.INVALID_ARGS],
    [{ content: '{"name":"x","skills":{}}', directory: dir, confirm: true }, CODES.INVALID_ARGS],
    [{ content, directory: 'relative/dir', confirm: true }, CODES.INVALID_ARGS],
    [{ content, directory: path.join(dir, 'missing'), confirm: true }, CODES.NOT_FOUND],
  ]) {
    r = await c.toolbox.call('save_build_planner_file', args);
    assert.equal(r.code, code, JSON.stringify(args));
  }
  await c.shutdown();
});

await test('BuildPlanner folder: Documents first where the game folder exists; never invents it', async () => {
  const home = fs.mkdtempSync(path.join(TMP, 'home-'));
  const oneDrive = path.join(home, 'OneDrive');
  let where = resolvePlannerDir({ USERPROFILE: home, OneDrive: oneDrive }, home);
  assert.equal(where.game_folder_exists, false);
  assert.equal(where.dir, path.join(home, 'Documents', 'My Games', 'Path of Exile 2', 'BuildPlanner'));
  fs.mkdirSync(path.join(oneDrive, 'Documents', 'My Games', 'Path of Exile 2'), { recursive: true });
  where = resolvePlannerDir({ USERPROFILE: home, OneDrive: oneDrive }, home);
  assert.equal(where.game_folder_exists, true);
  assert.equal(where.dir, path.join(oneDrive, 'Documents', 'My Games', 'Path of Exile 2', 'BuildPlanner'));
  assert.equal(where.dir_exists, false);

  const { saveBuildPlannerFile } = require('../main/src/copilot/planner/build-planner.cjs');
  const ctx = { services: {} };
  const out = saveBuildPlannerFile(ctx, { content: '{"name":"a/b:c"}', confirm: true }, { env: { USERPROFILE: home, OneDrive: oneDrive }, homedir: home });
  assert.equal(out.path, path.join(where.dir, 'a-b-c.build'), 'BuildPlanner created inside the existing game folder; name sanitized');
  assert.throws(() => saveBuildPlannerFile(ctx, { content: '{"name":"x"}', confirm: true }, { env: { USERPROFILE: path.join(home, 'nobody') }, homedir: path.join(home, 'nobody') }), (e) => e.code === CODES.UNAVAILABLE);
});

await test('file names and content checks', () => {
  assert.equal(safeFileName('My Build [0.5]'), 'My Build [0.5].build');
  assert.equal(safeFileName('x.build'), 'x.build');
  assert.equal(safeFileName('a\\b|c?.build'), 'a-b-c-.build');
  assert.equal(safeFileName(''), 'Unnamed.build');
  assert.throws(() => parseContent(''), (e) => e.code === CODES.INVALID_ARGS);
  const obj = { name: 'x', passives: ['s1', { id: 's2', weapon_set: 1 }, 's3'] };
  const n = applyPlanLevels(obj, { checkpoints: [{ level_from: 13, passives: { new: [{ id: 2 }, { id: 1 }] } }] }, { s1: 1, s2: 2 });
  assert.equal(n, 2);
  assert.deepEqual(obj.passives, [{ id: 's1', level_interval: [13, 100] }, { id: 's2', weapon_set: 1, level_interval: [13, 100] }, 's3']);
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`test:copilot-plan: ${passed} ok, ${failed} falharam`);
process.exit(failed ? 1 : 0);
