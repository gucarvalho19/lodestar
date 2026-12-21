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
  // tudo-b already lost that gem: applied again there, the cut has no gem to remove (the gem it was recorded on is gone).
  const merge = await fail('merge_build_branch', { from: 'tudo-a', into: 'tudo-b' });
  assert.equal(merge.code, 'CONFLICT');
  assert.equal(merge.details.reason, 'changes-not-applied');
  assert.deepEqual(merge.details.failed.map((f) => [f.index, f.revision, f.status, f.reason, f.gem]), [[2, mx.revision.id, 'unresolved', 'GEM_NOT_IN_TARGET', g.gems.at(-1).name]]);
  assert.deepEqual(merge.details.would_apply.map((w) => [w.index, w.revision]), [[1, mx.revision.id]]);
  assert.equal(await count(), n, 'o merge não gravou nada');
  // A candidate with the same changes, promoted onto tudo-b (moved on since the experiment): refused the same way.
  const exp = await call('run_experiment', { revision: 'r1', title: 'Tudo ou nada', goal: 'promoção parcial', candidates: [{ title: 'Nível e corte', changes: [level, cut] }], wait_s: 100 });
  assert.equal(exp.candidates[0].status, 'simulated', JSON.stringify(exp.candidates[0]));
  const promote = await fail('promote_experiment_candidate', { experiment: exp.experiment, candidate: 'c1', branch: 'tudo-b' });
  assert.equal(promote.code, 'CONFLICT');
  assert.equal(promote.details.reason, 'changes-not-applied');
  assert.deepEqual(promote.details.failed.map((f) => [f.index, f.reason]), [[2, 'GEM_NOT_IN_TARGET']]);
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

// ---- The same skill group across revisions (D35, defects seen in PR #31): diff, merge reapply, promotion, matrix ----
// A fresh Deadeye: its groups 8 (Herald of Ice) and 9 (Herald of Ash) are player groups, 2 (Trinity) has a twin skill in
// the amulet's group. Every case reads the group by its skill and gems, never by the number alone.
let gb; // build id
let g1; // the loaded groups of r1
let ramoA; // revision of 'ramo-a': Herald of Ash with Elemental Focus in place of its last gem
const groupsAt = async (revision) => (await call('list_skills', { build: gb, revision })).groups.filter((g) => g.loaded);
const gemsOf = (g) => g.gems.map((x) => x.name);
const bySkill = (groups, skill, { granted = false } = {}) => groups.filter((g) => g.gems[0]?.name === skill && !!g.granted_by === granted);
const one = (groups, skill, opts) => {
  const found = bySkill(groups, skill, opts);
  assert.equal(found.length, 1, `exactly one '${skill}' group: ${JSON.stringify(found.map((g) => g.index))}`);
  return found[0];
};
const revCount = async () => (await call('list_build_branches', { build: gb })).revisions.length;

await test('diff_build_revisions: um grupo que sai do meio é só uma remoção e os seguintes só mudam de número; ao contrário, uma adição (a, b)', async () => {
  gb = (await call('import_build', { input: fixtureBuild('ranger-deadeye', POB), name: 'Grupos Deadeye' })).build.id;
  g1 = await groupsAt('r1');
  const ice = one(g1, 'Herald of Ice');
  const rm = await call('apply_build_changes', { build: gb, revision: 'r1', changes: [{ type: 'remove_skill_group', group: ice.index }], save: true, branch: 'sem-gelo' });
  const d = await call('diff_build_revisions', { build: gb, a: 'r1', b: rm.revision.id });
  assert.deepEqual(d.gems.map((r) => [r.change, r.group, r.group_a, r.group_b, r.skill]), [['removed', ice.index, ice.index, null, 'Herald of Ice']], JSON.stringify(d.gems));
  assert.deepEqual(d.gems[0].removed, gemsOf(ice));
  const later = g1.filter((g) => g.index > ice.index);
  assert.ok(later.length >= 3);
  assert.deepEqual(d.renumbered.map((x) => [x.group_a, x.group_b, x.skill]), later.map((g) => [g.index, g.index - 1, g.gems[0].name]), 'a number that changed is a field, not a change');
  const back = await call('diff_build_revisions', { build: gb, a: rm.revision.id, b: 'r1' });
  assert.deepEqual(back.gems.map((r) => [r.change, r.group, r.group_a, r.group_b, r.skill]), [['added', ice.index, null, ice.index, 'Herald of Ice']]);
  assert.deepEqual(back.gems[0].added, gemsOf(ice));
  assert.deepEqual(back.renumbered.map((x) => [x.group_a, x.group_b]), later.map((g) => [g.index - 1, g.index]));
});

