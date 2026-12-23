// Copilot audit tools without PoB2 (D44): audit_gear and audit_passives over a fake PoB worker (canned Lua answers).
// Checks what the JavaScript side does with the engine's numbers: codes for what explains a loss, what is not counted,
// the heuristic order, the groups of passive units, partial results and the complete trade. The real engine is covered
// by test-copilot-audit-engine.mjs. Every name and number here is invented.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { CODES } = require('../main/src/copilot/errors.cjs');
const { createCopilot } = require('../main/src/copilot/index.cjs');
const { LUA_MUTATING } = require('../main/src/copilot/engine/host-handlers.cjs');
const A = require('../main/src/copilot/optimize/audit-common.cjs');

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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-copilot-audit-'));
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const TITAN = fs.readFileSync(path.join(ROOT, 'scripts', 'fixtures', 'copilot', 'builds', 'warrior-titan.xml'), 'utf8');

const FAKE_POB = path.join(TMP, 'pob');
for (const rel of ['Launch.lua', 'Modules/Main.lua', 'Modules/Build.lua', 'Data/ModItem.lua', 'lua51.dll', 'lua/xml.lua']) {
  fs.mkdirSync(path.dirname(path.join(FAKE_POB, rel)), { recursive: true });
  fs.writeFileSync(path.join(FAKE_POB, rel), '');
}

const BASE = {
  CharacterLevel: 90, CombinedDPS: 1000, Life: 2000, LifeUnreserved: 2000, EnergyShield: 100, Mana: 500, ManaUnreserved: 400, Spirit: 100, SpiritUnreserved: 20,
  TotalEHP: 20000, FireResist: 75, FireResistMax: 75, ColdResist: 70, ColdResistMax: 75, LightningResist: 75, LightningResistMax: 75, ChaosResist: 10, ChaosResistMax: 75,
  Str: 100, Dex: 150, Int: 80, ReqStr: 90, ReqDex: 150, ReqInt: 80, ManaCost: 20,
  PhysicalMaximumHitTaken: 4000, FireMaximumHitTaken: 9000, ColdMaximumHitTaken: 8000, LightningMaximumHitTaken: 9000, ChaosMaximumHitTaken: 3000,
};
const without = (dmgPct, ehpPct, extra = {}) => ({ ...BASE, CombinedDPS: BASE.CombinedDPS * (1 + dmgPct / 100), TotalEHP: BASE.TotalEHP * (1 + ehpPct / 100), ...extra });
const item = (name, type, rarity = 'RARE') => ({ name, base: name.split(', ')[1] || name, rarity, type });

