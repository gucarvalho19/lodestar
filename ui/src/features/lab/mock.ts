// Simulated answers of the lab tools for the browser (`npm run ui:dev`). Everything is invented: names, passives,
// gems, items and numbers are not game data (CLAUDE.md: clean-room and GGG rules). The shapes follow
// main/src/copilot/tools/lab-tools.cjs and lab/lab.cjs (see ./types.ts). This file plays the backend: it may derive
// its invented numbers; the screens never do.
import { registerMockTools, type MockToolContext } from '@/lib/bridge-mock';
import type { Args } from '@/lib/bridge';
import type {
  BranchRow,
  CandidateFull,
  CandidateRow,
  Decision,
  Delta,
  Experiment,
  ExperimentBrief,
  GraphRevision,
  Headline,
  Judgment,
  MatrixCell,
  ScenarioMatrix,
} from './types';

const SOURCE = 'PoB2 · simulado';
const STORE = 'copilot build store';
const now = () => new Date().toISOString();
const minsAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const round = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
const fail = (code: string, error: string) => ({ code, error });
const ASSUMPTIONS = { context: 'MAP' };

// ---- scenario matrix (invented: one build, four scenarios, two variants) -------------------------------------------------

/** One matrix of the first build: scenarios as columns, the build and two variants as rows. Invented percentages. */
function mockMatrix(): ScenarioMatrix & { view: object; summary: string } {
  const base = BASES['mock-prisma']!;
  const h = base.headline;
  // Each scenario scales the map numbers by an invented percentage (damage, defence).
  const cols: { name: string; dmg: number; def: number }[] = [
    { name: 'map', dmg: 0, def: 0 },
    { name: 'pinnacle', dmg: -18.4, def: -6.2 },
    { name: 'Pináculo eletrocutado', dmg: -4.1, def: -6.2 },
    { name: 'E se as faíscas encadeassem +2', dmg: 22.7, def: 0 },
  ];
  const cell = (rowDmg: number, rowDef: number, c: (typeof cols)[number], i: number, isBase: boolean, status: MatrixCell['status'] = 'simulated'): MatrixCell => {
    const n = scaled(scaled(h, c.dmg, c.def), rowDmg, rowDef);
    return {
      scenario: c.name,
      status,
      damage: n.primary_dps.value,
      damage_field: n.primary_dps.field,
      ehp: n.ehp,
      life: n.life,
      energy_shield: n.energy_shield,
      resists: n.resists,
      ...(isBase ? {} : { vs_base: { damage_pct: rowDmg, defense_pct: rowDef } }),
      ...(i > 0 ? { vs_reference: { damage_pct: c.dmg, defense_pct: c.def } } : {}),
    };
  };
  const last = cols.length - 1;
  return {
    matrix: 'mx-mock0001',
    title: 'Prisma de Faíscas: mapa, pináculo e uma ideia',
    build: { id: 'mock-prisma', name: base.name, revision: 'r3', branch: 'main' },
    reference_scenario: 'map',
    scenarios: [
      { name: 'map', status: 'simulated', origin: 'preset', definition: { name: 'map', enemy: 'map' }, hypothetical: false, enemy: { enemyIsBoss: 'None', enemyLevel: 82 } },
      { name: 'pinnacle', status: 'simulated', origin: 'preset', definition: { name: 'pinnacle', enemy: 'pinnacle' }, hypothetical: false, enemy: { enemyIsBoss: 'Pinnacle' } },
      { name: 'Pináculo eletrocutado', status: 'simulated', origin: 'saved', definition: { name: 'Pináculo eletrocutado', enemy: 'pinnacle', conditions: ['enemy_electrocuted'], note: 'Como fica na janela de dano do chefe.' }, hypothetical: false, enemy: { enemyIsBoss: 'Pinnacle' } },
      {
        name: 'E se as faíscas encadeassem +2',
        status: 'unsupported',
        origin: 'inline',
        definition: { name: 'E se as faíscas encadeassem +2', enemy: 'map', custom_modifiers: ['Sparks chain 2 additional times (mock)', 'Sparks hum a little tune (mock)'] },
        hypothetical: true,
        modifiers: [
          { line: 'Sparks chain 2 additional times (mock)', status: 'recognized' },
          { line: 'Sparks hum a little tune (mock)', status: 'unsupported', reason: 'NOT_RECOGNIZED' },
        ],
        enemy: { enemyIsBoss: 'None', enemyLevel: 82 },
      },
    ],
    rows: [
      { variant: 'base', title: 'Base', kind: 'base', cells: cols.map((c, i) => cell(0, 0, c, i, true, i === last ? 'unsupported' : 'simulated')) },
      {
        variant: 'v1',
        title: 'Com Eco Arcano no lugar de Perfurar',
        kind: 'changes',
        changes: ['~ Perfurar -> Eco Arcano (group 1)'],
        cells: cols.map((c, i) => cell(9.3, 0, c, i, false, i === last ? 'unsupported' : 'simulated')),
      },
      {
        variant: 'v2',
        title: 'E se o anel desse +120 de vida',
        kind: 'changes',
        changes: ['hypothetical: +120 to maximum Life (mock)'],
        hypothetical: ['+120 to maximum Life (mock)'],
        modifiers: [{ line: '+120 to maximum Life (mock)', status: 'recognized' }],
        cells: cols.map((c, i) => ({ ...cell(0, 3.4, c, i, false, i === last ? 'unsupported' : 'simulated'), ...(i === 1 ? { problems: ['RES_DEFICIT: lightning 68/75 (mock)'] } : {}) })),
      },
    ],
    hypothetical: true,
    counts: { cells: 12, measured: 12, not_verified: 3, not_measured: 0 },
    summary: '12 of 12 cells measured by PoB2, 3 of them not verified (a modifier line or config key PoB2 did not read is left out of their numbers): 3 row(s) x 4 scenario(s) (includes hypothetical modifiers)',
    view: { type: 'scenario_matrix', build: 'mock-prisma', matrix: 'mx-mock0001' },
    warnings: [],
    source: SOURCE,
    as_of: minsAgo(18),
  };
}

// ---- builds: headline numbers (the same invented values as lib/bridge-mock.ts) -------------------------------------------

