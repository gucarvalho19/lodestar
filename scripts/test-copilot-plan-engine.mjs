// Copilot plan tools over the real PoB2 headless: limited searches (supports, passives, upgrades), diagnosis,
// progression plans and the in-game Build Planner export through PoB2's own exporter. Checks that the searches never
// change the saved build, that predicted passive gains match the measured ones, and that the exported passives carry
// game ids. Needs LODESTAR_POB_PATH (the PoB2 folder); skips with a warning without it. Prices use a fake market
// (no network); the gem catalog is the real knowledge service.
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
  console.warn(`AVISO: test:copilot-plan-engine pulado. Defina LODESTAR_POB_PATH com a pasta do Path of Building 2 (PoE2)${POB ? ` (inválida: ${validatePobPath(POB).message})` : ''}.`);
  process.exit(0);
}

const { createCopilot } = require('../main/src/copilot/index.cjs');
const { createKnowledge } = require('../main/src/copilot/knowledge/knowledge.cjs');
const { CODES } = require('../main/src/copilot/errors.cjs');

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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-copilot-plan-engine-'));
const FIX = path.join(ROOT, 'scripts', 'fixtures', 'copilot');
const ITEM = (name) => fs.readFileSync(path.join(FIX, 'items', name), 'utf8');
const ok = (res) => {
  assert.ok(res.ok, `${res.code}: ${res.error} ${JSON.stringify(res.details || '')}`);
  return res.data;
};
const market = {
  calls: 0,
  async convert({ amount, from, to }) {
    this.calls++;
    const rate = /div/i.test(from) && /ex/i.test(to) ? 150 : 1;
    return { amount, from, to, result: amount * rate, rate, source: 'test-fixed-rate', as_of: '2026-12-14T00:00:00.000Z', confidence: 'high' };
  },
};
const dataDir = path.join(TMP, 'data');
const knowledge = createKnowledge({ pobPath: POB, dataDir });
const copilot = createCopilot({ dataDir, pobPath: POB, extraServices: { knowledge, market }, engineOptions: { discover: false } });
const call = (name, args = {}) => copilot.toolbox.call(name, args);
const ids = {};
// Fresh PoB2 numbers (no snapshot cache): a search that left the build changed in PoB2 would show here.
const stats = async (build) => {
  const snap = await copilot.engine.snapshot(build, { fresh: true });
  return { revision: snap.revision.id, metrics: snap.raw };
};
const timings = {};
const timed = async (label, fn) => {
  const t0 = Date.now();
  const out = await fn();
  timings[label] = Date.now() - t0;
  return out;
};
// Game ids of passives are PassiveSkills.dat ids ("lightning14"), never display names with spaces.
const passiveIds = (content) => JSON.parse(content).passives.map((p) => (typeof p === 'string' ? p : p.id));

