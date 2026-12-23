// Copilot audit tools over the real PoB2 headless (D44): audit_gear and audit_passives on the fixtures. Checks that
// the numbers are the engine's (the same removal measured by the inherited bridge and by passives_eval gives the same
// result), that nothing is left changed in PoB2 or in the saved build, that a time limit gives a declared partial
// result, and the time each tool takes. Needs LODESTAR_POB_PATH (the PoB2 folder); skips with a warning without it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const POB = String(process.env.LODESTAR_POB_PATH || '').trim();
const { validatePobPath } = require('../main/src/pob/pob-discovery.cjs');

if (!POB || !validatePobPath(POB).valid) {
  console.warn(`AVISO: test:copilot-audit-engine pulado. Defina LODESTAR_POB_PATH com a pasta do Path of Building 2 (PoE2)${POB ? ` (inválida: ${validatePobPath(POB).message})` : ''}.`);
  process.exit(0);
}

const { createCopilot } = require('../main/src/copilot/index.cjs');
const { fixtureBuild } = await import('./copilot-fixture-build.mjs');
const C = require('../main/src/copilot/optimize/common.cjs');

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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-copilot-audit-engine-'));
const ok = (res) => {
  assert.ok(res.ok, `${res.code}: ${res.error} ${JSON.stringify(res.details || '')}`);
  return res.data;
};
const copilot = createCopilot({ dataDir: path.join(TMP, 'data'), pobPath: POB, knowledge: false, market: false, engineOptions: { discover: false } });
const call = (name, args = {}) => copilot.toolbox.call(name, args);
// Fresh PoB2 numbers (no snapshot cache): a measurement that left the build changed in PoB2 would show here.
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
const TARGET_MS = 20_000;
const close = (a, b, label) => assert.ok(Math.abs(a - b) <= Math.max(0.011, Math.abs(b) * 1e-4), `${label}: ${a} vs ${b}`);
const ids = {};
const before = {};
const kept = {};

