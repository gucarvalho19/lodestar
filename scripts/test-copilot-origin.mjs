// list_not_calculated and explain_stat (D45) without PoB2: a fake PoB worker with canned Lua answers. Checks how the
// bridge's answer becomes the list (one entry per thing, by severity), that an item the build file equips and PoB2 did
// not load is found by comparing the file with the loaded build, that modifier rows are cut without touching the
// totals, and that a number PoB2 gives no origin for says so. The real engine is covered by
// test-copilot-origin-engine.mjs. Every name and line below is invented.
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
const { entriesOf, summaryOf, socketsOf, slotsOf, itemsNotLoaded, NOT_COVERED } = require('../main/src/copilot/optimize/not-calculated.cjs');
const { statOut, STAT_IDS, STATS } = require('../main/src/copilot/optimize/explain-stat.cjs');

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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-copilot-origin-'));
const FAKE_POB = path.join(TMP, 'pob');
for (const rel of ['Launch.lua', 'Modules/Main.lua', 'Modules/Build.lua', 'Data/ModItem.lua', 'lua51.dll', 'lua/xml.lua']) {
  fs.mkdirSync(path.dirname(path.join(FAKE_POB, rel)), { recursive: true });
  fs.writeFileSync(path.join(FAKE_POB, rel), '');
}

// An invented build file: three items in the active set (one in the other weapon set), one jewel in the tree.
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build level="60" className="Warrior" ascendClassName="None" targetVersion="0_1" mainSocketGroup="1"/>
	<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" mainActiveSkill="1"><Gem nameSpec="Invented Slam" level="10" quality="0" enabled="true"/></Skill></SkillSet></Skills>
	<Items activeItemSet="2">
		<Item id="1">
Rarity: RARE
Test Helm
Invented Helmet
Implicits: 0
+10 to maximum Life
		</Item>
		<Item id="2">
Rarity: RARE
Test Ring
Invented Ring That PoB Lacks
Implicits: 0
+5 to Strength
+7 to Dexterity
		</Item>
		<Item id="3">
Rarity: MAGIC
Invented Jewel
		</Item>
		<Item id="4">
Rarity: NORMAL
Invented Spear
		</Item>
		<ItemSet id="1" title="Other"><Slot name="Helmet" itemId="4"/></ItemSet>
		<ItemSet id="2" title="Worn">
			<Slot name="Helmet" itemId="1" itemPbURL=""/>
			<Slot name="Ring 1" itemId="2" itemPbURL=""/>
			<Slot name="Weapon 1 Swap" itemId="4" itemPbURL=""/>
			<Slot name="Boots" itemId="0" itemPbURL=""/>
		</ItemSet>
	</Items>
	<Tree activeSpec="1">
		<Spec treeVersion="0_1" classId="1" ascendClassId="0" nodes="1,2,3">
			<Sockets>
				<Socket nodeId="900" itemId="3"/>
				<Socket nodeId="901" itemId="0"/>
			</Sockets>
		</Spec>
	</Tree>
	<Config/>
