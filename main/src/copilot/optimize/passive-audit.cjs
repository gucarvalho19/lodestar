'use strict';
/**
 * audit_passives: among the passive points already spent, which give the least. The unit is what can be given back now
 * without disconnecting the tree (copilot_bridge.lua passive_audit): a notable with the small passives that lead only
 * to it, or a single node at a tip. Each unit is taken out alone, measured with PoB2's full calculation and put back.
 * The saved build is not changed.
 *
 * A unit PoB2 shows no damage, defense or max hit change for goes to the group `utility`: not measured by PoB2 in this
 * configuration, never "useless". Keystones, jewel sockets (the jewel leaves with the socket) and weapon-set passives
 * are measured and shown apart, outside the ranking; ascendancy and quest reward nodes are never units.
 *
 * With `refund` (unit ids) or `reinvest` (the N weakest ranked units) the complete trade is measured
 * (passive_swap): the units are given back and the points go through the same greedy search as suggest_passives; the
 * result compares the original build with the final one, never two partial steps.
 * Texts for the player are the screen's (D21): this module returns codes and fields.
 */
const C = require('./common.cjs');
const A = require('./audit-common.cjs');
const { CopilotError, CODES } = require('../errors.cjs');

const DEFAULTS = { timeLimitS: 20, maxUnits: 80, top: 40, swap: { maxCandidates: 250, smallReach: 2, verifyTop: 4, maxTradeoffPct: 5 }, maxRefund: 6 };

const NOT_COVERED = [
  'Only what can be given back now is a unit: a passive other passives hang on (a path through the tree) is not measured alone.',
  'Units are measured one at a time: two weak units given back together can lose more, or less, than their sum. The trade (refund / reinvest) measures the set.',
  'Passives PoB2 shows no change for (group utility: movement speed, conditional bonuses not active in this configuration, effects it does not model) are not verified, not worthless.',
  'Ascendancy nodes and campaign quest reward nodes are never units (other points, or free).',
  'A jewel socket is measured with the jewel in it: the loss is the socket, its path and the jewel together.',
  'Weapon-set passives give back a point of that weapon set, not a regular one; those of the weapon set the main skill is not calculated with are not measured.',
  'Attribute choices of the attribute nodes are kept as they are.',
];

const list = (v) => (Array.isArray(v) ? v : []);
const nodeRow = (n) => ({ id: n.id, name: n.name, type: n.type, ...(list(n.stats).length ? { stats: n.stats } : {}) });
const briefRow = (n) => ({ id: n.id, name: n.name, type: n.type });
// "+ 0" turns a negative zero into zero.
const perPoint = (pct, points) => (pct === null || pct === undefined || !points ? null : C.round(-pct / points, 3) + 0);

function shapeUnit(u, before, primaryField, objective) {
  const base = {
    id: u.root.id,
    kind: u.kind,
    target: briefRow(u.target),
    nodes: list(u.nodes).map(nodeRow),
    points_refunded: u.points,
    ...(u.weapon_set ? { weapon_set: u.weapon_set } : {}),
    ...(u.kind === 'jewel_socket' ? { jewel: u.jewel ? { name: u.jewel.name, slot: u.jewel.slot } : null } : {}),
  };
  if (u.not_measured || !u.after) {
    return { ...base, group: 'not_measured', reason: u.not_measured || 'NOT_RETURNED', ...(u.error ? { error: String(u.error).slice(0, 300) } : {}) };
  }
  const l = A.loss(primaryField, before, u.after);
  const score = C.objectiveScore(objective, l.damage.pct, l.defense.pct);
  const problems = A.problems(before, u.after);
  const changes = A.changes(before, u.after);
  const resists = A.resistChanges(before, u.after);
  const nothing = A.nothingMeasured(l);
  let group = 'ranked';
  if (u.weapon_set) group = 'weapon_set';
  else if (u.kind === 'keystone') group = 'keystone';
  else if (u.kind === 'jewel_socket') group = 'jewel_socket';
  else if (nothing) group = 'utility';
  return {
    ...base,
    group,
    damage: l.damage,
    defense: l.defense,
    max_hit: l.max_hit,
    score_pct: C.round(score, 2),
    // Positive: what the build loses for each point given back.
    loss_per_point: { damage_pct: perPoint(l.damage.pct, u.points), defense_pct: perPoint(l.defense.pct, u.points), score_pct: perPoint(score, u.points) },
    resists,
    changes,
    problems,
    ...(nothing ? { nothing_measured: true, other_changes: changes.length > 0 || resists.length > 0 || problems.length > 0 } : {}),
    ...(u.main_skill_changed ? { main_skill_changed: true } : {}),
  };
}

