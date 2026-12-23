// Simulated answers of the build areas' tools for `npm run ui:dev` (no Electron). Everything is invented: names of
// skills, items, leagues, prices and every number. Only the three currency units the screen offers by name (Divine,
// Exalted and Chaos Orb) keep their names, because the conversion screen asks for them. Not game data; keep it so.
import { registerMockTools, type MockTool, type MockToolContext } from '@/lib/bridge-mock';
import type { ErrorDetails } from '@ipc/copilot';
import type { Args } from '@/lib/bridge';
import { SCALE_MOCK_TOOLS } from './scale-mock';
import type { PlannerImport, PlannerStage } from './types';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => new Date().toISOString();
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const SOURCE = 'PoB2 · simulado';
const ASSUMPTIONS = {
  context: 'MAP',
  enemy: { enemyIsBoss: 'None', enemyLevel: 82, enemyFireResist: 40, enemyColdResist: 40, enemyLightningResist: 40, enemyChaosResist: 20 },
  note: 'Simulated preset.',
};
const fail = (code: string, error: string, details?: ErrorDetails) => ({ code, error, details });
const ref = (ctx: MockToolContext) => {
  if (!ctx.build) throw fail('NO_BUILD_LOADED', 'No active build.');
  return { id: ctx.build.id, name: ctx.build.name, revision: ctx.build.revision };
};

// ---- per-build structure ------------------------------------------------------------------------------------------
type Gem = [name: string, support: boolean, level: number, quality: number, unrecognized?: boolean];
interface MockStructure {
  groups: { label: string | null; main: boolean; enabled: boolean; granted_by: string | null; gems: Gem[] }[];
  items: { slot: string; name: string; base: string; rarity: string; type: string; implicit: string[]; explicit: string[] }[];
  empty: string[];
  defenses: {
    res: Record<'fire' | 'cold' | 'lightning' | 'chaos', [value: number, uncapped: number]>;
    maxHit: Record<'physical' | 'fire' | 'cold' | 'lightning' | 'chaos', number>;
    ehp: number;
    pools: [life: number, es: number, mana: number, manaFree: number, spirit: number, spiritFree: number];
    mitigation: [armour: number, evasion: number, block: number];
    regen: [life: number, mana: number, es: number];
  };
  issues: { severity: string; code: string; message: string; data: Record<string, unknown> }[];
}

