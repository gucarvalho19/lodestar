// list_not_calculated and explain_stat (D45) over the real PoB2 headless. Proves that what explain_stat lists adds up
// to PoB2's own totals where the case is a sum (every modifier table against the aggregate PoB2's calculation uses;
// life, mana, spirit and the resistances against the number of the build), that list_not_calculated finds what PoB2
// left out (an item with a base it does not have, an unread Custom Modifiers line, a gem it does not know), and that
// neither tool changes the build PoB2 has loaded. Needs LODESTAR_POB_PATH (the PoB2 folder); skips with a warning
// without it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const POB = String(process.env.LODESTAR_POB_PATH || '').trim();
const { validatePobPath } = require('../main/src/pob/pob-discovery.cjs');

if (!POB || !validatePobPath(POB).valid) {
  console.warn(`AVISO: test:copilot-origin-engine pulado. Defina LODESTAR_POB_PATH com a pasta do Path of Building 2 (PoE2)${POB ? ` (inválida: ${validatePobPath(POB).message})` : ''}.`);
  process.exit(0);
}

const { createCopilot } = require('../main/src/copilot/index.cjs');
const { fixtureBuild } = await import('./copilot-fixture-build.mjs');
const { STAT_IDS } = require('../main/src/copilot/optimize/explain-stat.cjs');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    passed++;
    console.log(`ok  ${name} (${Date.now() - t0} ms)`);
  } catch (err) {
    failed++;
    console.error(`FALHOU: ${name}\n  ${err?.stack || err}`);
  }
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-copilot-origin-engine-'));
const copilot = createCopilot({ dataDir: path.join(TMP, 'data'), pobPath: POB, knowledge: false, market: false, engineOptions: { discover: false } });
const ok = (res) => {
  assert.ok(res.ok, `${res.code}: ${res.error} ${JSON.stringify(res.details || '')}`);
  return res.data;
};
const call = (name, args = {}) => copilot.toolbox.call(name, args);
const fresh = async (build) => (await copilot.engine.snapshot(build, { fresh: true })).raw;
const ids = {};
const timings = {};
const timed = async (label, fn) => {
  const t0 = Date.now();
  const out = await fn();
  timings[label] = Date.now() - t0;
  return out;
};
const near = (a, b, tolerance = 1e-6) => Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b));
const totalsOf = (stat) => stat.sections.flatMap((s) => (s.kind === 'mods' ? s.totals : []));
const totalOf = (stat, type, name) => totalsOf(stat).find((t) => t.type === type && t.stat === name)?.total;

// The same build with three things PoB2 cannot count: the helmet gets a base that does not exist, the configuration
// gets a Custom Modifiers block with one line PoB2 reads and one invented line, and one support gem gets an invented
// name and ids.
function brokenBuild(xml) {
  let out = xml;
  const helmet = /<Slot\b[^>]*name="Helmet"[^>]*itemId="(\d+)"|<Slot\b[^>]*itemId="(\d+)"[^>]*name="Helmet"/.exec(out);
  const helmetId = helmet[1] || helmet[2];
  const item = new RegExp(`(<Item id="${helmetId}"[^>]*>\\s*Rarity: \\w+\\s*\\n[^\\n]*\\n)([^\\n]*)`).exec(out);
  assert.ok(item, 'the fixture helmet is a named item with its base on the next line');
  out = out.replace(item[0], `${item[1]}Zzz Invented Base`);
  out = out.replace(/(<ConfigSet\b[^>]*>)/, '$1\n<CustomModifierBlock title="Default" enabled="true">+50 to maximum Life\nZzz invented line PoB2 cannot read</CustomModifierBlock>\n<CustomModifierBlock title="Shelved" enabled="false">+1 to Strength</CustomModifierBlock>');
  const gem = /<Gem\b[^>]*nameSpec="Pinpoint Critical"[^>]*\/>/.exec(out);
  assert.ok(gem, 'the fixture has the support gem this case renames');
  out = out.replace(gem[0], gem[0].replace(/nameSpec="[^"]*"/, 'nameSpec="Zzz Invented Support"').replace(/gemId="[^"]*"/, 'gemId="Metadata/Items/Gems/ZzzInvented"').replace(/variantId="[^"]*"/, 'variantId="ZzzInvented"').replace(/skillId="[^"]*"/, 'skillId="ZzzInventedPlayer"'));
  return { xml: out, helmetId: Number(helmetId), helmetName: item[1].trim().split('\n').pop().trim() };
}

