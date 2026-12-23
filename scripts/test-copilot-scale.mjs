// scale_stats (D42) without PoB2: the candidate list of a build, the shape of the table, "not verified", "scales
// little", the stats with no effect, the resistances apart, the scenario and the partial result, over a fake PoB worker
// (canned Lua answers). The real engine is covered by test-copilot-scale-engine.mjs.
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
const { candidatesFor, extraCandidates, resistanceProbes, DEFAULTS, MAX_EXTRA_LINES } = require('../main/src/copilot/optimize/scale.cjs');
const { NOT_GLOBAL_NOTE } = require('../main/src/copilot/optimize/common.cjs');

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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-copilot-scale-'));
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const TITAN = fs.readFileSync(path.join(ROOT, 'scripts', 'fixtures', 'copilot', 'builds', 'warrior-titan.xml'), 'utf8');

const FAKE_POB = path.join(TMP, 'pob');
for (const rel of ['Launch.lua', 'Modules/Main.lua', 'Modules/Build.lua', 'Data/ModItem.lua', 'lua51.dll', 'lua/xml.lua']) {
  fs.mkdirSync(path.dirname(path.join(FAKE_POB, rel)), { recursive: true });
  fs.writeFileSync(path.join(FAKE_POB, rel), '');
}

const BASE = {
  CharacterLevel: 90, CombinedDPS: 1000, TotalDPS: 1000, Life: 2000, LifeUnreserved: 2000, EnergyShield: 100, Mana: 500, ManaUnreserved: 400, Spirit: 100, SpiritUnreserved: 10,
  TotalEHP: 20000, Armour: 0, Evasion: 3000, FireResist: 75, FireResistMax: 75, FireResistTotal: 80, FireResistOverCap: 5, MissingFireResist: 0,
  ColdResist: 70, ColdResistMax: 75, ColdResistTotal: 70, ColdResistOverCap: 0, MissingColdResist: 5, LightningResist: 60, LightningResistMax: 75, LightningResistTotal: 60,
  LightningResistOverCap: 0, MissingLightningResist: 15, ChaosResist: 10, ChaosResistMax: 75, ChaosResistTotal: 10, ChaosResistOverCap: 0, MissingChaosResist: 65,
  Str: 100, Dex: 150, Int: 80, ReqStr: 90, ReqDex: 150, ReqInt: 80,
  PhysicalMaximumHitTaken: 4000, FireMaximumHitTaken: 9000, ColdMaximumHitTaken: 8000, LightningMaximumHitTaken: 6000, ChaosMaximumHitTaken: 3000,
};
const PROFILE = {
  skills: [{ name: 'Tempest Flurry', main: true, flags: ['attack', 'hit', 'melee'] }],
  flags: ['attack', 'hit', 'melee'],
  damage_types: ['physical', 'lightning'],
  minion: false,
  numbers: { CritChance: 5, Life: 2000, EnergyShield: 100, Mana: 500, Evasion: 3000, Armour: 0, BlockChance: 0, Str: 100, Dex: 150, Int: 80 },
};

// What the fake PoB2 answers per stat id; a stat that is not here moved nothing.
const reached = (amount, gain, other = 0, objective = 'damage') => ({
  status: 'reached', amount, gain, damage: objective === 'damage' ? gain : other, defense: objective === 'damage' ? other : gain,
  below: { amount: amount - 1, gain: gain - 0.004 }, exact: true, probes: 3,
});
const ANSWERS = {
  damage: { unit: [0.021, 0], damage: reached(48, 0.1012) },
  attack_speed: { unit: [0.028, 0], damage: reached(18, 0.1056) },
  crit_chance: { unit: [0.02, 0], damage: { status: 'scales_little', stop: 'MAX_AMOUNT', max: 400, best: { amount: 45, gain: 0.0645 }, last: { amount: 400, gain: 0.0645 }, probes: 4 } },
  level_melee: { unit: [0.16, 0.012], damage: { ...reached(1, 0.16, 0.012), below: { amount: 0, gain: 0 } }, defense: { status: 'scales_little', stop: 'MAX_AMOUNT', max: 6, best: { amount: 6, gain: 0.07 }, last: { amount: 6, gain: 0.07 }, probes: 2 } },
  strength: { unit: [0.004, 0.011], damage: { status: 'not_reached', stop: 'TIME_LIMIT', max: 400, best: { amount: 60, gain: 0.03 }, last: { amount: 60, gain: 0.03 }, probes: 2 }, defense: reached(93, 0.1006, 0.04, 'defense') },
  life: { unit: [0, 0.0235], defense: reached(213, 0.1001, 0, 'defense') },
  evasion: { unit: [0, 0.03], defense: { ...reached(280, 0.134, 0, 'defense'), below: { amount: 279, gain: 0.0865 } } },
  max_resistances: { unit: [0, 0.01], defense: { status: 'unconfirmed', amount: 9, gain: 0.0999, damage: 0, defense: 0.0999, below: { amount: 8, gain: 0.09 }, exact: true, probes: 5 } },
};
const scaleLine = (tpl, n) => tpl.replaceAll('{n}', String(n));
const after = (d, e) => ({ ...BASE, CombinedDPS: BASE.CombinedDPS * (1 + d), TotalEHP: BASE.TotalEHP * (1 + e) });