interface BuildBase {
  name: string;
  headline: Headline;
  class: string;
  ascendancy: string | null;
  main_skill: string;
}
const BASES: Record<string, BuildBase> = {
  'mock-prisma': {
    name: 'Prisma de Faíscas',
    class: 'Arcanista',
    ascendancy: 'Guardiã da Tormenta',
    main_skill: 'Faísca Encadeada',
    headline: { primary_dps: { field: 'CombinedDPS', value: 482_760.4, confidence: 'high' }, ehp: 28_430, life: 3_940, energy_shield: 2_210, mana: 1_480, spirit_unreserved: 30, resists: { fire: 75, cold: 75, lightning: 68, chaos: 21 }, level: 91 },
  },
  'mock-bastiao': {
    name: 'Bastião de Brasa',
    class: 'Sentinela',
    ascendancy: 'Forjador',
    main_skill: 'Golpe de Bigorna',
    headline: { primary_dps: { field: 'TotalDPS', value: 126_904, confidence: 'medium' }, ehp: 41_870, life: 5_210, energy_shield: 0, mana: 620, spirit_unreserved: 0, resists: { fire: 76, cold: 75, lightning: 75, chaos: -8 }, level: 84 },
  },
  'mock-veu': {
    name: 'Véu de Espinhos',
    class: 'Andarilha',
    ascendancy: null,
    main_skill: 'Flecha de Espinho',
    headline: { primary_dps: { field: 'TotalDPS', value: 3_214.6, confidence: 'low' }, ehp: 2_310, life: 820, energy_shield: 0, mana: 310, spirit_unreserved: 0, resists: { fire: 12, cold: 30, lightning: 5, chaos: 0 }, level: 38 },
  },
};

/** A headline scaled by invented percentages (the stand-in for a PoB2 run). */
function scaled(h: Headline, dmgPct: number, defPct: number): Headline {
  const dps = h.primary_dps.value ?? 0;
  return {
    ...h,
    primary_dps: { ...h.primary_dps, value: round(dps * (1 + dmgPct / 100), 1) },
    ehp: h.ehp == null ? null : Math.round(h.ehp * (1 + defPct / 100)),
    life: h.life == null ? null : Math.round(h.life * (1 + defPct / 200)),
  };
}

function deltasOf(a: Headline, b: Headline, extra: Delta[] = []): Delta[] {
  const row = (field: string, label: string, before: number | null, after: number | null): Delta => {
    const abs = before != null && after != null ? round(after - before, 2) : null;
    return { field, label, before, after, abs, pct: abs != null && before ? round((abs / Math.abs(before)) * 100, 2) : null, direction: !abs ? 'same' : abs > 0 ? 'better' : 'worse' };
  };
  return [
    row(a.primary_dps.field, a.primary_dps.field === 'CombinedDPS' ? 'Combined DPS' : 'Hit DPS', a.primary_dps.value, b.primary_dps.value),
    row('TotalEHP', 'Effective HP', a.ehp, b.ehp),
    row('Life', 'Life', a.life, b.life),
    row('EnergyShield', 'Energy shield', a.energy_shield, b.energy_shield),
    ...extra,
  ].filter((d, i) => i === 0 || d.direction !== 'same');
}

const changeOf = (field: string, before: number | null, after: number | null) => ({
  field,
  before,
  after,
  abs: before != null && after != null ? round(after - before, 1) : null,
  pct: before && after != null ? round(((after - before) / Math.abs(before)) * 100, 2) : null,
});

// ---- version graphs ------------------------------------------------------------------------------------------------------

interface Graph {
  current_branch: string;
  branches: BranchRow[];
  revisions: GraphRevision[];
  /** Invented numbers of each revision. */
  numbers: Map<string, Headline>;
}

const rev = (id: string, branch: string, parents: string[], label: string, reason: string, mins: number, change_list: string[], extra: Partial<GraphRevision> = {}): GraphRevision => ({
  id,
  branch,
  parents,
  label,
  reason,
  created_at: minsAgo(mins),
  changes: change_list.length,
  change_list,
  experiment: null,
  hypothesis: null,
  ...extra,
});

function prismaGraph(): Graph {
  const base = BASES['mock-prisma']!.headline;
  const revisions = [
    rev('r1', 'main', [], 'import', 'import', 60 * 24 * 12, []),
    rev('r2', 'main', ['r1'], 'anel de resistência', 'lab', 60 * 24 * 9, ['Ring 1: Aro Duplo (was Aro Simples)']),
    rev('r3', 'frio-alto', ['r2'], 'conversão para frio', 'lab', 60 * 24 * 6, ['+ Coração Gélido (1 pt)', 'Foco Elemental -> Concentração Fria (group 1)', 'config conversionMode = cold']),
    rev('r4', 'main', ['r2'], 'eco rápido', 'lab', 60 * 24 * 4, ['Cadência -> Eco Rápido (group 1)', '+ Mente Dividida (1 pt)']),
    rev('r5', 'frio-alto', ['r3'], 'mais frio', 'lab', 60 * 24 * 3, ['+ Ponta de Gelo (1 pt)', '- Concentração Fria (group 1, Arco Gélido)', '- gem 6 (group 1, Arco Gélido)'], {
      gem_names_unread: [{ index: 3, op: 'remove_gem', group: 1, gem_index: 6, reason: 'INVALID_GEM_INDEX' }],
    }),
    rev('r6', 'lab-a1b2c3-c3', ['r4'], 'Trocar anel por resistência', 'experiment', 60 * 5, ['Ring 1: Aro do Vento (was Aro Duplo)'], { experiment: 'exp-a1b2c3d4', hypothesis: 'Trocar anel por resistência' }),
    rev('r7', 'main', ['r4'], 'antes do mapa T15', 'manual', 60 * 4, ['+ Mente Afiada (1 pt)', 'Boots: Passo Leve (was Passo Firme)']),
  ];
  const numbers = new Map<string, Headline>([
    ['r1', scaled(base, -22, -9)],
    ['r2', scaled(base, -22, -2)],
    ['r3', scaled(base, 6, -15)],
    ['r4', scaled(base, -4, -3)],
    ['r5', scaled(base, 14, -17)],
    ['r6', scaled(base, -4, 9)],
    ['r7', base],
  ]);
  return {
    current_branch: 'main',
    branches: [
      { name: 'main', head: 'r7', base: null, created_at: minsAgo(60 * 24 * 12), note: '', current: true, revisions: 4 },
      { name: 'frio-alto', head: 'r5', base: 'r2', created_at: minsAgo(60 * 24 * 6), note: 'testar a conversão inteira para frio', current: false, revisions: 2 },
      { name: 'lab-a1b2c3-c3', head: 'r6', base: 'r4', created_at: minsAgo(60 * 5), note: 'Mais dano sem perder defesa: Trocar anel por resistência', current: false, revisions: 1 },
    ],
    revisions,
    numbers,
  };
}

