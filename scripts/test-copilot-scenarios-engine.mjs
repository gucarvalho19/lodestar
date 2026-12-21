// Theorycrafting scenarios over the real PoB2 headless (D35): hypothetical modifiers (PoB2's Custom Modifiers box),
// named scenarios and the scenario matrix, the Configuration option list, a build from scratch and progression by
// milestones. Needs LODESTAR_POB_PATH (the PoB2 folder); skips with a warning without it. Nothing here asserts a game
// number: only relations PoB2 itself produces (a recognized modifier moves the number, an unread one does not).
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
  console.warn(`AVISO: test:copilot-scenarios-engine pulado. Defina LODESTAR_POB_PATH com a pasta do Path of Building 2 (PoE2)${POB ? ` (inválida: ${validatePobPath(POB).message})` : ''}.`);
  process.exit(0);
}

const { createCopilot } = require('../main/src/copilot/index.cjs');
const { ENEMY_PRESETS, CONDITION_PRESETS } = require('../main/src/copilot/lab/scenarios.cjs');
const { fixtureBuild, questModel } = await import('./copilot-fixture-build.mjs');
// PoB2 0.27.0 and newer have the campaign quest rewards as tree nodes; older ones as Configuration options (D36).
const NEW_QUEST_MODEL = questModel(POB).newModel;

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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-copilot-scenarios-'));
const FIX = path.join(ROOT, 'scripts', 'fixtures', 'copilot');
const item = (name) => fs.readFileSync(path.join(FIX, 'items', name), 'utf8');
const copilot = createCopilot({ dataDir: path.join(TMP, 'data'), pobPath: POB, engineOptions: { discover: false }, market: false, knowledge: false });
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
const dps = (s) => s.stats.offense.primary.value;

let build;
let baseline;

await test('importa a build e mede a base', async () => {
  const out = await call('import_build', { input: fs.readFileSync(path.join(FIX, 'builds', 'ranger-deadeye.xml'), 'utf8'), name: 'Cenarios Deadeye' });
  build = out.build.id;
  baseline = await call('calc_stats', {});
  assert.ok(dps(baseline) > 0);
});

// ---- 1. hypothetical modifiers ----------------------------------------------------------------------------------------
await test('modificador reconhecido muda o número; o não reconhecido volta marcado e não conta', async () => {
  const out = await call('apply_build_changes', { changes: [{ type: 'custom_modifiers', lines: ['50% more Damage', '+100 to maximum Life', 'Banana for everyone', '10% increased Attack Speed while riding a unicorn'] }] });
  assert.equal(out.saved, false);
  assert.equal(out.hypothetical.active, true);
  assert.deepEqual(out.hypothetical.lines, ['50% more Damage', '+100 to maximum Life'], 'só as linhas lidas entram na build simulada');
  const byLine = Object.fromEntries(out.hypothetical.modifiers.map((m) => [m.line, m]));
  assert.equal(byLine['50% more Damage'].status, 'recognized');
  assert.equal(byLine['Banana for everyone'].status, 'unsupported');
  assert.equal(byLine['Banana for everyone'].reason, 'NOT_RECOGNIZED');
  assert.equal(byLine['10% increased Attack Speed while riding a unicorn'].status, 'unsupported', 'linha lida pela metade não é contada');
  assert.equal(byLine['10% increased Attack Speed while riding a unicorn'].reason, 'PARTLY_RECOGNIZED');
  assert.ok(out.primary.pct > 40 && out.primary.pct < 60, `50% more Damage medido pelo PoB2: ${out.primary.pct}%`);
  assert.ok(out.after.life > out.before.life);
  assert.ok(out.warnings.some((w) => w.startsWith('MODIFIER_NOT_VERIFIED') && /not verified/.test(w)));
  assert.ok(out.warnings.some((w) => w.startsWith('HYPOTHETICAL')));
  assert.match(out.summary, /HYPOTHETICAL/);
  const again = await call('calc_stats', {});
  assert.equal(dps(again), dps(baseline), 'a build do jogador não mudou');
});

await test('só linhas não lidas: nenhum número muda e nada é marcado como ativo', async () => {
  const out = await call('apply_build_changes', { changes: [{ type: 'custom_modifiers', lines: ['Banana for everyone'] }] });
  assert.equal(out.applied, 0);
  assert.equal(out.hypothetical.active, false);
  assert.equal(out.primary.pct, 0);
  assert.equal(out.changes[0].reason, 'NO_MODIFIER_RECOGNIZED');
  assert.equal(out.hypothetical.modifiers[0].status, 'unsupported');
});

await test('hipotético nunca vai para a main: salva em branch, fica marcado e o merge é recusado', async () => {
  const refused = await fail('apply_build_changes', { changes: [{ type: 'custom_modifiers', lines: ['50% more Damage'] }], save: true, branch: 'main' });
  assert.equal(refused.code, 'CONFLICT');
  assert.equal(refused.details.reason, 'hypothetical-on-main');
  const saved = await call('apply_build_changes', { changes: [{ type: 'custom_modifiers', lines: ['50% more Damage'] }], save: true, branch: 'e-se', label: 'E se +50% de dano' });
  assert.equal(saved.saved, true);
  assert.equal(saved.revision.branch, 'e-se');
  const graph = await call('list_build_branches', {});
  assert.equal(graph.current_branch, 'main', 'a branch atual continua a main');
  const rev = graph.revisions.find((r) => r.id === saved.revision.id);
  assert.deepEqual(rev.hypothetical, ['50% more Damage']);
  assert.ok(!graph.revisions.find((r) => r.id === 'r1').hypothetical?.length);
  const diff = await call('diff_build_revisions', { a: 'r1', b: saved.revision.id });
  assert.deepEqual(diff.b.hypothetical, ['50% more Damage']);
  for (const mode of ['reapply', 'adopt']) {
    const merge = await fail('merge_build_branch', { from: 'e-se', into: 'main', mode });
    assert.equal(merge.details?.reason, 'hypothetical-on-main', `merge ${mode}`);
  }
  const still = await call('calc_stats', {});
  assert.equal(dps(still), dps(baseline));
});

await test('linha hipotética que o PoB2 não lê impede a gravação: a revisão guardaria só parte do pedido', async () => {
  const before = await call('list_build_branches', {});
  const res = await fail('apply_build_changes', { changes: [{ type: 'custom_modifiers', lines: ['50% more Damage', 'Banana for everyone'] }], save: true, branch: 'e-se-parcial' });
  assert.equal(res.code, 'CONFLICT');
  assert.equal(res.details.reason, 'changes-not-applied');
  assert.equal(res.details.failed.length, 1);
  const [f] = res.details.failed;
  assert.deepEqual([f.index, f.type, f.status, f.reason], [1, 'custom_modifiers', 'partial', 'MODIFIER_NOT_VERIFIED']);
  assert.deepEqual(f.lines, [{ line: 'Banana for everyone', reason: 'NOT_RECOGNIZED' }]);
  const after = await call('list_build_branches', {});
  assert.equal(after.revisions.length, before.revisions.length, 'nenhuma revisão');
  assert.deepEqual(after.branches.map((b) => b.name), before.branches.map((b) => b.name), 'nenhuma branch');
});