function scaleSearch(p, opts = {}) {
  const rows = [];
  let truncated = false;
  for (const [i, c] of p.candidates.entries()) {
    const line = scaleLine(c.line, c.unit);
    const row = { id: c.id, template: c.line, max: c.max, step: c.step, line };
    rows.push(row);
    if (/Banana|unicorn/.test(c.line)) {
      Object.assign(row, { status: 'unsupported', reason: /unicorn/.test(c.line) ? 'PARTLY_RECOGNIZED' : 'NOT_RECOGNIZED', ...( /unicorn/.test(c.line) ? { unparsed: 'while riding a unicorn' } : {}) });
      continue;
    }
    if (opts.cutAt != null && i >= opts.cutAt) {
      Object.assign(row, { status: 'skipped', reason: 'TIME_LIMIT' });
      truncated = true;
      continue;
    }
    if (/Broken/.test(c.line)) {
      Object.assign(row, { status: 'failed', message: 'calculation failed' });
      continue;
    }
    const a = ANSWERS[c.id] || (/Custom/.test(c.line) ? { unit: [0.05, 0], damage: reached(20, 0.1) } : { unit: [0, 0] });
    row.status = 'measured';
    row.unit = { amount: c.unit, damage: a.unit[0], defense: a.unit[1], after: after(a.unit[0], a.unit[1]) };
    const seek = (s) => (s ? { ...s, ...(s.amount != null ? { line: scaleLine(c.line, s.amount) } : {}) } : { status: 'no_effect' });
    if (p.objectives?.damage !== false) row.damage = seek(a.damage);
    if (p.objectives?.defense !== false) row.defense = seek(a.defense);
  }
  const fixed = (p.fixed || []).map((f) => {
    if (f.id === 'res_chaos' && opts.chaosUnread) return { id: f.id, status: 'unsupported', lines: f.lines.map((line) => ({ line, status: 'unsupported', reason: 'NOT_RECOGNIZED' })) };
    const el = f.id.replace('res_', '');
    const key = el[0].toUpperCase() + el.slice(1);
    const gain = { cold: 0.02, lightning: 0.08, chaos: 0.13, elemental: 0.11 }[el] ?? 0;
    return {
      id: f.id, status: 'measured', damage: 0, defense: gain,
      after: { ...after(0, gain), ...(el === 'elemental' ? {} : { [`${key}Resist`]: BASE[`${key}ResistMax`], [`${key}MaximumHitTaken`]: BASE[`${key}MaximumHitTaken`] * 2 }) },
      lines: f.lines.map((line) => ({ line, status: 'recognized' })),
    };
  });
  return { base: { ...(opts.base || BASE) }, fixed, rows, restored: opts.restored ?? true, metric: p.metric, target: p.target, tolerance: 0, calculations: 77, truncated: truncated || !!opts.truncated, time_ms: 900, time_limit_ms: p.time_limit_ms };
}