await test('diff_build_revisions: uma gema trocada continua uma linha do grupo, com a que entrou e a que saiu', async () => {
  const ash = one(g1, 'Herald of Ash');
  const r = await call('apply_build_changes', { build: gb, revision: 'r1', changes: [{ type: 'set_gem', group: ash.index, gem_index: ash.gems.length, gem: 'Elemental Focus' }], save: true, branch: 'ramo-a' });
  ramoA = r.revision.id;
  const d = await call('diff_build_revisions', { build: gb, a: 'r1', b: ramoA });
  assert.deepEqual(d.gems.map((x) => [x.change, x.group, x.group_a, x.group_b, x.added, x.removed]), [['changed', ash.index, ash.index, ash.index, ['Elemental Focus'], [ash.gems.at(-1).name]]], JSON.stringify(d.gems));
  assert.deepEqual(d.renumbered, []);
});

await test('diff_build_revisions: dois grupos da mesma skill: a Trinity do jogador e a do amuleto; dois Herald of Ash do jogador; dois iguais não se distinguem (c)', async () => {
  // The player's Trinity goes; the amulet's stays, under the next number down.
  const trinity = one(g1, 'Trinity');
  const amulet = one(g1, 'Trinity', { granted: true });
  const r = await call('apply_build_changes', { build: gb, revision: 'r1', changes: [{ type: 'remove_skill_group', group: trinity.index }], save: true, branch: 'sem-trinity' });
  const d = await call('diff_build_revisions', { build: gb, a: 'r1', b: r.revision.id });
  assert.deepEqual(d.gems.map((x) => [x.change, x.group_a, x.skill, x.granted_by]), [['removed', trinity.index, 'Trinity', null]], JSON.stringify(d.gems));
  assert.ok(d.renumbered.some((x) => x.group_a === amulet.index && x.group_b === amulet.index - 1 && x.skill === 'Trinity'));
  // A second Herald of Ash with other supports, then the first one out: the one that left is the first.
  const ash = one(g1, 'Herald of Ash');
  const two = await call('apply_build_changes', { build: gb, revision: 'r1', changes: [{ type: 'add_skill_group', gems: ['Herald of Ash', 'Magnified Area II'] }], save: true, branch: 'dois-ash' });
  const second = bySkill(await groupsAt(two.revision.id), 'Herald of Ash').find((g) => g.index !== ash.index);
  const added = await call('diff_build_revisions', { build: gb, a: 'r1', b: two.revision.id });
  assert.deepEqual(added.gems.map((x) => [x.change, x.group_b, x.skill, x.added]), [['added', second.index, 'Herald of Ash', ['Herald of Ash', 'Magnified Area II']]], JSON.stringify(added.gems));
  const left = await call('apply_build_changes', { build: gb, branch: 'dois-ash', changes: [{ type: 'remove_skill_group', group: ash.index }], save: true });
  const d2 = await call('diff_build_revisions', { build: gb, a: two.revision.id, b: left.revision.id });
  assert.deepEqual(d2.gems.map((x) => [x.change, x.group_a, x.skill, x.removed]), [['removed', ash.index, 'Herald of Ash', gemsOf(ash)]], JSON.stringify(d2.gems));
  assert.ok(d2.renumbered.some((x) => x.group_a === second.index && x.group_b === second.index - 1 && x.skill === 'Herald of Ash'), 'o segundo Herald of Ash só mudou de número');
  // Two Herald of Ash with the same gems, levels and quality: against r1 (one of them) no pairing is guessed.
  const twin = await call('apply_build_changes', { build: gb, revision: 'r1', changes: [{ type: 'add_skill_group', gems: ash.gems.map((x) => ({ gem: x.name, level: x.level, quality: x.quality })) }], save: true, branch: 'gemeos' });
  const ashes = bySkill(await groupsAt(twin.revision.id), 'Herald of Ash');
  assert.equal(ashes.length, 2);
  assert.deepEqual(ashes[1].gems.map((x) => [x.name, x.level, x.quality, x.enabled]), ashes[0].gems.map((x) => [x.name, x.level, x.quality, x.enabled]));
  const amb = await call('diff_build_revisions', { build: gb, a: 'r1', b: twin.revision.id });
  assert.deepEqual(amb.gems.map((x) => [x.change, x.group, x.skill, x.ambiguous]), [['removed', ash.index, 'Herald of Ash', true], ['added', ash.index, 'Herald of Ash', true], ['added', ashes[1].index, 'Herald of Ash', true]], JSON.stringify(amb.gems));
});