// ---- 3. configuration options -----------------------------------------------------------------------------------------
await test('get_simulation_options lista as opções do PoB2 para a build, com valores possíveis', async () => {
  const out = await call('get_simulation_options', {});
  assert.ok(out.total > 100, `opções do PoB2: ${out.total}`);
  assert.ok(out.relevant > 0 && out.relevant < out.total, 'só parte é relevante para esta build');
  assert.ok(out.options.every((o) => o.key && o.type && o.relevant !== false));
  assert.ok(out.sections.length >= 3);
  const boss = (await call('get_simulation_options', { keys: ['enemyIsBoss', 'opcaoQueNaoExiste'] }));
  const opt = boss.options.find((o) => o.key === 'enemyIsBoss');
  assert.equal(opt.type, 'list');
  assert.ok(opt.options.some((x) => x.value === 'Pinnacle'));
  assert.deepEqual(boss.unknown_keys, ['opcaoQueNaoExiste']);
  const search = await call('get_simulation_options', { search: 'shock' });
  assert.ok(search.options.length > 0 && search.options.every((o) => /shock/i.test(`${o.key} ${o.label} ${o.tooltip || ''}`)));
});

// ---- 2. named scenarios and the matrix -----------------------------------------------------------------------------------
await test('toda chave de configuração dos presets existe no PoB2 do jogador', async () => {
  const keys = new Set();
  for (const p of [...ENEMY_PRESETS, ...CONDITION_PRESETS]) for (const k of Object.keys(p.pob_config || {})) keys.add(k);
  assert.ok(keys.size >= CONDITION_PRESETS.length);
  const list = [...keys];
  const unknown = [];
  for (let i = 0; i < list.length; i += 40) unknown.push(...((await call('get_simulation_options', { keys: list.slice(i, i + 40), limit: 200 })).unknown_keys || []));
  assert.deepEqual(unknown, [], 'presets com chave que o PoB2 não tem');
  const listed = await call('list_scenarios', {});
  assert.deepEqual(listed.enemies.map((e) => e.id), ENEMY_PRESETS.map((e) => e.id));
  assert.equal(listed.conditions.length, CONDITION_PRESETS.length);
});

let matrix;
await test('save_scenario confere as chaves; run_scenario_matrix mede a build em vários cenários de uma vez', async () => {
  const bad = await fail('save_scenario', { scenario: { name: 'Chave errada', pob_config: { conditionEnemyBanana: true } } });
  assert.equal(bad.details.reason, 'unknown-config-key');
  const saved = await call('save_scenario', { scenario: { name: 'Pináculo com carga', enemy: 'pinnacle', conditions: ['frenzy_charges'], note: 'teste' } });
  assert.equal(saved.scenario.created_by, 'player', 'sem o portão do agente, quem salva é o jogador');
  assert.equal((await call('list_scenarios', {})).saved.length, 1);

  matrix = await call('run_scenario_matrix', {
    scenarios: ['map', 'pinnacle', 'Pináculo com carga', { name: 'Ato 3', enemy: 'campaign', level: 40 }, { name: 'E se +50% dano', enemy: 'map', custom_modifiers: ['50% more Damage', 'Banana for everyone'] }],
    variants: [{ title: 'Com +100 de vida', changes: [{ type: 'custom_modifiers', lines: ['+100 to maximum Life'] }] }],
  });
  assert.match(matrix.matrix, /^mx-[a-z0-9]+$/);
  assert.deepEqual(matrix.view, { type: 'scenario_matrix', build, matrix: matrix.matrix });
  assert.equal(matrix.scenarios.length, 5);
  assert.equal(matrix.rows.length, 2);
  assert.equal(matrix.hypothetical, true);
  const [map, pinnacle, saved2, act3, whatIf] = matrix.scenarios;
  assert.equal(map.origin, 'preset');
  assert.equal(saved2.origin, 'saved');
  assert.equal(act3.campaign.enemy_level, 40);
  assert.ok(act3.campaign.resistance_penalty <= 0);
  assert.equal(whatIf.hypothetical, true);
  assert.equal(whatIf.status, 'unsupported', 'cenário com linha não lida fica como não verificado');
  assert.deepEqual(whatIf.modifiers.map((m) => m.status), ['recognized', 'unsupported']);
  assert.equal(pinnacle.enemy.enemyIsBoss, 'Pinnacle');
  // Células com linha não lida também foram medidas pelo PoB2: contam como medidas, à parte como não verificadas.
  const cells = matrix.rows.flatMap((r) => r.cells);
  const unread = cells.filter((c) => c.status === 'unsupported').length;
  assert.equal(unread, 2, 'a coluna do cenário com linha não lida, nas duas linhas');
  assert.deepEqual(matrix.counts, { cells: 10, measured: 10, not_verified: 2, not_measured: 0 });
  assert.match(matrix.summary, /^10 of 10 cells measured by PoB2, 2 of them not verified/);

  const base = matrix.rows[0];
  assert.equal(base.kind, 'base');
  assert.ok(base.cells.every((c) => c.damage > 0 && c.ehp > 0));
  assert.equal(base.cells[0].damage, Math.round(dps(baseline) * 10) / 10, 'a coluna de mapa é a build como as outras ferramentas medem');
  assert.ok(base.cells[1].damage < base.cells[0].damage, 'o PoB2 dá menos dano contra o chefe pináculo');
  assert.ok(base.cells[1].vs_reference.damage_pct < 0);
  assert.ok(base.cells[4].vs_reference.damage_pct > 40, 'o modificador lido do cenário hipotético entrou no número');
  const variant = matrix.rows[1];
  assert.deepEqual(variant.hypothetical, ['+100 to maximum Life']);
  assert.ok(variant.cells.every((c, i) => c.life > base.cells[i].life), 'a variante é medida em cada cenário');
  assert.ok(variant.cells.every((c) => c.vs_base && c.vs_base.damage_pct === 0));
  assert.ok(matrix.notes.some((n) => /hypothetical/.test(n)));

  const again = await call('get_scenario_matrix', { matrix: matrix.matrix });
  assert.deepEqual(again.rows, matrix.rows, 'a tela lê de novo a mesma matriz pelo id');
  const listed = await call('get_scenario_matrix', { list: true });
  assert.deepEqual(listed.matrices.map((m) => m.id), [matrix.matrix]);
  assert.equal(listed.matrices[0].hypothetical, true);
  assert.equal(dps(await call('calc_stats', {})), dps(baseline), 'a matriz não mudou a build nem a configuração salva');
});

