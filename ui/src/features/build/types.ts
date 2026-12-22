// Shapes of the tool results the build areas read. Source of truth: main/src/copilot/tools/*.cjs and
// docs/copiloto/ferramentas-referencia.md. Only the fields these screens use. Kept here (not in src/lib/tool-types.ts)
// so this folder stays self-contained while the areas are built in parallel.
import type { BuildRef, BuildRole, FullDpsMark, NotLoaded, Sourced } from '@/lib/tool-types';

export interface Assumptions {
  context?: string;
  enemy?: Record<string, string | number>;
  note?: string;
}

/** Headline numbers of a build as PoB2 gave them (`summary` of import_build and of a stage). */
export interface Headline {
  main_skill?: string | null;
  level?: number | null;
  class?: string | null;
  ascendancy?: string | null;
  primary_dps?: { field: string; value: number | null; confidence?: string } | null;
  life?: number | null;
  energy_shield?: number | null;
  ehp?: number | null;
}

/** How much of one kind the Build Planner file lists, how much went into the build and how much was left out. */
export interface PlannerCount {
  listed: number;
  in: number;
  left_out: number;
}

/** An entry of the file that is not in the build: a code (engine/planner-import.cjs) and the fields that name it. */
export interface PlannerLeftOut {
  kind: 'passive' | 'gem' | 'item' | 'ascendancy' | (string & {});
  code: string;
  id?: string;
  name?: string;
  count?: number;
  role?: 'skill' | 'support' | (string & {});
  of?: string;
  with_supports?: number;
  inventory_id?: string;
  unique_name?: string;
  text?: string;
  item?: string;
  level_interval?: [number, number];
  used_text?: boolean;
}

/** An item modifier line PoB2 did not read: it is not in the numbers ("not verified", never "does not work"). */
export interface PlannerUnverified {
  kind: string;
  slot: string;
  item?: string;
  line: string;
  reason: 'NOT_RECOGNIZED' | 'PARTLY_RECOGNIZED' | (string & {});
  unparsed?: string;
}

/** What the file does not say and the conversion supposed: a code and its fields. */
export interface PlannerNote {
  code: string;
  [field: string]: unknown;
}

/** One stage (one .build file) of a Build Planner import. */
export interface PlannerStage {
  index: number;
  label: string;
  revision: string;
  current?: boolean;
  name: string;
  file?: string | null;
  class?: string;
  ascendancy?: string | null;
  level: { value: number; source: 'given' | 'name' | 'passives' | (string & {}); inferred: boolean; by_passives?: number; by_name?: number | null };
  counts: { passives: PlannerCount; gems: PlannerCount & { groups?: number }; items: PlannerCount; item_mods: { listed: number; unverified: number } };
  main_skill?: { group: number; skill: string; source: string } | null;
  left_out: PlannerLeftOut[];
  left_out_more?: number;
  unverified: PlannerUnverified[];
  unverified_more?: number;
  notes: PlannerNote[];
  summary?: Headline | null;
}

/** `planner` of import_build: what a Build Planner import took, left out and supposed, stage by stage (D39). */
export interface PlannerImport {
  format: string;
  author: string | null;
  link: string | null;
  archive?: { name: string | null; entries: number | null };
  stages: PlannerStage[];
  files_left_out: { name: string; reason: string }[];
}

/** `import_build`. */
export interface ImportResult extends Sourced {
  build: BuildRef;
  import_outcome?: 'created' | 'updated' | 'unchanged' | string;
  validated?: boolean;
  summary?: Headline;
  planner?: PlannerImport;
  /** The role the import gave the build (D40), and the build that had that role before, if any. */
  role?: BuildRole | null;
  role_taken_from?: { id: string; name: string } | null;
  /** An import with `update`: the new revision on the main line (none written when nothing changed). */
  updated?: { revision: string; previous_revision: string | null; branch: string; left_branch?: string };
}

/** One stage of a guide, as `list_build_stages` names it. */
export interface StageRef {
  index: number;
  revision: string;
  label: string;
  level: number;
}

/** `list_build_stages`: the stages of a build that came from Build Planner files and, with `level`, the stage of that level and the next one. */
export interface BuildStages extends Sourced {
  build: BuildRef;
  stages: (StageRef & { current?: boolean })[];
  at?: StageRef & { below_first?: boolean };
  next?: StageRef | null;
}