// ---- canned gear -----------------------------------------------------------------------------------------------------
const GEAR_SLOTS = [
  { slot: 'Weapon 1', kind: 'weapon', weapon_set: 1, shown: true, equipped: true, item: item('Tormenta, Cajado Longo', 'Staff'), runes: ['Runa Inventada'], grants_skills: [{ group: 2, skill: 'Golpe Inventado', enabled: true }] },
  { slot: 'Weapon 2', kind: 'offhand', weapon_set: 1, shown: true, equipped: false },
  { slot: 'Weapon 1 Swap', kind: 'weapon', weapon_set: 2, shown: true, equipped: true, item: item('Reserva, Clava Curta', 'One Hand Mace') },
  { slot: 'Helmet', kind: 'gear', shown: true, equipped: true, item: item('Elmo Velho, Capacete', 'Helmet') },
  { slot: 'Boots', kind: 'gear', shown: true, equipped: true, item: item('Passo Leve, Botas', 'Boots') },
  { slot: 'Amulet', kind: 'gear', shown: true, equipped: true, item: item('Elo Central, Amuleto', 'Amulet', 'UNIQUE'), grants_skills: [{ group: 1, skill: 'Habilidade Principal', main: true, enabled: true }] },
  { slot: 'Ring 1', kind: 'gear', shown: true, equipped: true, item: item('Aro Fraco, Anel', 'Ring') },
  { slot: 'Ring 2', kind: 'gear', shown: true, equipped: false },
  { slot: 'Belt', kind: 'gear', shown: true, equipped: true, item: item('Cinto Largo, Cinto', 'Belt'), charm_slots: { limit: 2, charms_worn: 1 }, socketed_jewels: [{ slot: 'Belt Jewel Socket 1', name: 'Lasca, Joia' }] },
  { slot: 'Charm 1', kind: 'charm', shown: true, equipped: true, in_use: false, item: item('Amuleto de Bolso, Talisma', 'Charm') },
  { slot: 'Flask 1', kind: 'flask', shown: true, equipped: true, in_use: true, item: item('Frasco Cheio, Frasco', 'Flask') },
  { slot: 'Flask 2', kind: 'flask', shown: true, equipped: false },
  { slot: 'Jewel 501', kind: 'jewel', shown: true, equipped: false, node: { id: 501, name: 'Engaste', allocated: true } },
  { slot: 'Jewel 502', kind: 'jewel', shown: true, equipped: true, node: { id: 502, name: 'Engaste', allocated: true }, item: item('Salto, Joia', 'Jewel', 'UNIQUE') },
  { slot: 'Jewel 503', kind: 'jewel', shown: true, equipped: true, node: { id: 503, name: 'Engaste', allocated: true }, item: item('Outro Comeco, Joia', 'Jewel', 'UNIQUE'), changes_tree: true },
  { slot: 'Jewel 504', kind: 'jewel', shown: true, equipped: true, node: { id: 504, name: 'Engaste', allocated: true }, item: item('Sobra, Joia', 'Jewel') },
];
const GEAR_AFTER = {
  'Weapon 1': { after: without(-100, 0), skills_lost: [{ group: 2, skill: 'Golpe Inventado' }] },
  'Weapon 1 Swap': { after: without(0, 0) },
  // Without the helmet a resistance at the cap falls below it and the reserved Spirit no longer fits.
  Helmet: { after: without(0, -30, { FireResist: 51, SpiritUnreserved: -15, Spirit: 65, EnergyShield: 40 }) },
  // Without the boots an attribute requirement is no longer met.
  Boots: { after: without(-2, -10, { Int: 60 }) },
  Amulet: { after: without(-80, -4), main_skill_lost: true, skills_lost: [{ group: 1, skill: 'Habilidade Principal', main: true }] },
  'Ring 1': { after: without(-1, -1) },
  Belt: { after: without(0, -6, { Life: 1900 }), also_unequipped: ['Belt Jewel Socket 1', 'Charm 1'] },
  'Charm 1': { after: without(0, 0) },
  'Flask 1': { after: without(-4, 0) },
  'Jewel 502': { after: without(-12, -2), passives_lost: 3 },
  'Jewel 503': { not_measured: 'CHANGES_TREE' },
  'Jewel 504': { not_measured: 'TIME_LIMIT' },
};

function gearLua({ restored = true, truncated = true, slots = GEAR_SLOTS, after = GEAR_AFTER } = {}) {
  return {
    gear_slots: () => ({ slots, weapon_set: { active: 1, calculated: 1, full_dps_sets: [false, false, false] }, character_level: 90 }),
    gear_audit: (p) => ({
      metric: p.metric,
      before: { ...BASE },
      slots: p.slots.map((slot) => ({ slot, ...(after[slot] || { not_measured: 'UNKNOWN_SLOT' }) })),
      slots_measured: p.slots.filter((s) => after[s]?.after).length,
      truncated,
      stop_reason: truncated ? 'TIME_LIMIT' : null,
      restored,
      time_ms: 1234,
      time_limit_ms: p.time_limit_ms,
    }),
  };
}

