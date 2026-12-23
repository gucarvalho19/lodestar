'use strict';
/**
 * Shared by the two audits (audit_gear, audit_passives): what else moved when something was taken out of the build,
 * as codes and fields. Every number is PoB2's; nothing here is text for the player (the screen writes it, D21).
 */
const C = require('./common.cjs');

const ELEMENTS = ['Fire', 'Cold', 'Lightning', 'Chaos'];
// Raw fields the audits ask for besides the damage metric and C.SIDE_FIELDS: the resistance caps.
const EXTRA_FIELDS = ELEMENTS.map((e) => `${e}ResistMax`);
// Fields listed next to a loss when they moved (resistances and requirements have their own rows).
const CHANGE_FIELDS = ['Life', 'EnergyShield', 'Mana', 'Spirit', 'Str', 'Dex', 'Int'];

const moved = (c) => c.before !== null && c.after !== null && Math.abs(c.after - c.before) > 1e-6;

function fieldsFor(primaryField) {
  return [...new Set([primaryField, ...C.SIDE_FIELDS, ...EXTRA_FIELDS])];
}

/** Pools and attributes that changed, as { field, before, after, abs, pct }. */
function changes(before, after) {
  return CHANGE_FIELDS.map((f) => C.change(f, before, after, 0)).filter(moved);
}

/** Resistances that changed: { element, before, after, cap } (cap as PoB2 has it after the change). */
function resistChanges(before, after) {
  const out = [];
  for (const el of ELEMENTS) {
    const b = C.num(before, `${el}Resist`);
    const a = C.num(after, `${el}Resist`);
    if (b === null || a === null || Math.abs(a - b) < 1e-6) continue;
    out.push({ element: el.toLowerCase(), before: C.round(b, 0), after: C.round(a, 0), cap: C.round(C.num(after, `${el}ResistMax`), 0) });
  }
  return out;
}

/**
 * Problems the removal creates or makes worse (never one the build already had), as { code, ...fields }:
 * ATTRIBUTE_REQUIREMENT_UNMET, SPIRIT_OVER_RESERVED, MANA_COST_ABOVE_POOL, RESIST_BELOW_CAP.
 * PoB2 keeps gear, gems and reserved buffs working when a requirement is not met, so with one of the first two the
 * measured loss is smaller than the real one: `understated` says so.
 */
function problems(before, after) {
  const out = [];
  for (const [attr, need] of [['Str', 'ReqStr'], ['Dex', 'ReqDex'], ['Int', 'ReqInt']]) {
    const have = C.num(after, attr);
    const req = C.num(after, need);
    if (have === null || req === null || req <= have) continue;
    const missingBefore = Math.max(0, (C.num(before, need) ?? 0) - (C.num(before, attr) ?? 0));
    if (req - have > missingBefore) out.push({ code: 'ATTRIBUTE_REQUIREMENT_UNMET', attribute: attr.toLowerCase(), have: C.round(have, 0), need: C.round(req, 0), missing: C.round(req - have, 0), understated: true });
  }
  const spirit = C.num(after, 'SpiritUnreserved');
  const spiritBefore = C.num(before, 'SpiritUnreserved');
  if (spirit !== null && spirit < 0 && (spiritBefore === null || spirit < spiritBefore)) out.push({ code: 'SPIRIT_OVER_RESERVED', unreserved: C.round(spirit, 0), understated: true });
  const overPool = (r) => {
    const left = C.num(r, 'ManaUnreserved');
    const cost = C.num(r, 'ManaCost');
    return left !== null && cost !== null && cost > left ? { left, cost } : null;
  };
  const mana = overPool(after);
  if (mana && !overPool(before)) out.push({ code: 'MANA_COST_ABOVE_POOL', cost: C.round(mana.cost, 1), unreserved: C.round(mana.left, 1) });
  for (const el of ELEMENTS) {
    const b = C.num(before, `${el}Resist`);
    const a = C.num(after, `${el}Resist`);
    const capBefore = C.num(before, `${el}ResistMax`);
    const cap = C.num(after, `${el}ResistMax`);
    if (b === null || a === null || capBefore === null || cap === null) continue;
    if (b >= capBefore - 0.05 && a < cap - 0.05) out.push({ code: 'RESIST_BELOW_CAP', element: el.toLowerCase(), before: C.round(b, 0), after: C.round(a, 0), cap: C.round(cap, 0) });
  }
  return out;
}

/** What the build loses without the thing: damage, defense (EHP) and worst max hit, each before -> after. */
function loss(primaryField, before, after) {
  return {
    damage: C.change(primaryField, before, after),
    defense: C.defenseChange(before, after),
    max_hit: C.maxHitChange(before, after),
  };
}

/** True when PoB2 shows no change in damage, defense or any max hit (the thing is utility, or not modeled). */
function nothingMeasured(l) {
  const zero = (v) => v === null || v === undefined || Math.abs(v) < 0.005;
  return zero(l.damage.pct) && zero(l.damage.abs) && zero(l.defense.pct) && zero(l.defense.abs) && zero(l.max_hit.pct);
}

module.exports = { ELEMENTS, EXTRA_FIELDS, fieldsFor, changes, resistChanges, problems, loss, nothingMeasured };