await test('apply_build_changes e run_experiment aceitam um cenário; candidato com linha não lida é "não verificado"', async () => {
  const boss = await call('apply_build_changes', { changes: [{ type: 'custom_modifiers', lines: ['20% more Damage'] }], scenario: 'pinnacle' });
  assert.equal(boss.scenario.name, 'pinnacle');
  assert.equal(boss.before.primary_dps.value, matrix.rows[0].cells[1].damage, 'o "antes" é a build no cenário pedido');
  assert.ok(boss.primary.pct > 15 && boss.primary.pct < 25);
  const exp = await call('run_experiment', {
    title: 'Hipóteses no pináculo',
    scenario: { enemy: 'pinnacle', conditions: ['frenzy_charges'] },
    candidates: [
      { title: 'Mais dano', changes: [{ type: 'custom_modifiers', lines: ['30% more Damage'] }] },
      { title: 'Linha não lida', changes: [{ type: 'custom_modifiers', lines: ['Banana for everyone'] }] },
    ],
  });
  assert.equal(exp.status, 'done');
  assert.equal(exp.hypothetical, true);
  assert.equal(exp.scenario.definition.enemy, 'pinnacle');
  const [c1, c2] = exp.candidates;
  assert.equal(c1.status, 'simulated');
  assert.deepEqual(c1.hypothetical, ['30% more Damage']);
  assert.ok(c1.damage_change_pct > 25 && c1.damage_change_pct < 35);
  assert.equal(c2.status, 'unsupported');
  assert.equal(c2.modifiers[0].reason, 'NOT_RECOGNIZED');
  assert.ok(c2.reasons.some((r) => /not verified/.test(r)));
  const mx = await call('run_scenario_matrix', { scenarios: ['map', 'pinnacle'], experiment: exp.experiment, candidates: ['c1'] });
  assert.deepEqual(mx.rows.map((r) => r.kind), ['base', 'candidate']);
  assert.ok(mx.rows[1].cells.every((c) => c.vs_base.damage_pct > 25));
  const del = await call('delete_scenario', { name: 'Pináculo com carga' });
  assert.equal(del.deleted.name, 'Pináculo com carga');
  assert.equal((await fail('delete_scenario', { name: 'pinnacle' })).ok, false, 'preset não se apaga');
});

// ---- 5. progression by milestones --------------------------------------------------------------------------------------
await test('simulate_progression mede a build por marcos, com as hipóteses declaradas', async () => {
  const out = await call('simulate_progression', { levels: [20, 40, 60, 80] });
  assert.deepEqual(out.milestones.map((m) => m.level), [20, 40, 60, 80, 97]);
  assert.ok(out.milestones.every((m) => m.status === 'simulated'));
  const target = out.milestones.at(-1);
  assert.equal(target.phase, 'target');
  assert.equal(target.metrics.primary_dps.value, Math.round(dps(baseline) * 10) / 10);
  const early = out.milestones.slice(0, 4);
  for (const m of early) {
    assert.equal(m.metrics.level, m.level);
    assert.equal(m.passives.basis, 'pob_rule');
    assert.equal(m.passives.budget, m.passives.level_points + m.passives.quest_points);
    assert.equal(m.passives.level_points, m.level - 1);
    assert.ok(m.passives.points <= m.passives.budget && m.passives.points < m.passives.of_target);
    assert.equal(m.gear.mode, 'none');
    assert.equal(m.gear.equipped, 0, 'sem itens informados, o marco é medido sem equipamento');
    assert.ok(m.problems.some((p) => p.startsWith('NO_WEAPON')), 'dano 0 sem arma é dito, não escondido');
  }
  assert.ok(early[0].passives.points < early[1].passives.points && early[1].passives.points < early[3].passives.points);
  assert.ok(early[0].metrics.life < early[1].metrics.life && early[1].metrics.life < early[3].metrics.life, 'a vida cresce com o nível');
  assert.equal(early[0].phase, 'campaign');
  assert.equal(early[0].enemy.level, 20);
  assert.ok(early[0].gems.lowered.length > 0, 'as gemas descem para o nível que o personagem usa');
  const topics = Object.fromEntries(out.hypotheses.map((h) => [h.topic, h]));
  assert.equal(topics.passive_order.basis, 'heuristic');
  assert.match(topics.passive_order.text, /NOT known/);
  assert.equal(topics.gear.basis, 'none');
  assert.match(topics.gear.text, /WITHOUT EQUIPMENT/);
  assert.equal(topics.ascendancy_points.basis, 'heuristic');
  assert.equal(dps(await call('calc_stats', {})), dps(baseline), 'nada foi salvo');
});

await test('marcos com itens do jogador, equipamento do alvo e ordem de passivas informada', async () => {
  // A notable the build really has (read from PoB2), and one it does not have.
  const tree = (await copilot.engine.snapshot(build, { withTree: true })).tree;
  const mine = tree.notables.at(-1);
  const out = await call('simulate_progression', {
    milestones: [
      { level: 30, items: [{ item_text: item('anel-vida-resist.txt') }], passive_points: 20, ascendancy_points: 0 },
      { level: 70, gear: 'target_usable' },
    ],
    passive_order: [mine.name, 'Passiva Que Não Existe'],
  });
  assert.ok(out.warnings.some((w) => w.startsWith('PASSIVE_ORDER_UNRESOLVED') && /Passiva Que Não Existe/.test(w)), 'o que não foi achado é dito');
  const [m30, m70] = out.milestones;
  assert.equal(m30.passives.basis, 'given');
  assert.ok(m30.passives.points <= 20);
  assert.equal(m30.ascendancy.basis, 'given');
  assert.equal(m30.ascendancy.points, 0);
  assert.equal(m30.gear.equipped, 1);
  assert.equal(m30.gear.added[0].status, 'applied');
  assert.equal(m70.gear.mode, 'target_usable');
  assert.ok(m70.gear.equipped > 0 && m70.gear.kept_from_target.every((x) => !x.above_level));
  assert.equal(out.hypotheses.find((h) => h.topic === 'passive_order').basis, 'given + heuristic');
  assert.equal(out.hypotheses.find((h) => h.topic === 'gear').basis, 'given');
});

