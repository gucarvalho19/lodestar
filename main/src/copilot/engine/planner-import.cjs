'use strict';
/**
 * What the conversion of one Build Planner file into a PoB2 build took, left out and supposed, as codes and fields
 * (docs/decisoes.md D39; D21: the screen writes the sentences). Input: the file as planner-file.cjs read it and what
 * copilot_bridge.lua import_build_planner returned. Nothing here is a number of the build: those come from PoB2.
 *
 * left_out codes (kind passive | gem | item | ascendancy):
 *   UNKNOWN_PASSIVE, NOT_CONNECTED, OTHER_ASCENDANCY, NOT_ALLOCATED, OUT_OF_LEVEL_RANGE, UNREADABLE_ENTRY,
 *   UNKNOWN_GEM, TOO_MANY_GROUPS, UNKNOWN_SLOT, UNKNOWN_BASE, UNKNOWN_UNIQUE, NO_TEXT, SLOT_INCOMPATIBLE, SLOT_TAKEN,
 *   ITEM_INCOMPATIBLE, UNKNOWN_ASCENDANCY
 * unverified (item modifier lines PoB2 did not read; they are not in the numbers): NOT_RECOGNIZED, PARTLY_RECOGNIZED
 * notes (what the file does not say and the conversion supposed): LEVEL_INFERRED, CLASS_INFERRED, GEM_LEVELS_DEFAULT,
 *   GEMS_ABOVE_CHARACTER_LEVEL, ATTRIBUTES_ASSIGNED, ATTRIBUTES_UNASSIGNED, MAIN_SKILL_INFERRED, UNIQUE_DEFAULT_ROLLS,
 *   ITEM_RARITY_INFERRED, JEWELS_NOT_IN_FILE, WEAPON_SET_PASSIVES
 *
 * Pure Node.js (no Electron).
 */
const MAX_LEFT_OUT = 80;
const MAX_UNVERIFIED = 80;
// Below this share of the listed passives in the tree, the file and this PoB2's tree do not match: nothing is imported.
const MIN_PASSIVE_SHARE = 0.5;
const MIN_PASSIVES_FOR_SHARE = 10;

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const list = (v) => (Array.isArray(v) ? v : []);