function fakeWorker({ raw = BASE, profile = PROFILE, search = {} } = {}) {
  const calls = [];
  const info = { class: 'Warrior', ascendancy: 'Titan', level: 90, main_socket_group: 1, main_skill_identity: { display_label: 'Tempest Flurry', gems: ['Tempest Flurry'] }, primary_metric: 'CombinedDPS' };
  return {
    calls,
    getStatus: () => ({ state: 'fake', running: true }),
    async shutdown() {},
    async request(method, params) {
      calls.push({ method, params });
      if (method === 'copilot_session') return { ok: true, data: { build: info, metrics: { ...raw }, equipment: [], slots: [], presets: {}, host_ms: 1 } };
      if (method === 'copilot_lua' && params.method === 'scale_profile') return { ok: true, data: { result: profile, host_ms: 1 } };
      if (method === 'copilot_lua' && params.method === 'scale_search') return { ok: true, data: { result: scaleSearch(params.params || {}, { base: raw, ...search }), host_ms: 1 } };
      return { ok: false, code: 'UNKNOWN', error: `fake worker: ${method} ${params?.method || ''}` };
    },
  };
}

async function newCopilot(workerOpts) {
  const worker = fakeWorker(workerOpts);
  const dataDir = fs.mkdtempSync(path.join(TMP, 'cp-'));
  const c = createCopilot({ dataDir, pobPath: FAKE_POB, knowledge: false, market: false, engineOptions: { worker, env: {}, discover: false } });
  const imp = await c.toolbox.call('import_build', { input: TITAN });
  assert.equal(imp.ok, true, JSON.stringify(imp));
  return { c, worker };
}
const luaCalls = (worker, method) => worker.calls.filter((x) => x.method === 'copilot_lua' && x.params.method === method);
const ids = (list) => list.map((c) => c.id);

// =====================================================================================================================
await test('scale_stats is one tool of the plan group; its Lua search is not unloaded by the host', async () => {
  const { c } = await newCopilot();
  assert.equal(c.toolbox.groups().find((x) => x.name === 'plan').status, 'loaded');
  const tool = c.toolbox.list().find((t) => t.name === 'scale_stats');
  assert.ok(tool, 'scale_stats is listed');
  // The search takes its probe out itself (error or not): the loaded build stays as it was, so the host keeps it.
  for (const m of ['scale_search', 'scale_profile']) assert.ok(!LUA_MUTATING.has(m), m);
  await c.shutdown();
});

await test('candidatesFor: the list depends on the build', () => {
  const attack = ids(candidatesFor({ flags: ['attack', 'melee'], numbers: { Evasion: 100 } }));
  for (const id of ['damage', 'attack_speed', 'attack_damage', 'melee_damage', 'level_melee', 'added_physical', 'accuracy', 'evasion_pct', 'deflection']) assert.ok(attack.includes(id), id);
  for (const id of ['cast_speed', 'spell_damage', 'level_spell', 'level_projectile', 'projectile_damage', 'minion_damage', 'armour_pct', 'energy_shield_pct', 'block']) assert.ok(!attack.includes(id), id);

  const spell = ids(candidatesFor({ flags: ['spell', 'projectile'], numbers: { EnergyShield: 500, Armour: 10, BlockChance: 20 } }));
  for (const id of ['cast_speed', 'spell_damage', 'level_spell', 'level_projectile', 'projectile_damage', 'energy_shield_pct', 'armour_pct', 'block']) assert.ok(spell.includes(id), id);
  for (const id of ['attack_speed', 'attack_damage', 'added_fire', 'accuracy', 'melee_damage', 'evasion_pct', 'deflection']) assert.ok(!spell.includes(id), id);

  const minion = ids(candidatesFor({ flags: ['minion'], minion: true, numbers: {} }));
  assert.deepEqual(minion.slice(0, 3), ['minion_damage', 'minion_speed', 'level_minion'], 'minion stats come first');
  assert.ok(!minion.includes('attack_speed') && !minion.includes('cast_speed'));

  // No flags read (an unknown skill): nothing is ruled out by the kind of skill.
  const unknown = ids(candidatesFor({}));
  for (const id of ['attack_speed', 'cast_speed', 'level_spell', 'level_melee', 'level_projectile']) assert.ok(unknown.includes(id), id);

  const all = candidatesFor({ flags: ['attack', 'spell', 'projectile', 'melee', 'minion'], minion: true, numbers: { EnergyShield: 1, Evasion: 1, Armour: 1, BlockChance: 1 } });
  assert.equal(new Set(ids(all)).size, all.length, 'ids are unique');
  for (const c of all) {
    assert.ok(c.line.includes('{n}'), c.id);
    assert.ok(c.unit >= 1 && c.max >= c.unit && c.step === 1, c.id);
    assert.ok(['damage', 'defense', 'both'].includes(c.kind), c.id);
  }
  // Flat defenses and every damage type are measured whatever the build has: PoB2 says what they give.
  for (const id of ['armour', 'evasion', 'energy_shield', 'life', 'chaos_damage', 'fire_damage']) assert.ok(attack.includes(id), id);
});