await test('merge reapply: a gema trocada no grupo X vai para X quando o destino perdeu um grupo antes dele, e quando ganhou (d)', async () => {
  const ice = one(g1, 'Herald of Ice');
  const ash = one(g1, 'Herald of Ash');
  // main loses Herald of Ice (before Herald of Ash); ramo-a changed Herald of Ash at its number in r1.
  const lost = await call('apply_build_changes', { build: gb, revision: 'r1', changes: [{ type: 'remove_skill_group', group: ice.index }], save: true, branch: 'main' });
  const m = await call('merge_build_branch', { build: gb, from: 'ramo-a', into: 'main' });
  const after = await groupsAt(m.revision.id);
  const x = one(after, 'Herald of Ash');
  assert.equal(x.index, ash.index - 1);
  assert.deepEqual(gemsOf(x), [...gemsOf(ash).slice(0, -1), 'Elemental Focus'], 'a troca está no Herald of Ash');
  const before = await groupsAt(lost.revision.id);
  const rest = (list) => list.filter((g) => g.index !== x.index).map((g) => [g.index, gemsOf(g)]);
  assert.deepEqual(rest(after), rest(before), 'nenhum outro grupo mudou');
  assert.deepEqual(m.converted_groups, [{ index: 1, revision: ramoA, op: 'set_gem', group_recorded: ash.index, group: ash.index - 1 }]);
  assert.deepEqual(m.applied.map((a) => [a.index, a.revision, a.status]), [[1, ramoA, 'applied']]);
  // Gained: sem-gelo (no Herald of Ice) changes Herald of Ash one number down; merged into a branch that has both.
  const onSem = await call('apply_build_changes', { build: gb, branch: 'sem-gelo', changes: [{ type: 'set_gem', group: ash.index - 1, gem_index: ash.gems.length, gem: 'Elemental Focus' }], save: true });
  await call('apply_build_changes', { build: gb, revision: 'r1', changes: [{ type: 'set_level', level: 95 }], save: true, branch: 'com-gelo' });
  const g = await call('merge_build_branch', { build: gb, from: 'sem-gelo', into: 'com-gelo', revisions: [onSem.revision.id] });
  const got = await groupsAt(g.revision.id);
  assert.deepEqual(gemsOf(one(got, 'Herald of Ash')), [...gemsOf(ash).slice(0, -1), 'Elemental Focus']);
  assert.equal(one(got, 'Herald of Ash').index, ash.index);
  assert.deepEqual(gemsOf(one(got, 'Herald of Ice')), gemsOf(ice), 'o Herald of Ice do destino ficou como estava');
  assert.deepEqual(g.converted_groups.map((c) => [c.group_recorded, c.group]), [[ash.index - 1, ash.index]]);
});

await test('merge reapply: X removido no destino é recusado, com o código e os campos, e nada é gravado (e)', async () => {
  const ash = one(g1, 'Herald of Ash');
  const semX = await call('apply_build_changes', { build: gb, revision: 'r1', changes: [{ type: 'remove_skill_group', group: ash.index }], save: true, branch: 'sem-x' });
  const n = await revCount();
  const res = await fail('merge_build_branch', { build: gb, from: 'ramo-a', into: 'sem-x' });
  assert.equal(res.code, 'CONFLICT');
  assert.equal(res.details.reason, 'changes-not-applied');
  assert.deepEqual(res.details.failed.map((f) => [f.index, f.revision, f.status, f.reason, f.group, f.skill]), [[1, ramoA, 'unresolved', 'GROUP_NOT_IN_TARGET', ash.index, 'Herald of Ash']]);
  assert.deepEqual(res.details.would_apply, []);
  assert.equal(await revCount(), n, 'nada foi gravado');
  assert.equal((await call('list_build_branches', { build: gb })).branches.find((b) => b.name === 'sem-x').head, semX.revision.id);
  // Two Herald of Ash the same on the target: which one cannot be told, so the change goes to neither.
  const ashes = bySkill(await groupsAt((await call('list_build_branches', { build: gb })).branches.find((b) => b.name === 'gemeos').head), 'Herald of Ash');
  const amb = await fail('merge_build_branch', { build: gb, from: 'ramo-a', into: 'gemeos' });
  assert.deepEqual(amb.details.failed.map((f) => [f.reason, f.group, f.candidates]), [['GROUP_AMBIGUOUS', ash.index, ashes.map((g) => g.index)]]);
  assert.equal(await revCount(), n);
});

