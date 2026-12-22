// Copilot over the real PoB2 headless (the PoC gate): import the fixture builds, compute stats, simulate a real item
// swap, check the numbers repeat across two separate engine processes, check the BUILD context against PoB2's own
// numbers, and drive the MCP server over stdio. Needs LODESTAR_POB_PATH (the PoB2 folder); skips with a warning without it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const POB = String(process.env.LODESTAR_POB_PATH || '').trim();
const { validatePobPath } = require('../main/src/pob/pob-discovery.cjs');

if (!POB || !validatePobPath(POB).valid) {
  console.warn(`AVISO: test:copilot-engine pulado. Defina LODESTAR_POB_PATH com a pasta do Path of Building 2 (PoE2)${POB ? ` (inválida: ${validatePobPath(POB).message})` : ''}.`);
  process.exit(0);
}

const { createCopilot } = require('../main/src/copilot/index.cjs');
const { CODES } = require('../main/src/copilot/errors.cjs');
const { fixtureBuild, rawFixtureBuild, questModel } = await import('./copilot-fixture-build.mjs');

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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-copilot-engine-'));
const FIX = path.join(ROOT, 'scripts', 'fixtures', 'copilot');
const BUILDS = ['sorceress-stormweaver', 'ranger-deadeye', 'mercenary-witchhunter', 'witch-minions', 'warrior-titan'];
// PoB2 version -> what that version computes for scripts/fixtures/copilot/builds/ranger-deadeye.xml (MAP preset).
const KNOWN_DEADEYE = {
  '0.25.0': { life: 1677, energy_shield: 1918, ehp: 48037, dps: 2529885 },
  '0.26.0': { life: 1677, energy_shield: 1895, ehp: 47701, dps: 974002 },
  // Same numbers as 0.26.0 once the quest rewards are written the way 0.27.0 counts them (fixtureBuild, D36).
  '0.27.0': { life: 1677, energy_shield: 1895, ehp: 47701, dps: 974002 },
};
const ITEM = (name) => fs.readFileSync(path.join(FIX, 'items', name), 'utf8');
const newCopilot = (dataDir) => createCopilot({ dataDir, pobPath: POB, engineOptions: { discover: false } });
const ok = (res) => {
  assert.ok(res.ok, `${res.code}: ${res.error} ${JSON.stringify(res.details || '')}`);
  return res.data;
};
const pick = (sim) => ({
  compatible: sim.compatible_slots,
  results: sim.results.map((r) => ({ slot: r.slot, verdict: r.verdict, primary: r.primary, deltas: r.deltas.map((d) => [d.field, d.before, d.after]) })),
});

const dataDir = path.join(TMP, 'data');
let copilot = newCopilot(dataDir);
const ids = {};
const firstRun = {};
const timings = { import: [], calc: [], simulate: [] };