await test('extraCandidates: a line needs {n}; defaults and limits', () => {
  assert.deepEqual(extraCandidates(['  {n}%   increased  Custom Speed ']), [{ id: 'custom_1', line: '{n}% increased Custom Speed', unit: 10, max: 400, step: 1, kind: 'both', custom: true }]);
  assert.deepEqual(extraCandidates([{ line: '+{n} to Custom', unit: 2, max: 9, step: 3 }])[0], { id: 'custom_1', line: '+{n} to Custom', unit: 2, max: 9, step: 3, kind: 'both', custom: true });
  assert.equal(extraCandidates([{ line: '+{n} to Custom', unit: 50, max: 3 }])[0].max, 2000, 'a max below the unit falls back to 40 x unit');
  assert.equal(extraCandidates(Array.from({ length: 20 }, (_, i) => `{n}% Custom ${i}`)).length, MAX_EXTRA_LINES);
  assert.throws(() => extraCandidates(['10% increased Attack Speed']), (e) => e.code === CODES.INVALID_ARGS && e.details.reason === 'line-without-amount' && e.details.index === 1);
  assert.deepEqual(extraCandidates(undefined), []);
});

await test('scale_stats without the engine answers UNAVAILABLE', async () => {
  const tb = createToolbox({ groups: ['plan'], services: {} });
  assert.equal((await tb.call('scale_stats', {})).code, CODES.UNAVAILABLE);
});

await test('schema: bad objective, target, line and time limit are refused before PoB2 is asked', async () => {
  const { c, worker } = await newCopilot();
  for (const args of [{ objective: 'speed' }, { target_pct: 0 }, { target_pct: 80 }, { time_limit_s: 600 }, { lines: ['x'] }, { lines: [{ unit: 5 }] }, { nope: 1 }]) {
    assert.equal((await c.toolbox.call('scale_stats', args)).code, CODES.INVALID_ARGS, JSON.stringify(args));
  }
  const r = await c.toolbox.call('scale_stats', { lines: ['10% increased Attack Speed'] });
  assert.equal(r.code, CODES.INVALID_ARGS);
  assert.equal(r.details.reason, 'line-without-amount');
  assert.equal(luaCalls(worker, 'scale_search').length, 0);
  await c.shutdown();
});

