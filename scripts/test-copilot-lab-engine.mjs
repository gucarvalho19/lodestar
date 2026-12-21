// Build Lab over the real PoB2 headless: what-if changes, branches, an experiment campaign with a refinement round,
// promotion of a candidate, diff and merge. Needs LODESTAR_POB_PATH (the PoB2 folder); skips with a warning without it.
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
  console.warn(`AVISO: test:copilot-lab-engine pulado. Defina LODESTAR_POB_PATH com a pasta do Path of Building 2 (PoE2)${POB ? ` (inválida: ${validatePobPath(POB).message})` : ''}.`);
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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-copilot-lab-'));
const FIX = path.join(ROOT, 'scripts', 'fixtures', 'copilot');
// Jev over a network that does not exist: off until the last test turns it on.
let jevOn = false;
const jevCalls = [];
const jevFetch = async (url, init) => {
  const body = JSON.parse(init.body);
  jevCalls.push({ url, body });
  const risky = /100/.test(body.state.candidate.title);
  return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ model: 'jev-fake', answers: { goal_fit: { type: 'score', score: risky ? 1 : 3, confidence: 0.9 }, upkeep_risk: { type: 'noul', noul: risky ? 0.9 : 0.05 }, mechanism_explains: { type: 'noul', noul: 0.8 } }, usage: { input_tokens: 300 } }) };
};
const copilot = createCopilot({ dataDir: path.join(TMP, 'data'), pobPath: POB, engineOptions: { discover: false }, market: false, knowledge: false, fetchImpl: jevFetch, jev: { enabled: () => jevOn, getKey: () => 'chave-de-teste' } });
const call = async (name, args) => {
  const res = await copilot.toolbox.call(name, args, { timeoutMs: 300_000 });
  assert.ok(res.ok, `${name}: ${res.code}: ${res.error} ${JSON.stringify(res.details || '')}`);
  return res.data;
};
const fail = async (name, args) => {
  const res = await copilot.toolbox.call(name, args, { timeoutMs: 300_000 });
  assert.equal(res.ok, false, `${name} should have failed`);
  return res;
};

const dps = (s) => Math.round(s.stats.offense.primary.value * 10) / 10;
let build;
let baseline;
let passiveA; // { id, name } of a passive suggestion
let passiveB;
let supportIdea; // { group, gem }
let exp1;
let promoted;

await test('importa a build e mede a base', async () => {
  const xml = fixtureBuild('ranger-deadeye', POB);
  const out = await call('import_build', { input: xml, name: 'Lab Deadeye' });
  build = out.build.id;
  baseline = await call('calc_stats', {});
  assert.ok(dps(baseline) > 0);
  const graph = await call('list_build_branches', {});
  assert.equal(graph.current_branch, 'main');
  assert.deepEqual(graph.branches.map((b) => b.name), ['main']);
  assert.equal(graph.revisions.length, 1);
});

await test('acha ideias reais para testar (passivas e suporte) com as buscas do motor', async () => {
  const p = await call('suggest_passives', { points: 6, objective: 'damage', time_limit_s: 30 });
  const steps = (p.steps || []).filter((s) => s.target?.id);
  assert.ok(steps.length >= 1, 'suggest_passives devolveu passos');
  passiveA = steps[0].target;
  passiveB = (p.alternatives || []).map((a) => a.target).find((t) => t?.id && t.id !== passiveA.id) || steps[1]?.target || null;
  const s = await call('optimize_supports', { objective: 'damage', time_limit_s: 30 });
  const top = (s.ranking || [])[0];
  if (top) supportIdea = { group: s.group?.index ?? s.group, gem: top.name || top.support, replaces: top.replaces_index ?? null };
});

