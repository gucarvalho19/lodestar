// Simulated answer of rank_reference_changes (D43) for `npm run ui:dev`. Every name and number is invented, like the
// rest of the simulated bridge; not game data. The objective reorders the same invented measurements, as the real
// tool does (it measures every change alone and sorts by the objective's score).
import { registerMockTools } from '@/lib/bridge-mock';
import type { Args } from '@/lib/bridge';
import type { RefRow } from './reference-changes';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const node = (id: number, name: string, type = 'Normal') => ({ id, name, type });
const change = (field: string, before: number, pct: number) => ({ field, before, after: Math.round(before * (1 + pct / 100)), abs: Math.round((before * pct) / 100), pct });
const DPS = 182_400;
const EHP = 24_150;

/** The invented differences, each with what "PoB2" measured for it alone. */
const ROWS: (RefRow & { dmg: number; def: number; bucket?: 'blocked' })[] = [
  {
    id: 'item:Helmet', kind: 'item', slot: 'Helmet', item: { name: 'Coroa do Vigia', base: 'Elmo de teste', rarity: 'RARE' }, replaces: { name: 'Capuz Gasto', base: 'Capuz de teste', rarity: 'MAGIC' },
    changes: [{ type: 'equip_item', slot: 'Helmet', item_text: 'Rarity: RARE\nCoroa do Vigia\nElmo de teste\n+60 to maximum Life' }], dmg: 4.2, def: 18.6,
    side_effects: [{ field: 'Life', before: 3120, after: 3180, abs: 60, pct: 1.9 }], problems: [],
  },
  {
    id: 'passive:4101', kind: 'passive', node_kind: 'notable', target: node(4101, 'Mira Paciente', 'Notable'), path: [node(4099, 'Precisão'), node(4100, 'Destreza'), node(4101, 'Mira Paciente', 'Notable')], includes: [], cost: 3, route: 'reference', refunds: [node(3020, 'Raio de Mana')],
    points: { pool: 'passive', cost: 3, available: 2, refunded: 1, missing: 0 }, changes: [{ type: 'deallocate_passive', node: 3020 }, { type: 'allocate_passive', node: 4099 }, { type: 'allocate_passive', node: 4100 }, { type: 'allocate_passive', node: 4101 }],
    dmg: 11.8, def: 0, side_effects: [{ field: 'ManaUnreserved', before: 410, after: 388, abs: -22, pct: -5.4 }], problems: [],
  },
  {
    id: 'gem:2:apoio veloz', kind: 'gem', group: 2, skill: 'Lança Estática', gem: 'Apoio Veloz', replaces_gem: 'Apoio Lento', changes: [{ type: 'set_gem', group: 2, gem_index: 3, gem: 'Apoio Veloz', level: 18, quality: 0 }],
    dmg: 9.1, def: 0, side_effects: [{ field: 'ReqInt', before: 88, after: 112, abs: 24, pct: 27.3 }], problems: ['ATTRIBUTE_REQUIREMENT_UNMET: int 104/112 (missing 8)'],
  },
  {
    id: 'passive:5220', kind: 'passive', node_kind: 'keystone', target: node(5220, 'Pacto do Vidro', 'Keystone'), path: [node(5216, 'Dano'), node(5217, 'Dano'), node(5218, 'Golpe Firme', 'Notable'), node(5219, 'Dano'), node(5220, 'Pacto do Vidro', 'Keystone')],
    includes: [node(5218, 'Golpe Firme', 'Notable')], cost: 5, route: 'reference', refunds: [node(3020, 'Raio de Mana')], points: { pool: 'passive', cost: 5, available: 2, refunded: 1, missing: 2 },
    changes: [{ type: 'deallocate_passive', node: 3020 }, ...[5216, 5217, 5218, 5219, 5220].map((n) => ({ type: 'allocate_passive', node: n }))], dmg: 26.5, def: -9.2, problems: [], usable: { ok: false, points_missing: 2 }, bucket: 'blocked',
  },
  {
    id: 'item:Amulet', kind: 'item', slot: 'Amulet', item: { name: 'Elo da Tempestade', base: 'Amuleto de teste', rarity: 'UNIQUE' }, replaces: { name: 'Colar Simples', base: 'Amuleto de teste', rarity: 'RARE' },
    changes: [{ type: 'equip_item', slot: 'Amulet', item_text: 'Rarity: UNIQUE\nElo da Tempestade\nAmuleto de teste' }], dmg: 31.0, def: 2.1, problems: [], usable: { ok: false, level_required: 72, character_level: 64 }, bucket: 'blocked',
  },
  {
    id: 'group:b5', kind: 'skill_group', skill: 'Arauto da Faísca', reference_group: 5, gems_added: ['Arauto da Faísca', 'Apoio Amplo'], changes: [{ type: 'add_skill_group', gems: [{ gem: 'Arauto da Faísca', level: 16 }, { gem: 'Apoio Amplo', level: 1 }] }],
    dmg: 6.3, def: 0, side_effects: [{ field: 'SpiritUnreserved', before: 30, after: 0, abs: -30, pct: -100 }], problems: [],
  },
  {
    id: 'item:Ring 2', kind: 'item', slot: 'Ring 2', item: { name: 'Aro do Guia', base: 'Anel de teste', rarity: 'RARE' }, replaces: { name: 'Anel Frio', base: 'Anel de teste', rarity: 'RARE' },
    changes: [{ type: 'equip_item', slot: 'Ring 2', item_text: 'Rarity: RARE\nAro do Guia\nAnel de teste' }], dmg: 3.5, def: -6.8, problems: ['RES_CAP_LOST: cold 75% -> 61% (cap 75%)'],
  },
  {
    id: 'gem:2:apoio largo', kind: 'gem', group: 2, skill: 'Lança Estática', gem: 'Apoio Largo', replaces_gem: null, needs_free_socket: true, changes: [{ type: 'set_gem', group: 2, gem: 'Apoio Largo', level: 18, quality: 0 }],
    dmg: 0, def: 0, problems: [],
  },
];

