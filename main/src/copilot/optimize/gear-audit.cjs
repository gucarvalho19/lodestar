'use strict';
/**
 * audit_gear: what the build loses without each equipped piece (items, jewels, flasks and charms), measured by the PoB2
 * engine. copilot_bridge.lua gear_slots lists the slots; gear_audit empties each one alone, runs the full calculation
 * and puts the build back before the next one. The saved build is not changed.
 *
 * The weight of a piece is that loss. The order returned (empty slots first, then the smallest loss) is a rule of thumb
 * for where to look for an upgrade: a small weight means a weak piece or a slot that gives little, never proof that a
 * swap helps. What explains a loss beyond the piece's own modifiers comes as codes in `causes` (a skill the piece
 * grants, an attribute or spirit requirement no longer met, a resistance that falls below the cap, passives or jewels
 * that leave with it); what PoB2 does not count in this configuration is `counted: false`, never a zero weight.
 * Texts for the player are the screen's (D21): this module returns codes and fields.
 */
const C = require('./common.cjs');
const A = require('./audit-common.cjs');
const { CopilotError, CODES } = require('../errors.cjs');

const DEFAULTS = { timeLimitS: 20 };

// Slot kinds that enter the upgrade order. Flasks and charms enter only when PoB2 counts them (ticked as in use).
const RANKED_KINDS = new Set(['gear', 'weapon', 'offhand', 'jewel', 'item_socket']);
// Main-hand types that leave no off-hand slot to fill (rule of thumb over PoB2's item type; a bow can take a quiver).
const NO_OFFHAND = /Two Hand|Quarterstaff|Staff|Crossbow/i;

const NOT_COVERED = [
  'The weight is what the build loses without the piece with everything else unchanged; it does not say what a better piece would add. Measure a real candidate with rank_upgrade_candidates.',
  'Effects PoB2 does not turn into numbers (some unique item effects, movement speed, item rarity, flask recovery) are not in the weight: not verified, not worthless.',
  'PoB2 keeps gear, gems and reserved buffs working when an attribute or Spirit requirement stops being met: a row with an `understated` cause loses more in the game than shown.',
  'Flasks and charms count only while ticked as in use in PoB2; unticked ones come as `counted: false`.',
  'A weapon of a weapon set the main skill is not calculated with only counts through Full DPS skills of that set.',
  'Runes and jewels socketed in an item leave with it: the weight of the item includes them.',
];

const HEURISTIC = {
  basis: 'heuristic',
  order: 'empty slots first, then the measured pieces from the smallest loss to the largest',
  note: 'Rule of thumb for where an upgrade tends to pay off: a small weight means a weak piece or a slot that gives little for this build, not proof that swapping it helps. Only a measured candidate (rank_upgrade_candidates) answers that.',
};

const list = (v) => (Array.isArray(v) ? v : []);

/** Why PoB2 leaves a slot out of the main calculation in this configuration, as notes ({ code, ...fields }). */
function countNotes(row, weaponSet) {
  const notes = [];
  if ((row.kind === 'flask' || row.kind === 'charm') && row.equipped && row.in_use === false) notes.push({ code: 'NOT_IN_USE' });
  if ((row.kind === 'weapon' || row.kind === 'offhand') && row.weapon_set && weaponSet.calculated && row.weapon_set !== weaponSet.calculated) {
    const inFullDps = list(weaponSet.full_dps_sets)[row.weapon_set - 1] === true;
    notes.push({ code: 'OTHER_WEAPON_SET', set: row.weapon_set, calculated: weaponSet.calculated, in_full_dps: inFullDps });
  }
  if (row.shown === false) notes.push({ code: 'SLOT_CLOSED' });
  if (row.inactive) notes.push({ code: 'SOCKET_INACTIVE' });
  return notes;
}

const UNCOUNTED = new Set(['NOT_IN_USE', 'SLOT_CLOSED', 'SOCKET_INACTIVE']);
const isCounted = (notes) => !notes.some((n) => UNCOUNTED.has(n.code) || (n.code === 'OTHER_WEAPON_SET' && !n.in_full_dps));

