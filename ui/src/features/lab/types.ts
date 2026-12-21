// Shapes of the lab tool results this folder reads. Source of truth: main/src/copilot/tools/lab-tools.cjs
// (`experimentForModel`, handlers) and main/src/copilot/lab/lab.cjs (`brief`, `versionGraph`, `diffRevisions`,
// `mergeBranch`, `promoteCandidate`). Only the fields the screens use. The screens format these; they never compute.
import type { Sourced } from '@/lib/tool-types';

export type ExperimentStatus = 'queued' | 'running' | 'done' | 'interrupted' | 'failed' | 'cancelled' | 'stopping';
export type CandidateStatus = 'pending' | 'running' | 'simulated' | 'invalid' | 'unsupported' | 'failed' | 'skipped';
export type Verdict = 'improves' | 'tradeoff' | 'worse' | 'no_measured_effect' | 'neutral';

/** `engine/metrics.cjs` `deltas`: one measured number, before and after. */
export interface Delta {
  field: string;
  label?: string;
  before: number | null;
  after: number | null;
  abs: number | null;
  pct: number | null;
  direction: 'better' | 'worse' | 'same';
}

/** `optimize/common.cjs` `change` / `defenseChange`. */
export interface Change {
  field: string;
  before: number | null;
  after: number | null;
  abs: number | null;
  pct: number | null;
  confidence?: string;
}

/** `lab.cjs` `headline`. */
export interface Headline {
  primary_dps: { field: string; value: number | null; confidence?: string };
  ehp: number | null;
  life: number | null;
  energy_shield: number | null;
  mana?: number | null;
  spirit_unreserved?: number | null;
  resists?: Partial<Record<'fire' | 'cold' | 'lightning' | 'chaos', number | null>>;
  level: number | null;
}

/** `jev.cjs` `judgmentFrom`: an opinion of a decision model about a simulated result, never a measurement. */
export interface Judgment {
  provider: string;
  model: string;
  evidence: 'judgment';
  goal_fit: { score: number; max: number; confidence?: number | null } | null;
  upkeep_risk: number | null;
  mechanism_explains: number | null;
  factor?: number;
  at?: string;
}

export interface Decision {
  provider: string;
  model?: string;
  route?: string;
  judged: number;
  failed: number;
  error: { code: string; error?: string } | null;
  at?: string;
}

export interface Promoted {
  branch: string;
  revision: string;
  at?: string;
}

/** One candidate as `experimentForModel` lists it. */
export interface CandidateRow {
  id: string;
  title: string;
  status: CandidateStatus;
  evidence?: string;
  exotic?: boolean;
  damage_change_pct?: number | null;
  defense_change_pct?: number | null;
  max_hit_change?: { type: string; pct: number } | null;
  score?: number | null;
  verdict?: Verdict | null;
  feasible?: boolean;
  pareto?: boolean;
  finalist?: boolean;
  kept_as?: string;
  dominated_by?: string | null;
  violations?: string[];
  warnings?: string[];
  reasons?: string[];
  promoted?: Promoted;
  judgment?: Judgment;
  /** Hypothetical modifier lines this candidate was measured with (effects the player does not have). */
  hypothetical?: string[];
  /** How PoB2 read each hypothetical line, when one was not read (status `unsupported`). */
  modifiers?: ModifierLine[];
}

export interface Experiment extends Sourced {
  experiment: string;
  title: string;
  status: ExperimentStatus;
  running: boolean;
  stop_reason: string | null;
  progress: { done: number; total: number };
  round: number;
  parent_experiment: string | null;
  build: { id: string; name: string };
  base: { revision: string; branch: string };
  objective: 'damage' | 'defense' | 'balanced';
  constraints?: { min_damage_change_pct: number | null; min_defense_change_pct: number | null; allow_new_problems: boolean };
  baseline: Headline;
  candidates: CandidateRow[];
  finalists: string[];
  frontier: string[];
  decision?: Decision;
  goal?: string;
  assumptions?: { context?: string };
  /** The scenario the baseline and every candidate were measured under, when the run had one. */
  scenario?: { name: string | null; definition?: ScenarioDefinition | null; modifiers?: ModifierLine[] };
  /** True when a candidate or the scenario carries hypothetical modifiers. */
  hypothetical?: boolean;
}

