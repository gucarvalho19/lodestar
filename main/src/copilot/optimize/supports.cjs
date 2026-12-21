'use strict';
/**
 * optimize_supports: support gems for one skill group, tried one at a time (and in small pairs of the best singles)
 * by the PoB2 engine (copilot_bridge.lua support_search). Compatibility is PoB's own rule; the saved build is not
 * changed. The catalog (knowledge service) only adds names in Portuguese and gem tiers when it is there.
 */
const C = require('./common.cjs');
const { CopilotError, CODES } = require('../errors.cjs');
const skillGroups = require('../engine/skill-groups.cjs');

const DEFAULTS = { maxCandidates: 300, maxSupports: 5, top: 10, timeLimitS: 20 };

function enrich(knowledge, name) {
  if (!knowledge) return null;
  try {
    const g = knowledge.getSkillGem(name, { includeSupports: false });
    return { ...(g.name_pt ? { name_pt: g.name_pt } : {}), ...(g.tier != null ? { tier: g.tier } : {}), ...(g.tags ? { tags: g.tags } : {}) };
  } catch {
    return null;
  }
}

function shapeCandidate(row, base, metric, objective) {
  const damage = C.change(metric, base, row.after);
  const defense = C.defenseChange(base, row.after);
  const out = {
    name: row.name,
    ...(Array.isArray(row.names) ? { names: row.names } : {}),
    mode: row.mode,
    ...(row.replaces && (!Array.isArray(row.replaces) || row.replaces.length) ? { replaces: row.replaces } : {}),
    ...(row.level != null ? { gem_level: row.level } : {}),
    ...(row.family ? { family: row.family } : {}),
    score_pct: C.objectiveScore(objective, damage.pct, defense.pct),
    damage,
    defense,
    side_effects: C.sideEffects(base, row.after),
    warnings: C.requirementWarnings(row.after, '', base),
  };
  if (row.lineage) {
    out.lineage = true;
    out.warnings.push('LINEAGE_SUPPORT: a Lineage support gem (rare drop, usually expensive).');
  }
  if (Array.isArray(row.used_elsewhere) && row.used_elsewhere.length) {
    out.used_elsewhere = row.used_elsewhere;
    out.warnings.push(`ALSO_USED_IN: ${row.used_elsewhere.join(', ')} (Path of Exile 2 may not let the same support gem be used by two skills)`);
  }
  return out;
}