// ---- canned passives -------------------------------------------------------------------------------------------------
const node = (id, name, type = 'Normal', stats) => ({ id, name, sid: `inv${id}`, type, ...(stats ? { stats } : {}) });
const unit = (rootId, kind, targetName, points, extra = {}) => ({
  kind,
  root: node(rootId, points > 1 ? 'Passiva Pequena' : targetName, points > 1 ? 'Normal' : extra.type || 'Notable'),
  target: node(rootId + (points > 1 ? 1 : 0), targetName, extra.type || 'Notable'),
  nodes: [
    ...Array.from({ length: points - 1 }, (_, i) => node(rootId + 10 + i, 'Passiva Pequena', 'Normal', ['Linha inventada de passiva pequena'])),
    node(rootId + (points > 1 ? 1 : 0), targetName, extra.type || 'Notable', ['Linha inventada do alvo']),
  ],
  points,
  removed: points,
  ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'type')),
});
const UNITS = [
  unit(100, 'branch', 'Notavel Forte', 3, { after: without(-15, 0) }), // 5%/pt damage -> 2.5 score
  unit(200, 'branch', 'Notavel Fraco', 4, { after: without(-2, 0) }), // 0.5%/pt -> 0.25
  unit(300, 'tip', 'Notavel Defensivo', 1, { after: without(0, -3, { Dex: 140 }) }), // 3%/pt defense -> 1.5, dex requirement unmet
  unit(400, 'tip', 'Notavel de Utilidade', 1, { after: without(0, 0, { Mana: 480 }) }),
  unit(500, 'keystone', 'Pedra Angular', 2, { type: 'Keystone', after: without(-30, 10) }),
  unit(600, 'jewel_socket', 'Engaste', 2, { type: 'Socket', jewel: { name: 'Sobra, Joia', slot: 'Jewel 601' }, after: without(-8, 0) }),
  unit(650, 'jewel_socket', 'Engaste', 1, { type: 'Socket', jewel: false, after: without(0, 0) }),
  unit(700, 'branch', 'Notavel do Conjunto 1', 2, { weapon_set: 1, after: without(-6, 0) }),
  unit(800, 'tip', 'Notavel do Conjunto 2', 1, { weapon_set: 2, not_measured: 'OTHER_WEAPON_SET' }),
  unit(900, 'branch', 'Notavel Cortado', 3, { not_measured: 'TIME_LIMIT' }),
];
const SEARCH_AFTER_REFUND = without(-4, 0); // the two weakest ranked units out
const SEARCH_STEPS = [
  { target: node(2000, 'Notavel Novo', 'Notable'), path: [node(2001, 'Passiva Pequena'), node(2000, 'Notavel Novo', 'Notable')], cost: 2, after: without(3, 0) },
  // The search takes one of the removed passives again: not part of the trade.
  { target: node(210, 'Passiva Pequena'), path: [node(210, 'Passiva Pequena')], cost: 1, after: without(3, 4) },
];

function passiveLua({ restored = true, truncated = true, units = UNITS, swap } = {}) {
  return {
    passive_audit: (p) => ({
      objective: p.objective,
      metric: p.metric,
      weapon_set: 1,
      before: { ...BASE },
      units,
      counts: { points_used: 60, ascendancy_points_used: 4, regular_nodes: 56, ascendancy_nodes: 5, quest_nodes: 2, keystones: 1, jewel_sockets: 2, weapon_set_nodes: 3, nodes_in_units: units.reduce((n, u) => n + u.points, 0) },
      units_found: units.length,
      units_measured: units.filter((u) => u.after).length,
      estimated: units.length,
      truncated,
      stop_reason: truncated ? 'TIME_LIMIT' : null,
      restored,
      time_ms: 2222,
      time_limit_ms: p.time_limit_ms,
    }),
    passive_swap:
      swap ||
      ((p) => {
        const removed = p.remove.flatMap((id) => (id === 200 ? [node(200, 'Passiva Pequena'), node(201, 'Notavel Fraco', 'Notable'), node(210, 'Passiva Pequena'), node(211, 'Passiva Pequena')] : id === 300 ? [node(300, 'Notavel Defensivo', 'Notable')] : []));
        const steps = removed.length ? SEARCH_STEPS : [];
        return {
          original: { ...BASE },
          removed,
          points_freed: removed.length,
          skipped: p.remove.filter((id) => id !== 200 && id !== 300),
          search: {
            points: Math.min(removed.length, p.search.points ?? removed.length),
            points_spent: steps.reduce((n, s) => n + s.cost, 0),
            before: removed.length ? SEARCH_AFTER_REFUND : { ...BASE },
            after: steps.length ? steps[steps.length - 1].after : { ...BASE },
            steps,
            evaluated: 40,
            considered: 90,
            verified: 8,
            truncated: true,
            stop_reason: 'TIME_LIMIT',
            time_ms: 900,
          },
        };
      }),
  };
}

