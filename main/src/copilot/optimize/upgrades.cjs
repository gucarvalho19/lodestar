'use strict';
/**
 * rank_upgrade_candidates: simulate a list of items (game text) on a build, one by one with the same simulation
 * config, and rank them by gain, by gain per unit of currency (prices converted by the market service when it is
 * there) and by the Pareto frontier damage x defense x cost. The saved build is not changed.
 */
const C = require('./common.cjs');

const DEFAULTS = { timeLimitS: 90, maxItems: 20 };
// Smallest damage or defense gain (%) that counts as an improvement for the Pareto front.
const MIN_GAIN_PCT = 0.5;

// Same-currency check without the market service (the market resolves anything else).
const CURRENCY_ALIASES = {
  'divine orb': ['div', 'divine', 'divines', 'divine orb', 'divine orbs', 'orbe divino', 'divino'],
  'exalted orb': ['ex', 'exa', 'exalt', 'exalted', 'exalts', 'exalted orb', 'exalted orbs', 'orbe exaltado', 'exaltado'],
  'chaos orb': ['c', 'chaos', 'chaos orb', 'chaos orbs', 'orbe do caos', 'caos'],
};
function canonicalCurrency(name) {
  const n = String(name || '').trim().toLowerCase();
  for (const [canon, list] of Object.entries(CURRENCY_ALIASES)) if (list.includes(n)) return canon;
  return n;
}

const itemName = (name, base) => {
  const n = String(name || '').split(',')[0].trim();
  return n && n !== '?' && n !== base ? n : null;
};

async function toTarget(market, amount, from, to, league, cache) {
  if (canonicalCurrency(from) === canonicalCurrency(to)) return { amount, rate: 1, converted: false };
  if (!market) return { amount: null, error: 'MARKET_UNAVAILABLE' };
  const key = `${canonicalCurrency(from)}->${canonicalCurrency(to)}`;
  try {
    if (!cache.has(key)) cache.set(key, await market.convert({ amount: 1, from, to, league }));
    const conv = cache.get(key);
    return { amount: C.round(amount * conv.rate, 4), rate: conv.rate, converted: true, source: conv.source, as_of: conv.as_of, confidence: conv.confidence, ...(conv.stale ? { stale: true } : {}) };
  } catch (err) {
    return { amount: null, error: err?.code || 'CONVERSION_FAILED', message: String(err?.message || err) };
  }
}

/** Items not dominated by another one (more or equal damage and defense, less or equal cost, one of them strictly). */
// The slot verdict is the price check's own judgment (simulate_item); score_pct follows this tool's objective.
function verdictDisagrees(verdict, score) {
  const v = String(verdict || '');
  if ((/DOWNGRADE/.test(v) && score > 0) || (/UPGRADE/.test(v) && score < 0)) {
    return [`VERDICT_DIFFERS: the slot verdict (${v}) weighs the trade-off differently from objective score ${score}%; compare damage and defense.`];
  }
  return [];
}

function paretoFront(rows, { withCost }) {
  const dom = (a, b) => {
    const ge = a.dmg >= b.dmg && a.def >= b.def && (!withCost || a.cost <= b.cost);
    const gt = a.dmg > b.dmg || a.def > b.def || (withCost && a.cost < b.cost);
    return ge && gt;
  };
  return rows.filter((r) => !rows.some((o) => o !== r && dom(o, r)));
}