/** The complete trade: original build -> units given back -> points spent again by the greedy search. */
function shapeTrade(r, primaryField, objective, limitMs, t0, requested) {
  const s = r.search || {};
  const original = r.original || {};
  const removed = list(r.removed).map(briefRow);
  const removedIds = new Set(removed.map((n) => n.id));
  let prev = s.before || {};
  const steps = list(s.steps).map((st, i) => {
    const damage = C.change(primaryField, prev, st.after);
    const defense = C.defenseChange(prev, st.after);
    const row = { step: i + 1, target: briefRow(st.target), path: list(st.path).map(briefRow), cost: st.cost, damage, defense, max_hit: C.maxHitChange(prev, st.after) };
    prev = st.after;
    return row;
  });
  const added = steps.flatMap((st) => st.path);
  const addedIds = new Set(added.map((n) => n.id));
  // A node the search took again is not part of the trade.
  const netRemoved = removed.filter((n) => !addedIds.has(n.id));
  const netAdded = added.filter((n) => !removedIds.has(n.id));
  const total = A.loss(primaryField, original, s.after || {});
  const afterRefund = A.loss(primaryField, original, s.before || {});
  const score = C.objectiveScore(objective, total.damage.pct, total.defense.pct);
  const spent = s.points_spent ?? 0;
  const freed = r.points_freed ?? 0;
  // Damage and defense each say their own direction: a trade that raises one and lowers the other is MIXED, whatever
  // the objective's score says.
  const up = [total.damage.pct, total.defense.pct].some((v) => v !== null && v > 0.005);
  const down = [total.damage.pct, total.defense.pct].some((v) => v !== null && v < -0.005);
  let verdict = 'NEUTRAL';
  if (!netAdded.length && !netRemoved.length) verdict = 'SAME_TREE';
  else if (up && down) verdict = 'MIXED';
  else if (up) verdict = 'BETTER';
  else if (down) verdict = 'WORSE';
  return {
    requested,
    refunded: { nodes: removed, points: freed, ...(list(r.skipped).length ? { skipped: r.skipped } : {}) },
    after_refund: afterRefund,
    reinvested: { points_spent: spent, points_left: Math.max(0, freed - spent), steps, stop_reason: s.stop_reason || null },
    net: { removed: netRemoved, added: netAdded },
    // Original build against the final one: the whole trade, measured with the full calculation.
    total: { ...total, score_pct: C.round(score, 2), resists: A.resistChanges(original, s.after || {}), changes: A.changes(original, s.after || {}), problems: A.problems(original, s.after || {}) },
    verdict,
    search: C.searchReport({
      method: 'the chosen units are deallocated for real, then the greedy search of suggest_passives spends the points they give back (best measured gain per point at each step); the total compares the original build with the final one',
      evaluated: s.evaluated ?? 0,
      considered: s.considered ?? null,
      truncated: !!s.truncated,
      stopReason: s.stop_reason || null,
      timeMs: Date.now() - t0,
      timeLimitMs: limitMs,
      extra: { full_measurements: s.verified ?? null, candidates_capped: !!s.candidates_capped, greedy_note: 'Greedy: the search can miss a better combination; a trade that is not better here is not proof that none exists.' },
    }),
  };
}

