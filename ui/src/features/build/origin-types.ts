// What list_not_calculated and explain_stat answer (main/src/copilot/optimize/not-calculated.cjs and explain-stat.cjs,
// docs/copiloto/build-lab.md §4.12). The backend sends codes and fields; the sentences are written by the screen.

export type NotCalculatedSeverity = 'missing' | 'line' | 'inactive';
export type NotCalculatedKind = 'item' | 'jewel' | 'flask' | 'charm' | 'gem' | 'skill_group' | 'passive' | 'quest_rewards' | 'custom_modifier';

export interface NotCalculatedEntry {
  kind: NotCalculatedKind;
  code: string;
  severity: NotCalculatedSeverity;
  /** Why, when the code has more than one cause (NOT_RECOGNIZED, PARTLY_RECOGNIZED, UNKNOWN_BASE, SOURCE_GONE...). */
  reason?: string;
  slot?: string;
  node?: number;
  node_type?: string | null;
  ascendancy?: string;
  group?: number;
  gem_index?: number;
  file_position?: number;
  block?: string;
  origin?: string;
  name?: string | null;
  base?: string | null;
  rarity?: string | null;
  support?: boolean;
  skill?: string | null;
  gems?: string[];
  granted_by?: string;
  /** The line PoB2 did not read, as the build has it. */
  line?: string;
  /** The part of the line PoB2 left out, when it read the rest. */
  unparsed?: string;
  lines_total?: number;
  rewards?: number | null;
  tree_version?: string | null;
  pob_version?: string | null;
  pob_message?: string;
}

export interface NotCalculated {
  build: { id: string; name: string; revision: string };
  summary: { total: number; missing: number; line: number; inactive: number; by_kind: Partial<Record<NotCalculatedKind, number>> };
  entries: NotCalculatedEntry[];
  entries_more?: number;
  checked: {
    items_equipped: number;
    item_lines: number;
    passives_allocated: number;
    gems: number;
    custom_modifier_blocks: number;
    file_compared: boolean;
    weapon_set: number | null;
  };
  /** Always false: a line PoB2 read may still have no effect. */
  complete: false;
  not_covered: string[];
  warnings: string[];
  source?: string;
  as_of?: string;
}

export const STAT_IDS = [
  'damage',
  'speed',
  'crit_chance',
  'crit_multiplier',
  'life',
  'energy_shield',
  'mana',
  'spirit',
  'ehp',
  'armour',
  'evasion',
  'fire_resist',
  'cold_resist',
  'lightning_resist',
  'chaos_resist',
] as const;
export type StatId = (typeof STAT_IDS)[number];

export type SourceKind = 'item' | 'passive' | 'gem' | 'base' | 'config' | 'custom' | 'quest' | 'other' | 'unknown';

export interface OriginModRow {
  kind: SourceKind;
  /** PoB2's own word for a source the app has no kind for. */
  source_type?: string;
  name: string | null;
  slot?: string;
  node?: number;
  /** BASE, INC, MORE, OVERRIDE, FLAG, LIST: PoB2's modifier type. */
  type: string | null;
  stat: string | null;
  value: number | string | boolean | null;
  display?: string;
  skill_types?: string;
  notes?: string;
}

export interface OriginTotal {
  type: string;
  stat: string;
  /** PoB2's own total of this modifier type (a multiplier for MORE). */
  total: number | null;
  /** The rows put together. */
  listed: number | null;
  matches: boolean;
  rows: number;
  by_kind: Partial<Record<SourceKind, number>>;
}

interface CalcsCell {
  /** Row and column of PoB2's Calcs tab this section belongs to, and what PoB2 prints in that cell. */
  row?: string;
  column?: string;
  pob_value?: string;
}

export type OriginSection =
  | ({ kind: 'formula'; lines: string[] } & CalcsCell)
  | ({ kind: 'mods'; label: string | null; of: 'player' | 'enemy'; mod_type?: string; totals: OriginTotal[]; rows: OriginModRow[]; rows_more?: number; truncated?: boolean } & CalcsCell)
  | ({ kind: 'table'; label: string | null; columns: { key: string; label: string }[]; rows: Record<string, string | number | boolean>[]; rows_more?: number; footer?: string } & CalcsCell);

export interface OriginStat {
  id: StatId;
  group: 'offense' | 'pool' | 'defense' | 'resist';
  pob_stat: string;
  pob_label: string | null;
  value: number | null;
  over_cap?: number;
  available: boolean;
  /** NO_SIDEBAR_ROW | NO_BREAKDOWN | BREAKDOWN_FAILED | POB_VERSION */
  reason?: string;
  /** false with available true: PoB2 gives the formula and not the sources. */
  sourced: boolean;
  sections: OriginSection[];
  sections_more?: number;
  mismatches?: { type: string; stat: string; total: number | null; listed: number | null }[];
}

export interface ExplainStat {
  build: { id: string; name: string; revision: string };
  main_skill: string | null;
  screen_damage?: { field: string; value: number | null; same_field: boolean };
  stats: OriginStat[];
  detail: 'summary' | 'full';
  max_rows: number;
  supported: boolean;
  warnings: string[];
  source?: string;
  as_of?: string;
}
