// Simulated answer of `scale_stats` for `npm run ui:dev` (no Electron). Every number is invented; the lines are the
// ones the backend's own candidate list writes. One build answers whole, one answers partial until it is given more
// time, and one has a line "not verified", so the three states of the screen can be seen.
import type { MockTool } from '@/lib/bridge-mock';
import type { ScaleSeek, ScaleStat, ScaleStats } from './scale-types';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const line = (template: string, n: number) => template.replaceAll('{n}', String(n));

const reached = (template: string, amount: number, gain: number, below: number, other = 0): ScaleSeek => ({
  status: 'reached',
  amount,
  line: line(template, amount),
  gain_pct: gain,
  other_pct: other,
  not_enough: { amount: amount - 1, gain_pct: below },
  exact: true,
  measurements: 3,
});
const little = (best: number, gain: number, max: number, capped: boolean): ScaleSeek => ({
  status: 'scales_little',
  best: { amount: best, gain_pct: gain },
  max_amount: max,
  at_most: { amount: max, gain_pct: gain },
  capped,
  stop: 'MAX_AMOUNT',
  measurements: 4,
});
const NONE: ScaleSeek = { status: 'no_effect' };

type Row = [id: string, kind: ScaleStat['kind'], template: string, unit: number, unitDamage: number, unitDefense: number, damage: ScaleSeek, defense: ScaleSeek];
const ROWS: Row[] = [
  ['damage', 'damage', '{n}% increased Damage', 10, 2.1, 0, reached('{n}% increased Damage', 48, 10.1, 9.89), NONE],
  ['attack_speed', 'damage', '{n}% increased Attack Speed', 5, 2.86, 0, reached('{n}% increased Attack Speed', 18, 10.56, 9.94), NONE],
  ['crit_chance', 'damage', '{n}% increased Critical Hit Chance', 10, 1.55, 0, little(45, 6.45, 400, true), NONE],
  ['crit_damage', 'damage', '{n}% increased Critical Damage Bonus', 10, 1.12, 0, reached('{n}% increased Critical Damage Bonus', 91, 10.08, 9.97), NONE],
  ['level_projectile', 'damage', '+{n} to Level of all Projectile Skills', 1, 4.9, 0, reached('+{n} to Level of all Projectile Skills', 2, 10.16, 4.9), NONE],
  ['lightning_damage', 'damage', '{n}% increased Lightning Damage', 10, 1.74, 0, reached('{n}% increased Lightning Damage', 58, 10.02, 9.85), NONE],
  ['physical_damage', 'damage', '{n}% increased Physical Damage', 10, 0.1, 0, little(400, 3.88, 400, false), NONE],
  ['lightning_penetration', 'damage', 'Damage Penetrates {n}% Lightning Resistance', 5, 3.4, 0, reached('Damage Penetrates {n}% Lightning Resistance', 15, 10.3, 9.6), NONE],
  ['added_lightning', 'damage', 'Adds {n} to {n} Lightning Damage to Attacks', 10, 1.31, 0, reached('Adds {n} to {n} Lightning Damage to Attacks', 77, 10.04, 9.91), NONE],
  ['strength', 'both', '+{n} to Strength', 10, 0, 0.61, NONE, reached('+{n} to Strength', 166, 10.02, 9.96)],
  ['intelligence', 'both', '+{n} to Intelligence', 10, 0.27, 0.72, reached('+{n} to Intelligence', 131, 10.07, 9.79, 9.4), reached('+{n} to Intelligence', 81, 10.24, 9.42, 2.2)],
  ['life', 'defense', '+{n} to maximum Life', 50, 0, 1.1, NONE, reached('+{n} to maximum Life', 457, 10.02, 9.99)],
  ['life_pct', 'defense', '{n}% increased maximum Life', 5, 0, 1.31, NONE, reached('{n}% increased maximum Life', 39, 10.2, 9.94)],
  ['energy_shield', 'defense', '+{n} to maximum Energy Shield', 50, 0, 2.47, NONE, reached('+{n} to maximum Energy Shield', 203, 10.03, 9.98)],
  ['evasion', 'defense', '+{n} to Evasion Rating', 100, 0, 3.1, NONE, reached('+{n} to Evasion Rating', 280, 13.4, 8.65)],
  ['evasion_pct', 'defense', '{n}% increased Evasion Rating', 10, 0, 0.9, NONE, little(300, 7.2, 300, false)],
  ['armour', 'defense', '+{n} to Armour', 100, 0, 4.96, NONE, reached('+{n} to Armour', 338, 10.34, 9.93)],
  ['max_resistances', 'defense', '+{n}% to all Maximum Elemental Resistances', 1, 0, 1.03, NONE, little(10, 7.09, 10, false)],
];
const NO_EFFECT: [id: string, kind: string, template: string, unit: number][] = [
  ['chaos_damage', 'damage', '{n}% increased Chaos Damage', 10],
  ['accuracy', 'damage', '+{n} to Accuracy Rating', 100],
  ['poison_magnitude', 'damage', '{n}% increased Magnitude of Poison you inflict', 10],
  ['dexterity', 'both', '+{n} to Dexterity', 10],
  ['mana', 'defense', '+{n} to maximum Mana', 50],
];

const stat = ([id, kind, template, unit, d, e, damage, defense]: Row): ScaleStat => ({
  id,
  kind,
  template,
  status: 'measured',
  per_unit: { amount: unit, line: line(template, unit), damage_pct: d, defense_pct: e },
  damage,
  defense,
});
const skipped = ([id, kind, template, unit]: Row): ScaleStat => ({ id, kind, template, status: 'skipped', line: line(template, unit), reason: 'TIME_LIMIT' });
const byUnit = (stats: ScaleStat[], o: 'damage' | 'defense') =>
  stats
    .filter((s) => s.status === 'measured' && s[o]?.status !== 'no_effect')
    .sort((a, b) => (b.per_unit?.[`${o}_pct`] ?? 0) - (a.per_unit?.[`${o}_pct`] ?? 0))
    .map((s) => s.id);