await test('scale_stats: the table, per unit and per target, with what was sent to PoB2', async () => {
  const { c, worker } = await newCopilot();
  const r = await c.toolbox.call('scale_stats', {});
  assert.equal(r.ok, true, JSON.stringify(r));
  const d = r.data;

  const sent = luaCalls(worker, 'scale_search')[0].params.params;
  assert.equal(sent.metric, d.damage.field, 'the gains are measured on the build\'s own primary metric');
  assert.equal(sent.target, DEFAULTS.targetPct / 100);
  assert.equal(sent.time_limit_ms, DEFAULTS.timeLimitS * 1000);
  assert.deepEqual(sent.objectives, { damage: true, defense: true });
  assert.deepEqual(ids(sent.candidates), ids(candidatesFor(PROFILE)), 'the candidates are the ones of the profile PoB2 gave');
  assert.deepEqual(Object.keys(sent.candidates[0]).sort(), ['id', 'line', 'max', 'step', 'unit']);
  assert.ok(sent.fields.includes(sent.metric) && sent.fields.includes('TotalEHP') && sent.fields.includes('MissingChaosResist'));
  assert.deepEqual(sent.fixed, [
    { id: 'res_cold', lines: ['+5% to Cold Resistance'] },
    { id: 'res_lightning', lines: ['+15% to Lightning Resistance'] },
    { id: 'res_chaos', lines: ['+65% to Chaos Resistance'] },
    { id: 'res_elemental', lines: ['+5% to Cold Resistance', '+15% to Lightning Resistance'] },
  ]);

  assert.equal(d.target_pct, 10);
  assert.equal(d.objective, 'both');
  assert.equal(d.damage.value, 1000);
  assert.ok(d.damage.confidence);
  assert.deepEqual(d.defense, { field: 'TotalEHP', value: 20000 });
  assert.deepEqual(d.profile, { main_skill: 'Tempest Flurry', skills: ['Tempest Flurry'], flags: ['attack', 'hit', 'melee'], damage_types: ['physical', 'lightning'] });

  const by = Object.fromEntries(d.stats.map((s) => [s.id, s]));
  assert.deepEqual(Object.keys(by).sort(), Object.keys(ANSWERS).sort(), 'only what moved a number is a row');
  // reached: the amount, the line with it, the gain PoB2 measured and the largest amount that fell short.
  assert.deepEqual(by.damage, {
    id: 'damage', kind: 'damage', template: '{n}% increased Damage', status: 'measured',
    per_unit: { amount: 10, line: '10% increased Damage', damage_pct: 2.1, defense_pct: 0 },
    damage: { status: 'reached', amount: 48, line: '48% increased Damage', gain_pct: 10.12, other_pct: 0, not_enough: { amount: 47, gain_pct: 9.72 }, exact: true, measurements: 3 },
    defense: { status: 'no_effect' },
  });
  // scales little: best gain and where it stopped helping (crit already capped).
  assert.deepEqual(by.crit_chance.damage, { status: 'scales_little', best: { amount: 45, gain_pct: 6.45 }, max_amount: 400, at_most: { amount: 400, gain_pct: 6.45 }, capped: true, stop: 'MAX_AMOUNT', measurements: 4 });
  assert.equal(by.level_melee.defense.capped, false, 'the best gain at the max amount is not a cap');
  assert.equal(by.level_melee.damage.not_enough.amount, 0);
  assert.equal(by.level_melee.damage.other_pct, 1.2, 'what the same amount does to the other objective');
  // both: a stat can reach one target and not the other.
  assert.equal(by.strength.kind, 'both');
  assert.equal(by.strength.damage.status, 'not_reached');
  assert.equal(by.strength.damage.stop, 'TIME_LIMIT');
  assert.deepEqual([by.strength.defense.amount, by.strength.defense.gain_pct, by.strength.defense.other_pct], [93, 10.06, 4]);
  assert.equal(by.evasion.defense.not_enough.gain_pct, 8.65);
  assert.equal(by.max_resistances.defense.status, 'unconfirmed', 'a last measurement under the target is told apart');

  // What helps most: by the gain of the unit amount, best first; a stat with no effect on an objective is not in its order.
  assert.deepEqual(d.order.damage, ['level_melee', 'attack_speed', 'damage', 'crit_chance', 'strength']);
  assert.deepEqual(d.order.defense, ['evasion', 'life', 'level_melee', 'strength', 'max_resistances']);

  // Stats that moved nothing are listed apart, by line, and counted.
  assert.ok(d.no_effect.length > 10);
  assert.deepEqual(d.no_effect.find((x) => x.id === 'mana'), { id: 'mana', kind: 'defense', line: '+50 to maximum Mana', amount: 50 });
  assert.deepEqual(d.counts, { candidates: sent.candidates.length, measured: sent.candidates.length, no_effect: d.no_effect.length, not_verified: 0, not_measured: 0 });
  assert.equal(d.stats.length + d.no_effect.length, sent.candidates.length);

  assert.equal(d.search.candidates_evaluated, sent.candidates.length);
  assert.equal(d.search.candidates_considered, sent.candidates.length);
  assert.equal(d.search.truncated, false);
  assert.equal(d.search.calculations, 77);
  assert.equal(d.search.time_limit_ms, 20000);
  assert.equal(d.search.note, NOT_GLOBAL_NOTE);
  assert.match(d.search.scope, /measured alone/);
  assert.deepEqual(d.warnings, []);
  assert.ok(d.assumptions && d.source && d.as_of && d.build.id);
  await c.shutdown();
});

