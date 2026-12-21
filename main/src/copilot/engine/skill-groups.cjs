'use strict';
/**
 * Skill groups with one numbering (D35 item e, 2026-12-21).
 *
 * The number of a skill group is the same in every tool answer, in every change and in Full DPS: its position in the
 * list PoB2 calculates (copilot_bridge.lua skill_groups). The build file can number its groups differently: when PoB2
 * calculates an imported build it folds a group an item or a passive grants into the player's group with the same
 * skill, adds the groups of weapon default attacks and drops granted groups whose source is gone. A group of the file
 * PoB2 does not calculate is still listed, after the others, with `loaded: false`, the reason and (when PoB2 folded it
 * into another group) that group's number. Its index is the string `file:<position in the file>`: every change and
 * tool refuses it (GROUP_NOT_LOADED) instead of sending the change to another group.
 *
 * This module only shapes what the bridge returns: no number in it is computed here. Pure Node.js.
 */

const NOT_LOADED_REASONS = Object.freeze(['MERGED', 'SOURCE_GONE', 'DROPPED']);
const FILE_REF_RE = /^file:(\d{1,4})$/;

const cleanLabel = (s) => String(s || '').replace(/^[-\s]+|[-\s]+$/g, '').trim();
const fileRef = (position) => `file:${position}`;

/** { index } for a group number, { file_position } for a `file:N` reference, null for anything else. */
function parseRef(value) {
  if (Number.isInteger(value) && value > 0) return { index: value };
  if (typeof value === 'string') {
    const m = FILE_REF_RE.exec(value.trim());
    if (m && Number(m[1]) > 0) return { file_position: Number(m[1]) };
  }
  return null;
}

const gemRow = (g, i) => ({
  gem_index: Number.isInteger(g?.gem_index) ? g.gem_index : i + 1,
  name: String(g?.name ?? ''),
  support: !!g?.support,
  level: Number.isFinite(g?.level) ? g.level : null,
  quality: Number.isFinite(g?.quality) ? g.quality : null,
  enabled: g?.enabled !== false,
  ...(g?.unrecognized ? { unrecognized: true } : {}),
});

/** The bridge's answer, checked and normalized; null when the bridge could not tell (never a guess from the file). */
function picture(raw) {
  if (!raw || typeof raw !== 'object' || raw.error || !Array.isArray(raw.groups)) return null;
  const groups = raw.groups.map((r, i) => ({
    index: Number.isInteger(r.group) ? r.group : i + 1,
    label: cleanLabel(r.label) || null,
    main: !!r.main,
    enabled: r.enabled !== false,
    source: r.source ? String(r.source) : null,
    // The slot of the item that grants the group: with the source and the skill, how PoB2 tells a granted group apart.
    slot: r.slot ? String(r.slot) : null,
    file_position: Number.isInteger(r.file_position) ? r.file_position : null,
    gems: (Array.isArray(r.gems) ? r.gems : []).map(gemRow),
  }));
  const unloaded = (Array.isArray(raw.unloaded) ? raw.unloaded : [])
    .filter((u) => Number.isInteger(u?.file_position) && u.file_position > 0)
    .map((u) => ({
      file_position: u.file_position,
      reason: NOT_LOADED_REASONS.includes(u.reason) ? u.reason : 'DROPPED',
      merged_into: Number.isInteger(u.merged_into) ? u.merged_into : null,
      label: cleanLabel(u.label) || null,
      enabled: u.enabled !== false,
      source: u.source ? String(u.source) : null,
      gems: (Array.isArray(u.gems) ? u.gems : []).map(gemRow),
    }));
  return { main: Number.isInteger(raw.main) ? raw.main : groups.find((g) => g.main)?.index ?? null, groups, unloaded, file_checked: raw.file_checked === true };
}

function fullDpsOf(fullDpsPic, index) {
  const g = (fullDpsPic?.groups || []).find((r) => r.group === index);
  if (!g) return null;
  return { included: g.included, reason: g.reason, ...(typeof g.deals_damage === 'boolean' ? { deals_damage: g.deals_damage } : {}), ...(g.damage_reason ? { damage_reason: g.damage_reason } : {}) };
}