/** `get_experiment({ experiment, candidate })`: the candidate in full. */
export interface CandidateFull {
  id: string;
  title: string;
  status: CandidateStatus;
  hypothesis?: {
    title?: string;
    rationale?: string;
    mechanics?: string[];
    success_condition?: string;
    evidence?: string[];
    exotic?: boolean;
  };
  change_list?: { text: string; status: string; reason: string | null }[];
  deltas?: Delta[];
  problems?: string[];
  violations?: string[];
  warnings?: string[];
  reasons?: string[];
  primary?: Change;
  defense?: Change;
  promoted?: Promoted;
  judgment?: Judgment;
  duration_ms?: number;
}
export interface CandidateDetailResult extends Sourced {
  experiment: string;
  baseline: Headline;
  candidate: CandidateFull;
}

/** `get_experiment({ list: true })`, `lab.cjs` `brief`. */
export interface ExperimentBrief {
  id: string;
  title: string;
  goal?: string;
  status: ExperimentStatus;
  build: { id: string; name: string };
  base: { revision: string; branch: string };
  round: number;
  parent_experiment: string | null;
  objective: string;
  candidates: number;
  simulated: number;
  invalid: number;
  failed: number;
  finalists: string[];
  created_at: string;
  finished_at: string | null;
}
export interface ExperimentList extends Sourced {
  experiments: ExperimentBrief[];
  count: number;
}

/** `list_build_branches` (`lab.cjs` `versionGraph`). */
export interface BranchRow {
  name: string;
  head: string;
  base: string | null;
  created_at: string | null;
  note: string;
  current: boolean;
  revisions: number;
}
export interface GraphRevision {
  id: string;
  branch: string;
  parents: string[];
  label: string;
  reason: string;
  created_at: string;
  changes: number;
  /** One line per recorded change (the first 12), written by the engine with the names read from the parent revision. */
  change_list: string[];
  /** Lines whose gem (named by its position) could not be read from the parent revision: `index` is the line's number. */
  gem_names_unread?: GemNameUnread[];
  experiment: string | null;
  hypothesis: string | null;
  /** Hypothetical modifier lines saved in this revision (never on `main`). */
  hypothetical?: string[];
}
export interface GemNameUnread {
  index: number;
  op: string;
  group: number;
  gem_index: number;
  reason: 'INVALID_GEM_INDEX' | 'INVALID_GROUP' | 'SKILL_GROUPS_UNAVAILABLE' | string;
}
export interface VersionGraph extends Sourced {
  build: { id: string; name: string };
  current_branch: string;
  current_revision: string;
  branches: BranchRow[];
  revisions: GraphRevision[];
}

/** `diff_build_revisions` (`lab.cjs` `diffRevisions`). */
export interface RevisionSide {
  revision: string;
  branch: string;
  label: string;
  summary: Headline;
  hypothetical?: string[];
}
export interface ItemSide {
  name: string;
  base: string | null;
  rarity: string | null;
}
export interface RevisionDiff extends Sourced {
  build: { id: string; name: string };
  a: RevisionSide;
  b: RevisionSide;
  primary: Change;
  defense: Change;
  deltas: Delta[];
  passives: { added: { id: number; name: string | null }[]; removed: { id: number; name: string | null }[] };
  /** One row per skill group that really changed (D35, PR #31): the same group is found on both sides by its skill and,
   * for granted groups, its source; `group` is PoB2's number in b (in a for a removed group). */
  gems: GroupDiffRow[];
  /** Groups that are the same on both sides but have another number in b (a field, not a change). */
  renumbered?: { group_a: number; group_b: number; skill: string | null }[];
  items: { slot: string; before: ItemSide | null; after: ItemSide | null }[];
  config: { key: string; before: string | number | boolean | null; after: string | number | boolean | null }[];
  level: { before: number | null; after: number | null } | null;
  evidence?: string;
  warnings?: string[];
  assumptions?: { context?: string };
}

export interface BeforeAfter<T> {
  before: T;
  after: T;
}
/** A row of `diff_build_revisions.gems` (engine/group-match.cjs `diffGroups`). */
export interface GroupDiffRow {
  change: 'changed' | 'removed' | 'added';
  group: number;
  group_a: number | null;
  group_b: number | null;
  label: string;
  skill: string | null;
  granted_by: string | null;
  added: string[];
  removed: string[];
  gems_changed: { name: string; level?: BeforeAfter<number | null>; quality?: BeforeAfter<number | null>; enabled?: BeforeAfter<boolean> }[];
  enabled?: BeforeAfter<boolean>;
  main?: BeforeAfter<boolean>;
  full_dps?: BeforeAfter<boolean>;
  /** Two or more groups of the same skill that nothing tells apart: shown as removed and added, not guessed. */
  ambiguous?: boolean;
}