function fakeWorker(lua) {
  const calls = [];
  const info = { class: 'Warrior', ascendancy: 'Titan', level: 90, main_socket_group: 1, main_skill_identity: { display_label: 'Habilidade Principal', gems: ['Habilidade Principal'] }, primary_metric: 'CombinedDPS' };
  return {
    calls,
    getStatus: () => ({ state: 'fake', running: true }),
    async shutdown() {},
    async request(method, params) {
      calls.push({ method, params });
      if (method === 'copilot_session') return { ok: true, data: { build: info, metrics: { ...BASE }, equipment: [], slots: [], presets: {}, host_ms: 1 } };
      if (method === 'copilot_lua' && lua[params.method]) return { ok: true, data: { result: lua[params.method](params.params || {}), host_ms: 1 } };
      return { ok: false, code: 'UNKNOWN', error: `fake worker: ${method} ${params?.method || ''}` };
    },
  };
}

async function newCopilot(lua) {
  const worker = fakeWorker(lua);
  const dataDir = fs.mkdtempSync(path.join(TMP, 'cp-'));
  const c = createCopilot({ dataDir, pobPath: FAKE_POB, knowledge: false, market: false, engineOptions: { worker, env: {}, discover: false } });
  const imp = await c.toolbox.call('import_build', { input: TITAN });
  assert.equal(imp.ok, true, JSON.stringify(imp));
  return { c, worker };
}
const luaCalls = (worker, method) => worker.calls.filter((x) => x.method === 'copilot_lua' && x.params.method === method);
const ok = (res) => {
  assert.ok(res.ok, `${res.code}: ${res.error} ${JSON.stringify(res.details || '')}`);
  return res.data;
};
const codes = (list) => list.map((x) => x.code);

// =====================================================================================================================
await test('the audit tools are in the plan group; the measuring Lua methods are unloaded by the host', async () => {
  const { c } = await newCopilot({ ...gearLua(), ...passiveLua() });
  const names = c.toolbox.list().map((t) => t.name);
  for (const n of ['audit_gear', 'audit_passives']) assert.ok(names.includes(n), n);
  for (const m of ['gear_audit', 'passive_audit', 'passive_swap']) assert.ok(LUA_MUTATING.has(m), m);
  assert.ok(!LUA_MUTATING.has('gear_slots'));
  await c.shutdown();
});

await test('audit-common: only what the removal creates is a problem, and the understated ones say so', () => {
  assert.deepEqual(A.problems(BASE, BASE), []);
  const p = A.problems(BASE, { ...BASE, Int: 60, SpiritUnreserved: -15, FireResist: 51, ColdResist: 40 });
  assert.deepEqual(codes(p), ['ATTRIBUTE_REQUIREMENT_UNMET', 'SPIRIT_OVER_RESERVED', 'RESIST_BELOW_CAP']);
  assert.deepEqual(p[0], { code: 'ATTRIBUTE_REQUIREMENT_UNMET', attribute: 'int', have: 60, need: 80, missing: 20, understated: true });
  assert.equal(p[1].understated, true);
  // Cold was already below the cap: its drop is a resistance change, not a new problem.
  assert.deepEqual(p[2], { code: 'RESIST_BELOW_CAP', element: 'fire', before: 75, after: 51, cap: 75 });
  assert.deepEqual(A.resistChanges(BASE, { ...BASE, ColdResist: 40 }), [{ element: 'cold', before: 70, after: 40, cap: 75 }]);
  // A build that already missed the requirement by more is not blamed again.
  assert.deepEqual(A.problems({ ...BASE, Int: 50 }, { ...BASE, Int: 60 }), []);
  assert.equal(A.nothingMeasured(A.loss('CombinedDPS', BASE, { ...BASE, Mana: 1 })), true);
  assert.equal(A.nothingMeasured(A.loss('CombinedDPS', BASE, without(0, -1))), false);
});

