'use strict';
/**
 * Progression plan from a finished (target) build: checkpoints by character level with the passives to take, the gems
 * usable at that level, their attribute needs and gear priorities. What comes from the PoB2 engine and what is a rule
 * of thumb is recorded in every plan (provenance) and in every checkpoint field.
 *
 * Engine (copilot_bridge.lua plan_data): the target tree, how much each notable/keystone is worth in the finished build
 * (removed one at a time, PoB calculator), gem levels usable at each checkpoint level and their attribute needs (PoB2
 * gem data and PoB's requirement formula).
 * Heuristic: the order of passives (best worth per point of path from the class start), points per level, checkpoint
 * levels, phases and gear priorities.
 */
const C = require('../optimize/common.cjs');
const { diagnoseSnapshot, MAIN_SLOTS } = require('../optimize/diagnose.cjs');
const { CopilotError, CODES } = require('../errors.cjs');
const { createPlanStore } = require('./plan-store.cjs');

const PLAN_VERSION = 1;
const DEFAULT_LEVELS = [12, 24, 36, 48, 60, 70, 80, 90];
const CAMPAIGN_END_LEVEL = 65; // rule of thumb: quest passive points are assumed to arrive by this level
const PHASES = [
  { until: 64, phase: 'campaign' },
  { until: 84, phase: 'early_maps' },
  { until: 100, phase: 'endgame' },
];

const PROVENANCE = {
  engine: [
    'the target passive tree (PoB2)',
    'worth of each notable/keystone in the finished build: damage and defense lost when only that node is removed (PoB calculator)',
    'gem level usable at each checkpoint level, capped at the level in the target build (PoB2 gem data)',
    'attribute needs of those gems (PoB2 requirement formula)',
    'target numbers and the target diagnosis',
  ],
  heuristic: [
    'order of passives: from the class start, the notable/keystone with the best worth per point of path first, with its path; the rest nearest first',
    'passive points per level: level - 1, plus bonus (quest) points spread linearly until level 65',
    'checkpoint levels and phases (campaign < 65, early maps 65-84, endgame 85+)',
    'gear priorities',
  ],
  not_covered: [
    'support gem availability: Path of Exile 2 gates supports by the uncut support gem you find; PoB2 data has no level requirement for them (catalog tier shown when available)',
    'ascendancy points: they come from ascendancy trials, not levels; the order is listed apart',
    'items needed during the campaign (only the target items are known)',
    'respecs: the plan assumes the target tree is built forward, without refunds',
    'weapon-set passives: listed where the order reaches them (weapon_set); their own points are not counted in passive_points',
  ],
};

function phaseOf(level) {
  return (PHASES.find((p) => level <= p.until) || PHASES[PHASES.length - 1]).phase;
}

function checkpointLevels(requested, targetLevel) {
  const target = Math.max(2, Math.min(100, Math.round(Number(targetLevel) || 100)));
  const src = Array.isArray(requested) && requested.length ? requested : DEFAULT_LEVELS;
  const levels = [...new Set(src.map((n) => Math.round(Number(n))).filter((n) => Number.isFinite(n) && n >= 2 && n < target))].sort((a, b) => a - b);
  levels.push(target);
  return levels;
}

function bonusAt(level, bonus) {
  if (!bonus) return 0;
  return Math.round(bonus * Math.min(1, Math.max(0, (level - 1) / (CAMPAIGN_END_LEVEL - 1))));
}

const attrOf = (choice) => {
  const s = String(choice || '').toLowerCase();
  if (s.includes('strength')) return 'str';
  if (s.includes('dexterity')) return 'dex';
  if (s.includes('intelligence')) return 'int';
  return 'unknown';
};

function nodeRow(n, level) {
  return {
    id: n.id,
    ...(n.sid ? { sid: n.sid } : {}),
    name: n.name,
    type: n.type,
    ...(n.attribute ? { attribute: n.attribute_choice || true } : {}),
    ...(n.weapon_set ? { weapon_set: n.weapon_set } : {}),
    level,
  };
}

