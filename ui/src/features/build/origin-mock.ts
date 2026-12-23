// Simulated answers of list_not_calculated and explain_stat for `npm run ui:dev` (no Electron). Everything is invented:
// items, passives, gems, lines and every number. The shapes are the real tools' (origin-types.ts). Not game data.
import { registerMockTools, type MockTool, type MockToolContext } from '@/lib/bridge-mock';
import type { NotCalculatedEntry, OriginModRow, OriginSection, OriginStat, SourceKind, StatId } from './origin-types';
import { STAT_IDS } from './origin-types';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const fail = (code: string, error: string) => ({ code, error });
const SOURCE = 'PoB2 · simulado';
const ref = (ctx: MockToolContext) => ctx.build ?? { id: 'mock', name: 'Build simulada', revision: 'r1' };
const envelope = (ctx: MockToolContext, data: object, warnings: string[] = []) => ({ build: ref(ctx), ...data, warnings, source: SOURCE, as_of: new Date().toISOString() });

const ENTRIES: Record<string, NotCalculatedEntry[]> = {
  'mock-prisma': [
    { kind: 'item', code: 'ITEM_NOT_LOADED', severity: 'missing', reason: 'UNKNOWN_BASE', slot: 'Belt', name: 'Laço do Eclipse', base: 'Cinto de Fio Lunar', rarity: 'rare', lines_total: 5 },
    { kind: 'gem', code: 'UNKNOWN_GEM', severity: 'missing', group: 1, gem_index: 5, name: 'Cadência Antiga', support: true, skill: 'Faísca Encadeada' },
    { kind: 'item', code: 'ITEM_LINE_NOT_READ', severity: 'line', reason: 'NOT_RECOGNIZED', slot: 'Amulet', name: 'Elo Quieto, Pingente de Âmbar', base: 'Pingente de Âmbar', rarity: 'unique', line: 'Recupera 2% de mana ao conjurar um feitiço' },
    { kind: 'item', code: 'ITEM_LINE_NOT_READ', severity: 'line', reason: 'PARTLY_RECOGNIZED', slot: 'Boots', name: 'Passos de Vidro, Sapatilhas', base: 'Sapatilhas', rarity: 'rare', line: '25% de velocidade de movimento aumentada enquanto estiver sobre vidro', unparsed: 'enquanto estiver sobre vidro' },
    { kind: 'jewel', code: 'ITEM_LINE_NOT_READ', severity: 'line', reason: 'NOT_RECOGNIZED', slot: 'Jewel 4412', node: 4412, name: 'Lasca Quieta, Joia de Safira', base: 'Joia de Safira', rarity: 'magic', line: 'Faíscas deixam um rastro por 2 segundos' },
    { kind: 'passive', code: 'PASSIVE_LINE_NOT_READ', severity: 'line', reason: 'NOT_RECOGNIZED', node: 30117, name: 'Fluxo Constante', node_type: 'Keystone', line: 'Seus feitiços ecoam uma vez quando você está parado' },
    { kind: 'custom_modifier', code: 'CUSTOM_MODIFIER_NOT_READ', severity: 'line', reason: 'NOT_RECOGNIZED', block: 'Default', origin: 'build', line: 'Efeito do santuário da liga simulada' },
    { kind: 'flask', code: 'FLASK_NOT_ACTIVE', severity: 'inactive', slot: 'Flask 1', name: 'Frasco de Vida Calmo', base: 'Frasco de Vida', rarity: 'magic' },
    { kind: 'charm', code: 'CHARM_NOT_ACTIVE', severity: 'inactive', slot: 'Charm 1', name: 'Amuleto de Pedra Fria', base: 'Amuleto de Pedra', rarity: 'magic' },
    { kind: 'gem', code: 'GROUP_DISABLED', severity: 'inactive', group: 4, gem_index: 1, name: 'Passo Fantasma', support: false, skill: 'Passo Fantasma' },
    { kind: 'gem', code: 'SUPPORT_NOT_APPLIED', severity: 'inactive', group: 2, gem_index: 2, name: 'Eficiência', support: true, skill: 'Aura de Condutância' },
    { kind: 'jewel', code: 'SOCKET_NOT_ALLOCATED', severity: 'inactive', slot: 'Jewel 5120', node: 5120, name: 'Joia de Rubi Simples', base: 'Joia de Rubi', rarity: 'magic' },
  ],
  'mock-bastiao': [
    { kind: 'item', code: 'ITEM_LINE_NOT_READ', severity: 'line', reason: 'NOT_RECOGNIZED', slot: 'Weapon 1', name: 'Martelo Lento, Malho de Pedra', base: 'Malho de Pedra', rarity: 'rare', line: 'Atordoa mais fácil' },
    { kind: 'quest_rewards', code: 'QUEST_REWARDS_NOT_ALLOCATED', severity: 'missing', rewards: 9, tree_version: '0_3', pob_version: '9.9.0' },
  ],
};