try {
  await test('import_build: Titan (tree 0_3), Stormweaver (tree 0_5), Minions', async () => {
    for (const [key, file] of [['titan', 'warrior-titan'], ['storm', 'sorceress-stormweaver'], ['minions', 'witch-minions']]) {
      const d = ok(await call('import_build', { input: fs.readFileSync(path.join(FIX, 'builds', `${file}.xml`), 'utf8') }));
      ids[key] = d.build.id;
    }
  });

  await test('plan group is loaded with knowledge and market', async () => {
    const g = copilot.toolbox.groups().find((x) => x.name === 'plan');
    assert.equal(g.status, 'loaded');
    assert.equal(g.tools, 10);
  });

  await test('diagnose_build: real problems with numbers, ordered by severity', async () => {
    const titan = ok(await timed('diagnose', () => call('diagnose_build', { build: ids.titan })));
    assert.equal(titan.problems[0].code, 'OVER_RESERVED');
    assert.equal(titan.problems[0].severity, 'critical');
    assert.ok(titan.problems.every((p) => ['engine', 'heuristic'].includes(p.basis) && p.evidence && p.priority));
    const storm = ok(await call('diagnose_build', { build: ids.storm }));
    assert.ok(storm.problems.some((p) => p.code === 'RESIST_BELOW_CAP'));
    assert.equal(storm.summary.critical, 0);
  });

  // The Deadeye fixture fights with weapon set 2 (PoB2 0.25 keeps it as activeItemSet.weaponSet); its spear and
  // sceptre sit in "Weapon 1 Swap"/"Weapon 2 Swap" and the logical Weapon 1/2 must resolve to them.
  await test('weapon set 2: the active set weapons count as equipped (diagnose, validate, summary)', async () => {
    const d = ok(await call('import_build', { input: fs.readFileSync(path.join(FIX, 'builds', 'ranger-deadeye.xml'), 'utf8') }));
    const build = d.build.id;
    ids.deadeye = build;
    const weaponSlot = (p) => /^Weapon [12]/.test(String(p.evidence?.slot || p.data?.slot || ''));
    const diag = ok(await call('diagnose_build', { build }));
    assert.deepEqual(diag.problems.filter((p) => p.code === 'EMPTY_SLOT' && weaponSlot(p)), []);
    const val = ok(await call('validate_build', { build }));
    assert.deepEqual(val.issues.filter((i) => i.code === 'EMPTY_SLOT' && weaponSlot(i)), []);
    const sum = ok(await call('get_build_summary', { build }));
    assert.ok(!sum.empty_main_slots.includes('Weapon 1'), JSON.stringify(sum.empty_main_slots));
    const item = (slot) => `${sum.items[slot]?.name} / ${sum.items[slot]?.base}`;
    assert.match(item('Weapon 1'), /Akoyan Spear/);
    assert.match(item('Weapon 2'), /Shrine Sceptre/);
  });

  await test('optimize_supports: ranked within the limit, build unchanged, same answer twice', async () => {
    const before = await stats(ids.titan);
    const a = ok(await timed('optimize_supports', () => call('optimize_supports', { build: ids.titan, top: 8 })));
    assert.ok(a.ranking.length > 0);
    assert.ok(a.ranking[0].score_pct > 0, 'Titan has a better support than its weakest one');
    for (const r of a.ranking) assert.equal(r.score_pct, r.damage.pct, `objective damage scores by the damage change (${r.name})`);
    assert.equal(a.search.same_simulation_config, true);
    assert.ok(a.search.time_ms <= a.search.time_limit_ms + 2000);
    assert.ok(a.search.candidates_evaluated > 100);
    assert.deepEqual(await stats(ids.titan), before, 'the search left the saved build as it was');
    const b = ok(await call('optimize_supports', { build: ids.titan, top: 8 }));
    assert.deepEqual(b.ranking.map((r) => [r.name, r.score_pct]), a.ranking.map((r) => [r.name, r.score_pct]));
    assert.ok(a.ranking.some((r) => r.catalog), 'catalog data from the knowledge service');
  });

  await test('optimize_supports on a minion build ranks by minion damage', async () => {
    const d = ok(await call('optimize_supports', { build: ids.minions, top: 5, objective: 'balanced' }));
    assert.equal(d.damage_metric.field, 'Minion.CombinedDPS');
    assert.ok(d.ranking.length > 0);
  });

  await test('suggest_passives: predicted gain of each step equals the measured one; build unchanged', async () => {
    const before = await stats(ids.storm);
    const d = ok(await timed('suggest_passives', () => call('suggest_passives', { build: ids.storm, points: 4 })));
    assert.ok(d.steps.length > 0);
    for (const s of d.steps) assert.ok(Math.abs(s.predicted_score_pct - s.score_pct) < 0.01, `${s.target.name}: ${s.predicted_score_pct} vs ${s.score_pct}`);
    assert.ok(d.total.damage.pct > 0);
    assert.ok(d.total.points_spent <= 4);
    assert.ok(d.not_covered.length > 0);
    assert.deepEqual(await stats(ids.storm), before);
    const def = ok(await call('suggest_passives', { build: ids.minions, points: 3, objective: 'defense' }));
    assert.ok(def.total.defense.pct >= 0);
  });

  // Regression (round 3): the Deadeye has a From Nothing jewel; node 23253 is in its radius, so PoB allocates it alone
  // while node.path still lists 23253 + 15625. The fast estimate added both nodes (+5.94% EHP predicted, +0.84% real)
  // and the step charged 2 points for 1 node. Each reported step is now replayed with simulate_passives (a separate
  // full allocation) and must give the same numbers and the same points.
  await test('suggest_passives on the Deadeye: every step confirmed by a separate full allocation', async () => {
    const build = ids.deadeye;
    const leap = ok(await call('simulate_passives', { build, allocate: [23253] }));
    assert.deepEqual(leap.allocated.map((a) => [a.id, a.cost, a.path]), [[23253, 1, [23253]]], 'From Nothing radius: one node, one point');
    const before = await stats(build);
    for (const objective of ['balanced', 'defense']) {
      const d = ok(await call('suggest_passives', { build, points: 3, objective }));
      assert.ok(d.steps.length > 0, objective);
      for (let i = 0; i < d.steps.length; i++) {
        const s = d.steps[i];
        assert.ok(s.score_pct > 0, `${objective} step ${s.step}: measured gain ${s.score_pct}`);
        const replay = ok(await call('simulate_passives', { build, allocate: d.steps.slice(0, i + 1).map((x) => x.target.id) }));
        const ehp = replay.deltas.find((x) => x.field === 'TotalEHP')?.after ?? d.total.defense.before;
        assert.ok(Math.abs(ehp - s.defense.after) <= 0.5, `${objective} step ${s.step}: EHP ${s.defense.after} vs replay ${ehp}`);
        assert.ok(Math.abs(replay.primary.after - s.damage.after) <= 0.05 + Math.abs(s.damage.after) * 1e-9, `${objective} step ${s.step}: damage ${s.damage.after} vs replay ${replay.primary.after}`);
        assert.equal(replay.allocated.reduce((n, a) => n + a.cost, 0), s.points_spent, `${objective} step ${s.step}: points = nodes really allocated`);
      }
      assert.ok(d.search.full_measurements >= d.steps.length);
      const alt = d.alternatives_first_step[0];
      const altReplay = ok(await call('simulate_passives', { build, allocate: [alt.target.id] }));
      const altEhp = altReplay.deltas.find((x) => x.field === 'TotalEHP');
      if (altEhp) assert.ok(Math.abs((altEhp.after - altEhp.before) / altEhp.before * 100 - alt.defense_pct) < 0.01, `alternative ${alt.target.id}`);
    }
    assert.deepEqual(await stats(build), before);
  });

  // Regression (round 5): with objective damage the Deadeye's first suggestion was Chaos Inoculation (+8.3% DPS,
  // -32.9% EHP). Keystones are now off by default, and a candidate that drops damage, EHP or max hit by more than
  // max_tradeoff_pct (5) is never a step: it goes to strong_tradeoffs with the reason.
  await test('suggest_passives on the Deadeye: no Chaos Inoculation by default; strong trade-offs set aside', async () => {
    const build = ids.deadeye;
    const isCI = (n) => /chaos inoculation/i.test(n?.name || '');
    const withinLimit = (s, label) => {
      for (const [k, v] of [['damage', s.damage.pct], ['defense', s.defense.pct], ['max hit', s.max_hit.pct]]) {
        if (v !== null) assert.ok(v >= -5 - 1e-9, `${label} step ${s.step}: ${k} ${v}% is past the 5% limit`);
      }
    };
    for (const args of [{}, { objective: 'balanced' }]) {
      const label = args.objective || 'default';
      const d = ok(await call('suggest_passives', { build, points: 3, ...args }));
      assert.equal(d.include_keystones, false);
      assert.ok(d.steps.length > 0, label);
      assert.ok(!isCI(d.steps[0].target), `${label}: Chaos Inoculation is not the first suggestion`);
      for (const s of d.steps) {
        assert.notEqual(s.target.type, 'Keystone', `${label}: no keystone target by default`);
        withinLimit(s, label);
      }
      assert.ok(!d.alternatives_first_step.some((a) => a.target.type === 'Keystone'), `${label}: no keystone alternative`);
    }
    const k = ok(await call('suggest_passives', { build, points: 3, include_keystones: true }));
    assert.ok(!k.steps.some((s) => isCI(s.target)), 'with keystones on, Chaos Inoculation is still never a step');
    const ci = k.strong_tradeoffs.find((t) => isCI(t.target));
    assert.ok(ci, `Chaos Inoculation listed as a strong trade-off: ${JSON.stringify(k.strong_tradeoffs.map((t) => t.target.name))}`);
    assert.ok(ci.damage_pct > 0 && ci.defense_pct < -5, `CI: damage ${ci.damage_pct}%, EHP ${ci.defense_pct}%`);
    assert.ok(ci.drops.some((x) => x.metric === 'defense'), ci.reason);
    assert.match(ci.reason, /EHP -\d/);
    assert.ok(k.warnings.some((w) => w.startsWith('STRONG_TRADEOFFS:')));
    for (const s of k.steps) withinLimit(s, 'keystones on');
    const off = ok(await call('suggest_passives', { build, points: 1, include_keystones: true, max_tradeoff_pct: 100 }));
    assert.ok(isCI(off.steps[0]?.target), `with the filter off (100%) the damage pick is Chaos Inoculation again: ${off.steps[0]?.target?.name}`);
  });

  // optimize_supports and rank_upgrade_candidates measure with the real gem list / the real item swap and PoB's full
  // recalculation path (checked in round 3: 80 of 80 support rows equal a full recalc on the 5 fixtures); the top
  // support row must match simulate_gem_swap, a separate full calculation.
  await test('optimize_supports on the Deadeye: the best row matches a separate full gem swap', async () => {
    const build = ids.deadeye;
    const sup = ok(await call('optimize_supports', { build, top: 3 }));
    const top = sup.ranking[0];
    const args = { build, group: sup.group.index, new_gem: top.name, level: top.gem_level, quality: 0 };
    if (top.mode === 'replace') args.gem_index = sup.current_supports[0].gem_index;
    const swap = ok(await call('simulate_gem_swap', args));
    assert.equal(swap.primary.field, top.damage.field);
    assert.ok(Math.abs(swap.primary.after - top.damage.after) <= 0.05 + Math.abs(top.damage.after) * 1e-9, `${top.name}: ${top.damage.after} vs ${swap.primary.after}`);
  });

  await test('rank_upgrade_candidates: real swaps, converted prices, NOT_VIABLE last, Pareto front', async () => {
    const d = ok(await timed('rank_upgrade_candidates', () => call('rank_upgrade_candidates', {
      build: ids.storm,
      items: [
        { text: ITEM('anel-vida-resist.txt'), label: 'anel', price: { amount: 1, currency: 'div' } },
        { text: ITEM('amuleto-feitico.txt'), label: 'amuleto', price: { amount: 40, currency: 'ex' } },
        { text: ITEM('besta-fisica.txt'), label: 'besta', price: { amount: 5, currency: 'ex' } },
      ],
      budget: { amount: 100, currency: 'ex' },
    })));
    assert.equal(d.ranking.length, 3);
    assert.ok(market.calls > 0);
    const anel = d.ranking.find((r) => r.label === 'anel');
    assert.equal(anel.price.in_target, 150);
    assert.equal(anel.within_budget, false);
    const firstNotViable = d.ranking.findIndex((r) => r.verdict === 'NOT_VIABLE');
    if (firstNotViable >= 0) assert.ok(d.ranking.slice(firstNotViable).every((r) => r.verdict === 'NOT_VIABLE'));
    assert.ok(d.pareto_front.items.length > 0);
    assert.match(d.verdict_note, /price check/);
  });

  let planId;
  await test('create/get/update_progression_plan: checkpoints from the engine, saved and regenerated', async () => {
    const d = ok(await timed('create_progression_plan', () => call('create_progression_plan', { build: ids.titan })));
    const plan = d.plan;
    planId = plan.id;
    assert.ok(plan.checkpoints.length >= 2);
    const levels = plan.checkpoints.map((c) => c.level_to);
    assert.deepEqual(levels, [...levels].sort((a, b) => a - b));
    assert.ok(plan.checkpoints.every((c) => c.provenance && c.gems.groups.length > 0));
    assert.ok(plan.key_nodes_worth.length > 0);
    assert.ok(fs.existsSync(path.join(dataDir, 'copilot', 'plans', `${plan.id}.json`)));
    const got = ok(await call('get_progression_plan', { build: ids.titan }));
    assert.equal(got.plan.id, plan.id);
    const upd = ok(await call('update_progression_plan', { plan: plan.id, checkpoints: [{ index: 1, done: true, notes: 'ok' }], checkpoint_levels: [12, 40, 70] }));
    assert.deepEqual(upd.plan.checkpoints.map((c) => c.level_to), [12, 40, 70, plan.checkpoints.at(-1).level_to]);
    assert.equal(upd.plan.checkpoints[0].done, true);
    assert.equal(upd.plan.revision, 2);
  });

  await test('export_build_planner: PoB2 exporter on a 0_5 tree gives game ids', async () => {
    const d = ok(await timed('export_build_planner', () => call('export_build_planner', { build: ids.storm, name: 'Teste Storm' })));
    assert.equal(d.tree.version, '0_5');
    assert.ok(d.tree.passives_in_file > 0);
    assert.equal(d.tree.passive_ids_equal_names, 0);
    const pids = passiveIds(d.content);
    assert.ok(pids.length > 0 && pids.every((id) => typeof id === 'string' && !/\s/.test(id)), pids.slice(0, 5).join(','));
    assert.equal(JSON.parse(d.content).name, 'Teste Storm');
    assert.match(d.file_name, /^Teste Storm \[0\.5\]\.build$/);
    assert.ok(d.summary.skills > 0);
  });

  await test('export_build_planner: a 0_3 tree has no ids; converting to 0_5 fixes it without touching the build', async () => {
    const before = await stats(ids.titan);
    const raw = ok(await call('export_build_planner', { build: ids.titan }));
    assert.equal(raw.tree.passives_in_file, 0);
    assert.ok(raw.warnings.some((w) => w.startsWith('TREE_WITHOUT_GAME_IDS')));
    // A gem this PoB2 version does not know (0.26.0 no longer has the Titan's "Lightning Penetration") must not stop
    // the export: it is left out, listed, and it is the same gem list_skills and validate_build point at.
    const unknown = ok(await call('list_skills', { build: ids.titan })).groups.flatMap((g) => g.gems.filter((x) => x.unrecognized).map((x) => `${g.index}:${x.gem_index}:${x.name}`));
    assert.deepEqual(raw.unrecognized_gems.map((g) => `${g.group}:${g.gem_index}:${g.name}`), unknown);
    assert.equal(raw.warnings.some((w) => w.startsWith('UNRECOGNIZED_GEMS_NOT_EXPORTED')), unknown.length > 0);
    assert.equal(ok(await call('validate_build', { build: ids.titan })).issues.filter((i) => i.code === 'UNRECOGNIZED_GEM').length, unknown.length);
    if (unknown.length) console.log(`    nota: este PoB2 não reconhece ${unknown.join(', ')} (gema da fixture que mudou nos dados do jogo)`);
    assert.ok(raw.summary.skills > 0, 'the other skills are in the file');
    const conv = ok(await timed('export_build_planner_convert', () => call('export_build_planner', { build: ids.titan, convert_tree: '0_5', plan: planId })));
    assert.equal(conv.tree.version, '0_5');
    assert.equal(conv.tree.converted.from, '0_3');
    assert.ok(conv.warnings.some((w) => w.startsWith('TREE_CONVERTED')));
    assert.ok(conv.tree.passives_in_file > 100);
    assert.ok(passiveIds(conv.content).every((id) => !/\s/.test(id)));
    assert.ok(conv.summary.passives_with_level_interval > 0, 'levels from the plan');
    assert.deepEqual(conv.sets, raw.sets, 'the temporary converted tree set is not listed as one of the build\'s sets');
    assert.equal(conv.selection.tree_set, raw.selection.tree_set);
    assert.deepEqual(await stats(ids.titan), before, 'the conversion lived only inside the export');
  });

  await test('export_build_planner to the latest tree: game ids, or the warning when PoB2 has names there (issue #2728)', async () => {
    // PoB2 0.25.0 shipped the 1_0 tree with node names as ids (issue #2728); 0.26.0 ships real ids. Either way the
    // warning must say what the file carries.
    const d = ok(await call('export_build_planner', { build: ids.storm, convert_tree: 'latest' }));
    assert.equal(d.tree.version, d.tree.latest);
    assert.ok(d.tree.passives_in_file > 0);
    const pids = passiveIds(d.content);
    const withSpaces = pids.filter((id) => /\s/.test(id)).length;
    const named = d.tree.passive_ids_equal_names > 0;
    assert.equal(d.warnings.some((w) => w.startsWith('PASSIVE_IDS_ARE_NAMES')), named);
    if (!named) assert.equal(withSpaces, 0, 'no warning means no display name went out as an id');
    const version = String((await copilot.engine.status()).pob?.version || '');
    if (version === '0.25.0') assert.ok(named, 'PoB2 0.25.0 has names in the 1_0 tree');
    if (version === '0.26.0') assert.ok(!named, 'PoB2 0.26.0 has game ids in the 1_0 tree');
    console.log(`    nota: PoB2 ${version}, árvore ${d.tree.version}: ${named ? `${d.tree.passive_ids_equal_names} ids iguais ao nome (issue #2728)` : 'ids de jogo'}`);
  });

  await test('save_build_planner_file: confirmation, conflict and overwrite with backup', async () => {
    const dir = path.join(TMP, 'BuildPlanner');
    fs.mkdirSync(dir);
    const exp = ok(await call('export_build_planner', { build: ids.storm, name: 'Teste Storm' }));
    const noConfirm = await call('save_build_planner_file', { content: exp.content, file_name: exp.file_name, directory: dir, confirm: false });
    assert.equal(noConfirm.code, CODES.INVALID_ARGS);
    const saved = ok(await call('save_build_planner_file', { content: exp.content, file_name: exp.file_name, directory: dir, confirm: true }));
    assert.deepEqual(JSON.parse(fs.readFileSync(saved.path, 'utf8')), JSON.parse(exp.content));
    const again = await call('save_build_planner_file', { content: exp.content, file_name: exp.file_name, directory: dir, confirm: true });
    assert.equal(again.code, CODES.CONFLICT);
    const over = ok(await call('save_build_planner_file', { content: exp.content, file_name: exp.file_name, directory: dir, confirm: true, overwrite: true }));
    assert.ok(over.backup_path && fs.existsSync(over.backup_path));
    assert.deepEqual(fs.readdirSync(dir), [exp.file_name]);
  });
} finally {
  await copilot.shutdown();
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(`tempos (ms): ${JSON.stringify(timings)}`);
console.log(`test:copilot-plan-engine: ${passed} ok, ${failed} falharam`);
process.exit(failed ? 1 : 0);