async function auditPassives(ctx, args = {}) {
  const engine = C.engineOf(ctx);
  const objective = C.OBJECTIVES.includes(args.objective) ? args.objective : 'balanced';
  const snap = await engine.snapshot(args.build, { revision: args.revision });
  const primary = C.damageMetric(engine, snap);
  const limitMs = C.timeLimitMs(args.time_limit_s, { def: DEFAULTS.timeLimitS });
  const fields = A.fieldsFor(primary.field);
  const where = { build: args.build, revision: args.revision };
  const refund = [...new Set(list(args.refund).map(Number).filter(Number.isFinite))];
  const reinvest = Math.max(0, Math.floor(Number(args.reinvest) || 0));
  if (refund.length > DEFAULTS.maxRefund) throw new CopilotError(CODES.INVALID_ARGS, `refund takes at most ${DEFAULTS.maxRefund} units.`, { max: DEFAULTS.maxRefund });

  const swap = async (ids, requested) => {
    const t0 = Date.now();
    const out = await engine.lua(
      'passive_swap',
      {
        remove: ids,
        search: {
          objective,
          metric: primary.field,
          max_candidates: DEFAULTS.swap.maxCandidates,
          small_reach: DEFAULTS.swap.smallReach,
          alternatives: DEFAULTS.swap.verifyTop,
          verify_top: DEFAULTS.swap.verifyTop,
          include_keystones: false,
          max_tradeoff: DEFAULTS.swap.maxTradeoffPct / 100,
          attribute: args.attribute,
          time_limit_ms: limitMs,
          fields,
        },
      },
      where,
    );
    return shapeTrade(out.result || {}, primary.field, objective, limitMs, t0, requested);
  };

  // Straight to the trade: the units come from an earlier answer.
  if (refund.length) {
    const trade = await swap(refund, { refund });
    if (!trade.refunded.nodes.length) throw new CopilotError(CODES.INVALID_ARGS, 'None of the refund ids is an allocated passive that can be given back (ascendancy and quest reward nodes cannot).', { refund, skipped: trade.refunded.skipped || [] });
    const before = C.num(trade.total.damage, 'before');
    return C.envelope(
      snap,
      { objective, damage_metric: { field: primary.field, before, confidence: primary.confidence }, trade, not_covered: NOT_COVERED },
      trade.reinvested.points_left > 0 ? [`POINTS_LEFT: ${trade.reinvested.points_left} of ${trade.refunded.points} point(s) given back were not spent again (${trade.reinvested.stop_reason || 'search ended'}); the total compares the original build with a tree that has fewer points.`] : [],
    );
  }

  const t0 = Date.now();
  const out = (await engine.lua('passive_audit', { metric: primary.field, objective, fields, time_limit_ms: limitMs, max_units: args.max_units ?? DEFAULTS.maxUnits }, where)).result || {};
  // The audit's own time: the trade below has its own search report.
  const auditMs = Date.now() - t0;
  if (out.restored === false) throw new CopilotError(CODES.ENGINE_ERROR, 'PoB2 did not come back to the same numbers after the passives were put back; the measurement was discarded.', { engine_code: 'RESTORE_FAILED', stop_reason: out.stop_reason || null });
  const before = out.before || {};
  const calcSet = out.weapon_set ?? null;
  const all = list(out.units).map((u) => shapeUnit(u, before, primary.field, objective));

  // Weakest first: the smallest loss of the objective per point given back.
  const ranked = all.filter((u) => u.group === 'ranked').sort((a, b) => (a.loss_per_point.score_pct ?? 0) - (b.loss_per_point.score_pct ?? 0) || a.points_refunded - b.points_refunded || a.id - b.id);
  ranked.forEach((u, i) => {
    u.rank = i + 1;
  });
  const ofGroup = (g) => all.filter((u) => u.group === g);
  const top = Math.max(1, Math.floor(Number(args.top) || DEFAULTS.top));
  const counts = out.counts || {};
  const inUnits = counts.nodes_in_units ?? all.reduce((n, u) => n + u.points_refunded, 0);

  const warnings = [];
  const cut = all.filter((u) => u.group === 'not_measured' && (u.reason === 'TIME_LIMIT' || u.reason === 'UNIT_LIMIT')).length;
  if (out.truncated) warnings.push(`PARTIAL_RESULT: ${cut} of ${all.length} unit(s) were not measured (${out.stop_reason || 'limit'}); the fast estimate put the weakest first, so the strongest ones were left out. Raise time_limit_s to measure them.`);
  if (ofGroup('utility').length) warnings.push(`UTILITY_NOT_MEASURED: PoB2 shows no damage, defense or max hit change for ${ofGroup('utility').length} unit(s) in this configuration; say they are not measured by PoB2 (utility or a condition that is off), never that they are useless.`);
  if (all.some((u) => u.problems?.some((p) => p.understated))) warnings.push('LOSS_UNDERSTATED: without some units an attribute or Spirit requirement is no longer met; PoB2 keeps everything working, so those rows lose more in the game than shown.');

  let trade = null;
  if (reinvest > 0) {
    const ids = ranked.slice(0, Math.min(reinvest, DEFAULTS.maxRefund)).map((u) => u.id);
    if (ids.length) {
      trade = await swap(ids, { reinvest, units: ids });
      if (trade.reinvested.points_left > 0) warnings.push(`POINTS_LEFT: ${trade.reinvested.points_left} of ${trade.refunded.points} point(s) given back were not spent again (${trade.reinvested.stop_reason || 'search ended'}); the trade total compares the original build with a tree that has fewer points.`);
    } else {
      warnings.push('NO_UNIT_TO_TRADE: no ranked unit to give back (only utility, keystone, jewel socket or weapon-set units were found).');
    }
  }

  return C.envelope(
    snap,
    {
      objective,
      damage_metric: { field: primary.field, before: C.round(C.num(before, primary.field), 1), confidence: primary.confidence },
      defense_metric: (() => {
        const d = C.defenseValue(before);
        return { field: d.field, before: C.round(d.value, 0) };
      })(),
      points: {
        used: counts.points_used ?? null,
        ascendancy_used: counts.ascendancy_points_used ?? null,
        regular_nodes: counts.regular_nodes ?? null,
        in_units: inUnits,
        // Allocated passives other passives hang on: not refundable alone, so not measured.
        connecting: counts.regular_nodes != null ? Math.max(0, counts.regular_nodes - inUnits) : null,
        ascendancy_nodes: counts.ascendancy_nodes ?? 0,
        quest_nodes: counts.quest_nodes ?? 0,
        keystones: counts.keystones ?? 0,
        jewel_sockets: counts.jewel_sockets ?? 0,
        weapon_set_nodes: counts.weapon_set_nodes ?? 0,
      },
      weapon_set: { calculated: calcSet },
      units: ranked.slice(0, top),
      units_omitted: Math.max(0, ranked.length - top),
      utility: ofGroup('utility'),
      keystones: ofGroup('keystone'),
      jewel_sockets: ofGroup('jewel_socket'),
      weapon_set_units: ofGroup('weapon_set'),
      not_measured: ofGroup('not_measured'),
      ...(trade ? { trade } : {}),
      not_covered: NOT_COVERED,
      search: C.searchReport({
        method: 'every unit that can be given back now (a tip, or a notable with the small passives that lead only to it) is deallocated alone, measured with the full PoB2 calculation and allocated again; a fast estimate only orders the work, weakest first',
        evaluated: out.units_measured ?? 0,
        considered: out.units_found ?? all.length,
        truncated: !!out.truncated,
        stopReason: out.stop_reason || null,
        timeMs: auditMs,
        timeLimitMs: limitMs,
        extra: { engine_time_ms: Math.round(out.time_ms || 0), restored: out.restored !== false, numbers: 'every loss is a full PoB2 measurement of the build without that one unit; no estimate is shown' },
      }),
    },
    warnings,
  );
}

module.exports = { auditPassives, DEFAULTS, NOT_COVERED };
