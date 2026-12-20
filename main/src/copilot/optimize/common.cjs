'use strict';
/**
 * Shared pieces of the copilot's limited searches (optimize/*) and planner (planner/*): service access, the result
 * envelope, the search report every search returns, and how before/after numbers become gains.
 * Every number here comes from the PoB2 engine; this module only rounds, compares and labels.
 */
const { CopilotError, CODES } = require('../errors.cjs');

const OBJECTIVES = ['damage', 'defense', 'balanced'];

// Raw fields the searches ask the engine for (bridge collect_metrics names), besides the damage metric.
const SIDE_FIELDS = [
  'TotalEHP', 'Life', 'EnergyShield', 'LifeUnreserved', 'Mana', 'ManaUnreserved', 'Spirit', 'SpiritUnreserved',
  'ManaCost', 'ManaPerSecondCost', 'ManaRegenRecovery', 'ManaLeechGainRate',
  'Str', 'Dex', 'Int', 'ReqStr', 'ReqDex', 'ReqInt',
  'FireResist', 'ColdResist', 'LightningResist', 'ChaosResist',
  'PhysicalMaximumHitTaken', 'FireMaximumHitTaken', 'ColdMaximumHitTaken', 'LightningMaximumHitTaken', 'ChaosMaximumHitTaken',
];

const NOT_GLOBAL_NOTE =
  'Limited search: only the candidates counted here were simulated, all with the same simulation config; the result is the best of those candidates, not a global optimum.';

const round = (v, d = 2) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 10 ** d) / 10 ** d);
const pct = (ratio) => (ratio === null || ratio === undefined || !Number.isFinite(ratio) ? null : round(ratio * 100, 2));

function engineOf(ctx) {
  const engine = ctx?.services?.engine;
  if (!engine) throw new CopilotError(CODES.UNAVAILABLE, 'The PoB2 simulation engine is not available.');
  return engine;
}

const knowledgeOf = (ctx) => ctx?.services?.knowledge || null;
const marketOf = (ctx) => ctx?.services?.market || null;
const storeOf = (ctx) => ctx?.services?.store || ctx?.services?.engine?.store || null;