await test('resistances: missing to the cap and what closing each gives, apart from the table', async () => {
  const { c } = await newCopilot();
  const d = (await c.toolbox.call('scale_stats', { objective: 'defense' })).data;
  const by = Object.fromEntries(d.resistances.rows.map((x) => [x.element, x]));
  assert.deepEqual(by.fire, { element: 'fire', status: 'at_cap', value: 75, cap: 75, total_uncapped: 80, overcap: 5, missing: 0 });
  assert.deepEqual([by.cold.status, by.cold.missing, by.lightning.missing, by.chaos.missing], ['below_cap', 5, 15, 65]);
  assert.deepEqual(by.chaos.closing.lines, ['+65% to Chaos Resistance']);
  assert.deepEqual(by.chaos.closing.defense, { field: 'TotalEHP', before: 20000, after: 22600, abs: 2600, pct: 13 });
  assert.deepEqual(by.chaos.closing.max_hit, { field: 'ChaosMaximumHitTaken', before: 3000, after: 6000, abs: 3000, pct: 100 });
  assert.equal(by.chaos.closing.resist_after, 75);
  assert.equal(d.resistances.all_elemental.defense.pct, 11);
  assert.deepEqual(d.resistances.all_elemental.lines, ['+5% to Cold Resistance', '+15% to Lightning Resistance']);
  assert.ok(!d.stats.some((s) => /^res_/.test(s.id)), 'resistances are not rows of the table');
  assert.ok(d.stats.every((s) => s.kind !== 'damage' && !('damage' in s)), 'objective defense: no damage stat and no damage search');
  await c.shutdown();

  // Everything capped: nothing is measured for resistances.
  const capped = { ...BASE, ColdResist: 75, MissingColdResist: 0, LightningResist: 75, MissingLightningResist: 0, ChaosResist: 75, MissingChaosResist: 0 };
  assert.deepEqual(resistanceProbes(c.engine, capped), []);
  // One elemental missing: no "all elemental" measurement.
  assert.deepEqual(resistanceProbes(c.engine, { ...capped, ColdResist: 60.5, MissingColdResist: 14.5 }), [{ id: 'res_cold', lines: ['+15% to Cold Resistance'] }]);
});

await test('objective damage: defense stats, defense searches and resistances are left out', async () => {
  const { c, worker } = await newCopilot();
  const d = (await c.toolbox.call('scale_stats', { objective: 'damage', target_pct: 25 })).data;
  const sent = luaCalls(worker, 'scale_search')[0].params.params;
  assert.deepEqual(sent.objectives, { damage: true, defense: false });
  assert.equal(sent.target, 0.25);
  assert.deepEqual(sent.fixed, []);
  assert.ok(!ids(sent.candidates).includes('life') && ids(sent.candidates).includes('strength'));
  assert.equal(d.resistances, undefined);
  assert.deepEqual(Object.keys(d.order), ['damage']);
  assert.ok(d.stats.every((s) => !('defense' in s)));
  assert.equal(d.target_pct, 25);
  await c.shutdown();
});