const NOT_MEASURED: RefRow[] = [
  { id: 'item:Jewel 1', kind: 'item', slot: 'Jewel 1', item: { name: 'Joia do Guia', base: 'Joia de teste', rarity: 'RARE' }, replaces: null, reason: 'JEWEL_SOCKETS_NOT_SUPPORTED' },
  { id: 'group:b6', kind: 'skill_group', skill: 'Golpe do Item', reference_group: 6, granted_by: 'Item:9:Elo da Tempestade', reason: 'GROUP_GRANTED_BY_SOURCE' },
  { id: 'passives:weapon-sets', kind: 'passive', reason: 'WEAPON_SET_PASSIVE', count: 4 },
];

const score = (objective: string, dmg: number, def: number) => (objective === 'defense' ? def : objective === 'damage' ? dmg : Math.round(((dmg + def) / 2) * 100) / 100);

registerMockTools({
  async rank_reference_changes(args: Args) {
    await wait(1600);
    const objective = args.objective === 'damage' || args.objective === 'defense' ? args.objective : 'balanced';
    const rows = ROWS.map(({ dmg, def, bucket, ...r }) => {
      const s = score(objective, dmg, def);
      const row: RefRow = { ...r, damage: change('CombinedDPS', DPS, dmg), defense: change('TotalEHP', EHP, def), score_pct: s, usable: r.usable ?? { ok: true }, side_effects: r.side_effects ?? [] };
      if (row.cost) row.score_per_point_pct = Math.round((s / row.cost) * 1000) / 1000;
      return { row, s, bucket };
    }).sort((x, y) => y.s - x.s);
    const pick = (f: (x: (typeof rows)[number]) => boolean) => rows.filter(f).map((x) => x.row);
    const ranking = pick((x) => !x.bucket && x.s > 0.05);
    const blocked = pick((x) => x.bucket === 'blocked');
    const worse = pick((x) => !x.bucket && x.s < -0.05);
    const neutral = pick((x) => !x.bucket && Math.abs(x.s) <= 0.05);
    const character = String(args.character || 'mock-prisma');
    const reference = String(args.reference || 'mock-bastiao');
    return {
      build: { id: character, name: 'Personagem simulado', revision: 'r3' },
      objective,
      character: { id: character, name: 'Personagem simulado', revision: 'r3', level: 64, main_skill: 'Lança Estática' },
      reference: { id: reference, name: 'Guia simulado', revision: String(args.reference_revision || 'r1'), level: 90, main_skill: 'Lança Estática', stage: null, stage_choice: 'current', stages: 0, from_planner: false },
      damage_metric: { field: 'CombinedDPS', value: DPS, confidence: 'high' },
      points: { level: 64, spent: 75, total_at_level: 77, available: 2, quest_points: 14, extra_points: 0, ascendancy_spent: 4, basis: 'pob2 progress estimate' },
      gains_additive: false,
      ranking,
      blocked,
      worse,
      neutral,
      not_verified: [],
      not_measured: NOT_MEASURED,
      counts: { differences: ROWS.length + NOT_MEASURED.length, measured: ROWS.length, ranking: ranking.length, blocked: blocked.length, worse: worse.length, neutral: neutral.length, not_verified: 0, not_measured: NOT_MEASURED.length },
      search: { candidates_evaluated: ROWS.length, candidates_considered: ROWS.length, truncated: false, partial: false, time_ms: 6400, time_limit_ms: 30_000 },
      evidence: 'simulated',
      warnings: [],
      assumptions: { context: 'MAP' },
    };
  },
});