// ---- 4. a build from scratch ---------------------------------------------------------------------------------------------
await test('create_build: build vazia válida do PoB2, montada só com mudanças estruturadas e medida', async () => {
  const classes = await call('list_build_classes', {});
  const ranger = classes.classes.find((c) => c.name === 'Ranger');
  assert.ok(ranger && ranger.ascendancies.includes('Deadeye'));
  assert.ok(classes.tree_version);
  const noClass = await fail('create_build', { class: 'Bardo' });
  assert.equal(noClass.details.reason, 'unknown-class');
  assert.ok(noClass.details.classes.length === classes.classes.length);
  const noAsc = await fail('create_build', { class: 'Ranger', ascendancy: 'Titan' });
  assert.equal(noAsc.details.reason, 'unknown-ascendancy');

  const made = await call('create_build', { class: 'Ranger', level: 30, name: 'Do zero' });
  const id = made.build.id;
  assert.notEqual(id, build);
  assert.equal(made.build.revision, 'r1');
  assert.equal(made.empty, true);
  const { quest_rewards: bornWith, ...fromScratch } = made.from_scratch;
  assert.deepEqual(fromScratch, { class: 'Ranger', ascendancy: null, level: 30, tree_version: classes.tree_version });
  if (NEW_QUEST_MODEL) assert.equal(bornWith.mode, 'nodes', 'num PoB2 com nós de quest, a build nasce com eles');
  else assert.equal(bornWith, undefined, 'num PoB2 com as recompensas na Configuração, nada muda');
  // Sem nome: o backend não escreve palavra de idioma nenhum (D21); a tela é quem escreve o nome padrão.
  const unnamed = await call('create_build', { class: 'Ranger', ascendancy: 'Deadeye', level: 12, activate: false });
  assert.equal(unnamed.build.name, 'Deadeye 12');
  assert.equal(unnamed.from_scratch.default_name, true);
  await call('delete_build', { build: unnamed.build.id });
  assert.ok(made.summary.life > 0);
  assert.equal(made.summary.main_skill, null);
  assert.equal((await call('list_builds', {})).active, id, 'a build nova vira a ativa');

  const out = await call('apply_build_changes', {
    changes: [
      { type: 'set_ascendancy', name: 'Deadeye' },
      { type: 'add_skill_group', gems: ['Lightning Spear', { gem: 'Fork' }], main: true },
      { type: 'add_skill_group', label: 'Aura', gems: ['Herald of Thunder'] },
      { type: 'allocate_passive', node: 'Lightning Rod', attribute: 'dex' },
      { type: 'equip_item', item_text: item('anel-vida-resist.txt') },
      { type: 'equip_item', item_text: item('botas-velocidade.txt') },
    ],
    save: true,
    branch: 'main',
    label: 'Montagem inicial',
  });
  assert.equal(out.applied, 6, JSON.stringify(out.changes));
  assert.equal(out.saved, true);
  assert.equal(out.revision.id, 'r2');
  assert.ok(out.after.life > out.before.life, 'o anel com vida entrou na conta');
  const summary = await call('get_build_summary', {});
  assert.equal(summary.ascendancy, 'Deadeye');
  assert.equal(summary.level, 30);
  assert.equal(summary.main_skill, 'Lightning Spear');
  const skills = await call('list_skills', {});
  assert.equal(skills.groups.length, 2);
  assert.deepEqual(skills.groups[0].gems.map((g) => g.name), ['Lightning Spear', 'Fork']);
  assert.ok(skills.groups[0].gems[0].level < 20, 'gema no nível que um personagem de nível 30 usa');
  const stats = await call('calc_stats', {});
  assert.equal(stats.stats.character_level, 30);
  assert.equal(stats.stats.defense.life, out.after.life);

  const bad = await call('apply_build_changes', { changes: [{ type: 'add_skill_group', gems: ['Gema Que Não Existe'] }, { type: 'set_ascendancy', name: 'Titan' }] });
  assert.equal(bad.applied, 0);
  assert.deepEqual(bad.changes.map((c) => c.reason), ['GEM_NOT_FOUND', 'UNKNOWN_ASCENDANCY']);

  const asc = await call('apply_build_changes', { changes: [{ type: 'set_ascendancy', name: 'Pathfinder' }, { type: 'remove_skill_group', group: 2 }], save: true, branch: 'main' });
  assert.equal(asc.applied, 2);
  assert.equal((await call('get_build_summary', {})).ascendancy, 'Pathfinder');
  assert.equal((await call('list_skills', {})).groups.length, 1);
});

await test('do zero com uma magia: o dano sai do PoB2 e a progressão funciona numa build criada aqui', async () => {
  const made = await call('create_build', { class: 'Sorceress', ascendancy: 'Stormweaver', level: 40, name: 'Magia do zero' });
  assert.equal(made.from_scratch.ascendancy, 'Stormweaver');
  const out = await call('apply_build_changes', { changes: [{ type: 'add_skill_group', gems: ['Spark'], main: true }], save: true, branch: 'main' });
  assert.equal(out.applied, 1);
  assert.ok(out.after.primary_dps.value > out.before.primary_dps.value, 'com a habilidade, o PoB2 mede dano');
  const prog = await call('simulate_progression', { levels: [10, 20] });
  assert.deepEqual(prog.milestones.map((m) => m.level), [10, 20, 40]);
  assert.ok(prog.milestones[0].metrics.primary_dps.value < prog.milestones[2].metrics.primary_dps.value, 'gema de nível menor, dano menor');
  const mx = await call('run_scenario_matrix', { scenarios: ['campaign:40', 'map'] });
  assert.equal(mx.scenarios[0].campaign.level, 40);
  const del = await call('delete_build', { build: made.build.id });
  assert.equal(del.scenario_matrices_removed, 1, 'as matrizes vão junto com a build');
});