function reportOf(parsed, made) {
  const passives = made.passives || {};
  const skills = made.skills || {};
  const items = made.items || {};
  const attributes = made.attributes || {};
  const left = [];
  const leftOut = (kind, code, fields = {}) => left.push({ kind, code, ...fields });

  if (made.ascendancy_unknown) leftOut('ascendancy', 'UNKNOWN_ASCENDANCY', { id: made.ascendancy_unknown });

  // Passives: the same id left out for the whole tree and for a weapon set is one passive.
  const seenPassive = new Set();
  for (const p of list(passives.left_out)) {
    if (seenPassive.has(p.id)) continue;
    seenPassive.add(p.id);
    leftOut('passive', p.reason, { id: p.id, ...(p.name ? { name: p.name } : {}), ...(p.weapon_set ? { weapon_set: p.weapon_set } : {}) });
  }
  if (num(passives.out_of_level_range)) leftOut('passive', 'OUT_OF_LEVEL_RANGE', { count: num(passives.out_of_level_range) });
  if (parsed.skipped.passives) leftOut('passive', 'UNREADABLE_ENTRY', { count: parsed.skipped.passives });

  for (const g of list(skills.left_out)) {
    leftOut('gem', g.reason, {
      id: g.id,
      role: g.role,
      ...(g.of ? { of: g.of } : {}),
      ...(g.level_interval ? { level_interval: g.level_interval } : {}),
      // A skill left out takes its supports with it.
      ...(num(g.with_supports) ? { with_supports: num(g.with_supports) } : {}),
    });
  }
  if (parsed.skipped.skills + parsed.skipped.supports) leftOut('gem', 'UNREADABLE_ENTRY', { count: parsed.skipped.skills + parsed.skipped.supports });

  for (const it of list(items.left_out)) {
    leftOut('item', it.reason, {
      inventory_id: it.inventory_id,
      slot_x: num(it.slot_x),
      ...(it.unique_name ? { unique_name: it.unique_name } : {}),
      ...(it.text ? { text: it.text } : {}),
      ...(it.item ? { item: it.item } : {}),
      ...(it.level_interval ? { level_interval: it.level_interval } : {}),
    });
  }
  if (parsed.skipped.items) leftOut('item', 'UNREADABLE_ENTRY', { count: parsed.skipped.items });

  const unverified = [];
  let modLines = 0;
  let uniques = 0;
  let textItems = 0;
  for (const row of list(items.rows)) {
    modLines += num(row.lines);
    if (row.unique) uniques++;
    else textItems++;
    // A unique named by the file that PoB2 does not have, built from the hint text instead.
    if (row.unique_not_found) leftOut('item', 'UNKNOWN_UNIQUE', { inventory_id: row.inventory_id, slot_x: num(row.slot_x), unique_name: row.unique_not_found, used_text: true });
    for (const u of list(row.unverified)) unverified.push({ kind: 'item_mod', slot: row.slot, item: row.name, line: u.line, reason: u.reason, ...(u.unparsed ? { unparsed: u.unparsed } : {}) });
  }

  const distinctPassives = new Set(parsed.file.passives.map((p) => p.id)).size + parsed.skipped.passives;
  const gemsListed = parsed.counts.skills_listed + parsed.counts.supports_listed;
  const counts = {
    passives: {
      listed: distinctPassives,
      in: num(passives.allocated),
      left_out: Math.max(0, distinctPassives - num(passives.allocated)),
      ...(num(passives.out_of_level_range) ? { out_of_level_range: num(passives.out_of_level_range) } : {}),
    },
    gems: { listed: gemsListed, in: num(skills.gems), left_out: Math.max(0, gemsListed - num(skills.gems)), groups: num(skills.groups) },
    items: { listed: parsed.counts.items_listed, in: num(items.equipped), left_out: Math.max(0, parsed.counts.items_listed - num(items.equipped)) },
    item_mods: { listed: modLines, unverified: unverified.length },
  };

  const level = made.level || {};
  const notes = [];
  const note = (code, fields = {}) => notes.push({ code, ...fields });
  if (level.source !== 'given') note('LEVEL_INFERRED', { level: num(level.value), source: level.source, by_passives: num(level.by_passives), ...(level.by_name ? { by_name: num(level.by_name) } : {}) });
  if (made.class_source && made.class_source !== 'ascendancy') note('CLASS_INFERRED', { class: made.class, source: made.class_source, ...(made.class_candidates ? { candidates: made.class_candidates } : {}) });
  if (num(skills.default_levels)) note('GEM_LEVELS_DEFAULT', { gems: num(skills.default_levels), level: num(level.value) });
  const aboveLevel = list(skills.rows).flatMap((g) => list(g.gems).filter((x) => x.above_character_level).map((x) => x.name));
  if (aboveLevel.length) note('GEMS_ABOVE_CHARACTER_LEVEL', { gems: aboveLevel.slice(0, 20), level: num(level.value) });
  const assigned = attributes.assigned || {};
  const given = num(assigned.str) + num(assigned.dex) + num(assigned.int);
  if (given) note('ATTRIBUTES_ASSIGNED', { str: num(assigned.str), dex: num(assigned.dex), int: num(assigned.int), rule: attributes.spare ? 'requirements_then_spare' : 'requirements', ...(attributes.spare ? { spare: attributes.spare } : {}) });
  if (num(attributes.unassigned)) note('ATTRIBUTES_UNASSIGNED', { nodes: num(attributes.unassigned) });
  if (made.main_skill) note('MAIN_SKILL_INFERRED', { skill: made.main_skill.skill, group: made.main_skill.group, source: made.main_skill.source });
  if (uniques) note('UNIQUE_DEFAULT_ROLLS', { items: uniques });
  if (textItems) note('ITEM_RARITY_INFERRED', { items: textItems });
  if (num(passives.jewel_sockets)) note('JEWELS_NOT_IN_FILE', { sockets: num(passives.jewel_sockets) });
  if (num(passives.weapon_set_1) + num(passives.weapon_set_2)) note('WEAPON_SET_PASSIVES', { set_1: num(passives.weapon_set_1), set_2: num(passives.weapon_set_2) });

  return {
    name: parsed.name,
    file: parsed.file_name,
    class: made.class || '',
    ascendancy: made.ascendancy || null,
    level: { value: num(level.value), source: level.source || 'passives', inferred: level.source !== 'given', by_passives: num(level.by_passives), by_name: level.by_name ? num(level.by_name) : null },
    tree_version: made.tree_version || null,
    counts,
    passives: { main: num(passives.main), ascendancy: num(passives.ascendancy), weapon_set_1: num(passives.weapon_set_1), weapon_set_2: num(passives.weapon_set_2) },
    main_skill: made.main_skill ? { group: made.main_skill.group, skill: made.main_skill.skill, source: made.main_skill.source } : null,
    left_out: left.slice(0, MAX_LEFT_OUT),
    ...(left.length > MAX_LEFT_OUT ? { left_out_more: left.length - MAX_LEFT_OUT } : {}),
    unverified: unverified.slice(0, MAX_UNVERIFIED),
    ...(unverified.length > MAX_UNVERIFIED ? { unverified_more: unverified.length - MAX_UNVERIFIED } : {}),
    notes,
  };
}

