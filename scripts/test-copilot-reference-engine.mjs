// rank_reference_changes (D43) over the real PoB2 headless. The reference is the Deadeye fixture; the character is the
// same build with differences made through the lab (two notables and the passives that hang from them given back, a
// support gem out, the gloves off, a lower level and one passive the reference does not have). Checks that every
// difference comes back as a row, that a row measured in the shared session gives the same numbers as the same changes
// measured alone by apply_build_changes, that nothing is saved, and the time of a typical call. A second case puts a
// reference of another class: passives are not compared and it says why. Needs LODESTAR_POB_PATH; skips without it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const POB = String(process.env.LODESTAR_POB_PATH || '').trim();
const { validatePobPath } = require('../main/src/pob/pob-discovery.cjs');

if (!POB || !validatePobPath(POB).valid) {
  console.warn(`AVISO: test:copilot-reference-engine pulado. Defina LODESTAR_POB_PATH com a pasta do Path of Building 2 (PoE2)${POB ? ` (inválida: ${validatePobPath(POB).message})` : ''}.`);
  process.exit(0);
}

const { createCopilot } = require('../main/src/copilot/index.cjs');
const { fixtureBuild } = await import('./copilot-fixture-build.mjs');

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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-copilot-reference-engine-'));
const copilot = createCopilot({ dataDir: path.join(TMP, 'data'), pobPath: POB, knowledge: false, market: false, engineOptions: { discover: false } });
const call = (name, args = {}) => copilot.toolbox.call(name, args);
const ok = (res) => {
  assert.ok(res.ok, `${res.code}: ${res.error} ${JSON.stringify(res.details || '')}`);
  return res.data;
};
const ids = (rows) => rows.map((r) => r.id);
const all = (d) => [...d.ranking, ...d.blocked, ...d.worse, ...d.neutral];
const timings = {};

// Two notables of the fixture's tree: Heartstopping (two more notables hang from it) and Precise Point.
const HEARTSTOPPING = 38537;
const PRECISE_POINT = 13895;
const XML = fixtureBuild('ranger-deadeye', POB);
const REF_NODES = new Set(/<Spec\b[^>]*\bnodes="([^"]*)"/.exec(XML)[1].split(',').map(Number));
const state = {};