await test('Full DPS que o PoB2 não consegue calcular: o dano é o da habilidade principal, igual em toda ferramenta', async () => {
  // Um suporte que dispara outra habilidade deixa o Full DPS do PoB2 0.26.0 sem número (chega como null). Antes isso
  // virava "FullDPS 0" na revisão salva enquanto a mesma revisão media o dano certo ao aplicar a mudança.
  const made = await call('create_build', { class: 'Sorceress', ascendancy: 'Stormweaver', level: 60, name: 'Full DPS sem número' });
  const out = await call('apply_build_changes', { changes: [{ type: 'add_skill_group', gems: ['Spark', 'Living Lightning I'], main: true }], save: true, branch: 'main' });
  assert.equal(out.applied, 1);
  assert.ok(out.after.primary_dps.value > 0, 'ao aplicar, o PoB2 mede dano');
  const stats = await call('calc_stats', {});
  const primary = stats.stats.offense.primary;
  assert.equal(primary.field, out.after.primary_dps.field, 'a revisão salva usa o mesmo campo que a mudança mediu');
  assert.equal(Math.round(primary.value * 10) / 10, out.after.primary_dps.value, 'e o mesmo número');
  const snap = await copilot.engine.snapshot(made.build.id, {});
  if (snap.raw.FullDPS === null) {
    assert.equal(primary.field, 'TotalDPS');
    assert.equal(stats.stats.offense.full_dps, null, 'sem número do PoB2 não é zero medido');
    assert.ok(stats.warnings.some((w) => /^FULL_DPS_NOT_A_NUMBER/.test(w)), 'e a resposta avisa');
  } else {
    console.log('     (este PoB2 calculou o Full DPS desta build; o caso sem número não se aplica)');
  }
  const prog = await call('simulate_progression', { levels: [30] });
  const target = prog.milestones.at(-1);
  assert.equal(target.phase, 'target');
  assert.deepEqual(target.metrics.primary_dps, out.after.primary_dps, 'a linha-alvo da progressão é a mesma medida');
  assert.equal(prog.milestones[0].metrics.primary_dps.field, target.metrics.primary_dps.field);
  await call('delete_build', { build: made.build.id });
});

// ---- 5b. Full DPS of a build from scratch (D35, decided by the owner on 2026-12-20) ------------------------------------
// A group Lodestar creates counts in Full DPS only while it is the main skill; another one only when asked for. Before
// this rule every new group counted, so an aura was listed and two damage skills were summed.
const fdRow = (out, group) => out.full_dps.groups.find((g) => g.group === group);
const fdView = (out) => out.full_dps.groups.map((g) => [g.group, g.skill, g.included, g.reason]);

await test('Full DPS de build do zero: só a principal conta; outra skill só com pedido explícito, e a marca segue a principal', async () => {
  const made = await call('create_build', { class: 'Sorceress', ascendancy: 'Stormweaver', level: 60, name: 'Full DPS do zero' });
  const id = made.build.id;
  // Uma skill de dano principal, um buff (sem dano) e uma segunda skill de dano.
  const built = await call('apply_build_changes', {
    changes: [
      { type: 'add_skill_group', gems: ['Spark'], main: true },
      { type: 'add_skill_group', gems: ['Archmage'] },
      { type: 'add_skill_group', gems: ['Arc'] },
    ],
    save: true,
    branch: 'main',
  });
  assert.equal(built.applied, 3, JSON.stringify(built.changes));
  assert.deepEqual(fdView(built), [
    [1, 'Spark', true, 'main'],
    [2, 'Archmage', false, 'not_main'],
    [3, 'Arc', false, 'not_main'],
  ]);
  assert.deepEqual(built.full_dps.counted, [1]);
  assert.deepEqual(built.full_dps.entries.map((e) => e.name), ['Spark'], 'o Full DPS do PoB2 tem só a Spark');
  assert.equal(built.after.primary_dps.sum_of, undefined, 'uma skill só: não é soma');
  const one = await call('calc_stats', {});
  assert.equal(one.stats.offense.primary.field, 'FullDPS');
  assert.ok(Math.abs(one.stats.offense.primary.value - one.stats.offense.combined_dps) < 0.01, 'o Full DPS é o da Spark sozinha');
  assert.deepEqual(one.full_dps.groups.map((g) => g.reason), ['main', 'not_main', 'not_main'], 'a revisão salva e lida de novo diz o mesmo');
  const sparkDps = one.stats.offense.primary.value;

  // Pedido explícito: a Arc passa a contar e o dano principal diz que é a soma de duas skills.
  const both = await call('apply_build_changes', { changes: [{ type: 'set_full_dps', group: 3, include_in_full_dps: true }], save: true, branch: 'main' });
  assert.equal(both.applied, 1);
  assert.deepEqual(fdView(both)[2], [3, 'Arc', true, 'explicit']);
  assert.equal(fdRow(both, 3).deals_damage, true, 'a Arc causa dano segundo o PoB2');
  assert.deepEqual(both.after.primary_dps.sum_of, ['Arc', 'Spark']);
  const arcDps = both.full_dps.entries.find((e) => e.name === 'Arc').dps;
  assert.ok(arcDps > 0);
  assert.ok(Math.abs(both.after.primary_dps.value - (sparkDps + arcDps)) < 0.5, `Full DPS = Spark + Arc (${both.after.primary_dps.value} vs ${sparkDps} + ${arcDps})`);
  const listed = await call('list_skills', {});
  assert.deepEqual(listed.groups.map((g) => [g.full_dps.included, g.full_dps.reason]), [[true, 'main'], [false, 'not_main'], [true, 'explicit']], 'a marca explícita fica na revisão');

  // Pedido explícito numa skill sem dano: conta, mas volta com aviso em vez de contar em silêncio.
  const buff = await call('apply_build_changes', { changes: [{ type: 'set_full_dps', group: 2, include_in_full_dps: true }] });
  assert.equal(fdRow(buff, 2).included, true);
  assert.equal(fdRow(buff, 2).deals_damage, false);
  assert.equal(fdRow(buff, 2).damage_reason, 'NO_DAMAGE_SKILL');
  assert.ok(buff.warnings.some((w) => w.startsWith("FULL_DPS_NO_DAMAGE: skill group 2 ('Archmage')")), JSON.stringify(buff.warnings));
  assert.ok(Math.abs(buff.after.primary_dps.value - both.after.primary_dps.value) < 0.01, 'o buff não soma nada ao Full DPS');
  const buffAtAdd = await call('apply_build_changes', { changes: [{ type: 'add_skill_group', gems: ['Archmage'], include_in_full_dps: true }] });
  assert.equal(fdRow(buffAtAdd, 4).reason, 'explicit');
  assert.ok(buffAtAdd.warnings.some((w) => w.startsWith('FULL_DPS_NO_DAMAGE: skill group 4')), 'o aviso vale também ao criar o grupo');

  // Troca da principal: a marca automática passa para o grupo novo e sai do antigo; a explícita fica.
  const swapAuto = await call('apply_build_changes', { revision: 'r2', changes: [{ type: 'set_main_skill', group: 3 }] });
  assert.deepEqual(fdView(swapAuto), [
    [1, 'Spark', false, 'not_main'],
    [2, 'Archmage', false, 'not_main'],
    [3, 'Arc', true, 'main'],
  ]);
  assert.ok(Math.abs(swapAuto.after.primary_dps.value - arcDps) < 0.5, 'o Full DPS passa a ser o da Arc');
  const swapExplicit = await call('apply_build_changes', { changes: [{ type: 'set_main_skill', group: 3 }] });
  assert.deepEqual(fdView(swapExplicit).map((r) => r.slice(2)), [[false, 'not_main'], [false, 'not_main'], [true, 'explicit']]);
  // Trocar as gemas de um grupo não liga nem desliga a marca automática (ela depende só de ser a principal).
  const gems = await call('apply_build_changes', { changes: [{ type: 'set_gem', group: 2, gem_index: 1, gem: 'Fireball' }] });
  assert.equal(fdRow(gems, 2).included, false);
  assert.equal(fdRow(gems, 2).reason, 'not_main');
  // null devolve o grupo à regra.
  const auto = await call('apply_build_changes', { changes: [{ type: 'set_full_dps', group: 3, include_in_full_dps: null }] });
  assert.deepEqual(fdView(auto).map((r) => r.slice(2)), [[true, 'main'], [false, 'not_main'], [false, 'not_main']]);
  await call('delete_build', { build: id });
});