await test('merge reapply de duas revisões: um grupo criado na primeira e mudado na segunda, num destino com um grupo a menos', async () => {
  const ice = one(g1, 'Herald of Ice');
  const ash = one(g1, 'Herald of Ash');
  const a1 = await call('apply_build_changes', { build: gb, revision: 'r1', changes: [{ type: 'add_skill_group', gems: ['Spark'] }], save: true, branch: 'cadeia' });
  const spark = one(await groupsAt(a1.revision.id), 'Spark');
  const a2 = await call('apply_build_changes', { build: gb, branch: 'cadeia', changes: [{ type: 'set_gem', group: spark.index, gem: 'Elemental Focus' }, { type: 'set_gem', group: ash.index, gem_index: ash.gems.length, gem: 'Elemental Focus' }], save: true });
  assert.ok(a2.saved);
  await call('apply_build_changes', { build: gb, revision: 'r1', changes: [{ type: 'remove_skill_group', group: ice.index }], save: true, branch: 'destino-cadeia' });
  const m = await call('merge_build_branch', { build: gb, from: 'cadeia', into: 'destino-cadeia' });
  const after = await groupsAt(m.revision.id);
  assert.deepEqual(gemsOf(one(after, 'Spark')), ['Spark', 'Elemental Focus']);
  assert.equal(one(after, 'Spark').index, spark.index - 1);
  assert.deepEqual(gemsOf(one(after, 'Herald of Ash')), [...gemsOf(ash).slice(0, -1), 'Elemental Focus']);
  assert.equal(bySkill(after, 'Herald of Ice').length, 0);
  assert.deepEqual(m.converted_groups.map((c) => [c.index, c.revision, c.group_recorded, c.group]), [[2, a2.revision.id, spark.index, spark.index - 1], [3, a2.revision.id, ash.index, ash.index - 1]]);
});

let expX; // experiment with one candidate: Elemental Focus in Herald of Ash, on r1
let promoBase; // 'promo' before the promotion: r1 without Herald of Ice
await test('promoção numa branch que andou: a mudança do candidato vai para o mesmo grupo; sem ele, é recusada e nada é gravado', async () => {
  const ice = one(g1, 'Herald of Ice');
  const ash = one(g1, 'Herald of Ash');
  expX = await call('run_experiment', { build: gb, revision: 'r1', title: 'Grupo X', goal: 'Elemental Focus no Herald of Ash', candidates: [{ title: 'Foco no Ash', changes: [{ type: 'set_gem', group: ash.index, gem_index: ash.gems.length, gem: 'Elemental Focus' }] }], wait_s: 100 });
  assert.equal(expX.candidates[0].status, 'simulated', JSON.stringify(expX.candidates[0]));
  promoBase = (await call('apply_build_changes', { build: gb, revision: 'r1', changes: [{ type: 'remove_skill_group', group: ice.index }], save: true, branch: 'promo' })).revision.id;
  const p = await call('promote_experiment_candidate', { experiment: expX.experiment, candidate: 'c1', branch: 'promo' });
  const x = one(await groupsAt(p.revision.id), 'Herald of Ash');
  assert.equal(x.index, ash.index - 1);
  assert.deepEqual(gemsOf(x), [...gemsOf(ash).slice(0, -1), 'Elemental Focus']);
  assert.deepEqual(p.converted_groups.map((c) => [c.index, c.group_recorded, c.group]), [[1, ash.index, ash.index - 1]]);
  await call('apply_build_changes', { build: gb, revision: 'r1', changes: [{ type: 'remove_skill_group', group: ash.index }], save: true, branch: 'promo-sem-x' });
  const n = await revCount();
  const res = await fail('promote_experiment_candidate', { experiment: expX.experiment, candidate: 'c1', branch: 'promo-sem-x' });
  assert.equal(res.code, 'CONFLICT');
  assert.deepEqual(res.details.failed.map((f) => [f.index, f.status, f.reason, f.skill]), [[1, 'unresolved', 'GROUP_NOT_IN_TARGET', 'Herald of Ash']]);
  assert.equal(await revCount(), n, 'nada foi gravado');
});

await test('matriz de cenários: o candidato medido em outra base vai para o mesmo grupo; numa base sem ele, a célula é inválida', async () => {
  const ash = one(g1, 'Herald of Ash');
  const mx = await call('run_scenario_matrix', { build: gb, revision: promoBase, scenarios: ['map'], experiment: expX.experiment, candidates: ['c1'] });
  const row = mx.rows.find((r) => r.kind === 'candidate');
  assert.equal(row.cells[0].status, 'simulated', JSON.stringify(row));
  assert.ok(row.changes.some((t) => t.includes(`group ${ash.index - 1}, Herald of Ash`)), JSON.stringify(row.changes));
  assert.deepEqual(row.converted_groups.map((c) => [c.index, c.group_recorded, c.group]), [[1, ash.index, ash.index - 1]]);
  const none = await call('run_scenario_matrix', { build: gb, branch: 'promo-sem-x', scenarios: ['map'], experiment: expX.experiment, candidates: ['c1'] });
  const bad = none.rows.find((r) => r.kind === 'candidate').cells[0];
  assert.equal(bad.status, 'invalid');
  assert.ok(bad.reasons.some((t) => t.includes('GROUP_NOT_IN_TARGET')), JSON.stringify(bad));
});

