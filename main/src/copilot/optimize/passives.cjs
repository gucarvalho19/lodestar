'use strict';
/**
 * suggest_passives: greedy search over the passive tree for N points (copilot_bridge.lua passive_search). Every step
 * measures the whole path to each reachable target with PoB's calculator, takes the best gain per point for real inside
 * the engine and starts the next step from there. The engine discards those allocations: the saved build is not
 * changed.
 */
const C = require('./common.cjs');

const DEFAULTS = { maxCandidates: 250, smallReach: 2, alternatives: 8, verifyTop: 6, timeLimitS: 20 };

const NOT_COVERED = [
  'Attribute nodes on a path take the Path of Building default choice (Strength, or the attribute passed in `attribute`); the Str/Dex/Int choice per node is not optimized.',
  'Weapon-set (swap) passives are not considered: every allocation goes to the main tree.',
  'Jewel sockets and jewels are not suggested.',
  'Ascendancy nodes are not considered (they use ascendancy points).',
  'Small passives are targets only within `small_reach` points; farther ones appear only as part of a path.',
  'Keystone drawbacks that PoB2 does not turn into numbers (play style, mechanics) are not weighed.',
];

function nodeRow(n) {
  return { id: n.id, name: n.name, type: n.type, ...(n.attribute ? { attribute: true } : {}) };
}

async function suggestPassives(ctx, args = {}) {
  const engine = C.engineOf(ctx);
  const objective = C.OBJECTIVES.includes(args.objective) ? args.objective : 'damage';
  const snap = await engine.snapshot(args.build, { revision: args.revision });
  const primary = C.damageMetric(engine, snap);
  const limitMs = C.timeLimitMs(args.time_limit_s, { def: DEFAULTS.timeLimitS });
  const fields = [...new Set([primary.field, ...C.SIDE_FIELDS])];
  const exclude = (args.exclude || []).map(Number).filter(Number.isFinite);
  const t0 = Date.now();
  const out = await engine.lua(
    'passive_search',
    {
      points: args.points,
      objective,
      metric: primary.field,
      max_candidates: args.max_candidates ?? DEFAULTS.maxCandidates,
      small_reach: args.small_reach ?? DEFAULTS.smallReach,
      attribute: args.attribute,
      exclude,
      alternatives: args.alternatives ?? DEFAULTS.alternatives,
      verify_top: args.verify_top ?? DEFAULTS.verifyTop,
      time_limit_ms: limitMs,
      fields,
    },
    { build: args.build, revision: args.revision },
  );
  const r = out.result;
  const before = r.before || {};
  let prev = before;
  let spent = 0;
  const steps = (r.steps || []).map((s, i) => {
    spent += s.cost;
    const damage = C.change(primary.field, prev, s.after);
    const defense = C.defenseChange(prev, s.after);
    const row = {
      step: i + 1,
      target: nodeRow(s.target),
      path: (s.path || []).map(nodeRow),
      cost: s.cost,
      points_spent: spent,
      // Measured after allocating for real with PoB's full calculation; predicted_score_pct is the fast estimate that
      // only chose which candidates to measure.
      damage,
      defense,
      score_pct: C.objectiveScore(objective, damage.pct, defense.pct),
      score_per_point_pct: C.round(C.objectiveScore(objective, damage.pct, defense.pct) / s.cost, 3),
      predicted_score_pct: C.pct(s.predicted_score),
      side_effects: C.sideEffects(prev, s.after),
    };
    prev = s.after;
    return row;
  });
  const alternatives = (r.first_scan || []).map((a, i) => ({
    rank: i + 1,
    target: nodeRow(a.target),
    path: (a.path || []).map(nodeRow),
    cost: a.cost,
    score_pct: C.pct(a.score),
    score_per_point_pct: C.round(C.pct(a.per_point), 3),
    damage_pct: C.pct(a.damage_change),
    defense_pct: C.pct(a.defense_change),
    predicted_score_pct: C.pct(a.predicted_score),
  }));
  const total = {
    points_spent: r.points_spent,
    damage: C.change(primary.field, before, r.after),
    defense: C.defenseChange(before, r.after),
    side_effects: C.sideEffects(before, r.after),
  };
  const warnings = [...C.requirementWarnings(r.after, 'AFTER: ', before)];
  if (r.points_spent < r.points) {
    const why = { NO_POSITIVE_GAIN: 'no reachable target improves the objective', NO_REACHABLE_TARGET: 'no reachable target within the remaining points', TIME_LIMIT: 'the time limit ended the search' }[r.stop_reason] || r.stop_reason;
    warnings.push(`POINTS_LEFT: ${r.points - r.points_spent} of ${r.points} points not suggested (${why}).`);
  }
  if (objective === 'damage') warnings.push('DEFENSE_NOT_RANKED: with objective "damage" candidates are picked by damage only; their defense numbers are measured, not ranked.');

  const attrNames = { 1: 'first option (Strength in PoB2)', 2: 'second option (Dexterity in PoB2)', 3: 'third option (Intelligence in PoB2)' };
  return C.envelope(
    snap,
    {
      objective,
      points: r.points,
      damage_metric: { field: primary.field, before: C.round(C.num(before, primary.field), 1), confidence: primary.confidence },
      steps,
      total,
      alternatives_first_step: alternatives,
      path_attribute_choice: args.attribute ? `${args.attribute} (requested)` : attrNames[r.attribute_index] || 'PoB default',
      not_covered: NOT_COVERED,
      search: C.searchReport({
        method: 'greedy by gain per point; each step estimates every candidate target with the fast PoB calculator (the nodes a real allocation would add), allocates the best estimated ones for real and measures them with the full calculation, then keeps the best measured gain per point actually spent',
        evaluated: r.evaluated,
        considered: r.considered,
        truncated: r.truncated,
        stopReason: r.stop_reason,
        timeMs: r.time_ms ?? Date.now() - t0,
        timeLimitMs: limitMs,
        extra: {
          max_candidates_per_step: args.max_candidates ?? DEFAULTS.maxCandidates,
          candidates_capped: !!r.candidates_capped,
          full_measurements: r.verified ?? null,
          measured_per_step: r.verify_top ?? null,
          estimates_not_confirmed: r.unconfirmed ?? null,
          numbers: 'every gain shown (steps, total, alternatives) is a full PoB2 measurement; predicted_score_pct is the fast estimate, shown for reference',
          small_reach: args.small_reach ?? DEFAULTS.smallReach,
          greedy_note: 'Greedy: a point spent early on a weaker step can block a better combination later; compare alternatives_first_step.',
        },
      }),
    },
    warnings,
  );
}

module.exports = { suggestPassives, DEFAULTS, NOT_COVERED };
