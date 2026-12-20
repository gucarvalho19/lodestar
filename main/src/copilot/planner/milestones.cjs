'use strict';
/**
 * Progression by milestones: the target build as it would be at earlier levels, each one MEASURED by PoB2.
 *
 * For every milestone level the engine (copilot_bridge.lua milestone) takes the target build and: keeps only the
 * passives that level's points pay for, in a stated order; sets the character level; lowers every gem to the level the
 * character can use (and turns off the ones it cannot use yet); removes or swaps the gear as asked; turns off the
 * campaign quest rewards of areas not reached yet; then PoB2 calculates. Damage and defence of each row are PoB2's.
 *
 * What is NOT known is stated in `hypotheses`, never hidden: the order the passives are taken (a heuristic unless the
 * caller gives one), when ascendancy points arrive, the gear worn at that level (none unless given) and the enemy.
 * Unlike create_progression_plan (planner/progression.cjs), which lists what to take and when, this one measures.
 */
const C = require('../optimize/common.cjs');
const { CopilotError, CODES } = require('../errors.cjs');
const quest = require('../engine/quest-rewards.cjs');

const DEFAULT_LEVELS = [20, 40, 60, 80];
const MAX_MILESTONES = 8;
const GEAR_MODES = ['none', 'target', 'target_usable'];
// Rule of thumb, not PoB2 data: the character levels by which each pair of ascendancy points is usually earned.
const ASCENDANCY_BY_LEVEL = [
  [22, 2],
  [38, 4],
  [60, 6],
  [75, 8],
];

const clip = (s, n) => String(s ?? '').slice(0, n);

function ascendancyPointsAt(level) {
  let points = 0;
  for (const [lvl, n] of ASCENDANCY_BY_LEVEL) if (level >= lvl) points = n;
  return points;
}

/** PoB2's own progress rule (buildMode:EstimatePlayerProgress over build.acts), for the levels of the table. */
function progressAt(acts, level) {
  const list = Array.isArray(acts) && acts.length ? acts : [{ level: 1, quest_points: 0 }];
  let act = 1;
  while (act < list.length && level > list[act].level) act += 1;
  return { act: act < list.length ? act : null, endgame: act >= list.length, quest_points: list[act - 1].quest_points || 0 };
}

function milestoneList(args, targetLevel) {
  const src = Array.isArray(args.milestones) && args.milestones.length ? args.milestones : (Array.isArray(args.levels) && args.levels.length ? args.levels : DEFAULT_LEVELS).map((level) => ({ level }));
  const byLevel = new Map();
  for (const m of src) {
    const level = Math.round(Number(m?.level));
    if (!Number.isFinite(level) || level < 1 || level > 100) throw new CopilotError(CODES.INVALID_ARGS, `Milestone level '${m?.level}' is not a level between 1 and 100.`);
    if (level >= targetLevel) continue; // the target itself is always the last row
    byLevel.set(level, { ...m, level });
  }
  const list = [...byLevel.values()].sort((a, b) => a.level - b.level);
  if (list.length > MAX_MILESTONES) throw new CopilotError(CODES.INVALID_ARGS, `At most ${MAX_MILESTONES} milestones before the target level.`);
  return list;
}

/** The quest reward part of a milestone's engine call: which reward nodes and modifier lines leave at this level. */
function questParams(timeline, level) {
  if (!timeline) return {};
  const off = quest.rewardsAbove(timeline, level);
  return { quest_nodes_off: off.node_ids, quest_lines_off: off.lines, quest_lines_rewards: off.count - off.node_ids.length };
}

function questHypothesis(args, timeline) {
  if (args.quest_rewards === false) return 'Campaign quest rewards were left as the target build has them.';
  if (!timeline) return 'Campaign quest rewards (PoB2 Configuration) of areas above the milestone level are turned off.';
  const unknown = quest.rewardsAbove(timeline, 0).unknown;
  const where = timeline.block.length ? `the lines of the "${quest.BLOCK_TITLE}" modifier group` : 'the quest reward nodes of the tree';
  return (
    `Campaign quest rewards of areas above the milestone level are taken off (${where}). This PoB2 has them as tree nodes with no act on them: the area level of each quest is the one PoB2 0.26.0 listed (Data/QuestRewards.lua), matched by the reward's modifier lines.` +
    (unknown.length ? ` No quest is known for ${unknown.join(', ')}: kept at every milestone.` : '')
  );
}

