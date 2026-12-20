'use strict';
/**
 * Full DPS of the skill groups Lodestar creates (D35, decided by the owner on 2026-12-20).
 *
 * A group made by an `add_skill_group` change counts in PoB2's Full DPS only while it is the main skill; another group
 * counts only when the agent or the player asked for it (`include_in_full_dps`, a `set_full_dps` change). Groups of an
 * imported build stay as the player marked them in Path of Building. The rule runs in copilot_bridge.lua; what Lodestar
 * created or set ("marks") is not part of PoB2's file, so it travels with the revision (`extra.full_dps.marks`).
 *
 * This module only shapes what the bridge returns: every number in it is PoB2's. Pure Node.js.
 */

const REASONS = Object.freeze(['main', 'not_main', 'explicit', 'imported', 'item']);
const round1 = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10) / 10 : null);

/** The marks a revision carries ([] for an imported build, or a revision from before this rule). */
function marksOf(rev) {
  const marks = rev?.extra?.full_dps?.marks;
  return Array.isArray(marks) ? marks.filter((m) => m && typeof m === 'object' && Number.isInteger(m.ordinal) && m.ordinal > 0) : [];
}

/** `extra` of a new revision with the marks the bridge returned (unchanged when there are none). */
function withMarks(extra, marks) {
  const list = Array.isArray(marks) ? marks : [];
  if (!list.length) return extra || undefined;
  return { ...(extra || {}), full_dps: { marks: list } };
}

/**
 * What a tool answer says about Full DPS: each skill group, whether PoB2 counts it and why, and PoB2's own breakdown of
 * the number (`entries`: what each skill added). null when the bridge could not tell.
 *   reason: main (a Lodestar group, counted because it is the main skill), not_main (a Lodestar group that is not),
 *           explicit (asked for, on or off), imported (as the player's build marks it), item (granted by an item or a
 *           passive; PoB2 keeps its mark).
 *   deals_damage: only for a group counted on request; false = PoB2 measures no damage for it (damage_reason
 *           NO_DAMAGE_SKILL: the skill has none; NO_DAMAGE_MEASURED: a damage skill PoB2 gives 0 for now).
 */
function picture(fd) {
  if (!fd || typeof fd !== 'object' || fd.error || !Array.isArray(fd.groups)) return null;
  const groups = fd.groups.map((r) => ({
    group: r.group,
    skill: r.skill || null,
    ...(r.label ? { label: r.label } : {}),
    main: !!r.main,
    enabled: !!r.enabled,
    included: !!r.included,
    reason: REASONS.includes(r.reason) ? r.reason : 'imported',
    origin: r.origin || 'imported',
    ...(r.source ? { granted_by: String(r.source) } : {}),
    ...(typeof r.explicit === 'boolean' ? { explicit: r.explicit } : {}),
    ...(typeof r.deals_damage === 'boolean' ? { deals_damage: r.deals_damage } : {}),
    ...(r.damage_reason ? { damage_reason: r.damage_reason } : {}),
  }));
  const entries = (Array.isArray(fd.entries) ? fd.entries : []).map((e) => ({ name: e.name || '', dps: round1(e.dps), count: e.count ?? null }));
  const out = { groups, counted: groups.filter((g) => g.included && g.enabled).map((g) => g.group), entries };
  // The gem names of each group (its label when it has none), only to line the rows up with the build file (alignTo);
  // left out of tool answers.
  Object.defineProperty(out, 'gems', { value: fd.groups.map((r) => (Array.isArray(r.gems) ? r.gems.map(String) : [])), enumerable: false });
  return out;
}

/**
 * The picture's rows lined up with the skill groups of the build file (list_skills, get_build_summary). PoB2 adds and
 * drops the groups an item or a passive grants when it loads and calculates, so the file can have a group the
 * calculation does not (or the other way round) and number the next ones differently. A row goes with the file group of
 * the same number when both have the same gems (by name; the label for a group without gems), else with the first unused
 * row that has, else with the first unused row that starts with the same gem; null when PoB2 has no such group in the
 * calculation.
 */
function alignTo(pic, fileGroups) {
  const rows = Array.isArray(pic?.groups) ? pic.groups : [];
  const gems = Array.isArray(pic?.gems) ? pic.gems : null;
  const files = Array.isArray(fileGroups) ? fileGroups : [];
  if (!gems) return files.map((_, i) => rows.find((r) => r.group === i + 1) || null);
  const namesOf = (g) => {
    const names = (Array.isArray(g?.gems) ? g.gems : []).map((x) => String(x?.name || '')).filter(Boolean);
    return names.length ? names : g?.label ? [String(g.label)] : [];
  };
  const fileKeys = files.map(namesOf);
  const full = (names) => names.join('\n');
  const used = new Set();
  const out = files.map((_, i) => {
    if (rows[i] && fileKeys[i].length && full(gems[i] || []) === full(fileKeys[i])) {
      used.add(i);
      return rows[i];
    }
    return undefined;
  });
  const take = (i, same) => {
    if (out[i] !== undefined || !fileKeys[i].length) return;
    const j = gems.findIndex((k, n) => !used.has(n) && same(k, fileKeys[i]));
    if (j < 0) return;
    used.add(j);
    out[i] = rows[j];
  };
  files.forEach((_, i) => take(i, (k, f) => full(k) === full(f)));
  files.forEach((_, i) => take(i, (k, f) => k.length > 0 && k[0] === f[0]));
  return out.map((row) => row || null);
}

/** One warning per group counted on request that PoB2 measures no damage for: it adds nothing to the sum. */
function warnings(pic) {
  if (!pic) return [];
  return pic.groups
    .filter((g) => g.included && g.deals_damage === false)
    .map((g) =>
      g.damage_reason === 'NO_DAMAGE_MEASURED'
        ? `FULL_DPS_NO_DAMAGE: skill group ${g.group} ('${g.skill || '?'}') is in Full DPS because it was asked for, but PoB2 measures no damage for it right now (NO_DAMAGE_MEASURED: a damage skill, check its weapon and requirements). It adds nothing to the Full DPS until it does.`
        : `FULL_DPS_NO_DAMAGE: skill group ${g.group} ('${g.skill || '?'}') is in Full DPS because it was asked for, but PoB2 measures no damage for it (NO_DAMAGE_SKILL: aura, buff, mark, curse or another skill without a hit, damage over time or minions). It adds nothing to the Full DPS.`,
    );
}

module.exports = { REASONS, marksOf, withMarks, picture, alignTo, warnings };
