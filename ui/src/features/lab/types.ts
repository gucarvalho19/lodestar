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
  change_list: string[];
  experiment: string | null;
  hypothesis: string | null;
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
  gems: { group: number; label: string; added: string[]; removed: string[] }[];
  items: { slot: string; before: ItemSide | null; after: ItemSide | null }[];
  config: { key: string; before: string | number | boolean | null; after: string | number | boolean | null }[];
  level: { before: number | null; after: number | null } | null;
  evidence?: string;
  assumptions?: { context?: string };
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