/** `compare_builds` (tools/build-tools.cjs). */
export interface BuildCompareSide {
  build: { id: string; name: string; revision: string };
  summary: {
    class: string | null;
    ascendancy: string | null;
    level: number | null;
    main_skill: string | null;
    primary_dps: { field: string; value: number | null; confidence?: string };
    life: number | null;
    energy_shield: number | null;
    ehp: number | null;
  };
}
export interface BuildCompare extends Sourced {
  a: BuildCompareSide;
  b: BuildCompareSide;
  primary: Change;
  deltas: Delta[];
  assumptions?: { context?: string };
}

/** `merge_build_branch`. */
export interface MergeResult extends Sourced {
  build: { id: string; name: string };
  merged: { from: string; into: string; mode: 'reapply' | 'adopt' };
  revision: { id: string; branch: string; parents: string[]; label: string };
  primary: Change;
  defense: Change;
  view?: { type: 'comparison'; build: string; a: string; b: string };
}

/** `promote_experiment_candidate`. */
export interface PromoteResult extends Sourced {
  branch: string;
  branch_created: boolean;
  revision: { id: string; parent: string; label: string };
}

/** `restore_revision`. */
export interface RestoreResult extends Sourced {
  revision: { id: string; branch: string };
  restored_from: string;
  unchanged: boolean;
}

/** How PoB2 read one hypothetical modifier line (`copilot_bridge.lua` `classify_mod_line`). */
export interface ModifierLine {
  line: string;
  status: 'recognized' | 'unsupported';
  /** EMPTY, PARSER_ERROR, NOT_RECOGNIZED, PARTLY_RECOGNIZED, NOT_MODELLED, NO_EFFECT. */
  reason?: string;
  /** The part of the line PoB2 left unread (PARTLY_RECOGNIZED). */
  unparsed?: string;
}

/** A scenario as it was asked for (`lab/scenarios.cjs` `normalize`). */
export interface ScenarioDefinition {
  name?: string;
  enemy?: string;
  level?: number;
  enemy_level?: number;
  enemy_resists?: Partial<Record<'fire' | 'cold' | 'lightning' | 'chaos', number>>;
  conditions?: string[];
  pob_config?: Record<string, string | number | boolean | null>;
  custom_modifiers?: string[];
  note?: string;
}

export type MatrixCellStatus = 'simulated' | 'unsupported' | 'invalid' | 'failed' | 'skipped';

/** One cell of a scenario matrix: a variant of the build measured by PoB2 under one scenario. */
export interface MatrixCell {
  scenario: string;
  status: MatrixCellStatus;
  damage?: number | null;
  damage_field?: string | null;
  ehp?: number | null;
  life?: number | null;
  energy_shield?: number | null;
  resists?: Partial<Record<'fire' | 'cold' | 'lightning' | 'chaos', number | null>>;
  /** Against the base row in the same scenario. */
  vs_base?: { damage_pct: number | null; defense_pct: number | null };
  /** Against the same row in the first scenario. */
  vs_reference?: { damage_pct: number | null; defense_pct: number | null };
  problems?: string[];
  reasons?: string[];
}

export interface MatrixScenario {
  name: string;
  status: MatrixCellStatus;
  origin: 'preset' | 'saved' | 'inline' | 'current';
  definition?: ScenarioDefinition | null;
  hypothetical: boolean;
  modifiers?: ModifierLine[];
  campaign?: { act: number | null; endgame?: boolean; enemy_level: number | null; level: number | null; resistance_penalty: number | null };
  enemy?: Record<string, string | number | boolean | null> | null;
}

export interface MatrixRow {
  variant: string;
  title: string;
  kind: 'base' | 'changes' | 'candidate';
  changes?: string[];
  hypothetical?: string[];
  modifiers?: ModifierLine[];
  cells: MatrixCell[];
}

/** `run_scenario_matrix` / `get_scenario_matrix` (`tools/lab-scenarios.cjs` `matrixForModel`). */
export interface ScenarioMatrix extends Sourced {
  matrix: string;
  title: string;
  build: { id: string; name: string; revision: string; branch: string };
  reference_scenario: string | null;
  scenarios: MatrixScenario[];
  rows: MatrixRow[];
  hypothetical: boolean;
  /** Cells PoB2 calculated; `not_verified` of them left out a line or key it did not read. Older runs have none. */
  counts?: { cells: number; measured: number; not_verified: number; not_measured: number };
}

/** `get_scenario_matrix({ list: true })` (`lab/scenarios.cjs` `listRuns`). */
export interface ScenarioMatrixBrief {
  id: string;
  title: string;
  build: { id: string; name: string };
  scenarios: string[];
  variants: string[];
  hypothetical: boolean;
  created_at: string;
}
export interface ScenarioMatrixList extends Sourced {
  matrices: ScenarioMatrixBrief[];
  count: number;
}