async function optimizeSupports(ctx, args = {}) {
  const engine = C.engineOf(ctx);
  const knowledge = C.knowledgeOf(ctx);
  const objective = C.OBJECTIVES.includes(args.objective) ? args.objective : 'damage';
  const snap = await engine.snapshot(args.build, { revision: args.revision });
  // The group is a number from list_skills; a file:N group (not calculated by PoB2) is refused, never searched elsewhere.
  const refused = args.group === undefined ? null : skillGroups.refusal(args.group, snap.skill_groups);
  if (refused) throw new CopilotError(CODES.INVALID_ARGS, refused.message, { reason: refused.reason, group: refused.group, ...(refused.not_loaded ? { not_loaded: refused.not_loaded } : {}), ...(refused.use ? { use: refused.use } : {}) });
  const primary = C.damageMetric(engine, snap);
  const limitMs = C.timeLimitMs(args.time_limit_s, { def: DEFAULTS.timeLimitS });
  const fields = [...new Set([primary.field, ...C.SIDE_FIELDS])];
  const t0 = Date.now();
  const out = await engine.lua(
    'support_search',
    {
      group: args.group,
      metric: primary.field,
      objective,
      max_candidates: args.max_candidates ?? DEFAULTS.maxCandidates,
      max_supports: args.max_supports ?? DEFAULTS.maxSupports,
      combo: args.combos !== false,
      time_limit_ms: limitMs,
      fields,
    },
    { build: args.build, revision: args.revision },
  );
  const r = out.result;
  const base = r.base || {};

  // One row per support family (the best tier), so "Rapid Attacks I/II/III" do not fill the list.
  const byFamily = new Map();
  const shaped = (r.results || []).map((row) => shapeCandidate(row, base, primary.field, objective));
  shaped.sort((a, b) => (b.score_pct ?? -Infinity) - (a.score_pct ?? -Infinity));
  for (const row of shaped) {
    const key = row.family || row.name;
    const seen = byFamily.get(key);
    if (!seen) byFamily.set(key, { ...row, other_tiers_evaluated: 0 });
    else seen.other_tiers_evaluated += 1;
  }
  const top = Math.max(1, Math.min(30, Number(args.top) || DEFAULTS.top));
  const ranking = [...byFamily.values()].slice(0, top).map((row, i) => {
    const extra = enrich(knowledge, row.name);
    return { rank: i + 1, ...row, ...(extra ? { catalog: extra } : {}) };
  });
  const combos = (r.combos || [])
    .map((row) => shapeCandidate({ ...row, name: row.names.join(' + ') }, base, primary.field, objective))
    .sort((a, b) => (b.score_pct ?? -Infinity) - (a.score_pct ?? -Infinity))
    .slice(0, 3);

  const current = (r.current || []).map((c) => {
    const lost = C.change(primary.field, c.without, base);
    return {
      gem_index: c.index,
      name: c.name,
      level: c.level,
      quality: c.quality,
      ...(c.family ? { family: c.family } : {}),
      // What the support adds now: damage with it vs. with it disabled (same calculator).
      adds_damage_pct: lost.pct,
      adds_defense_pct: C.defenseChange(c.without, base).pct,
    };
  });

  const warnings = [];
  const best = ranking[0];
  if (!best || (best.score_pct ?? 0) <= 0) warnings.push('NO_IMPROVEMENT_FOUND: none of the evaluated supports beats the current setup for this objective.');
  if (r.mode === 'replace') warnings.push(`FULL_GROUP: the group already has ${r.group.support_count} supports (max_supports ${r.max_supports}); each candidate replaces the weakest one (${current[0]?.name || '?'}).`);
  if (!r.group.is_main) warnings.push('NOT_MAIN_SKILL: measured with this group as the main skill; the build\'s headline numbers use another group.');
  const skippedFamily = (r.skipped || []).filter((s) => s.reason === 'SAME_FAMILY').length;
  const failed = (r.skipped || []).filter((s) => s.reason === 'CALC_FAILED');

  return C.envelope(
    snap,
    {
      group: r.group,
      objective,
      damage_metric: { field: primary.field, before: C.round(C.num(base, primary.field), 1), confidence: primary.confidence },
      mode: r.mode,
      mode_note:
        r.mode === 'add'
          ? `Each candidate is added to the group (it has ${r.group.support_count} of max_supports ${r.max_supports}).`
          : 'Each candidate replaces the support that adds the least today.',
      current_supports: current,
      ranking,
      combos,
      search: C.searchReport({
        method: 'one-at-a-time, then pairs among the 5 best singles (PoB calculator, gem compatibility by PoB)',
        evaluated: r.evaluated + (r.pairs_evaluated || 0),
        considered: r.compatible_total,
        truncated: r.truncated,
        timeMs: r.time_ms ?? Date.now() - t0,
        timeLimitMs: limitMs,
        extra: {
          singles_evaluated: r.evaluated,
          pairs_evaluated: r.pairs_evaluated || 0,
          max_candidates: args.max_candidates ?? DEFAULTS.maxCandidates,
          max_supports: r.max_supports,
          skipped_same_family: skippedFamily,
          ...(failed.length ? { calc_failed: failed.map((f) => f.name) } : {}),
          gem_levels: 'PoB default gem level setting of the build (usually the natural max level).',
          catalog: knowledge ? 'knowledge service (names in Portuguese, tiers)' : 'unavailable: results come only from PoB2 data',
        },
      }),
    },
    warnings,
  );
}

module.exports = { optimizeSupports, DEFAULTS };