/** `set_build_role`. */
export interface SetRoleResult extends Sourced {
  build: { id: string; name: string };
  role: BuildRole | null;
  previous_role: BuildRole | null;
  role_taken_from: { id: string; name: string } | null;
}

/** One side of `compare_builds`. */
export interface CompareSide {
  build: BuildRef;
  summary: Headline;
}

/** `compare_builds`: both headlines and the measured deltas (b minus a), as PoB2 calculated them. */
export interface BuildCompare extends Sourced {
  a: CompareSide;
  b: CompareSide;
  deltas: DeltaRow[];
  assumptions?: { context?: string };
}

/** `list_build_classes`: classes and ascendancies of the passive tree of the player's PoB2. */
export interface BuildClasses extends Sourced {
  classes: { id?: number; name: string; ascendancies: string[] }[];
  tree_version: string | null;
  pob_version?: string | null;
}

/** `create_build`: an empty build from scratch, saved as r1. */
export interface CreateBuildResult extends Sourced {
  build: BuildRef;
  /** `default_name`: no name was sent, so the backend used '<ascendancy or class> <level>' (no word of any language). */
  from_scratch: { class: string; ascendancy: string | null; level: number; tree_version: string | null; default_name?: boolean };
  empty: boolean;
  summary?: { main_skill?: string | null; level?: number | null; class?: string | null; ascendancy?: string | null };
}

/** `list_skills`. */
export interface SkillGem {
  gem_index: number;
  name: string;
  support: boolean;
  level: number | null;
  quality: number | null;
  enabled: boolean;
  unrecognized?: boolean;
}
/**
 * `index` is PoB2's group number, the one every change takes (D35 item e). A group of the build file PoB2 does not
 * calculate has `loaded: false`, index `file:<position>` and `not_loaded`; no change can target it.
 */
export interface SkillGroupFull {
  index: number | `file:${number}`;
  label: string | null;
  main: boolean;
  enabled: boolean;
  loaded?: boolean;
  file_position?: number;
  not_loaded?: NotLoaded;
  granted_by: string | null;
  gems: SkillGem[];
  full_dps?: FullDpsMark | null;
}
export interface ListSkills extends Sourced {
  build: BuildRef;
  skill_set?: { id: number; title: string } | null;
  main_skill: string | null;
  groups: SkillGroupFull[];
}

/** `list_items`. */
export interface ItemFull {
  slot: string;
  name: string | null;
  base: string | null;
  rarity: string | null;
  type: string | null;
  mods?: { implicit: string[]; explicit: string[] } | null;
}
export interface ListItems extends Sourced {
  build: BuildRef;
  items: ItemFull[];
  empty_main_slots: string[];
}

/** `get_defenses`. */
export interface Resistance {
  value: number | null;
  cap: number | null;
  total_uncapped: number | null;
  overcap: number | null;
  missing_to_cap: number | null;
  at_cap: boolean;
}
export interface Defenses extends Sourced {
  build: BuildRef;
  defenses: {
    resistances: Partial<Record<'fire' | 'cold' | 'lightning' | 'chaos', Resistance>>;
    max_hit: { by_type: Record<string, number | null>; worst: { type: string; value: number | null } | null };
    ehp: number | null;
    pools: Record<'life' | 'life_unreserved' | 'energy_shield' | 'mana' | 'mana_unreserved' | 'spirit' | 'spirit_unreserved', number | null>;
    mitigation: { armour: number | null; evasion: number | null; block_chance_pct: number | null };
    recovery: { life_regen_per_second: number | null; mana_regen_per_second: number | null; es_regen_per_second: number | null };
  };
  assumptions?: Assumptions;
}