// Numbers the simulated screens show for the first two builds (lib/bridge-mock.ts and mock.ts), so the origin opens on
// the same number that was clicked.
const VALUES: Record<string, Partial<Record<StatId, number>>> = {
  'mock-prisma': { damage: 451_200.1, speed: 6.82, crit_chance: 41.3, crit_multiplier: 285, life: 3_940, energy_shield: 2_210, mana: 1_480, spirit: 230, ehp: 28_430, armour: 1_180, evasion: 6_420, fire_resist: 75, cold_resist: 75, lightning_resist: 68, chaos_resist: 21 },
  'mock-bastiao': { damage: 96_400, speed: 1.12, crit_chance: 9, crit_multiplier: 200, life: 5_210, energy_shield: 0, mana: 620, spirit: 100, ehp: 41_870, armour: 21_400, evasion: 420, fire_resist: 76, cold_resist: 75, lightning_resist: 75, chaos_resist: -8 },
};
const FALLBACK: Record<StatId, number> = { damage: 1_840, speed: 1.6, crit_chance: 7, crit_multiplier: 200, life: 610, energy_shield: 0, mana: 190, spirit: 30, ehp: 1_420, armour: 120, evasion: 260, fire_resist: 22, cold_resist: 9, lightning_resist: 14, chaos_resist: 0 };

const POB: Record<StatId, [stat: string, label: string, group: OriginStat['group']]> = {
  damage: ['TotalDPS', 'Hit DPS', 'offense'],
  speed: ['Speed', 'Cast Rate', 'offense'],
  crit_chance: ['CritChance', 'Crit Chance', 'offense'],
  crit_multiplier: ['CritMultiplier', 'Crit Multiplier', 'offense'],
  life: ['Life', 'Total Life', 'pool'],
  energy_shield: ['EnergyShield', 'Energy Shield', 'pool'],
  mana: ['Mana', 'Total Mana', 'pool'],
  spirit: ['Spirit', 'Spirit', 'pool'],
  ehp: ['TotalEHP', 'Effective Hit Pool', 'defense'],
  armour: ['Armour', 'Armour', 'defense'],
  evasion: ['Evasion', 'Evasion Rating', 'defense'],
  fire_resist: ['FireResist', 'Fire Resistance', 'resist'],
  cold_resist: ['ColdResist', 'Cold Resistance', 'resist'],
  lightning_resist: ['LightningResist', 'Lightning Resistance', 'resist'],
  chaos_resist: ['ChaosResist', 'Chaos Resistance', 'resist'],
};

const SOURCES: { kind: SourceKind; name: string | null; slot?: string; node?: number; share: number; source_type?: string }[] = [
  { kind: 'base', name: null, share: 0.34 },
  { kind: 'item', name: 'Manto Sereno', slot: 'Body Armour', share: 0.2 },
  { kind: 'item', name: 'Coroa Fria', slot: 'Helmet', share: 0.13 },
  { kind: 'passive', name: 'Reservatório Calmo', node: 20418, share: 0.11 },
  { kind: 'passive', name: 'Fôlego Longo', node: 18833, share: 0.08 },
  { kind: 'gem', name: 'Aura de Condutância', share: 0.06 },
  { kind: 'quest', name: 'Recompensa de campanha (simulada)', share: 0.04 },
  { kind: 'other', source_type: 'Strength', name: null, share: 0.04 },
];

/** Rows that add up to `total`, split by the invented shares (the last row takes the rest). */
function rowsFor(total: number, type: string, stat: string, count = SOURCES.length): { rows: OriginModRow[]; by_kind: Partial<Record<SourceKind, number>> } {
  const used = SOURCES.slice(0, count);
  const weight = used.reduce((a, s) => a + s.share, 0);
  let left = total;
  const by_kind: Partial<Record<SourceKind, number>> = {};
  const rows = used.map((s, i) => {
    const value = i === used.length - 1 ? left : Math.round((total * s.share) / weight);
    left -= value;
    by_kind[s.kind] = (by_kind[s.kind] ?? 0) + value;
    const { share: _share, ...where } = s;
    return { ...where, type, stat, value, display: type === 'INC' ? `${value}%` : `${value}` };
  });
  return { rows, by_kind };
}