function targetSummary(engine, snap) {
  const m = engine.helpers.metrics;
  const raw = snap.raw;
  const primary = m.primaryMetric(snap.info, raw);
  const res = m.resistances(raw);
  const equipment = (snap.equipment || [])
    .filter((e) => e.equipped && (MAIN_SLOTS.includes(e.slot) || e.slot === 'Weapon 2'))
    .map((e) => ({ slot: e.slot, name: String(e.name || '').split(',')[0].trim() || null, base: e.base_name || null, rarity: e.rarity || null }));
  return {
    level: C.num(raw, 'CharacterLevel'),
    class: snap.info.class || snap.build.class || null,
    ascendancy: snap.info.ascendancy && snap.info.ascendancy !== 'None' ? snap.info.ascendancy : snap.build.ascendancy || null,
    damage: { field: primary.field, value: C.round(primary.value, 1) },
    life: C.num(raw, 'Life'),
    energy_shield: C.num(raw, 'EnergyShield'),
    total_ehp: C.round(C.num(raw, 'TotalEHP'), 0),
    resists: Object.fromEntries(Object.entries(res).map(([k, r]) => [k, r.value])),
    attributes: { str: C.num(raw, 'Str'), dex: C.num(raw, 'Dex'), int: C.num(raw, 'Int') },
    equipment,
  };
}

function gearPriorities(phase, target, diagnosis, needs) {
  const out = [];
  const weapon = target.equipment.find((e) => e.slot === 'Weapon 1');
  const deficits = diagnosis.filter((p) => p.code === 'RESIST_BELOW_CAP');
  if (phase === 'campaign') {
    out.push({ text: `Weapon first: early on the main skill scales most with it${weapon?.base ? ` (target: ${weapon.base})` : ''}.`, basis: 'heuristic' });
    out.push({ text: 'Raise elemental resistances as the campaign goes; life or energy shield on every armour piece.', basis: 'heuristic' });
  } else if (phase === 'early_maps') {
    out.push({ text: 'Cap elemental resistances before pushing harder maps.', basis: 'heuristic' });
    out.push({ text: `Move towards the target items: ${target.equipment.map((e) => `${e.slot}: ${e.name || e.base}`).join('; ') || 'none listed'}.`, basis: 'target build' });
  } else {
    out.push({ text: `Target items: ${target.equipment.map((e) => `${e.slot}: ${e.name || e.base}${e.rarity ? ` (${e.rarity.toLowerCase()})` : ''}`).join('; ') || 'none listed'}.`, basis: 'target build' });
    for (const p of diagnosis.filter((x) => x.severity === 'critical' || x.severity === 'high').slice(0, 3)) out.push({ text: `Target build issue: ${p.title}${p.suggestion ? ` - ${p.suggestion}` : ''}`, basis: p.basis === 'engine' ? 'engine (target)' : 'heuristic (target)' });
  }
  if (deficits.length && phase !== 'campaign') out.push({ text: `The finished build itself still misses ${deficits.map((d) => `${d.evidence.missing}% ${d.evidence.element}`).join(', ')} resistance.`, basis: 'engine (target)' });
  if (needs && (needs.str || needs.dex || needs.int)) out.push({ text: `Gems at this level ask for up to ${needs.str} Str / ${needs.dex} Dex / ${needs.int} Int.`, basis: 'engine (gem data)' });
  return out;
}