// ---- The same gem inside the same group (D35, gem_index): merge reapply, promotion, matrix ----
// A recorded set_gem / remove_gem names its gem by the position it had in the group. Herald of Ash of the Deadeye has
// the skill and four supports; position 3 is the gem the branches aim at, position 2 a gem before it. Every case reads
// the gem hit by its name.
const N = 3;
const BEFORE_N = 2;
const ashOf = async (revision) => one(await groupsAt(revision), 'Herald of Ash');
const headOf = async (branch) => (await call('list_build_branches', { build: gb })).branches.find((b) => b.name === branch).head;
const saveOn = async (branch, changes, revision) => (await call('apply_build_changes', { build: gb, ...(revision ? { revision } : {}), changes, save: true, branch })).revision.id;
let ashNames; // the gems of Herald of Ash in r1
let gemaRm; // revision of 'gema-rm': Herald of Ash without the gem at N
const without = (list, ...positions) => list.filter((_, i) => !positions.includes(i + 1));

await test('merge reapply: a gema removida ou trocada na posição N é a mesma gema quando o destino perdeu uma gema antes de N, e quando ganhou', async () => {
  const ash = one(g1, 'Herald of Ash');
  ashNames = gemsOf(ash);
  assert.ok(ashNames.length >= 5 && new Set(ashNames).size === ashNames.length, JSON.stringify(ashNames));
  const target = ashNames[N - 1];
  // The branch removes the gem at N; the target lost the gem before it, so that gem sits at N - 1 there.
  gemaRm = await saveOn('gema-rm', [{ type: 'remove_gem', group: ash.index, gem_index: N }], 'r1');
  assert.deepEqual(gemsOf(await ashOf(gemaRm)), without(ashNames, N));
  const lost = await saveOn('gema-perdeu', [{ type: 'remove_gem', group: ash.index, gem_index: BEFORE_N }], 'r1');
  const before = await groupsAt(lost);
  const m = await call('merge_build_branch', { build: gb, from: 'gema-rm', into: 'gema-perdeu' });
  const after = await groupsAt(m.revision.id);
  assert.deepEqual(gemsOf(one(after, 'Herald of Ash')), without(ashNames, BEFORE_N, N), `a gema que saiu é '${target}'`);
  const rest = (list) => list.filter((g) => g.gems[0]?.name !== 'Herald of Ash').map((g) => [g.index, gemsOf(g)]);
  assert.deepEqual(rest(after), rest(before), 'nenhum outro grupo mudou');
  assert.deepEqual(m.converted_gems, [{ index: 1, revision: gemaRm, op: 'remove_gem', group: ash.index, gem: target, gem_index_recorded: N, gem_index: N - 1 }]);
  assert.ok(m.applied[0].text.startsWith(`- ${target} (group ${ash.index}, Herald of Ash)`), m.applied[0].text);
  assert.equal(m.converted_groups, undefined, 'o grupo tem o mesmo número: só a posição da gema mudou');
  // The branch swaps the gem at N for another: the swap lands on the same gem.
  const set = await saveOn('gema-set', [{ type: 'set_gem', group: ash.index, gem_index: N, gem: 'Elemental Focus' }], 'r1');
  await saveOn('gema-perdeu-2', [{ type: 'remove_gem', group: ash.index, gem_index: BEFORE_N }], 'r1');
  const s = await call('merge_build_branch', { build: gb, from: 'gema-set', into: 'gema-perdeu-2' });
  assert.deepEqual(gemsOf(await ashOf(s.revision.id)), without(ashNames, BEFORE_N).map((n) => (n === target ? 'Elemental Focus' : n)));
  assert.deepEqual(s.converted_gems.map((c) => [c.index, c.revision, c.op, c.gem, c.gem_index_recorded, c.gem_index]), [[1, set, 'set_gem', target, N, N - 1]]);
  // Gained: the branch started from a revision without the gem before N, so its change names position N - 1; the
  // target has that gem, and the same gem sits at N there.
  await saveOn('gema-curto', [{ type: 'remove_gem', group: ash.index, gem_index: BEFORE_N }], 'r1');
  const cut = await saveOn('gema-curto', [{ type: 'remove_gem', group: ash.index, gem_index: N - 1 }]);
  assert.deepEqual(gemsOf(await ashOf(cut)), without(ashNames, BEFORE_N, N));
  await saveOn('gema-ganhou', [{ type: 'set_level', level: 95 }], 'r1');
  const g = await call('merge_build_branch', { build: gb, from: 'gema-curto', into: 'gema-ganhou', revisions: [cut] });
  assert.deepEqual(gemsOf(await ashOf(g.revision.id)), without(ashNames, N), `o destino continua com '${ashNames[BEFORE_N - 1]}' e perde '${target}'`);
  assert.deepEqual(g.converted_gems.map((c) => [c.gem, c.gem_index_recorded, c.gem_index]), [[target, N - 1, N]]);
});

