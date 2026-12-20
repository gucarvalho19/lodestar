'use strict';
/**
 * diagnose_build: prioritized problems of a build, each with the number behind it. The numbers are PoB2's (engine
 * snapshot); the thresholds that turn some of them into a problem are rules of thumb and say so (basis: 'heuristic').
 * Same checks as validate_build (build-tools.cjs), plus severity, magnitude and the defensive heuristics.
 */
const C = require('./common.cjs');

const MAIN_SLOTS = ['Weapon 1', 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2', 'Belt'];
const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 };
const TWO_HANDED = /Bow|Crossbow|Staff|Two Hand|Quarterstaff/i;

// Rules of thumb for the life + energy shield pool by character level (not game data; tune freely).
const POOL_RULES = [
  { level: 85, min: 4000 },
  { level: 70, min: 3000 },
  { level: 50, min: 1800 },
];
const LOW_MITIGATION_RATIO = 1.25; // TotalEHP / (life + ES) below this: little mitigation beyond the pool
const WEAK_ELEMENT_RATIO = 0.6; // a max hit below 60% of the median over all damage types

function problem(severity, code, title, evidence, { basis = 'engine', suggestion = null, magnitude = 0 } = {}) {
  return { severity, code, title, evidence, basis, ...(suggestion ? { suggestion } : {}), magnitude };
}