const STRUCTURE: Record<string, MockStructure> = {
  'mock-prisma': {
    groups: [
      { label: null, main: true, enabled: true, granted_by: null, gems: [['Faísca Encadeada', false, 20, 20], ['Eco Rápido', true, 3, 0], ['Perfuração', true, 2, 0], ['Foco Elemental', true, 1, 0], ['Cadência Antiga', true, 1, 0, true]] },
      { label: 'Auras', main: false, enabled: true, granted_by: null, gems: [['Aura de Condutância', false, 19, 0], ['Eficiência', true, 2, 0]] },
      { label: null, main: false, enabled: true, granted_by: 'Cajado', gems: [['Orbe Estático', false, 18, 0]] },
      { label: 'Movimento', main: false, enabled: false, granted_by: null, gems: [['Passo Fantasma', false, 12, 0], ['Rapidez', true, 1, 0]] },
    ],
    items: [
      { slot: 'Weapon 1', name: 'Agulha do Vendaval', base: 'Cajado de Quartzo', rarity: 'RARE', type: 'Staff', implicit: ['+18% de chance de bloqueio de feitiço'], explicit: ['+3 ao nível das gemas de raio', '84% de dano de raio aumentado', '+41 de mana máxima', '22% de velocidade de conjuração aumentada'] },
      { slot: 'Body Armour', name: 'Manto Sereno', base: 'Túnica de Seda', rarity: 'RARE', type: 'Body Armour', implicit: [], explicit: ['+188 de escudo de energia máximo', '+62 de vida máxima', '+31% de resistência a frio', '+24% de resistência a raio'] },
      { slot: 'Helmet', name: 'Coroa Fria', base: 'Tiara Simples', rarity: 'RARE', type: 'Helmet', implicit: [], explicit: ['+74 de escudo de energia máximo', '+38% de resistência a fogo', '+12 de espírito'] },
      { slot: 'Gloves', name: 'Toque Partido', base: 'Luvas de Linho', rarity: 'MAGIC', type: 'Gloves', implicit: [], explicit: ['+20% de resistência a raio', '+15 de destreza'] },
      { slot: 'Boots', name: 'Passos de Vidro', base: 'Sapatilhas', rarity: 'RARE', type: 'Boots', implicit: [], explicit: ['25% de velocidade de movimento aumentada', '+44 de vida máxima', '+19% de resistência a caos'] },
      { slot: 'Amulet', name: 'Elo Quieto', base: 'Pingente de Âmbar', rarity: 'UNIQUE', type: 'Amulet', implicit: ['+20 de força'], explicit: ['+1 ao nível de todas as gemas de feitiço', 'Recupera 2% de mana ao conjurar um feitiço'] },
      { slot: 'Ring 1', name: 'Aro Duplo', base: 'Anel de Ferro', rarity: 'RARE', type: 'Ring', implicit: ['+5 de dano físico a ataques'], explicit: ['+29% de resistência a fogo', '+33% de resistência a frio'] },
    ],
    empty: ['Ring 2', 'Belt'],
    defenses: {
      res: { fire: [75, 91], cold: [75, 82], lightning: [68, 68], chaos: [21, 21] },
      maxHit: { physical: 4_120, fire: 9_880, cold: 9_880, lightning: 8_640, chaos: 5_820 },
      ehp: 28_430,
      pools: [3_940, 2_210, 1_480, 610, 230, 30],
      mitigation: [1_180, 6_420, 18],
      regen: [42.5, 61.2, 0],
    },
    issues: [
      { severity: 'warning', code: 'RESIST_BELOW_CAP', message: 'lightning resistance 68% (cap 75%, missing 7)', data: { element: 'lightning', value: 68, cap: 75, missing_to_cap: 7 } },
      { severity: 'warning', code: 'UNRECOGNIZED_GEM', message: "gem 'Cadência Antiga' is not in this PoB2 version", data: { name: 'Cadência Antiga', group: 1, gem_index: 5 } },
      { severity: 'warning', code: 'EMPTY_SLOT', message: 'Ring 2 is empty', data: { slot: 'Ring 2' } },
      { severity: 'warning', code: 'EMPTY_SLOT', message: 'Belt is empty', data: { slot: 'Belt' } },
    ],
  },
  'mock-bastiao': {
    groups: [
      { label: null, main: true, enabled: true, granted_by: null, gems: [['Golpe de Bigorna', false, 20, 0], ['Peso Extra', true, 3, 0], ['Brasa Viva', true, 2, 0], ['Impacto', true, 2, 0]] },
      { label: null, main: false, enabled: true, granted_by: null, gems: [['Grito de Muralha', false, 16, 0], ['Eco', true, 1, 0]] },
    ],
    items: [
      { slot: 'Weapon 1', name: 'Martelo Lento', base: 'Malho de Pedra', rarity: 'RARE', type: 'Two Hand Mace', implicit: ['Atordoa mais fácil'], explicit: ['142% de dano físico aumentado', '+38 de força'] },
      { slot: 'Body Armour', name: 'Couraça Morna', base: 'Placa Batida', rarity: 'RARE', type: 'Body Armour', implicit: [], explicit: ['+612 de armadura', '+91 de vida máxima', '+40% de resistência a fogo'] },
      { slot: 'Helmet', name: 'Elmo Opaco', base: 'Elmo de Ferro', rarity: 'MAGIC', type: 'Helmet', implicit: [], explicit: ['+55 de vida máxima'] },
    ],
    empty: ['Gloves', 'Boots', 'Ring 1', 'Ring 2', 'Belt'],
    defenses: {
      res: { fire: [76, 76], cold: [75, 80], lightning: [75, 75], chaos: [-8, -8] },
      maxHit: { physical: 11_300, fire: 7_410, cold: 7_200, lightning: 7_200, chaos: 4_690 },
      ehp: 41_870,
      pools: [5_210, 0, 620, 120, 100, 0],
      mitigation: [21_400, 420, 31],
      regen: [96, 18, 0],
    },
    issues: [
      { severity: 'error', code: 'ATTRIBUTE_REQUIREMENT_UNMET', message: 'str: have 146, gear/gems need 155', data: { attribute: 'str', have: 146, need: 155, missing: 9 } },
      { severity: 'info', code: 'NEGATIVE_CHAOS_RES', message: 'chaos resistance -8%', data: { value: -8 } },
      { severity: 'warning', code: 'MANA_NOT_SUSTAINED', message: 'mana cost 31/s above regen 18/s', data: { cost: 31.2, regen: 18 } },
    ],
  },
};
// Third build (and any other): a small, early-level skeleton.
const FALLBACK: MockStructure = {
  groups: [{ label: null, main: true, enabled: true, granted_by: null, gems: [['Flecha de Espinho', false, 9, 0], ['Ramificar', true, 1, 0]] }],
  items: [{ slot: 'Weapon 1', name: 'Arco Curvo', base: 'Arco Curvo', rarity: 'NORMAL', type: 'Bow', implicit: [], explicit: [] }],
  empty: ['Helmet', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2', 'Belt'],
  defenses: {
    res: { fire: [12, 12], cold: [30, 30], lightning: [5, 5], chaos: [0, 0] },
    maxHit: { physical: 1_020, fire: 905, cold: 1_160, lightning: 905, chaos: 820 },
    ehp: 2_310,
    pools: [820, 0, 310, 310, 0, 0],
    mitigation: [140, 1_390, 0],
    regen: [4, 9.1, 0],
  },
  issues: [
    { severity: 'warning', code: 'RESIST_BELOW_CAP', message: 'fire resistance 12% (cap 75%, missing 63)', data: { element: 'fire', value: 12, cap: 75, missing_to_cap: 63 } },
    { severity: 'warning', code: 'RESIST_BELOW_CAP', message: 'cold resistance 30% (cap 75%, missing 45)', data: { element: 'cold', value: 30, cap: 75, missing_to_cap: 45 } },
    { severity: 'warning', code: 'RESIST_BELOW_CAP', message: 'lightning resistance 5% (cap 75%, missing 70)', data: { element: 'lightning', value: 5, cap: 75, missing_to_cap: 70 } },
    { severity: 'warning', code: 'NO_MAIN_SKILL_DAMAGE', message: "main skill shows no damage in PoB2", data: {} },
  ],
};
const structureOf = (ctx: MockToolContext) => STRUCTURE[ref(ctx).id] ?? FALLBACK;

const envelope = (ctx: MockToolContext, data: object, warnings: string[] = []) => ({ build: ref(ctx), ...data, warnings, assumptions: ASSUMPTIONS, source: SOURCE, as_of: now() });

// ---- simulation config ----------------------------------------------------------------------------------------------
const PRESETS = {
  MAP: ASSUMPTIONS.enemy,
  BOSS: { enemyIsBoss: 'Boss', enemyLevel: 84, enemyFireResist: 50, enemyColdResist: 50, enemyLightningResist: 50, enemyChaosResist: 30 },
};
let simulation = { context: 'MAP', boss: null as string | null, enemy_level: null as number | null, enemy_resists: null as Record<string, number> | null, pob_config: {} as Record<string, unknown> };

// ---- progression plans (in memory) ----------------------------------------------------------------------------------
const plans = new Map<string, Record<string, unknown>>();
function makePlan(ctx: MockToolContext, objective: string) {
  const b = ref(ctx);
  const levels = [12, 24, 36, 48, 60, 70, 80, 90];
  const phase = (l: number) => (l <= 60 ? 'campaign' : l <= 80 ? 'early_maps' : 'endgame');
  const nodeNames = ['Faísca Curta', 'Mente Clara', 'Fluxo Constante', 'Pele Fina', 'Carga Contida', 'Olho do Raio', 'Reserva Funda', 'Muralha Leve', 'Eco Distante', 'Cabo de Cobre'];
  const checkpoints = levels.map((to, i) => {
    const from = i === 0 ? 1 : levels[i - 1]! + 1;
    const notables = [nodeNames[i % nodeNames.length]!, ...(i % 3 === 0 ? [nodeNames[(i + 4) % nodeNames.length]!] : [])];
    return {
      index: i + 1,
      phase: phase(to),
      level_from: from,
      level_to: to,
      passive_points: Math.min(112, to - 1 + (i > 3 ? 8 : 2 * i)),
      passives: { new: notables.map((name, k) => ({ id: 1000 + i * 10 + k, name, type: 'Notable' })), count: 9 + (i % 4), weapon_set_count: i > 5 ? 2 : 0, notables_and_keystones: notables },
      attribute_nodes_so_far: { str: i, dex: 0, int: 2 * i, unknown: 0 },
      gems: {
        groups: [
          { group: 1, label: 'Faísca Encadeada', is_main: true, skill: { name: 'Faísca Encadeada', gem_level: Math.min(20, 1 + Math.floor(to / 5)) }, supports: i > 0 ? [{ name: 'Eco Rápido', gem_level: 1 + (i > 4 ? 2 : 0) }, ...(i > 2 ? [{ name: 'Perfuração', gem_level: 1 }] : [])] : [] },
        ],
        newly_usable: i === 1 ? ['Eco Rápido'] : i === 3 ? ['Perfuração'] : [],
      },
      attribute_needs_from_gems: { str: 0, dex: 0, int: 20 + 6 * i },
      gear_priorities: [
        { text: i < 5 ? 'Weapon first: the main skill scales most with it.' : 'Cap elemental resistances before harder maps.', basis: 'heuristic' },
        { text: `Gems at this level ask for up to 0 Str / 0 Dex / ${20 + 6 * i} Int.`, basis: 'engine (gem data)' },
      ],
      done: false,
      notes: '',
    };
  });
  const id = `plan-${b.id}-1`;
  const plan = {
    id,
    version: 1,
    title: `${b.name} · plano de nível`,
    build: b,
    created_at: now(),
    updated_at: now(),
    revision: 1,
    as_of: now(),
    objective,
    current_level: null,
    target: { level: 91, damage: { field: 'CombinedDPS', value: 482_760.4 }, life: 3_940, total_ehp: 28_430 },
    checkpoints,
    ascendancy_order: [{ name: 'Tempestade Contida' }, { name: 'Cabo de Cobre' }, { name: 'Pulso Final' }],
    target_diagnosis: [{ priority: 1, severity: 'medium', code: 'RESIST_BELOW_CAP', title: 'Lightning resistance below cap', evidence: { element: 'lightning', value: 68, cap: 75, missing: 7 }, basis: 'engine' }],
    provenance: { engine: ['gem levels', 'attribute needs'], heuristic: ['passive order', 'points per level', 'gear priorities'], not_covered: ['campaign quest rewards'] },
    source: SOURCE,
    notes: '',
    history: [],
  };
  plans.set(id, plan);
  return plan;
}

// ---- market -----------------------------------------------------------------------------------------------------
const LEAGUE = 'Liga Simulada';
const PRICES: { name: string; category: string; kind: string; price: number; exalted: number; volume?: number; listings?: number; change: number; age: number; confidence: string }[] = [
  { name: 'Divine Orb', category: 'Currency', kind: 'currency', price: 1, exalted: 212.4, volume: 98_000, change: 6.1, age: 18, confidence: 'high' },
  { name: 'Exalted Orb', category: 'Currency', kind: 'currency', price: 0.00471, exalted: 1, volume: 412_000, change: -2.3, age: 18, confidence: 'high' },
  { name: 'Chaos Orb', category: 'Currency', kind: 'currency', price: 0.0315, exalted: 6.7, volume: 121_000, change: 0.4, age: 18, confidence: 'high' },
  { name: 'Orbe do Vale', category: 'Currency', kind: 'currency', price: 0.12, exalted: 25.5, volume: 3_400, change: 11.8, age: 18, confidence: 'medium' },
  { name: 'Runa Opaca', category: 'Runes', kind: 'currency', price: 0.04, exalted: 8.5, volume: 900, change: -14.2, age: 3_100, confidence: 'low' },
  { name: 'Essência Turva', category: 'Essences', kind: 'currency', price: 0.009, exalted: 1.9, volume: 15_200, change: 1.2, age: 18, confidence: 'high' },
  { name: 'Coroa Partida', category: 'UniqueArmours', kind: 'unique', price: 0.35, exalted: 74.3, listings: 140, change: -8.5, age: 25, confidence: 'medium' },
  { name: 'Anel do Eco Quieto', category: 'UniqueAccessories', kind: 'unique', price: 2.6, exalted: 552.2, listings: 22, change: 19.4, age: 25, confidence: 'low' },
];
const CATEGORIES = ['Currency', 'Runes', 'Essences', 'UniqueArmours', 'UniqueAccessories'];
const priceRow = (p: (typeof PRICES)[number]) => ({
  name: p.name,
  category: p.category,
  kind: p.kind,
  price: p.price,
  unit: 'divine',
  price_exalted: p.exalted,
  ...(p.volume != null ? { volume: p.volume } : {}),
  ...(p.listings != null ? { listings: p.listings } : {}),
  change_7d_pct: p.change,
  source: 'mercado simulado',
  as_of: minutesAgo(p.age),
  fetched_at: minutesAgo(2),
  age_minutes: p.age,
  confidence: p.confidence,
  ...(p.age > 2_880 ? { stale: true } : {}),
});
const findPrice = (name: unknown) => {
  const n = String(name ?? '').trim().toLowerCase();
  const alias: Record<string, string> = { divine: 'divine orb', exalted: 'exalted orb', exalt: 'exalted orb', chaos: 'chaos orb' };
  return PRICES.find((p) => p.name.toLowerCase() === (alias[n] ?? n));
};
const leagueOf = (args: Args) => {
  const asked = typeof args.league === 'string' && args.league ? args.league : LEAGUE;
  if (![LEAGUE, `HC ${LEAGUE}`, 'Standard'].includes(asked)) throw fail('NOT_FOUND', `Unknown league "${asked}".`);
  return asked;
};

/** Invented classes (not game data), for the "Nova build" panel. */
const MOCK_CLASSES = [
  { id: 1, name: 'Arcanista', ascendancies: ['Guardiã da Tormenta', 'Tecelã de Prismas'] },
  { id: 2, name: 'Sentinela', ascendancies: ['Forjador', 'Baluarte'] },
  { id: 3, name: 'Andarilha', ascendancies: ['Caçadora de Espinhos'] },
];

/**
 * An invented Build Planner import (D39): three stages of a made-up guide, with something left out, a line PoB2 did
 * not read and what the conversion supposed, so the report can be seen without the engine. No game data.
 */
function mockPlannerImport(archive: string | null, fileCount: number): PlannerImport {
  const stage = (index: number, label: string, level: number, source: 'name' | 'passives', dps: number, life: number, more: Partial<PlannerStage> = {}): PlannerStage => ({
    index,
    label,
    revision: `r${index}`,
    current: index === 3,
    name: `${label} - Espinhos de Teste`,
    file: `${label}.build`,
    class: 'Andarilha',
    ascendancy: 'Caçadora de Espinhos',
    level: { value: level, source, inferred: true, by_passives: level + (source === 'name' ? 1 : 0), by_name: source === 'name' ? level : null },
    counts: { passives: { listed: 10 * index, in: 10 * index, left_out: 0 }, gems: { listed: 4 * index, in: 4 * index, left_out: 0, groups: index + 1 }, items: { listed: 9, in: 9, left_out: 0 }, item_mods: { listed: 12 * index, unverified: 0 } },
    main_skill: { group: 1, skill: 'Flecha de Espinho', source: 'highest_dps' },
    left_out: [],
    unverified: [],
    notes: [
      source === 'name' ? { code: 'LEVEL_INFERRED', level, source, by_passives: level + 1, by_name: level } : { code: 'LEVEL_INFERRED', level, source, by_passives: level },
      { code: 'GEM_LEVELS_DEFAULT', gems: 4 * index, level },
      { code: 'ATTRIBUTES_ASSIGNED', str: 1, dex: 2 * index, int: 0, rule: 'requirements' },
      { code: 'MAIN_SKILL_INFERRED', skill: 'Flecha de Espinho', group: 1, source: 'highest_dps' },
    ],
    summary: { class: 'Andarilha', ascendancy: 'Caçadora de Espinhos', level, main_skill: 'Flecha de Espinho', primary_dps: { field: 'FullDPS', value: dps, confidence: 'high' }, life },
    ...more,
  });
  return {
    format: 'poe2-build-planner',
    author: 'autora-de-teste',
    link: 'https://guias.invalid/espinhos-de-teste',
    ...(archive ? { archive: { name: archive, entries: fileCount + 1 } } : {}),
    stages: [
      stage(1, 'Ato 1', 14, 'passives', 96.4, 310),
      stage(2, 'Ato 3', 41, 'passives', 2180, 742, { notes: [{ code: 'LEVEL_INFERRED', level: 41, source: 'passives', by_passives: 41 }, { code: 'ATTRIBUTES_UNASSIGNED', nodes: 2 }, { code: 'ITEM_RARITY_INFERRED', items: 9 }] }),
      stage(3, 'Nível 80', 80, 'name', 31450, 1986, {
        counts: { passives: { listed: 96, in: 94, left_out: 2 }, gems: { listed: 24, in: 23, left_out: 1, groups: 7 }, items: { listed: 10, in: 9, left_out: 1 }, item_mods: { listed: 41, unverified: 2 } },
        left_out: [
          { kind: 'passive', code: 'UNKNOWN_PASSIVE', id: 'teste_passivo_novo_1' },
          { kind: 'passive', code: 'NOT_CONNECTED', id: 'teste_passivo_solto', name: 'Passo Firme' },
          { kind: 'gem', code: 'UNKNOWN_GEM', id: 'Metadata/Teste/GemaQueNaoExiste', role: 'support', of: 'Flecha de Espinho' },
          { kind: 'item', code: 'UNKNOWN_UNIQUE', inventory_id: 'Amulet1', unique_name: 'Amuleto de Teste' },
        ],
        unverified: [
          { kind: 'item_mod', slot: 'Charm 1', item: 'Amuleto simples', line: 'Efeito inventado que o motor não lê', reason: 'NOT_RECOGNIZED' },
          { kind: 'item_mod', slot: 'Helmet', item: 'Elmo simples', line: '+10 de Vida e algo que o motor não lê', reason: 'PARTLY_RECOGNIZED', unparsed: 'e algo que o motor não lê' },
        ],
      }),
    ],
    files_left_out: archive ? [{ name: 'leia-me.txt', reason: 'zip-entry-not-accepted' }] : [],
  };
}

// ---- the tools ----------------------------------------------------------------------------------------------------
const TOOLS: Record<string, MockTool> = {
  ...SCALE_MOCK_TOOLS,
  async import_build(args) {
    const input = String(args.input ?? '').trim();
    await wait(1_600);
    // A Build Planner file (.build), several of them, or a .zip of them (D39).
    const files = Array.isArray(args.files) ? args.files.length : 0;
    if (files || args.zip_base64 || input.startsWith('{')) {
      if (input.startsWith('{') && !/"passives"|"skills"|"inventory_slots"/.test(input)) throw fail('IMPORT_FAILED', 'The JSON is not a Build Planner (.build) file.', { reason: 'planner-not-a-build', file: '' });
      const planner = mockPlannerImport(args.zip_base64 ? String(args.file_name || 'guia.zip') : null, files || 3);
      if (!args.zip_base64 && files <= 1) planner.stages = planner.stages.slice(2).map((st) => ({ ...st, index: 1, revision: 'r1' }));
      return {
        build: { id: 'mock-veu', name: String(args.name || 'Espinhos de Teste'), revision: planner.stages[planner.stages.length - 1]!.revision },
        import_outcome: 'created',
        validated: true,
        summary: planner.stages[planner.stages.length - 1]!.summary ?? undefined,
        planner,
        warnings: [],
        source: SOURCE,
        as_of: now(),
      };
    }
    if (input.length < 10) throw fail('INVALID_ARGS', 'input: must NOT have fewer than 10 characters');
    if (/maxroll/i.test(input)) throw fail('IMPORT_FAILED', 'This link has no Path of Building for the app to calculate.', { reason: 'no-pob', kind: 'maxroll-guide' });
    if (/poe\.ninja\//i.test(input)) throw fail('IMPORT_FAILED', 'poe.ninja links are not imported: ask for the PoB code.', { reason: 'ninja-link' });
    if (/mobalytics\.gg\/.*\/profile\//i.test(input)) throw fail('IMPORT_FAILED', "This Mobalytics build has no Path of Building. Its page lets you download the game's Build Planner file.", { reason: 'no-pob', kind: 'mobalytics-profile', planner_file: true });
    if (/^https?:\/\//i.test(input) && !/pobb\.in/i.test(input)) throw fail('IMPORT_FAILED', 'This link is not from a site the app imports.', { reason: 'unsupported' });
    if (!/^https?:\/\//i.test(input) && /\s/.test(input) && !input.startsWith('<')) throw fail('IMPORT_FAILED', 'This is not a build the app reads (unsupported).', { reason: 'unsupported-input' });
    const link = /^https?:\/\//i.test(input);
    return {
      build: { id: 'mock-veu', name: 'Véu de Espinhos', revision: 'r1' },
      import_outcome: link ? 'unchanged' : 'created',
      validated: true,
      summary: { class: 'Andarilha', ascendancy: null, level: 38, main_skill: 'Flecha de Espinho' },
      warnings: [],
      source: SOURCE,
      as_of: now(),
    };
  },
  async list_build_classes() {
    await wait(150);
    return { classes: MOCK_CLASSES, tree_version: 'mock', pob_version: 'mock', source: SOURCE, as_of: now() };
  },
  async create_build(args) {
    await wait(900);
    const cls = MOCK_CLASSES.find((c) => c.name === args.class);
    if (!cls) throw fail('INVALID_ARGS', `PoB2 has no class named '${String(args.class)}'`, { reason: 'unknown-class' });
    const asc = args.ascendancy ? String(args.ascendancy) : null;
    if (asc && !cls.ascendancies.includes(asc)) throw fail('INVALID_ARGS', `'${asc}' is not an ascendancy of ${cls.name}`, { reason: 'unknown-ascendancy' });
    const level = Number(args.level) || 1;
    return {
      build: { id: 'mock-veu', name: String(args.name ?? '').trim() || `${asc ?? cls.name} ${level}`, revision: 'r1' },
      from_scratch: { class: cls.name, ascendancy: asc, level, tree_version: 'mock', ...(String(args.name ?? '').trim() ? {} : { default_name: true }) },
      empty: true,
      summary: { class: cls.name, ascendancy: asc, level, main_skill: null },
      warnings: [],
      note: 'Simulated: the list does not change.',
      source: SOURCE,
      as_of: now(),
    };
  },
  async rename_build(args) {
    await wait(200);
    if (!String(args.name ?? '').trim()) throw fail('INVALID_ARGS', 'The new name is empty.');
    return { build: { id: String(args.build), name: String(args.name).trim() }, previous_name: '', note: 'Simulated: the list does not change.' };
  },
  async delete_build(args) {
    await wait(300);
    if (!args.build) throw fail('INVALID_ARGS', 'build is required');
    return { deleted: String(args.build), note: 'Simulated: the list does not change.' };
  },
  list_skills(_args, ctx) {
    const s = structureOf(ctx);
    const groups: Record<string, unknown>[] = s.groups.map((g, i) => ({
      index: i + 1,
      label: g.label,
      main: g.main,
      enabled: g.enabled,
      loaded: true,
      granted_by: g.granted_by,
      gems: g.gems.map(([name, support, level, quality, unrecognized], k) => ({ gem_index: k + 1, name, support, level, quality, enabled: true, ...(unrecognized ? { unrecognized: true } : {}) })),
    }));
    // A group of the build file PoB2 folded into a granted group when it calculated the build (D35 item e).
    const granted = s.groups.findIndex((g) => g.granted_by);
    if (granted >= 0) {
      const g = s.groups[granted]!;
      const position = s.groups.length + 1;
      groups.push({
        index: `file:${position}`,
        label: null,
        main: false,
        enabled: true,
        loaded: false,
        file_position: position,
        not_loaded: { reason: 'MERGED', merged_into: granted + 1 },
        granted_by: g.granted_by,
        gems: g.gems.slice(0, 1).map(([name, support], k) => ({ gem_index: k + 1, name, support, level: 1, quality: 0, enabled: true })),
      });
    }
    return envelope(ctx, { skill_set: { id: 1, title: '' }, main_skill: s.groups.find((g) => g.main)?.gems[0]?.[0] ?? null, groups });
  },
  list_items(_args, ctx) {
    const s = structureOf(ctx);
    return envelope(ctx, { items: s.items.map(({ implicit, explicit, ...rest }) => ({ ...rest, mods: { implicit, explicit } })), empty_main_slots: s.empty });
  },
  get_defenses(_args, ctx) {
    const d = structureOf(ctx).defenses;
    const resistances = Object.fromEntries(
      Object.entries(d.res).map(([el, [value, uncapped]]) => [el, { value, cap: 75, total_uncapped: uncapped, overcap: Math.max(0, uncapped - 75), missing_to_cap: Math.max(0, 75 - value), at_cap: value >= 75 }]),
    );
    const worst = Object.entries(d.maxHit).sort((a, b) => a[1] - b[1])[0]!;
    return envelope(ctx, {
      defenses: {
        resistances,
        max_hit: { by_type: d.maxHit, worst: { type: worst[0], value: worst[1] } },
        ehp: d.ehp,
        pools: { life: d.pools[0], life_unreserved: d.pools[0], energy_shield: d.pools[1], mana: d.pools[2], mana_unreserved: d.pools[3], spirit: d.pools[4], spirit_unreserved: d.pools[5] },
        mitigation: { armour: d.mitigation[0], evasion: d.mitigation[1], block_chance_pct: d.mitigation[2] },
        recovery: { life_regen_per_second: d.regen[0], mana_regen_per_second: d.regen[1], es_regen_per_second: d.regen[2] },
      },
    });
  },
  validate_build(_args, ctx) {
    const issues = structureOf(ctx).issues;
    return envelope(ctx, { valid: !issues.some((i) => i.severity === 'error'), issues });
  },
  diagnose_build(_args, ctx) {
    const issues = structureOf(ctx).issues;
    const sev: Record<string, string> = { error: 'critical', warning: 'medium', info: 'low' };
    const problems = [
      ...issues.filter((i) => i.code !== 'EMPTY_SLOT' && i.code !== 'UNRECOGNIZED_GEM').map((i, k) => ({ priority: k + 1, severity: sev[i.severity] ?? 'medium', code: i.code, title: i.message, evidence: i.data, basis: 'engine', suggestion: '' })),
      { priority: issues.length + 1, severity: 'medium', code: 'WEAK_DAMAGE_TYPE', title: 'Low maximum hit against chaos damage', evidence: { type: 'chaos', max_hit: structureOf(ctx).defenses.maxHit.chaos }, basis: 'heuristic', suggestion: 'Raise chaos resistance or other mitigation.' },
    ];
    const summary = { critical: 0, high: 0, medium: 0, low: 0 } as Record<string, number>;
    for (const p of problems) summary[p.severity] = (summary[p.severity] ?? 0) + 1;
    return envelope(ctx, { summary, problems, checks: ['attributes', 'reservation', 'mana', 'resistances', 'max hit', 'pools'], not_checked: ['flasks', 'leech uptime'] });
  },
  get_simulation_config() {
    const enemy = { ...(simulation.context === 'BOSS' ? PRESETS.BOSS : PRESETS.MAP), ...(simulation.enemy_level ? { enemyLevel: simulation.enemy_level } : {}) };
    return { simulation, effective: { context: simulation.context, enemy, note: 'Simulated preset.' }, presets: PRESETS, source: 'copilot settings (simulado)', as_of: now() };
  },
  async set_simulation_config(args) {
    await wait(300);
    if (args.reset) simulation = { context: 'MAP', boss: null, enemy_level: null, enemy_resists: null, pob_config: {} };
    if (typeof args.context === 'string') {
      if (!['MAP', 'BOSS', 'BUILD'].includes(args.context)) throw fail('INVALID_ARGS', 'context must be MAP, BOSS or BUILD');
      simulation = { ...simulation, context: args.context };
    }
    if ('boss' in args) simulation = { ...simulation, boss: (args.boss as string | null) ?? null };
    if ('enemy_level' in args) {
      const lvl = args.enemy_level as number | null;
      if (lvl !== null && (!Number.isInteger(lvl) || lvl < 1 || lvl > 100)) throw fail('INVALID_ARGS', 'enemy_level must be an integer between 1 and 100');
      simulation = { ...simulation, enemy_level: lvl };
    }
    return { simulation, note: 'Applies to every following engine call; cached numbers are recomputed.', source: 'copilot settings (simulado)', as_of: now() };
  },
  async simulate_item(args, ctx) {
    const text = String(args.item_text ?? '');
    await wait(900);
    if (!/Rarity:/i.test(text) || text.length < 10) throw fail('ITEM_PARSE_FAILED', 'Could not read the item text (no "Rarity:" line).');
    const cls = /Item Class:\s*(.+)/i.exec(text)?.[1]?.trim() ?? '';
    const isRing = /ring/i.test(cls);
    const isBoots = /boot/i.test(cls);
    const compatible = isRing ? ['Ring 1', 'Ring 2'] : isBoots ? ['Boots'] : ['Helmet'];
    const slots = typeof args.slot === 'string' && args.slot ? [args.slot] : compatible;
    const lines = text.split(/\r?\n/).filter((l) => l && !l.startsWith('--') && !/:/.test(l));
    const s = structureOf(ctx);
    const results = slots.map((slot, i) => {
      const current = s.items.find((it) => it.slot === slot);
      const sign = i === 0 ? 1 : -1;
      const dps = [482_760.4, 482_760.4 * (1 + sign * 0.062)];
      return {
        slot,
        replaces: current ? { name: current.name, base: current.base, rarity: current.rarity, type: current.type } : null,
        verdict: sign > 0 ? 'MINOR_UPGRADE' : 'MINOR_DOWNGRADE',
        verdict_label: sign > 0 ? 'Minor upgrade' : 'Minor downgrade',
        score: sign > 0 ? 6.2 : -6.2,
        primary: { field: 'CombinedDPS', before: dps[0], after: dps[1], abs: dps[1]! - dps[0]!, pct: sign * 6.2, confidence: 'high' },
        deltas: [
          { field: 'CombinedDPS', label: 'Combined DPS', before: dps[0], after: dps[1], abs: dps[1]! - dps[0]!, pct: sign * 6.2, direction: sign > 0 ? 'better' : 'worse' },
          { field: 'TotalEHP', label: 'Effective HP', before: 28_430, after: 28_430 - sign * 910, abs: -sign * 910, pct: -sign * 3.2, direction: sign > 0 ? 'worse' : 'better' },
          { field: 'Life', label: 'Life', before: 3_940, after: 3_940 - sign * 62, abs: -sign * 62, pct: -sign * 1.57, direction: sign > 0 ? 'worse' : 'better' },
          { field: 'Speed', label: 'Speed', before: 6.82, after: 6.82, abs: 0, pct: 0, direction: 'neutral' },
          { field: 'CritChance', label: 'Crit chance', before: 41.3, after: 41.3 + sign * 2.4, abs: sign * 2.4, pct: null, direction: sign > 0 ? 'better' : 'worse' },
          { field: 'CritMultiplier', label: 'Crit multiplier', before: 2.85, after: 2.85 + sign * 0.12, abs: sign * 0.12, pct: sign * 4.21, direction: sign > 0 ? 'better' : 'worse' },
        ],
        resists: [
          { key: 'fire', cur: 75, cand: 75, cap: 75, state: 'AT_CAP' },
          { key: 'cold', cur: 75, cand: sign > 0 ? 71 : 75, cap: 75, state: sign > 0 ? 'CAP_LOST' : 'AT_CAP' },
          { key: 'lightning', cur: 68, cand: 68 + sign * 4, cap: 75, state: 'BELOW_CAP' },
        ],
        warnings: sign > 0 ? ['RES_CAP_LOST: cold_res drops below cap (75 -> 71, cap 75)'] : [],
      };
    });
    return envelope(ctx, {
      item: { name: lines[0] ?? null, base: lines[1] ?? null, rarity: /Rarity:\s*(\w+)/i.exec(text)?.[1]?.toUpperCase() ?? null, type: isRing ? 'Ring' : isBoots ? 'Boots' : 'Helmet', level_req: 60, requirements: { str: 0, dex: 0, int: 0 } },
      compatible_slots: compatible,
      recommended_slot: results[0]?.slot ?? null,
      results,
      saved_build_changed: false,
      timings: { evaluate_ms: 900 },
    });
  },
  async create_progression_plan(args, ctx) {
    await wait(1_400);
    const plan = makePlan(ctx, typeof args.objective === 'string' ? args.objective : 'balanced');
    return { plan, saved: { id: plan.id, file: `plans/${plan.id}.json` }, warnings: [] };
  },
  get_progression_plan(args, ctx) {
    if (args.list) return { plans: [...plans.values()].map((p) => ({ id: p.id, title: p.title, build: p.build, objective: p.objective, revision: p.revision, checkpoints: (p.checkpoints as unknown[]).length, created_at: p.created_at, updated_at: p.updated_at })), source: 'copilot plan store (simulado)', as_of: now() };
    const id = typeof args.plan === 'string' ? args.plan : `plan-${ref(ctx).id}-1`;
    const plan = plans.get(id);
    if (!plan) throw fail('NOT_FOUND', `No progression plan for this build (${id}).`);
    return { plan, source: 'copilot plan store (simulado)', as_of: now() };
  },
  async update_progression_plan(args) {
    await wait(350);
    const plan = plans.get(String(args.plan));
    if (!plan) throw fail('NOT_FOUND', 'Plan not found.');
    const checkpoints = plan.checkpoints as { index: number; level_from: number; level_to: number; done: boolean; notes: string }[];
    const changes: string[] = [];
    for (const c of (args.checkpoints as { index: number; done?: boolean; notes?: string }[] | undefined) ?? []) {
      const cp = checkpoints.find((x) => x.index === c.index);
      if (!cp) continue;
      if (typeof c.done === 'boolean') cp.done = c.done;
      if (typeof c.notes === 'string') cp.notes = c.notes;
      changes.push(`checkpoint ${c.index}`);
    }
    if (typeof args.current_level === 'number') {
      plan.current_level = args.current_level;
      changes.push('current_level');
    }
    plan.revision = Number(plan.revision) + 1;
    plan.updated_at = now();
    const lvl = plan.current_level as number | null;
    const current = lvl == null ? null : (checkpoints.find((c) => lvl >= c.level_from && lvl <= c.level_to) ?? null);
    return { plan, changes, current_checkpoint: current, warnings: [], source: 'copilot plan store (simulado)' };
  },
  async export_build_planner(args, ctx) {
    await wait(700);
    const b = ref(ctx);
    const plan = typeof args.plan === 'string' ? plans.get(args.plan) : undefined;
    const content = JSON.stringify({ name: b.name, author: 'Lodestar', simulated: true, passives: [], skills: [] }, null, 2);
    return {
      build: b,
      file_name: `${b.name}.build`,
      suggested_path: `C:\\Users\\simulado\\Documents\\My Games\\Path of Exile 2\\BuildPlanner\\${b.name}.build`,
      game_folder_exists: true,
      file_exists: false,
      summary: { name: b.name, ascendancy: 'Simulada1', passives: 120, passives_with_level_interval: plan ? 112 : 0, skills: 4, supports: 7, inventory_slots: 7 },
      tree: { version: '0_4', latest: '0_4', available: ['0_4'], converted: null },
      unrecognized_gems: b.id === 'mock-prisma' ? [{ name: 'Cadência Antiga', group: 1, gem_index: 5 }] : [],
      content,
      exporter: 'simulado',
      limitations: ['Simulated file: the game will not load it.'],
      next_step: 'Save the file in the BuildPlanner folder; the game picks it up.',
      warnings: [],
      source: SOURCE,
      as_of: now(),
    };
  },
  async save_build_planner_file(args) {
    await wait(200);
    return { path: `C:\\Users\\simulado\\Documents\\My Games\\Path of Exile 2\\BuildPlanner\\${String(args.file_name ?? 'build.build')}`, bytes: String(args.content ?? '').length, overwritten: false, as_of: now() };
  },
  list_leagues() {
    return {
      leagues: [
        { id: LEAGUE, name: LEAGUE, hardcore: false, indexed: true },
        { id: `HC ${LEAGUE}`, name: `HC ${LEAGUE}`, hardcore: true, indexed: false },
        { id: 'Standard', name: 'Standard', hardcore: false, indexed: false },
      ],
      suggested: LEAGUE,
      source: 'mercado simulado',
      as_of: minutesAgo(18),
      fetched_at: minutesAgo(2),
      categories: [{ provider: 'mercado simulado', label: 'Mercado simulado (dados inventados)', update_interval: 'about hourly', categories: CATEGORIES }],
    };
  },
  async get_market_prices(args) {
    await wait(400);
    const league = leagueOf(args);
    if (Array.isArray(args.items)) {
      const results = (args.items as { name?: string; rarity?: string }[]).map((it) => {
        if (['rare', 'magic', 'normal'].includes(String(it.rarity ?? ''))) return { name: it.name ?? '', rarity: it.rarity, price: null, confidence: 'none', reason: 'Aggregated prices exist only for currency-like items and uniques.' };
        const p = findPrice(it.name);
        return p ? priceRow(p) : { name: it.name ?? '', price: null, confidence: 'none', reason: 'Not found in the simulated market.' };
      });
      return { league, unit: 'divine', results, note: 'Prices are aggregates of the market; never the price of one specific rare.' };
    }
    const category = typeof args.category === 'string' ? args.category : 'Currency';
    const q = String(args.query ?? '').toLowerCase();
    const rows = PRICES.filter((p) => p.category === category && (!q || p.name.toLowerCase().includes(q))).map(priceRow);
    const stale = rows.some((r) => 'stale' in r);
    return {
      league,
      category,
      unit: 'divine',
      total: rows.length,
      results: rows.map(({ source: _s, as_of: _a, fetched_at: _f, ...rest }) => rest),
      source: 'mercado simulado',
      as_of: minutesAgo(category === 'Runes' ? 3_100 : 18),
      fetched_at: minutesAgo(2),
      ...(stale ? { stale: true, warnings: ['Cached copy (simulated): the source has no newer prices.'] } : {}),
    };
  },
  async convert_currency(args) {
    await wait(250);
    const league = leagueOf(args);
    const amount = Number(args.amount);
    if (!Number.isFinite(amount) || amount < 0) throw fail('INVALID_ARGS', 'amount must be a number >= 0');
    const f = findPrice(args.from);
    const t = findPrice(args.to);
    if (!f || !t) throw fail('NOT_FOUND', `No exchange price for "${!f ? String(args.from) : String(args.to)}".`);
    const rate = f.price / t.price;
    return { league, amount, from: f.name, to: t.name, result: Math.round(amount * rate * 1e4) / 1e4, rate: Math.round(rate * 1e6) / 1e6, via: 'divine', source: 'mercado simulado', as_of: minutesAgo(Math.max(f.age, t.age)), confidence: f.confidence === 'high' && t.confidence === 'high' ? 'high' : 'medium', ...(f.age > 2_880 || t.age > 2_880 ? { stale: true } : {}), note: 'Market rate from aggregated trades; a real trade may differ (spread, stock).' };
  },
  async get_price_history(args) {
    await wait(300);
    const league = leagueOf(args);
    const p = findPrice(args.name);
    if (!p) throw fail('NOT_FOUND', `No price history for "${String(args.name)}".`);
    const start = p.price / (1 + p.change / 100);
    const points = Array.from({ length: 7 }, (_, i) => ({ t_approx: minutesAgo(p.age + (6 - i) * 1_440), price: Math.round((start + ((p.price - start) * i) / 6) * (1 + (i % 2 ? 0.03 : -0.02)) * 1e5) / 1e5 }));
    points[6]!.price = p.price;
    return {
      name: p.name,
      league,
      trend: p.change > 2 ? 'up' : p.change < -2 ? 'down' : 'flat',
      change_pct: p.change,
      series: [{ source: 'mercado simulado', resolution: 'day (approximate)', unit: 'divine', derived_from: '7-day sparkline of % change', points, change_7d_pct: p.change, as_of: minutesAgo(p.age) }],
      note: 'Trend is a description of past prices, not a forecast.',
    };
  },
};

registerMockTools(TOOLS);

/** The tools this folder simulates: with the simulated bridge, the screens treat them as available. */
export const MOCK_TOOL_NAMES = new Set(Object.keys(TOOLS));
