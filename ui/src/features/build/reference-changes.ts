// rank_reference_changes (D43, main/src/copilot/optimize/reference-changes.cjs): the shape the screen reads, and the
// question it hands to the agent. Every number in these types is PoB2's, as the tool returned it.
import type { Sourced } from '@/lib/tool-types';

export type RefObjective = 'damage' | 'defense' | 'balanced';
export const REF_OBJECTIVES: RefObjective[] = ['balanced', 'damage', 'defense'];

export interface RefNode {
  id: number;
  name: string | null;
  type: string | null;
  attribute?: boolean;
}

export interface RefItemBrief {
  name: string | null;
  base: string | null;
  rarity: string | null;
}

/** A change as apply_build_changes and run_experiment take it (the lab's own structured changes). */
export type RefChange = { type: string } & Record<string, unknown>;

export interface RefFieldChange {
  field: string;
  before: number | null;
  after: number | null;
  abs: number | null;
  pct: number | null;
}

export interface RefRow {
  id: string;
  kind: 'item' | 'gem' | 'gem_group' | 'skill_group' | 'passive' | 'ascendancy';
  changes?: RefChange[];
  // item
  slot?: string;
  item?: RefItemBrief | null;
  replaces?: RefItemBrief | null;
  from_planner?: boolean;
  // gems and groups
  group?: number;
  reference_group?: number;
  skill?: string | null;
  gem?: string;
  replaces_gem?: string | null;
  needs_free_socket?: boolean;
  gems_added?: string[];
  gems_removed?: string[];
  becomes_main_skill?: boolean;
  granted_by?: string;
  // passives
  node_kind?: string;
  target?: RefNode;
  members?: RefNode[];
  path?: RefNode[];
  includes?: RefNode[];
  cost?: number | null;
  route?: 'reference' | 'shortest' | null;
  off_reference?: RefNode[];
  refunds?: RefNode[];
  points?: { pool: 'passive' | 'ascendancy'; cost: number | null; available?: number | null; refunded?: number; missing?: number };
  // measured
  damage?: RefFieldChange;
  defense?: RefFieldChange;
  score_pct?: number;
  score_per_point_pct?: number;
  side_effects?: RefFieldChange[];
  problems?: string[];
  usable?: { ok: boolean; level_required?: number; character_level?: number | null; points_missing?: number; level_checked?: boolean };
  main_skill_after?: string | null;
  unrecognized_gems?: string[];
  // not measured / not verified
  reason?: string;
  detail?: string;
  missing?: string[];
  count?: number;
}

export interface RefPoints {
  level: number;
  spent: number;
  total_at_level: number;
  available: number;
  over?: number | null;
  quest_points: number;
  extra_points: number;
  basis: string;
}

export interface RefSide {
  id: string;
  name: string;
  revision: string;
  level: number | null;
  main_skill: string | null;
}

export interface RankReferenceChanges extends Sourced {
  build: { id: string; name: string; revision: string };
  objective: RefObjective;
  character: RefSide;
  reference: RefSide & { stage: { index: number; label: string; level: number; revision: string } | null; stage_choice: 'at' | 'next' | 'given' | 'current'; stages: number; from_planner: boolean };
  damage_metric: { field: string; value: number | null; confidence?: string };
  points: RefPoints | null;
  gains_additive: false;
  ranking: RefRow[];
  blocked: RefRow[];
  worse: RefRow[];
  neutral: RefRow[];
  not_verified: RefRow[];
  not_measured: RefRow[];
  counts: Record<string, number>;
  search: { candidates_evaluated: number; candidates_considered?: number; truncated: boolean; partial?: boolean; stop_reason?: string; time_ms: number; time_limit_ms: number };
  warnings?: string[];
  assumptions?: { context?: string };
}

/** Warning codes this screen puts in its own words from the tool's fields; the others go to the shared list. */
export const OWN_WARNINGS = new Set(['PARTIAL_RESULT', 'REFERENCE_FROM_PLANNER', 'NO_NEXT_STAGE', 'NO_DIFFERENCES']);