function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/** Problems from a snapshot (pure: also used by the progression plan for its gear priorities). */
function diagnoseSnapshot(engine, snap) {
  const m = engine.helpers.metrics;
  const raw = snap.raw || {};
  const out = [];
  const level = C.num(raw, 'CharacterLevel') ?? snap.build?.level ?? null;

  for (const u of m.attributes(raw).requirements.unmet) {
    out.push(problem('critical', 'ATTRIBUTE_REQUIREMENT_UNMET', `Not enough ${u.attribute} for the gear or gems`, u, { suggestion: `Get ${u.missing} more ${u.attribute} (gear, attribute passives) or drop what needs it.`, magnitude: u.missing }));
  }
  for (const [field, label] of [['LifeUnreserved', 'life'], ['ManaUnreserved', 'mana'], ['SpiritUnreserved', 'spirit']]) {
    const v = C.num(raw, field);
    if (v !== null && v < 0) out.push(problem('critical', 'OVER_RESERVED', `More ${label} reserved than available`, { field, value: v }, { suggestion: `Free ${-v} ${label}: fewer persistent buffs/auras or more ${label}.`, magnitude: -v }));
  }
  const cost = C.num(raw, 'ManaCost');
  const manaLeft = C.num(raw, 'ManaUnreserved');
  if (cost !== null && manaLeft !== null && cost > manaLeft) {
    out.push(problem('critical', 'MANA_COST_ABOVE_POOL', 'The main skill costs more mana than the unreserved pool', { mana_cost: C.round(cost, 1), unreserved_mana: C.round(manaLeft, 1) }, { suggestion: 'Raise mana, lower reservation or the skill cost.', magnitude: cost - manaLeft }));
  }
  const primary = m.primaryMetric(snap.info, raw);
  if (!primary.value || primary.value <= 1) {
    out.push(problem('critical', 'NO_MAIN_SKILL_DAMAGE', 'The main skill shows no damage in PoB2', { field: primary.field, value: primary.value }, { suggestion: 'Check the main skill selection, weapon requirements and the skill setup in PoB2.' }));
  }

  // Before the resistance and reservation findings below are read: they may only be the missing quest rewards.
  const q = snap.quest_rewards;
  if (q && q.code === 'QUEST_REWARDS_NOT_ALLOCATED') {
    out.push(problem('high', q.code, 'The campaign quest rewards are not counted in this PoB2 version', { evidence: q.evidence, tree_version: q.tree_version, rewards: q.rewards, pob_version: q.pob_version }, { suggestion: 'The build is from before PoB2 0.27.0: life, resistances and Spirit show lower than in the game, so resistance and Spirit problems in this list may not be real. Run apply_quest_rewards first.' }));
  } else if (q && q.code === 'QUEST_REWARDS_COUNTED_TWICE') {
    out.push(problem('high', q.code, 'The campaign quest rewards are counted twice in this PoB2 version', { evidence: q.evidence, tree_version: q.tree_version, rewards: q.rewards, pob_version: q.pob_version }, { suggestion: 'This revision was corrected for PoB2 0.27.0 or newer and is open in an older PoB2: life, resistances and Spirit show higher than in the game. Restore the revision before the correction.' }));
  }

  for (const g of snap.unrecognized_gems || []) {
    out.push(problem('high', 'UNRECOGNIZED_GEM', `The gem '${g.name}' is not in this PoB2 version`, { name: g.name, group: g.group, gem_index: g.gem_index, pob_message: g.message || null }, { suggestion: 'The game data changed since the build was saved (gem renamed, merged or removed) and the gem counts for nothing. Replace it with the current gem.' }));
  }

  const res = m.resistances(raw);
  for (const [el, r] of Object.entries(res)) {
    if (el === 'chaos' || !(r.missing_to_cap > 0)) continue;
    const sev = r.missing_to_cap >= 30 ? 'high' : r.missing_to_cap >= 10 ? 'medium' : 'low';
    out.push(problem(sev, 'RESIST_BELOW_CAP', `${el[0].toUpperCase()}${el.slice(1)} resistance below cap`, { element: el, value: r.value, cap: r.cap, missing: r.missing_to_cap }, { suggestion: `Find ${r.missing_to_cap}% ${el} resistance (gear, passives, runes).`, magnitude: r.missing_to_cap }));
  }
  if (res.chaos.value !== null && res.chaos.value < 0) {
    out.push(problem(res.chaos.value <= -30 ? 'medium' : 'low', 'NEGATIVE_CHAOS_RES', 'Negative chaos resistance', { value: res.chaos.value, cap: res.chaos.cap }, { magnitude: -res.chaos.value }));
  }

  const hits = m.maxHits(raw);
  const typed = Object.entries(hits.by_type).filter(([, v]) => v !== null && v > 0);
  const mid = typed.length >= 3 ? median(typed.map(([, v]) => v)) : null;
  for (const [type, value] of mid ? typed : []) {
    if (value >= mid * WEAK_ELEMENT_RATIO) continue;
    out.push(
      problem('medium', 'WEAK_DAMAGE_TYPE', `Low maximum hit against ${type} damage`, { type, max_hit: C.round(value, 0), median_all_types: C.round(mid, 0), by_type: Object.fromEntries(typed.map(([t, v]) => [t, C.round(v, 0)])) }, {
        basis: 'heuristic',
        suggestion: type === 'physical' ? 'Raise armour, evasion or physical damage reduction.' : `Raise ${type} resistance (and its maximum) or other mitigation against ${type}.`,
        magnitude: 1 - value / mid,
      }),
    );
  }

  const life = C.num(raw, 'Life');
  const es = C.num(raw, 'EnergyShield');
  const pool = life === null && es === null ? null : (life || 0) + (es || 0);
  const ehp = C.num(raw, 'TotalEHP');
  if (pool !== null && level !== null) {
    const rule = POOL_RULES.find((r) => level >= r.level);
    if (rule && pool < rule.min) {
      out.push(problem('medium', 'LOW_POOL', 'Small life + energy shield pool for the level', { life, energy_shield: es, pool, level, rule_of_thumb_min: rule.min, total_ehp: C.round(ehp, 0) }, { basis: 'heuristic', suggestion: 'More life or energy shield on gear and passives.', magnitude: 1 - pool / rule.min }));
    }
  }
  if (pool && ehp !== null && ehp / pool < LOW_MITIGATION_RATIO) {
    out.push(problem('low', 'LOW_MITIGATION', 'Little mitigation beyond the raw pool', { total_ehp: C.round(ehp, 0), pool, ratio: C.round(ehp / pool, 2), threshold: LOW_MITIGATION_RATIO }, { basis: 'heuristic', suggestion: 'Armour, evasion, block or damage reduction multiply the pool.', magnitude: LOW_MITIGATION_RATIO - ehp / pool }));
  }

  const perSec = C.num(raw, 'ManaPerSecondCost');
  const regen = C.num(raw, 'ManaRegenRecovery');
  const leech = C.num(raw, 'ManaLeechGainRate') || 0;
  if (perSec !== null && regen !== null && perSec > regen + leech + 0.01) {
    out.push(problem('medium', 'MANA_NOT_SUSTAINED', 'Mana spent per second above regeneration + leech', { cost_per_second: C.round(perSec, 1), regen_per_second: C.round(regen, 1), leech_per_second: C.round(leech, 1) }, { suggestion: 'More mana regeneration or leech, or a cheaper setup (flasks are not counted).', magnitude: (perSec - regen - leech) / Math.max(perSec, 1) }));
  }

  const equipment = snap.equipment || [];
  const equipped = new Set(equipment.filter((e) => e.equipped).map((e) => e.slot));
  for (const s of MAIN_SLOTS) {
    if (!equipped.has(s)) out.push(problem(s === 'Weapon 1' || s === 'Body Armour' ? 'high' : 'medium', 'EMPTY_SLOT', `${s} is empty`, { slot: s }, { suggestion: `Equip something in ${s}: even a plain item adds defense or resistances.` }));
  }
  const twoHanded = equipment.some((e) => e.slot === 'Weapon 1' && e.equipped && TWO_HANDED.test(String(e.type)));
  if (!equipped.has('Weapon 2') && !twoHanded) out.push(problem('low', 'EMPTY_SLOT', 'Weapon 2 (off-hand) is empty', { slot: 'Weapon 2' }, { suggestion: 'An off-hand (shield, focus, quiver or second weapon) if the build can use one.' }));

  out.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || (b.magnitude || 0) - (a.magnitude || 0));
  return out.map((p, i) => {
    const { magnitude, ...rest } = p;
    return { priority: i + 1, ...rest };
  });
}