await test('a line PoB2 does not read is "not verified": reported, never measured', async () => {
  const { c, worker } = await newCopilot();
  const r = await c.toolbox.call('scale_stats', { lines: ['{n}% increased Banana', { line: '{n}% increased Attack Speed while riding a unicorn', unit: 5 }, '{n}% more Custom Damage'], only_lines: true });
  assert.equal(r.ok, true, JSON.stringify(r));
  const d = r.data;
  assert.deepEqual(ids(luaCalls(worker, 'scale_search')[0].params.params.candidates), ['custom_1', 'custom_2', 'custom_3'], 'only_lines: the build list is left out');
  assert.deepEqual(d.stats[0], { id: 'custom_1', kind: 'both', template: '{n}% increased Banana', status: 'unsupported', custom: true, line: '10% increased Banana', reason: 'NOT_RECOGNIZED' });
  assert.deepEqual([d.stats[1].status, d.stats[1].reason, d.stats[1].unparsed, d.stats[1].line], ['unsupported', 'PARTLY_RECOGNIZED', 'while riding a unicorn', '5% increased Attack Speed while riding a unicorn']);
  assert.equal(d.stats[2].damage.amount, 20);
  assert.equal(d.stats[2].custom, true);
  assert.deepEqual(d.counts, { candidates: 3, measured: 1, no_effect: 0, not_verified: 2, not_measured: 0 });
  const w = d.warnings.find((x) => x.startsWith('MODIFIER_NOT_VERIFIED'));
  assert.match(w, /not verified/);
  assert.doesNotMatch(JSON.stringify(d), /does not work"|doesn't work/);
  await c.shutdown();
});

await test('time limit: the result is partial and says so', async () => {
  const { c, worker } = await newCopilot({ search: { cutAt: 4 } });
  const d = (await c.toolbox.call('scale_stats', { time_limit_s: 3 })).data;
  const sent = luaCalls(worker, 'scale_search')[0].params.params;
  assert.equal(sent.time_limit_ms, 3000);
  assert.equal(d.search.truncated, true);
  assert.equal(d.search.stop_reason, 'TIME_LIMIT');
  assert.equal(d.counts.measured, 4);
  assert.equal(d.counts.not_measured, sent.candidates.length - 4);
  assert.equal(d.search.candidates_evaluated, 4);
  assert.equal(d.search.candidates_considered, sent.candidates.length);
  const skipped = d.stats.filter((s) => s.status === 'skipped');
  assert.equal(skipped.length, d.counts.not_measured, 'what was not measured stays in the table, marked');
  assert.ok(skipped.every((s) => s.reason === 'TIME_LIMIT' && s.line && !s.per_unit));
  assert.ok(d.warnings.some((w) => w.startsWith('PARTIAL_RESULT') && /3 s/.test(w)));
  await c.shutdown();
});

await test('warnings: baseline drift, a build with no damage, a failed measurement, an unread resistance line', async () => {
  const { c } = await newCopilot({ raw: { ...BASE, CombinedDPS: 0, TotalDPS: 0 }, search: { restored: false, chaosUnread: true } });
  const d = (await c.toolbox.call('scale_stats', { lines: ['{n}% increased Broken'] })).data;
  assert.ok(d.warnings.some((w) => w.startsWith('BASELINE_DRIFT')));
  assert.ok(d.warnings.some((w) => w.startsWith('NO_DAMAGE_MEASURED')));
  assert.deepEqual([d.stats[0].id, d.stats[0].status, d.stats[0].message], ['custom_1', 'failed', 'calculation failed']);
  assert.equal(d.counts.not_measured, 1);
  const chaos = d.resistances.rows.find((x) => x.element === 'chaos').closing;
  assert.equal(chaos.status, 'unsupported');
  assert.deepEqual(chaos.not_verified, [{ line: '+65% to Chaos Resistance', reason: 'NOT_RECOGNIZED' }]);
  assert.equal(chaos.defense, undefined);
  await c.shutdown();
});

await test('scenario: measured under it and named in the answer; an unknown one is refused', async () => {
  const { c, worker } = await newCopilot();
  const r = await c.toolbox.call('scale_stats', { scenario: 'pinnacle', only_lines: true, lines: ['{n}% more Custom Damage'] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.scenario.name, 'pinnacle');
  assert.equal(r.data.scenario.hypothetical, false);
  const session = worker.calls.filter((x) => x.method === 'copilot_lua' && x.params.method === 'scale_search')[0];
  assert.ok(session, 'the search ran');
  const hyp = await c.toolbox.call('scale_stats', { scenario: { enemy: 'map', custom_modifiers: ['20% more Damage'] }, only_lines: true, lines: ['{n}% more Custom Damage'] });
  assert.equal(hyp.ok, true, JSON.stringify(hyp));
  assert.equal(hyp.data.scenario.hypothetical, true);
  assert.ok(hyp.data.warnings.some((w) => w.startsWith('HYPOTHETICAL')));
  const bad = await c.toolbox.call('scale_stats', { scenario: 'cenario-que-nao-existe' });
  assert.equal(bad.ok, false);
  await c.shutdown();
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`test:copilot-scale: ${passed} ok, ${failed} falharam`);
process.exit(failed ? 1 : 0);
