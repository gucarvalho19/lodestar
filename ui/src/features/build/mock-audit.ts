// Simulated answers of audit_gear and audit_passives (docs/decisoes.md D44) for `npm run ui:dev`. Everything is
// invented: item names, passive names and every number. Not game data; keep it so. Imported by audit-shared.tsx.
import { registerMockTools, type MockToolContext } from '@/lib/bridge-mock';
import type { Args } from '@/lib/bridge';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const SOURCE = 'PoB2 · simulado';
const ref = (ctx: MockToolContext) => {
  if (!ctx.build) throw { code: 'NO_BUILD_LOADED', error: 'No active build.' };
  return { id: ctx.build.id, name: ctx.build.name, revision: ctx.build.revision };
};
const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const objectiveOf = (args: Args) => (['damage', 'defense'].includes(String(args.objective)) ? String(args.objective) : 'balanced');
const score = (objective: string, dmg: number, def: number) => (objective === 'damage' ? dmg : objective === 'defense' ? def : (dmg + def) / 2);
const search = (n: number, ms: number, limitMs: number, extra: object = {}) => ({
  method: 'simulated',
  candidates_evaluated: n,
  candidates_considered: n,
  truncated: false,
  time_ms: ms,
  time_limit_ms: limitMs,
  same_simulation_config: true,
  restored: true,
  ...extra,
});

const DPS = 512_340.6;
const EHP = 31_870;
const change = (field: string, before: number, pct: number) => ({ field, before, after: round(before * (1 + pct / 100), 1), abs: round((before * pct) / 100, 1), pct });
const maxHit = (type: string, before: number, pct: number) => ({ type, before, after: Math.round(before * (1 + pct / 100)), pct });

type GearSeed = {
  slot: string;
  kind: string;
  weapon_set?: number;
  item?: { name: string; base: string; rarity: string; type: string };
  node?: { id: number; name: string };
  counted?: boolean;
  dmg?: number;
  def?: number;
  hit?: number;
  notes?: object[];
  causes?: object[];
  resists?: object[];
  changes?: object[];
  mainSkill?: boolean;
};