/** Builds the plan body from the engine data (pure, so the tests can feed it directly). */
function buildCheckpoints(data, { levels, bonus, target, diagnosis, tiers = {} }) {
  const sequence = data.sequence || [];
  const mainTotal = sequence.filter((n) => !n.weapon_set).length;
  const budgets = levels.map((L) => Math.min(mainTotal, Math.max(0, L - 1 + bonusAt(L, bonus))));
  // The last checkpoint is the target: it takes whatever the level budget left over.
  budgets[budgets.length - 1] = mainTotal;
  const perCheckpoint = levels.map(() => []);
  let counted = 0;
  let idx = 0;
  for (const n of sequence) {
    if (!n.weapon_set) counted += 1;
    while (idx < budgets.length - 1 && counted > budgets[idx]) idx += 1;
    perCheckpoint[idx].push(n);
  }
  const groups = (data.groups || []).filter((g) => g.enabled && (g.gems || []).some((x) => !x.support));
  const attrTotals = { str: 0, dex: 0, int: 0, unknown: 0 };

  return levels.map((L, i) => {
    const from = i === 0 ? 1 : levels[i - 1] + 1;
    const nodes = perCheckpoint[i].map((n) => nodeRow(n, from));
    for (const n of perCheckpoint[i]) if (n.attribute) attrTotals[attrOf(n.attribute_choice)] += 1;
    const gemGroups = [];
    const needs = { str: 0, dex: 0, int: 0 };
    const newly = [];
    for (const g of groups) {
      const usable = (g.gems || []).filter((x) => x.enabled && x.at_levels && x.at_levels[i]);
      const active = usable.find((x) => !x.support);
      if (!active) continue;
      for (const x of usable) {
        const at = x.at_levels[i];
        needs.str = Math.max(needs.str, at.str || 0);
        needs.dex = Math.max(needs.dex, at.dex || 0);
        needs.int = Math.max(needs.int, at.int || 0);
        if (i === 0 || !x.at_levels[i - 1]) newly.push(x.name);
      }
      gemGroups.push({
        group: g.index,
        label: g.label || active.name,
        is_main: !!g.is_main,
        skill: { name: active.name, gem_level: active.at_levels[i].gem_level },
        supports: usable.filter((x) => x.support).map((x) => ({ name: x.name, gem_level: x.at_levels[i].gem_level, ...(tiers[x.name] != null ? { tier: tiers[x.name] } : {}) })),
      });
    }
    const keys = nodes.filter((n) => n.type === 'Notable' || n.type === 'Keystone').map((n) => n.name);
    const phase = phaseOf(L);
    return {
      index: i + 1,
      phase,
      level_from: from,
      level_to: L,
      passive_points: budgets[i],
      passives: { new: nodes, count: nodes.length, weapon_set_count: nodes.filter((n) => n.weapon_set).length, notables_and_keystones: keys },
      attribute_nodes_so_far: { ...attrTotals },
      gems: { groups: gemGroups, newly_usable: [...new Set(newly)] },
      attribute_needs_from_gems: needs,
      gear_priorities: gearPriorities(phase, target, diagnosis, needs),
      provenance: {
        passives: 'order heuristic (engine-weighted), points per level heuristic',
        gems: 'engine data (PoB2 gem levels)',
        attribute_needs_from_gems: 'engine data (PoB2 formula)',
        gear_priorities: 'heuristic + target build',
      },
      done: false,
      notes: '',
    };
  });
}

