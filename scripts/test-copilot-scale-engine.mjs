// scale_stats (D42) over the real PoB2 headless: the amounts are found by measuring and the last measurement confirms
// them, the gains agree with the lab's own "what if" of the same line, the search leaves the loaded build as it was
// (also after an error and after the time limit), a scenario is respected and the whole table fits the time budget.
// Needs LODESTAR_POB_PATH (the PoB2 folder); skips with a warning without it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const POB = String(process.env.LODESTAR_POB_PATH || '').trim();
const { validatePobPath } = require('../main/src/pob/pob-discovery.cjs');

if (!POB || !validatePobPath(POB).valid) {
  console.warn(`AVISO: test:copilot-scale-engine pulado. Defina LODESTAR_POB_PATH com a pasta do Path of Building 2 (PoE2)${POB ? ` (inválida: ${validatePobPath(POB).message})` : ''}.`);
  process.exit(0);
}

const { createCopilot } = require('../main/src/copilot/index.cjs');
const { fixtureBuild } = await import('./copilot-fixture-build.mjs');
const { DEFAULTS } = require('../main/src/copilot/optimize/scale.cjs');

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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-copilot-scale-engine-'));
const copilot = createCopilot({ dataDir: path.join(TMP, 'data'), pobPath: POB, engineOptions: { discover: false }, market: false, knowledge: false });
const call = async (name, args = {}) => {
  const res = await copilot.toolbox.call(name, args, { timeoutMs: 300_000 });
  assert.ok(res.ok, `${name}: ${res.code}: ${res.error} ${JSON.stringify(res.details || '')}`);
  return res.data;
};
// Fresh PoB2 numbers (no snapshot cache): a search that left the build changed would show here.
const fresh = async (build) => {
  const snap = await copilot.engine.snapshot(build, { fresh: true });
  return { revision: snap.revision.id, metrics: snap.raw };
};
// The lab's own "what if" of one line: the same PoB2, another path (a hypothetical revision in memory).
const whatIf = (build, lines, extra = {}) => call('apply_build_changes', { build, changes: [{ type: 'custom_modifiers', lines }], ...extra });
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
const ids = {};
const timings = {};
const TARGET = DEFAULTS.targetPct;
let deadeye;
let before;

// Every search of the table: the amount reported reaches the target and the largest amount that fell short does not.
function checkSearches(d, target) {
  let reached = 0;
  for (const s of d.stats.filter((x) => x.status === 'measured')) {
    for (const objective of ['damage', 'defense']) {
      const r = s[objective];
      if (!r) continue;
      const tag = `${s.id}/${objective}`;
      assert.ok(['reached', 'scales_little', 'no_effect', 'not_reached', 'unconfirmed'].includes(r.status), `${tag}: ${r.status}`);
      if (r.status === 'reached') {
        reached++;
        assert.ok(r.gain_pct >= target, `${tag}: ${r.amount} gives ${r.gain_pct}%`);
        assert.ok(r.not_enough.gain_pct < target, `${tag}: ${r.not_enough.amount} already gives ${r.not_enough.gain_pct}%`);
        assert.ok(r.not_enough.amount < r.amount, tag);
        // exact: one step between the amount and the one that fell short. A search the time limit (or the cap of
        // measurements) stopped reports the smallest amount it confirmed, and says so.
        if (r.exact) assert.equal(r.amount - r.not_enough.amount, 1, tag);
        else assert.ok(['TIME_LIMIT', 'MAX_PROBES'].includes(r.stop), `${tag}: ${r.stop}`);
        if (!d.search.truncated) assert.equal(r.exact, true, tag);
        assert.equal(r.line, s.template.replaceAll('{n}', String(r.amount)), tag);
      } else if (r.status === 'scales_little') {
        assert.ok(r.best.gain_pct < target, `${tag}: best ${r.best.gain_pct}%`);
        assert.equal(r.at_most.amount, r.max_amount, `${tag}: the search went up to the max amount`);
        assert.ok(r.best.amount <= r.at_most.amount, tag);
      }
    }
    assert.ok(s.per_unit.amount >= 1 && s.per_unit.line, s.id);
  }
  return reached;
}