async function rankUpgradeCandidates(ctx, args = {}) {
  const engine = C.engineOf(ctx);
  const market = C.marketOf(ctx);
  const objective = C.OBJECTIVES.includes(args.objective) ? args.objective : 'balanced';
  const items = Array.isArray(args.items) ? args.items.slice(0, DEFAULTS.maxItems) : [];
  const limitMs = C.timeLimitMs(args.time_limit_s, { def: DEFAULTS.timeLimitS, max: 200 });
  const snap = await engine.snapshot(args.build, { revision: args.revision });
  const primary = C.damageMetric(engine, snap);
  const target = args.currency || args.budget?.currency || items.find((i) => i.price)?.price?.currency || null;
  const cache = new Map();
  const t0 = Date.now();
  const rows = [];
  let truncated = false;

  let budgetInTarget = null;
  const warnings = [];
  if (args.budget && target) {
    const b = await toTarget(market, Number(args.budget.amount), args.budget.currency, target, args.league, cache);
    budgetInTarget = b.amount;
    if (b.amount === null) warnings.push(`BUDGET_NOT_CONVERTED: ${b.error}${b.message ? ` (${b.message})` : ''}`);
  }

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const label = it.label || `item ${i + 1}`;
    if (Date.now() - t0 > limitMs) {
      truncated = true;
      rows.push({ index: i + 1, label, error: { code: 'TIME_LIMIT', message: 'not simulated: time limit reached' } });
      continue;
    }
    let res;
    try {
      res = await engine.simulateItem({ itemText: it.text, slot: it.slot, ref: args.build, revision: args.revision });
    } catch (err) {
      rows.push({ index: i + 1, label, error: { code: err?.code || 'ERROR', message: String(err?.message || err) } });
      continue;
    }
    const { parsed, evaluation } = res;
    const before = evaluation.baseline?.metrics || snap.raw;
    const slots = [];
    for (const s of evaluation.slots || []) {
      if (s.error || !s.candidate) continue;
      const after = s.candidate.metrics || {};
      const judged = engine.helpers.judgeSlot({ buildInfo: snap.info, baselineRaw: before, candidateRaw: after, item: parsed.item || {} });
      const damage = C.change(primary.field, before, after);
      const defense = C.defenseChange(before, after);
      slots.push({ slot: s.slot, s, after, judged, damage, defense, score: C.objectiveScore(objective, damage.pct, defense.pct) });
    }
    if (!slots.length) {
      rows.push({ index: i + 1, label, error: { code: 'NOT_EVALUATED', message: 'PoB2 could not evaluate any slot for this item' } });
      continue;
    }
    slots.sort((a, b) => (a.judged.verdict === 'NOT_VIABLE') - (b.judged.verdict === 'NOT_VIABLE') || (b.score ?? -Infinity) - (a.score ?? -Infinity));
    const best = slots[0];
    const item = parsed.item || {};
    const row = {
      index: i + 1,
      label,
      item: { name: itemName(item.name, item.base_name), base: item.base_name || null, rarity: item.rarity || null },
      best_slot: best.slot,
      replaces: best.s.slot_item?.equipped ? { name: itemName(best.s.slot_item.name, best.s.slot_item.base_name), base: best.s.slot_item.base_name || null } : null,
      verdict: best.judged.verdict,
      score_pct: best.score,
      damage: best.damage,
      defense: best.defense,
      side_effects: C.sideEffects(before, best.after),
      warnings: [...(res.warnings || []), ...C.requirementWarnings(best.after, '', before), ...verdictDisagrees(best.judged.verdict, best.score)],
      ...(slots.length > 1 ? { other_slots: slots.slice(1).map((x) => ({ slot: x.slot, verdict: x.judged.verdict, score_pct: x.score })) } : {}),
    };
    if (it.price && Number.isFinite(Number(it.price.amount))) {
      const amount = Number(it.price.amount);
      const conv = target ? await toTarget(market, amount, it.price.currency, target, args.league, cache) : { amount: null, error: 'NO_TARGET_CURRENCY' };
      row.price = { amount, currency: it.price.currency, in_target: conv.amount, ...(conv.converted ? { conversion: { rate: conv.rate, source: conv.source, as_of: conv.as_of, confidence: conv.confidence, ...(conv.stale ? { stale: true } : {}) } } : {}), ...(conv.error ? { conversion_error: conv.error } : {}) };
      if (conv.amount !== null) {
        row.gain_per_unit = conv.amount > 0 ? C.round(best.score / conv.amount, 4) : null;
        if (budgetInTarget !== null) row.within_budget = conv.amount <= budgetInTarget;
      }
    }
    rows.push(row);
  }

  const ok = rows.filter((r) => !r.error);
  // Items failing a hard requirement (NOT_VIABLE) go last; the rest by objective score.
  const notViable = (r) => (r.verdict === 'NOT_VIABLE' ? 1 : 0);
  const ranking = [...ok].sort((a, b) => notViable(a) - notViable(b) || (b.score_pct ?? -Infinity) - (a.score_pct ?? -Infinity));
  const priced = ok.filter((r) => r.price?.in_target != null);
  const perUnit = priced.filter((r) => r.gain_per_unit != null && r.score_pct > 0).sort((a, b) => b.gain_per_unit - a.gain_per_unit);
  // Keeping the current gear is a free point at (0, 0): an item that improves neither axis by more than noise, or
  // fails a hard requirement, is never a reasonable choice.
  const points = ok
    .filter((r) => r.verdict !== 'NOT_VIABLE')
    .map((r) => ({ r, dmg: r.damage.pct ?? 0, def: r.defense.pct ?? 0, cost: r.price?.in_target ?? null }))
    .filter((p) => p.dmg >= MIN_GAIN_PCT || p.def >= MIN_GAIN_PCT);
  const withCost = points.filter((p) => p.cost !== null);
  const front = withCost.length >= 2 ? paretoFront(withCost, { withCost: true }) : paretoFront(points, { withCost: false });

  if (!market && items.some((i) => i.price && target && canonicalCurrency(i.price.currency) !== canonicalCurrency(target))) warnings.push('MARKET_UNAVAILABLE: prices in other currencies were not converted; gain per currency covers only prices already in the target currency.');
  if (ok.some((r) => r.verdict === 'NOT_VIABLE')) warnings.push('NOT_VIABLE_ITEMS: some items fail a hard requirement (attributes, main skill); they rank last.');

  return C.envelope(
    snap,
    {
      objective,
      damage_metric: { field: primary.field, before: C.round(C.num(snap.raw, primary.field), 1), confidence: primary.confidence },
      currency: target ? { target, budget: args.budget || null, budget_in_target: budgetInTarget } : null,
      ranking: ranking.map((r, i) => ({ rank: i + 1, ...r })),
      verdict_note: 'verdict is the price check judgment of the slot swap (same as simulate_item: damage, resistances and hard requirements with its own weights); score_pct and the ranking follow the objective (balanced = mean of damage % and EHP %).',
      best_gain_per_currency: perUnit.slice(0, 5).map((r) => ({ index: r.index, label: r.label, gain_per_unit: r.gain_per_unit, score_pct: r.score_pct, price_in_target: r.price.in_target })),
      pareto_front: {
        axes: withCost.length >= 2 ? ['damage %', 'defense %', `cost (${target})`] : ['damage %', 'defense %'],
        items: front.map((p) => ({ index: p.r.index, label: p.r.label, damage_pct: p.dmg, defense_pct: p.def, ...(p.cost !== null ? { cost: p.cost } : {}) })),
        note: front.length
          ? `Items that improve damage or defense by at least ${MIN_GAIN_PCT}% and that no other item beats on every axis at once: the reasonable choices; pick by what matters more.`
          : `No listed item improves damage or defense by at least ${MIN_GAIN_PCT}% over the current gear without failing a hard requirement.`,
      },
      failed: rows.filter((r) => r.error).map((r) => ({ index: r.index, label: r.label, ...r.error })),
      search: C.searchReport({
        method: 'every listed item simulated in every compatible slot (best slot kept), same simulation config',
        evaluated: ok.length,
        considered: items.length,
        truncated,
        timeMs: Date.now() - t0,
        timeLimitMs: limitMs,
        extra: {
          max_items: DEFAULTS.maxItems,
          ...(Array.isArray(args.items) && args.items.length > DEFAULTS.maxItems ? { items_dropped: args.items.length - DEFAULTS.maxItems } : {}),
          prices: market ? 'converted with the market service (aggregate rates)' : 'market service unavailable: no conversion',
        },
      }),
    },
    warnings,
  );
}

module.exports = { rankUpgradeCandidates, paretoFront, canonicalCurrency, DEFAULTS };