/** `get_simulation_config` / `set_simulation_config`. */
export type SimContext = 'MAP' | 'BOSS' | 'BUILD';
export type BossTier = 'None' | 'Boss' | 'Pinnacle' | 'Uber';
export interface SimulationConfig {
  context: SimContext;
  boss: BossTier | null;
  enemy_level: number | null;
  enemy_resists: Partial<Record<'fire' | 'cold' | 'lightning' | 'chaos', number>> | null;
  pob_config: Record<string, unknown>;
}
export interface GetSimulationConfig extends Sourced {
  simulation: SimulationConfig;
  effective?: { context: string; enemy: Record<string, string | number>; note?: string } | null;
  presets?: Record<string, Record<string, string | number>>;
}
export interface SetSimulationConfig extends Sourced {
  simulation: SimulationConfig;
  note?: string;
}

/** `validate_build`: one issue. `diagnose_build`: one problem. */
export interface Issue {
  severity: string;
  code: string;
  message?: string;
  title?: string;
  suggestion?: string;
  basis?: string;
  priority?: number;
  data?: Record<string, unknown>;
  evidence?: Record<string, unknown>;
}
export interface ValidateBuild extends Sourced {
  build: BuildRef;
  valid: boolean;
  issues: Issue[];
}
export interface DiagnoseBuild extends Sourced {
  build: BuildRef;
  summary: Record<'critical' | 'high' | 'medium' | 'low', number>;
  problems: Issue[];
  checks?: string[];
  not_checked?: string[];
}

/** `get_engine_status`. */
export interface EngineStatus extends Sourced {
  pob: {
    path?: string | null;
    source?: string | null;
    version: string | null;
    tested?: string;
    tested_latest?: string;
    build_planner_export?: boolean | null;
    build_planner_export_since?: string;
  } | null;
  pob_error: { code?: string; message?: string } | string | null;
  pob_change: { from: string; to: string; at: string | null; quest_rewards?: { code: string; builds: number; names: string[] } } | null;
  simulation?: SimulationConfig;
  build_count?: number;
  worker?: { state: string; running: boolean; lastError?: string } | null;
}

/** `simulate_item`. */
export interface DeltaRow {
  field: string;
  label?: string;
  before: number | null;
  after: number | null;
  abs: number | null;
  pct: number | null;
  direction?: 'better' | 'worse' | 'neutral' | string;
}
export interface ResistRow {
  key: string;
  cur: number | null;
  cand: number | null;
  cap: number | null;
  state?: string | null;
}
export interface SlotResult {
  slot: string;
  replaces: { name: string | null; base: string | null; rarity: string | null; type: string | null } | null;
  verdict: string;
  verdict_label?: string;
  score?: number;
  primary?: { field: string; before: number | null; after: number | null; abs: number | null; pct: number | null; confidence?: string };
  deltas?: DeltaRow[];
  resists?: ResistRow[];
  warnings?: string[];
  error?: string;
}
export interface SimulateItem extends Sourced {
  build: BuildRef;
  item: { name: string | null; base: string | null; rarity: string | null; type: string | null; level_req: number | null };
  compatible_slots: string[];
  recommended_slot: string | null;
  results: SlotResult[];
  saved_build_changed: boolean;
  assumptions?: Assumptions;
}

/** One campaign quest reward as `apply_quest_rewards` writes it: the modifier lines and where they go. */
export interface QuestRewardRow {
  lines: string[];
  /** default = the old Configuration tab ticked it by itself; choice = the option saved in the build. */
  origin: 'default' | 'choice' | (string & {});
  /** The tree node it becomes (mode 'nodes'), with the chosen option when the node has several. */
  node?: { id: number; name: string; effect_id?: number; option?: string };
}
/** What was assumed where the build file does not say: code + fields, the screen writes the sentence. */
export interface QuestHypothesis {
  code: 'DEFAULTS_AS_OLD_POB' | 'MATCHED_BY_EFFECT' | 'UNMATCHED_LEFT_OUT' | 'NEW_REWARDS_NOT_ADDED' | 'TREE_WITHOUT_QUEST_NODES' | (string & {});
  count?: number;
  names?: string[];
  tree_version?: string | null;
}
/** `apply_quest_rewards` (tools/build-tools.cjs): measured before/after; a new revision only with `save: true`. */
export interface ApplyQuestRewards extends Sourced {
  build: BuildRef;
  applicable: boolean;
  status: string;
  mode: 'nodes' | 'custom_mods' | null;
  rewards: QuestRewardRow[];
  unmatched: QuestRewardRow[];
  unticked: number;
  extra_nodes: { id: number; name: string }[];
  hypotheses: QuestHypothesis[];
  primary: SlotResult['primary'] | null;
  deltas: DeltaRow[];
  saved_build_changed: boolean;
  revision: string | null;
  previous_revision: string | null;
  assumptions?: Assumptions;
}