/** True when too few of the file's passives are in the tree for the build to mean anything (wrong tree for the file). */
function mostlyUnresolved(report) {
  const p = report.counts.passives;
  // A passive the file itself keeps for a later level says nothing about the tree: it does not count against the file.
  const meant = Math.max(0, p.listed - (p.out_of_level_range || 0));
  return meant >= MIN_PASSIVES_FOR_SHARE && p.in < meant * MIN_PASSIVE_SHARE;
}

/** Warning lines of a tool answer ("CODE: detail", as the other engine warnings), from one stage's report. */
function warningsOf(report, prefix = '') {
  const out = [];
  const c = report.counts;
  const left = c.passives.left_out + c.gems.left_out + c.items.left_out;
  if (left) out.push(`${prefix}PLANNER_LEFT_OUT: ${c.passives.left_out} passives, ${c.gems.left_out} gems and ${c.items.left_out} items of the file are not in this build (planner.left_out lists them)`);
  if (c.item_mods.unverified) out.push(`${prefix}PLANNER_NOT_VERIFIED: ${c.item_mods.unverified} of ${c.item_mods.listed} item modifier lines were not read by PoB2 and are not in the numbers (not verified, which is not "does not work")`);
  for (const n of report.notes) {
    if (n.code === 'LEVEL_INFERRED') out.push(`${prefix}PLANNER_LEVEL_INFERRED: level ${n.level} is inferred from ${n.source === 'name' ? "the build's name" : 'the passive points'} (the file has no character level)`);
    if (n.code === 'GEM_LEVELS_DEFAULT') out.push(`${prefix}PLANNER_GEM_LEVELS_DEFAULT: ${n.gems} gems are at the highest level a level ${n.level} character can use, quality 0 (the file has no gem level or quality)`);
    if (n.code === 'ATTRIBUTES_ASSIGNED') out.push(`${prefix}PLANNER_ATTRIBUTES_INFERRED: attribute passives were given out to meet the requirements PoB2 calculates (${n.str} strength, ${n.dex} dexterity, ${n.int} intelligence); the file does not say which attribute each one gives`);
    if (n.code === 'ATTRIBUTES_UNASSIGNED') out.push(`${prefix}PLANNER_ATTRIBUTES_UNASSIGNED: ${n.nodes} attribute passives have no attribute chosen and add nothing (the file does not say; import again with spare_attribute to choose)`);
    if (n.code === 'MAIN_SKILL_INFERRED') out.push(`${prefix}PLANNER_MAIN_SKILL_INFERRED: the main skill is ${n.skill} (${n.source === 'highest_dps' ? 'the group PoB2 measures the most damage for' : 'the first group'}; the file does not name one)`);
  }
  return out;
}

module.exports = { reportOf, mostlyUnresolved, warningsOf, MAX_LEFT_OUT, MIN_PASSIVE_SHARE };
