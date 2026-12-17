// Shapes of the tool results this UI reads. Source of truth: main/src/copilot/tools/*.cjs (handlers) and
// main/src/copilot/engine/metrics.cjs. Only the fields the screens use; add fields here when a screen needs them.

/** Every result carries where its numbers came from and when. */
export interface Sourced {
  source?: string;
  as_of?: string;
  warnings?: string[];
}

export interface BuildRow {
  id: string;
  name: string;
  class: string | null;
  ascendancy: string | null;
  level: number | null;
  source?: string;
  current_revision: string;
  current_branch: string;
  branch_count: number;
  revision_count: number;
  created_at: string;
  updated_at: string;
  active: boolean;
}

/** `list_builds` (tools/build-tools.cjs). */
export interface ListBuilds extends Sourced {
  builds: BuildRow[];
  active: string | null;
}

export interface BuildRef {
  id: string;
  name: string;
  revision: string;
}

export interface SkillGroup {
  index: number;
  label: string | null;
  main: boolean;
  enabled: boolean;
  granted_by: string | null;
  skills: string[];
  supports: string[];
}

export interface ItemBrief {
  name: string;
  base: string | null;
  rarity: string | null;
  type: string | null;
}

/** `get_build_summary` (tools/build-tools.cjs). Structure only: numbers come from `calc_stats`. */
export interface BuildSummary extends Sourced {
  build: BuildRef;
  class: string | null;
  ascendancy: string | null;
  level: number | null;
  main_skill: string | null;
  skill_groups: SkillGroup[];
  items: Record<string, ItemBrief | null>;
  empty_main_slots: string[];
  tree: {
    version: string | null;
    points_used: number | null;
    ascendancy_points_used: number | null;
    keystones: string[];
    ascendancy_nodes: string[];
    notables?: string[];
    notable_count: number;
    jewel_sockets_allocated: number;
  };
  notes_excerpt: string | null;
}

export interface PrimaryMetric {
  field: string;
  value: number | null;
  confidence: string;
  unresolved?: boolean;
}

/** `calc_stats` (engine/metrics.cjs `calcStats`), the parts the overview shows. */
export interface CalcStats extends Sourced {
  build: BuildRef;
  main_skill: string | null;
  stats: {
    character_level: number | null;
    offense: {
      primary: PrimaryMetric;
      combined_dps: number | null;
      total_hit_dps: number | null;
      uses_per_second: number | null;
      crit_chance_pct: number | null;
    };
    defense: {
      life: number | null;
      energy_shield: number | null;
      armour: number | null;
      evasion: number | null;
      block_chance_pct: number | null;
      ehp: number | null;
      resists: Partial<Record<'fire' | 'cold' | 'lightning' | 'chaos', number | null>>;
      worst_max_hit: { type: string; value: number | null } | null;
    };
    resources: {
      mana: number | null;
      spirit: number | null;
      spirit_unreserved: number | null;
    };
  };
}
