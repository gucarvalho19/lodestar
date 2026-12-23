// Shapes of the tool results this UI reads. Source of truth: main/src/copilot/tools/*.cjs (handlers) and
// main/src/copilot/engine/metrics.cjs. Only the fields the screens use; add fields here when a screen needs them.

/** Every result carries where its numbers came from and when. */
export interface Sourced {
  source?: string;
  as_of?: string;
  warnings?: string[];
  /** Set on the answers about a build whose campaign quest rewards the PoB2 in use does not count, or counts twice. */
  quest_rewards?: QuestRewardsState;
}

/**
 * `quest_rewards` of a build answer (main/src/copilot/engine/quest-rewards.cjs `assess`, docs/decisoes.md D36).
 * QUEST_REWARDS_NOT_ALLOCATED: the build is from before PoB2 0.27.0 and the PoB2 in use counts none of its rewards.
 * QUEST_REWARDS_COUNTED_TWICE: a corrected revision opened in a PoB2 that still counts them in the Config tab.
 */
export interface QuestRewardsState {
  code: 'QUEST_REWARDS_NOT_ALLOCATED' | 'QUEST_REWARDS_COUNTED_TWICE' | (string & {});
  evidence: 'legacy_config' | 'old_tree' | 'no_quest_nodes' | 'corrected_build' | (string & {});
  /** How `apply_quest_rewards` would write them: tree nodes, or a custom modifier group when the tree has none. */
  mode: 'nodes' | 'custom_mods' | null;
  rewards: number;
  tree_version: string | null;
  legacy_inputs?: number;
  /** false: not a build from before PoB2 0.27.0 (created here, or corrected before); its quest nodes were never taken or were taken off. */
  legacy?: boolean;
  pob_version: string | null;
}

/**
 * A build that came from the game's Build Planner file(s) (D39): the origin the file names (shown, never requested)
 * and its stages, each one a revision of the build, earliest first.
 */
export interface PlannerOrigin {
  author: string | null;
  link: string | null;
  stages: { index: number; revision: string; label: string; level: number }[];
}

/**
 * What a build is to the player (docs/decisoes.md D40): the guide they follow, or their own character. One build per
 * role at a time; a build may have neither.
 */
export type BuildRole = 'reference' | 'character';

export interface BuildRow {
  id: string;
  name: string;
  role?: BuildRole;
  class: string | null;
  ascendancy: string | null;
  level: number | null;
  source?: string;
  planner?: PlannerOrigin;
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

/**
 * Why a skill group of the build file is not calculated by PoB2 (D35 item e). MERGED: PoB2 folded it into group
 * `merged_into`. SOURCE_GONE: the item or passive that grants it is not in the build. DROPPED: PoB2 did not keep it.
 */
export interface NotLoaded {
  reason: 'MERGED' | 'SOURCE_GONE' | 'DROPPED' | (string & {});
  merged_into?: number;
}

/** `index` is PoB2's group number; a group of the file PoB2 does not calculate has `loaded: false` and index `file:<position>`. */
export interface SkillGroup {
  index: number | `file:${number}`;
  label: string | null;
  main: boolean;
  enabled: boolean;
  loaded?: boolean;
  file_position?: number;
  not_loaded?: NotLoaded;
  granted_by: string | null;
  skills: string[];
  supports: string[];
  /** Whether PoB2 counts the group in Full DPS and why (D35; engine/full-dps.cjs). null when PoB2 does not calculate it. */
  full_dps?: FullDpsMark | null;
}

/**
 * main / not_main: a group Lodestar created, counted only while it is the main skill. explicit: counted (or not) because
 * it was asked for. imported: as the player marked it in Path of Building. item: granted by an item or a passive.
 */
export interface FullDpsMark {
  included: boolean;
  reason: 'main' | 'not_main' | 'explicit' | 'imported' | 'item' | (string & {});
  /** Only for a group counted on request: false = PoB2 measures no damage for it. */
  deals_damage?: boolean;
  damage_reason?: 'NO_DAMAGE_SKILL' | 'NO_DAMAGE_MEASURED' | (string & {});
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
  /** The skills summed when the number is the Full DPS of more than one (D35). */
  sum_of?: string[];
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
      /** The factor PoB2 gives (2.85), not a percentage: write it with `shownValue`. */
      crit_multiplier?: number | null;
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