async function generate(ctx, args, { buildRef = args.build, revision = args.revision } = {}) {
  const engine = C.engineOf(ctx);
  const knowledge = C.knowledgeOf(ctx);
  const objective = C.OBJECTIVES.includes(args.objective) ? args.objective : 'balanced';
  const snap = await engine.snapshot(buildRef, { revision });
  const primary = C.damageMetric(engine, snap);
  const target = targetSummary(engine, snap);
  const levels = checkpointLevels(args.checkpoint_levels, target.level || snap.build.level);
  const limitMs = C.timeLimitMs(args.time_limit_s, { def: 30, max: 120 });
  const out = await engine.lua('plan_data', { levels, objective, metric: primary.field, time_limit_ms: limitMs, fields: [primary.field, 'TotalEHP', 'Life', 'EnergyShield'] }, { build: buildRef, revision });
  const data = out.result;
  const mainTotal = (data.sequence || []).filter((n) => !n.weapon_set).length;
  const levelPoints = Math.max(0, (target.level || levels[levels.length - 1]) - 1);
  const inferredBonus = Math.max(0, mainTotal - levelPoints);
  const bonus = Number.isFinite(Number(args.bonus_points)) ? Math.max(0, Math.round(Number(args.bonus_points))) : inferredBonus;
  const diagnosis = diagnoseSnapshot(engine, snap);
  const tiers = {};
  if (knowledge) {
    for (const g of data.groups || []) {
      for (const x of g.gems || []) {
        if (!x.support || x.name in tiers) continue;
        try {
          tiers[x.name] = knowledge.getSkillGem(x.name, { includeSupports: false }).tier ?? null;
        } catch {
          tiers[x.name] = null;
        }
      }
    }
  }
  const checkpoints = buildCheckpoints(data, { levels, bonus, target, diagnosis, tiers });
  const keyWorth = (data.keys || [])
    .map((k) => ({ id: k.id, name: k.name, type: k.type, damage_lost_pct: C.pct(k.damage_loss), defense_lost_pct: C.pct(k.defense_loss) }))
    .sort((a, b) => (b.damage_lost_pct ?? 0) + (b.defense_lost_pct ?? 0) - ((a.damage_lost_pct ?? 0) + (a.defense_lost_pct ?? 0)));
  const warnings = [];
  if (data.importance_truncated) warnings.push('IMPORTANCE_PARTIAL: the time limit stopped the worth estimate of some notables; they are ordered by distance only.');
  if ((data.unreachable || []).length) warnings.push(`UNREACHABLE_NODES: ${data.unreachable.length} allocated nodes are not connected to the class start inside the target tree (listed apart).`);
  if (bonus !== inferredBonus) warnings.push(`BONUS_POINTS: the target tree has ${mainTotal} points for level ${target.level} (inferred bonus ${inferredBonus}); the plan uses ${bonus}.`);
  return {
    snap,
    body: {
      objective,
      target,
      assumptions: {
        bonus_points: bonus,
        bonus_points_inferred: inferredBonus,
        points_rule: 'level - 1 + bonus points spread linearly until level 65',
        checkpoint_levels: levels,
        phases: PHASES,
        simulation: snap.assumptions,
      },
      checkpoints,
      ascendancy_order: (data.ascendancy_order || []).map((n) => ({ id: n.id, name: n.name, type: n.type })),
      unreachable_nodes: (data.unreachable || []).map((n) => ({ id: n.id, name: n.name, type: n.type })),
      key_nodes_worth: keyWorth,
      target_diagnosis: diagnosis.slice(0, 8),
      provenance: PROVENANCE,
      source: snap.source,
      engine_time_ms: Math.round(data.time_ms || 0),
    },
    warnings,
  };
}

async function createProgressionPlan(ctx, args = {}) {
  const store = createPlanStore(C.storeOf(ctx));
  const { snap, body, warnings } = await generate(ctx, args);
  const now = new Date().toISOString();
  const plan = {
    id: store.newId(snap.build.id),
    version: PLAN_VERSION,
    title: args.title || `${snap.build.name} - leveling plan`,
    build: { id: snap.build.id, name: snap.build.name, revision: snap.revision.id },
    created_at: now,
    updated_at: now,
    revision: 1,
    as_of: snap.as_of,
    ...body,
    notes: '',
    history: [],
  };
  store.save(plan);
  return { plan, saved: { id: plan.id, file: `${store.dir}/${plan.id}.json` }, warnings };
}