const notLoaded = (u) => ({ reason: u.reason, ...(u.merged_into ? { merged_into: u.merged_into } : {}) });

/**
 * One row per skill group for list_skills (gems in full) or get_build_summary (`brief`: skill and support names):
 * the groups PoB2 calculates in its order, then the groups of the file it does not calculate.
 */
function rows(pic, fullDpsPic, { brief = false } = {}) {
  if (!pic) return null;
  const gemsOut = (gems) => (brief ? { skills: gems.filter((x) => !x.support).map((x) => x.name), supports: gems.filter((x) => x.support).map((x) => x.name) } : { gems });
  const loaded = pic.groups.map((g) => ({
    index: g.index,
    label: g.label,
    main: g.main,
    enabled: g.enabled,
    loaded: true,
    granted_by: g.source,
    ...gemsOut(g.gems),
    full_dps: fullDpsOf(fullDpsPic, g.index),
  }));
  const fileOnly = pic.unloaded.map((u) => ({
    index: fileRef(u.file_position),
    label: u.label,
    main: false,
    enabled: u.enabled,
    loaded: false,
    file_position: u.file_position,
    not_loaded: notLoaded(u),
    granted_by: u.source,
    ...gemsOut(u.gems),
    full_dps: null,
  }));
  return [...loaded, ...fileOnly];
}

/**
 * Warnings of a skill group list. The groups PoB2 does not calculate are fields of their rows (loaded, not_loaded), not
 * warnings; these say the list itself is missing or the file could not be checked.
 */
function warnings(pic) {
  if (!pic) return ['SKILL_GROUPS_UNAVAILABLE: PoB2 did not return the skill group list; no group number is shown rather than a number from the build file.'];
  return pic.file_checked ? [] : ['FILE_GROUPS_NOT_CHECKED: the groups are numbered as PoB2 calculates them, but which groups of the build file PoB2 does not calculate could not be checked.'];
}

function notLoadedText(u) {
  const what = `skill group ${fileRef(u.file_position)} ('${u.gems[0]?.name || u.label || '?'}'${u.source ? `, granted by ${u.source}` : ''})`;
  if (u.reason === 'MERGED') return `GROUP_NOT_LOADED: ${what} is in the build file, but PoB2 folded it into group ${u.merged_into} when it calculated the build (MERGED). Changes go to group ${u.merged_into}.`;
  if (u.reason === 'SOURCE_GONE') return `GROUP_NOT_LOADED: ${what} is in the build file, but the item or passive that granted it is not in the build, so PoB2 does not calculate it (SOURCE_GONE).`;
  return `GROUP_NOT_LOADED: ${what} is in the build file, but PoB2 did not keep it when it calculated the build (DROPPED).`;
}

/**
 * Why a reference cannot be used, or null when it names a group PoB2 calculates. For a change list (lab) and the tools
 * that take a group. `pic` is the skill group picture of the revision the change starts from.
 *   GROUP_NOT_LOADED: a `file:N` reference to a group of the file PoB2 does not calculate.
 *   GROUP_REF_LOADED: a `file:N` reference to a group PoB2 does calculate, under another number (`use`).
 *   INVALID_GROUP: anything else that is not a group number.
 */
function refusal(value, pic) {
  const ref = parseRef(value);
  if (ref?.index) return null;
  if (!ref) return { reason: 'INVALID_GROUP', group: value ?? null, message: `'${value}' is not a skill group number from list_skills.` };
  const u = pic?.unloaded?.find((x) => x.file_position === ref.file_position);
  if (u) return { reason: 'GROUP_NOT_LOADED', group: fileRef(u.file_position), not_loaded: notLoaded(u), message: notLoadedText(u) };
  const live = pic?.groups?.find((g) => g.file_position === ref.file_position);
  if (live) return { reason: 'GROUP_REF_LOADED', group: fileRef(ref.file_position), use: live.index, message: `skill group ${fileRef(ref.file_position)} is calculated by PoB2 as group ${live.index}: use ${live.index}.` };
  return { reason: 'INVALID_GROUP', group: fileRef(ref.file_position), message: `the build file has no skill group at position ${ref.file_position}.` };
}

module.exports = { NOT_LOADED_REASONS, parseRef, fileRef, picture, rows, warnings, refusal };
