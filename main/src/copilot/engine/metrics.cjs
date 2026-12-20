'use strict';
/**
 * Shapes PoB2's raw output (bridge.lua collect_metrics: PoB's own field names) into what the copilot tools return.
 * Never invents a number: a field PoB did not report stays null.
 */
const { resolvePrimaryMetric } = require('../../pob/pob-verdict.cjs');

const ELEMENTS = ['Fire', 'Cold', 'Lightning', 'Chaos'];
const DAMAGE_TYPES = ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'];

function num(raw, field) {
  if (!raw || typeof raw !== 'object' || !(field in raw)) return null;
  // null is PoB2 saying it has no number (a not-a-number result travels as null): not a measured zero.
  const value = raw[field];
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

const round = (v, d = 2) => (v === null || v === undefined ? null : Math.round(v * 10 ** d) / 10 ** d);

/**
 * The build's damage number, as PoB's sidebar picks it. When it is the Full DPS of more than one skill, `sum_of` names
 * the skills PoB2 lists in that sum (the screen and the agent say it is a sum, D35).
 */
function primaryMetric(buildInfo, raw) {
  const p = resolvePrimaryMetric(buildInfo || {}, raw || {});
  const out = { field: p.field, value: num(raw, p.field), confidence: p.confidence, unresolved: !!p.unresolved };
  const listed = Array.isArray(buildInfo?.full_dps_skills) ? buildInfo.full_dps_skills.filter((s) => String(s).trim()) : [];
  if (p.field === 'FullDPS' && listed.length >= 2) out.sum_of = listed.map(String);
  return out;
}

function resistances(raw) {
  const out = {};
  for (const el of ELEMENTS) {
    const value = num(raw, `${el}Resist`);
    const missing = num(raw, `Missing${el}Resist`);
    const cap = num(raw, `${el}ResistMax`) ?? (value !== null && missing !== null ? value + missing : null);
    out[el.toLowerCase()] = {
      value,
      cap,
      total_uncapped: num(raw, `${el}ResistTotal`),
      overcap: num(raw, `${el}ResistOverCap`),
      missing_to_cap: missing,
      at_cap: value !== null && cap !== null ? value >= cap - 0.05 : null,
    };
  }
  return out;
}

function maxHits(raw) {
  const out = {};
  let worst = null;
  for (const t of DAMAGE_TYPES) {
    const v = num(raw, `${t}MaximumHitTaken`);
    out[t.toLowerCase()] = v;
    if (v !== null && v > 0 && (!worst || v < worst.value)) worst = { type: t.toLowerCase(), value: v };
  }
  return { by_type: out, worst };
}

function attributes(raw) {
  const have = { str: num(raw, 'Str'), dex: num(raw, 'Dex'), int: num(raw, 'Int') };
  const need = { str: num(raw, 'ReqStr'), dex: num(raw, 'ReqDex'), int: num(raw, 'ReqInt') };
  const unmet = [];
  for (const k of ['str', 'dex', 'int']) {
    if (have[k] !== null && need[k] !== null && need[k] > have[k]) unmet.push({ attribute: k, have: have[k], need: need[k], missing: need[k] - have[k] });
  }
  return { attributes: have, requirements: { ...need, unmet } };
}

function minionBlock(raw) {
  const keys = Object.keys(raw || {}).filter((k) => k.startsWith('Minion.'));
  if (!keys.length) return null;
  return {
    combined_dps: num(raw, 'Minion.CombinedDPS'),
    total_dps: num(raw, 'Minion.TotalDPS'),
    full_dps: num(raw, 'Minion.FullDPS'),
    average_hit: num(raw, 'Minion.AverageHit') ?? num(raw, 'Minion.AverageDamage'),
    speed: num(raw, 'Minion.Speed'),
  };
}

/** calc_stats: offense, defense, resources, attributes and requirements. */
function calcStats(raw, buildInfo) {
  const attrs = attributes(raw);
  const ms = num(raw, 'MovementSpeedMod');
  return {
    character_level: num(raw, 'CharacterLevel'),
    offense: {
      primary: primaryMetric(buildInfo, raw),
      combined_dps: num(raw, 'CombinedDPS'),
      full_dps: num(raw, 'FullDPS'),
      total_hit_dps: num(raw, 'TotalDPS'),
      total_dot_dps: num(raw, 'TotalDot'),
      full_dot_dps: num(raw, 'FullDotDPS'),
      average_damage: num(raw, 'AverageDamage'),
      uses_per_second: num(raw, 'Speed'),
      hit_rate: num(raw, 'HitSpeed'),
      crit_chance_pct: num(raw, 'CritChance'),
      crit_multiplier: num(raw, 'CritMultiplier'),
      projectile_count: num(raw, 'ProjectileCount'),
      ailments: {
        ignite_dps: num(raw, 'IgniteDPS'),
        poison_dps: num(raw, 'PoisonDPS'),
        bleed_dps: num(raw, 'BleedDPS'),
      },
      minion: minionBlock(raw),
      totem_limit: num(raw, 'GroupTotemLimit'),
    },
    defense: {
      life: num(raw, 'Life'),
      energy_shield: num(raw, 'EnergyShield'),
      armour: num(raw, 'Armour'),
      evasion: num(raw, 'Evasion'),
      block_chance_pct: num(raw, 'BlockChance'),
      ehp: num(raw, 'TotalEHP'),
      resists: Object.fromEntries(Object.entries(resistances(raw)).map(([k, v]) => [k, v.value])),
      worst_max_hit: maxHits(raw).worst,
    },
    resources: {
      life_unreserved: num(raw, 'LifeUnreserved'),
      mana: num(raw, 'Mana'),
      mana_unreserved: num(raw, 'ManaUnreserved'),
      spirit: num(raw, 'Spirit'),
      spirit_unreserved: num(raw, 'SpiritUnreserved'),
      mana_cost_per_use: num(raw, 'ManaCost'),
      mana_cost_per_second: num(raw, 'ManaPerSecondCost'),
      mana_regen_per_second: num(raw, 'ManaRegenRecovery'),
      life_regen_per_second: num(raw, 'LifeRegenRecovery'),
      es_regen_per_second: num(raw, 'EnergyShieldRegenRecovery'),
      life_cost_per_use: num(raw, 'LifeCost'),
    },
    movement_speed_pct: ms !== null ? round((ms - 1) * 100, 1) : null,
    ...attrs,
  };
}

/** get_defenses: resistances with cap and overcap, max hit per type, EHP and pools. */
function defenses(raw) {
  const res = resistances(raw);
  const below = Object.entries(res)
    .filter(([k, r]) => k !== 'chaos' && r.missing_to_cap !== null && r.missing_to_cap > 0)
    .map(([k, r]) => ({ element: k, value: r.value, cap: r.cap, missing: r.missing_to_cap }));
  const chaos = res.chaos;
  return {
    resistances: res,
    elemental_below_cap: below,
    chaos_below_cap: chaos.missing_to_cap !== null && chaos.missing_to_cap > 0 ? { value: chaos.value, cap: chaos.cap, missing: chaos.missing_to_cap } : null,
    max_hit: maxHits(raw),
    ehp: num(raw, 'TotalEHP'),
    pools: {
      life: num(raw, 'Life'),
      life_unreserved: num(raw, 'LifeUnreserved'),
      energy_shield: num(raw, 'EnergyShield'),
      mana: num(raw, 'Mana'),
      mana_unreserved: num(raw, 'ManaUnreserved'),
      spirit: num(raw, 'Spirit'),
      spirit_unreserved: num(raw, 'SpiritUnreserved'),
    },
    mitigation: {
      armour: num(raw, 'Armour'),
      evasion: num(raw, 'Evasion'),
      block_chance_pct: num(raw, 'BlockChance'),
    },
    recovery: {
      life_regen_per_second: num(raw, 'LifeRegenRecovery'),
      mana_regen_per_second: num(raw, 'ManaRegenRecovery'),
      es_regen_per_second: num(raw, 'EnergyShieldRegenRecovery'),
    },
  };
}

// Fields compared in deltas, with a label for the model. "lower" = lower is better.
const DELTA_FIELDS = [
  ['CombinedDPS', 'Combined DPS'],
  ['FullDPS', 'Full DPS'],
  ['TotalDPS', 'Hit DPS'],
  ['TotalDot', 'DoT DPS'],
  ['AverageDamage', 'Average damage per use'],
  ['Speed', 'Uses per second'],
  ['CritChance', 'Crit chance %'],
  ['CritMultiplier', 'Crit multiplier'],
  ['Minion.CombinedDPS', 'Minion combined DPS'],
  ['TotalEHP', 'Effective HP'],
  ['Life', 'Life'],
  ['LifeUnreserved', 'Unreserved life'],
  ['EnergyShield', 'Energy shield'],
  ['Mana', 'Mana'],
  ['ManaUnreserved', 'Unreserved mana'],
  ['Spirit', 'Spirit'],
  ['SpiritUnreserved', 'Unreserved spirit'],
  ['Armour', 'Armour'],
  ['Evasion', 'Evasion'],
  ['BlockChance', 'Block chance %'],
  ['PhysicalMaximumHitTaken', 'Max physical hit'],
  ['FireMaximumHitTaken', 'Max fire hit'],
  ['ColdMaximumHitTaken', 'Max cold hit'],
  ['LightningMaximumHitTaken', 'Max lightning hit'],
  ['ChaosMaximumHitTaken', 'Max chaos hit'],
  ['FireResist', 'Fire resistance'],
  ['ColdResist', 'Cold resistance'],
  ['LightningResist', 'Lightning resistance'],
  ['ChaosResist', 'Chaos resistance'],
  ['FireResistOverCap', 'Fire overcap'],
  ['ColdResistOverCap', 'Cold overcap'],
  ['LightningResistOverCap', 'Lightning overcap'],
  ['MovementSpeedMod', 'Movement speed multiplier'],
  ['ManaCost', 'Mana cost per use', 'lower'],
  ['ManaPerSecondCost', 'Mana cost per second', 'lower'],
  ['ManaRegenRecovery', 'Mana regen per second'],
  ['LifeRegenRecovery', 'Life regen per second'],
  ['Str', 'Strength'],
  ['Dex', 'Dexterity'],
  ['Int', 'Intelligence'],
];

/** Changed fields only (|abs| >= eps), plus the primary DPS field when given. Percent is relative to before. */
function deltas(before, after, { primaryField = null, eps = 1e-6, all = false } = {}) {
  const fields = DELTA_FIELDS.slice();
  if (primaryField && !fields.some(([f]) => f === primaryField)) fields.unshift([primaryField, 'Primary DPS']);
  const rows = [];
  for (const [field, label, dir] of fields) {
    const b = num(before, field);
    const a = num(after, field);
    if (b === null && a === null) continue;
    const abs = b !== null && a !== null ? a - b : null;
    if (!all && field !== primaryField && (abs === null || Math.abs(abs) < eps)) continue;
    const better = abs === null || Math.abs(abs) < eps ? 'same' : (abs > 0) !== (dir === 'lower') ? 'better' : 'worse';
    rows.push({ field, label, before: b, after: a, abs: abs === null ? null : round(abs, 4), pct: abs !== null && b ? round((abs / Math.abs(b)) * 100, 2) : null, direction: better });
  }
  return rows;
}

module.exports = { num, calcStats, defenses, deltas, resistances, maxHits, attributes, primaryMetric, DELTA_FIELDS };