</PathOfBuilding2>
`;

// What copilot_origin.lua not_calculated answers for that build: the ring is gone (PoB2 has no such base), the jewel
// sits in a socket that is not allocated, the helmet has one line read in part, one flask is not active.
const NOT_CALCULATED = {
  items: [
    { slot: 'Helmet', item_id: 1, kind: 'item', name: 'Test Helm, Invented Helmet', base: 'Invented Helmet', rarity: 'RARE', counted: true, lines_total: 3, unread: [{ line: '10% more Invented Things while Testing', reason: 'PARTLY_RECOGNIZED', unparsed: 'while Testing' }] },
    { slot: 'Weapon 1 Swap', item_id: 4, kind: 'item', name: 'Invented Spear', base: 'Invented Spear', rarity: 'NORMAL', counted: false, off_reason: 'OTHER_WEAPON_SET', lines_total: 0, unread: [] },
    { slot: 'Jewel 900', node: 900, item_id: 3, kind: 'jewel', name: 'Invented Jewel', base: 'Invented Jewel', rarity: 'MAGIC', counted: false, off_reason: 'SOCKET_NOT_ALLOCATED', lines_total: 0, unread: [] },
    { slot: 'Flask 1', item_id: 9, kind: 'flask', name: 'Invented Flask', base: 'Invented Flask', rarity: 'MAGIC', counted: false, off_reason: 'FLASK_NOT_ACTIVE', lines_total: 0, unread: [] },
  ],
  loaded_item_ids: [1, 3, 4, 9],
  weapon_set: 1,
  gems_total: 4,
  passives: [{ node: 77, name: 'Invented Notable', type: 'Notable', lines: [{ line: 'Invented line nobody reads', reason: 'NOT_RECOGNIZED' }] }],
  passives_allocated: 3,
  gems: [
    { group: 1, gem_index: 2, name: 'Invented Support', support: true, skill: 'Invented Slam', code: 'SUPPORT_NOT_APPLIED' },
    { group: 2, gem_index: 1, name: 'Gone Gem', support: false, skill: 'Gone Gem', code: 'UNKNOWN_GEM', message: 'Unrecognised gem' },
    { group: 3, gem_index: 1, name: 'Off Gem', support: false, skill: 'Off Gem', code: 'GEM_DISABLED' },
    { group: 3, gem_index: 2, name: 'Ignored', support: false, skill: 'Off Gem', code: 'SOMETHING_NEW' },
  ],
  custom_modifiers: [
    { title: 'Default', enabled: true, origin: 'build', lines: [{ line: '+10 to maximum Life', status: 'recognized' }, { line: 'Invented custom line', status: 'unsupported', reason: 'NOT_RECOGNIZED' }] },
    { title: 'Old ideas', enabled: false, origin: 'build', lines: [{ line: '+1 to Strength', status: 'recognized' }] },
  ],
};

const modRows = (n, type, stat) =>
  Array.from({ length: n }, (_, i) => ({ source_type: i % 2 ? 'Tree' : 'Item', kind: i % 2 ? 'passive' : 'item', name: `Source ${i}`, ...(i % 2 ? { node: 100 + i } : { slot: 'Helmet', item_id: 1 }), type, stat, value: n - i, display: `${n - i}` }));
const lifeRows = [...modRows(20, 'BASE', 'Life'), { source_type: 'Strength', kind: 'other', name: null, type: 'BASE', stat: 'Life', value: 40 }];
// 20 + 19 + ... + 1 = 210, plus 40 from the attribute.
const EXPLAIN = {
  Life: {
    pob_stat: 'Life', value: 1050, pob_label: 'Total Life', shown_in_pob_sidebar: true, breakdown_key: 'Life', available: true,
    sections: [
      { kind: 'formula', lines: ['250 (base)', 'x 4.20 (increased/reduced)', '= 1050'] },
      { kind: 'mods', label: 'Player modifiers', of: 'player', mod_type: 'BASE', rows: lifeRows, totals: [{ type: 'BASE', stat: 'Life', rows: 21, listed: 250, total: 250, matches: true, by_kind: { item: 110, passive: 100, other: 40 } }] },
      { kind: 'table', label: 'Slots', columns: [{ key: 'base', label: 'Base' }, { key: 'slot', label: 'Slot' }], rows: [{ base: 10, slot: 'Helmet' }] },
    ],
  },
  TotalEHP: { pob_stat: 'TotalEHP', value: 9000.123456, pob_label: 'Effective Hit Pool', shown_in_pob_sidebar: true, available: true, sections: [{ kind: 'formula', lines: ['90 x 100 = 9000'] }] },
  CritMultiplier: { pob_stat: 'CritMultiplier', value: 2, pob_label: 'Crit Multiplier', shown_in_pob_sidebar: false, available: false, reason: 'NO_BREAKDOWN', sections: [] },
  FireResist: {
    pob_stat: 'FireResist', value: 75, over_cap: 12, pob_label: 'Fire Resistance', shown_in_pob_sidebar: true, available: true,
    sections: [{ kind: 'mods', of: 'player', rows: modRows(2, 'BASE', 'FireResist'), totals: [{ type: 'BASE', stat: 'FireResist', rows: 2, listed: 3, total: 87, matches: false, by_kind: { item: 2, passive: 1 } }] }],
  },
  TotalDPS: {
    pob_stat: 'TotalDPS', value: 1000, pob_label: 'Hit DPS', shown_in_pob_sidebar: true, available: true, box: 'HitDamage',
    sections: [
      { kind: 'formula', lines: ['500 x 2 = 1000'] },
      { kind: 'mods', row: 'MH Total Increased', column: 'All Types', column_index: 1, pob_value: '50%', of: 'player', mod_type: 'INC', rows: modRows(3, 'INC', 'Damage'), totals: [{ type: 'INC', stat: 'Damage', rows: 3, listed: 6, total: 6, matches: true, by_kind: { item: 4, passive: 2 } }] },
      { kind: 'mods', row: 'MH Total Increased', column: 'Fire', column_index: 3, pob_value: '10%', of: 'player', mod_type: 'INC', rows: modRows(1, 'INC', 'FireDamage'), totals: [{ type: 'INC', stat: 'FireDamage', rows: 1, listed: 1, total: 1, matches: true, by_kind: { item: 1 } }] },
      { kind: 'mods', row: 'MH Eff. DPS Mod', column: 'Fire', column_index: 3, label: 'Enemy modifiers', of: 'enemy', rows: [{ source_type: 'Config', kind: 'config', name: null, type: 'BASE', stat: 'FireResist', value: 40 }], totals: [] },
      { kind: 'table', row: 'MH Hit Damage', column: 'Fire', column_index: 3, columns: [{ key: 'source', label: 'From' }, { key: 'total', label: 'Total' }], rows: [{ source: 'Fire', total: '10 to 20' }] },
    ],
  },
};

const BASE = { CharacterLevel: 60, CombinedDPS: 1500, TotalDPS: 1000, Life: 1050, TotalEHP: 9000, CritMultiplier: 2, FireResist: 75 };

function fakeWorker({ nc = NOT_CALCULATED, supported = true, skillGroups = null, unrecognized = [] } = {}) {
  const calls = [];
  const info = { class: 'Warrior', ascendancy: '', level: 60, main_socket_group: 1, main_skill_identity: { display_label: 'Invented Slam', gems: ['Invented Slam'] }, primary_metric: 'CombinedDPS' };
  return {
    calls,
    getStatus: () => ({ state: 'fake', running: true }),
    async shutdown() {},
    async request(method, params) {
      calls.push({ method, params });
      if (method === 'copilot_session') return { ok: true, data: { build: info, metrics: { ...BASE }, equipment: [], slots: [], presets: {}, unrecognized_gems: unrecognized, skill_groups: skillGroups, host_ms: 1 } };
      if (method === 'copilot_lua' && params.method === 'not_calculated') return { ok: true, data: { result: nc, host_ms: 1 } };
      if (method === 'copilot_lua' && params.method === 'explain_stat') {
        if (!supported) return { ok: true, data: { result: { supported: false, main_skill: 'Invented Slam', stats: [] }, host_ms: 1 } };
        const stats = params.params.stats.map((s) => ({ id: s.id, ...(EXPLAIN[s.stat] || { pob_stat: s.stat, available: false, reason: 'NO_SIDEBAR_ROW', sections: [] }) }));
        return { ok: true, data: { result: { supported: true, main_skill: 'Invented Slam', stats }, host_ms: 1 } };
      }
      return { ok: false, code: 'UNKNOWN', error: `fake worker: ${method} ${params?.method || ''}` };
    },
  };
}

async function newCopilot(workerOptions) {
  const worker = fakeWorker(workerOptions);
  const dataDir = fs.mkdtempSync(path.join(TMP, 'cp-'));
  const c = createCopilot({ dataDir, pobPath: FAKE_POB, knowledge: false, market: false, engineOptions: { worker, env: {}, discover: false } });
  const imp = await c.toolbox.call('import_build', { input: XML });
  assert.equal(imp.ok, true, JSON.stringify(imp));
  return { c, worker };
}
const ok = (res) => {
  assert.ok(res.ok, `${res.code}: ${res.error} ${JSON.stringify(res.details || '')}`);
  return res.data;
};
const luaCalls = (worker, method) => worker.calls.filter((x) => x.method === 'copilot_lua' && x.params.method === method);

// =====================================================================================================================
await test('the two tools are in the plan group, read-only for the host, and refuse without the engine', async () => {
  const { c } = await newCopilot();
  const names = c.toolbox.list({ group: 'plan' }).map((t) => t.name);
  for (const n of ['list_not_calculated', 'explain_stat']) assert.ok(names.includes(n), n);
  // Neither changes the build PoB2 has loaded: the host does not have to unload it afterwards.
  for (const m of ['not_calculated', 'explain_stat']) assert.ok(!LUA_MUTATING.has(m), m);
  const tb = createToolbox({ groups: ['plan'], services: {} });
  for (const [name, args] of [['list_not_calculated', {}], ['explain_stat', { stat: 'life' }]]) assert.equal((await tb.call(name, args)).code, CODES.UNAVAILABLE, name);
  await c.shutdown();
});

await test('the build file is read by slot and by jewel socket, every weapon set included', () => {
  assert.deepEqual(slotsOf(XML, 2), { Helmet: 1, 'Ring 1': 2, 'Weapon 1 Swap': 4 });
  assert.deepEqual(slotsOf(XML, 1), { Helmet: 4 });
  assert.deepEqual(socketsOf(XML), [{ node: 900, item_id: 3 }]);
  assert.deepEqual(socketsOf('<PathOfBuilding2/>'), []);
  const lost = itemsNotLoaded(XML, NOT_CALCULATED);
  assert.equal(lost.checked, true);
  assert.deepEqual(lost.rows, [{ slot: 'Ring 1', item_id: 2, name: 'Test Ring', base: 'Invented Ring That PoB Lacks', rarity: 'rare', reason: 'UNKNOWN_BASE', lines_total: 2 }]);
  // PoB2 has the item and its slot came out empty: said as such, not as an unknown base.
  assert.equal(itemsNotLoaded(XML, { ...NOT_CALCULATED, loaded_item_ids: [1, 2, 3, 4] }).rows[0].reason, 'NOT_IN_SLOT');
  // Without the file nothing is claimed.
  assert.deepEqual(itemsNotLoaded(null, NOT_CALCULATED), { checked: false, rows: [] });
});

await test('list_not_calculated: one entry per thing, the item PoB2 did not load first', async () => {
  const { c, worker } = await newCopilot({ unrecognized: [{ group: 2, gem_index: 1, name: 'Gone Gem', message: 'Unrecognised gem' }, { group: 5, gem_index: 3, name: 'Only In Snapshot' }] });
  const d = ok(await c.toolbox.call('list_not_calculated', {}));
  assert.equal(luaCalls(worker, 'not_calculated').length, 1);
  const brief = d.entries.map((e) => `${e.severity}/${e.kind}/${e.code}`);
  assert.deepEqual(brief, [
    'missing/item/ITEM_NOT_LOADED',
    'missing/gem/UNKNOWN_GEM',
    'missing/gem/UNKNOWN_GEM',
    'line/item/ITEM_LINE_NOT_READ',
    'line/passive/PASSIVE_LINE_NOT_READ',
    'line/custom_modifier/CUSTOM_MODIFIER_NOT_READ',
    'inactive/item/OTHER_WEAPON_SET',
    'inactive/jewel/SOCKET_NOT_ALLOCATED',
    'inactive/flask/FLASK_NOT_ACTIVE',
    'inactive/gem/SUPPORT_NOT_APPLIED',
    'inactive/gem/GEM_DISABLED',
    'inactive/custom_modifier/CUSTOM_BLOCK_DISABLED',
  ]);
  assert.deepEqual(d.summary, { total: 12, missing: 3, line: 3, inactive: 6, by_kind: { item: 3, gem: 4, passive: 1, custom_modifier: 2, jewel: 1, flask: 1 } });
  const [lost] = d.entries;
  assert.deepEqual({ slot: lost.slot, name: lost.name, base: lost.base, reason: lost.reason, lines: lost.lines_total }, { slot: 'Ring 1', name: 'Test Ring', base: 'Invented Ring That PoB Lacks', reason: 'UNKNOWN_BASE', lines: 2 });
  const line = d.entries.find((e) => e.code === 'ITEM_LINE_NOT_READ');
  assert.deepEqual({ slot: line.slot, line: line.line, reason: line.reason, unparsed: line.unparsed }, { slot: 'Helmet', line: '10% more Invented Things while Testing', reason: 'PARTLY_RECOGNIZED', unparsed: 'while Testing' });
  const passive = d.entries.find((e) => e.kind === 'passive');
  assert.deepEqual({ node: passive.node, name: passive.name, line: passive.line, reason: passive.reason }, { node: 77, name: 'Invented Notable', line: 'Invented line nobody reads', reason: 'NOT_RECOGNIZED' });
  // A gem only the snapshot lists is kept; the one both list is there once.
  assert.deepEqual(d.entries.filter((e) => e.code === 'UNKNOWN_GEM').map((e) => e.name), ['Gone Gem', 'Only In Snapshot']);
  assert.deepEqual(d.checked, { items_equipped: 4, item_lines: 3, passives_allocated: 3, gems: 4, custom_modifier_blocks: 2, file_compared: true, weapon_set: 1 });
  // Never promised complete; what it cannot see is listed.
  assert.equal(d.complete, false);
  assert.deepEqual(d.not_covered, NOT_COVERED);
  assert.ok(d.warnings.some((w) => w.startsWith('NOT_CALCULATED_MISSING: 3 things')), JSON.stringify(d.warnings));
  assert.ok(d.build?.id && d.source && d.as_of && d.assumptions, 'the same envelope as the other plan tools');
  await c.shutdown();
});

await test('list_not_calculated: groups PoB2 dropped, quest rewards, a clean build', async () => {
  const unloaded = [
    { file_position: 4, reason: 'SOURCE_GONE', label: 'Granted Skill', source: 'Item:5:Old Staff', gems: [{ name: 'Granted Skill' }] },
    { file_position: 6, reason: 'MERGED', merged_into: 2, gems: [{ name: 'Joined Skill' }] },
  ];
  const snap = { skill_groups: { unloaded }, unrecognized_gems: [], quest_rewards: { code: 'QUEST_REWARDS_NOT_ALLOCATED', rewards: 12, tree_version: '0_3', pob_version: '0.27.0' } };
  const { entries, fileCompared } = entriesOf(snap, { items: [], passives: [], gems: [], custom_modifiers: [] }, null);
  assert.equal(fileCompared, false);
  assert.deepEqual(entries.map((e) => `${e.severity}/${e.kind}/${e.code}`), ['missing/skill_group/GROUP_NOT_LOADED', 'missing/quest_rewards/QUEST_REWARDS_NOT_ALLOCATED']);
  assert.deepEqual({ pos: entries[0].file_position, reason: entries[0].reason, name: entries[0].name, by: entries[0].granted_by }, { pos: 4, reason: 'SOURCE_GONE', name: 'Granted Skill', by: 'Item:5:Old Staff' });
  assert.equal(entries[1].rewards, 12);
  // Rewards counted twice are a different problem (the numbers are too high): not a "not calculated" entry.
  assert.equal(entriesOf({ quest_rewards: { code: 'QUEST_REWARDS_COUNTED_TWICE' } }, {}, null).entries.length, 0);
  assert.deepEqual(summaryOf([]), { total: 0, missing: 0, line: 0, inactive: 0, by_kind: {} });

  const clean = { items: [{ slot: 'Helmet', item_id: 1, kind: 'item', name: 'Test Helm', counted: true, lines_total: 2, unread: [] }], loaded_item_ids: [1, 2, 3, 4], passives: [], passives_allocated: 3, gems: [], gems_total: 1, custom_modifiers: [] };
  const { c } = await newCopilot({ nc: clean });
  const d = ok(await c.toolbox.call('list_not_calculated', {}));
  // Ring 1 and the jewel are in the file and not in the loaded build: still reported, the file is the witness.
  assert.deepEqual(d.entries.map((e) => `${e.code}:${e.reason}:${e.slot}`), ['ITEM_NOT_LOADED:NOT_IN_SLOT:Ring 1', 'ITEM_NOT_LOADED:NOT_IN_SLOT:Weapon 1 Swap', 'ITEM_NOT_LOADED:NOT_IN_SLOT:Jewel 900']);
  assert.equal(d.entries[2].kind, 'jewel');
  assert.equal(d.complete, false, 'an empty or short list is still not a promise');
  await c.shutdown();
});

await test('explain_stat: sections as PoB2 gives them, rows cut without touching the totals', async () => {
  const { c, worker } = await newCopilot();
  const d = ok(await c.toolbox.call('explain_stat', { stat: 'life', max_rows: 5 }));
  assert.deepEqual(luaCalls(worker, 'explain_stat')[0].params.params.stats, [{ id: 'life', stat: 'Life' }]);
  assert.equal(d.main_skill, 'Invented Slam');
  assert.equal(d.screen_damage, undefined, 'only said when damage is asked');
  const [life] = d.stats;
  assert.deepEqual({ id: life.id, group: life.group, pob: life.pob_stat, label: life.pob_label, value: life.value, available: life.available, sourced: life.sourced }, { id: 'life', group: 'pool', pob: 'Life', label: 'Total Life', value: 1050, available: true, sourced: true });
  assert.deepEqual(life.sections.map((s) => s.kind), ['formula', 'mods', 'table']);
  assert.deepEqual(life.sections[0].lines, ['250 (base)', 'x 4.20 (increased/reduced)', '= 1050']);
  const mods = life.sections[1];
  assert.equal(mods.rows.length, 5);
  assert.equal(mods.rows_more, 16);
  assert.deepEqual(mods.rows[0], { kind: 'item', name: 'Source 0', slot: 'Helmet', type: 'BASE', stat: 'Life', value: 20, display: '20' });
  assert.deepEqual(mods.rows[1], { kind: 'passive', name: 'Source 1', node: 101, type: 'BASE', stat: 'Life', value: 19, display: '19' });
  // The total is PoB2's and covers the 21 rows, cut or not; the parts per kind add up to it.
  assert.deepEqual(mods.totals, [{ type: 'BASE', stat: 'Life', total: 250, listed: 250, matches: true, rows: 21, by_kind: { item: 110, passive: 100, other: 40 } }]);
  assert.equal(Object.values(mods.totals[0].by_kind).reduce((a, b) => a + b, 0), mods.totals[0].total);
  assert.equal(life.mismatches, undefined);
  assert.deepEqual(d.warnings.filter((w) => /ROWS_DO_NOT_ADD_UP|DAMAGE_FIELD|EXPLAIN_UNSUPPORTED/.test(w)), []);
  // A source this app has no kind for keeps PoB2's own word.
  const all = ok(await c.toolbox.call('explain_stat', { stat: 'life', max_rows: 300 })).stats[0].sections[1];
  assert.equal(all.rows.length, 21);
  assert.equal(all.rows_more, undefined);
  assert.deepEqual(all.rows[20], { kind: 'other', source_type: 'Strength', name: null, type: 'BASE', stat: 'Life', value: 40 });
  await c.shutdown();
});

await test('explain_stat: formula only, no origin, rows that do not add up, an older PoB2', async () => {
  const { c } = await newCopilot();
  const d = ok(await c.toolbox.call('explain_stat', { stats: ['ehp', 'crit_multiplier', 'fire_resist', 'mana'] }));
  const by = Object.fromEntries(d.stats.map((s) => [s.id, s]));
  // PoB2 prints the formula of the hit pool and no list of sources.
  assert.deepEqual({ available: by.ehp.available, sourced: by.ehp.sourced, value: by.ehp.value, kinds: by.ehp.sections.map((s) => s.kind) }, { available: true, sourced: false, value: 9000.1235, kinds: ['formula'] });
  // PoB2 gives no origin: said, with its reason, and nothing filled in.
  assert.deepEqual({ available: by.crit_multiplier.available, reason: by.crit_multiplier.reason, sections: by.crit_multiplier.sections, sourced: by.crit_multiplier.sourced }, { available: false, reason: 'NO_BREAKDOWN', sections: [], sourced: false });
  assert.deepEqual({ available: by.mana.available, reason: by.mana.reason }, { available: false, reason: 'NO_SIDEBAR_ROW' });
  // Rows that do not reach PoB2's total are reported, never adjusted.
  assert.equal(by.fire_resist.over_cap, 12);
  assert.deepEqual(by.fire_resist.mismatches, [{ type: 'BASE', stat: 'FireResist', total: 87, listed: 3 }]);
  assert.ok(d.warnings.some((w) => w.startsWith('ROWS_DO_NOT_ADD_UP: for fire_resist')), JSON.stringify(d.warnings));
  await c.shutdown();

  const old = await newCopilot({ supported: false });
  const o = ok(await old.c.toolbox.call('explain_stat', { stat: 'life' }));
  assert.equal(o.supported, false);
  assert.deepEqual({ available: o.stats[0].available, reason: o.stats[0].reason, value: o.stats[0].value, sections: o.stats[0].sections }, { available: false, reason: 'POB_VERSION', value: 1050, sections: [] });
  assert.ok(o.warnings.some((w) => w.startsWith('EXPLAIN_UNSUPPORTED')));
  await old.c.shutdown();
});

await test('explain_stat damage: the Calcs box is asked for, summary keeps the all-types column, the headline field is named', async () => {
  const { c, worker } = await newCopilot();
  const d = ok(await c.toolbox.call('explain_stat', { stat: 'damage' }));
  assert.deepEqual(luaCalls(worker, 'explain_stat')[0].params.params.stats, [{ id: 'damage', stat: 'TotalDPS', box: 'HitDamage' }]);
  assert.equal(d.detail, 'summary');
  const [dmg] = d.stats;
  assert.deepEqual(dmg.sections.map((s) => `${s.kind}:${s.row || ''}:${s.column || ''}`), ['formula::', 'mods:MH Total Increased:All Types', 'table:MH Hit Damage:Fire']);
  assert.equal(dmg.sections_more, 2);
  assert.equal(dmg.sections[1].pob_value, '50%');
  // The build's headline is Combined DPS; the breakdown is of the hit DPS and says so.
  assert.deepEqual(d.screen_damage, { field: 'CombinedDPS', value: 1500, same_field: false });
  assert.ok(d.warnings.some((w) => w.startsWith('DAMAGE_FIELD')), JSON.stringify(d.warnings));
  const full = ok(await c.toolbox.call('explain_stat', { stat: 'damage', detail: 'full' })).stats[0];
  assert.equal(full.sections.length, 5);
  assert.equal(full.sections_more, undefined);
  assert.equal(full.sections[3].of, 'enemy');
  assert.deepEqual(full.sections[3].rows[0], { kind: 'config', name: null, type: 'BASE', stat: 'FireResist', value: 40 });
  await c.shutdown();
});

await test('explain_stat: arguments', async () => {
  const { c, worker } = await newCopilot();
  assert.equal((await c.toolbox.call('explain_stat', {})).code, CODES.INVALID_ARGS);
  assert.equal((await c.toolbox.call('explain_stat', { stat: 'luck' })).code, CODES.INVALID_ARGS);
  assert.equal((await c.toolbox.call('explain_stat', { stat: 'life', max_rows: 0 })).code, CODES.INVALID_ARGS);
  assert.equal((await c.toolbox.call('explain_stat', { stats: STAT_IDS.slice(0, 7) })).code, CODES.INVALID_ARGS);
  assert.equal(luaCalls(worker, 'explain_stat').length, 0, 'nothing reaches PoB2 for a refused call');
  // Every number the tool offers names a PoB2 output value.
  for (const id of STAT_IDS) assert.ok(typeof STATS[id].stat === 'string' && STATS[id].stat && STATS[id].group, id);
  assert.deepEqual(statOut('speed', undefined).reason, 'NO_BREAKDOWN');
  await c.shutdown();
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`test:copilot-origin: ${passed} ok, ${failed} falharam`);
process.exit(failed ? 1 : 0);