try {
  await test('import_build: Deadeye (weapon set 2) and Titan (keystones, weapon-set passives)', async () => {
    for (const [key, file] of [['deadeye', 'ranger-deadeye'], ['titan', 'warrior-titan']]) {
      const d = ok(await call('import_build', { input: fixtureBuild(file, POB), activate: false }));
      ids[key] = d.build.id;
      before[key] = await stats(ids[key]);
    }
  });

  await test('audit_gear on the Deadeye: every equipped piece measured, the build left as it was', async () => {
    const d = ok(await timed('audit_gear_deadeye', () => call('audit_gear', { build: ids.deadeye })));
    kept.gear = d;
    assert.ok(timings.audit_gear_deadeye < TARGET_MS, `audit_gear took ${timings.audit_gear_deadeye} ms`);
    assert.equal(d.search.truncated, false);
    assert.equal(d.search.restored, true);
    assert.equal(d.summary.measured, d.summary.equipped);
    assert.ok(d.summary.equipped >= 15, `equipped ${d.summary.equipped}`);
    assert.deepEqual(await stats(ids.deadeye), before.deadeye);
    assert.equal(d.damage_metric.before, C.round(C.num(before.deadeye.metrics, d.damage_metric.field), 1));

    // The build fights with weapon set 2: its spear is in the swap slot, and without it the main skill stops.
    assert.equal(d.weapon_set.calculated, 2);
    const weapon = d.slots.find((s) => s.kind === 'weapon' && s.status === 'measured');
    assert.equal(weapon.slot, 'Weapon 1 Swap');
    assert.equal(weapon.weapon_set, 2);
    assert.equal(weapon.damage.pct, -100);
    assert.ok(weapon.causes.some((c) => c.code === 'MAIN_SKILL_STOPS'));
    assert.ok(weapon.causes.some((c) => c.code === 'SKILLS_LOST' && c.skills.length > 0));
    // Weapon and off-hand each have their own row.
    assert.ok(d.slots.some((s) => s.kind === 'offhand' && s.slot === 'Weapon 2 Swap' && s.status === 'measured'));

    // Flasks and charms of the fixture are not ticked as in use: not counted, no weight, not ranked.
    const uncounted = d.slots.filter((s) => s.kind === 'flask' || s.kind === 'charm');
    assert.ok(uncounted.length >= 3);
    for (const s of uncounted) {
      assert.equal(s.counted, false, s.slot);
      assert.equal(s.weight_pct, null, s.slot);
      assert.ok(s.notes.some((n) => n.code === 'NOT_IN_USE'), s.slot);
      assert.equal(d.upgrade_order.includes(s.slot), false, s.slot);
    }
    // A jewel some passives stay allocated through: they leave with it and the row says so.
    assert.ok(d.slots.some((s) => s.kind === 'jewel' && s.causes?.some((c) => c.code === 'PASSIVES_LOST' && c.count > 0)));
    // Side effects are named: at least one piece drops a resistance below the cap, one breaks a requirement.
    assert.ok(d.slots.some((s) => s.causes?.some((c) => c.code === 'RESIST_BELOW_CAP')));
    assert.ok(d.slots.some((s) => s.understated));

    // Upgrade order: the smallest loss first, among the counted pieces.
    const ranked = d.upgrade_order.map((slot) => d.slots.find((s) => s.slot === slot));
    assert.deepEqual(ranked.map((s) => s.rank), ranked.map((_, i) => i + 1));
    for (let i = 1; i < ranked.length; i++) assert.ok(ranked[i].weight_pct >= ranked[i - 1].weight_pct, `${ranked[i].slot} after ${ranked[i - 1].slot}`);
    assert.equal(ranked[ranked.length - 1].slot, 'Weapon 1 Swap');
  });

  await test('audit_gear numbers are the same the inherited bridge measures for one slot', async () => {
    for (const slot of ['Gloves', kept.gear.slots.find((s) => s.kind === 'jewel' && s.status === 'measured' && !s.causes.length).slot]) {
      const row = kept.gear.slots.find((s) => s.slot === slot);
      const out = await copilot.engine.bridge('evaluate_slot_cleared', { slot }, { build: ids.deadeye });
      const r = out.result || out;
      const damage = C.change(row.damage.field, r.baseline.metrics, r.cleared.metrics);
      const defense = C.defenseChange(r.baseline.metrics, r.cleared.metrics);
      close(row.damage.after, damage.after, `${slot} damage`);
      close(row.defense.after, defense.after, `${slot} defense`);
      assert.equal(row.damage.pct, damage.pct, slot);
    }
    assert.deepEqual(await stats(ids.deadeye), before.deadeye);
  });

  await test('audit_gear with a short time limit: a declared partial result, nothing estimated', async () => {
    const d = ok(await timed('audit_gear_1s', () => call('audit_gear', { build: ids.deadeye, time_limit_s: 1 })));
    assert.equal(d.search.truncated, true);
    assert.equal(d.search.stop_reason, 'TIME_LIMIT');
    const cut = d.slots.filter((s) => s.status === 'not_measured');
    assert.ok(cut.length > 0 && d.summary.measured > 0, `measured ${d.summary.measured}, cut ${cut.length}`);
    for (const s of cut) {
      assert.equal(s.reason, 'TIME_LIMIT');
      assert.equal(s.damage, undefined);
      assert.equal(s.weight_pct, undefined);
    }
    assert.ok(d.warnings.some((w) => w.startsWith('PARTIAL_RESULT')));
    assert.deepEqual(await stats(ids.deadeye), before.deadeye);
  });

  await test('audit_passives on the Deadeye: refundable units ranked by loss per point, the tree left as it was', async () => {
    const d = ok(await timed('audit_passives_deadeye', () => call('audit_passives', { build: ids.deadeye })));
    kept.passives = d;
    assert.ok(timings.audit_passives_deadeye < TARGET_MS, `audit_passives took ${timings.audit_passives_deadeye} ms`);
    assert.equal(d.search.truncated, false);
    assert.equal(d.search.restored, true);
    assert.deepEqual(await stats(ids.deadeye), before.deadeye);
    assert.ok(d.units.length >= 10, `ranked units ${d.units.length}`);
    assert.equal(d.points.used, d.points.regular_nodes);
    assert.ok(d.points.ascendancy_nodes > 0, 'ascendancy nodes are counted');
    assert.ok(d.points.connecting > 0 && d.points.in_units + d.points.connecting === d.points.regular_nodes);
    for (let i = 0; i < d.units.length; i++) {
      const u = d.units[i];
      assert.equal(u.rank, i + 1);
      assert.equal(u.group, 'ranked');
      assert.equal(u.points_refunded, u.nodes.length);
      assert.ok(['tip', 'branch'].includes(u.kind), u.kind);
      // No ascendancy, keystone or socket in the ranking.
      for (const n of u.nodes) assert.ok(['Normal', 'Notable'].includes(n.type), `${n.name} ${n.type}`);
      if (i) assert.ok(u.loss_per_point.score_pct >= d.units[i - 1].loss_per_point.score_pct, `rank ${i + 1}`);
      assert.equal(u.loss_per_point.damage_pct, C.round(-u.damage.pct / u.points_refunded, 3) + 0);
    }
    // The sockets of the build hold jewels: measured with the jewel, apart from the ranking.
    assert.ok(d.jewel_sockets.length >= 1);
    for (const u of d.jewel_sockets) assert.ok(u.jewel && u.jewel.name, 'socket with its jewel');
    for (const u of d.utility) assert.equal(u.nothing_measured, true);
  });

  await test('audit_passives numbers are the same passives_eval measures for one unit', async () => {
    const u = kept.passives.units.find((x) => x.kind === 'branch');
    const out = await copilot.engine.lua('passives_eval', { deallocate: [u.id], allocate: [] }, { build: ids.deadeye });
    const r = out.result;
    assert.equal(r.deallocated[0].also_removed.length + 1, u.points_refunded, 'PoB2 takes the whole unit out with its root');
    assert.equal(C.change(u.damage.field, r.before, r.after).pct, u.damage.pct);
    assert.equal(C.defenseChange(r.before, r.after).pct, u.defense.pct);
    assert.deepEqual(await stats(ids.deadeye), before.deadeye);
  });

  await test('audit_passives with refund: the complete trade is measured against the original build', async () => {
    const two = kept.passives.units.slice(0, 2);
    const d = ok(await timed('audit_passives_trade', () => call('audit_passives', { build: ids.deadeye, refund: two.map((u) => u.id), time_limit_s: 12 })));
    const t = d.trade;
    assert.equal(d.units, undefined);
    assert.equal(t.refunded.points, two.reduce((n, u) => n + u.points_refunded, 0));
    assert.deepEqual(t.refunded.nodes.map((n) => n.id).sort((a, b) => a - b), two.flatMap((u) => u.nodes.map((n) => n.id)).sort((a, b) => a - b));
    assert.ok(t.after_refund.damage.pct <= 0 || t.after_refund.defense.pct <= 0);
    assert.ok(t.reinvested.points_spent >= 1 && t.reinvested.points_spent <= t.refunded.points);
    assert.equal(t.reinvested.points_left, t.refunded.points - t.reinvested.points_spent);
    assert.equal(t.total.damage.before, C.round(C.num(before.deadeye.metrics, t.total.damage.field), 1));
    // The total is the last step's numbers against the original build.
    const last = t.reinvested.steps[t.reinvested.steps.length - 1];
    assert.equal(t.total.damage.after, last.damage.after);
    assert.ok(['BETTER', 'WORSE', 'MIXED', 'NEUTRAL', 'SAME_TREE'].includes(t.verdict));
    assert.match(t.search.note, /not a global optimum/);
    assert.deepEqual(await stats(ids.deadeye), before.deadeye);
  });

  await test('Titan: keystones and weapon-set passives apart, the other weapon set not measured, empty slots listed', async () => {
    const p = ok(await timed('audit_passives_titan', () => call('audit_passives', { build: ids.titan })));
    assert.ok(p.keystones.length >= 1);
    for (const u of p.keystones) assert.equal(u.nodes[u.nodes.length - 1].type, 'Keystone');
    assert.ok(p.points.keystones >= p.keystones.length);
    assert.ok(p.weapon_set_units.length >= 1);
    for (const u of p.weapon_set_units) assert.equal(u.weapon_set, p.weapon_set.calculated);
    const other = p.not_measured.filter((u) => u.reason === 'OTHER_WEAPON_SET');
    assert.ok(other.length >= 1);
    for (const u of other) assert.notEqual(u.weapon_set, p.weapon_set.calculated);
    assert.ok(p.points.weapon_set_nodes > 0);
    for (const u of p.units) assert.equal(u.weapon_set, undefined, 'weapon-set passives are not in the ranking');
    assert.ok(p.jewel_sockets.some((u) => u.jewel === null), 'an allocated socket with no jewel');

    const g = ok(await timed('audit_gear_titan', () => call('audit_gear', { build: ids.titan })));
    const offhand = g.slots.find((s) => s.slot === 'Weapon 2');
    assert.equal(offhand.status, 'empty');
    assert.ok(offhand.notes.some((n) => n.code === 'MAIN_HAND_TAKES_BOTH'));
    assert.equal(offhand.rank, undefined);
    const emptySocket = g.slots.find((s) => s.kind === 'jewel' && s.status === 'empty');
    assert.ok(emptySocket, 'an allocated jewel socket with nothing in it is listed as empty');
    assert.equal(emptySocket.rank, 1);
    assert.deepEqual(await stats(ids.titan), before.titan);
  });
} finally {
  await copilot.shutdown();
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(`tempos (ms): ${Object.entries(timings).map(([k, v]) => `${k} ${v}`).join(', ')}`);
console.log(`test:copilot-audit-engine: ${passed} ok, ${failed} falharam`);
process.exit(failed ? 1 : 0);