try {
  await test('importa Deadeye e Stormweaver', async () => {
    for (const [key, file] of [['deadeye', 'ranger-deadeye'], ['storm', 'sorceress-stormweaver']]) {
      ids[key] = (await call('import_build', { input: fixtureBuild(file, POB), name: `Escala ${key}` })).build.id;
    }
    before = { deadeye: await fresh(ids.deadeye), storm: await fresh(ids.storm) };
  });

  await test('Deadeye: a tabela inteira dentro do tempo, cada quantidade confirmada pela última medição', async () => {
    const t0 = Date.now();
    deadeye = await call('scale_stats', { build: ids.deadeye });
    timings.deadeye_ms = Date.now() - t0;
    timings.deadeye_calculations = deadeye.search.calculations;
    assert.ok(timings.deadeye_ms < DEFAULTS.timeLimitS * 1000, `levou ${timings.deadeye_ms} ms`);
    assert.equal(deadeye.search.truncated, false);
    assert.equal(deadeye.counts.not_measured, 0);
    const unread = deadeye.stats.filter((s) => s.status === 'unsupported').map((s) => `${s.line} (${s.reason})`);
    assert.deepEqual(unread, [], 'toda linha da lista é lida por este PoB2');
    assert.equal(deadeye.counts.candidates, deadeye.stats.length + deadeye.no_effect.length);
    assert.ok(deadeye.damage.value > 0 && deadeye.defense.value > 0);
    assert.ok(deadeye.profile.flags.includes('attack') && deadeye.profile.flags.includes('projectile'), JSON.stringify(deadeye.profile));
    assert.ok(deadeye.profile.damage_types.length > 0);
    const got = deadeye.stats.map((s) => s.id);
    for (const id of ['damage', 'attack_speed', 'level_projectile', 'life']) assert.ok(got.includes(id), id);
    for (const id of ['cast_speed', 'spell_damage', 'minion_damage']) assert.ok(![...got, ...deadeye.no_effect.map((x) => x.id)].includes(id), `${id} não é candidato de uma build de ataque`);
    const unitGain = Object.fromEntries(deadeye.stats.filter((s) => s.per_unit).map((s) => [s.id, s.per_unit]));
    for (const [o, key] of [['damage', 'damage_pct'], ['defense', 'defense_pct']]) {
      const gains = deadeye.order[o].map((id) => unitGain[id][key]);
      assert.ok(gains.length > 3 && gains.every((g, i) => g > 0 && (i === 0 || g <= gains[i - 1])), `${o}: ${gains.join(' ')}`);
    }
    const reached = checkSearches(deadeye, TARGET);
    assert.ok(reached >= 10, `${reached} buscas chegaram à meta`);
    // Not a rule of three: for some stat the measured amount differs from unit x target / unit gain.
    const nonLinear = deadeye.stats.filter((s) => {
      const [r, u] = s.kind === 'defense' ? [s.defense, s.per_unit.defense_pct] : [s.damage, s.per_unit.damage_pct];
      return r?.status === 'reached' && u > 0 && Math.ceil((s.per_unit.amount * TARGET) / u) !== r.amount;
    });
    assert.ok(nonLinear.length > 0, 'ao menos um atributo não é linear');
    assert.ok(deadeye.assumptions?.enemy, 'a resposta diz contra qual inimigo foi medido');
    assert.match(deadeye.search.scope, /measured alone/);
  });

  await test('Deadeye: os ganhos batem com o "e se" do laboratório para a mesma linha', async () => {
    const by = Object.fromEntries(deadeye.stats.map((s) => [s.id, s]));
    const speed = by.attack_speed;
    const a = await whatIf(ids.deadeye, [speed.damage.line]);
    near(a.primary.pct, speed.damage.gain_pct, 0.02, speed.damage.line);
    const unit = await whatIf(ids.deadeye, [speed.per_unit.line]);
    near(unit.primary.pct, speed.per_unit.damage_pct, 0.02, speed.per_unit.line);
    const short = await whatIf(ids.deadeye, [speed.template.replaceAll('{n}', String(speed.damage.not_enough.amount))]);
    assert.ok(short.primary.pct < TARGET, `uma unidade a menos não chega: ${short.primary.pct}%`);
    const life = by.life;
    const b = await whatIf(ids.deadeye, [life.defense.line]);
    near(b.defense.pct, life.defense.gain_pct, 0.02, life.defense.line);
    near(b.primary.pct, life.defense.other_pct, 0.02, 'o outro objetivo da mesma quantidade');
  });

  await test('Deadeye: resistências à parte, com o que falta e o que fechar dá', async () => {
    const rows = deadeye.resistances.rows;
    assert.deepEqual(rows.map((r) => r.element), ['fire', 'cold', 'lightning', 'chaos']);
    const below = rows.filter((r) => r.status === 'below_cap');
    assert.ok(below.length > 0, 'a fixture tem resistência abaixo do teto');
    for (const r of rows) {
      if (r.status === 'at_cap') {
        assert.equal(r.missing, 0);
        assert.equal(r.closing, undefined, 'no teto não há o que medir');
        continue;
      }
      assert.equal(r.missing, r.cap - r.value, r.element);
      assert.equal(r.closing.status, 'measured', r.element);
      assert.equal(r.closing.resist_after, r.cap, `${r.element}: a linha medida fecha a diferença`);
      assert.ok(r.closing.defense.after >= r.closing.defense.before, r.element);
      assert.ok(r.closing.max_hit.after > r.closing.max_hit.before, r.element);
      const w = await whatIf(ids.deadeye, r.closing.lines);
      near(w.defense.pct, r.closing.defense.pct, 0.02, r.closing.lines[0]);
    }
    assert.ok(!deadeye.stats.some((s) => /resist/i.test(s.template) && !/Maximum|Penetrates/.test(s.template)), 'resistência não é linha da tabela');
  });

  await test('linha própria: a lida é medida, a não lida volta "não verificada"', async () => {
    const d = await call('scale_stats', { build: ids.deadeye, only_lines: true, lines: [{ line: '{n}% more Damage', unit: 5, max: 50 }, '{n}% increased Banana', '{n}% increased Attack Speed while riding a unicorn'] });
    assert.deepEqual(d.counts, { candidates: 3, measured: 1, no_effect: 0, not_verified: 2, not_measured: 0 });
    const [more, banana, unicorn] = d.stats;
    // "more" is not exactly proportional either (ailments, thresholds): the amount is whatever PoB2 measured.
    assert.equal(more.damage.status, 'reached');
    assert.ok(more.damage.amount >= 8 && more.damage.amount <= 10 && more.damage.gain_pct >= TARGET, JSON.stringify(more.damage));
    near((await whatIf(ids.deadeye, [more.damage.line])).primary.pct, more.damage.gain_pct, 0.02, more.damage.line);
    near((await whatIf(ids.deadeye, [more.per_unit.line])).primary.pct, more.per_unit.damage_pct, 0.02, more.per_unit.line);
    assert.equal(banana.status, 'unsupported');
    assert.ok(['NOT_RECOGNIZED', 'NOT_MODELLED'].includes(banana.reason), banana.reason);
    assert.equal(banana.per_unit, undefined, 'linha não lida não tem número');
    assert.deepEqual([unicorn.status, unicorn.reason], ['unsupported', 'PARTLY_RECOGNIZED']);
    assert.ok(d.warnings.some((w) => w.startsWith('MODIFIER_NOT_VERIFIED')));
    // 30 is the most this search tries: +50% is out of reach and the answer says how far it got.
    const far = (await call('scale_stats', { build: ids.deadeye, only_lines: true, objective: 'damage', target_pct: 50, lines: [{ line: '{n}% more Damage', unit: 5, max: 30 }] })).stats[0].damage;
    assert.deepEqual([far.status, far.best.amount, far.max_amount, far.at_most.amount, far.capped, far.stop], ['scales_little', 30, 30, 30, false, 'MAX_AMOUNT']);
    assert.ok(far.best.gain_pct > 25 && far.best.gain_pct < 50, `${far.best.gain_pct}%`);
    near((await whatIf(ids.deadeye, ['30% more Damage'])).primary.pct, far.best.gain_pct, 0.02, 'o melhor ganho medido');
  });

  await test('cenário: medido contra o inimigo pedido, e a configuração salva não muda', async () => {
    const boss = await call('scale_stats', { build: ids.deadeye, scenario: 'pinnacle', objective: 'damage', only_lines: true, lines: ['{n}% increased Attack Speed'] });
    assert.equal(boss.scenario.name, 'pinnacle');
    const lab = await whatIf(ids.deadeye, ['1% increased Attack Speed'], { scenario: 'pinnacle' });
    near(boss.damage.value, lab.before.primary_dps.value, 0.11, 'a base é a build no cenário');
    assert.notEqual(boss.damage.value, deadeye.damage.value, 'o chefe muda o dano de base');
    assert.notDeepEqual(boss.assumptions.enemy, deadeye.assumptions.enemy);
    const row = boss.stats[0];
    assert.equal(row.damage.status, 'reached');
    const w = await whatIf(ids.deadeye, [row.damage.line], { scenario: 'pinnacle' });
    near(w.primary.pct, row.damage.gain_pct, 0.02, `${row.damage.line} no pináculo`);
    const hyp = await call('scale_stats', { build: ids.deadeye, scenario: { enemy: 'map', custom_modifiers: ['20% more Damage', 'Banana for everyone'] }, objective: 'damage', only_lines: true, lines: ['{n}% increased Attack Speed'] });
    assert.equal(hyp.scenario.hypothetical, true);
    assert.ok(hyp.warnings.some((x) => x.startsWith('HYPOTHETICAL')));
    assert.ok(hyp.warnings.some((x) => x.startsWith('SCENARIO_LINE_NOT_VERIFIED')));
    near(hyp.damage.value, (await whatIf(ids.deadeye, ['20% more Damage'])).primary.after, 0.11, 'a linha lida do cenário entra na base');
    assert.deepEqual(await fresh(ids.deadeye), before.deadeye, 'nada foi gravado: mesma revisão e mesmos números');
  });

  await test('limite de tempo e erro no meio da busca: resultado parcial declarado e a build volta ao que era', async () => {
    const where = { build: ids.deadeye };
    const base = (await copilot.engine.lua('scale_search', { metric: deadeye.damage.field, candidates: [] }, where)).result;
    assert.equal(base.restored, true);
    // No time at all: nothing is measured and everything is marked.
    const cut = (await copilot.engine.lua('scale_search', { metric: deadeye.damage.field, time_limit_ms: 0, candidates: [{ id: 'a', line: '{n}% more Damage', unit: 10, max: 50 }], fixed: [{ id: 'f', lines: ['+10% to Chaos Resistance'] }] }, where)).result;
    assert.equal(cut.truncated, true);
    assert.deepEqual([cut.rows[0].status, cut.rows[0].reason, cut.fixed[0].status], ['skipped', 'TIME_LIMIT', 'skipped']);
    assert.equal(cut.restored, true);
    // An error after a probe line was measured: the probe is taken out anyway.
    await assert.rejects(copilot.engine.lua('scale_search', { metric: deadeye.damage.field, candidates: [{ id: 'a', line: '{n}% more Damage', unit: 50, max: 50 }, 5] }, where));
    const again = (await copilot.engine.lua('scale_search', { metric: deadeye.damage.field, candidates: [] }, where)).result;
    assert.equal(again.base[deadeye.damage.field], base.base[deadeye.damage.field], 'a mesma sessão do PoB2 dá o mesmo dano depois do erro');
    assert.equal(again.base.TotalEHP, base.base.TotalEHP);
    // Through the tool, a tight budget: whatever it measured is declared.
    const tight = await call('scale_stats', { build: ids.deadeye, time_limit_s: 1 });
    assert.equal(tight.search.time_limit_ms, 1000);
    if (tight.search.truncated) {
      assert.ok(tight.warnings.some((w) => w.startsWith('PARTIAL_RESULT')));
      assert.ok(tight.counts.not_measured > 0 || tight.stats.some((s) => [s.damage?.status, s.defense?.status].includes('not_reached')));
    } else {
      assert.equal(tight.counts.not_measured, 0);
    }
    checkSearches(tight, TARGET);
    assert.deepEqual(await fresh(ids.deadeye), before.deadeye);
  });

  await test('Stormweaver: build de magia, outra lista, e nada muda na build', async () => {
    const t0 = Date.now();
    const d = await call('scale_stats', { build: ids.storm });
    timings.stormweaver_ms = Date.now() - t0;
    timings.stormweaver_calculations = d.search.calculations;
    assert.ok(timings.stormweaver_ms < DEFAULTS.timeLimitS * 1000, `levou ${timings.stormweaver_ms} ms`);
    assert.ok(d.profile.flags.includes('spell'), JSON.stringify(d.profile));
    const all = [...d.stats.map((s) => s.id), ...d.no_effect.map((x) => x.id)];
    for (const id of ['cast_speed', 'spell_damage', 'level_spell']) assert.ok(all.includes(id), id);
    for (const id of ['attack_speed', 'attack_damage', 'accuracy', 'added_fire']) assert.ok(!all.includes(id), id);
    assert.equal(d.counts.not_verified, 0);
    assert.ok(checkSearches(d, TARGET) >= 5);
    const cast = d.stats.find((s) => s.id === 'cast_speed');
    if (cast?.damage?.status === 'reached') near((await whatIf(ids.storm, [cast.damage.line])).primary.pct, cast.damage.gain_pct, 0.02, cast.damage.line);
    const elemental = d.resistances.rows.filter((r) => r.element !== 'chaos' && r.status === 'below_cap');
    if (elemental.length >= 2) {
      assert.equal(d.resistances.all_elemental.status, 'measured');
      assert.equal(d.resistances.all_elemental.lines.length, elemental.length);
      near((await whatIf(ids.storm, d.resistances.all_elemental.lines)).defense.pct, d.resistances.all_elemental.defense.pct, 0.02, 'todas as elementais juntas');
    }
    assert.deepEqual(await fresh(ids.storm), before.storm, 'nada foi gravado: mesma revisão e mesmos números');
    assert.equal((await call('list_builds')).builds.length, 2);
  });
} finally {
  await copilot.shutdown();
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(`tempos: ${JSON.stringify(timings)}`);
console.log(`test:copilot-scale-engine: ${passed} ok, ${failed} falharam`);
process.exit(failed ? 1 : 0);