await test('Full DPS de build importada: os grupos ficam como o jogador marcou; só o grupo novo segue a regra', async () => {
  const xml = fixtureBuild('mercenary-witchhunter', POB);
  const fx = await call('import_build', { input: xml, name: 'Full DPS importada', activate: false });
  const before = await call('list_skills', { build: fx.build.id });
  const stats = await call('calc_stats', { build: fx.build.id });
  // list_skills numbers the groups as PoB2 calculates them (D35 item e): every calculated group has its Full DPS row by
  // the same number calc_stats uses; the file group a passive grants that PoB2 folded into another is loaded false.
  const calculated = before.groups.filter((g) => g.loaded);
  assert.ok(calculated.every((g) => g.full_dps), JSON.stringify(before.groups.map((g) => g.full_dps)));
  assert.ok(before.groups.filter((g) => !g.loaded).every((g) => g.full_dps === null));
  assert.deepEqual(calculated.map((g) => [g.index, g.full_dps.included]), stats.full_dps.groups.map((r) => [r.group, r.included]), 'os mesmos grupos pelo mesmo número');
  assert.ok(before.groups.every((g) => g.full_dps === null || ['imported', 'item'].includes(g.full_dps.reason)), 'nenhum grupo importado segue a regra do Lodestar');
  // The marks are the player's: the file's includeInFullDPS, followed to the group PoB2 calculates from it.
  const marked = [...xml.matchAll(/<Skill\b[^>]*>/g)].map((m, i) => (/includeInFullDPS="true"/.test(m[0]) ? i + 1 : 0)).filter(Boolean);
  const pic = (await copilot.engine.snapshot(fx.build.id, {})).skill_groups;
  const inFull = new Set(calculated.filter((g) => g.full_dps.included).map((g) => g.index));
  assert.deepEqual(pic.groups.filter((g) => inFull.has(g.index)).map((g) => g.file_position), marked, 'as marcas são as do arquivo do jogador');
  assert.equal(stats.stats.offense.primary.sum_of, undefined);
  // Trocar a principal de uma build importada não mexe em marca nenhuma.
  const other = before.groups.find((g) => !g.main && g.enabled && g.full_dps?.reason === 'imported');
  const swap = await call('apply_build_changes', { build: fx.build.id, changes: [{ type: 'set_main_skill', group: other.index }] });
  assert.deepEqual(swap.full_dps.groups.map((g) => g.included), stats.full_dps.groups.map((g) => g.included));
  // Um grupo novo numa build importada é do Lodestar: fora do Full DPS por não ser o principal.
  const added = await call('apply_build_changes', { build: fx.build.id, changes: [{ type: 'add_skill_group', gems: ['Archmage'] }] });
  const last = added.full_dps.groups.at(-1);
  assert.deepEqual([last.skill, last.included, last.reason], ['Archmage', false, 'not_main']);
  assert.ok(Math.abs(added.after.primary_dps.value - added.before.primary_dps.value) < 0.01, 'o grupo novo não muda o dano da build');
  const back = await call('apply_build_changes', { build: fx.build.id, changes: [{ type: 'set_full_dps', group: other.index, include_in_full_dps: null }] });
  assert.equal(back.changes[0].reason, 'NOT_CREATED_BY_LODESTAR', 'não há regra automática para um grupo do jogador');
  await call('delete_build', { build: fx.build.id });
});

// ---- 5c. one skill group numbering (D35 item e) ------------------------------------------------------------------------
// PoB2 renumbers the skill groups of an imported build when it calculates it: it folds a group a passive or an item
// grants into the player's group with the same skill, adds the weapon's default attacks and drops granted groups. The
// number list_skills shows is PoB2's, so it is the group every change and Full DPS use; a group of the file PoB2 does not
// calculate is listed with loaded false and every change to it is refused. Observed the same in PoB2 0.26.0 and 0.27.0.
const GROUP_FIXTURES = {
  'ranger-deadeye': {
    main: 'Lightning Spear',
    // file position, reason, the group PoB2 folded it into
    unloaded: [['file:1', 'MERGED', 3], ['file:15', 'MERGED', 1], ['file:16', 'MERGED', 3], ['file:17', 'MERGED', 4]],
    granted: { 1: 'Tree:59913', 3: 'Default Attack', 4: 'Item:13:Sacred Flame, Shrine Sceptre', 14: 'Item:19:Dread Rosary, Absent Amulet', 15: 'Default Attack' },
  },
  'mercenary-witchhunter': {
    main: 'Permafrost Bolts',
    unloaded: [['file:12', 'MERGED', 2]],
    granted: { 1: 'Default Attack', 2: 'Tree:38601', 12: 'Explode' },
  },
};
const EXTRA_GEM = 'Elemental Focus';
const gemNames = (g) => g.gems.map((x) => x.name);