await test('merge reapply: a gema que o destino trocou ou não tem mais é recusada, com o código e os campos, e nada é gravado', async () => {
  const ash = one(g1, 'Herald of Ash');
  const target = ashNames[N - 1];
  // The target swapped the support at N: the branch's "remove the gem at N" has no gem to remove there.
  const swapped = await saveOn('gema-trocou', [{ type: 'set_gem', group: ash.index, gem_index: N, gem: 'Elemental Focus' }], 'r1');
  const n = await revCount();
  const res = await fail('merge_build_branch', { build: gb, from: 'gema-rm', into: 'gema-trocou' });
  assert.equal(res.code, 'CONFLICT');
  assert.equal(res.details.reason, 'changes-not-applied');
  assert.deepEqual(res.details.failed.map((f) => [f.index, f.type, f.revision, f.status, f.reason, f.group, f.skill, f.gem, f.gem_index, f.target_group]), [[1, 'remove_gem', gemaRm, 'unresolved', 'GEM_NOT_IN_TARGET', ash.index, 'Herald of Ash', target, N, ash.index]]);
  assert.deepEqual(res.details.would_apply, []);
  assert.equal(await revCount(), n, 'nada foi gravado');
  assert.equal(await headOf('gema-trocou'), swapped);
  assert.deepEqual(gemsOf(await ashOf(swapped)), ashNames.map((x) => (x === target ? 'Elemental Focus' : x)), 'o destino ficou como estava');
  // With another change that would apply: still nothing is saved, and the answer says which would.
  await saveOn('gema-rm-nivel', [{ type: 'set_level', level: 96 }, { type: 'remove_gem', group: ash.index, gem_index: N }], 'r1');
  const mixed = await fail('merge_build_branch', { build: gb, from: 'gema-rm-nivel', into: 'gema-trocou' });
  assert.deepEqual(mixed.details.failed.map((f) => [f.index, f.reason, f.gem]), [[2, 'GEM_NOT_IN_TARGET', target]]);
  assert.deepEqual(mixed.details.would_apply.map((w) => w.index), [1]);
  assert.equal(await revCount(), n + 1, 'só a revisão da branch de origem');
  assert.equal(await headOf('gema-trocou'), swapped);
});

await test('merge reapply: duas gemas iguais no mesmo grupo: com as duas dos dois lados vale a ordem; com uma só de um lado é ambíguo e recusado', async () => {
  const ash = one(g1, 'Herald of Ash');
  const twin = ash.gems[N]; // the support after N, a second time in the group, with the same level and quality
  const both = await saveOn('gema-dupla', [{ type: 'set_gem', group: ash.index, gem: twin.name, level: twin.level, quality: twin.quality ?? 0 }], 'r1');
  const dupla = await ashOf(both);
  assert.deepEqual(gemsOf(dupla), [...ashNames, twin.name]);
  const copies = dupla.gems.filter((x) => x.name === twin.name);
  assert.deepEqual(copies.map((x) => [x.level, x.quality, x.enabled, x.support]), [[twin.level, twin.quality, twin.enabled, twin.support], [twin.level, twin.quality, twin.enabled, twin.support]], 'as duas são iguais em tudo');
  // The branch removes the second one (the last gem of the group).
  const second = dupla.gems.length;
  const cut = await saveOn('gema-dupla-ramo', [{ type: 'remove_gem', group: ash.index, gem_index: second }], both);
  // Target with both, one position down: the second there is the second here.
  await saveOn('gema-dupla-destino', [{ type: 'remove_gem', group: ash.index, gem_index: BEFORE_N }], both);
  const m = await call('merge_build_branch', { build: gb, from: 'gema-dupla-ramo', into: 'gema-dupla-destino' });
  assert.deepEqual(gemsOf(await ashOf(m.revision.id)), without(ashNames, BEFORE_N));
  assert.deepEqual(m.converted_gems.map((c) => [c.revision, c.gem, c.gem_index_recorded, c.gem_index]), [[cut, twin.name, second, second - 1]]);
  // Target with only one of the two: which of the source's two it is cannot be told, so the change goes to neither.
  const single = await saveOn('gema-dupla-uma', [{ type: 'remove_gem', group: ash.index, gem_index: N + 1 }], both);
  assert.deepEqual(gemsOf(await ashOf(single)), [...without(ashNames, N + 1), twin.name]);
  const n = await revCount();
  const amb = await fail('merge_build_branch', { build: gb, from: 'gema-dupla-ramo', into: 'gema-dupla-uma' });
  assert.equal(amb.details.reason, 'changes-not-applied');
  assert.deepEqual(amb.details.failed.map((f) => [f.index, f.status, f.reason, f.gem, f.gem_index, f.candidates]), [[1, 'unresolved', 'GEM_AMBIGUOUS', twin.name, second, [second - 1]]]);
  assert.equal(await revCount(), n, 'nada foi gravado');
  assert.equal(await headOf('gema-dupla-uma'), single);
});