async function simulateProgression(ctx, args = {}) {
  const engine = C.engineOf(ctx);
  const lab = ctx?.services?.lab;
  const m = engine.helpers.metrics;
  const where = { build: args.build, revision: args.revision };
  const target = await engine.snapshot(args.build, { revision: args.revision });
  where.build = target.build.id;
  where.revision = target.revision.id;
  const primary = C.damageMetric(engine, target);
  const targetLevel = m.num(target.raw, 'CharacterLevel') || target.build.level || 100;
  const milestones = milestoneList(args, targetLevel);
  const gearDefault = GEAR_MODES.includes(args.gear) ? args.gear : 'none';
  const enemyMode = args.enemy === 'current' ? 'current' : 'campaign';
  const warnings = [...(target.build_warnings || [])];

  // The order the passives are taken: the caller's nodes first (each with its path), the rest by the plan heuristic.
  let priority = [];
  const unresolved = [];
  if (Array.isArray(args.passive_order) && args.passive_order.length) {
    const queries = args.passive_order.map((q) => (typeof q === 'number' ? q : String(q)));
    const found = (await engine.lua('find_nodes', { queries }, where)).result.results || [];
    for (const r of found) {
      const hit = (r.matches || []).find((n) => n.allocated);
      if (hit) priority.push(hit.id);
      else unresolved.push({ query: r.query, reason: (r.matches || []).length ? 'NOT_IN_TARGET_TREE' : 'NODE_NOT_FOUND' });
    }
    priority = [...new Set(priority)];
  }
  const limitMs = C.timeLimitMs(args.time_limit_s, { def: 30, max: 120 });
  const plan = (await engine.lua('plan_data', { levels: [], objective: C.OBJECTIVES.includes(args.objective) ? args.objective : 'balanced', metric: primary.field, time_limit_ms: limitMs, fields: [primary.field], priority }, where)).result;
  const order = (plan.sequence || []).map((n) => n.id);
  const acts = (await engine.lua('progress_table', {}, where)).result;
  if (unresolved.length) warnings.push(`PASSIVE_ORDER_UNRESOLVED: ${unresolved.map((u) => `'${u.query}' (${u.reason})`).join(', ')}; the heuristic order placed them.`);
  if (plan.importance_truncated) warnings.push('IMPORTANCE_PARTIAL: the time limit stopped the worth estimate of some notables; they are ordered by distance only.');
  if ((plan.unreachable || []).length) warnings.push(`UNREACHABLE_NODES: ${plan.unreachable.length} allocated nodes are not connected to the class start inside the target tree; no milestone keeps them.`);

  const global = engine.getSimulationConfig();
  const presetLevel = Number.isFinite(global.enemy_level) ? global.enemy_level : engine.helpers.CONTEXT_ASSUMPTIONS[global.context === 'BOSS' ? 'BOSS' : 'MAP']?.enemyLevel || null;
  const head = (info, raw) => (lab ? lab.headline(info, raw) : { primary_dps: { field: primary.field, value: m.num(raw, primary.field) }, ehp: m.num(raw, 'TotalEHP'), life: m.num(raw, 'Life') });
  // PoB2 0.27.0 and newer: the quest rewards are tree nodes (or this app's modifier group) with no act on them; the
  // area level of each comes from quest-rewards.cjs, and each milestone takes off the ones of later quests.
  let timeline = null;
  if (args.quest_rewards !== false && typeof engine.questTimeline === 'function') {
    try {
      timeline = engine.questTimeline(where);
    } catch {
      timeline = null;
    }
  }
  const rows = [];
  for (const ms of milestones) {
    const at = progressAt(acts.acts, ms.level);
    // In the campaign: the campaign enemy of that level. After it: the current simulation config, with the enemy no
    // higher than the character (a level 70 character is not measured against a level 82 map).
    let simulation;
    let enemy;
    if (enemyMode === 'current') {
      simulation = undefined;
      enemy = { rule: 'current_config' };
    } else if (!at.endgame) {
      simulation = { campaign_level: ms.level };
      enemy = { rule: 'campaign', act: at.act };
    } else {
      const cap = presetLevel && ms.level < presetLevel ? ms.level : null;
      simulation = cap ? { enemy_level: cap } : undefined;
      enemy = { rule: 'current_config', ...(cap ? { enemy_level_capped_to: cap } : {}) };
    }
    let items = [];
    const itemProblems = [];
    if (Array.isArray(ms.items) && ms.items.length) {
      if (!lab) throw new CopilotError(CODES.UNAVAILABLE, 'Milestone items need the Build Lab.');
      const resolved = await lab.toOps(ms.items.map((it) => ({ type: 'equip_item', item_text: it.item_text, ...(it.slot ? { slot: it.slot } : {}) })), where);
      items = resolved.ops.map((op) => ({ slot: op.slot, item_raw: op.item_raw }));
      for (const u of resolved.unresolved) itemProblems.push(`ITEM_UNRESOLVED: item #${u.index} (${u.reason})`);
    }
    const gear = GEAR_MODES.includes(ms.gear) ? ms.gear : gearDefault;
    const ascPoints = Number.isFinite(ms.ascendancy_points) ? Math.max(0, Math.trunc(ms.ascendancy_points)) : ascendancyPointsAt(ms.level);
    const row = { level: ms.level, phase: at.endgame ? 'endgame' : 'campaign', ...(at.act ? { act: at.act } : {}), enemy };
    rows.push(row);
    try {
      const out = await engine.lua(
        'milestone',
        { level: ms.level, order, ...(Number.isFinite(ms.passive_points) ? { passive_points: Math.trunc(ms.passive_points) } : {}), ascendancy_points: ascPoints, gear, items, quests: args.quest_rewards !== false, ...questParams(timeline, ms.level) },
        { ...where, simulation },
      );
      const r = out.result;
      const unusable = (r.gems || []).filter((g) => g.usable === false);
      const lowered = (r.gems || []).filter((g) => g.usable !== false && g.level !== g.target_level);
      Object.assign(row, {
        status: 'simulated',
        enemy: { ...enemy, level: r.enemy_level ?? null, ...(out.scenario?.campaign ? { resistance_penalty: out.scenario.campaign.resistance_penalty } : {}) },
        metrics: head(r.build, r.metrics),
        passives: { points: r.passives.kept, budget: r.passives.budget, basis: r.passives.budget_basis, level_points: r.passives.level_points, quest_points: r.passives.quest_points, of_target: r.passives.target },
        ascendancy: { points: r.ascendancy.kept, of_target: r.ascendancy.target, basis: Number.isFinite(ms.ascendancy_points) ? 'given' : 'heuristic' },
        gems: {
          usable: (r.gems || []).length - unusable.length,
          not_usable_yet: unusable.map((g) => g.name),
          lowered: lowered.slice(0, 12).map((g) => ({ name: g.name, level: g.level, target_level: g.target_level })),
          main_skill_usable: r.main_skill_usable !== false,
        },
        gear: {
          mode: gear,
          equipped: (r.gear?.kept || []).length + (r.gear?.added || []).filter((x) => x.status === 'applied').length,
          kept_from_target: (r.gear?.kept || []).map((x) => ({ slot: x.slot, name: clip(x.name, 80), ...(x.above_level ? { above_level: true, required_level: x.required_level } : {}) })),
          added: (r.gear?.added || []).map((x) => ({ slot: x.slot, status: x.status, ...(x.reason ? { reason: x.reason } : {}), ...(x.detail?.item ? { item: clip(x.detail.item, 80) } : {}) })),
        },
        quest_rewards_off: r.quests_off || 0,
        problems: [...C.requirementWarnings(r.metrics), ...itemProblems],
      });
      if (r.main_skill_usable === false) row.problems.push('MAIN_SKILL_NOT_USABLE: the main skill gem asks for a higher level; its damage at this milestone is not the build\'s.');
      const wornSlots = [...(r.gear?.kept || []), ...(r.gear?.added || []).filter((x) => x.status === 'applied')].map((x) => String(x.slot || ''));
      row.gear.weapon = wornSlots.some((slot) => /^Weapon/.test(slot));
      if (!row.gear.weapon && !(row.metrics?.primary_dps?.value > 0)) {
        row.problems.push('NO_WEAPON: no weapon at this milestone and the main skill deals no damage without one, so damage was NOT measured here (0 is not the character\'s damage). Give the weapon of this level in milestones[].items.');
      }
      if ((r.hypothetical || []).length) row.hypothetical = r.hypothetical;
    } catch (err) {
      if (err?.code === CODES.POB_NOT_CONFIGURED) throw err;
      Object.assign(row, { status: 'failed', reasons: [`${err?.code || 'ENGINE_ERROR'}: ${clip(err?.message, 240)}`] });
    }
  }
  // The target itself, as every other tool measures it.
  rows.push({
    level: targetLevel,
    phase: 'target',
    status: 'simulated',
    enemy: { rule: 'current_config' },
    metrics: head(target.info, target.raw),
    passives: { points: plan.points_used ?? null, of_target: plan.points_used ?? null, basis: 'target' },
    ascendancy: { points: plan.ascendancy_points_used ?? null, of_target: plan.ascendancy_points_used ?? null, basis: 'target' },
    gear: { mode: 'target' },
    problems: C.requirementWarnings(target.raw),
  });

  const anyItems = milestones.some((x) => Array.isArray(x.items) && x.items.length);
  const gearModes = [...new Set(milestones.map((x) => (GEAR_MODES.includes(x.gear) ? x.gear : gearDefault)))];
  const hypotheses = [
    {
      topic: 'passive_order',
      basis: priority.length ? 'given + heuristic' : 'heuristic',
      text: priority.length
        ? `The nodes given in passive_order are taken first, in that order, each with its path; the rest follows the heuristic (best worth per point of path from the class start, measured by PoB2 on the finished build).`
        : 'The order the passives are taken is NOT known. Assumed: from the class start, the notable or keystone with the best worth per point of path first (worth measured by PoB2 on the finished build), then the rest nearest first. A real levelling order differs.',
    },
    { topic: 'passive_points', basis: 'pob2 rule', text: "Points at a level: level - 1 plus the quest passive points of the acts already finished, by the same rule PoB2 uses to estimate a character's progress (Data/QuestRewards.lua). A milestone can give its own passive_points." },
    { topic: 'ascendancy_points', basis: 'heuristic', text: `Ascendancy points come from trials, not levels. Assumed (rule of thumb, not PoB2 data): ${ASCENDANCY_BY_LEVEL.map(([l, n]) => `${n} by level ${l}`).join(', ')}; ascendancy nodes in path order from its start. A milestone can give its own ascendancy_points.` },
    { topic: 'gems', basis: 'pob2 data', text: 'Each gem is at the highest level the character can use, never above its level in the target build; a gem that needs a higher level is turned off. Support gems have no level requirement in PoB2 data: they are counted from level 1, though the game hands them out along the campaign.' },
    {
      topic: 'gear',
      basis: anyItems ? 'given' : gearModes.includes('none') ? 'none' : 'target build',
      text:
        (gearModes.includes('none') ? 'Milestones without items are measured WITHOUT EQUIPMENT (no weapon, armour, jewellery, flasks or jewels): their numbers are a floor, not what the character would have. ' : '') +
        (gearModes.includes('target') ? "Milestones with gear 'target' wear the finished build's items, even the ones that level cannot equip. " : '') +
        (gearModes.includes('target_usable') ? "Milestones with gear 'target_usable' wear only the finished build's items whose level requirement is met. " : '') +
        (anyItems ? 'Items given for a milestone are equipped on top.' : 'Give item texts per milestone (items) to measure with the gear of that point.'),
    },
    {
      topic: 'enemy',
      basis: enemyMode === 'current' ? 'current config' : 'pob2 rule + heuristic',
      text:
        enemyMode === 'current'
          ? 'Every milestone is measured against the current simulation config.'
          : "In the campaign: not a boss, enemy level = character level, PoB2's default enemy resistances and the elemental resistance penalty PoB2 lists for the act that level falls in. After the campaign: the current simulation config, with the enemy level no higher than the character. The target row uses the current simulation config. Rows with different enemies are not directly comparable.",
    },
    { topic: 'quest_rewards', basis: 'pob2 data', text: questHypothesis(args, timeline) },
  ];
  return C.envelope(
    target,
    {
      target: { level: targetLevel, ...head(target.info, target.raw) },
      milestones: rows,
      damage_field: primary.field,
      hypotheses,
      not_covered: ['respecs on the way (the target tree is built forward)', 'flask, charm and jewel choices of each level (they go with the gear)', 'whether the build is comfortable to play at that point: PoB2 is a calculator'],
      summary: `${rows.filter((r) => r.status === 'simulated').length} of ${rows.length} milestones measured by PoB2 (levels ${rows.map((r) => r.level).join(', ')})`,
      next: 'Present the table with its hypotheses: say the passive order is assumed, say which rows have no equipment, and never compare rows with different enemies as if they were the same fight.',
      engine_time_ms: Math.round(plan.time_ms || 0),
    },
    warnings.filter((w, i, all) => all.indexOf(w) === i && !(target.build_warnings || []).includes(w)),
  );
}

module.exports = { simulateProgression, progressAt, ascendancyPointsAt, DEFAULT_LEVELS, MAX_MILESTONES, GEAR_MODES };