await test('audit_gear: every slot has a status, a loss from the engine and the codes that explain it', async () => {
  const { c, worker } = await newCopilot(gearLua());
  const d = ok(await c.toolbox.call('audit_gear', {}));
  const by = Object.fromEntries(d.slots.map((s) => [s.slot, s]));
  assert.equal(d.slots.length, GEAR_SLOTS.length);
  assert.equal(d.objective, 'balanced');
  assert.deepEqual([d.damage_metric.field, d.damage_metric.before], ['CombinedDPS', 1000]);
  assert.deepEqual(d.defense_metric, { field: 'TotalEHP', before: 20000 });

  // Counted pieces are sent first, so a time limit cuts what PoB2 does not count before what it does.
  const sent = luaCalls(worker, 'gear_audit')[0].params.params;
  assert.deepEqual(sent.slots.slice(-2), ['Weapon 1 Swap', 'Charm 1']);
  assert.equal(sent.slots.includes('Weapon 2'), false, 'empty slots are not measured');
  assert.equal(sent.time_limit_ms, 20000);
  assert.ok(sent.fields.includes('FireResistMax') && sent.fields.includes('CombinedDPS'));

  // The weapon: the main skill stops, and the skill it grants leaves with it.
  assert.equal(by['Weapon 1'].status, 'measured');
  assert.equal(by['Weapon 1'].damage.pct, -100);
  assert.deepEqual(codes(by['Weapon 1'].causes), ['SKILLS_LOST', 'MAIN_SKILL_STOPS']);
  assert.equal(by['Weapon 1'].weight_pct, 50);
  assert.deepEqual(codes(by['Weapon 1'].notes), ['RUNES', 'GRANTS_SKILLS']);
  // The weapon of the other set: measured, but PoB2 does not count it for the main skill, so it has no weight.
  assert.equal(by['Weapon 1 Swap'].counted, false);
  assert.equal(by['Weapon 1 Swap'].weight_pct, null);
  assert.deepEqual(by['Weapon 1 Swap'].notes[0], { code: 'OTHER_WEAPON_SET', set: 2, calculated: 1, in_full_dps: false });
  // Empty off-hand under a two-handed weapon is not an upgrade slot; an empty ring is.
  assert.equal(by['Weapon 2'].status, 'empty');
  assert.equal(by['Weapon 2'].rank, undefined);
  assert.deepEqual(codes(by['Weapon 2'].notes), ['MAIN_HAND_TAKES_BOTH']);
  assert.equal(by['Ring 2'].status, 'empty');

  // The helmet: resistance below the cap and Spirit over-reserved; the loss is understated.
  assert.deepEqual(codes(by.Helmet.causes), ['SPIRIT_OVER_RESERVED', 'RESIST_BELOW_CAP']);
  assert.equal(by.Helmet.understated, true);
  assert.deepEqual(by.Helmet.resists, [{ element: 'fire', before: 75, after: 51, cap: 75 }]);
  assert.deepEqual(by.Helmet.changes.map((x) => x.field), ['EnergyShield', 'Spirit']);
  assert.equal(by.Helmet.defense.pct, -30);
  assert.equal(by.Helmet.weight_pct, 15);
  assert.deepEqual(by.Boots.causes[0], { code: 'ATTRIBUTE_REQUIREMENT_UNMET', attribute: 'int', have: 60, need: 80, missing: 20, understated: true });

  // The amulet grants the main skill: the damage PoB2 shows without it is of another skill, so no number and no weight.
  assert.deepEqual(by.Amulet.causes[0], { code: 'MAIN_SKILL_GRANTED', skills: ['Habilidade Principal'] });
  assert.equal(by.Amulet.damage.after, null);
  assert.equal(by.Amulet.damage.pct, null);
  assert.equal(by.Amulet.weight_pct, null);
  assert.equal(by.Amulet.rank, undefined);
  assert.equal(by.Amulet.defense.pct, -4);

  assert.deepEqual(by.Belt.causes[0], { code: 'ALSO_UNEQUIPPED', slots: ['Belt Jewel Socket 1', 'Charm 1'] });
  assert.deepEqual(codes(by.Belt.notes), ['CHARM_SLOTS', 'SOCKETED_JEWELS']);
  assert.deepEqual(by['Jewel 502'].causes, [{ code: 'PASSIVES_LOST', count: 3 }]);

  // A charm not ticked as in use is not counted: no weight, never a zero. A flask in use is counted and ranked.
  assert.equal(by['Charm 1'].counted, false);
  assert.equal(by['Charm 1'].weight_pct, null);
  assert.deepEqual(codes(by['Charm 1'].notes), ['NOT_IN_USE']);
  assert.equal(by['Flask 1'].counted, true);
  assert.equal(by['Flask 1'].weight_pct, 2);
  assert.equal(by['Flask 2'].status, 'empty');
  assert.equal(by['Flask 2'].rank, undefined, 'an empty flask slot is not ranked');

  // Not measured is declared with its reason, never a number.
  assert.deepEqual([by['Jewel 503'].status, by['Jewel 503'].reason], ['not_measured', 'CHANGES_TREE']);
  assert.deepEqual([by['Jewel 504'].status, by['Jewel 504'].reason], ['not_measured', 'TIME_LIMIT']);
  assert.equal(by['Jewel 504'].damage, undefined);

  // Upgrade order: empty slots, then the smallest loss. Declared as a rule of thumb.
  assert.deepEqual(d.upgrade_order, ['Ring 2', 'Jewel 501', 'Ring 1', 'Flask 1', 'Belt', 'Boots', 'Jewel 502', 'Helmet', 'Weapon 1']);
  assert.equal(by['Ring 2'].rank, 1);
  assert.equal(by['Weapon 1'].rank, 9);
  assert.equal(d.heuristic.basis, 'heuristic');
  assert.match(d.heuristic.note, /not proof/);
  assert.deepEqual(d.summary, { listed: 16, equipped: 12, measured: 10, empty: 4, not_counted: 2, not_measured: 2 });

  // Partial result declared.
  assert.equal(d.search.truncated, true);
  assert.equal(d.search.stop_reason, 'TIME_LIMIT');
  assert.equal(d.search.candidates_evaluated, 10);
  assert.equal(d.search.candidates_considered, 12);
  assert.ok(d.warnings.some((w) => w.startsWith('PARTIAL_RESULT: 1 piece')));
  assert.ok(d.warnings.some((w) => w.startsWith('LOSS_UNDERSTATED')));
  assert.ok(d.warnings.some((w) => w.startsWith('NOT_COUNTED')));
  assert.ok(d.not_covered.length >= 4);
  await c.shutdown();
});