function getProgressionPlan(ctx, args = {}) {
  const store = createPlanStore(C.storeOf(ctx));
  if (args.list) {
    // Plans of a build that is no longer listed (deleted in the app's builds) stay on disk, out of the list.
    const engine = ctx?.services?.engine;
    const all = store.list();
    const plans = typeof engine?.hasBuild === 'function' ? all.filter((p) => engine.hasBuild(p.build?.id)) : all;
    return { plans: plans.map(store.brief), ...(plans.length < all.length ? { orphan_plans: all.length - plans.length } : {}), as_of: new Date().toISOString(), source: 'copilot plan store' };
  }
  if (args.plan) return { plan: store.get(args.plan), source: 'copilot plan store' };
  // No ref: the active build (or the only one), as everywhere else.
  const buildId = C.engineOf(ctx).getBuild(args.build)?.id;
  const plan = buildId ? store.latestFor(buildId) : null;
  if (!plan) throw new CopilotError(CODES.NOT_FOUND, `No progression plan${buildId ? ` for build '${buildId}'` : ''}. Create one with create_progression_plan.`);
  return { plan, source: 'copilot plan store' };
}

function currentCheckpoint(plan, level) {
  return (plan.checkpoints || []).find((c) => level >= c.level_from && level <= c.level_to) || null;
}

async function updateProgressionPlan(ctx, args = {}) {
  const store = createPlanStore(C.storeOf(ctx));
  const existing = store.get(args.plan);
  const regenerate = args.checkpoint_levels !== undefined || args.bonus_points !== undefined || args.objective !== undefined;
  let regenerated = null;
  if (regenerate) {
    regenerated = await generate(ctx, {
      objective: args.objective ?? existing.objective,
      checkpoint_levels: args.checkpoint_levels ?? existing.assumptions?.checkpoint_levels,
      bonus_points: args.bonus_points ?? existing.assumptions?.bonus_points,
      time_limit_s: args.time_limit_s,
    }, { buildRef: existing.build.id, revision: existing.build.revision });
  }
  const updated = store.update(args.plan, (plan) => {
    const changes = [];
    if (regenerated) {
      const keep = new Map((plan.checkpoints || []).map((c) => [c.level_to, { done: c.done, notes: c.notes }]));
      Object.assign(plan, regenerated.body);
      for (const c of plan.checkpoints) {
        const k = keep.get(c.level_to);
        if (k) Object.assign(c, k);
      }
      plan.as_of = regenerated.snap.as_of;
      changes.push(`regenerated with the engine (levels ${plan.assumptions.checkpoint_levels.join(', ')}, bonus ${plan.assumptions.bonus_points}, objective ${plan.objective})`);
    }
    if (typeof args.title === 'string') {
      plan.title = args.title;
      changes.push('title');
    }
    if (typeof args.notes === 'string') {
      plan.notes = args.notes;
      changes.push('notes');
    }
    if (Number.isFinite(Number(args.current_level))) {
      plan.current_level = Math.round(Number(args.current_level));
      changes.push(`current_level ${plan.current_level}`);
    }
    for (const u of args.checkpoints || []) {
      const c = plan.checkpoints.find((x) => x.index === u.index);
      if (!c) throw new CopilotError(CODES.INVALID_ARGS, `Checkpoint ${u.index} does not exist (1-${plan.checkpoints.length}).`);
      if (typeof u.done === 'boolean') {
        c.done = u.done;
        changes.push(`checkpoint ${u.index} done=${u.done}`);
      }
      if (typeof u.notes === 'string') {
        c.notes = u.notes;
        changes.push(`checkpoint ${u.index} notes`);
      }
    }
    if (!changes.length) throw new CopilotError(CODES.INVALID_ARGS, 'Nothing to update: pass title, notes, current_level, checkpoints or new checkpoint_levels/bonus_points/objective.');
    return { plan, changes };
  });
  const level = updated.current_level;
  return {
    plan: updated,
    changes: updated.history[updated.history.length - 1]?.changes || [],
    ...(level ? { current_checkpoint: currentCheckpoint(updated, level) } : {}),
    warnings: regenerated?.warnings || [],
    source: regenerated ? regenerated.snap.source : 'copilot plan store',
  };
}

module.exports = { createProgressionPlan, getProgressionPlan, updateProgressionPlan, buildCheckpoints, checkpointLevels, bonusAt, phaseOf, PROVENANCE, DEFAULT_LEVELS };