function linearGraph(buildId: string, count: number): Graph {
  const base = BASES[buildId]!.headline;
  const revisions = Array.from({ length: count }, (_, i) =>
    rev(`r${i + 1}`, 'main', i ? [`r${i}`] : [], i ? `ajuste ${i}` : 'import', i ? 'lab' : 'import', 60 * 24 * (count - i), i ? [`+ Nó de Pedra ${i} (1 pt)`] : []),
  );
  const numbers = new Map(revisions.map((r, i) => [r.id, scaled(base, (i - count + 1) * 6, (i - count + 1) * 3)] as const));
  return {
    current_branch: 'main',
    branches: [{ name: 'main', head: `r${count}`, base: null, created_at: revisions[0]!.created_at, note: '', current: true, revisions: count }],
    revisions,
    numbers,
  };
}

const graphs = new Map<string, Graph>([
  ['mock-prisma', prismaGraph()],
  ['mock-bastiao', linearGraph('mock-bastiao', 3)],
  ['mock-veu', linearGraph('mock-veu', 1)],
]);

function graphOf(ctx: MockToolContext): { id: string; g: Graph } {
  if (!ctx.build) throw fail('NO_BUILD_LOADED', 'No active build.');
  const g = graphs.get(ctx.build.id);
  if (!g) throw fail('NOT_FOUND', `Build '${ctx.build.id}' not found.`);
  return { id: ctx.build.id, g };
}
const headOf = (g: Graph) => g.branches.find((b) => b.name === g.current_branch)!.head;
const nextRevId = (g: Graph) => `r${g.revisions.length + 1}`;
const branchName = (v: unknown) => String(v ?? '').trim().toLowerCase();
const BRANCH_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/;

function addRevision(g: Graph, branch: string, parents: string[], label: string, reason: string, numbers: Headline, change_list: string[] = [], extra: Partial<GraphRevision> = {}) {
  const r = rev(nextRevId(g), branch, parents, label, reason, 0, change_list, extra);
  g.revisions.push(r);
  g.numbers.set(r.id, numbers);
  const b = g.branches.find((x) => x.name === branch)!;
  b.head = r.id;
  b.revisions += 1;
  return r;
}

function graphResult(id: string, g: Graph) {
  return {
    build: { id, name: BASES[id]!.name },
    current_branch: g.current_branch,
    current_revision: headOf(g),
    branches: g.branches.map((b) => ({ ...b, current: b.name === g.current_branch })),
    revisions: g.revisions,
    view: { type: 'version_graph', build: id },
    as_of: now(),
    source: STORE,
  };
}

// ---- experiments ---------------------------------------------------------------------------------------------------------

interface Seed {
  id: string;
  title: string;
  status: CandidateRow['status'];
  dmg?: number;
  def?: number;
  exotic?: boolean;
  verdict?: CandidateRow['verdict'];
  feasible?: boolean;
  pareto?: boolean;
  dominated_by?: string | null;
  violations?: string[];
  warnings?: string[];
  reasons?: string[];
  judgment?: [number, number, number];
  rationale: string;
  success?: string;
  mechanics?: string[];
  evidence?: string[];
  changes: string[];
  problems?: string[];
}

const jev = (fit: number, risk: number, mech: number): Judgment => ({
  provider: 'jev',
  model: 'jev-1.16.0',
  evidence: 'judgment',
  goal_fit: { score: fit, max: 3, confidence: 0.8 },
  upkeep_risk: risk,
  mechanism_explains: mech,
  at: minsAgo(30),
});

const SEEDS_MAIN: Seed[] = [
  { id: 'c1', title: 'Eco Rápido no lugar de Foco Elemental', status: 'simulated', dmg: 18.4, def: -3.2, verdict: 'tradeoff', feasible: true, pareto: true, judgment: [2.6, 0.12, 0.81], rationale: 'Mais usos por segundo multiplicam o dano de cada faísca; a perda de defesa vem do custo de mana maior.', success: 'DPS sobe ao menos 10% com perda de EHP abaixo de 5%.', mechanics: ['velocidade de conjuração', 'mana'], evidence: ['optimize_supports: Eco Rápido no topo do grupo 1'], changes: ['Foco Elemental -> Eco Rápido (group 1)'] },
  { id: 'c2', title: 'Nó Coração da Tempestade', status: 'simulated', dmg: 9.1, def: 4.3, verdict: 'improves', feasible: true, pareto: true, judgment: [2.2, 0.71, 0.44], rationale: 'O nó dá dano e escudo enquanto a carga de tempestade estiver cheia.', success: 'DPS e EHP sobem juntos.', mechanics: ['carga de tempestade', 'escudo de energia'], evidence: ['suggest_passives: 2º lugar por ponto gasto'], changes: ['+ Coração da Tempestade (2 pt)', '- Trilha Curta'] },
  { id: 'c3', title: 'Trocar anel por resistência', status: 'simulated', dmg: 0, def: 12.5, verdict: 'improves', feasible: true, pareto: true, judgment: [1.9, 0.05, 0.9], rationale: 'Fechar o teto de raio reduz o dano recebido de golpes elétricos.', success: 'EHP sobe ao menos 8% sem perder DPS.', mechanics: ['resistência a raio'], evidence: ['calc_stats: RESIST_BELOW_CAP lightning 68%'], changes: ['Ring 1: Aro do Vento (was Aro Duplo)'] },
  { id: 'c4', title: 'Conversão total para frio', status: 'simulated', dmg: 31.2, def: -14.8, exotic: true, verdict: 'tradeoff', feasible: false, pareto: false, violations: ['defense -14.8% is below the limit of -10%'], judgment: [0.8, 0.55, 0.62], rationale: 'Converter todo o raio em frio aproveita os nós de frio já alocados na outra branch.', success: 'DPS sobe mais de 25%.', mechanics: ['conversão', 'frio'], evidence: ['wiki: conversão de dano elemental', 'branch frio-alto'], changes: ['Foco Elemental -> Concentração Fria (group 1)', '+ Coração Gélido (1 pt)', 'config conversionMode = cold'], problems: ['RES_CAP_LOST: cold 75% -> 61% (cap 75%)'] },
  { id: 'c5', title: 'Suporte Rajada Curta', status: 'simulated', dmg: 5.2, def: -1.0, verdict: 'tradeoff', feasible: true, pareto: false, dominated_by: 'c2', judgment: [1.4, 0.2, 0.7], rationale: 'Mais projéteis por uso, com menos dano em cada um.', mechanics: ['projéteis'], changes: ['Perfuração -> Rajada Curta (group 1)'] },
  { id: 'c6', title: 'Aura Ressonante no grupo 2', status: 'simulated', dmg: 0, def: 0, verdict: 'no_measured_effect', feasible: true, pareto: false, warnings: ['NO_MEASURED_EFFECT: no measured number changed'], judgment: [0.3, 0.1, 0.15], rationale: 'A aura amplifica as outras auras do grupo.', mechanics: ['aura'], changes: ['+ Aura Ressonante (group 2)'] },
  { id: 'c7', title: 'Passiva Fio Duplo', status: 'invalid', reasons: ["#1 allocate_passive 'Fio Duplo': node not found"], rationale: 'Mais um nó de dano de raio perto da área já alocada.', changes: ['+ Fio Duplo'] },
  { id: 'c8', title: 'Gema Pulso Arcano', status: 'unsupported', reasons: ["PoB2 does not know 'Pulso Arcano': it counts for nothing, so these numbers do not test the hypothesis."], rationale: 'Uma gema nova que repete a faísca ao acertar.', exotic: true, changes: ['+ Pulso Arcano (group 3)'] },
  { id: 'c9', title: 'Botas de velocidade', status: 'failed', reasons: ['ENGINE_ERROR: the calculation did not finish in time'], rationale: 'Mais velocidade de movimento não muda o dano, mas abre espaço para outro sufixo.', changes: ['Boots: Passos Ligeiros (was Passos de Vidro)'] },
  { id: 'c10', title: 'Cajado de dois elementos', status: 'skipped', rationale: 'Um cajado com dano de raio e de frio somados.', changes: ['Weapon 1: Cajado Bifurcado (was Agulha do Vendaval)'] },
];