try {
  await test('setup: the reference and a character made different through the lab', async () => {
    state.reference = ok(await call('import_build', { input: XML, name: 'Guia', role: 'reference' })).build.id;
    state.character = ok(await call('import_build', { input: XML, name: 'Personagem', role: 'character' })).build.id;
    const groups = ok(await call('list_skills', { build: state.character })).groups;
    const spear = groups.find((g) => g.gems[0]?.name === 'Lightning Spear');
    assert.ok(spear && spear.gems.length > 2, 'the Lightning Spear group has supports');
    state.spear = spear.index;
    state.removedGem = spear.gems[1].name;
    let rev = ok(
      await call('apply_build_changes', {
        build: state.character,
        save: true,
        branch: 'personagem',
        changes: [
          { type: 'deallocate_passive', node: HEARTSTOPPING },
          { type: 'deallocate_passive', node: PRECISE_POINT },
          { type: 'remove_gem', group: spear.index, gem_index: 2 },
          { type: 'unequip_item', slot: 'Gloves' },
          { type: 'set_level', level: 85 },
        ],
      }),
    ).revision.id;
    // One passive the reference does not have: what a block gives back when the points are short.
    const sug = ok(await call('suggest_passives', { build: state.character, revision: rev, objective: 'damage', points: 2, time_limit_s: 20 }));
    const extra = [...(sug.alternatives_first_step || []), ...(sug.steps || [])].find((x) => x?.target && !REF_NODES.has(Number(x.target.id)) && (x.cost ?? x.path?.length) === 1);
    assert.ok(extra, 'a one-point passive outside the reference');
    state.extra = { id: Number(extra.target.id), name: extra.target.name };
    rev = ok(await call('apply_build_changes', { build: state.character, revision: rev, save: true, branch: 'personagem', changes: [{ type: 'allocate_passive', node: state.extra.id }] })).revision.id;
    state.revision = rev;
    state.revisions = Object.fromEntries(ok(await call('list_builds')).builds.map((b) => [b.id, b.revision_count]));
  });

  await test('every difference is a row, measured alone, in about the time of a typical call', async () => {
    const t0 = Date.now();
    const d = ok(await call('rank_reference_changes', { character_revision: state.revision, objective: 'damage' }));
    timings.damage = Date.now() - t0;
    state.damage = d;
    assert.equal(d.gains_additive, false);
    assert.deepEqual([d.character.id, d.reference.id, d.character.level], [state.character, state.reference, 85]);
    assert.equal(d.search.partial, false);
    assert.equal(d.search.restore_checks, d.search.candidates_evaluated, 'the build was checked after each change');
    assert.ok(!d.warnings.some((w) => w.startsWith('SESSION_RESTORE_FALLBACK')), d.warnings.join(' | '));
    assert.ok(timings.damage < 30_000, `took ${timings.damage} ms`);
    // The gloves, the support gem and the passive blocks (one per notable, with the path the reference takes).
    const rows = all(d);
    const got = new Set(ids(rows));
    assert.ok(got.has('item:Gloves'), ids(rows).join(','));
    const gem = rows.find((r) => r.kind === 'gem' && r.group === state.spear);
    assert.ok(gem && gem.gem === state.removedGem, JSON.stringify(gem));
    assert.ok(got.has(`passive:${HEARTSTOPPING}`) && got.has(`passive:${PRECISE_POINT}`), ids(rows).join(','));
    // The gloves are worth more than any other one change here.
    assert.equal(d.ranking[0].id, 'item:Gloves');
    assert.ok(d.ranking[0].damage.pct > 10 && d.ranking[0].defense.pct > 0);
    assert.deepEqual(d.not_measured, []);
  });

  await test('passive blocks: cost, points of the level, and what is given back when they are short', async () => {
    const d = state.damage;
    // PoB2's estimate at level 85 is below what the tree spends: every block has to give points back.
    assert.ok(d.points.available === 0 && d.points.over > 0, JSON.stringify(d.points));
    const near = all(d).find((r) => r.id === `passive:${HEARTSTOPPING}`);
    assert.deepEqual([near.kind, near.node_kind, near.cost, near.route], ['passive', 'notable', 1, 'reference']);
    assert.deepEqual(near.refunds.map((n) => n.id), [state.extra.id], 'the passive the reference does not have goes back');
    assert.deepEqual(near.changes, [{ type: 'deallocate_passive', node: state.extra.id }, { type: 'allocate_passive', node: HEARTSTOPPING }]);
    assert.equal(near.usable.ok, true);
    // Precise Point is in the radius of an effect that lets PoB2 allocate it unconnected: one point, PoB2's own path.
    const leap = all(d).find((r) => r.id === `passive:${PRECISE_POINT}`);
    assert.deepEqual([leap.cost, leap.route, leap.usable.ok], [1, 'shortest', true]);
    // A block longer than what can be given back is measured all the same, and is blocked with the points missing.
    const far = d.blocked.find((r) => r.kind === 'passive' && r.cost > 1);
    assert.ok(far, ids(d.blocked).join(','));
    assert.ok(far.usable.points_missing === far.cost - far.refunds.length, JSON.stringify(far.usable));
    assert.ok(far.path.length === far.cost && far.path.at(-1).id === far.target.id);
  });

  await test("a row's numbers are the same changes measured alone by apply_build_changes", async () => {
    const d = state.damage;
    const rows = [d.ranking.find((r) => r.kind === 'item'), all(d).find((r) => r.id === `passive:${PRECISE_POINT}`), all(d).find((r) => r.kind === 'gem')];
    for (const row of rows) {
      const res = ok(await call('apply_build_changes', { build: state.character, revision: state.revision, changes: row.changes }));
      assert.equal(res.primary.field, row.damage.field);
      assert.equal(res.applied, row.changes.length, row.id);
      for (const [x, y] of [[res.primary.after, row.damage.after], [res.defense.after, row.defense.after]]) {
        assert.ok(Math.abs(x - y) <= Math.max(0.5, Math.abs(y) * 1e-6), `${row.id}: ${x} vs ${y}`);
      }
    }
  });

  await test('the objective reorders the same measurements', async () => {
    const t0 = Date.now();
    const d = ok(await call('rank_reference_changes', { character_revision: state.revision, objective: 'defense' }));
    timings.defense = Date.now() - t0;
    const before = new Map(all(state.damage).map((r) => [r.id, r]));
    for (const r of all(d)) {
      assert.equal(r.score_pct, r.defense.pct);
      assert.equal(r.damage.after, before.get(r.id).damage.after, r.id);
    }
  });

  await test('nothing is saved and the character comes back with the same numbers', async () => {
    const now = Object.fromEntries(ok(await call('list_builds')).builds.map((b) => [b.id, b.revision_count]));
    assert.deepEqual(now, state.revisions);
    const fresh = await copilot.engine.snapshot(state.character, { revision: state.revision, fresh: true });
    assert.ok(Math.abs(fresh.raw[state.damage.damage_metric.field] - state.damage.ranking[0].damage.before) <= 0.5);
  });

  await test('a reference of another class: items and gems are measured, passives are not compared', async () => {
    const other = ok(await call('import_build', { input: fixtureBuild('sorceress-stormweaver', POB), name: 'Outra classe' })).build.id;
    const t0 = Date.now();
    const d = ok(await call('rank_reference_changes', { character_revision: state.revision, reference: other, time_limit_s: 30 }));
    timings.other_class = Date.now() - t0;
    assert.equal(d.not_measured.find((r) => r.id === 'passives')?.reason, 'DIFFERENT_CLASS');
    assert.ok(d.warnings.some((w) => w.startsWith('DIFFERENT_CLASS')));
    assert.ok(d.warnings.some((w) => w.startsWith('DIFFERENT_MAIN_SKILL')));
    assert.ok(all(d).some((r) => r.kind === 'item') || d.not_measured.some((r) => r.kind === 'item'));
    assert.ok(!all(d).some((r) => r.kind === 'passive'));
  });
} finally {
  await copilot.shutdown();
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(`tempos (ms): ${JSON.stringify(timings)}`);
console.log(`test:copilot-reference-engine: ${passed} ok, ${failed} falharam`);
process.exit(failed ? 1 : 0);