function num(raw, field) {
  if (!raw || typeof raw !== 'object' || !(field in raw)) return null;
  // null is PoB2 saying it has no number (a not-a-number result travels as null): not a measured zero.
  const value = raw[field];
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Defense yardstick, as the Lua searches use it: PoB's TotalEHP, else life + energy shield. */
function defenseValue(raw) {
  const ehp = num(raw, 'TotalEHP');
  if (ehp !== null && ehp > 0) return { field: 'TotalEHP', value: ehp };
  const life = num(raw, 'Life');
  const es = num(raw, 'EnergyShield');
  if (life === null && es === null) return { field: null, value: null };
  return { field: 'Life+EnergyShield', value: (life || 0) + (es || 0) };
}

function change(field, before, after, digits = 1) {
  const b = num(before, field);
  const a = num(after, field);
  return {
    field,
    before: round(b, digits),
    after: round(a, digits),
    abs: b !== null && a !== null ? round(a - b, digits) : null,
    pct: b && a !== null ? round(((a - b) / Math.abs(b)) * 100, 2) : null,
  };
}

function defenseChange(before, after) {
  const b = defenseValue(before);
  const a = defenseValue(after);
  if (b.value === null || a.value === null || b.field !== a.field) return { field: b.field || a.field, before: round(b.value, 0), after: round(a.value, 0), abs: null, pct: null };
  return { field: b.field, before: round(b.value, 0), after: round(a.value, 0), abs: round(a.value - b.value, 0), pct: b.value ? round(((a.value - b.value) / Math.abs(b.value)) * 100, 2) : null };
}

const MAX_HIT_TYPES = ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'];

/**
 * Worst relative change of the maximum hit taken among the damage types, the same rule as the Lua passive search
 * (types with finite, positive values before and after only).
 */
function maxHitChange(before, after) {
  let worst = null;
  for (const t of MAX_HIT_TYPES) {
    const b = num(before, `${t}MaximumHitTaken`);
    const a = num(after, `${t}MaximumHitTaken`);
    if (b === null || a === null || !(b > 0)) continue;
    const p = ((a - b) / b) * 100;
    if (!worst || p < worst.p) worst = { type: t.toLowerCase(), b, a, p };
  }
  if (!worst) return { type: null, before: null, after: null, pct: null };
  return { type: worst.type, before: round(worst.b, 0), after: round(worst.a, 0), pct: round(worst.p, 2) };
}

/** Objective score in percent, the same rule as the Lua searches (damage, defense or their mean). */
function objectiveScore(objective, damagePct, defensePct) {
  if (objective === 'defense') return defensePct ?? 0;
  if (objective === 'balanced') return round(((damagePct ?? 0) + (defensePct ?? 0)) / 2, 2);
  return damagePct ?? 0;
}

/** Changes worth showing next to a gain: defense, resources and attribute requirements (only fields that moved). */
function sideEffects(before, after) {
  const out = [];
  for (const field of ['Life', 'EnergyShield', 'TotalEHP', 'ManaCost', 'ManaPerSecondCost', 'ManaUnreserved', 'SpiritUnreserved', 'ReqStr', 'ReqDex', 'ReqInt']) {
    const c = change(field, before, after, field.startsWith('Req') ? 0 : 1);
    if (c.before !== null && c.after !== null && Math.abs(c.after - c.before) > 1e-6) out.push(c);
  }
  return out;
}

/**
 * Hard problems in `raw` (unmet attributes, spirit over-reserved, one use costing more mana than the pool). With
 * `before`, only what the change creates or makes worse: a problem the build already had is not the candidate's.
 */
function requirementWarnings(raw, prefix = '', before = null) {
  const out = [];
  for (const [attr, need] of [['Str', 'ReqStr'], ['Dex', 'ReqDex'], ['Int', 'ReqInt']]) {
    const have = num(raw, attr);
    const req = num(raw, need);
    if (have === null || req === null || req <= have) continue;
    const missingBefore = before ? Math.max(0, (num(before, need) ?? 0) - (num(before, attr) ?? 0)) : 0;
    if (req - have > missingBefore) out.push(`${prefix}ATTRIBUTE_REQUIREMENT_UNMET: ${attr.toLowerCase()} ${have}/${req} (missing ${req - have})`);
  }
  const unreserved = num(raw, 'SpiritUnreserved');
  const unreservedBefore = before ? num(before, 'SpiritUnreserved') : null;
  if (unreserved !== null && unreserved < 0 && (unreservedBefore === null || unreserved < unreservedBefore)) out.push(`${prefix}SPIRIT_OVER_RESERVED: unreserved spirit ${unreserved}`);
  const overPool = (r) => {
    const left = num(r, 'ManaUnreserved');
    const cost = num(r, 'ManaCost');
    return left !== null && cost !== null && cost > left ? { left, cost } : null;
  };
  const now = overPool(raw);
  if (now && !(before && overPool(before))) out.push(`${prefix}MANA_COST_ABOVE_POOL: one use costs ${round(now.cost, 1)} mana, unreserved mana is ${round(now.left, 1)}`);
  return out;
}

/** The report every limited search returns, so the answer can say how far it looked. */
function searchReport({ method, evaluated, considered = null, truncated = false, timeMs, timeLimitMs, stopReason = null, extra = {} }) {
  return {
    method,
    candidates_evaluated: evaluated,
    ...(considered !== null ? { candidates_considered: considered } : {}),
    truncated: !!truncated,
    ...(stopReason ? { stop_reason: stopReason } : {}),
    time_ms: Math.round(timeMs || 0),
    time_limit_ms: Math.round(timeLimitMs || 0),
    same_simulation_config: true,
    ...extra,
    note: NOT_GLOBAL_NOTE,
  };
}

function buildRef(snap) {
  return { id: snap.build.id, name: snap.build.name, revision: snap.revision.id };
}

function envelope(snap, data, warnings = []) {
  return {
    build: buildRef(snap),
    ...data,
    ...(snap.quest_rewards ? { quest_rewards: snap.quest_rewards } : {}),
    warnings: [...(snap.build_warnings || []), ...warnings],
    assumptions: snap.assumptions,
    source: snap.source,
    as_of: snap.as_of,
  };
}

function timeLimitMs(seconds, { def = 20, max = 90 } = {}) {
  const s = Number(seconds);
  return Math.round((Number.isFinite(s) && s > 0 ? Math.min(s, max) : def) * 1000);
}

/** Damage metric the build is judged by (PoB's own pick: CombinedDPS, FullDPS, Minion.CombinedDPS...). */
function damageMetric(engine, snap) {
  return engine.helpers.metrics.primaryMetric(snap.info, snap.raw);
}

module.exports = {
  OBJECTIVES,
  SIDE_FIELDS,
  NOT_GLOBAL_NOTE,
  round,
  pct,
  num,
  engineOf,
  knowledgeOf,
  marketOf,
  storeOf,
  defenseValue,
  change,
  defenseChange,
  maxHitChange,
  objectiveScore,
  sideEffects,
  requirementWarnings,
  searchReport,
  buildRef,
  envelope,
  timeLimitMs,
  damageMetric,
};