const SEEDS_ROUND2: Seed[] = [
  { id: 'c1', title: 'Eco Rápido + anel de resistência', status: 'simulated', dmg: 18.1, def: 9.4, verdict: 'improves', feasible: true, pareto: true, rationale: 'Combina os dois finalistas da rodada 1; medido inteiro, não somado.', changes: ['Foco Elemental -> Eco Rápido (group 1)', 'Ring 1: Aro do Vento (was Aro Duplo)'] },
  { id: 'c2', title: 'Eco Rápido + Coração da Tempestade', status: 'simulated', dmg: 27.6, def: 1.2, verdict: 'improves', feasible: true, pareto: true, rationale: 'As duas ideias de dano juntas.', changes: ['Foco Elemental -> Eco Rápido (group 1)', '+ Coração da Tempestade (2 pt)'] },
  { id: 'c3', title: 'Anel + Coração da Tempestade', status: 'invalid', reasons: ['#2 allocate_passive: not enough passive points (need 2, have 1)'], rationale: 'Defesa primeiro, dano depois.', changes: ['Ring 1: Aro do Vento (was Aro Duplo)', '+ Coração da Tempestade (2 pt)'] },
  { id: 'c4', title: 'Eco Rápido com Cadência de volta', status: 'simulated', dmg: 12.3, def: -0.4, verdict: 'improves', feasible: true, pareto: false, dominated_by: 'c2', rationale: 'Variação de c1 da rodada 1 sem perder a cadência.', changes: ['Perfuração -> Cadência (group 1)'] },
  { id: 'c5', title: 'Escudo no lugar de vida (exótico)', status: 'simulated', dmg: 2.1, def: 16.8, exotic: true, verdict: 'improves', feasible: true, pareto: true, rationale: 'Trocar nós de vida por escudo, que a build já escala.', changes: ['- Pulso Vital', '+ Casca Quieta (1 pt)'] },
  { id: 'c6', title: 'Três auras', status: 'simulated', dmg: 6.0, def: 3.0, verdict: 'improves', feasible: true, pareto: false, dominated_by: 'c2', rationale: 'Usar o espírito livre numa terceira aura.', changes: ['+ Aura de Foco (group 2)'] },
  { id: 'c7', title: 'Nível 92', status: 'simulated', dmg: 1.4, def: 1.1, verdict: 'improves', feasible: true, pareto: false, dominated_by: 'c2', rationale: 'Quanto um nível muda, para servir de régua.', changes: ['level 92'] },
  { id: 'c8', title: 'Sem Passo Fantasma', status: 'simulated', dmg: 0, def: 0.6, verdict: 'improves', feasible: true, pareto: false, dominated_by: 'c5', rationale: 'Libera espírito.', changes: ['- Passo Fantasma (group 4)'] },
];

const SEEDS_BASTIAO: Seed[] = [
  { id: 'c1', title: 'Peso Extra no lugar de Impacto', status: 'simulated', dmg: 7.8, def: 0, verdict: 'improves', feasible: true, pareto: true, rationale: 'Mais dano por golpe lento.', changes: ['Impacto -> Peso Extra (group 1)'] },
  { id: 'c2', title: 'Nó Pele Espessa', status: 'simulated', dmg: -2.0, def: 9.5, verdict: 'tradeoff', feasible: true, pareto: true, rationale: 'Armadura vira vida efetiva contra golpes físicos.', changes: ['+ Pele Espessa (1 pt)'] },
  { id: 'c3', title: 'Força para o requisito', status: 'simulated', dmg: 0.5, def: 0.2, verdict: 'improves', feasible: true, pareto: false, dominated_by: 'c1', rationale: 'Fecha o requisito de força que falta.', changes: ['+ Músculo (1 pt)'] },
];

function rowOf(s: Seed, finalists: string[], promoted?: CandidateRow['promoted']): CandidateRow {
  if (s.status !== 'simulated') return { id: s.id, title: s.title, status: s.status, evidence: s.status === 'unsupported' ? 'unsupported' : 'hypothesis', exotic: !!s.exotic, reasons: s.reasons ?? [] };
  return {
    id: s.id,
    title: s.title,
    status: 'simulated',
    evidence: s.verdict === 'no_measured_effect' ? 'unsupported' : 'simulated',
    exotic: !!s.exotic,
    damage_change_pct: s.dmg ?? null,
    defense_change_pct: s.def ?? null,
    max_hit_change: s.def != null ? { type: 'chaos', pct: round(s.def * 0.6, 2) } : null,
    score: round((s.dmg ?? 0) * 0.5 + (s.def ?? 0) * 0.5, 2),
    verdict: s.verdict ?? null,
    feasible: s.feasible !== false,
    pareto: !!s.pareto,
    finalist: finalists.includes(s.id),
    ...(s.dominated_by ? { dominated_by: s.dominated_by } : {}),
    ...(s.violations?.length ? { violations: s.violations } : {}),
    ...(s.warnings?.length ? { warnings: s.warnings } : {}),
    ...(promoted ? { promoted } : {}),
    ...(s.judgment ? { judgment: jev(...s.judgment) } : {}),
  };
}