async function diagnoseBuild(ctx, args = {}) {
  const engine = C.engineOf(ctx);
  const snap = await engine.snapshot(args.build, { revision: args.revision });
  const problems = diagnoseSnapshot(engine, snap);
  const m = engine.helpers.metrics;
  const raw = snap.raw;
  const primary = m.primaryMetric(snap.info, raw);
  const count = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const p of problems) count[p.severity] += 1;
  return C.envelope(snap, {
    summary: count,
    problems,
    numbers: {
      level: C.num(raw, 'CharacterLevel'),
      damage: { field: primary.field, value: C.round(primary.value, 1), confidence: primary.confidence },
      life: C.num(raw, 'Life'),
      energy_shield: C.num(raw, 'EnergyShield'),
      total_ehp: C.round(C.num(raw, 'TotalEHP'), 0),
      max_hit: Object.fromEntries(Object.entries(m.maxHits(raw).by_type).map(([k, v]) => [k, C.round(v, 0)])),
      resists: Object.fromEntries(Object.entries(m.resistances(raw)).map(([k, r]) => [k, { value: r.value, cap: r.cap, missing: r.missing_to_cap }])),
    },
    checks: [
      'attribute requirements', 'life/mana/spirit reservation', 'main skill mana cost vs pool', 'main skill damage',
      'elemental resistances vs cap', 'chaos resistance', 'maximum hit per damage type', 'life + ES pool by level',
      'EHP vs pool', 'mana sustain (regen + leech)', 'empty gear slots',
    ],
    not_checked: [
      'Boss mechanics and specific attacks', 'Ailment and stun thresholds', 'Flask and charm uptime', 'Movement and positioning',
      'Damage against the configured enemy only (see assumptions)',
    ],
    heuristics: {
      pool_rules: POOL_RULES,
      low_mitigation_ratio: LOW_MITIGATION_RATIO,
      weak_damage_type_ratio: WEAK_ELEMENT_RATIO,
      note: 'Problems with basis "heuristic" use these rules of thumb; their numbers still come from PoB2.',
    },
  });
}

module.exports = { diagnoseBuild, diagnoseSnapshot, MAIN_SLOTS, POOL_RULES };