const GEAR: GearSeed[] = [
  { slot: 'Weapon 1', kind: 'weapon', weapon_set: 1, item: { name: 'Agulha do Vendaval', base: 'Cajado de Quartzo', rarity: 'RARE', type: 'Staff' }, mainSkill: true, def: -4.1, notes: [{ code: 'GRANTS_SKILLS', skills: ['Orbe Estático'] }, { code: 'RUNES', count: 2 }], causes: [{ code: 'MAIN_SKILL_GRANTED', skills: ['Faísca Encadeada'] }] },
  { slot: 'Weapon 2', kind: 'offhand', weapon_set: 1 },
  { slot: 'Weapon 1 Swap', kind: 'weapon', weapon_set: 2, item: { name: 'Varinha Reserva', base: 'Varinha de Osso', rarity: 'MAGIC', type: 'Wand' }, counted: false, dmg: 0, def: 0, notes: [{ code: 'OTHER_WEAPON_SET', set: 2, calculated: 1, in_full_dps: false }] },
  { slot: 'Helmet', kind: 'gear', item: { name: 'Coroa Fria', base: 'Tiara Simples', rarity: 'RARE', type: 'Helmet' }, dmg: -1.2, def: -18.4, hit: -22.6, notes: [{ code: 'RUNES', count: 1 }], causes: [{ code: 'RESIST_BELOW_CAP', element: 'fire', before: 75, after: 52, cap: 75 }], resists: [{ element: 'fire', before: 75, after: 52, cap: 75 }], changes: [{ field: 'EnergyShield', before: 2210, after: 2136, abs: -74, pct: -3.35 }] },
  { slot: 'Body Armour', kind: 'gear', item: { name: 'Manto Sereno', base: 'Túnica de Seda', rarity: 'RARE', type: 'Body Armour' }, dmg: 0, def: -41.7, hit: -12.9, causes: [{ code: 'ATTRIBUTE_REQUIREMENT_UNMET', attribute: 'int', have: 141, need: 162, missing: 21, understated: true }], changes: [{ field: 'EnergyShield', before: 2210, after: 2022, abs: -188, pct: -8.51 }, { field: 'Int', before: 162, after: 141, abs: -21, pct: -12.96 }] },
  { slot: 'Gloves', kind: 'gear', item: { name: 'Toque Partido', base: 'Luvas de Linho', rarity: 'MAGIC', type: 'Gloves' }, dmg: -0.4, def: -6.2, hit: -9.8, causes: [{ code: 'RESIST_BELOW_CAP', element: 'lightning', before: 75, after: 55, cap: 75 }], resists: [{ element: 'lightning', before: 75, after: 55, cap: 75 }] },
  { slot: 'Boots', kind: 'gear', item: { name: 'Passos de Vidro', base: 'Sapatilhas', rarity: 'RARE', type: 'Boots' }, dmg: 0, def: -9.6, hit: -4.4, changes: [{ field: 'Life', before: 3940, after: 3896, abs: -44, pct: -1.12 }] },
  { slot: 'Amulet', kind: 'gear', item: { name: 'Elo Quieto', base: 'Pingente de Âmbar', rarity: 'UNIQUE', type: 'Amulet' }, dmg: -23.8, def: -2.1, hit: 0, notes: [{ code: 'GRANTS_SKILLS', skills: ['Aura Inventada'] }], causes: [{ code: 'SKILLS_LOST', skills: ['Aura Inventada'] }, { code: 'SPIRIT_OVER_RESERVED', unreserved: -42, understated: true }], changes: [{ field: 'Spirit', before: 230, after: 188, abs: -42, pct: -18.26 }] },
  { slot: 'Ring 1', kind: 'gear', item: { name: 'Aro Duplo', base: 'Anel de Ferro', rarity: 'RARE', type: 'Ring' }, dmg: -2.6, def: -12.3, hit: -31.5, causes: [{ code: 'RESIST_BELOW_CAP', element: 'cold', before: 75, after: 42, cap: 75 }], resists: [{ element: 'cold', before: 75, after: 42, cap: 75 }, { element: 'fire', before: 75, after: 75, cap: 75 }] },
  { slot: 'Ring 2', kind: 'gear' },
  { slot: 'Belt', kind: 'gear' },
  { slot: 'Flask 1', kind: 'flask', item: { name: 'Frasco de Vida Simulado', base: 'Frasco de Vida', rarity: 'MAGIC', type: 'Flask' }, dmg: 0, def: -0.9, hit: 0 },
  { slot: 'Flask 2', kind: 'flask', item: { name: 'Frasco de Mana Simulado', base: 'Frasco de Mana', rarity: 'NORMAL', type: 'Flask' }, counted: false, dmg: 0, def: 0, notes: [{ code: 'NOT_IN_USE' }] },
  { slot: 'Charm 1', kind: 'charm', item: { name: 'Talismã Inventado', base: 'Talismã de Pedra', rarity: 'MAGIC', type: 'Charm' }, counted: false, dmg: 0, def: 0, notes: [{ code: 'NOT_IN_USE' }] },
  { slot: 'Jewel 101', kind: 'jewel', node: { id: 101, name: 'Jewel Socket' }, item: { name: 'Olho Inventado', base: 'Safira', rarity: 'RARE', type: 'Jewel' }, dmg: -3.1, def: -0.6, hit: 0 },
  { slot: 'Jewel 202', kind: 'jewel', node: { id: 202, name: 'Jewel Socket' }, item: { name: 'Raiz Simulada', base: 'Esmeralda', rarity: 'UNIQUE', type: 'Jewel' }, dmg: -7.9, def: -1.8, hit: -1.1, causes: [{ code: 'PASSIVES_LOST', count: 3 }] },
];

function auditGear(args: Args, ctx: MockToolContext) {
  const objective = objectiveOf(args);
  const slots = GEAR.map((g) => {
    const base = {
      slot: g.slot,
      kind: g.kind,
      ...(g.weapon_set ? { weapon_set: g.weapon_set } : {}),
      ...(g.node ? { node: g.node } : {}),
      ...(g.item ? { item: g.item } : {}),
      counted: g.item ? g.counted !== false : null,
      notes: g.notes ?? [],
    };
    if (!g.item) {
      const noOffhand = g.kind === 'offhand';
      return { ...base, notes: noOffhand ? [{ code: 'MAIN_HAND_TAKES_BOTH' }] : [], status: 'empty', ...(noOffhand ? { no_offhand: true } : {}) };
    }
    const causes = g.causes ?? [];
    const damage = g.mainSkill ? { field: 'CombinedDPS', before: DPS, after: null, abs: null, pct: null } : change('CombinedDPS', DPS, g.dmg ?? 0);
    const defense = change('TotalEHP', EHP, g.def ?? 0);
    const weight = g.mainSkill || g.counted === false ? null : round(-score(objective, g.dmg ?? 0, g.def ?? 0), 2) + 0;
    return {
      ...base,
      status: 'measured',
      weight_pct: weight,
      damage,
      defense,
      max_hit: maxHit('cold', 9_880, g.hit ?? 0),
      resists: g.resists ?? [],
      changes: g.changes ?? [],
      causes,
      ...(causes.some((c) => (c as { understated?: boolean }).understated) ? { understated: true } : {}),
      nothing_measured: !g.mainSkill && !g.dmg && !g.def && !g.hit && !causes.length,
    };
  });
  type Row = (typeof slots)[number] & { rank?: number; weight_pct?: number | null };
  const rows = slots as Row[];
  const ranked = [
    ...rows.filter((s) => s.status === 'empty' && !('no_offhand' in s)),
    ...rows.filter((s) => s.status === 'measured' && s.counted && s.weight_pct != null).sort((a, b) => (a.weight_pct ?? 0) - (b.weight_pct ?? 0)),
  ];
  ranked.forEach((s, i) => {
    s.rank = i + 1;
  });
  const count = (fn: (s: Row) => boolean) => rows.filter(fn).length;
  const measured = count((s) => s.status === 'measured');
  return {
    build: ref(ctx),
    objective,
    damage_metric: { field: 'CombinedDPS', before: DPS, confidence: 'high' },
    defense_metric: { field: 'TotalEHP', before: EHP },
    weapon_set: { active: 1, calculated: 1 },
    slots: rows,
    upgrade_order: ranked.map((s) => s.slot),
    heuristic: { basis: 'heuristic', order: 'empty slots first, then the smallest loss', note: 'Rule of thumb.' },
    summary: { listed: rows.length, equipped: count((s) => s.status !== 'empty'), measured, empty: count((s) => s.status === 'empty'), not_counted: count((s) => s.counted === false), not_measured: 0 },
    not_covered: ['Simulated.'],
    search: search(measured, 3_400, (Number(args.time_limit_s) || 20) * 1000),
    warnings: [],
    source: SOURCE,
    as_of: new Date().toISOString(),
  };
}