function fullOf(s: Seed, baseline: Headline, promoted?: CandidateFull['promoted']): CandidateFull {
  const simulated = s.status === 'simulated';
  const after = simulated ? scaled(baseline, s.dmg ?? 0, s.def ?? 0) : null;
  return {
    id: s.id,
    title: s.title,
    status: s.status,
    hypothesis: { title: s.title, rationale: s.rationale, mechanics: s.mechanics ?? [], success_condition: s.success ?? '', evidence: s.evidence ?? [], exotic: !!s.exotic },
    change_list: s.status === 'invalid' ? s.changes.map((text, i) => ({ text, status: i === 0 ? 'failed' : 'skipped', reason: i === 0 ? 'node not found' : null })) : s.changes.map((text) => ({ text, status: s.status === 'skipped' ? 'pending' : 'applied', reason: null })),
    ...(after
      ? {
          deltas: deltasOf(baseline, after, s.def ? [{ field: 'ChaosMaximumHitTaken', label: 'Max chaos hit', before: 5_820, after: Math.round(5_820 * (1 + (s.def * 0.6) / 100)), abs: Math.round(5_820 * (s.def * 0.6) / 100), pct: round(s.def * 0.6, 2), direction: s.def > 0 ? 'better' : 'worse' }] : []),
          primary: changeOf(baseline.primary_dps.field, baseline.primary_dps.value, after.primary_dps.value),
          defense: changeOf('TotalEHP', baseline.ehp, after.ehp),
          problems: s.problems ?? [],
          violations: s.violations ?? [],
          warnings: s.warnings ?? [],
        }
      : { reasons: s.reasons ?? [] }),
    ...(promoted ? { promoted } : {}),
    ...(s.judgment && simulated ? { judgment: jev(...s.judgment) } : {}),
    duration_ms: simulated ? 1_840 : 120,
  };
}

interface MockExperiment {
  id: string;
  buildId: string;
  title: string;
  goal: string;
  base: { revision: string; branch: string };
  round: number;
  parent: string | null;
  objective: Experiment['objective'];
  constraints: NonNullable<Experiment['constraints']>;
  seeds: Seed[];
  finalists: string[];
  frontier: string[];
  decision?: Decision;
  stop_reason: string | null;
  created_at: string;
  finished_at: string | null;
  /** Live run: one candidate every `pace` ms from `started`. */
  live?: { started: number; pace: number; cancelled: boolean };
  promoted: Map<string, { branch: string; revision: string; at: string }>;
}

const experiments: MockExperiment[] = [
  {
    id: 'exp-a1b2c3d4',
    buildId: 'mock-prisma',
    title: 'Mais dano sem perder defesa',
    goal: 'Quero mais dano no chefe sem cair abaixo de 25 mil de vida efetiva.',
    base: { revision: 'r4', branch: 'main' },
    round: 1,
    parent: null,
    objective: 'balanced',
    constraints: { min_damage_change_pct: null, min_defense_change_pct: -10, allow_new_problems: false },
    seeds: SEEDS_MAIN,
    finalists: ['c1', 'c3', 'c2'],
    frontier: ['c1', 'c2', 'c3'],
    decision: { provider: 'jev', model: 'jev-1.16.0', route: 'typesafe', judged: 6, failed: 0, error: null, at: minsAgo(30) },
    stop_reason: 'time_limit',
    created_at: minsAgo(40),
    finished_at: minsAgo(30),
    promoted: new Map([['c3', { branch: 'lab-a1b2c3-c3', revision: 'r6', at: minsAgo(60 * 5) }]]),
  },
  {
    id: 'exp-e5f6a7b8c9',
    buildId: 'mock-prisma',
    title: 'Refino: combinar os finalistas',
    goal: 'Combinar Eco Rápido, o anel e o Coração da Tempestade.',
    base: { revision: 'r4', branch: 'main' },
    round: 2,
    parent: 'exp-a1b2c3d4',
    objective: 'balanced',
    constraints: { min_damage_change_pct: null, min_defense_change_pct: -10, allow_new_problems: false },
    seeds: SEEDS_ROUND2,
    finalists: ['c2', 'c1', 'c5'],
    frontier: ['c2', 'c1', 'c5'],
    stop_reason: null,
    created_at: minsAgo(1),
    finished_at: null,
    live: { started: Date.now(), pace: 25_000, cancelled: false },
    promoted: new Map(),
  },
  {
    id: 'exp-0b1d2e3f',
    buildId: 'mock-bastiao',
    title: 'Dano sem largar a armadura',
    goal: 'Mais dano mantendo a armadura.',
    base: { revision: 'r3', branch: 'main' },
    round: 1,
    parent: null,
    objective: 'damage',
    constraints: { min_damage_change_pct: null, min_defense_change_pct: -5, allow_new_problems: false },
    seeds: SEEDS_BASTIAO,
    finalists: ['c1', 'c2'],
    frontier: ['c1', 'c2'],
    decision: { provider: 'jev', model: 'jev-1.16.0', route: 'typesafe', judged: 0, failed: 1, error: { code: 'NO_CREDITS', error: 'The account has no credits.' }, at: minsAgo(60 * 26) },
    stop_reason: null,
    created_at: minsAgo(60 * 26),
    finished_at: minsAgo(60 * 26 - 2),
    promoted: new Map(),
  },
];

/** The live state of an experiment: how many candidates the simulated run has finished. */
function liveState(e: MockExperiment) {
  const total = e.seeds.length;
  if (!e.live) return { done: total, status: e.finished_at ? 'done' : 'done', running: false } as const;
  const elapsed = Math.floor((Date.now() - e.live.started) / e.live.pace);
  const done = Math.min(total, elapsed + 1 > total ? total : elapsed);
  if (e.live.cancelled) return { done, status: 'cancelled', running: false } as const;
  if (done >= total) {
    if (!e.finished_at) e.finished_at = now();
    return { done: total, status: 'done', running: false } as const;
  }
  return { done, status: 'running', running: true } as const;
}