function mods(total: number, type: string, stat: string, maxRows: number, extra: Partial<Extract<OriginSection, { kind: 'mods' }>> = {}, count?: number): OriginSection {
  const { rows, by_kind } = rowsFor(total, type, stat, count);
  return {
    kind: 'mods',
    label: null,
    of: 'player',
    mod_type: type,
    totals: [{ type, stat, total, listed: total, matches: true, rows: rows.length, by_kind }],
    rows: rows.slice(0, maxRows),
    ...(rows.length > maxRows ? { rows_more: rows.length - maxRows } : {}),
    ...extra,
  };
}

function statFor(id: StatId, value: number, detail: string, maxRows: number): OriginStat {
  const [stat, label, group] = POB[id];
  const head = { id, group, pob_stat: stat, pob_label: label, value };
  const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (id === 'ehp') {
    return { ...head, available: true, sourced: false, sections: [{ kind: 'formula', lines: [`${fmt(value / 412)} (total average number of hits you can take)`, 'x 412 (total incoming damage)', `= ${fmt(value)}`] }] };
  }
  // The simulated screen has no critical multiplier either: the number PoB2 gives no origin for, with no value.
  if (id === 'crit_multiplier') return { ...head, value: null, available: false, reason: 'NO_BREAKDOWN', sourced: false, sections: [] };
  if (group === 'resist') {
    const uncapped = value >= 75 ? value + 16 : value;
    return {
      ...head,
      ...(uncapped > value ? { over_cap: uncapped - value } : {}),
      available: true,
      sourced: true,
      sections: [{ kind: 'formula', lines: ['Min: -200%', 'Max: 75%', `Total: ${uncapped}%`] }, mods(uncapped, 'BASE', stat, maxRows, {}, 5)],
    };
  }
  if (id === 'damage') {
    const average = value / 6.82;
    const sections: OriginSection[] = [
      { kind: 'formula', lines: [`${fmt(average)} (average damage)`, 'x 6.82 (cast rate)', `= ${fmt(value)}`] },
      mods(214, 'INC', 'Damage', maxRows, { row: 'Total Increased', column: 'All Types', pob_value: '214%' }),
      {
        kind: 'mods',
        row: 'Total More',
        column: 'All Types',
        pob_value: '68%',
        label: null,
        of: 'player',
        mod_type: 'MORE',
        totals: [{ type: 'MORE', stat: 'Damage', total: 1.68, listed: 1.68, matches: true, rows: 2, by_kind: { gem: 1.68 } }],
        rows: [
          { kind: 'gem', name: 'Foco Elemental', type: 'MORE', stat: 'Damage', value: 40, display: '40%' },
          { kind: 'gem', name: 'Eco Rápido', type: 'MORE', stat: 'Damage', value: 20, display: '20%' },
        ],
      },
      { kind: 'table', row: 'Hit Damage', column: 'Lightning', pob_value: '9,120 to 48,300', label: null, columns: [{ key: 'source', label: 'From' }, { key: 'base', label: 'Base' }, { key: 'inc', label: 'Inc/red' }, { key: 'more', label: 'More/less' }, { key: 'total', label: 'Total' }], rows: [{ source: 'Lightning', base: '1,730 to 9,160', inc: 'x 3.14', more: 'x 1.68', total: '9,120 to 48,300' }] },
    ];
    if (detail !== 'full') return { ...head, available: true, sourced: true, sections, sections_more: 3 };
    return {
      ...head,
      available: true,
      sourced: true,
      sections: [
        ...sections,
        mods(96, 'BASE', 'LightningMax', maxRows, { row: 'Added Max', column: 'Lightning', pob_value: '96', label: 'Player modifiers' }, 3),
        mods(84, 'INC', 'LightningDamage', maxRows, { row: 'Total Increased', column: 'Lightning', pob_value: '84%' }, 4),
        { kind: 'mods', row: 'Eff. DPS Mod', column: 'Lightning', pob_value: 'x 0.6', label: 'Enemy modifiers', of: 'enemy', totals: [{ type: 'BASE', stat: 'LightningResist', total: 40, listed: 40, matches: true, rows: 1, by_kind: { config: 40 } }], rows: [{ kind: 'config', name: null, type: 'BASE', stat: 'LightningResist', value: 40, display: '+40' }] },
      ],
    };
  }
  if (id === 'speed' || id === 'crit_chance') {
    const inc = id === 'speed' ? 86 : 240;
    return { ...head, available: true, sourced: true, sections: [{ kind: 'formula', lines: [`${fmt(value / (1 + inc / 100))} (base)`, `x ${fmt(1 + inc / 100)} (increased/reduced)`, `= ${fmt(value)}`] }, mods(inc, 'INC', stat, maxRows, {}, 6)] };
  }
  // Pools and armour/evasion: base and increased, with a gear table for the defenses.
  const inc = value ? 48 : 0;
  const base = Math.round(value / (1 + inc / 100));
  const sections: OriginSection[] = [{ kind: 'formula', lines: [`${fmt(base)} (base)`, `x ${fmt(1 + inc / 100)} (increased/reduced)`, `= ${fmt(value)}`] }];
  if (id === 'armour' || id === 'evasion' || id === 'energy_shield') {
    sections.push({ kind: 'table', label: null, columns: [{ key: 'base', label: 'Base' }, { key: 'inc', label: 'Inc/red' }, { key: 'total', label: 'Total' }, { key: 'slot', label: 'Slot' }, { key: 'item', label: 'Item' }], rows: [{ base: Math.round(base * 0.6), inc: 'x 1.48', total: Math.round(base * 0.6 * 1.48), slot: 'Body Armour', item: 'Manto Sereno' }, { base: Math.round(base * 0.4), inc: 'x 1.48', total: Math.round(base * 0.4 * 1.48), slot: 'Helmet', item: 'Coroa Fria' }] });
  }
  sections.push(mods(base, 'BASE', stat, maxRows, { label: 'Player modifiers' }));
  if (inc) sections.push(mods(inc, 'INC', stat, maxRows, {}, 5));
  return { ...head, available: true, sourced: true, sections };
}