function baseRow(row, weaponSet) {
  const notes = countNotes(row, weaponSet);
  if (row.equipped) {
    if (list(row.runes).length) notes.push({ code: 'RUNES', count: row.runes.length });
    if (row.charm_slots) notes.push({ code: 'CHARM_SLOTS', limit: row.charm_slots.limit, charms_worn: row.charm_slots.charms_worn });
    if (list(row.socketed_jewels).length) notes.push({ code: 'SOCKETED_JEWELS', jewels: row.socketed_jewels.map((j) => ({ slot: j.slot, name: j.name })) });
    if (list(row.grants_skills).length) notes.push({ code: 'GRANTS_SKILLS', skills: row.grants_skills.map((g) => g.skill).filter(Boolean) });
  }
  return {
    slot: row.slot,
    kind: row.kind,
    ...(row.weapon_set ? { weapon_set: row.weapon_set } : {}),
    ...(row.parent_slot ? { parent_slot: row.parent_slot } : {}),
    ...(row.node ? { node: { id: row.node.id, name: row.node.name } } : {}),
    ...(row.item ? { item: { name: row.item.name, base: row.item.base ?? null, rarity: row.item.rarity ?? null, type: row.item.type ?? null, ...(row.item.sub_type ? { sub_type: row.item.sub_type } : {}) } } : {}),
    counted: row.equipped ? isCounted(notes) : null,
    notes,
  };
}

/** The measured part of a row: the loss, what else moved and what explains it. */
function measuredPart(m, before, primaryField, objective) {
  const l = A.loss(primaryField, before, m.after);
  const causes = [];
  const lostMain = m.main_skill_lost === true || list(m.skills_lost).some((s) => s.main);
  const skills = list(m.skills_lost).map((s) => s.skill).filter(Boolean);
  if (lostMain) {
    // The damage PoB2 shows now is of another skill group: not a number for this piece.
    causes.push({ code: 'MAIN_SKILL_GRANTED', skills });
  } else {
    if (skills.length) causes.push({ code: 'SKILLS_LOST', skills });
    if ((l.damage.before ?? 0) > 0 && l.damage.after === 0) causes.push({ code: 'MAIN_SKILL_STOPS' });
  }
  if (m.passives_lost) causes.push({ code: 'PASSIVES_LOST', count: m.passives_lost });
  if (list(m.also_unequipped).length) causes.push({ code: 'ALSO_UNEQUIPPED', slots: m.also_unequipped });
  causes.push(...A.problems(before, m.after));
  const damage = lostMain ? { field: l.damage.field, before: l.damage.before, after: null, abs: null, pct: null } : l.damage;
  const weight = lostMain ? null : C.round(-C.objectiveScore(objective, damage.pct, l.defense.pct), 2) + 0;
  return {
    weight_pct: weight,
    damage,
    defense: l.defense,
    max_hit: l.max_hit,
    resists: A.resistChanges(before, m.after),
    changes: A.changes(before, m.after),
    causes,
    ...(causes.some((c) => c.understated) ? { understated: true } : {}),
    nothing_measured: !lostMain && A.nothingMeasured(l) && !causes.length,
  };
}

function rankable(row) {
  if (RANKED_KINDS.has(row.kind)) return true;
  return (row.kind === 'flask' || row.kind === 'charm') && row.counted === true;
}