/** Progression plans. */
export interface PlanCheckpoint {
  index: number;
  phase: string;
  level_from: number;
  level_to: number;
  passive_points: number;
  passives: {
    new: { id?: number | string; name: string; type?: string; weapon_set?: boolean }[];
    count: number;
    weapon_set_count: number;
    notables_and_keystones: string[];
  };
  gems: {
    groups: { group: number; label: string; is_main: boolean; skill: { name: string; gem_level: number | null }; supports: { name: string; gem_level: number | null }[] }[];
    newly_usable: string[];
  };
  attribute_needs_from_gems: { str: number; dex: number; int: number };
  gear_priorities: { text: string; basis: string }[];
  done: boolean;
  notes: string;
}
export interface Plan {
  id: string;
  title: string;
  build: BuildRef;
  created_at: string;
  updated_at: string;
  revision: number;
  as_of: string;
  objective: string;
  current_level?: number | null;
  target: { level: number | null; damage?: { field: string; value: number | null } | null; life?: number | null; total_ehp?: number | null };
  checkpoints: PlanCheckpoint[];
  ascendancy_order?: { id?: number | string; name: string; type?: string }[];
  target_diagnosis?: Issue[];
  provenance?: { engine?: string[]; heuristic?: string[]; not_covered?: string[] };
  source?: string;
  notes?: string;
}
export interface PlanBrief {
  id: string;
  title: string;
  build: BuildRef;
  objective: string;
  revision: number;
  checkpoints: number;
  created_at: string;
  updated_at: string;
}
export interface PlanResult extends Sourced {
  plan: Plan;
  current_checkpoint?: PlanCheckpoint | null;
  changes?: string[];
}
export interface PlanList extends Sourced {
  plans: PlanBrief[];
}

/** `export_build_planner`. */
export interface PlannerExport extends Sourced {
  build: BuildRef;
  file_name: string;
  suggested_path?: string;
  game_folder_exists?: boolean;
  file_exists?: boolean;
  summary: { name: string; ascendancy: string; passives: number; passives_with_level_interval: number; skills: number; supports: number; inventory_slots: number };
  tree?: { version: string; latest: string; available: string[]; converted?: { from: string; to: string; passives_before: number; passives_after: number } | null };
  unrecognized_gems?: { name: string; group: number; gem_index: number }[];
  content: string;
  limitations?: string[];
  next_step?: string;
}

/** Market. */
export interface League {
  id: string;
  name: string;
  hardcore: boolean;
  indexed: boolean;
}
export interface ListLeagues extends Sourced {
  leagues: League[];
  suggested: string | null;
  fetched_at?: string;
  categories: { provider: string; label: string; update_interval: string | null; categories: string[] }[];
}
export interface PriceRow {
  name: string;
  base?: string;
  category?: string;
  kind?: string;
  rarity?: string;
  price: number | null;
  unit?: string;
  price_exalted?: number | null;
  volume?: number;
  listings?: number;
  change_7d_pct?: number | null;
  source?: string;
  as_of?: string;
  fetched_at?: string;
  age_minutes?: number;
  confidence?: string;
  stale?: boolean;
  reason?: string;
}
export interface MarketPrices extends Sourced {
  league: string;
  unit: string;
  category?: string;
  total?: number;
  results: PriceRow[];
  fetched_at?: string;
  stale?: boolean;
  note?: string;
}
export interface Conversion extends Sourced {
  league: string;
  amount: number;
  from: string;
  to: string;
  result: number;
  rate: number;
  confidence: string;
  stale?: boolean;
  note?: string;
}
export interface PriceHistory extends Sourced {
  name: string;
  league: string;
  trend: 'up' | 'down' | 'flat' | string;
  change_pct: number | null;
  series: { source: string; resolution: string; unit: string; derived_from?: string; points: { t?: string; t_approx?: string; price: number | null }[]; as_of?: string }[];
  note?: string;
}
