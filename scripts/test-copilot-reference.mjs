// rank_reference_changes (D43) without PoB2: which differences between the character and the reference become
// candidates, what goes to the engine, and how the measured rows are sorted into better / blocked / worse / neutral /
// not verified / not measured. A fake PoB worker answers with canned numbers; the builds are invented. The real engine
// is covered by test-copilot-reference-engine.mjs.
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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-copilot-reference-'));
const FAKE_POB = path.join(TMP, 'pob');
for (const rel of ['Launch.lua', 'Modules/Main.lua', 'Modules/Build.lua', 'Data/ModItem.lua', 'lua51.dll', 'lua/xml.lua']) {
  fs.mkdirSync(path.dirname(path.join(FAKE_POB, rel)), { recursive: true });
  fs.writeFileSync(path.join(FAKE_POB, rel), '');
}

// ---- invented builds ---------------------------------------------------------------------------------------------------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/'/g, '&apos;').replace(/"/g, '&quot;');
const itemText = (it) => `Rarity: ${it.rarity || 'RARE'}\n${it.name}\n${it.base}\nItem Level: 70\nImplicits: 0\n${it.mods.join('\n')}`;

function buildXml({ level, className = 'Ranger', classId = 2, treeVersion = '0_5', nodes, set1 = [], dexNodes = [], groups, items }) {
  const itemRows = items.map((it, i) => `<Item id="${i + 1}">\n${itemText(it)}\n</Item>`).join('\n');
  const slotRows = items.map((it, i) => `<Slot name="${it.slot}" itemId="${i + 1}"/>`).join('\n');
  const groupRows = groups
    .map((g) => `<Skill label="" enabled="true"${g.source ? ` source="${esc(g.source)}"` : ''} mainActiveSkill="1">\n${g.gems.map((n, j) => `<Gem nameSpec="${esc(n)}" level="${g.levels?.[j] ?? 10}" quality="0" enabled="true" gemId="Metadata/Items/Gems/${j ? 'SupportGem' : 'SkillGem'}${n.replace(/\W/g, '')}" skillId="${j ? 'Support' : ''}${n.replace(/\W/g, '')}"/>`).join('\n')}\n</Skill>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
<Build level="${level}" className="${className}" ascendClassName="Deadeye" targetVersion="0_1" mainSocketGroup="1" viewMode="TREE"></Build>
<Tree activeSpec="1">
<Spec title="Default" treeVersion="${treeVersion}" classId="${classId}" ascendClassId="1" nodes="${nodes.join(',')}">
<Overrides><AttributeOverride strNodes="" dexNodes="${dexNodes.join(',')}" intNodes=""/></Overrides>
${set1.length ? `<WeaponSet1 nodes="${set1.join(',')}"/>` : ''}
</Spec>
</Tree>
<Skills activeSkillSet="1"><SkillSet id="1">
${groupRows}
</SkillSet></Skills>
<Items activeItemSet="1">
${itemRows}
<ItemSet id="1">
${slotRows}
</ItemSet>
</Items>
<Config></Config>
</PathOfBuilding2>`;
}

const LOOP_A = { slot: 'Ring 1', name: 'Loop A', base: 'Ruby Ring', mods: ['+20 to maximum Life'] };
const LOOP_B = { slot: 'Ring 2', name: 'Loop B', base: 'Sapphire Ring', mods: ['+15% to Cold Resistance'] };
const BOOTS = { slot: 'Boots', name: 'Trail Step', base: 'Laced Boots', mods: ['20% increased Movement Speed'] };

const CHARACTER = {
  level: 60,
  nodes: [100, 101, 102, 900],
  groups: [
    { gems: ['Arc Shot', 'Fast Hands', 'Weak Support'] },
    { gems: ['Ash Herald'] },
    { gems: ['Old Skill'] },
    { gems: ['Twin Skill', 'One', 'Two'] },
  ],
  items: [{ slot: 'Helmet', name: 'Old Cap', base: 'Felt Cap', mods: ['+10 to maximum Life'] }, LOOP_A, LOOP_B, BOOTS],
};
const REFERENCE = {
  level: 90,
  nodes: [100, 101, 102, 200, 201, 202, 300, 500, 501, 502, 503, 504],
  set1: [300],
  dexNodes: [200],
  groups: [
    { gems: ['Arc Shot', 'Fast Hands', 'Strong Support'], levels: [18, 1, 1] },
    { gems: ['Ash Herald', 'Extra One', 'Extra Two'], levels: [14, 1, 1] },
    { gems: ['New Skill', 'New Support'], levels: [12, 1] },
    { gems: ['Item Skill'], source: 'Item:5:Guide Amulet' },
    { gems: ['Twin Skill', 'One', 'Three', 'Four'] },
  ],
  items: [
    { slot: 'Helmet', name: 'Guide Crown', base: 'Gold Circlet', mods: ['+90 to maximum Energy Shield'] },
    // The character wears this ring in the other slot: no trade.
    { ...LOOP_B, slot: 'Ring 1' },
    { slot: 'Ring 2', name: 'Guide Band', base: 'Topaz Ring', mods: ['+30% to Lightning Resistance'] },
    BOOTS,
    { slot: 'Amulet', name: 'Guide Amulet', base: 'Jade Amulet', rarity: 'UNIQUE', mods: ['+25 to Dexterity'] },
    { slot: 'Jewel 1', name: 'Guide Jewel', base: 'Ruby', mods: ['5% increased Damage'] },
  ],
};
const CHARACTER_XML = buildXml(CHARACTER);
const REFERENCE_XML = buildXml(REFERENCE);
// A later stage of the reference: the same build with one more node.
const REFERENCE_NEXT_XML = buildXml({ ...REFERENCE, level: 95, nodes: [...REFERENCE.nodes, 600] });

const BASE = {
  CharacterLevel: 60, CombinedDPS: 1000, TotalDPS: 1000, Life: 2000, LifeUnreserved: 2000, EnergyShield: 100, Mana: 500, ManaUnreserved: 400, Spirit: 100, SpiritUnreserved: 20,
  TotalEHP: 20000, FireResist: 75, FireResistMax: 75, MissingFireResist: 0, ColdResist: 75, ColdResistMax: 75, MissingColdResist: 0, LightningResist: 75, LightningResistMax: 75,
  MissingLightningResist: 0, ChaosResist: 10, ChaosResistMax: 75, MissingChaosResist: 65, Str: 100, Dex: 150, Int: 80, ReqStr: 90, ReqDex: 150, ReqInt: 80, ManaCost: 20,
  PhysicalMaximumHitTaken: 4000, FireMaximumHitTaken: 9000, ColdMaximumHitTaken: 8000, LightningMaximumHitTaken: 9000, ChaosMaximumHitTaken: 3000, ManaPerSecondCost: 10, ManaRegenRecovery: 20,
};
const after = (dmgPct, defPct = 0, extra = {}) => ({ ...BASE, CombinedDPS: BASE.CombinedDPS * (1 + dmgPct / 100), TotalDPS: BASE.TotalDPS * (1 + dmgPct / 100), TotalEHP: BASE.TotalEHP * (1 + defPct / 100), ...extra });

// What the fake PoB2 measures for each candidate, by its key.
const MEASURED = {
  'item:Helmet': { after: after(0, 20), requires_level: 55 },
  'item:Ring 2': { after: after(-10, 0, { ColdResist: 60, MissingColdResist: 15 }), requires_level: 40 },
  'item:Amulet': { after: after(30), requires_level: 75 },
  'gem:1:strong support': { after: after(12, 0, { ReqInt: 100 }) },
  'gem:2:extra one': { after: after(0) },
  'gem:2:extra two': { fail: { reason: 'GEM_NOT_FOUND', detail: { gem: 'Extra Two' } } },
  'group:b3': { after: after(5), requires_level: 52 },
  'gem:4:three': { after: after(1) },
  'gem:4:four': { after: after(2) },
  'group:4': { after: after(4) },
  'passive:202': { after: after(8, 2) },
  'passive:504': { after: after(15) },
};
const node = (id, name, type = 'Normal', more = {}) => ({ id, name, type, ...more });
const PLAN = {
  missing: 8,
  ascendancy_missing: 0,
  other_ascendancy: 2,
  extras: 1,
  unknown: [777],
  refundable: 1,
  default_attribute_nodes: 1,
  tree_version: '0_5',
  blocks: [
    { key: 'passive:202', kind: 'notable', target: node(202, 'Sharp Eye', 'Notable'), route: 'reference', cost: 3, path: [node(200, 'Dexterity', 'Normal', { attribute: true }), node(201, 'Accuracy'), node(202, 'Sharp Eye', 'Notable')], includes: [], ops: [{ op: 'allocate', node: 200, attribute: 'dex' }, { op: 'allocate', node: 201 }, { op: 'allocate', node: 202 }] },
    {
      key: 'passive:504', kind: 'keystone', target: node(504, 'Far Keystone', 'Keystone'), route: 'reference', cost: 5,
      path: [node(500, 'Step'), node(501, 'Step'), node(502, 'Mid Notable', 'Notable'), node(503, 'Step'), node(504, 'Far Keystone', 'Keystone')],
      includes: [node(502, 'Mid Notable', 'Notable')],
      refunds: [node(900, 'Stray Node')],
      points_missing: 2,
      ops: [{ op: 'deallocate', node: 900 }, { op: 'allocate', node: 500 }, { op: 'allocate', node: 501 }, { op: 'allocate', node: 502 }, { op: 'allocate', node: 503 }, { op: 'allocate', node: 504 }],
    },
    { key: 'passive:small:650', kind: 'small', target: node(650, 'Lone Small'), members: [node(650, 'Lone Small')], skipped: 'NOT_CONNECTED' },
  ],
};
const POINTS = { level: 60, spent: 80, total_at_level: 82, available: 2, quest_points: 23, extra_points: 0, ascendancy_spent: 4, basis: 'pob2 progress estimate' };

function fakeWorker({ mode = 'ok' } = {}) {
  const calls = [];
  const sideOf = (session) => {
    const xml = fs.readFileSync(session.build_path, 'utf8');
    return { xml, def: xml.includes('Guide Crown') ? REFERENCE : CHARACTER, reference: xml.includes('Guide Crown') };
  };
  const snapshot = (session) => {
    const { def, reference } = sideOf(session);
    return {
      build: { class: 'Ranger', ascendancy: 'Deadeye', level: def.level, main_socket_group: 1, main_skill_identity: { display_label: 'Arc Shot', gems: ['Arc Shot'] }, primary_metric: 'CombinedDPS' },
      metrics: { ...BASE, CharacterLevel: def.level, ...(reference ? { CombinedDPS: 3000, TotalEHP: 40000 } : {}) },
      equipment: def.items.map((it) => ({ slot: it.slot, equipped: true, name: `${it.name}, ${it.base}`, base_name: it.base, rarity: it.rarity || 'RARE', raw: itemText(it) })),
      slots: def.items.map((it) => it.slot),
      skill_groups: { main: 1, file_checked: true, groups: def.groups.map((g, i) => ({ group: i + 1, label: '', main: i === 0, enabled: true, source: g.source || null, gems: g.gems.map((name, j) => ({ gem_index: j + 1, name, support: j > 0, level: g.levels?.[j] ?? 10, quality: 0, enabled: true })) })) },
      presets: {},
      host_ms: 1,
    };
  };
  const rankChanges = (p) => {
    const keys = [...p.candidates.map((c) => c.key), ...(p.passives ? PLAN.blocks.filter((b) => !b.skipped).map((b) => b.key) : [])];
    const opsOf = new Map([...p.candidates.map((c) => [c.key, c.ops]), ...PLAN.blocks.map((b) => [b.key, b.ops || []])]);
    let stopped = null;
    const rows = keys.map((key, i) => {
      if (mode === 'time' && i >= 3) {
        stopped = 'TIME_LIMIT';
        return { key, status: 'not_measured', reason: 'TIME_LIMIT' };
      }
      if (mode === 'mismatch' && i >= 2) {
        stopped = 'RESTORE_MISMATCH';
        return { key, status: 'not_measured', reason: 'RESTORE_MISMATCH' };
      }
      const m = MEASURED[key];
      if (!m) return { key, status: 'failed', reason: 'ENGINE_ERROR', error: `no canned row for ${key}` };
      const ops = opsOf.get(key).map((op, j) => (m.fail && j === 0 ? { index: j + 1, op: op.op, status: 'failed', reason: m.fail.reason, detail: m.fail.detail } : { index: j + 1, op: op.op, status: 'applied' }));
      return { key, status: 'measured', ops, applied: ops.filter((o) => o.status === 'applied').length, after: m.after || { ...BASE }, requires_level: m.requires_level, main_group: 1, ms: 5 };
    });
    return { before: { ...BASE }, points: POINTS, main_group: 1, ...(p.passives ? { passive_plan: PLAN } : {}), rows, ...(stopped ? { stopped } : {}), ...(mode === 'mismatch' ? { mismatch: { after: keys[1], field: 'Life', before: 2000, now: 2001 } } : {}), restore_checks: rows.filter((r) => r.status === 'measured').length, time_ms: 40, time_limit_ms: p.time_limit_ms };
  };
  return {
    calls,
    getStatus: () => ({ state: 'fake', running: true }),
    async shutdown() {},
    async request(method, params) {
      calls.push({ method, params });
      if (method === 'copilot_session') return { ok: true, data: snapshot(params.session) };
      if (method === 'copilot_lua' && params.method === 'apply_changes') {
        const ops = params.params.ops || [];
        // No ops: the lab asks for the file as PoB2 writes it. With ops: one change set measured on a fresh build.
        if (!ops.length) return { ok: true, data: { result: { xml: sideOf(params.session).xml, ops: [], applied: 0, before: { ...BASE }, after: { ...BASE } } } };
        return { ok: true, data: { result: { before: { ...BASE }, after: after(3), ops: ops.map((op, i) => ({ index: i + 1, op: op.op, status: 'applied' })), applied: ops.length, points_used: 80, build: snapshot(params.session).build } } };
      }
      if (method === 'copilot_lua' && params.method === 'find_nodes') return { ok: true, data: { result: { results: params.params.queries.map((q) => ({ query: q, matches: [{ id: q, name: `Node ${q}`, type: 'Normal', allocated: false }] })) } } };
      if (method === 'copilot_lua' && params.method === 'rank_changes') return { ok: true, data: { result: rankChanges(params.params) } };
      return { ok: false, code: 'UNKNOWN', error: `fake worker: ${method} ${params?.method || ''}` };
    },
  };
}

async function newCopilot({ mode, roles = true } = {}) {
  const worker = fakeWorker({ mode });
  const c = createCopilot({ dataDir: fs.mkdtempSync(path.join(TMP, 'cp-')), pobPath: FAKE_POB, knowledge: false, market: false, engineOptions: { worker, env: {}, discover: false } });
  const ref = await c.toolbox.call('import_build', { input: REFERENCE_XML, name: 'Guide', ...(roles ? { role: 'reference' } : {}) });
  assert.equal(ref.ok, true, JSON.stringify(ref));
  const chr = await c.toolbox.call('import_build', { input: CHARACTER_XML, name: 'Mine', ...(roles ? { role: 'character' } : {}) });
  assert.equal(chr.ok, true, JSON.stringify(chr));
  return { c, worker, reference: ref.data.build.id, character: chr.data.build.id };
}
const ok = (res) => {
  assert.ok(res.ok, `${res.code}: ${res.error} ${JSON.stringify(res.details || '')}`);
  return res.data;
};
const rankCall = (worker) => worker.calls.filter((x) => x.method === 'copilot_lua' && x.params.method === 'rank_changes').at(-1)?.params;
const ids = (rows) => rows.map((r) => r.id);

// =====================================================================================================================
await test('the tool is in the plan group and its Lua method unloads the build afterwards', async () => {
  const { c } = await newCopilot();
  const tool = c.toolbox.list().find((t) => t.name === 'rank_reference_changes');
  assert.ok(tool, 'rank_reference_changes is listed');
  assert.equal(c.toolbox.groups().find((g) => g.name === 'plan').status, 'loaded');
  assert.ok(LUA_MUTATING.has('rank_changes'));
  await c.shutdown();
});

await test('without the engine or the lab it answers UNAVAILABLE; bad arguments are refused', async () => {
  const tb = createToolbox({ groups: ['plan'], services: {} });
  assert.equal((await tb.call('rank_reference_changes', {})).code, CODES.UNAVAILABLE);
  const { c } = await newCopilot();
  for (const args of [{ objective: 'speed' }, { stage: 'last' }, { kinds: ['jewel'] }, { time_limit_s: 1 }, { reference_revision: 'x' }]) {
    assert.equal((await c.toolbox.call('rank_reference_changes', args)).code, CODES.INVALID_ARGS, JSON.stringify(args));
  }
  await c.shutdown();
});

await test('no build with the role, or the same build twice, is refused with a reason', async () => {
  const { c, character } = await newCopilot({ roles: false });
  let r = await c.toolbox.call('rank_reference_changes', {});
  assert.deepEqual([r.code, r.details?.reason], [CODES.INVALID_ARGS, 'no-character']);
  r = await c.toolbox.call('rank_reference_changes', { character });
  assert.deepEqual([r.code, r.details?.reason], [CODES.INVALID_ARGS, 'no-reference']);
  r = await c.toolbox.call('rank_reference_changes', { character, reference: character });
  assert.deepEqual([r.code, r.details?.reason], [CODES.INVALID_ARGS, 'same-build']);
  await c.shutdown();
});

await test('differences become candidates, each sent alone to one PoB2 session', async () => {
  const { c, worker, character } = await newCopilot();
  const first = ok(await c.toolbox.call('rank_reference_changes', {}));
  const call = rankCall(worker);
  assert.equal(call.session.build_path.includes(character), true, 'measured on the character');
  const p = call.params;
  const byKey = new Map(p.candidates.map((x) => [x.key, x.ops]));
  // Items: the reference's own text, by slot. The ring the character already wears in the other slot is no trade, the
  // boots are the same, and a jewel socket never reaches the engine.
  assert.deepEqual([...byKey.keys()].filter((k) => k.startsWith('item:')).sort(), ['item:Amulet', 'item:Helmet', 'item:Ring 2']);
  assert.deepEqual(byKey.get('item:Helmet'), [{ op: 'equip', slot: 'Helmet', item_raw: itemText(REFERENCE.items[0]) }]);
  // One gem for one gem: the reference's in the place of the character's, with the reference's level.
  assert.deepEqual(byKey.get('gem:1:strong support'), [{ op: 'set_gem', group: 1, gem_index: 3, gem: 'Strong Support', level: 1, quality: 0 }]);
  // Gems the character lacks in a group it has: one candidate each, added to the group.
  assert.deepEqual(byKey.get('gem:2:extra one'), [{ op: 'set_gem', group: 2, gem: 'Extra One', level: 1, quality: 0 }]);
  assert.ok(byKey.has('gem:2:extra two'));
  // Several gems in and out: each new gem alone, and the group made like the reference's (the character's out first).
  assert.deepEqual(byKey.get('gem:4:three'), [{ op: 'set_gem', group: 4, gem: 'Three', level: 10, quality: 0 }]);
  assert.deepEqual(byKey.get('group:4'), [{ op: 'remove_gem', group: 4, gem_index: 3 }, { op: 'set_gem', group: 4, gem: 'Three', level: 10, quality: 0 }, { op: 'set_gem', group: 4, gem: 'Four', level: 10, quality: 0 }]);
  // A group only the reference has: created whole. A group an item grants comes with the item, never alone.
  assert.deepEqual(byKey.get('group:b3'), [{ op: 'add_group', gems: [{ gem: 'New Skill', level: 12, quality: 0 }, { gem: 'New Support', level: 1, quality: 0 }] }]);
  assert.ok(!byKey.has('group:b4'));
  // Passives: the reference's nodes, without its weapon-set ones, with its attribute choices, for the objective asked.
  assert.deepEqual(p.passives.nodes, REFERENCE.nodes);
  assert.deepEqual(p.passives.skip, [300]);
  assert.deepEqual(p.passives.attributes, { 200: 'dex' });
  assert.deepEqual([p.passives.objective, p.passives.metric], ['balanced', first.damage_metric.field]);
  assert.ok(first.damage_metric.field);
  assert.ok(p.time_limit_ms > 0 && p.time_limit_ms <= 30000);
  await c.shutdown();
});

await test('rows are sorted into better, blocked, worse, neutral and not measured', async () => {
  const { c, character, reference } = await newCopilot();
  const d = ok(await c.toolbox.call('rank_reference_changes', { objective: 'damage' }));
  assert.deepEqual([d.objective, d.character.id, d.reference.id, d.character.level, d.reference.level], ['damage', character, reference, 60, 90]);
  assert.equal(d.gains_additive, false);
  assert.ok(d.notes.some((n) => n.startsWith('NOT_ADDITIVE')) && d.notes.some((n) => n.startsWith('GUIDE_ITEMS')));
  // Better for the objective, best first.
  assert.deepEqual(ids(d.ranking), ['gem:1:strong support', 'passive:202', 'group:b3', 'group:4', 'gem:4:four', 'gem:4:three']);
  assert.deepEqual(d.ranking.map((r) => r.damage.pct), [12, 8, 5, 4, 2, 1]);
  // Measured, but the character cannot use it yet: the item's level, or passive points it does not have.
  assert.deepEqual(ids(d.blocked), ['item:Amulet', 'passive:504']);
  assert.deepEqual(d.blocked[0].usable, { ok: false, level_required: 75, character_level: 60 });
  assert.deepEqual(d.blocked[1].usable, { ok: false, points_missing: 2 });
  // Worse is shown apart, with what it breaks.
  assert.deepEqual(ids(d.worse), ['item:Ring 2']);
  assert.ok(d.worse[0].problems.some((x) => x.startsWith('RES_CAP_LOST: cold')), JSON.stringify(d.worse[0].problems));
  assert.deepEqual(ids(d.neutral).sort(), ['gem:2:extra one', 'item:Helmet']);
  // A new problem the change creates goes with the row.
  assert.ok(d.ranking[0].problems.some((x) => x.startsWith('ATTRIBUTE_REQUIREMENT_UNMET: int')));
  assert.deepEqual(d.ranking[0].side_effects.map((s) => s.field), ['ReqInt']);
  // Not measured, each with its reason.
  const why = Object.fromEntries(d.not_measured.map((r) => [r.id, r.reason]));
  assert.deepEqual(why, {
    'item:Jewel 1': 'JEWEL_SOCKETS_NOT_SUPPORTED',
    'group:b4': 'GROUP_GRANTED_BY_SOURCE',
    'passives:weapon-sets': 'WEAPON_SET_PASSIVE',
    'passive:small:650': 'NOT_CONNECTED',
    'passives:unknown': 'UNKNOWN_NODE',
    'passives:ascendancy': 'DIFFERENT_ASCENDANCY',
    'gem:2:extra two': 'GEM_NOT_FOUND',
  });
  assert.deepEqual(d.not_measured.find((r) => r.id === 'gem:2:extra two').missing, ['Extra Two']);
  assert.deepEqual(d.counts, { differences: 18, measured: 11, ranking: 6, blocked: 2, worse: 1, neutral: 2, not_verified: 0, not_measured: 7 });
  assert.deepEqual(d.skipped, { reference_empty_slots: 0, same_item_other_slot: 1, character_only_groups: 1, gem_level_differences: 3, passives_missing: 8, ascendancy_missing: 0, character_only_passives: 1 });
  assert.ok(d.warnings.some((w) => w.startsWith('ATTRIBUTE_NODES_DEFAULT')));
  assert.deepEqual([d.search.candidates_evaluated, d.search.candidates_considered, d.search.truncated, d.search.partial], [11, 12, false, false]);
  assert.equal(d.evidence, 'simulated');
  await c.shutdown();
});

await test('the objective changes the order, not the measurements', async () => {
  const { c } = await newCopilot();
  const def = ok(await c.toolbox.call('rank_reference_changes', { objective: 'defense' }));
  assert.deepEqual(ids(def.ranking), ['item:Helmet', 'passive:202']);
  assert.deepEqual(def.ranking.map((r) => r.score_pct), [20, 2]);
  const bal = ok(await c.toolbox.call('rank_reference_changes', {}));
  assert.equal(bal.objective, 'balanced');
  assert.deepEqual(ids(bal.ranking).slice(0, 3), ['item:Helmet', 'gem:1:strong support', 'passive:202']);
  assert.deepEqual(bal.ranking.slice(0, 3).map((r) => r.score_pct), [10, 6, 5]);
  await c.shutdown();
});

await test('a row carries the structured changes of the lab and, for passives, cost and refunds', async () => {
  const { c, character } = await newCopilot();
  const d = ok(await c.toolbox.call('rank_reference_changes', { objective: 'damage' }));
  const block = d.ranking.find((r) => r.id === 'passive:202');
  assert.deepEqual([block.kind, block.node_kind, block.cost, block.route, block.target.name], ['passive', 'notable', 3, 'reference', 'Sharp Eye']);
  assert.deepEqual(block.path.map((n) => n.id), [200, 201, 202]);
  assert.deepEqual(block.points, { pool: 'passive', cost: 3, available: 2, refunded: 0, missing: 0 });
  assert.deepEqual(block.changes, [{ type: 'allocate_passive', node: 200, attribute: 'dex' }, { type: 'allocate_passive', node: 201 }, { type: 'allocate_passive', node: 202 }]);
  assert.equal(block.score_per_point_pct, 2.667);
  const far = d.blocked.find((r) => r.id === 'passive:504');
  assert.deepEqual([far.node_kind, far.refunds.map((n) => n.name), far.includes.map((n) => n.name)], ['keystone', ['Stray Node'], ['Mid Notable']]);
  assert.deepEqual(far.changes[0], { type: 'deallocate_passive', node: 900 });
  assert.deepEqual(d.points, POINTS);
  // Every row's changes are the lab's own: they resolve to the ops that were measured.
  const lab = c.services.lab;
  for (const row of [...d.ranking, ...d.blocked, ...d.worse, ...d.neutral]) {
    const { ops, unresolved } = await lab.toOps(row.changes, { build: character });
    assert.deepEqual([unresolved.length, ops.length], [0, row.changes.length], row.id);
  }
  const swap = d.ranking.find((r) => r.id === 'gem:1:strong support');
  assert.deepEqual([swap.kind, swap.gem, swap.replaces_gem, swap.group], ['gem', 'Strong Support', 'Weak Support', 1]);
  const item = d.blocked.find((r) => r.id === 'item:Amulet');
  assert.deepEqual([item.slot, item.item.name, item.replaces], ['Amulet', 'Guide Amulet', null]);
  assert.equal(item.changes[0].item_text, itemText(REFERENCE.items[4]));
  await c.shutdown();
});

await test('kinds narrows what is compared', async () => {
  const { c, worker } = await newCopilot();
  const d = ok(await c.toolbox.call('rank_reference_changes', { kinds: ['item'] }));
  const p = rankCall(worker).params;
  assert.equal(p.passives, undefined);
  assert.ok(p.candidates.every((x) => x.key.startsWith('item:')));
  assert.ok([...d.ranking, ...d.blocked, ...d.worse, ...d.neutral].every((r) => r.kind === 'item'));
  await c.shutdown();
});

await test('the time limit gives a partial result that says so', async () => {
  const { c } = await newCopilot({ mode: 'time' });
  const d = ok(await c.toolbox.call('rank_reference_changes', { objective: 'damage', time_limit_s: 5 }));
  assert.deepEqual([d.search.truncated, d.search.partial, d.search.stop_reason, d.search.time_limit_ms], [true, true, 'TIME_LIMIT', 5000]);
  assert.ok(d.warnings.some((w) => w.startsWith('PARTIAL_RESULT')));
  const late = d.not_measured.filter((r) => r.reason === 'TIME_LIMIT');
  assert.equal(late.length, d.search.candidates_considered - 3);
  // What was not measured still says what it is, so it can be asked again.
  assert.ok(late.every((r) => r.kind && Array.isArray(r.changes) && r.changes.length));
  await c.shutdown();
});

await test('a session that does not come back to the same numbers falls back to a fresh build per change', async () => {
  const { c, worker } = await newCopilot({ mode: 'mismatch' });
  const d = ok(await c.toolbox.call('rank_reference_changes', { objective: 'damage' }));
  assert.ok(d.warnings.some((w) => w.startsWith('SESSION_RESTORE_FALLBACK')));
  const fresh = worker.calls.filter((x) => x.method === 'copilot_lua' && x.params.method === 'apply_changes' && (x.params.params.ops || []).length);
  assert.equal(fresh.length, d.search.candidates_considered - 2);
  assert.equal(d.search.measured_on_fresh_build, fresh.length);
  assert.equal(d.not_measured.filter((r) => r.reason === 'RESTORE_MISMATCH').length, 0);
  assert.equal(d.counts.measured, d.search.candidates_considered);
  await c.shutdown();
});

await test('a reference with stages: the stage of the level, the next one, or a revision given', async () => {
  const { c, reference } = await newCopilot();
  const added = await c.engine.saveRevision(reference, { xml: REFERENCE_NEXT_XML, label: 'late' });
  c.engine.builds.patch(reference, { planner: { format: 'test', stages: [{ index: 1, revision: 'r1', label: 'Act 3', level: 40 }, { index: 2, revision: added.revision.id, label: 'Maps', level: 80 }] } });
  let d = ok(await c.toolbox.call('rank_reference_changes', {}));
  assert.deepEqual([d.reference.revision, d.reference.stage_choice, d.reference.stage, d.reference.stages], ['r1', 'at', { index: 1, label: 'Act 3', level: 40, revision: 'r1' }, 2]);
  d = ok(await c.toolbox.call('rank_reference_changes', { stage: 'next' }));
  assert.deepEqual([d.reference.revision, d.reference.stage_choice, d.reference.stage.label], [added.revision.id, 'next', 'Maps']);
  d = ok(await c.toolbox.call('rank_reference_changes', { reference_revision: 'r1' }));
  assert.deepEqual([d.reference.revision, d.reference.stage_choice], ['r1', 'given']);
  await c.shutdown();
});

await test('items of a reference that came from the Build Planner file are not verified, never ranked', async () => {
  const { c, reference } = await newCopilot();
  c.engine.builds.patch(reference, { planner: { format: 'test', stages: [{ index: 1, revision: 'r1', label: 'Only', level: 90 }] } });
  const d = ok(await c.toolbox.call('rank_reference_changes', { objective: 'damage' }));
  assert.equal(d.reference.from_planner, true);
  assert.deepEqual(ids(d.not_verified).sort(), ['item:Amulet', 'item:Helmet', 'item:Ring 2']);
  assert.ok(d.not_verified.every((r) => r.reason === 'PLANNER_ITEM' && r.from_planner === true && r.damage));
  assert.ok(![...d.ranking, ...d.blocked, ...d.worse, ...d.neutral].some((r) => r.kind === 'item'));
  assert.ok(d.warnings.some((w) => w.startsWith('REFERENCE_FROM_PLANNER')));
  // With one stage below the character there is no next one: the tool says so and uses the stage it has.
  const next = ok(await c.toolbox.call('rank_reference_changes', { stage: 'next' }));
  assert.ok(next.warnings.some((w) => w.startsWith('NO_NEXT_STAGE')));
  assert.equal(next.reference.stage_choice, 'at');
  await c.shutdown();
});

await test('another class or another tree version: passives are not compared, and it says why', async () => {
  const worker = fakeWorker();
  const c = createCopilot({ dataDir: fs.mkdtempSync(path.join(TMP, 'cp-')), pobPath: FAKE_POB, knowledge: false, market: false, engineOptions: { worker, env: {}, discover: false } });
  const ref = ok(await c.toolbox.call('import_build', { input: buildXml({ ...REFERENCE, classId: 5, className: 'Warrior' }), name: 'Guide', role: 'reference' }));
  ok(await c.toolbox.call('import_build', { input: CHARACTER_XML, name: 'Mine', role: 'character' }));
  let d = ok(await c.toolbox.call('rank_reference_changes', {}));
  assert.equal(rankCall(worker).params.passives, undefined);
  assert.equal(d.not_measured.find((r) => r.id === 'passives').reason, 'DIFFERENT_CLASS');
  assert.ok(d.warnings.some((w) => w.startsWith('DIFFERENT_CLASS')));
  await c.engine.saveRevision(ref.build.id, { xml: buildXml({ ...REFERENCE, treeVersion: '0_4' }), label: 'old tree' });
  d = ok(await c.toolbox.call('rank_reference_changes', {}));
  assert.deepEqual([d.not_measured.find((r) => r.id === 'passives').reason, d.not_measured.find((r) => r.id === 'passives').reference_tree], ['TREE_VERSION_MISMATCH', '0_4']);
  await c.shutdown();
});

await test('nothing is saved: the builds keep their revisions', async () => {
  const { c, character, reference } = await newCopilot();
  ok(await c.toolbox.call('rank_reference_changes', {}));
  const list = ok(await c.toolbox.call('list_builds')).builds;
  assert.deepEqual(list.map((b) => [b.id, b.revision_count]).sort(), [[character, 1], [reference, 1]].sort());
  await c.shutdown();
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`test:copilot-reference: ${passed} ok, ${failed} falharam`);
process.exit(failed ? 1 : 0);
