// Result of `scale_stats` (D42, docs/copiloto/build-lab.md §4.9): what scales a build. Every number is PoB2's.
import type { Assumptions } from './types';

/** One number before and after, as PoB2 measured it. */
export interface ScaleChange {
  field: string;
  before: number | null;
  after: number | null;
  abs: number | null;
  pct: number | null;
}

export type ScaleObjective = 'damage' | 'defense';

/** One search: the smallest amount of a stat that reaches the target for one objective. */
export interface ScaleSeek {
  /** reached: `amount` gives `gain_pct`. unconfirmed: the last measurement fell under the target.
   *  scales_little: not reached up to `max_amount`. not_reached: the time limit stopped it. no_effect: nothing moved. */
  status: 'reached' | 'unconfirmed' | 'scales_little' | 'not_reached' | 'no_effect' | 'not_measured';
  amount?: number;
  line?: string;
  gain_pct?: number | null;
  /** What the same amount does to the other objective. */
  other_pct?: number | null;
  /** The largest measured amount that fell short. */
  not_enough?: { amount: number; gain_pct: number | null };
  /** One step between `amount` and `not_enough.amount`. False: the search was stopped early. */
  exact?: boolean;
  best?: { amount: number; gain_pct: number | null };
  max_amount?: number;
  at_most?: { amount: number; gain_pct: number | null };
  /** More of the stat stopped helping before the max amount. */
  capped?: boolean;
  stop?: 'MAX_AMOUNT' | 'MAX_PROBES' | 'TIME_LIMIT';
  measurements?: number;
}

export interface ScaleStat {
  id: string;
  kind: 'damage' | 'defense' | 'both';
  /** The modifier line with {n} for the amount, in English as PoB2 reads it. */
  template: string;
  /** measured, unsupported (PoB2 did not read the line: "not verified"), skipped (time limit) or failed. */
  status: 'measured' | 'unsupported' | 'skipped' | 'failed';
  custom?: boolean;
  line?: string;
  reason?: string;
  unparsed?: string;
  message?: string;
  per_unit?: { amount: number; line: string; damage_pct: number | null; defense_pct: number | null };
  damage?: ScaleSeek;
  defense?: ScaleSeek;
}

export interface ScaleClosing {
  status: 'measured' | 'unsupported' | 'skipped' | 'failed';
  lines: string[];
  reason?: string;
  not_verified?: { line: string; reason: string }[];
  defense?: ScaleChange;
  damage_pct?: number | null;
  max_hit?: ScaleChange;
  resist_after?: number | null;
}

export interface ScaleResistance {
  element: 'fire' | 'cold' | 'lightning' | 'chaos';
  status: 'below_cap' | 'at_cap' | 'unknown';
  value: number | null;
  cap: number | null;
  total_uncapped: number | null;
  overcap: number | null;
  missing: number | null;
  closing?: ScaleClosing | null;
}

export interface ScaleStats {
  build: { id: string; name: string; revision: string };
  target_pct: number;
  objective: 'both' | ScaleObjective;
  damage: { field: string; value: number | null; confidence?: string; sum_of?: string[] };
  defense: { field: string; value: number | null };
  scenario?: { name?: string | null; origin?: string; hypothetical?: boolean };
  profile: { main_skill: string | null; skills: string[]; flags: string[]; damage_types: string[] };
  stats: ScaleStat[];
  /** Stat ids that move each objective, by the gain of the unit amount, best first. */
  order: Partial<Record<ScaleObjective, string[]>>;
  /** Stats whose unit amount moved neither number. */
  no_effect: { id: string; kind: string; line: string; amount: number }[];
  counts: { candidates: number; measured: number; no_effect: number; not_verified: number; not_measured: number };
  resistances?: { rows: ScaleResistance[]; all_elemental?: ScaleClosing | null };
  search: {
    candidates_evaluated: number;
    candidates_considered: number;
    truncated: boolean;
    stop_reason?: string | null;
    time_ms: number;
    time_limit_ms: number;
    calculations?: number;
    target_pct?: number;
    scope?: string;
    note?: string;
  };
  warnings: string[];
  assumptions?: Assumptions | null;
  source?: string;
  as_of?: string;
}