await test('apply_build_changes sem salvar: mede e não grava nada', async () => {
  const out = await call('apply_build_changes', { changes: [{ type: 'allocate_passive', node: passiveA.id }] });
  assert.equal(out.saved, false);
  assert.equal(out.applied, 1);
  assert.equal(out.evidence, 'simulated');
  assert.ok(out.primary.before > 0 && out.primary.after > 0);
  assert.equal(out.before.primary_dps.value, dps(baseline), 'a base do what-if é a mesma do calc_stats');
  const graph = await call('list_build_branches', {});
  assert.equal(graph.revisions.length, 1, 'nenhuma revisão nova');
  // The engine reloads the build from the file afterwards: the baseline is untouched.
  const again = await call('calc_stats', {});
  assert.equal(dps(again), dps(baseline));
});

await test('mudança que não resolve é recusada ao salvar e vira aviso no what-if', async () => {
  const res = await fail('apply_build_changes', { changes: [{ type: 'allocate_passive', node: 'Passiva Que Não Existe' }], save: true, branch: 'x' });
  assert.equal(res.code, 'INVALID_ARGS');
  const graph = await call('list_build_branches', {});
  assert.equal(graph.revisions.length, 1);
});

await test('com save é tudo ou nada: uma mudança que o PoB2 não aplica impede a gravação e a resposta diz qual e por quê', async () => {
  const before = await call('list_build_branches', {});
  const group = (await call('list_skills', {})).groups.find((g) => g.main).index;
  const changes = [{ type: 'set_level', level: 95 }, { type: 'set_gem', group, gem: 'Gema Que Nao Existe' }];
  const res = await fail('apply_build_changes', { changes, save: true, branch: 'parcial' });
  assert.equal(res.code, 'CONFLICT');
  assert.equal(res.details.reason, 'changes-not-applied');
  assert.deepEqual(res.details.failed.map((f) => [f.index, f.type, f.status, f.reason]), [[2, 'set_gem', 'failed', 'GEM_NOT_FOUND']]);
  assert.deepEqual(res.details.would_apply.map((w) => [w.index, w.type, w.text]), [[1, 'set_level', 'level 95']]);
  assert.deepEqual(res.details.already_as_asked, []);
  assert.match(res.error, /#2 .*\(GEM_NOT_FOUND\)/);
  const after = await call('list_build_branches', {});
  assert.equal(after.revisions.length, before.revisions.length, 'nenhuma revisão gravada');
  assert.deepEqual(after.branches.map((b) => b.name), before.branches.map((b) => b.name), 'nem a branch nova');
  // On an existing branch (main, the current one) too.
  const onMain = await fail('apply_build_changes', { changes, save: true, branch: 'main' });
  assert.equal(onMain.details.reason, 'changes-not-applied');
  assert.equal((await call('list_build_branches', {})).revisions.length, before.revisions.length);
  // A change that does not resolve counts the same way, by its number in the list; PoB2 still says which others would apply.
  const mixed = [{ type: 'allocate_passive', node: 'Passiva Que Não Existe' }, ...changes];
  const unres = await fail('apply_build_changes', { changes: mixed, save: true, branch: 'parcial' });
  assert.equal(unres.code, 'INVALID_ARGS');
  assert.equal(unres.details.reason, 'changes-not-applied');
  assert.deepEqual(unres.details.failed.map((f) => [f.index, f.status, f.reason]), [[1, 'unresolved', 'NODE_NOT_FOUND'], [3, 'failed', 'GEM_NOT_FOUND']]);
  assert.deepEqual(unres.details.would_apply.map((w) => w.index), [2]);
  // Without save: measured, and the response says what is not in the numbers, by the change's number in the list.
  const what = await call('apply_build_changes', { changes: mixed });
  assert.equal(what.saved, false);
  assert.equal(what.applied, 1);
  assert.deepEqual(what.changes.map((c) => [c.index, c.status]), [[2, 'applied'], [3, 'failed']]);
  assert.deepEqual(what.not_applied.map((f) => [f.index, f.reason]), [[1, 'NODE_NOT_FOUND'], [3, 'GEM_NOT_FOUND']]);
  assert.ok(what.warnings.some((w) => w.startsWith('CHANGE_FAILED: #3 ')), JSON.stringify(what.warnings));
  assert.ok(what.warnings.some((w) => w.startsWith('CHANGES_NOT_IN_NUMBERS: #1, #3 of 3 ')), JSON.stringify(what.warnings));
  const done = await call('apply_build_changes', { changes: [changes[0]] });
  assert.deepEqual(done.not_applied, [], 'tudo aplicado: nada fora dos números');
  assert.equal((await call('list_build_branches', {})).revisions.length, before.revisions.length);
});

await test('apply_build_changes com save em branch nova: revisão nova, original intacta, números conferidos do arquivo', async () => {
  const out = await call('apply_build_changes', {
    changes: [{ type: 'allocate_passive', node: passiveA.id }],
    save: true,
    branch: 'ideia-passiva',
    label: `aloca ${passiveA.name}`,
    hypothesis: { title: 'Mais dano por passiva', rationale: 'sugestão da busca gulosa do motor', exotic: false },
  });
  assert.equal(out.saved, true);
  assert.equal(out.revision.branch, 'ideia-passiva');
  assert.equal(out.branch_created, 'ideia-passiva');
  assert.equal(out.revision.parent, 'r1');
  assert.ok(out.verified.primary_dps.value > 0);
  assert.ok(!out.warnings.some((w) => w.startsWith('VERIFY_DRIFT')), `sem diferença entre o medido e o arquivo salvo: ${out.warnings.join(' | ')}`);
  const graph = await call('list_build_branches', {});
  assert.equal(graph.current_branch, 'main', 'a branch corrente não muda');
  assert.equal(graph.current_revision, 'r1');
  assert.equal(graph.revisions.length, 2);
  const rev = graph.revisions.find((r) => r.id === out.revision.id);
  assert.deepEqual(rev.parents, ['r1']);
  assert.equal(rev.changes, 1);
  // The saved file does not carry the lab's enemy preset: the build's own Configuration is the same as the original's.
  const a = copilot.engine.xmlFacts(build, { revision: 'r1' }).config;
  const b = copilot.engine.xmlFacts(build, { revision: out.revision.id }).config;
  for (const k of ['enemyIsBoss', 'enemyLevel', 'enemyFireResist', 'enemyColdResist', 'enemyLightningResist', 'enemyChaosResist']) assert.equal(b[k], a[k], `config ${k} igual à original`);
  // main still computes the original numbers.
  const main = await call('calc_stats', {});
  assert.equal(dps(main), dps(baseline));
});

await test('run_experiment: candidatos isolados, inválido fica registrado, Pareto e finalistas', async () => {
  const candidates = [
    { title: `Passiva ${passiveA.name}`, hypothesis: { rationale: 'melhor passo da busca gulosa', mechanics: ['passives'], success_condition: 'dano sobe' }, changes: [{ type: 'allocate_passive', node: passiveA.id }] },
    { title: 'Passiva inexistente', hypothesis: { rationale: 'controle: precisa falhar', exotic: true }, changes: [{ type: 'allocate_passive', node: 'Nó Que Não Existe' }] },
    { title: 'Nível 100', hypothesis: { rationale: 'controle: mudança de nível', exotic: true }, changes: [{ type: 'set_level', level: 100 }] },
  ];
  if (passiveB) candidates.push({ title: `Passiva ${passiveB.name}`, changes: [{ type: 'allocate_passive', node: passiveB.id }] });
  if (supportIdea?.gem && Number.isInteger(supportIdea.group)) {
    candidates.push({ title: `Suporte ${supportIdea.gem}`, hypothesis: { rationale: 'melhor suporte do optimize_supports', mechanics: ['supports'] }, changes: [{ type: 'set_gem', group: supportIdea.group, gem: supportIdea.gem }] });
  }
  exp1 = await call('run_experiment', { title: 'Mais dano sem perder defesa', goal: 'subir o dano', objective: 'damage', constraints: { min_defense_change_pct: -10 }, candidates, wait_s: 100 });
  assert.equal(exp1.status, 'done', JSON.stringify(exp1));
  assert.equal(exp1.candidates.length, candidates.length);
  assert.equal(exp1.base.revision, 'r1');
  const byTitle = (t) => exp1.candidates.find((c) => c.title === t);
  assert.equal(byTitle('Passiva inexistente').status, 'invalid');
  assert.ok(byTitle('Passiva inexistente').reasons.length);
  const first = exp1.candidates[0];
  assert.equal(first.status, 'simulated');
  assert.equal(first.evidence, 'simulated');
  assert.ok(Number.isFinite(first.damage_change_pct));
  assert.ok(exp1.finalists.length >= 1, 'tem finalista');
  for (const id of exp1.finalists) {
    const c = exp1.candidates.find((x) => x.id === id);
    assert.ok(c.feasible && c.metrics && c.changes.length);
  }
  assert.equal(exp1.view.type, 'experiment');
  // Nothing was written to the build by the campaign.
  const graph = await call('list_build_branches', {});
  assert.equal(graph.revisions.length, 2);
  console.log('   candidatos:', exp1.candidates.map((c) => `${c.id} ${c.status}${c.status === 'simulated' ? ` dano ${c.damage_change_pct}% def ${c.defense_change_pct}%${c.finalist ? ' *' : ''}` : ''}`).join(' | '));
});

await test('get_experiment: lista, detalhe de um candidato e leitura do disco', async () => {
  const list = await call('get_experiment', { list: true });
  assert.equal(list.count, 1);
  assert.equal(list.experiments[0].id, exp1.experiment);
  const one = await call('get_experiment', { experiment: exp1.experiment, candidate: 'c1' });
  assert.ok(one.candidate.deltas.length > 0);
  assert.equal(one.candidate.ops, undefined);
  const full = copilot.services.lab.getExperiment(exp1.experiment);
  assert.equal(full.schema, 1);
  assert.ok(full.baseline.primary_dps.value === dps(baseline));
});

await test('promote_experiment_candidate: vira revisão numa branch nova, com os números conferidos', async () => {
  const best = exp1.finalists[0];
  promoted = await call('promote_experiment_candidate', { experiment: exp1.experiment, candidate: best, branch: 'finalista' });
  assert.equal(promoted.branch, 'finalista');
  assert.equal(promoted.branch_created, true);
  assert.equal(promoted.revision.parent, 'r1');
  assert.deepEqual(promoted.warnings, []);
  assert.equal(promoted.verified.primary_dps.value, promoted.expected.primary_dps.value, 'o arquivo salvo dá o mesmo dano que a simulação do candidato');
  const res = await fail('promote_experiment_candidate', { experiment: exp1.experiment, candidate: exp1.candidates.find((c) => c.status === 'invalid').id });
  assert.equal(res.code, 'CONFLICT');
});

await test('rodada de refinamento a partir da branch do finalista', async () => {
  const candidates = [{ title: 'Finalista + nível 100', changes: [{ type: 'set_level', level: 100 }] }];
  if (passiveB) candidates.push({ title: `Finalista + ${passiveB.name}`, changes: [{ type: 'allocate_passive', node: passiveB.id }] });
  const exp2 = await call('run_experiment', { branch: 'finalista', parent_experiment: exp1.experiment, objective: 'balanced', candidates, wait_s: 100 });
  assert.equal(exp2.status, 'done');
  assert.equal(exp2.round, 2);
  assert.equal(exp2.base.revision, promoted.revision.id);
  assert.equal(exp2.baseline.primary_dps.value, promoted.verified.primary_dps.value, 'a base da rodada 2 é o finalista');
});

await test('diff_build_revisions: mostra o que mudou e os números dos dois lados', async () => {
  const d = await call('diff_build_revisions', { a: 'r1', b: promoted.revision.id });
  assert.equal(d.a.summary.primary_dps.value, dps(baseline));
  assert.equal(d.b.summary.primary_dps.value, promoted.verified.primary_dps.value);
  assert.ok(d.passives.added.length + d.gems.length + d.items.length + d.config.length + (d.level ? 1 : 0) > 0, 'alguma diferença estrutural');
});

await test('merge_build_branch reapply: aplica de novo na main e recalcula; adopt e erros', async () => {
  const before = await call('list_build_branches', {});
  const out = await call('merge_build_branch', { from: 'finalista', into: 'main' });
  assert.equal(out.merged.mode, 'reapply');
  assert.equal(out.revision.branch, 'main');
  assert.equal(out.revision.parents.length, 2);
  assert.equal(out.after.primary_dps.value, promoted.verified.primary_dps.value, 'main com as mudanças do finalista dá o número do finalista');
  const after = await call('list_build_branches', {});
  assert.equal(after.revisions.length, before.revisions.length + 1);
  assert.equal(after.current_revision, out.revision.id);
  // Restoring goes back, as always.
  const back = await call('restore_revision', { revision: 'r1' });
  const stats = await call('calc_stats', {});
  assert.equal(dps(stats), dps(baseline));
  assert.ok(back.revision.id);
  const adopt = await call('merge_build_branch', { from: 'ideia-passiva', mode: 'adopt' });
  assert.equal(adopt.merged.mode, 'adopt');
  assert.ok(adopt.warnings.some((w) => w.startsWith('ADOPTED')));
  const same = await fail('merge_build_branch', { from: 'main', into: 'main' });
  assert.equal(same.code, 'INVALID_ARGS');
});

await test('switch, delete e o grafo final', async () => {
  const sw = await call('switch_build_branch', { branch: 'finalista' });
  assert.equal(sw.current_revision, promoted.revision.id);
  const stats = await call('calc_stats', {});
  assert.equal(dps(stats), promoted.verified.primary_dps.value, 'sem revisão explícita, as ferramentas usam a ponta da branch corrente');
  const cur = await fail('delete_build_branch', { branch: 'finalista' });
  assert.equal(cur.code, 'CONFLICT');
  await call('switch_build_branch', { branch: 'main' });
  const del = await call('delete_build_branch', { branch: 'ideia-passiva' });
  assert.equal(del.deleted, 'ideia-passiva');
  const graph = await call('list_build_branches', {});
  assert.deepEqual(graph.branches.map((b) => b.name).sort(), ['finalista', 'main']);
  assert.ok(graph.revisions.some((r) => r.branch === 'ideia-passiva'), 'as revisões da branch apagada ficam no histórico');
});

await test('promoção e merge que aplicam de novo também são tudo ou nada; mudança que já está feita não impede', async () => {
  const g = (await call('list_skills', { revision: 'r1' })).groups.find((x) => x.loaded && !x.granted_by && x.gems.length >= 2);
  const cut = { type: 'remove_gem', group: g.index, gem_index: g.gems.length };
  const level = { type: 'set_level', level: 96 };
  const mx = await call('apply_build_changes', { revision: 'r1', changes: [level, cut], save: true, branch: 'tudo-a' });
  const my = await call('apply_build_changes', { revision: 'r1', changes: [cut], save: true, branch: 'tudo-b' });
  assert.equal(mx.saved && my.saved, true);
  const count = async () => (await call('list_build_branches', {})).revisions.length;
  const n = await count();
  // tudo-b already lost that gem: applied again there, the cut has no gem to remove.
  const merge = await fail('merge_build_branch', { from: 'tudo-a', into: 'tudo-b' });
  assert.equal(merge.code, 'CONFLICT');
  assert.equal(merge.details.reason, 'changes-not-applied');
  assert.deepEqual(merge.details.failed.map((f) => [f.index, f.revision, f.status, f.reason]), [[2, mx.revision.id, 'failed', 'INVALID_GEM_INDEX']]);
  assert.deepEqual(merge.details.would_apply.map((w) => [w.index, w.revision]), [[1, mx.revision.id]]);
  assert.equal(await count(), n, 'o merge não gravou nada');
  // A candidate with the same changes, promoted onto tudo-b (moved on since the experiment): refused the same way.
  const exp = await call('run_experiment', { revision: 'r1', title: 'Tudo ou nada', goal: 'promoção parcial', candidates: [{ title: 'Nível e corte', changes: [level, cut] }], wait_s: 100 });
  assert.equal(exp.candidates[0].status, 'simulated', JSON.stringify(exp.candidates[0]));
  const promote = await fail('promote_experiment_candidate', { experiment: exp.experiment, candidate: 'c1', branch: 'tudo-b' });
  assert.equal(promote.code, 'CONFLICT');
  assert.equal(promote.details.reason, 'changes-not-applied');
  assert.deepEqual(promote.details.failed.map((f) => [f.index, f.reason]), [[2, 'INVALID_GEM_INDEX']]);
  assert.deepEqual(promote.details.would_apply.map((w) => w.index), [1]);
  assert.equal(await count(), n, 'a promoção não gravou nada');
  assert.equal(copilot.services.lab.getExperiment(exp.experiment).candidates[0].promoted, undefined);
  // A change the build already is as asked for (a passive that is not allocated, to deallocate) does not block a save.
  const kept = await call('apply_build_changes', { changes: [level, { type: 'deallocate_passive', node: passiveA.id }], save: true, branch: 'tudo-b' });
  assert.equal(kept.saved, true);
  assert.deepEqual(kept.not_applied, []);
  assert.deepEqual(kept.changes.map((c) => [c.index, c.status, c.reason]), [[1, 'applied', null], [2, 'skipped', 'NOT_ALLOCATED']]);
  assert.ok(kept.warnings.some((w) => w.startsWith('CHANGE_SKIPPED: #2 ')));
  for (const name of ['tudo-a', 'tudo-b']) await call('delete_build_branch', { branch: name });
});

await test('Jev ligado: julga só os simulados, não muda nenhum número e o resultado diz que é opinião', async () => {
  assert.equal(jevCalls.length, 0, 'desligado, nenhum pedido saiu nos testes anteriores');
  jevOn = true;
  const out = await call('run_experiment', {
    build,
    revision: 'r1',
    title: 'Com Jev',
    goal: 'mais dano sem perder defesa',
    candidates: [
      { title: 'Passiva', hypothesis: { rationale: 'mais dano' }, changes: [{ type: 'allocate_passive', node: passiveA.id }] },
      { title: 'Nivel 100', changes: [{ type: 'set_level', level: 100 }] },
      { title: 'Invalida', changes: [{ type: 'allocate_passive', node: 'Passiva Que Não Existe' }] },
    ],
  });
  jevOn = false;
  assert.equal(out.status, 'done');
  assert.equal(jevCalls.length, 2, 'um pedido por candidato simulado');
  assert.equal(out.decision.judged, 2);
  const [c1, c2, c3] = out.candidates;
  assert.equal(c1.judgment.evidence, 'judgment');
  assert.equal(c2.judgment.upkeep_risk, 0.9);
  assert.equal(c3.judgment, undefined);
  assert.equal(c1.damage_change_pct, 3.46, 'o número medido é o mesmo de sem o Jev');
  assert.ok(out.notes.some((n) => /opinion of a decision model/.test(n)));
  assert.ok(!JSON.stringify(jevCalls[0].body).includes('chave-de-teste'));
  assert.equal(jevCalls[0].body.state.measured.damage_change_pct, 3.46, 'o Jev recebe o número do PoB2, não o contrário');
});

await copilot.shutdown();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} ok, ${failed} falharam`);
process.exit(failed ? 1 : 0);