await test('audit_gear: the objective changes the weight and the order, never the measured numbers', async () => {
  const { c } = await newCopilot(gearLua({ truncated: false }));
  const dmg = ok(await c.toolbox.call('audit_gear', { objective: 'damage', time_limit_s: 7 }));
  const by = Object.fromEntries(dmg.slots.map((s) => [s.slot, s]));
  assert.equal(by.Helmet.weight_pct, 0);
  assert.equal(by.Helmet.defense.pct, -30);
  assert.equal(by.Helmet.nothing_measured, false);
  assert.equal(by['Ring 1'].weight_pct, 1);
  assert.equal(dmg.search.time_limit_ms, 7000);
  const bad = await c.toolbox.call('audit_gear', { objective: 'speed' });
  assert.equal(bad.code, CODES.INVALID_ARGS);
  await c.shutdown();
});

await test('audit_gear: nothing equipped measures nothing; a build PoB2 did not put back is an error, not a result', async () => {
  const empty = await newCopilot(gearLua({ slots: [{ slot: 'Helmet', kind: 'gear', shown: true, equipped: false }] }));
  const d = ok(await empty.c.toolbox.call('audit_gear', {}));
  assert.equal(luaCalls(empty.worker, 'gear_audit').length, 0);
  assert.deepEqual(d.upgrade_order, ['Helmet']);
  assert.equal(d.search.candidates_evaluated, 0);
  await empty.c.shutdown();

  const broken = await newCopilot(gearLua({ restored: false }));
  const r = await broken.c.toolbox.call('audit_gear', {});
  assert.equal(r.ok, false);
  assert.equal(r.code, CODES.ENGINE_ERROR);
  assert.equal(r.details.engine_code, 'RESTORE_FAILED');
  await broken.c.shutdown();
});