for (const [name, expected] of Object.entries(GROUP_FIXTURES)) {
  await test(`numeração única dos grupos (${name}): o número de list_skills é o grupo que as mudanças e o Full DPS usam; grupo fora do cálculo é recusado`, async () => {
    const fx = await call('import_build', { input: fixtureBuild(name, POB), name: `Grupos ${name}`, activate: false });
    const id = fx.build.id;
    const listed = await call('list_skills', { build: id });
    const loaded = listed.groups.filter((g) => g.loaded);
    const unloaded = listed.groups.filter((g) => !g.loaded);
    assert.deepEqual(loaded.map((g) => g.index), loaded.map((_, i) => i + 1), 'os grupos que o PoB2 calcula, na ordem dele');
    assert.deepEqual(listed.groups.slice(loaded.length), unloaded, 'os do arquivo fora do cálculo vêm depois');
    assert.deepEqual(unloaded.map((g) => [g.index, g.not_loaded.reason, g.not_loaded.merged_into ?? null]), expected.unloaded);
    assert.ok(unloaded.every((g) => g.file_position === Number(String(g.index).slice(5)) && g.full_dps === null && !g.main));
    assert.deepEqual(Object.fromEntries(loaded.filter((g) => g.granted_by).map((g) => [g.index, g.granted_by])), expected.granted, 'a origem do grupo concedido continua marcada');
    assert.deepEqual(listed.warnings.filter((w) => /^(SKILL_GROUPS_UNAVAILABLE|FILE_GROUPS_NOT_CHECKED)/.test(w)), []);

    // The main skill and Full DPS by the same number in list_skills, calc_stats and the snapshot.
    const stats = await call('calc_stats', { build: id });
    const snap = await copilot.engine.snapshot(id, {});
    const mainRow = loaded.find((g) => g.main);
    assert.equal(mainRow.index, snap.info.main_socket_group, 'a principal de list_skills é a do PoB2');
    assert.equal(mainRow.gems[0].name, expected.main);
    assert.equal(listed.main_skill, expected.main);
    assert.deepEqual(loaded.map((g) => [g.index, g.full_dps.included, g.full_dps.reason]), stats.full_dps.groups.map((r) => [r.group, r.included, r.reason]), 'Full DPS pelo mesmo número');
    const summary = await call('get_build_summary', { build: id });
    assert.deepEqual(summary.skill_groups.map((g) => [g.index, g.loaded, g.main]), listed.groups.map((g) => [g.index, g.loaded, g.main]), 'get_build_summary numera igual');

    // Through the tool: the main skill on every group and Full DPS flipped on every group, in one change list. Each change
    // names the group it found (its first gem), which must be the group list_skills showed under that number.
    const flip = await call('apply_build_changes', {
      build: id,
      changes: [...loaded.map((g) => ({ type: 'set_main_skill', group: g.index })), ...loaded.map((g) => ({ type: 'set_full_dps', group: g.index, include_in_full_dps: !g.full_dps.included }))],
    });
    assert.equal(flip.applied, loaded.length * 2, JSON.stringify(flip.changes.filter((c) => c.status !== 'applied')));
    loaded.forEach((g, i) => {
      assert.equal(flip.changes[i].text, `main skill = group ${g.index} (${g.gems[0].name})`);
      assert.ok(flip.changes[loaded.length + i].text.startsWith(`Full DPS, group ${g.index} (${g.gems[0].name}): `), flip.changes[loaded.length + i].text);
    });
    assert.equal(flip.full_dps.groups.find((r) => r.main).group, loaded.at(-1).index, 'a última troca de principal vale');
    for (const g of loaded) {
      const row = flip.full_dps.groups.find((r) => r.group === g.index);
      assert.equal(row.included, !g.full_dps.included, `Full DPS invertido no grupo ${g.index} (${g.gems[0].name})`);
    }

    // One gem more in every group, through the tool.
    const added = await call('apply_build_changes', { build: id, changes: loaded.map((g) => ({ type: 'set_gem', group: g.index, gem: EXTRA_GEM })) });
    assert.equal(added.applied, loaded.length, JSON.stringify(added.changes.filter((c) => c.status !== 'applied')));
    loaded.forEach((g, i) => assert.equal(added.changes[i].text, `+ ${EXTRA_GEM} (group ${g.index}, ${g.gems[0].name})`));

    // The same changes in the engine, to read every gem of the group each one found (after the change).
    const ops = [
      ...loaded.map((g) => ({ op: 'set_main_skill', group: g.index })),
      ...loaded.map((g) => ({ op: 'set_full_dps', group: g.index, mode: g.full_dps.included ? 'off' : 'on' })),
      ...loaded.map((g) => ({ op: 'set_gem', group: g.index, gem: EXTRA_GEM })),
    ];
    const raw = (await copilot.engine.applyChanges({ build: id, ops })).result.ops;
    loaded.forEach((g, i) => {
      assert.deepEqual(raw[i].detail.gems, gemNames(g), `set_main_skill ${g.index}: as gemas do grupo de list_skills`);
      assert.deepEqual(raw[loaded.length + i].detail.gems, gemNames(g), `set_full_dps ${g.index}`);
      assert.deepEqual(raw[2 * loaded.length + i].detail.gems, [...gemNames(g), EXTRA_GEM], `set_gem ${g.index}`);
    });

    // A group PoB2 does not calculate: refused with its reason, never sent to another group.
    const target = unloaded[0];
    const alone = await fail('apply_build_changes', { build: id, changes: [{ type: 'set_main_skill', group: target.index }] });
    assert.equal(alone.code, 'INVALID_ARGS');
    assert.deepEqual(alone.details.unresolved.map((u) => [u.group, u.reason, u.not_loaded]), [[target.index, 'GROUP_NOT_LOADED', target.not_loaded]]);
    assert.match(alone.error, new RegExp(`GROUP_NOT_LOADED: skill group ${target.index} .*group ${target.not_loaded.merged_into}`));
    const mixed = await call('apply_build_changes', { build: id, changes: [{ type: 'set_gem', group: target.index, gem: EXTRA_GEM }, { type: 'set_main_skill', group: mainRow.index }] });
    assert.equal(mixed.applied, 1);
    assert.deepEqual(mixed.changes.map((c) => c.text), [`main skill = group ${mainRow.index} (${expected.main})`], 'só a mudança válida foi aplicada');
    assert.ok(mixed.warnings.some((w) => w.startsWith(`CHANGE_UNRESOLVED: #1 set_gem group ${target.index} (GROUP_NOT_LOADED)`)), JSON.stringify(mixed.warnings));
    const saving = await fail('apply_build_changes', { build: id, changes: [{ type: 'set_full_dps', group: target.index, include_in_full_dps: true }, { type: 'set_main_skill', group: mainRow.index }], save: true, branch: 'recusa' });
    assert.equal(saving.code, 'INVALID_ARGS', 'com save nada é gravado');
    assert.equal((await call('list_revisions', { build: id })).revisions.length, 1);
    const mainFile = snap.skill_groups.groups.find((g) => g.index === mainRow.index).file_position;
    const refer = await fail('apply_build_changes', { build: id, changes: [{ type: 'remove_skill_group', group: `file:${mainFile}` }] });
    assert.equal(refer.details.unresolved[0].reason, 'GROUP_REF_LOADED', 'um file:N que o PoB2 calcula aponta o número a usar');
    assert.equal(refer.details.unresolved[0].use, mainRow.index);
    const swap = await fail('simulate_gem_swap', { build: id, group: target.index, new_gem: EXTRA_GEM });
    assert.equal(swap.details.reason, 'GROUP_NOT_LOADED');
    const sup = await fail('optimize_supports', { build: id, group: target.index });
    assert.equal(sup.details.reason, 'GROUP_NOT_LOADED');
    assert.equal((await fail('apply_build_changes', { build: id, changes: [{ type: 'set_main_skill', group: 'Lightning Spear' }] })).code, 'INVALID_ARGS');

    // Saved: the revision PoB2 writes keeps the group under the same number, with the same gems.
    const other = loaded.find((g) => !g.main && !g.granted_by && g.enabled);
    const saved = await call('apply_build_changes', { build: id, changes: [{ type: 'set_main_skill', group: other.index }, { type: 'set_full_dps', group: other.index, include_in_full_dps: true }], save: true, branch: 'grupos' });
    assert.equal(saved.saved, true);
    const again = await call('list_skills', { build: id, revision: saved.revision.id });
    const savedRow = again.groups.find((g) => g.main);
    assert.equal(savedRow.index, other.index, 'a principal salva é o grupo escolhido, pelo mesmo número');
    assert.deepEqual(gemNames(savedRow), gemNames(other));
    assert.deepEqual([savedRow.full_dps.included, savedRow.full_dps.reason], [true, 'explicit'], 'a marca salva fica no mesmo grupo');
    assert.deepEqual(again.groups.filter((g) => g.loaded).map((g) => [g.index, gemNames(g)]), loaded.map((g) => [g.index, gemNames(g)]), 'os outros grupos também');
    await call('delete_build', { build: id });
  });
}