type UnitSeed = [id: number, kind: string, target: string, type: string, nodes: string[], dmg: number, def: number, hit: number, group?: string, extra?: object];
const UNITS: UnitSeed[] = [
  [11, 'branch', 'Foco Distante', 'Notable', ['Dano de Feitiço', 'Dano de Feitiço'], -1.1, 0, 0],
  [12, 'tip', 'Pele de Pedra', 'Normal', [], 0, -0.9, -1.2],
  [13, 'branch', 'Corrente Firme', 'Notable', ['Velocidade de Conjuração'], -2.4, 0, 0],
  [14, 'tip', 'Vigor Pequeno', 'Normal', [], 0, -1.6, -1.4],
  [15, 'branch', 'Mente Clara', 'Notable', ['Mana', 'Mana', 'Mana'], -0.6, -3.9, -2.8, undefined, { problems: [{ code: 'ATTRIBUTE_REQUIREMENT_UNMET', attribute: 'int', have: 150, need: 162, missing: 12, understated: true }] }],
  [16, 'branch', 'Tempestade Interior', 'Notable', ['Dano de Raio', 'Dano de Raio'], -6.8, 0, 0],
  [17, 'tip', 'Escudo Vivo', 'Notable', [], 0, -4.4, -3.1, undefined, { resists: [{ element: 'chaos', before: 21, after: 9, cap: 75 }] }],
  [18, 'branch', 'Faísca Dupla', 'Notable', ['Crítico', 'Crítico'], -9.2, 0, 0],
  [21, 'tip', 'Passo Leve', 'Notable', [], 0, 0, 0, 'utility'],
  [22, 'branch', 'Sorte Inventada', 'Notable', ['Raridade'], 0, 0, 0, 'utility'],
  [31, 'keystone', 'Pacto Simulado', 'Keystone', [], -14.1, 6.3, 4.2, 'keystone'],
  [41, 'jewel_socket', 'Jewel Socket', 'Socket', ['Destreza'], -3.9, -0.6, 0, 'jewel_socket', { jewel: { name: 'Olho Inventado', slot: 'Jewel 101' } }],
  [51, 'tip', 'Golpe Armado', 'Notable', [], -1.7, 0, 0, 'weapon_set', { weapon_set: 1 }],
];

function unitOf(objective: string, [id, kind, target, type, path, dmg, def, hit, group, extra]: UnitSeed) {
  const nodes = [...path.map((name, i) => ({ id: id * 100 + i, name, type: 'Normal', stats: ['+10% de algo inventado'] })), { id, name: target, type, stats: ['Efeito inventado para a tela simulada'] }];
  const points = nodes.length;
  const sc = score(objective, dmg, def);
  const per = (v: number) => round(-v / points, 3) + 0;
  return {
    id,
    kind,
    target: { id, name: target, type },
    nodes,
    points_refunded: points,
    group: group ?? 'ranked',
    damage: change('CombinedDPS', DPS, dmg),
    defense: change('TotalEHP', EHP, def),
    max_hit: maxHit('physical', 4_120, hit),
    score_pct: round(sc, 2),
    loss_per_point: { damage_pct: per(dmg), defense_pct: per(def), score_pct: per(sc) },
    resists: [],
    changes: [],
    problems: [],
    ...(group === 'utility' ? { nothing_measured: true, other_changes: false } : {}),
    ...extra,
  };
}