await test('audit_passives: units ranked by loss per point; utility, keystones, sockets and weapon sets apart', async () => {
  const { c, worker } = await newCopilot(passiveLua());
  const d = ok(await c.toolbox.call('audit_passives', {}));
  assert.equal(luaCalls(worker, 'passive_swap').length, 0, 'no trade unless asked');
  const sent = luaCalls(worker, 'passive_audit')[0].params.params;
  assert.equal(sent.objective, 'balanced');
  assert.equal(sent.max_units, 80);

  // Weakest first: the smallest loss of the objective for each point given back.
  assert.deepEqual(d.units.map((u) => [u.id, u.rank]), [[200, 1], [300, 2], [100, 3]]);
  const weak = d.units[0];
  assert.equal(weak.points_refunded, 4);
  assert.equal(weak.kind, 'branch');
  assert.equal(weak.target.name, 'Notavel Fraco');
  assert.equal(weak.nodes.length, 4);
  assert.deepEqual(weak.nodes[3].stats, ['Linha inventada do alvo']);
  assert.equal(weak.damage.pct, -2);
  assert.deepEqual(weak.loss_per_point, { damage_pct: 0.5, defense_pct: 0, score_pct: 0.25 });
  assert.deepEqual(d.units[2].loss_per_point, { damage_pct: 5, defense_pct: 0, score_pct: 2.5 });
  // The defensive tip: the loss is defense, and an attribute requirement stops being met without it.
  assert.deepEqual(d.units[1].loss_per_point, { damage_pct: 0, defense_pct: 3, score_pct: 1.5 });
  assert.deepEqual(codes(d.units[1].problems), ['ATTRIBUTE_REQUIREMENT_UNMET']);

  // Utility: PoB2 shows no damage, defense or max hit change; it is not ranked and not called weak.
  assert.deepEqual(d.utility.map((u) => u.id), [400]);
  assert.equal(d.utility[0].nothing_measured, true);
  assert.equal(d.utility[0].other_changes, true);
  assert.deepEqual(d.utility[0].changes.map((x) => x.field), ['Mana']);
  assert.equal(d.utility[0].rank, undefined);
  assert.ok(d.warnings.some((w) => w.startsWith('UTILITY_NOT_MEASURED') && /never that they are useless/.test(w)));

  assert.deepEqual(d.keystones.map((u) => [u.id, u.damage.pct, u.defense.pct]), [[500, -30, 10]]);
  assert.deepEqual(d.jewel_sockets.map((u) => [u.id, u.jewel]), [[600, { name: 'Sobra, Joia', slot: 'Jewel 601' }], [650, null]]);
  assert.deepEqual(d.weapon_set_units.map((u) => [u.id, u.weapon_set, u.damage.pct]), [[700, 1, -6]]);
  assert.deepEqual(d.not_measured.map((u) => [u.id, u.reason]), [[800, 'OTHER_WEAPON_SET'], [900, 'TIME_LIMIT']]);
  assert.equal(d.not_measured[0].damage, undefined);

  // Ascendancy and quest reward nodes are counted, never units.
  assert.deepEqual(d.points, { used: 60, ascendancy_used: 4, regular_nodes: 56, in_units: 20, connecting: 36, ascendancy_nodes: 5, quest_nodes: 2, keystones: 1, jewel_sockets: 2, weapon_set_nodes: 3 });
  assert.equal(d.search.truncated, true);
  assert.equal(d.search.candidates_evaluated, 8);
  assert.equal(d.search.candidates_considered, 10);
  assert.ok(d.warnings.some((w) => w.startsWith('PARTIAL_RESULT: 1 of 10')));
  assert.equal(d.trade, undefined);

  const top = ok(await c.toolbox.call('audit_passives', { top: 1, objective: 'damage' }));
  assert.deepEqual(top.units.map((u) => u.id), [300], 'with objective damage the defensive tip costs nothing in the objective');
  assert.equal(top.units_omitted, 2);
  await c.shutdown();
});

await test('audit_passives with reinvest: the weakest units are traded and the whole trade is compared with the original', async () => {
  const { c, worker } = await newCopilot(passiveLua({ truncated: false }));
  const d = ok(await c.toolbox.call('audit_passives', { reinvest: 2, time_limit_s: 9 }));
  const sent = luaCalls(worker, 'passive_swap')[0].params.params;
  assert.deepEqual(sent.remove, [200, 300]);
  assert.equal(sent.search.objective, 'balanced');
  assert.equal(sent.search.include_keystones, false);
  assert.equal(sent.search.time_limit_ms, 9000);
  const t = d.trade;
  assert.deepEqual(t.requested, { reinvest: 2, units: [200, 300] });
  assert.equal(t.refunded.points, 5);
  assert.equal(t.refunded.nodes.length, 5);
  // After the refund alone the build is worse; the total is original -> final, never refund -> final.
  assert.equal(t.after_refund.damage.pct, -4);
  assert.equal(t.total.damage.pct, 3);
  assert.equal(t.total.defense.pct, 4);
  assert.equal(t.total.damage.before, 1000);
  assert.equal(t.total.score_pct, 3.5);
  assert.equal(t.verdict, 'BETTER');
  // Each step is measured against the step before it.
  assert.deepEqual(t.reinvested.steps.map((s) => [s.target.id, s.cost, s.damage.pct, s.defense.pct]), [[2000, 2, 7.29, 0], [210, 1, 0, 4]]);
  assert.equal(t.reinvested.points_spent, 3);
  assert.equal(t.reinvested.points_left, 2);
  assert.equal(t.reinvested.stop_reason, 'TIME_LIMIT');
  // The passive the search took again is on neither side of the trade.
  assert.deepEqual(t.net.removed.map((n) => n.id), [200, 201, 211, 300]);
  assert.deepEqual(t.net.added.map((n) => n.id), [2001, 2000]);
  assert.equal(t.search.truncated, true);
  assert.match(t.search.greedy_note, /not proof/);
  assert.ok(d.warnings.some((w) => w.startsWith('POINTS_LEFT: 2 of 5')));
  await c.shutdown();
});