// ---- 6. campaign quest rewards in milestones and in a build from scratch (both quest reward models) -------------------
await test('marcos tiram as recompensas de quest dos atos seguintes, com o mesmo efeito nos dois modelos do PoB2', async () => {
  // The fixture loaded as the same character in every PoB2: corrected (modifier group) where the rewards are tree nodes.
  const imp = await call('import_build', { input: fixtureBuild('ranger-deadeye', POB), name: 'Quest nos marcos' });
  const at = async (level, extra = {}) => (await call('simulate_progression', { levels: [level], ...extra }));
  const p5 = await at(5);
  const all5 = (await at(5, { quest_rewards: false })).milestones[0];
  const m5 = p5.milestones[0];
  assert.equal(m5.quest_rewards_off, 16, 'no nível 5 só a recompensa de Clearfell (área 2) já veio');
  assert.equal(all5.quest_rewards_off, 0);
  // Blackjaw +10% fire, Ngamahu +5% fire and Seven Pillars +5% all leave; Clearfell's +10% cold stays.
  assert.equal(all5.metrics.resists.fire - m5.metrics.resists.fire, 20);
  assert.equal(all5.metrics.resists.cold - m5.metrics.resists.cold, 10);
  assert.ok(all5.metrics.life > m5.metrics.life, 'Candlemass e o frasco de vida ficam para depois');
  assert.ok(all5.metrics.spirit_unreserved - m5.metrics.spirit_unreserved >= 99, 'os três crânios de Espírito (+100) ficam para depois');
  assert.ok(all5.metrics.mana > m5.metrics.mana);
  // The fixture's tree (0_5) has 4 allocated nodes cut off from the class start: a real warning in both PoB2 versions.
  assert.ok(p5.warnings.some((w) => /^UNREACHABLE_NODES: 4 /.test(w)), JSON.stringify(p5.warnings));
  const p60 = await at(60);
  assert.equal(p60.milestones[0].quest_rewards_off, 3, 'no nível 60 faltam as quests acima da área 60');
  const hyp = p5.hypotheses.find((h) => h.topic === 'quest_rewards');
  if (NEW_QUEST_MODEL) {
    assert.match(hyp.text, /Quest rewards \(Lodestar\)/, 'diz onde as recompensas foram tiradas');
    assert.match(hyp.text, /PoB2 0\.26\.0 listed/, 'e de onde vem o nível de cada quest');
  } else {
    assert.match(hyp.text, /PoB2 Configuration/);
  }
  await call('delete_build', { build: imp.build.id });
});

await test('build do zero: recompensas de quest padrão alocadas, contadas nos marcos e aviso sem "build antiga"', async () => {
  const made = await call('create_build', { class: 'Sorceress', ascendancy: 'Stormweaver', level: 30, name: 'Quest do zero' });
  const id = made.build.id;
  const summary = await call('get_build_summary', {});
  assert.equal(summary.quest_rewards, undefined, 'a build nova não leva o aviso de recompensas');
  assert.ok(!summary.warnings.some((w) => w.startsWith('QUEST_REWARDS_')));
  if (!NEW_QUEST_MODEL) {
    assert.equal(made.from_scratch.quest_rewards, undefined);
    assert.doesNotMatch(made.next, /quest/);
    await call('delete_build', { build: id });
    return;
  }
  const born = made.from_scratch.quest_rewards;
  assert.equal(born.mode, 'nodes');
  assert.equal(born.allocated.length, 9, 'as 9 recompensas que a Configuração do PoB2 antigo contava por padrão');
  assert.ok(born.allocated.every((r) => r.node && r.lines.length));
  assert.match(made.next, /9 campaign quest reward nodes/);
  const preview = await call('apply_quest_rewards', {});
  assert.equal(preview.applicable, false, 'apply_quest_rewards não tem o que somar');
  assert.equal(preview.status, 'OK');
  const prog = await call('simulate_progression', { levels: [10, 20] });
  assert.deepEqual(prog.milestones.map((m) => m.quest_rewards_off), [8, 6, undefined]);
  assert.match(prog.hypotheses.find((h) => h.topic === 'quest_rewards').text, /quest reward nodes of the tree/);
  assert.ok(!prog.warnings.some((w) => w.startsWith('UNREACHABLE_NODES')), 'os nós de quest ficam fora da árvore da classe e não são nós desconectados');
  assert.ok(prog.milestones[0].metrics.life < prog.milestones[1].metrics.life);
  // Taking the quest nodes off a build created here: the warning comes back, but not as "a build from before 0.27.0".
  const off = await call('apply_build_changes', { changes: born.allocated.map((r) => ({ type: 'deallocate_passive', node: r.node })), save: true, branch: 'main' });
  assert.equal(off.applied, 9, JSON.stringify(off.changes));
  const after = await call('get_build_summary', {});
  assert.equal(after.quest_rewards.code, 'QUEST_REWARDS_NOT_ALLOCATED');
  assert.equal(after.quest_rewards.evidence, 'no_quest_nodes');
  assert.equal(after.quest_rewards.legacy, false, 'a tela escreve o motivo sem dizer que a build é antiga');
  const line = after.warnings.find((w) => w.startsWith('QUEST_REWARDS_NOT_ALLOCATED: '));
  assert.match(line, /is not from before PoB2 0\.27\.0/);
  await call('delete_build', { build: id });
});

await copilot.shutdown();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} ok, ${failed} falharam`);
process.exit(failed ? 1 : 0);