const TOOLS: Record<string, MockTool> = {
  async list_not_calculated(_args, ctx) {
    await wait(180);
    const id = ref(ctx).id;
    const entries = ENTRIES[id] ?? [];
    const summary = { total: entries.length, missing: 0, line: 0, inactive: 0, by_kind: {} as Record<string, number> };
    for (const e of entries) {
      summary[e.severity] += 1;
      summary.by_kind[e.kind] = (summary.by_kind[e.kind] ?? 0) + 1;
    }
    return envelope(
      ctx,
      {
        summary,
        entries,
        checked: { items_equipped: id === 'mock-prisma' ? 12 : 3, item_lines: id === 'mock-prisma' ? 58 : 11, passives_allocated: id === 'mock-prisma' ? 112 : 24, gems: id === 'mock-prisma' ? 11 : 6, custom_modifier_blocks: id === 'mock-prisma' ? 1 : 0, file_compared: true, weapon_set: 1 },
        complete: false,
        not_covered: ['LINE_READ_WITHOUT_EFFECT', 'CONDITION_NOT_SET', 'SKILL_MECHANICS', 'GAME_NEWER_THAN_POB'],
        time_ms: 6,
      },
      summary.missing ? [`NOT_CALCULATED_MISSING: ${summary.missing} things are in the build and not in PoB2's numbers at all.`] : [],
    );
  },
  async explain_stat(args, ctx) {
    await wait(220);
    const id = ref(ctx).id;
    const wanted = (args.stat ? [args.stat] : Array.isArray(args.stats) ? args.stats : []) as StatId[];
    if (!wanted.length || wanted.some((s) => !STAT_IDS.includes(s))) throw fail('INVALID_ARGS', 'explain_stat needs a known stat.');
    const detail = args.detail === 'full' ? 'full' : 'summary';
    const maxRows = Number(args.max_rows) || 15;
    const stats = wanted.map((s) => statFor(s, VALUES[id]?.[s] ?? FALLBACK[s], detail, maxRows));
    const damage = wanted.includes('damage');
    return envelope(
      ctx,
      {
        main_skill: id === 'mock-prisma' ? 'Faísca Encadeada' : id === 'mock-bastiao' ? 'Golpe de Bigorna' : 'Flecha de Espinho',
        ...(damage ? { screen_damage: { field: 'CombinedDPS', value: id === 'mock-prisma' ? 482_760.4 : null, same_field: false } } : {}),
        stats,
        detail,
        max_rows: maxRows,
        supported: true,
        time_ms: 8,
      },
      damage ? ["DAMAGE_FIELD: the build's headline damage is PoB2's CombinedDPS; this breakdown is of TotalDPS."] : [],
    );
  },
};

registerMockTools(TOOLS);