function seedsNow(e: MockExperiment): Seed[] {
  const st = liveState(e);
  if (!e.live) return e.seeds;
  return e.seeds.map((s, i) => (i < st.done ? s : { ...s, status: st.running && i === st.done ? 'running' : st.running ? 'pending' : 'skipped' }));
}

function experimentResult(e: MockExperiment): Experiment & { view: object; summary: string } {
  const baseline = graphs.get(e.buildId)?.numbers.get(e.base.revision) ?? BASES[e.buildId]!.headline;
  const st = liveState(e);
  const seeds = seedsNow(e);
  const revealed = new Set(seeds.filter((s) => s.status === 'simulated').map((s) => s.id));
  const finalists = e.finalists.filter((id) => revealed.has(id));
  const candidates = seeds.map((s) => rowOf(s, finalists, e.promoted.get(s.id)));
  const status = e.live?.cancelled ? 'cancelled' : st.status;
  return {
    experiment: e.id,
    title: e.title,
    goal: e.goal,
    status,
    running: st.running,
    stop_reason: e.live?.cancelled ? 'cancelled' : e.stop_reason,
    progress: { done: st.done, total: e.seeds.length },
    round: e.round,
    parent_experiment: e.parent,
    build: { id: e.buildId, name: BASES[e.buildId]!.name },
    base: e.base,
    objective: e.objective,
    constraints: e.constraints,
    baseline,
    candidates,
    finalists,
    frontier: e.frontier.filter((id) => revealed.has(id)),
    ...(e.decision && !st.running ? { decision: e.decision } : {}),
    summary: `${revealed.size} of ${e.seeds.length} candidates simulated`,
    view: { type: 'experiment', experiment: e.id, build: e.buildId },
    warnings: [],
    assumptions: ASSUMPTIONS,
    source: SOURCE,
    as_of: e.finished_at ?? now(),
  };
}

function brief(e: MockExperiment): ExperimentBrief {
  const r = experimentResult(e);
  const count = (s: string) => r.candidates.filter((c) => c.status === s).length;
  return {
    id: e.id,
    title: e.title,
    goal: e.goal,
    status: r.status,
    build: r.build,
    base: e.base,
    round: e.round,
    parent_experiment: e.parent,
    objective: e.objective,
    candidates: e.seeds.length,
    simulated: count('simulated'),
    invalid: count('invalid'),
    failed: count('failed') + count('unsupported'),
    finalists: r.finalists,
    created_at: e.created_at,
    finished_at: e.finished_at,
  };
}

function findExperiment(id: unknown): MockExperiment {
  if (!/^exp-[a-z0-9]{6,20}$/.test(String(id ?? ''))) throw fail('INVALID_ARGS', `Invalid experiment id '${String(id)}'.`);
  const e = experiments.find((x) => x.id === id);
  if (!e) throw fail('NOT_FOUND', `Experiment '${String(id)}' not found.`);
  return e;
}

// ---- diff ----------------------------------------------------------------------------------------------------------------

function diffOf(id: string, g: Graph, a: string, b: string) {
  const ra = g.revisions.find((r) => r.id === a);
  const rb = g.revisions.find((r) => r.id === b);
  if (!ra || !rb) throw fail('NOT_FOUND', `Revision '${!ra ? a : b}' not found.`);
  if (a === b) throw fail('INVALID_ARGS', 'a and b are the same revision.');
  const na = g.numbers.get(a)!;
  const nb = g.numbers.get(b)!;
  // The structural part: the changes recorded on b's side, read as passives, gems, items and config (invented).
  const ancestors = (from: string) => {
    const seen = new Set<string>();
    const walk = (rid: string) => {
      if (seen.has(rid)) return;
      seen.add(rid);
      for (const p of g.revisions.find((r) => r.id === rid)?.parents ?? []) walk(p);
    };
    walk(from);
    return seen;
  };
  const ofA = ancestors(a);
  const ofB = ancestors(b);
  // What b has that a has not (read as added), and what a has that b has not (read back as removed).
  const ownLines = (own: Set<string>, other: Set<string>) =>
    g.revisions.filter((r) => own.has(r.id) && !other.has(r.id)).sort((x, y) => Number(x.id.slice(1)) - Number(y.id.slice(1))).flatMap((r) => r.change_list);
  const undo = (l: string) => (l.startsWith('+ ') ? `- ${l.slice(2)}` : l.startsWith('- ') ? `+ ${l.slice(2)}` : l);
  const lines = [...new Set([...ownLines(ofB, ofA), ...ownLines(ofA, ofB).filter((l) => l.startsWith('+ ') && !l.includes('(group')).map(undo)])];
  const added = lines.filter((l) => l.startsWith('+ ') && !l.includes('(group')).map((l, i) => ({ id: 41_000 + i, name: l.slice(2).replace(/ \(\d+ pt\)$/, '') }));
  const removed = lines.filter((l) => l.startsWith('- ') && !l.includes('(group')).map((l, i) => ({ id: 42_000 + i, name: l.slice(2) }));
  const gems = lines
    .filter((l) => l.includes('(group'))
    .map((l) => {
      const group = Number(/group (\d+)/.exec(l)?.[1] ?? 1);
      const [from, to] = l.replace(/ \(group \d+\)$/, '').split(' -> ');
      const label = group === 1 ? 'Faísca Encadeada' : '';
      const row = { group, group_a: group, group_b: group, label, skill: label || null, granted_by: null, gems_changed: [] };
      return to ? { ...row, change: 'changed' as const, added: [to], removed: [from!] } : { ...row, change: 'changed' as const, added: [from!.replace(/^\+ /, '')], removed: [] };
    });
  const items = lines
    .filter((l) => /^(Ring|Boots|Weapon|Helmet|Gloves|Amulet|Belt)/.test(l))
    .map((l) => {
      const [slot, rest] = l.split(': ');
      const name = rest!.replace(/ \(was .*\)$/, '');
      const was = /\(was (.*)\)$/.exec(rest!)?.[1] ?? null;
      const base = slot!.startsWith('Ring') ? 'Anel de Ferro' : 'Botas de Couro';
      return { slot: slot!, before: was ? { name: was, base, rarity: 'RARE' } : null, after: { name, base, rarity: 'RARE' } };
    });
  const config = lines.filter((l) => l.startsWith('config ')).map((l) => ({ key: l.slice(7).split(' = ')[0]!, before: null, after: l.split(' = ')[1] ?? null }));
  return {
    build: { id, name: BASES[id]!.name },
    a: { revision: a, branch: ra.branch, label: ra.label, summary: na },
    b: { revision: b, branch: rb.branch, label: rb.label, summary: nb },
    primary: changeOf(na.primary_dps.field, na.primary_dps.value, nb.primary_dps.value),
    defense: changeOf('TotalEHP', na.ehp, nb.ehp),
    deltas: deltasOf(na, nb),
    passives: { added, removed },
    gems,
    renumbered: [],
    items,
    config,
    level: na.level !== nb.level ? { before: na.level, after: nb.level } : null,
    warnings: [],
    evidence: 'simulated',
    view: { type: 'comparison', build: id, a, b },
    assumptions: ASSUMPTIONS,
    source: SOURCE,
    as_of: now(),
  };
}