const BASE: Record<string, [field: string, damage: number, ehp: number]> = {
  'mock-prisma': ['CombinedDPS', 482_760.4, 28_430],
  'mock-bastiao': ['TotalDPS', 126_904, 41_870],
  'mock-veu': ['TotalDPS', 3_214.6, 2_310],
};

export const SCALE_MOCK_TOOLS: Record<string, MockTool> = {
  async scale_stats(args, ctx) {
    if (!ctx.build) throw { code: 'NO_BUILD_LOADED', error: 'No active build.' };
    await wait(1400);
    const id = ctx.build.id;
    const [field, damage, ehp] = BASE[id] ?? BASE['mock-prisma']!;
    const limit = Number(args.time_limit_s) > 0 ? Number(args.time_limit_s) : 20;
    // The second build runs out of time until it is given more; the third has a line PoB2 does not read.
    const partial = id === 'mock-bastiao' && limit < 60;
    const stats: ScaleStat[] = ROWS.map((row, i) => (partial && i >= 11 ? skipped(row) : stat(row)));
    if (partial) stats[9] = { ...stats[9]!, defense: { status: 'not_reached', best: { amount: 60, gain_pct: 3.7 }, max_amount: 400, at_most: { amount: 60, gain_pct: 3.7 }, capped: false, stop: 'TIME_LIMIT', measurements: 2 } };
    if (id === 'mock-veu') {
      stats.splice(2, 0, { id: 'ignite_magnitude', kind: 'damage', template: '{n}% increased Ignite Magnitude', status: 'unsupported', line: '10% increased Ignite Magnitude', reason: 'PARTLY_RECOGNIZED', unparsed: 'Magnitude' });
    }
    const measured = stats.filter((s) => s.status === 'measured').length;
    const notVerified = stats.filter((s) => s.status === 'unsupported').length;
    const notMeasured = stats.filter((s) => s.status === 'skipped').length;
    const closing = (el: string, missing: number, pct: number, hit: number) => ({
      status: 'measured' as const,
      lines: [`+${missing}% to ${el} Resistance`],
      defense: { field: 'TotalEHP', before: ehp, after: Math.round(ehp * (1 + pct / 100)), abs: Math.round((ehp * pct) / 100), pct },
      damage_pct: 0,
      max_hit: { field: `${el}MaximumHitTaken`, before: 4038, after: Math.round(4038 * (1 + hit / 100)), abs: Math.round((4038 * hit) / 100), pct: hit },
      resist_after: 75,
    });
    const data: ScaleStats = {
      build: ctx.build,
      target_pct: 10,
      objective: 'both',
      damage: { field, value: damage, confidence: 'high' },
      defense: { field: 'TotalEHP', value: ehp },
      profile: { main_skill: 'Faísca Encadeada', skills: ['Faísca Encadeada'], flags: ['attack', 'projectile'], damage_types: ['physical', 'lightning'] },
      stats,
      order: { damage: byUnit(stats, 'damage'), defense: byUnit(stats, 'defense') },
      no_effect: NO_EFFECT.map(([nid, kind, template, unit]) => ({ id: nid, kind, line: line(template, unit), amount: unit })),
      counts: { candidates: stats.length + NO_EFFECT.length, measured: measured + NO_EFFECT.length, no_effect: NO_EFFECT.length, not_verified: notVerified, not_measured: notMeasured },
      resistances: {
        rows: [
          { element: 'fire', status: 'at_cap', value: 75, cap: 75, total_uncapped: 91, overcap: 16, missing: 0 },
          { element: 'cold', status: 'at_cap', value: 75, cap: 75, total_uncapped: 82, overcap: 7, missing: 0 },
          { element: 'lightning', status: 'below_cap', value: 68, cap: 75, total_uncapped: 68, overcap: 0, missing: 7, closing: closing('Lightning', 7, 3.4, 28) },
          { element: 'chaos', status: 'below_cap', value: 21, cap: 75, total_uncapped: 21, overcap: 0, missing: 54, closing: closing('Chaos', 54, 13.06, 216) },
        ],
      },
      search: {
        candidates_evaluated: measured + NO_EFFECT.length,
        candidates_considered: stats.length + NO_EFFECT.length,
        truncated: partial,
        stop_reason: partial ? 'TIME_LIMIT' : null,
        time_ms: partial ? limit * 1000 : 1840,
        time_limit_ms: limit * 1000,
        calculations: partial ? 96 : 176,
        target_pct: 10,
        scope: 'Each stat is measured alone on top of the build as it is: the gains of two stats do not add up.',
        note: 'Limited search (simulated).',
      },
      warnings: [
        ...(partial ? [`PARTIAL_RESULT: the time limit (${limit} s) ended the measurement; ${notMeasured} stat(s) were not measured.`] : []),
        ...(notVerified ? [`MODIFIER_NOT_VERIFIED: PoB2 did not read ${notVerified} line(s); they were not measured.`] : []),
      ],
      assumptions: { context: 'MAP', enemy: { enemyIsBoss: 'None', enemyLevel: 82, enemyFireResist: 40, enemyColdResist: 40, enemyLightningResist: 40, enemyChaosResist: 20 }, note: 'Simulated preset.' },
      source: 'PoB2 · simulado',
      as_of: new Date().toISOString(),
    };
    return data;
  },
};