try {
  await test('import_build: 5 fixture builds load in PoB2 (classes and styles)', async () => {
    for (const name of BUILDS) {
      const xml = fixtureBuild(name, POB);
      const t0 = Date.now();
      const d = ok(await copilot.toolbox.call('import_build', { input: xml }));
      timings.import.push(Date.now() - t0);
      assert.equal(d.validated, true);
      ids[name] = d.imported.id;
      assert.ok(d.summary.life > 0, `${name}: life`);
      assert.ok(d.summary.primary_dps.value > 0, `${name}: ${d.summary.primary_dps.field}`);
      assert.match(d.source, /PoB2 headless/);
    }
    assert.equal(ok(await copilot.toolbox.call('list_builds', {})).builds.length, 5);
  });

  // poe.ninja keeps its character and Path of Building endpoints for its own site (https://poe.ninja/docs/api; docs/decisoes.md D24).
  await test('import_build: poe.ninja links are refused before any request, in both forms', async () => {
    const asked = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      asked.push(String(url));
      throw new Error('no request expected');
    };
    const importer = async (input) => {
      asked.push(`importer:${input}`);
      throw new Error('no request expected');
    };
    const guarded = createCopilot({ dataDir: path.join(TMP, 'ninja'), pobPath: POB, engineOptions: { discover: false, importer } });
    try {
      const links = [
        ['https://poe.ninja/poe2/profile/Conta-1234/Liga%20Nova/character/MeuArqueiro', 'ninja'],
        ['poe.ninja/poe2/builds/Liga%20Nova/character/Conta-1234/MeuArqueiro', 'ninja'],
        ['https://poe.ninja/poe2/pob/abc123', 'paste-ninja'],
        ['https://www.poe.ninja/poe2/pob/raw/abc123', 'paste-ninja'],
      ];
      for (const [link, kind] of links) {
        for (const lab of [guarded, copilot]) {
          const r = await lab.toolbox.call('import_build', { input: `  ${link}  ` });
          assert.equal(r.ok, false, link);
          assert.equal(r.code, CODES.IMPORT_FAILED, `${link}: ${JSON.stringify(r)}`);
          assert.deepEqual([r.details.reason, r.details.kind], ['ninja-link', kind], link);
          assert.match(r.error, /PoB code/, 'tells the model what to ask for');
          assert.ok(!r.error.includes('Conta-1234') && !r.error.includes('abc123'), 'the link is not echoed');
        }
      }
      assert.deepEqual(asked, [], 'not one request');
      // The app's own importer does not list poe.ninja either, whoever calls it.
      const { createSiteImporter } = require('../main/src/copilot/site-importer.cjs');
      const site = createSiteImporter({ importBuild: async () => assert.fail('no request expected'), gapMs: 0 });
      for (const [link] of links) await assert.rejects(() => site(link), (e) => e.code === CODES.IMPORT_FAILED && e.details.reason === 'unsupported', link);
    } finally {
      globalThis.fetch = realFetch;
      await guarded.shutdown?.();
    }
  });

  await test('PoB2 version: the status and the folder validation say how it stands against the checked versions', async () => {
    const { TESTED_POB_VERSIONS, pobVersionInfo } = require('../main/src/pob/pob-versions.cjs');
    const st = ok(await copilot.toolbox.call('get_engine_status', {}));
    const expected = pobVersionInfo(st.pob.version);
    console.log(`    PoB2 ${st.pob.version}: tested=${st.pob.tested} (conferidas: ${TESTED_POB_VERSIONS.join(', ')})`);
    assert.deepEqual(
      { tested: st.pob.tested, tested_latest: st.pob.tested_latest, build_planner_export: st.pob.build_planner_export, build_planner_export_since: st.pob.build_planner_export_since },
      expected,
    );
    if (KNOWN_DEADEYE[st.pob.version]) assert.equal(st.pob.tested, 'yes', 'a version with known values in this test is a checked version');
    assert.equal(st.pob_change, null, 'the first version seen in a data dir is not a change');
    // What the "Validar" button of the settings calls (pob:validate): the PoB2 host process answers the same fields.
    const { PobWorker } = require('../main/src/pob/pob-worker.cjs');
    const worker = new PobWorker(path.join(TMP, 'validate-worker'), () => {});
    try {
      const reply = await worker.validate(POB);
      assert.ok(reply.ok && reply.data.valid, JSON.stringify(reply));
      assert.equal(reply.data.version, st.pob.version);
      for (const [k, v] of Object.entries(expected)) assert.equal(reply.data[k], v, k);
    } finally {
      await worker.shutdown();
    }
  });

  await test('calc_stats: real numbers per build (MAP context)', async () => {
    for (const name of BUILDS) {
      const t0 = Date.now();
      const d = ok(await copilot.toolbox.call('calc_stats', { build: ids[name] }));
      timings.calc.push(Date.now() - t0);
      firstRun[name] = { stats: d.stats };
      const s = d.stats;
      assert.ok(s.defense.life > 0 && s.defense.ehp > 0, name);
      assert.ok(Number.isFinite(s.defense.resists.fire), name);
      if (name === 'witch-minions') assert.ok(s.offense.minion && s.offense.minion.combined_dps > 0, 'minion DPS');
      else assert.ok(s.offense.primary.value > 0, `${name} primary`);
      assert.equal(d.assumptions.context, 'MAP');
    }
    // Known values per PoB2 version (Deadeye fixture, MAP preset). Game data changes them from one PoB2 release to
    // the next (0.26.0 brought the 1.0 gem and item data), so a version without a row only gets the checks above and
    // says so: add its row once the numbers were looked at.
    const version = String((await copilot.engine.status()).pob?.version || '');
    const want = KNOWN_DEADEYE[version];
    const got = firstRun['ranger-deadeye'].stats;
    if (want) {
      assert.equal(got.defense.life, want.life);
      assert.equal(got.defense.energy_shield, want.energy_shield);
      assert.equal(Math.round(got.defense.ehp), want.ehp);
      assert.equal(Math.round(got.offense.primary.value), want.dps);
    } else {
      console.log(`    nota: sem valores conhecidos para o PoB2 ${version}; Deadeye deu vida ${got.defense.life}, ES ${got.defense.energy_shield}, EHP ${Math.round(got.defense.ehp)}, DPS ${Math.round(got.offense.primary.value)} (acrescente em KNOWN_DEADEYE depois de conferir)`);
    }
    // The other four fixtures, 0.26.0 against 0.27.0 with the same character (fixtureBuild writes the quest rewards
    // the way each version counts them, D36): [life, EHP, primary DPS]. One number differs, the Witchhunter's Full
    // DPS, and 0.26.0 is the wrong one: it counted the crossbow reload ("Load Permafrost Bolts") as a weapon attack.
    // 0.27.0 fixed it twice over (PoB2 PRs #2750 and #2973: hit = false on the ammo stat sets, and the
    // base_deal_no_damage stat mapped to DealNoDamage). Every other metric of that build is equal. Evidence in D36.
    const KNOWN_OTHERS = {
      'sorceress-stormweaver': { '0.26.0': [1586, 9657, 115937], '0.27.0': [1586, 9657, 115937] },
      'mercenary-witchhunter': { '0.26.0': [1821, 32147, 240179], '0.27.0': [1821, 32147, 107552] },
      'witch-minions': { '0.26.0': [1196, 3287, 299], '0.27.0': [1196, 3287, 299] },
      'warrior-titan': { '0.26.0': [2328, 34524, 85940], '0.27.0': [2328, 34524, 85940] },
    };
    for (const [name, byVersion] of Object.entries(KNOWN_OTHERS)) {
      const s = firstRun[name].stats;
      if (byVersion[version]) assert.deepEqual([s.defense.life, Math.round(s.defense.ehp), Math.round(s.offense.primary.value)], byVersion[version], `${name} on PoB2 ${version}`);
    }
    // Whatever the version, the Deadeye stays in the same order of magnitude (a broken load gives 0 or a default attack).
    assert.ok(got.defense.life > 1000 && got.defense.life < 3000, `life ${got.defense.life}`);
    assert.ok(got.offense.primary.value > 200_000 && got.offense.primary.value < 10_000_000, `DPS ${got.offense.primary.value}`);
    assert.deepEqual([got.defense.resists.fire, got.defense.resists.cold, got.defense.resists.lightning], [75, 75, 75]);
  });

  await test('simulate_item: real ring swap on the Deadeye, saved build unchanged', async () => {
    const before = copilot.engine.getBuild(ids['ranger-deadeye']);
    const t0 = Date.now();
    const d = ok(await copilot.toolbox.call('simulate_item', { build: ids['ranger-deadeye'], item_text: ITEM('anel-vida-resist.txt') }));
    timings.simulate.push(Date.now() - t0);
    firstRun['ranger-deadeye'].sim = pick(d);
    assert.deepEqual(d.compatible_slots, ['Ring 1', 'Ring 2']);
    const r1 = d.results.find((r) => r.slot === 'Ring 1');
    const life = r1.deltas.find((x) => x.field === 'Life');
    assert.ok(life && life.abs > 0, 'the ring adds life');
    assert.ok(r1.deltas.some((x) => x.field === 'ColdResist' && x.abs < 0), 'losing the old ring costs cold resistance');
    assert.ok(r1.warnings.some((w) => /cold/.test(w)));
    assert.ok(d.recommended_slot);
    assert.equal(d.saved_build_changed, false);
    const after = copilot.engine.getBuild(ids['ranger-deadeye']);
    assert.equal(after.current_revision, before.current_revision);
    assert.equal(after.revisions.at(-1).sha256, before.revisions.at(-1).sha256);
    // Same item on other builds: attribute and resistance warnings come from PoB2 numbers.
    const boots = ok(await copilot.toolbox.call('simulate_item', { build: ids['ranger-deadeye'], item_text: ITEM('botas-velocidade.txt') }));
    assert.ok(boots.results[0].warnings.some((w) => /ATTRIBUTE_REQUIREMENT_UNMET/.test(w)), JSON.stringify(boots.results[0].warnings));
    for (const [b, item] of [['sorceress-stormweaver', 'amuleto-feitico.txt'], ['mercenary-witchhunter', 'besta-fisica.txt'], ['warrior-titan', 'botas-velocidade.txt']]) {
      const t1 = Date.now();
      const s = ok(await copilot.toolbox.call('simulate_item', { build: ids[b], item_text: ITEM(item) }));
      timings.simulate.push(Date.now() - t1);
      assert.ok(s.results.length >= 1 && s.results.every((r) => r.verdict !== 'NOT_EVALUATED'), `${b} + ${item}`);
      firstRun[b].sim = pick(s);
    }
  });

  await test('simulate_item: errors are clear (non-English text, not an item)', async () => {
    const pt = await copilot.toolbox.call('simulate_item', { build: ids['warrior-titan'], item_text: 'Classe do Item: Botas\nRaridade: Raro\nPasso Feroz\nSapatos Escorregadios' });
    assert.equal(pt.code, CODES.ITEM_PARSE_FAILED);
    const junk = await copilot.toolbox.call('simulate_item', { build: ids['warrior-titan'], item_text: 'this is not an item at all, sorry' });
    assert.equal(junk.ok, false);
    assert.ok([CODES.ITEM_PARSE_FAILED, CODES.ENGINE_ERROR].includes(junk.code), junk.code);
  });

  await test('BUILD context reproduces the stats PoB2 itself writes for the file (same version)', async () => {
    ok(await copilot.toolbox.call('set_simulation_config', { context: 'BUILD' }));
    for (const name of BUILDS) {
      const snap = await copilot.engine.snapshot(ids[name], {});
      const pob = (await copilot.engine.lua('pristine_stats', { xml_path: copilot.engine.builds.xmlPath(ids[name]) }, { build: ids[name] })).result;
      const pairs = [...Object.entries(pob.player || {}), ...Object.entries(pob.minion || {}).map(([k, v]) => [`Minion.${k}`, v])];
      let compared = 0;
      for (const [k, v] of pairs) {
        if (typeof v !== 'number' || typeof snap.raw[k] !== 'number') continue;
        compared++;
        const tol = Math.max(1e-6, Math.abs(v) * 1e-9);
        assert.ok(Math.abs(snap.raw[k] - v) <= tol, `${name}.${k}: copilot ${snap.raw[k]} vs PoB2 ${v}`);
      }
      assert.ok(compared >= 40, `${name}: only ${compared} stats compared`);
    }
    // A mutating Lua call (pristine load) must not leak: the snapshot after it is the same.
    const again = await copilot.engine.snapshot(ids['warrior-titan'], { fresh: true });
    const prev = await copilot.engine.snapshot(ids['warrior-titan'], {});
    assert.equal(again.raw.CombinedDPS, prev.raw.CombinedDPS);
    ok(await copilot.toolbox.call('set_simulation_config', { reset: true }));
  });

  await test('simulate_passives / simulate_gem_swap: deltas without changing the build', async () => {
    const titan = ids['warrior-titan'];
    const base = await copilot.engine.snapshot(titan, { fresh: true });
    const p = ok(await copilot.toolbox.call('simulate_passives', { build: titan, deallocate: ['Last Stand'] }));
    assert.equal(p.deallocated[0].name, 'Last Stand');
    assert.ok(p.primary.abs < 0);
    const g = ok(await copilot.toolbox.call('simulate_gem_swap', { build: titan, group: 1, gem_index: 2, new_gem: 'Elemental Focus' }));
    assert.equal(g.replaced.name, 'Defy II');
    assert.ok(g.primary.abs !== 0);
    const nf = await copilot.toolbox.call('simulate_gem_swap', { build: titan, group: 1, new_gem: 'Not A Real Gem' });
    assert.equal(nf.code, CODES.NOT_FOUND);
    const after = await copilot.engine.snapshot(titan, { fresh: true });
    assert.equal(after.raw.CombinedDPS, base.raw.CombinedDPS, 'build restored after simulations');
    assert.equal(after.raw.Life, base.raw.Life);
  });

  // Campaign quest rewards across the PoB2 change of model (docs/decisoes.md D36). The cases follow the model the PoB2
  // folder under test has, read from its files: up to 0.26.0 the Configuration tab counts them, from 0.27.0 on they
  // are nodes of the 1_0 tree and a build saved before that loses them until the app's correction is applied.
  await test('quest rewards: a build from before the tree nodes is flagged with the reason, and one step brings its numbers back', async () => {
    const { catalog, newModel } = questModel(POB);
    const quest = require('../main/src/copilot/engine/quest-rewards.cjs');
    const lab = newCopilot(path.join(TMP, 'quest'));
    const call = async (name, args = {}) => ok(await lab.toolbox.call(name, args));
    const stats = (d) => [d.stats.defense.life, d.stats.defense.energy_shield, Math.round(d.stats.defense.ehp), Math.round(d.stats.offense.primary.value), d.stats.defense.resists.fire, d.stats.defense.resists.cold, d.stats.defense.resists.lightning, d.stats.resources.spirit];
    const reference = stats(ok(await copilot.toolbox.call('calc_stats', { build: ids['ranger-deadeye'] })));
    try {
      const deadeye = (await call('import_build', { input: rawFixtureBuild('ranger-deadeye'), name: 'Deadeye crua' })).imported.id;
      const raw = await call('calc_stats', { build: deadeye });
      console.log(`    modelo ${newModel ? 'novo (nós de quest na árvore ' + catalog.quest_trees.join(', ') + ')' : 'antigo (aba Configuration)'}; Deadeye sem correção: vida/ES/EHP/DPS/fogo/gelo/raio/Spirit = ${stats(raw).join(' / ')}`);
      if (!newModel) {
        // The Configuration tab of this PoB2 counts the rewards: nothing to say, nothing to apply.
        assert.equal(raw.quest_rewards, undefined);
        assert.ok(!raw.warnings.some((w) => w.startsWith('QUEST_REWARDS')));
        assert.deepEqual(stats(raw), reference);
        const idle = await call('apply_quest_rewards', { build: deadeye, save: true });
        assert.deepEqual([idle.applicable, idle.status, idle.revision], [false, 'OK', null]);
        // A revision corrected for the new model, opened here, counts them twice: said, with the higher numbers.
        const newer = { has_config: false, trees: {}, tree_versions: [], quest_trees: ['1_0'] };
        const twice = (await call('import_build', { input: quest.correct(rawFixtureBuild('ranger-deadeye'), newer).xml, name: 'Deadeye corrigida' })).imported.id;
        const t = await call('calc_stats', { build: twice });
        assert.equal(t.quest_rewards.code, 'QUEST_REWARDS_COUNTED_TWICE');
        assert.equal(t.warnings.filter((w) => w.startsWith('QUEST_REWARDS_COUNTED_TWICE: ')).length, 1);
        assert.ok(t.stats.defense.life > raw.stats.defense.life && t.stats.resources.spirit > raw.stats.resources.spirit, 'counted twice: higher than the build');
        return;
      }

      // The files of this PoB2 and PoB2 itself agree on which nodes are quest rewards (the detection reads the files).
      const nodes = catalog.trees[catalog.quest_trees.at(-1)];
      assert.ok(nodes.length >= 10 && nodes.every((n) => n.free), `${nodes.length} quest nodes, all free to allocate`);

      // Flagged on every answer, with the code and the fields the screen and the agent use.
      for (const name of ['calc_stats', 'get_build_summary', 'get_defenses', 'diagnose_build', 'validate_build']) {
        const d = await call(name, { build: deadeye });
        assert.deepEqual([d.quest_rewards.code, d.quest_rewards.evidence, d.quest_rewards.mode, d.quest_rewards.tree_version], ['QUEST_REWARDS_NOT_ALLOCATED', 'legacy_config', 'custom_mods', '0_5'], name);
        assert.equal(d.warnings.filter((w) => w.startsWith('QUEST_REWARDS_NOT_ALLOCATED: ')).length, 1, name);
      }
      assert.notDeepEqual(stats(raw), reference, 'without the rewards the numbers are lower');
      assert.ok(raw.stats.defense.life < reference[0] && raw.stats.resources.spirit < reference[7]);
      // A what-if on the flagged build carries the warning too (the numbers are of the build as it is).
      const whatIf = await call('simulate_item', { build: deadeye, item_text: ITEM('anel-vida-resist.txt') });
      assert.ok(whatIf.warnings.some((w) => w.startsWith('QUEST_REWARDS_NOT_ALLOCATED: ')), 'simulate_item says it');
      // The lab's what-if too: the correction is not applied in memory, so both sides are low and the result says why.
      const labWhatIf = await call('apply_build_changes', { build: deadeye, changes: [{ type: 'set_level', level: 100 }] });
      assert.equal(labWhatIf.saved, false);
      assert.equal(labWhatIf.warnings.filter((w) => w.startsWith('QUEST_REWARDS_NOT_ALLOCATED: ')).length, 1, 'apply_build_changes says it');
      assert.equal(labWhatIf.before.life, raw.stats.defense.life, 'measured on the build as it is');

      // One step, measured by PoB2 before anything is saved.
      const preview = await call('apply_quest_rewards', { build: deadeye });
      assert.deepEqual([preview.applicable, preview.mode, preview.saved_build_changed, preview.revision], [true, 'custom_mods', false, null]);
      const delta = Object.fromEntries(preview.deltas.map((d) => [d.field, [d.before, d.after]]));
      assert.deepEqual(delta.Life, [raw.stats.defense.life, reference[0]]);
      assert.deepEqual(delta.Spirit, [raw.stats.resources.spirit, reference[7]]);
      assert.equal(lab.engine.getBuild(deadeye).revisions.length, 1, 'measuring saves nothing');
      const saved = await call('apply_quest_rewards', { build: deadeye, save: true });
      assert.deepEqual([saved.revision, saved.previous_revision, saved.saved_build_changed], ['r2', 'r1', true]);
      const fixed = await call('calc_stats', { build: deadeye });
      assert.deepEqual(stats(fixed), reference, 'the corrected revision gives the numbers of the build with its rewards');
      assert.equal(fixed.quest_rewards, undefined);
      assert.ok(!fixed.warnings.some((w) => w.startsWith('QUEST_REWARDS')));
      assert.equal((await call('calc_stats', { build: deadeye, revision: 'r1' })).quest_rewards.code, 'QUEST_REWARDS_NOT_ALLOCATED', 'r1 is kept as it was');
      assert.deepEqual(lab.engine.getBuild(deadeye).revisions.map((r) => r.reason), ['import', 'quest_rewards']);

      // A build with nothing about quests in the file (all defaults) on a tree from before the nodes.
      const titan = (await call('import_build', { input: rawFixtureBuild('warrior-titan'), name: 'Titan cru' })).imported.id;
      const tq = (await call('calc_stats', { build: titan })).quest_rewards;
      assert.deepEqual([tq.code, tq.evidence, tq.legacy_inputs], ['QUEST_REWARDS_NOT_ALLOCATED', 'old_tree', 0]);

      // A build on the tree that has the quest nodes, with the choices an older PoB2 saved in the Configuration tab
      // (taken from the Stormweaver fixture): the nodes are allocated with their option, and cost no passive point.
      const inputs = [...rawFixtureBuild('sorceress-stormweaver').matchAll(/<Input\b[^>]*\bname="quest[^>]*\/>/g)].map((m) => m[0]);
      assert.ok(inputs.length >= 6);
      const tree = catalog.quest_trees.at(-1);
      const onNewTree = `<?xml version="1.0" encoding="UTF-8"?>\n<PathOfBuilding2>\n\t<Build level="80" className="Warrior" ascendClassName="None" targetVersion="0_1" mainSocketGroup="1" viewMode="TREE">\n\t</Build>\n\t<Skills activeSkillSet="1" defaultGemLevel="normalMaximum" defaultGemQuality="0" sortGemsByDPS="true">\n\t\t<SkillSet id="1"/>\n\t</Skills>\n\t<Items activeItemSet="1">\n\t\t<ItemSet id="1" useSecondWeaponSet="nil"/>\n\t</Items>\n\t<Tree activeSpec="1">\n\t\t<Spec title="Default" treeVersion="${tree}" classId="1" ascendClassId="0" secondaryAscendClassId="0" nodes="" masteryEffects="">\n\t\t</Spec>\n\t</Tree>\n\t<Config activeConfigSet="1">\n\t\t<ConfigSet id="1" title="Default">\n\t\t\t${inputs.join('\n\t\t\t')}\n\t\t</ConfigSet>\n\t</Config>\n</PathOfBuilding2>\n`;
      const fresh = (await call('import_build', { input: onNewTree, name: 'Árvore nova' })).imported.id;
      const before = await call('get_build_summary', { build: fresh });
      assert.deepEqual([before.quest_rewards.evidence, before.quest_rewards.mode], ['legacy_config', 'nodes']);
      const applied = await call('apply_quest_rewards', { build: fresh, save: true });
      assert.equal(applied.mode, 'nodes');
      assert.ok(applied.rewards.length >= 12, `${applied.rewards.length} rewards went to quest nodes`);
      assert.ok(applied.rewards.every((r) => r.node && Number.isInteger(r.node.id)));
      const choices = applied.rewards.filter((r) => r.node.effect_id !== undefined);
      assert.ok(choices.length >= 5, `${choices.length} nodes with a choice`);
      console.log(`    árvore ${tree}: ${applied.rewards.length} recompensas em nós (${choices.length} com escolha), ${applied.unmatched.length} sem nó equivalente (${applied.unmatched.map((u) => u.lines.join(' + ')).join('; ') || 'nenhuma'}), nós que o modelo antigo não tinha: ${applied.extra_nodes.map((n) => n.name).join(', ') || 'nenhum'}`);
      const d2 = Object.fromEntries(applied.deltas.map((d) => [d.field, d.after - d.before]));
      assert.equal(d2.Spirit, 100, 'the three Spirit rewards');
      assert.ok(d2.Life > 0 && d2.FireResist >= 10 && d2.ColdResist >= 10 && d2.LightningResist >= 10, JSON.stringify(d2));
      const after = await call('get_build_summary', { build: fresh });
      assert.equal(after.quest_rewards, undefined);
      assert.equal(after.tree.points_used, before.tree.points_used, 'quest nodes cost no passive point');
      // PoB2 itself reports the nodes as allocated in the saved revision, with the chosen option's name.
      const found = (await lab.engine.lua('find_nodes', { queries: applied.rewards.map((r) => r.node.id) }, { build: fresh })).result.results;
      assert.ok(found.every((f) => f.matches.length === 1 && f.matches[0].allocated === true), JSON.stringify(found.filter((f) => !f.matches[0]?.allocated)));
      for (const r of choices) assert.equal(found.find((f) => f.matches[0].id === r.node.id).matches[0].name, r.node.option, 'the option PoB2 shows is the one chosen');
    } finally {
      await lab.shutdown();
    }
  });

  await test('equip_item: new revision matches the simulation; restore and export round trip', async () => {
    const titan = ids['warrior-titan'];
    const sim = ok(await copilot.toolbox.call('simulate_item', { build: titan, item_text: ITEM('botas-velocidade.txt') }));
    const eq = ok(await copilot.toolbox.call('equip_item', { build: titan, item_text: ITEM('botas-velocidade.txt'), label: 'teste' }));
    assert.equal(eq.new_revision.id, 'r2');
    const simEhp = sim.results[0].deltas.find((d) => d.field === 'TotalEHP');
    const eqEhp = eq.deltas.find((d) => d.field === 'TotalEHP');
    assert.ok(Math.abs(simEhp.after - eqEhp.after) < 1e-6, `simulated ${simEhp.after} vs equipped ${eqEhp.after}`);
    const back = ok(await copilot.toolbox.call('restore_revision', { build: titan, revision: 'r1' }));
    assert.equal(back.revision.id, 'r3');
    const exp = ok(await copilot.toolbox.call('export_build', { build: titan, format: 'xml' }));
    assert.equal(exp.xml, fixtureBuild('warrior-titan', POB).trim() + '\n');
  });

  // The text of an item of a build file, as PoB2 itself reads it back (its own format, entities decoded).
  const fileItem = (xml, id) =>
    new RegExp(`<Item id="${id}"[^>]*>([\\s\\S]*?)</Item>`)
      .exec(xml)[1]
      .replace(/<ModRange\b[^>]*\/>/g, '')
      .replace(/&apos;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .join('\n');
  const names = (g) => (g.gems || []).map((x) => x.name);
  // The id of the item a slot of the build file holds (first item set), whatever the order of the attributes.
  const slotItem = (xml, slot) => {
    for (const m of xml.matchAll(/<Slot\b([^>]*?)\/?>/g)) {
      if (new RegExp(`\\bname="${slot}"`).test(m[1])) return /\bitemId="(\d+)"/.exec(m[1])[1];
    }
    return null;
  };

  await test('a group PoB2 keeps aside when its weapon leaves (removed="true") is listed with its skill and reason, and is no group of the diff or the summary', async () => {
    const lab = newCopilot(path.join(TMP, 'removed'));
    const call = async (name, args = {}) => ok(await lab.toolbox.call(name, args));
    try {
      const xml = fixtureBuild('ranger-deadeye', POB);
      const id = (await call('import_build', { input: xml, name: 'Deadeye sem lança' })).imported.id;
      const list1 = await call('list_skills', { build: id });
      const throwGroup = list1.groups.find((g) => g.loaded && names(g)[0] === 'Spear Throw' && g.gems.length > 1);
      assert.ok(throwGroup, 'the fixture has its Spear Throw (granted by the swap spear) with supports');
      const loaded1 = list1.groups.filter((g) => g.loaded).length;

      // The spear leaves: PoB2 keeps the player's supports of Spear Throw aside, written as removed="true".
      const off = await call('apply_build_changes', { build: id, changes: [{ type: 'unequip_item', slot: 'Weapon 1 Swap' }], save: true, branch: 'sem-lanca' });
      const r2 = off.revision.id;
      const xml2 = (await call('export_build', { build: id, revision: r2, format: 'xml' })).xml;
      const removed = [...xml2.matchAll(/<Skill\b[^>]*\bremoved="true"[^>]*>/g)].map((m) => m[0]);
      assert.equal(removed.length, 1, 'one group kept aside in the file');
      assert.match(removed[0], /removedSkillId="SpearThrowPlayer"/);
      const list2 = await call('list_skills', { build: id, revision: r2 });
      const loaded2 = list2.groups.filter((g) => g.loaded);
      assert.ok(!loaded2.some((g) => names(g)[0] === 'Spear Throw'), 'PoB2 does not calculate it');
      const aside = list2.groups.filter((g) => !g.loaded && g.not_loaded.reason === 'SOURCE_GONE');
      assert.equal(aside.length, 1, JSON.stringify(list2.groups.filter((g) => !g.loaded)));
      assert.deepEqual(names(aside[0]), names(throwGroup), 'shown as PoB2 would put it back: the granted skill, then the supports');
      assert.equal(aside[0].granted_by, /removedSource="([^"]*)"/.exec(removed[0])[1], 'with the source the file names');
      // The summary and the diff read the file: the group set aside is not one of the set's groups.
      const summary = await call('get_build_summary', { build: id, revision: r2 });
      assert.equal(summary.sets.skill_sets.find((s) => s.active).groups, loaded2.length, 'the summary counts the groups PoB2 loads');
      const diff = await call('diff_build_revisions', { build: id, a: 'r1', b: r2 });
      assert.ok(diff.gems.every((g) => g.group <= Math.max(loaded1, loaded2.length)), `no group beyond the ones PoB2 loads: ${JSON.stringify(diff.gems)}`);
      assert.ok(!diff.gems.some((g) => g.group > loaded2.length && g.added.length), 'no group added in r2 that PoB2 does not have');

      // The spear comes back: PoB2 puts the group back with the same supports, and nothing is left aside.
      const spearId = slotItem(xml, 'Weapon 1 Swap');
      const on = await call('apply_build_changes', { build: id, changes: [{ type: 'equip_item', slot: 'Weapon 1 Swap', item_text: fileItem(xml, spearId) }], save: true, branch: 'sem-lanca' });
      assert.equal(on.applied, 1, JSON.stringify(on.changes));
      const list3 = await call('list_skills', { build: id, revision: on.revision.id });
      assert.ok(list3.groups.some((g) => g.loaded && JSON.stringify(names(g)) === JSON.stringify(names(throwGroup))), 'loaded again, with its supports');
      assert.ok(!list3.groups.some((g) => !g.loaded && g.not_loaded.reason === 'SOURCE_GONE'));
      const xml3 = (await call('export_build', { build: id, revision: on.revision.id, format: 'xml' })).xml;
      assert.ok(!/\bremoved="true"/.test(xml3), 'nothing left aside in the file');
    } finally {
      await lab.shutdown();
    }
  });

  await test('equip_item saves the build as PoB2 writes it: the group numbers and numbers of the lab, and what simulate_item measured', async () => {
    const lab = newCopilot(path.join(TMP, 'equip'));
    const call = async (name, args = {}) => ok(await lab.toolbox.call(name, args));
    // Every group with its number, what PoB2 does with it and the Full DPS mark; the groups of the file PoB2 does not
    // calculate are left out (an imported file has them, a file PoB2 wrote has not).
    const groups = async (build, revision) => (await call('list_skills', { build, revision })).groups.filter((g) => g.loaded).map((g) => `${g.index}${g.main ? '*' : ''} ${g.granted_by || '-'} [${names(g).join('+')}] ${g.full_dps?.included ? `FD:${g.full_dps.reason}` : ''}`);
    const dpsOf = async (build, revision) => (await call('calc_stats', { build, revision })).stats.offense.primary.value;
    const one = (v) => Math.round(v * 10) / 10;
    const ring = ITEM('anel-vida-resist.txt');
    const bow = ITEM('besta-fisica.txt');
    try {
      for (const name of BUILDS) {
        const id = (await call('import_build', { input: fixtureBuild(name, POB), name: `equip ${name}` })).imported.id;
        const before = await groups(id, 'r1');
        // A ring: no skill moves, so the groups keep their numbers and the damage is the one simulate_item measured.
        const sim = (await call('simulate_item', { build: id, item_text: ring, slot: 'Ring 1' })).results[0].primary.after;
        const eq = (await call('equip_item', { build: id, item_text: ring, slot: 'Ring 1' })).new_revision.id;
        const viaLab = (await call('apply_build_changes', { build: id, revision: 'r1', changes: [{ type: 'equip_item', item_text: ring, slot: 'Ring 1' }], save: true, branch: 'lab' })).revision.id;
        assert.deepEqual(await groups(id, eq), before, `${name}: the ring keeps every group number`);
        assert.deepEqual(await groups(id, eq), await groups(id, viaLab), `${name}: same groups as the lab`);
        const [dEq, dLab] = [await dpsOf(id, eq), await dpsOf(id, viaLab)];
        assert.equal(dEq, dLab, `${name}: the same damage as the lab`);
        assert.equal(one(dEq), sim, `${name}: the damage simulate_item measured`);
        if (name !== 'sorceress-stormweaver' && name !== 'witch-minions') continue;
        // A weapon that takes away the skills the old one granted, from the imported revision (its groups in the file's
        // order, some folded by PoB2 into the old weapon's skills).
        const raw = (await call('restore_revision', { build: id, revision: 'r1' })).revision.id;
        const simBow = (await call('simulate_item', { build: id, item_text: bow, slot: 'Weapon 1' })).results[0].primary.after;
        const eqBow = (await call('equip_item', { build: id, item_text: bow, slot: 'Weapon 1' })).new_revision.id;
        const labBow = (await call('apply_build_changes', { build: id, revision: 'r1', changes: [{ type: 'equip_item', item_text: bow, slot: 'Weapon 1' }], save: true, branch: 'lab-arma' })).revision.id;
        const gEq = await groups(id, eqBow);
        assert.deepEqual(gEq, await groups(id, labBow), `${name}: after the weapon, the same groups as the lab`);
        assert.notDeepEqual(gEq, await groups(id, raw), `${name}: the weapon changes the groups (the case this test is about)`);
        const bowDps = await dpsOf(id, eqBow);
        assert.equal(bowDps, await dpsOf(id, labBow), `${name}: after the weapon, the damage of the lab`);
        assert.equal(one(bowDps), simBow, `${name}: and the damage simulate_item measured`);
        console.log(`    ${name}: arma ${one(await dpsOf(id, raw))} -> ${one(bowDps)} (simulate_item ${simBow})`);
        // The old weapon back, on a revision with a Full DPS mark: the skills it grants come back, and the mark stays on
        // the group it was put on, as in the lab.
        const marked = (await call('list_skills', { build: id, revision: eqBow })).groups.find((g) => g.loaded && !g.main && !g.granted_by && g.enabled && !g.full_dps?.included);
        assert.ok(marked, `${name}: a group to mark`);
        const mark = [{ type: 'set_full_dps', group: marked.index, include_in_full_dps: true }];
        await call('apply_build_changes', { build: id, changes: mark, save: true, branch: 'main' });
        await call('apply_build_changes', { build: id, branch: 'lab-arma', changes: mark, save: true });
        const xml = fixtureBuild(name, POB);
        const old = fileItem(xml, slotItem(xml, 'Weapon 1'));
        const eqOld = (await call('equip_item', { build: id, item_text: old, slot: 'Weapon 1' })).new_revision.id;
        const labOld = (await call('apply_build_changes', { build: id, branch: 'lab-arma', changes: [{ type: 'equip_item', item_text: old, slot: 'Weapon 1' }], save: true })).revision.id;
        const gOld = await groups(id, eqOld);
        assert.deepEqual(gOld, await groups(id, labOld), `${name}: the old weapon back, the same groups and marks as the lab`);
        assert.ok(gOld.some((g) => g.includes(`[${names(marked).join('+')}] FD:explicit`)), `${name}: the mark stays on its group: ${JSON.stringify(gOld)}`);
        assert.equal(await dpsOf(id, eqOld), await dpsOf(id, labOld), `${name}: the old weapon back, the damage of the lab`);
      }
    } finally {
      await lab.shutdown();
    }
  });

  await test('apply_quest_rewards keeps the group numbers: the same as before and as the build PoB2 writes', async () => {
    const { newModel } = questModel(POB);
    if (!newModel) return console.log('    PoB2 sem nós de quest: apply_quest_rewards não grava nada aqui');
    const lab = newCopilot(path.join(TMP, 'quest-groups'));
    const call = async (name, args = {}) => ok(await lab.toolbox.call(name, args));
    const groups = async (build, revision) => (await call('list_skills', { build, revision })).groups.map((g) => `${g.index}${g.main ? '*' : ''} ${g.loaded ? g.granted_by || '-' : g.not_loaded.reason} [${names(g).join('+')}]`);
    const loadedOnly = (rows) => rows.filter((r) => !/^file:/.test(r));
    const dpsOf = async (build, revision) => (await call('calc_stats', { build, revision })).stats.offense.primary.value;
    try {
      for (const name of BUILDS) {
        const id = (await call('import_build', { input: rawFixtureBuild(name), name: `quest ${name}` })).imported.id;
        const before = await groups(id, 'r1');
        const saved = await call('apply_quest_rewards', { build: id, save: true });
        assert.equal(saved.saved_build_changed, true, name);
        const after = await groups(id, saved.revision);
        assert.deepEqual(after, before, `${name}: every group under the same number, the file's groups PoB2 does not calculate too`);
        // The same build written by PoB2 itself (a change that does not touch it, saved by the lab).
        const canon = (await call('apply_build_changes', { build: id, revision: saved.revision, changes: [{ type: 'set_config', key: 'enemyIsBoss', value: false }], save: true, branch: 'pob2' })).revision.id;
        assert.deepEqual(loadedOnly(await groups(id, canon)), loadedOnly(after), `${name}: the groups PoB2 calculates, numbered as in the build PoB2 writes`);
        assert.equal(await dpsOf(id, saved.revision), await dpsOf(id, canon), `${name}: the same damage`);
      }
    } finally {
      await lab.shutdown();
    }
  });

  await test('the numbers repeat in a second engine process', async () => {
    await copilot.shutdown();
    copilot = newCopilot(dataDir);
    for (const name of BUILDS) {
      const d = ok(await copilot.toolbox.call('calc_stats', { build: ids[name] }));
      assert.deepEqual(d.stats, firstRun[name].stats, `${name}: calc_stats differ between runs`);
      if (firstRun[name].sim) {
        const item = { 'ranger-deadeye': 'anel-vida-resist.txt', 'sorceress-stormweaver': 'amuleto-feitico.txt', 'mercenary-witchhunter': 'besta-fisica.txt', 'warrior-titan': 'botas-velocidade.txt' }[name];
        const s = ok(await copilot.toolbox.call('simulate_item', { build: ids[name], revision: 'r1', item_text: ITEM(item) }));
        assert.deepEqual(pick(s), firstRun[name].sim, `${name}: simulate_item differs between runs`);
      }
    }
  });

  await test('MCP stdio server: lists the tools and runs calc_stats', async () => {
    await copilot.shutdown();
    const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
    const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
    const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'main/src/copilot/mcp/server.cjs'), '--data-dir', dataDir, '--pob', POB], stderr: 'pipe' });
    const client = new Client({ name: 'lodestar-test', version: '0' });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      assert.ok(tools.length >= 22 && tools.some((t) => t.name === 'simulate_item'));
      const res = await client.callTool({ name: 'calc_stats', arguments: { build: ids['ranger-deadeye'] } });
      assert.ok(!res.isError, res.content?.[0]?.text);
      const data = JSON.parse(res.content[0].text);
      assert.deepEqual(data.stats, firstRun['ranger-deadeye'].stats);
      const bad = await client.callTool({ name: 'calc_stats', arguments: { build: 'nope-nothing' } });
      assert.equal(bad.isError, true);
      assert.equal(JSON.parse(bad.content[0].text).code, CODES.NOT_FOUND);
    } finally {
      await client.close();
    }
  });

  await test('reference and character (D40): a newer export of the character becomes a new revision of the same build, measured by PoB2, and is compared with the reference', async () => {
    const call = (name, args) => copilot.toolbox.call(name, args);
    const xml = fixtureBuild('sorceress-stormweaver', POB);
    const level = Number(/<Build[^>]*\blevel="(\d+)"/.exec(xml)?.[1]);
    assert.ok(level > 60, 'the fixture has a level to go back from');
    // The same character earlier in the game: the same build at a lower level.
    const earlier = xml.replace(/(<Build[^>]*\blevel=")\d+"/, '$160"');
    const row = async (id) => ok(await call('list_builds', {})).builds.find((b) => b.id === id);
    const first = ok(await call('import_build', { input: earlier, name: 'Minha Feiticeira', role: 'character' }));
    assert.equal(first.role, 'character');
    assert.deepEqual(await row(first.build.id).then((b) => [b.role, b.level, b.current_revision]), ['character', 60, 'r1']);
    ok(await call('set_build_role', { build: ids['sorceress-stormweaver'], role: 'reference' }));
    const roles = Object.fromEntries(ok(await call('list_builds', {})).builds.filter((b) => b.role).map((b) => [b.role, b.id]));
    assert.deepEqual(roles, { reference: ids['sorceress-stormweaver'], character: first.build.id });

    const before = ok(await call('compare_builds', { a: { build: roles.reference }, b: { build: roles.character } }));
    assert.ok(before.deltas.length > 0, 'a level 60 character is not the level ' + level + ' reference');

    const again = ok(await call('import_build', { input: xml, update: first.build.id }));
    assert.deepEqual([again.import_outcome, again.build.id, again.updated.revision, again.updated.previous_revision], ['updated', first.build.id, 'r2', 'r1']);
    assert.deepEqual(await row(first.build.id).then((b) => [b.role, b.level, b.current_revision]), ['character', level, 'r2'], 'the role stays with the build');
    // Nothing was overwritten: r1 is still the level 60 character, and PoB2 still loads it.
    const r1 = ok(await call('calc_stats', { build: first.build.id, revision: 'r1' }));
    const r2 = ok(await call('calc_stats', { build: first.build.id }));
    assert.deepEqual([r1.build.revision, r2.build.revision], ['r1', 'r2']);
    assert.notDeepEqual(r1.stats, r2.stats);
    // The comparison follows the character: the same two builds, now with the level the new export has. (The reference
    // here was changed by the tests above, so the two are close and not equal.)
    const after = ok(await call('compare_builds', { a: { build: roles.reference }, b: { build: roles.character } }));
    assert.deepEqual([before.b.summary.level, after.b.summary.level, after.b.build.revision], [60, level, 'r2']);
    assert.ok(after.deltas.length < before.deltas.length, `${after.deltas.length} < ${before.deltas.length}`);

    const same = ok(await call('import_build', { input: xml, update: first.build.id }));
    assert.deepEqual([same.import_outcome, same.updated.revision], ['unchanged', 'r2']);
    const other = await call('import_build', { input: fixtureBuild('warrior-titan', POB), update: first.build.id });
    assert.deepEqual([other.ok, other.code, other.details?.reason, other.details?.have, other.details?.got], [false, CODES.INVALID_ARGS, 'update-other-class', 'Sorceress', 'Warrior']);
    assert.equal(ok(await call('list_revisions', { build: first.build.id })).revisions.length, 2, 'a refused update saves nothing');
  });
} finally {
  await copilot.shutdown();
  fs.rmSync(TMP, { recursive: true, force: true });
}

const pct = (arr, p) => {
  const s = arr.slice().sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : null;
};
console.log(`tempos (ms): import p50 ${pct(timings.import, 50)} max ${Math.max(...timings.import)} | calc_stats p50 ${pct(timings.calc, 50)} | simulate_item p50 ${pct(timings.simulate, 50)} max ${Math.max(...timings.simulate)}`);
if (failed) {
  console.error(`\n${failed} teste(s) falharam, ${passed} OK`);
  process.exit(1);
}
console.log(`${passed} testes OK`);