await test('merge reapply de duas revisões: a gema posta na primeira e trocada na segunda é a que a primeira pôs, num destino com uma gema a menos', async () => {
  const ash = one(g1, 'Herald of Ash');
  const c1 = await saveOn('gema-cadeia', [{ type: 'set_gem', group: ash.index, gem: 'Elemental Focus' }], 'r1');
  const added = (await ashOf(c1)).gems.length;
  assert.deepEqual(gemsOf(await ashOf(c1)), [...ashNames, 'Elemental Focus']);
  // Second revision: two changes in one list. The first takes a gem out, so the second names Elemental Focus one
  // position down (positions follow the earlier changes of the same list).
  const c2 = await saveOn('gema-cadeia', [{ type: 'remove_gem', group: ash.index, gem_index: N + 1 }, { type: 'set_gem', group: ash.index, gem_index: added - 1, gem: 'Deliberation' }]);
  assert.deepEqual(gemsOf(await ashOf(c2)), [...without(ashNames, N + 1), 'Deliberation']);
  await saveOn('gema-cadeia-destino', [{ type: 'remove_gem', group: ash.index, gem_index: BEFORE_N }], 'r1');
  const m = await call('merge_build_branch', { build: gb, from: 'gema-cadeia', into: 'gema-cadeia-destino' });
  assert.deepEqual(gemsOf(await ashOf(m.revision.id)), [...without(ashNames, BEFORE_N, N + 1), 'Deliberation']);
  assert.deepEqual(m.applied.map((a) => [a.index, a.revision, a.status]), [[1, c1, 'applied'], [2, c2, 'applied'], [3, c2, 'applied']]);
  assert.deepEqual(m.converted_gems.map((c) => [c.index, c.revision, c.op, c.gem, c.gem_index_recorded, c.gem_index]), [[2, c2, 'remove_gem', ashNames[N], N + 1, N], [3, c2, 'set_gem', 'Elemental Focus', added - 1, added - 2]]);
});

await test('promoção numa branch que andou e matriz em outra base: a mudança do candidato vai para a mesma gema; sem ela, recusada ou inválida', async () => {
  const ash = one(g1, 'Herald of Ash');
  const target = ashNames[N - 1];
  const exp = await call('run_experiment', { build: gb, revision: 'r1', title: 'Gema N', goal: `Herald of Ash sem ${target}`, candidates: [{ title: 'Corta a gema N', changes: [{ type: 'remove_gem', group: ash.index, gem_index: N }] }], wait_s: 100 });
  assert.equal(exp.candidates[0].status, 'simulated', JSON.stringify(exp.candidates[0]));
  const base = await saveOn('gema-promo', [{ type: 'remove_gem', group: ash.index, gem_index: BEFORE_N }], 'r1');
  // The matrix measures the candidate on that base: the change it measures is the cut of the same gem.
  const mx = await call('run_scenario_matrix', { build: gb, revision: base, scenarios: ['map'], experiment: exp.experiment, candidates: ['c1'] });
  const row = mx.rows.find((r) => r.kind === 'candidate');
  assert.equal(row.cells[0].status, 'simulated', JSON.stringify(row));
  assert.deepEqual(row.changes, [`- ${target} (group ${ash.index}, Herald of Ash)`]);
  assert.deepEqual(row.converted_gems.map((c) => [c.index, c.gem, c.gem_index_recorded, c.gem_index]), [[1, target, N, N - 1]]);
  const p = await call('promote_experiment_candidate', { experiment: exp.experiment, candidate: 'c1', branch: 'gema-promo' });
  assert.deepEqual(gemsOf(await ashOf(p.revision.id)), without(ashNames, BEFORE_N, N));
  assert.deepEqual(p.converted_gems.map((c) => [c.index, c.op, c.gem, c.gem_index_recorded, c.gem_index]), [[1, 'remove_gem', target, N, N - 1]]);
  // A branch whose group no longer has that gem (swapped): the promotion is refused and the matrix cell is invalid.
  const swapped = await headOf('gema-trocou');
  const n = await revCount();
  const res = await fail('promote_experiment_candidate', { experiment: exp.experiment, candidate: 'c1', branch: 'gema-trocou' });
  assert.equal(res.code, 'CONFLICT');
  assert.deepEqual(res.details.failed.map((f) => [f.index, f.status, f.reason, f.skill, f.gem, f.gem_index]), [[1, 'unresolved', 'GEM_NOT_IN_TARGET', 'Herald of Ash', target, N]]);
  assert.equal(await revCount(), n, 'nada foi gravado');
  assert.equal(await headOf('gema-trocou'), swapped);
  const none = await call('run_scenario_matrix', { build: gb, branch: 'gema-trocou', scenarios: ['map'], experiment: exp.experiment, candidates: ['c1'] });
  const bad = none.rows.find((r) => r.kind === 'candidate').cells[0];
  assert.equal(bad.status, 'invalid');
  assert.ok(bad.reasons.some((t) => t.includes('GEM_NOT_IN_TARGET') && t.includes(target)), JSON.stringify(bad));
});