function trade(ids: number[], objective: string) {
  const picked = UNITS.filter((u) => ids.includes(u[0]));
  if (!picked.length) throw { code: 'INVALID_ARGS', error: 'None of the refund ids is an allocated passive that can be given back.' };
  const units = picked.map((u) => unitOf(objective, u));
  const removed = units.flatMap((u) => u.nodes.map(({ id, name, type }) => ({ id, name, type })));
  const freed = removed.length;
  const dmgLoss = units.reduce((n, u) => n + (u.damage.pct ?? 0), 0);
  const defLoss = units.reduce((n, u) => n + (u.defense.pct ?? 0), 0);
  const gain = freed * 1.3;
  const totalDmg = round(dmgLoss + (objective === 'defense' ? 0 : gain), 2);
  const totalDef = round(defLoss + (objective === 'damage' ? 0 : gain * 0.8), 2);
  const added = Array.from({ length: freed }, (_, i) => ({ id: 900 + i, name: i % 2 ? 'Nó Simulado de Defesa' : 'Nó Simulado de Dano', type: i === freed - 1 ? 'Notable' : 'Normal' }));
  const up = totalDmg > 0.005 || totalDef > 0.005;
  const down = totalDmg < -0.005 || totalDef < -0.005;
  return {
    requested: { refund: ids },
    refunded: { nodes: removed, points: freed },
    after_refund: { damage: change('CombinedDPS', DPS, round(dmgLoss, 2)), defense: change('TotalEHP', EHP, round(defLoss, 2)), max_hit: maxHit('physical', 4_120, 0) },
    reinvested: {
      points_spent: freed,
      points_left: 0,
      steps: [
        { step: 1, target: added[0], path: added.slice(0, 1), cost: 1, damage: change('CombinedDPS', DPS, 1.2), defense: change('TotalEHP', EHP, 0), max_hit: maxHit('physical', 4_120, 0) },
        { step: 2, target: added[freed - 1], path: added.slice(1), cost: freed - 1, damage: change('CombinedDPS', DPS, 0.4), defense: change('TotalEHP', EHP, 2.2), max_hit: maxHit('physical', 4_120, 1.1) },
      ],
      stop_reason: 'POINTS_SPENT',
    },
    net: { removed, added },
    total: { damage: change('CombinedDPS', DPS, totalDmg), defense: change('TotalEHP', EHP, totalDef), max_hit: maxHit('physical', 4_120, 1.1), score_pct: round(score(objective, totalDmg, totalDef), 2), resists: [], changes: [], problems: [] },
    verdict: up && down ? 'MIXED' : up ? 'BETTER' : down ? 'WORSE' : 'NEUTRAL',
    search: { ...search(640, 7_900, 20_000), truncated: true, stop_reason: 'POINTS_SPENT', candidates_considered: 1_310, full_measurements: 12, candidates_capped: true, greedy_note: 'Greedy.' },
  };
}

registerMockTools({
  async audit_gear(args, ctx) {
    await wait(1_800);
    return auditGear(args, ctx);
  },
  async audit_passives(args, ctx) {
    const objective = objectiveOf(args);
    const base = { build: ref(ctx), objective, damage_metric: { field: 'CombinedDPS', before: DPS, confidence: 'high' }, defense_metric: { field: 'TotalEHP', before: EHP }, not_covered: ['Simulated.'], source: SOURCE, as_of: new Date().toISOString() };
    if (Array.isArray(args.refund)) {
      await wait(2_400);
      return { ...base, trade: trade((args.refund as unknown[]).map(Number), objective), warnings: [] };
    }
    await wait(2_200);
    const all = UNITS.map((u) => unitOf(objective, u));
    const ranked = all
      .filter((u) => u.group === 'ranked')
      .sort((a, b) => (a.loss_per_point.score_pct ?? 0) - (b.loss_per_point.score_pct ?? 0))
      .map((u, i) => ({ ...u, rank: i + 1 }));
    const of = (g: string) => all.filter((u) => u.group === g);
    const inUnits = all.reduce((n, u) => n + u.points_refunded, 0);
    return {
      ...base,
      points: { used: 96, ascendancy_used: 6, regular_nodes: 96, in_units: inUnits, connecting: 96 - inUnits, ascendancy_nodes: 7, quest_nodes: 8, keystones: 1, jewel_sockets: 1, weapon_set_nodes: 1 },
      weapon_set: { calculated: 1 },
      units: ranked,
      units_omitted: 0,
      utility: of('utility'),
      keystones: of('keystone'),
      jewel_sockets: of('jewel_socket'),
      weapon_set_units: of('weapon_set'),
      not_measured: [],
      search: search(all.length, 6_100, (Number(args.time_limit_s) || 20) * 1000),
      warnings: [],
    };
  },
});