async function auditGear(ctx, args = {}) {
  const engine = C.engineOf(ctx);
  const objective = C.OBJECTIVES.includes(args.objective) ? args.objective : 'balanced';
  const snap = await engine.snapshot(args.build, { revision: args.revision });
  const primary = C.damageMetric(engine, snap);
  const limitMs = C.timeLimitMs(args.time_limit_s, { def: DEFAULTS.timeLimitS });
  const fields = A.fieldsFor(primary.field);
  const where = { build: args.build, revision: args.revision };
  const t0 = Date.now();

  const inv = (await engine.lua('gear_slots', {}, where)).result || {};
  const weaponSet = inv.weapon_set || {};
  const rows = list(inv.slots).map((r) => ({ inv: r, row: baseRow(r, weaponSet) }));
  // Counted pieces first, so a time limit cuts what PoB2 does not count before what it does.
  const toMeasure = rows.filter((x) => x.inv.equipped).sort((a, b) => Number(b.row.counted) - Number(a.row.counted));

  let out = { slots: [], before: {}, slots_measured: 0, truncated: false, restored: true, time_ms: 0, time_limit_ms: limitMs };
  if (toMeasure.length) {
    out = (await engine.lua('gear_audit', { slots: toMeasure.map((x) => x.inv.slot), fields, metric: primary.field, time_limit_ms: limitMs }, where)).result || out;
    // The host already unloaded the build (the method is mutating), so nothing leaks; the numbers cannot be trusted.
    if (out.restored === false) throw new CopilotError(CODES.ENGINE_ERROR, 'PoB2 did not come back to the same numbers after the pieces were put back; the measurement was discarded.', { engine_code: 'RESTORE_FAILED', stop_reason: out.stop_reason || null });
  }
  const before = out.before || {};
  const bySlot = new Map(list(out.slots).map((m) => [m.slot, m]));

  const offhandOf = new Map();
  for (const x of rows) if (x.inv.kind === 'weapon' && x.inv.equipped) offhandOf.set(x.inv.weapon_set || 1, x.inv.item?.type || '');

  const slots = rows.map(({ inv: r, row }) => {
    if (!r.equipped) {
      const noOffhand = r.kind === 'offhand' && NO_OFFHAND.test(offhandOf.get(r.weapon_set || 1) || '');
      if (noOffhand) row.notes.push({ code: 'MAIN_HAND_TAKES_BOTH' });
      return { ...row, status: 'empty', ...(noOffhand ? { no_offhand: true } : {}) };
    }
    const m = bySlot.get(r.slot);
    if (!m || m.not_measured || !m.after) return { ...row, status: 'not_measured', reason: m?.not_measured || 'NOT_RETURNED', ...(m?.error ? { error: String(m.error).slice(0, 300) } : {}) };
    const part = measuredPart(m, before, primary.field, objective);
    // Not counted by PoB2 in this configuration: no weight (a zero would read as "worth nothing").
    return { ...row, status: 'measured', ...part, ...(row.counted === false ? { weight_pct: null } : {}) };
  });

  // Upgrade order (rule of thumb): empty slots, then the counted pieces from the smallest loss to the largest.
  const ranked = [
    ...slots.filter((s) => s.status === 'empty' && rankable(s) && !s.no_offhand),
    ...slots.filter((s) => s.status === 'measured' && s.counted && rankable(s) && s.weight_pct !== null).sort((a, b) => a.weight_pct - b.weight_pct),
  ];
  ranked.forEach((s, i) => {
    s.rank = i + 1;
  });

  const count = (fn) => slots.filter(fn).length;
  const warnings = [];
  if (out.truncated) warnings.push(`PARTIAL_RESULT: ${count((s) => s.status === 'not_measured' && s.reason === 'TIME_LIMIT')} piece(s) were not measured (time limit); raise time_limit_s to measure them.`);
  if (slots.some((s) => s.understated)) warnings.push('LOSS_UNDERSTATED: without some pieces an attribute or Spirit requirement is no longer met; PoB2 keeps everything working, so those rows lose more in the game than shown.');
  if (slots.some((s) => s.counted === false)) warnings.push('NOT_COUNTED: some pieces are not counted by PoB2 in this configuration (flask or charm not ticked as in use, another weapon set); they have no weight, which is not the same as being worth nothing.');

  return C.envelope(
    snap,
    {
      objective,
      damage_metric: { field: primary.field, before: C.round(C.num(before, primary.field) ?? primary.value, 1), confidence: primary.confidence },
      defense_metric: (() => {
        const d = C.defenseValue(toMeasure.length ? before : snap.raw);
        return { field: d.field, before: C.round(d.value, 0) };
      })(),
      weapon_set: { active: weaponSet.active ?? null, calculated: weaponSet.calculated ?? null },
      slots,
      upgrade_order: ranked.map((s) => s.slot),
      heuristic: HEURISTIC,
      summary: {
        listed: slots.length,
        equipped: count((s) => s.status !== 'empty'),
        measured: count((s) => s.status === 'measured'),
        empty: count((s) => s.status === 'empty'),
        not_counted: count((s) => s.counted === false),
        not_measured: count((s) => s.status === 'not_measured'),
      },
      not_covered: NOT_COVERED,
      search: C.searchReport({
        method: 'each equipped slot is emptied alone, measured with the full PoB2 calculation and filled again before the next one; the build is compared with what it was at the end',
        evaluated: out.slots_measured ?? 0,
        considered: toMeasure.length,
        truncated: !!out.truncated,
        stopReason: out.stop_reason || null,
        timeMs: Date.now() - t0,
        timeLimitMs: limitMs,
        extra: { engine_time_ms: Math.round(out.time_ms || 0), restored: out.restored !== false, numbers: 'every loss is a full PoB2 measurement of the build without that one piece' },
      }),
    },
    warnings,
  );
}

module.exports = { auditGear, DEFAULTS, NOT_COVERED, HEURISTIC };