await test('audit_passives with refund: only the trade runs; verdicts follow damage and defense, not only the score', async () => {
  const { c, worker } = await newCopilot(passiveLua());
  const d = ok(await c.toolbox.call('audit_passives', { refund: [300, 300, 200] }));
  assert.equal(luaCalls(worker, 'passive_audit').length, 0);
  assert.deepEqual(luaCalls(worker, 'passive_swap')[0].params.params.remove, [300, 200]);
  assert.deepEqual(d.trade.requested, { refund: [300, 200] });
  assert.equal(d.units, undefined);
  assert.equal(d.damage_metric.before, 1000);

  const many = await c.toolbox.call('audit_passives', { refund: [1, 2, 3, 4, 5, 6, 7] });
  assert.equal(many.code, CODES.INVALID_ARGS);
  const none = await c.toolbox.call('audit_passives', { refund: [77] });
  assert.equal(none.code, CODES.INVALID_ARGS);
  assert.deepEqual(none.details.skipped, [77]);
  await c.shutdown();

  const verdictOf = async (after, steps = [{ target: node(2000, 'Notavel Novo', 'Notable'), path: [node(2000, 'Notavel Novo', 'Notable')], cost: 1, after }]) => {
    const swap = () => ({ original: { ...BASE }, removed: [node(300, 'Notavel Defensivo', 'Notable')], points_freed: 1, skipped: [], search: { points: 1, points_spent: steps.length, before: without(0, -3), after, steps, evaluated: 1, stop_reason: 'POINTS_SPENT' } });
    const x = await newCopilot(passiveLua({ swap }));
    const out = ok(await x.c.toolbox.call('audit_passives', { refund: [300] }));
    await x.c.shutdown();
    return out.trade.verdict;
  };
  assert.equal(await verdictOf(without(5, -3)), 'MIXED');
  assert.equal(await verdictOf(without(-1, -3)), 'WORSE');
  assert.equal(await verdictOf(without(0, 0)), 'NEUTRAL');
  // The search put the same passive back: there is no trade.
  assert.equal(await verdictOf({ ...BASE }, [{ target: node(300, 'Notavel Defensivo', 'Notable'), path: [node(300, 'Notavel Defensivo', 'Notable')], cost: 1, after: { ...BASE } }]), 'SAME_TREE');
});

await test('audit_passives: no ranked unit means no trade; a tree PoB2 did not put back is an error', async () => {
  const onlyUtility = await newCopilot(passiveLua({ truncated: false, units: [UNITS[3], UNITS[4]] }));
  const d = ok(await onlyUtility.c.toolbox.call('audit_passives', { reinvest: 3 }));
  assert.equal(luaCalls(onlyUtility.worker, 'passive_swap').length, 0);
  assert.equal(d.trade, undefined);
  assert.ok(d.warnings.some((w) => w.startsWith('NO_UNIT_TO_TRADE')));
  await onlyUtility.c.shutdown();

  const broken = await newCopilot(passiveLua({ restored: false }));
  const r = await broken.c.toolbox.call('audit_passives', {});
  assert.equal(r.code, CODES.ENGINE_ERROR);
  assert.equal(r.details.engine_code, 'RESTORE_FAILED');
  await broken.c.shutdown();
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`test:copilot-audit: ${passed} ok, ${failed} falharam`);
process.exit(failed ? 1 : 0);