// ---- tools ---------------------------------------------------------------------------------------------------------------

registerMockTools({
  get_experiment(args: Args, ctx) {
    if (args.list || !args.experiment) {
      const build = ctx.build?.id;
      const rows = experiments.filter((e) => !build || e.buildId === build).map(brief);
      rows.sort((x, y) => y.created_at.localeCompare(x.created_at));
      return { experiments: rows, count: rows.length, as_of: now(), source: 'copilot build lab' };
    }
    const e = findExperiment(args.experiment);
    if (args.candidate) {
      const s = seedsNow(e).find((x) => x.id === args.candidate);
      if (!s) throw fail('NOT_FOUND', `Candidate '${String(args.candidate)}' not found.`);
      const baseline = graphs.get(e.buildId)?.numbers.get(e.base.revision) ?? BASES[e.buildId]!.headline;
      return { experiment: e.id, baseline, candidate: fullOf(s, baseline, e.promoted.get(s.id)), view: { type: 'experiment', experiment: e.id, build: e.buildId }, assumptions: ASSUMPTIONS, source: SOURCE, as_of: now() };
    }
    return experimentResult(e);
  },

  cancel_experiment(args) {
    const e = findExperiment(args.experiment);
    const running = liveState(e).running;
    if (running && e.live) {
      e.live.cancelled = true;
      e.stop_reason = 'cancelled';
      e.finished_at = now();
    }
    return { experiment: e.id, cancelled: running, status: running ? 'stopping' : liveState(e).status, view: { type: 'experiment', experiment: e.id, build: e.buildId }, as_of: now(), source: 'copilot build lab' };
  },

  promote_experiment_candidate(args) {
    const e = findExperiment(args.experiment);
    const s = seedsNow(e).find((x) => x.id === args.candidate);
    if (!s) throw fail('NOT_FOUND', `Candidate '${String(args.candidate)}' not found in ${e.id}.`);
    if (s.status !== 'simulated') throw fail('CONFLICT', `Candidate '${s.id}' was not simulated (${s.status}); it cannot become a revision.`);
    const g = graphs.get(e.buildId)!;
    const wanted = branchName(args.branch) || `lab-${e.id.slice(4, 10)}-${s.id}`;
    let created = false;
    if (!g.branches.some((b) => b.name === wanted)) {
      g.branches.push({ name: wanted, head: e.base.revision, base: e.base.revision, created_at: now(), note: `${e.title}: ${s.title}`, current: false, revisions: 0 });
      created = true;
    }
    const target = g.branches.find((b) => b.name === wanted)!;
    const baseline = g.numbers.get(e.base.revision)!;
    const r = addRevision(g, wanted, [target.head], String(args.label || s.title), 'experiment', scaled(baseline, s.dmg ?? 0, s.def ?? 0), s.changes, { experiment: e.id, hypothesis: s.title });
    e.promoted.set(s.id, { branch: wanted, revision: r.id, at: now() });
    return {
      build: { id: e.buildId, name: BASES[e.buildId]!.name },
      experiment: e.id,
      candidate: { id: s.id, title: s.title },
      branch: wanted,
      branch_created: created,
      revision: { id: r.id, parent: r.parents[0], label: r.label },
      warnings: [],
      view: { type: 'version_graph', build: e.buildId },
      source: SOURCE,
      as_of: now(),
    };
  },

  list_build_branches(_args, ctx) {
    const { id, g } = graphOf(ctx);
    return graphResult(id, g);
  },

  list_revisions(_args, ctx) {
    const { id, g } = graphOf(ctx);
    const revisions = g.revisions
      .map((r) => ({ id: r.id, n: Number(r.id.slice(1)), created_at: r.created_at, label: r.label, reason: r.reason, parent: r.parents[0] ?? null, branch: r.branch, sha256: '0'.repeat(64), bytes: 35_000 }))
      .reverse();
    return { build: { id, name: BASES[id]!.name }, current: headOf(g), revisions, as_of: now(), source: STORE };
  },

  switch_build_branch(args, ctx) {
    const { id, g } = graphOf(ctx);
    const b = g.branches.find((x) => x.name === branchName(args.branch));
    if (!b) throw fail('NOT_FOUND', `Branch '${String(args.branch)}' not found.`);
    g.current_branch = b.name;
    return { build: { id, name: BASES[id]!.name }, current_branch: b.name, current_revision: b.head, view: { type: 'version_graph', build: id }, as_of: now(), source: STORE };
  },

  create_build_branch(args, ctx) {
    const { id, g } = graphOf(ctx);
    const name = branchName(args.name);
    if (!BRANCH_RE.test(name)) throw fail('INVALID_ARGS', `Invalid branch name '${String(args.name)}'.`);
    if (g.branches.some((b) => b.name === name)) throw fail('CONFLICT', `Branch '${name}' already exists.`);
    const from = String(args.from_revision || headOf(g));
    if (!g.revisions.some((r) => r.id === from)) throw fail('NOT_FOUND', `Revision '${from}' not found.`);
    const branch: BranchRow = { name, head: from, base: from, created_at: now(), note: String(args.note || ''), current: false, revisions: 0 };
    g.branches.push(branch);
    if (args.checkout) g.current_branch = name;
    return { build: { id, name: BASES[id]!.name }, branch, current_branch: g.current_branch, view: { type: 'version_graph', build: id }, as_of: now(), source: STORE };
  },

  delete_build_branch(args, ctx) {
    const { id, g } = graphOf(ctx);
    const name = branchName(args.branch);
    if (name === 'main' || name === g.current_branch) throw fail('CONFLICT', `Branch '${name}' cannot be removed (main or current).`);
    const at = g.branches.findIndex((b) => b.name === name);
    if (at < 0) throw fail('NOT_FOUND', `Branch '${name}' not found.`);
    g.branches.splice(at, 1);
    return { build: { id, name: BASES[id]!.name }, deleted: name, view: { type: 'version_graph', build: id }, as_of: now(), source: STORE };
  },

  merge_build_branch(args, ctx) {
    const { id, g } = graphOf(ctx);
    const src = g.branches.find((b) => b.name === branchName(args.from));
    const dst = g.branches.find((b) => b.name === (branchName(args.into) || g.current_branch));
    if (!src || !dst) throw fail('NOT_FOUND', `Branch '${!src ? String(args.from) : String(args.into)}' not found.`);
    if (src.name === dst.name) throw fail('INVALID_ARGS', 'from and into are the same branch.');
    if (src.head === dst.head) throw fail('CONFLICT', `'${src.name}' and '${dst.name}' already point at the same revision.`);
    const mode = args.mode === 'adopt' ? 'adopt' : 'reapply';
    const before = g.numbers.get(dst.head)!;
    const srcNums = g.numbers.get(src.head)!;
    // Reapply: the source's changes measured again on the target (invented: a bit less than the sum). Adopt: as is.
    const after = mode === 'adopt' ? srcNums : scaled(before, 4.2, 3.1);
    const own = g.revisions.filter((r) => r.branch === src.name).flatMap((r) => r.change_list);
    const parents = [dst.head, src.head];
    const r = addRevision(g, dst.name, parents, String(args.label || `merge ${src.name} into ${dst.name}`), 'merge', after, mode === 'reapply' ? own : []);
    return {
      build: { id, name: BASES[id]!.name },
      merged: { from: src.name, into: dst.name, mode },
      revision: { id: r.id, branch: dst.name, parents, label: r.label },
      applied: mode === 'reapply' ? own.map((text) => ({ text, status: 'applied', reason: null })) : null,
      before,
      after,
      primary: changeOf(before.primary_dps.field, before.primary_dps.value, after.primary_dps.value),
      defense: changeOf('TotalEHP', before.ehp, after.ehp),
      deltas: deltasOf(before, after),
      evidence: 'simulated',
      warnings: mode === 'adopt' ? [`ADOPTED: '${dst.name}' now holds the build of '${src.name}' as it is.`] : [],
      view: { type: 'comparison', build: id, a: parents[0], b: r.id },
      assumptions: ASSUMPTIONS,
      source: SOURCE,
      as_of: now(),
    };
  },

  restore_revision(args, ctx) {
    const { id, g } = graphOf(ctx);
    const from = g.revisions.find((r) => r.id === args.revision);
    if (!from) throw fail('NOT_FOUND', `Revision '${String(args.revision)}' not found.`);
    const head = headOf(g);
    if (head === from.id) return { build: { id, name: BASES[id]!.name }, revision: g.revisions.find((r) => r.id === head), restored_from: from.id, unchanged: true, as_of: now(), source: STORE };
    const r = addRevision(g, g.current_branch, [head], String(args.label || `restore of ${from.id}`), 'restore', g.numbers.get(from.id)!);
    return { build: { id, name: BASES[id]!.name }, revision: { ...r, n: Number(r.id.slice(1)), parent: head }, restored_from: from.id, unchanged: false, as_of: now(), source: STORE };
  },

  diff_build_revisions(args, ctx) {
    const { id, g } = graphOf(ctx);
    return diffOf(id, g, String(args.a), String(args.b));
  },

  get_scenario_matrix(args: Args, ctx) {
    const m = mockMatrix();
    if (args.list || !args.matrix) {
      const mine = !ctx.build || ctx.build.id === m.build.id;
      const matrices = mine ? [{ id: m.matrix, title: m.title, build: { id: m.build.id, name: m.build.name }, scenarios: m.scenarios.map((s) => s.name), variants: m.rows.map((r) => r.title), hypothetical: m.hypothetical, created_at: minsAgo(18) }] : [];
      return { matrices, count: matrices.length, as_of: now(), source: 'copilot build lab' };
    }
    if (args.matrix !== m.matrix) throw fail('NOT_FOUND', `Scenario matrix '${String(args.matrix)}' not found.`);
    return m;
  },

  compare_builds(args) {
    const side = (ref: unknown) => {
      const r = (ref ?? {}) as { build?: string; revision?: string };
      const bid = r.build || 'mock-prisma';
      const base = BASES[bid];
      const g = graphs.get(bid);
      if (!base || !g) throw fail('NOT_FOUND', `Build '${bid}' not found.`);
      const revision = r.revision || g.branches.find((b) => b.name === g.current_branch)!.head;
      const n = g.numbers.get(revision);
      if (!n) throw fail('NOT_FOUND', `Revision '${revision}' not found.`);
      return { bid, revision, n, base };
    };
    const a = side(args.a);
    const b = side(args.b);
    if (a.bid === b.bid && a.revision === b.revision) throw fail('INVALID_ARGS', 'a and b point to the same build revision.');
    const summary = (s: typeof a) => ({ class: s.base.class, ascendancy: s.base.ascendancy, level: s.n.level, main_skill: s.base.main_skill, primary_dps: s.n.primary_dps, life: s.n.life, energy_shield: s.n.energy_shield, mana: s.n.mana, ehp: s.n.ehp, resists: s.n.resists });
    return {
      a: { build: { id: a.bid, name: a.base.name, revision: a.revision }, summary: summary(a) },
      b: { build: { id: b.bid, name: b.base.name, revision: b.revision }, summary: summary(b) },
      primary: { ...changeOf(a.n.primary_dps.field, a.n.primary_dps.value, b.n.primary_dps.value), confidence: a.n.primary_dps.confidence },
      deltas: deltasOf(a.n, b.n),
      same_conditions: { context: 'MAP', boss: null, enemy_level: null, enemy_resists: null, pob_config: {} },
      warnings: a.base.main_skill !== b.base.main_skill ? [`DIFFERENT_MAIN_SKILL: '${a.base.main_skill}' vs '${b.base.main_skill}' (DPS not directly comparable)`] : [],
      assumptions: ASSUMPTIONS,
      source: SOURCE,
      as_of: now(),
    };
  },
});