// ---- The version graph names the gem a recorded change took out or swapped (D35, seen in PR #33) ----
// The recorded change keeps only the position; the name is read from the revision it was recorded on.
await test('grafo de versões: a lista de mudanças diz qual gema saiu e qual entrou, com o grupo e a skill da revisão em que a mudança foi gravada', async () => {
  const ice = one(g1, 'Herald of Ice');
  const ash = one(g1, 'Herald of Ash');
  // On the import (r1): out at N, then the gem now at N swapped (positions follow the list's own earlier change).
  const first = await call('apply_build_changes', { build: gb, revision: 'r1', changes: [{ type: 'remove_gem', group: ash.index, gem_index: N }, { type: 'set_gem', group: ash.index, gem_index: N, gem: 'Deliberation' }], save: true, branch: 'grafo' });
  const after1 = without(ashNames, N).map((x, i) => (i === N - 1 ? 'Deliberation' : x));
  assert.deepEqual(gemsOf(await ashOf(first.revision.id)), after1);
  // On that lab revision: a group out moves Herald of Ash one number down, then a gem of it out by position.
  const second = await call('apply_build_changes', { build: gb, branch: 'grafo', changes: [{ type: 'remove_skill_group', group: ice.index }, { type: 'remove_gem', group: ash.index - 1, gem_index: BEFORE_N }], save: true });
  const graph = await call('list_build_branches', { build: gb });
  const lines = (id) => graph.revisions.find((r) => r.id === id);
  assert.deepEqual(lines(first.revision.id).change_list, [`- ${ashNames[N - 1]} (group ${ash.index}, Herald of Ash)`, `${ashNames[N]} -> Deliberation (group ${ash.index}, Herald of Ash)`]);
  assert.deepEqual(lines(second.revision.id).change_list, [`- skill group ${ice.index} (${gemsOf(ice).join(' + ')})`, `- ${after1[BEFORE_N - 1]} (group ${ash.index - 1}, Herald of Ash)`]);
  // The same line the save itself answered, and no name left unread.
  assert.deepEqual(lines(first.revision.id).change_list, first.changes.map((c) => c.text));
  assert.deepEqual(lines(second.revision.id).change_list, second.changes.map((c) => c.text));
  assert.equal(lines(first.revision.id).gem_names_unread, undefined);
  // Revisions recorded before (the earlier cases): every gem a position names is read, and each line is the save's.
  assert.deepEqual(lines(gemaRm).change_list, [`- ${ashNames[N - 1]} (group ${ash.index}, Herald of Ash)`]);
  for (const r of graph.revisions) {
    assert.equal(r.gem_names_unread, undefined, `${r.id}: ${JSON.stringify(r.gem_names_unread)}`);
    assert.ok(!r.change_list.some((l) => /^- gem \d|^gem \d+ ->/.test(l)), `${r.id}: ${JSON.stringify(r.change_list)}`);
  }
});

await test('grafo de versões: o arquivo de uma revisão gravada pelo laboratório tem os grupos e as gemas na ordem em que o PoB2 os calcula', async () => {
  // The graph reads a lab revision's groups from its file (written by PoB2 right after the changes) instead of loading
  // PoB2 for it: the file must list them as PoB2 calculates them. Every revision it reads that way here: the parent, with
  // recorded changes, of a revision whose changes name a skill group.
  const all = (await call('list_build_branches', { build: gb })).revisions;
  const named = new Set(['set_gem', 'remove_gem', 'set_main_skill', 'set_full_dps', 'remove_group']);
  const ops = (id) => copilot.engine.listBranches(gb).revisions.find((r) => r.id === id).changes || [];
  const read = new Set(all.filter((r) => r.parents[0] && ops(r.id).some((op) => named.has(op.op)) && ops(r.parents[0]).length).map((r) => r.parents[0]));
  assert.ok(read.size >= 10, String(read.size));
  for (const r of all.filter((x) => read.has(x.id))) {
    const sets = copilot.engine.xmlFacts(gb, { revision: r.id }).skillSets;
    const file = (sets.find((s) => s.active) || sets[0]).groups.map((g) => g.gems.map((x) => x.name));
    assert.deepEqual(file, (await groupsAt(r.id)).map(gemsOf), r.id);
  }
});

await copilot.shutdown();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} ok, ${failed} falharam`);
process.exit(failed ? 1 : 0);