try {
  await test('import: Deadeye, Minions and the Deadeye with three things PoB2 cannot count', async () => {
    for (const [key, file] of [['deadeye', 'ranger-deadeye'], ['minions', 'witch-minions']]) ids[key] = ok(await call('import_build', { input: fixtureBuild(file, POB), name: key })).build.id;
    const broken = brokenBuild(fixtureBuild('ranger-deadeye', POB));
    ids.helmetName = broken.helmetName;
    ids.broken = ok(await call('import_build', { input: broken.xml, name: 'broken' })).build.id;
  });

  await test('list_not_calculated on the Deadeye: unread lines with their place, nothing missing, never complete', async () => {
    const before = await fresh(ids.deadeye);
    const d = await timed('list_not_calculated', async () => ok(await call('list_not_calculated', { build: ids.deadeye })));
    assert.equal(d.complete, false);
    assert.equal(d.checked.file_compared, true);
    assert.ok(d.checked.items_equipped >= 15 && d.checked.item_lines > 30 && d.checked.passives_allocated > 50 && d.checked.gems > 10, JSON.stringify(d.checked));
    assert.equal(d.summary.total, d.entries.length);
    assert.equal(d.summary.missing, 0, JSON.stringify(d.entries.filter((e) => e.severity === 'missing')));
    const lines = d.entries.filter((e) => e.code === 'ITEM_LINE_NOT_READ');
    assert.ok(lines.length >= 2, 'the fixture has item lines PoB2 does not read');
    for (const e of lines) {
      assert.ok(e.slot && e.name && e.line && ['NOT_RECOGNIZED', 'PARTLY_RECOGNIZED'].includes(e.reason), JSON.stringify(e));
      if (e.reason === 'PARTLY_RECOGNIZED') assert.ok(e.unparsed, JSON.stringify(e));
    }
    const passives = d.entries.filter((e) => e.code === 'PASSIVE_LINE_NOT_READ');
    assert.ok(passives.length >= 1 && passives.every((e) => Number.isInteger(e.node) && e.name && e.line), JSON.stringify(passives));
    // Flasks and charms are in the build and PoB2 counts them only when they are marked as active.
    const off = d.entries.filter((e) => e.severity === 'inactive' && (e.kind === 'flask' || e.kind === 'charm'));
    assert.ok(off.length >= 2 && off.every((e) => ['FLASK_NOT_ACTIVE', 'CHARM_NOT_ACTIVE'].includes(e.code) && e.slot), JSON.stringify(off));
    // The weapons of the set the main skill uses are counted: they are not in the list as "other weapon set".
    assert.ok(Number.isInteger(d.checked.weapon_set));
    assert.equal(d.entries.filter((e) => e.code === 'OTHER_WEAPON_SET').length, 0, 'the fixture wears one weapon set');
    // Missing first, then lines, then what the build itself turned off.
    const rank = { missing: 0, line: 1, inactive: 2 };
    assert.deepEqual(d.entries.map((e) => rank[e.severity]), d.entries.map((e) => rank[e.severity]).sort((a, b) => a - b));
    assert.deepEqual(await fresh(ids.deadeye), before, 'reading the list changes nothing in PoB2');
  });

  await test('list_not_calculated finds an item PoB2 did not load, an unread custom line and an unknown gem', async () => {
    const d = ok(await call('list_not_calculated', { build: ids.broken }));
    const helmet = d.entries.find((e) => e.code === 'ITEM_NOT_LOADED');
    assert.ok(helmet, JSON.stringify(d.entries.map((e) => e.code)));
    assert.deepEqual({ severity: helmet.severity, slot: helmet.slot, reason: helmet.reason, base: helmet.base, name: helmet.name }, { severity: 'missing', slot: 'Helmet', reason: 'UNKNOWN_BASE', base: 'Zzz Invented Base', name: ids.helmetName });
    assert.equal(d.entries[0].severity, 'missing', 'what is wholly out comes first');
    const custom = d.entries.filter((e) => e.kind === 'custom_modifier');
    assert.deepEqual(custom.map((e) => `${e.code}:${e.block}:${e.line || ''}`), ['CUSTOM_MODIFIER_NOT_READ:Default:Zzz invented line PoB2 cannot read', 'CUSTOM_BLOCK_DISABLED:Shelved:']);
    assert.equal(custom[0].reason, 'NOT_RECOGNIZED');
    const gem = d.entries.find((e) => e.code === 'UNKNOWN_GEM');
    assert.ok(gem && gem.severity === 'missing' && Number.isInteger(gem.group) && Number.isInteger(gem.gem_index), JSON.stringify(gem));
    assert.ok(d.summary.missing >= 2);
    assert.ok(d.warnings.some((w) => w.startsWith('NOT_CALCULATED_MISSING')), JSON.stringify(d.warnings));
    // The helmet is really out of PoB2's numbers: the build without it has less energy shield than the fixture.
    const whole = await fresh(ids.deadeye);
    const broken = await fresh(ids.broken);
    assert.ok(broken.EnergyShield < whole.EnergyShield, `${broken.EnergyShield} < ${whole.EnergyShield}`);
  });

  await test('explain_stat: every modifier table adds up to the total PoB2 itself uses, for every number', async () => {
    const before = await fresh(ids.deadeye);
    let tables = 0;
    for (const stat of STAT_IDS) {
      const d = await timed(`explain_stat ${stat}`, async () => ok(await call('explain_stat', { build: ids.deadeye, stat, detail: 'full', max_rows: 300 })));
      assert.equal(d.supported, true);
      const [s] = d.stats;
      assert.equal(s.available, true, `${stat}: ${s.reason}`);
      assert.ok(near(s.value, before[s.pob_stat], 1e-4), `${stat}: ${s.value} is PoB2's ${s.pob_stat} ${before[s.pob_stat]}`);
      assert.deepEqual(d.warnings.filter((w) => w.startsWith('ROWS_DO_NOT_ADD_UP')), [], stat);
      for (const section of s.sections.filter((x) => x.kind === 'mods')) {
        assert.equal(section.rows_more, undefined, 'max_rows 300 lists every row of the fixture');
        for (const t of section.totals) {
          tables++;
          assert.equal(t.matches, true, `${stat} ${t.type} ${t.stat}: listed ${t.listed}, PoB2 ${t.total}`);
          // The rows of this table, put together here the way PoB2 combines that type, reach its total too.
          const rows = section.rows.filter((r) => r.type === t.type && r.stat === t.stat && typeof r.value === 'number');
          assert.equal(rows.length, t.rows, `${stat} ${t.type} ${t.stat}`);
          const joined = t.type === 'MORE' ? rows.reduce((a, r) => a * (1 + r.value / 100), 1) : rows.reduce((a, r) => a + r.value, 0);
          assert.ok(near(joined, t.total, t.type === 'MORE' ? 0.0051 : 1e-6), `${stat} ${t.type} ${t.stat}: rows give ${joined}, PoB2 ${t.total}`);
          // And so do the parts per kind of source.
          const parts = Object.values(t.by_kind);
          const byKind = t.type === 'MORE' ? parts.reduce((a, b) => a * b, 1) : parts.reduce((a, b) => a + b, 0);
          assert.ok(near(byKind, t.total, t.type === 'MORE' ? 0.0051 : 1e-6), `${stat} ${t.type} ${t.stat}: kinds give ${byKind}, PoB2 ${t.total}`);
          for (const r of rows) assert.ok(r.kind && (r.kind !== 'other' || r.source_type), JSON.stringify(r));
        }
      }
    }
    assert.ok(tables >= 60, `${tables} modifier tables checked`);
    assert.deepEqual(await fresh(ids.deadeye), before, 'explaining changes nothing in PoB2');
  });

  await test('explain_stat: life, mana, spirit and resistances reach the number of the build from their parts', async () => {
    const raw = await fresh(ids.deadeye);
    const d = ok(await call('explain_stat', { build: ids.deadeye, stats: ['life', 'mana', 'spirit', 'fire_resist', 'cold_resist', 'lightning_resist'], max_rows: 300 }));
    const by = Object.fromEntries(d.stats.map((s) => [s.id, s]));
    // PoB2's pool: base, increased and more (its own formula lines say the same). The fixture has no conversion.
    for (const [id, field] of [['life', 'Life'], ['mana', 'Mana']]) {
      const base = totalOf(by[id], 'BASE', field);
      const inc = totalOf(by[id], 'INC', field) ?? 0;
      const more = totalOf(by[id], 'MORE', field) ?? 1;
      assert.ok(base > 0, `${id} base`);
      assert.equal(Math.round(base * (1 + inc / 100) * more), raw[field], `${id}: ${base} x ${1 + inc / 100} x ${more}`);
      assert.ok(by[id].sections.some((s) => s.kind === 'formula' && s.lines.some((l) => l.includes(String(raw[field])))), `${id}: PoB2's formula ends at the number`);
      assert.ok(by[id].sections.flatMap((s) => (s.kind === 'mods' ? s.rows : [])).some((r) => r.kind === 'base'), `${id}: the class and level base is a row`);
    }
    // Spirit is a plain sum in the fixture.
    assert.equal(totalOf(by.spirit, 'BASE', 'Spirit'), raw.Spirit);
    // A resistance: every BASE table but the maximum adds up to the uncapped total, which is the number plus what
    // PoB2 says is over the cap.
    for (const el of ['Fire', 'Cold', 'Lightning']) {
      const s = by[`${el.toLowerCase()}_resist`];
      const sum = totalsOf(s).filter((t) => t.type === 'BASE' && !/Max$/.test(t.stat)).reduce((a, t) => a + t.total, 0);
      assert.equal(sum, raw[`${el}Resist`] + (s.over_cap || 0), `${el}: ${sum}`);
      assert.equal(totalOf(s, 'BASE', `${el}ResistMax`), raw[`${el}ResistMax`]);
      const kinds = new Set(s.sections.flatMap((x) => (x.kind === 'mods' ? x.rows.map((r) => r.kind) : [])));
      assert.ok(kinds.has('item'), `${el}: gear is among the sources (${[...kinds]})`);
    }
    // Rows from gear say which slot, rows from the tree which passive.
    const rows = d.stats.flatMap((s) => s.sections.flatMap((x) => (x.kind === 'mods' ? x.rows : [])));
    assert.ok(rows.filter((r) => r.kind === 'item').every((r) => r.name), 'item rows carry the item name');
    assert.ok(rows.some((r) => r.kind === 'item' && r.slot), 'and the slot when PoB2 gives it');
    assert.ok(rows.filter((r) => r.kind === 'passive').every((r) => r.name && Number.isInteger(r.node)), 'passive rows carry name and node');
  });

  await test('explain_stat damage: hit DPS formula, increased and more by source, per damage type in full', async () => {
    const raw = await fresh(ids.deadeye);
    const summary = await timed('explain_stat damage (summary)', async () => ok(await call('explain_stat', { build: ids.deadeye, stat: 'damage' })));
    const [s] = summary.stats;
    assert.equal(s.pob_stat, 'TotalDPS');
    assert.ok(near(s.value, raw.TotalDPS, 1e-4));
    assert.equal(s.sourced, true);
    assert.equal(s.sections[0].kind, 'formula');
    assert.ok(s.sections_more > 0, 'the per-type columns are left for detail full');
    const inc = s.sections.find((x) => x.kind === 'mods' && x.mod_type === 'INC');
    const more = s.sections.find((x) => x.kind === 'mods' && x.mod_type === 'MORE');
    assert.ok(inc && more, JSON.stringify(s.sections.map((x) => [x.kind, x.row, x.column, x.mod_type])));
    assert.ok(inc.row && inc.column && inc.pob_value, 'a Calcs cell says its row, its column and what PoB2 prints in it');
    assert.ok(inc.totals[0].matches && more.totals[0].matches);
    assert.ok(new Set(inc.rows.map((r) => r.kind)).size >= 2, 'increased damage comes from more than one kind of source');
    assert.ok(more.rows.some((r) => r.kind === 'gem'), 'more damage comes from gems in the fixture');
    // The headline of the build may be another PoB2 field: named, with its value.
    assert.equal(summary.screen_damage.same_field, summary.screen_damage.field === 'TotalDPS');
    assert.equal(summary.warnings.some((w) => w.startsWith('DAMAGE_FIELD')), !summary.screen_damage.same_field);
    const full = ok(await call('explain_stat', { build: ids.deadeye, stat: 'damage', detail: 'full' })).stats[0];
    assert.equal(full.sections_more, undefined);
    assert.ok(full.sections.length > s.sections.length);
    assert.ok(full.sections.some((x) => x.of === 'enemy'), 'the enemy side of the hit is there');
    assert.ok(full.sections.some((x) => x.kind === 'table' && x.row && x.column), 'and the damage of each type');
    // Cutting rows changes what is listed, never the totals.
    const cut = ok(await call('explain_stat', { build: ids.deadeye, stat: 'damage', max_rows: 2 })).stats[0];
    const cutInc = cut.sections.find((x) => x.kind === 'mods' && x.mod_type === 'INC');
    assert.equal(cutInc.rows.length, 2);
    assert.equal(cutInc.rows_more, inc.rows.length + (inc.rows_more || 0) - 2);
    assert.deepEqual(cutInc.totals, inc.totals);
  });

  await test('explain_stat: what PoB2 gives no sources for says so (hit pool; a minion build)', async () => {
    const ehp = ok(await call('explain_stat', { build: ids.deadeye, stat: 'ehp' })).stats[0];
    assert.deepEqual({ available: ehp.available, sourced: ehp.sourced, kinds: [...new Set(ehp.sections.map((x) => x.kind))] }, { available: true, sourced: false, kinds: ['formula'] });
    // The player's own hit of a minion build is not what the build is judged by: the tool names the field it explains.
    const d = ok(await call('explain_stat', { build: ids.minions, stats: ['damage', 'life', 'crit_multiplier'] }));
    const by = Object.fromEntries(d.stats.map((x) => [x.id, x]));
    assert.equal(by.life.available, true);
    assert.equal(by.life.sourced, true);
    assert.notEqual(d.screen_damage.field, 'TotalDPS');
    assert.ok(d.warnings.some((w) => w.startsWith('DAMAGE_FIELD')), JSON.stringify(d.warnings));
    for (const x of d.stats) {
      if (!x.available) assert.ok(['NO_SIDEBAR_ROW', 'NO_BREAKDOWN'].includes(x.reason) && x.sections.length === 0, JSON.stringify({ id: x.id, reason: x.reason }));
      for (const t of totalsOf(x)) assert.equal(t.matches, true, `${x.id} ${t.type} ${t.stat}`);
    }
    const nc = ok(await call('list_not_calculated', { build: ids.minions }));
    assert.equal(nc.complete, false);
    assert.equal(nc.summary.total, nc.entries.length);
  });

  await test('the same answer twice, and no revision written', async () => {
    const strip = (d) => ({ ...d, time_ms: 0, as_of: '' });
    const a = ok(await call('explain_stat', { build: ids.deadeye, stats: ['damage', 'evasion', 'energy_shield'], detail: 'full' }));
    const nc = ok(await call('list_not_calculated', { build: ids.deadeye }));
    const b = ok(await call('explain_stat', { build: ids.deadeye, stats: ['damage', 'evasion', 'energy_shield'], detail: 'full' }));
    assert.deepEqual(strip(b), strip(a), "PoB2's breakdown control is left as it was found");
    assert.deepEqual(strip(ok(await call('list_not_calculated', { build: ids.deadeye }))), strip(nc));
    for (const key of ['deadeye', 'minions', 'broken']) {
      const meta = ok(await call('list_builds', {})).builds.find((x) => x.id === ids[key]);
      assert.equal(meta.revision_count, 1, key);
    }
  });
} finally {
  await copilot.shutdown();
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(`tempos (ms): ${JSON.stringify(timings)}`);
console.log(`test:copilot-origin-engine: ${passed} ok, ${failed} falharam`);
process.exit(failed ? 1 : 0);
