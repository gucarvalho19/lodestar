// Results of the audit tools (docs/decisoes.md D44): audit_gear (weight of each equipped piece) and audit_passives
// (spent passives that give the least). Shapes of main/src/copilot/optimize/gear-audit.cjs and passive-audit.cjs; the
// backend sends codes and fields, the screen writes the sentences (D21).
import type { BuildRef } from '@/lib/tool-types';

export type AuditObjective = 'balanced' | 'damage' | 'defense';

/** A number before and after a removal, and the change (negative: the build loses). */
export interface AuditChange {
  field: string;
  before: number | null;
  after: number | null;
  abs: number | null;
  pct: number | null;
}
export interface AuditMaxHit {
  type: string | null;
  before: number | null;
  after: number | null;
  pct: number | null;
}
export interface AuditLoss {
  damage: AuditChange;
  defense: AuditChange;
  max_hit: AuditMaxHit;
}
export interface AuditResist {
  element: string;
  before: number;
  after: number;
  cap: number | null;
}
/** A code and its fields: causes of a gear row, problems of a passive unit, notes of a slot. */
export interface AuditCode {
  code: string;
  understated?: boolean;
  [field: string]: unknown;
}
export interface AuditSearch {
  method: string;
  candidates_evaluated: number;
  candidates_considered: number | null;
  truncated: boolean;
  stop_reason?: string | null;
  time_ms: number;
  time_limit_ms: number | null;
  restored?: boolean;
  full_measurements?: number | null;
  candidates_capped?: boolean;
}
interface AuditEnvelope {
  build: BuildRef;
  objective: AuditObjective;
  damage_metric: { field: string; before: number | null; confidence?: string };
  defense_metric?: { field: string; before: number | null };
  not_covered: string[];
  search?: AuditSearch;
  warnings?: string[];
  source?: string;
  as_of?: string;
}

export type GearSlotKind = 'gear' | 'weapon' | 'offhand' | 'jewel' | 'item_socket' | 'flask' | 'charm';
export interface GearAuditSlot extends Partial<AuditLoss> {
  slot: string;
  kind: GearSlotKind;
  weapon_set?: number;
  parent_slot?: string;
  node?: { id: number; name: string };
  item?: { name: string; base: string | null; rarity: string | null; type: string | null; sub_type?: string };
  /** null for an empty slot; false when PoB2 leaves the slot out of the main calculation in this configuration. */
  counted: boolean | null;
  notes: AuditCode[];
  status: 'measured' | 'empty' | 'not_measured';
  reason?: string;
  error?: string;
  rank?: number;
  /** Loss of the objective without the piece, in % (null: not counted, or the piece grants the main skill). */
  weight_pct?: number | null;
  resists?: AuditResist[];
  changes?: AuditChange[];
  causes?: AuditCode[];
  understated?: boolean;
  nothing_measured?: boolean;
  no_offhand?: boolean;
}
export interface GearAuditResult extends AuditEnvelope {
  weapon_set: { active: number | null; calculated: number | null };
  slots: GearAuditSlot[];
  upgrade_order: string[];
  heuristic: { basis: 'heuristic'; order: string; note: string };
  summary: { listed: number; equipped: number; measured: number; empty: number; not_counted: number; not_measured: number };
}

export interface PassiveNode {
  id: number;
  name: string;
  type: string;
  stats?: string[];
}
export type PassiveUnitGroup = 'ranked' | 'utility' | 'keystone' | 'jewel_socket' | 'weapon_set' | 'not_measured';
export interface PassiveUnit extends Partial<AuditLoss> {
  id: number;
  kind: 'tip' | 'branch' | 'keystone' | 'jewel_socket';
  target: PassiveNode;
  nodes: PassiveNode[];
  points_refunded: number;
  weapon_set?: number;
  jewel?: { name: string; slot: string } | null;
  group: PassiveUnitGroup;
  reason?: string;
  error?: string;
  rank?: number;
  score_pct?: number;
  /** Positive: what the build loses for each point given back. */
  loss_per_point?: { damage_pct: number | null; defense_pct: number | null; score_pct: number | null };
  resists?: AuditResist[];
  changes?: AuditChange[];
  problems?: AuditCode[];
  nothing_measured?: boolean;
  other_changes?: boolean;
  main_skill_changed?: boolean;
}
export interface PassiveTradeStep extends AuditLoss {
  step: number;
  target: PassiveNode;
  path: PassiveNode[];
  cost: number;
}
export type TradeVerdict = 'BETTER' | 'WORSE' | 'MIXED' | 'NEUTRAL' | 'SAME_TREE';
export interface PassiveTrade {
  requested: { refund?: number[]; reinvest?: number; units?: number[] };
  refunded: { nodes: PassiveNode[]; points: number; skipped?: unknown[] };
  after_refund: AuditLoss;
  reinvested: { points_spent: number; points_left: number; steps: PassiveTradeStep[]; stop_reason: string | null };
  net: { removed: PassiveNode[]; added: PassiveNode[] };
  total: AuditLoss & { score_pct: number | null; resists: AuditResist[]; changes: AuditChange[]; problems: AuditCode[] };
  verdict: TradeVerdict;
  search: AuditSearch & { greedy_note?: string };
}
export interface PassiveAuditResult extends AuditEnvelope {
  points: {
    used: number | null;
    ascendancy_used: number | null;
    regular_nodes: number | null;
    in_units: number;
    connecting: number | null;
    ascendancy_nodes: number;
    quest_nodes: number;
    keystones: number;
    jewel_sockets: number;
    weapon_set_nodes: number;
  };
  weapon_set: { calculated: number | null };
  units: PassiveUnit[];
  units_omitted: number;
  utility: PassiveUnit[];
  keystones: PassiveUnit[];
  jewel_sockets: PassiveUnit[];
  weapon_set_units: PassiveUnit[];
  not_measured: PassiveUnit[];
  trade?: PassiveTrade;
}
/** audit_passives with `refund`: only the trade. */
export interface PassiveTradeResult extends AuditEnvelope {
  trade: PassiveTrade;
}
