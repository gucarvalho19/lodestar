'use strict';
/**
 * list_not_calculated: one list of what the numbers of a build leave out, read from the build PoB2 loaded and
 * calculated (copilot_origin.lua not_calculated) and from what the snapshot already knows (unknown gems, groups PoB2
 * did not keep, quest rewards). Nothing is measured here and nothing is saved: every entry says what it is, where it
 * is and why, by code (the screen writes the sentence, D21).
 *
 * Three kinds of entry, by `severity`:
 *   missing   the whole thing is out of the numbers because PoB2 does not have it (an item it could not load, a gem it
 *             does not know, a skill group it dropped, the quest rewards of an older build)
 *   line      one line PoB2 did not read (or read only in part) of something it did count
 *   inactive  in the build, but left out by the state of the build (a flask or charm that is not active, a gem turned
 *             off, a jewel in a socket that is not allocated, the other weapon set, a support that supports nothing)
 *
 * The list is never complete: a line PoB2 read may still do nothing in its calculation, and `not_covered` says which
 * cases this check cannot see.
 */
const C = require('./common.cjs');
const { parseItems } = require('../../pob/pob-build-data.cjs');

const MAX_ENTRIES = 300;
const SEVERITY_RANK = { missing: 0, line: 1, inactive: 2 };
const KIND_RANK = { item: 0, jewel: 1, flask: 2, charm: 3, gem: 4, skill_group: 5, passive: 6, quest_rewards: 7, custom_modifier: 8 };

// Why an equipped item is not in the calculation, and whether that is the build's own state or PoB2 leaving it out.
const OFF_SEVERITY = {
  FLASK_NOT_ACTIVE: 'inactive',
  CHARM_NOT_ACTIVE: 'inactive',
  SOCKET_NOT_ALLOCATED: 'inactive',
  OTHER_WEAPON_SET: 'inactive',
  JEWEL_NOT_COUNTED: 'missing',
  ITEM_NOT_COUNTED: 'missing',
};
const GEM_SEVERITY = {
  UNKNOWN_GEM: 'missing',
  GEM_DISABLED: 'inactive',
  GROUP_DISABLED: 'inactive',
  SUPPORT_SUPERSEDED: 'inactive',
  SUPPORT_NOT_APPLIED: 'inactive',
};

// What this check cannot see (codes; the screen and the prompt say them in words).
const NOT_COVERED = [
  'LINE_READ_WITHOUT_EFFECT', // PoB2 turned the line into a modifier that nothing in its calculation uses
  'CONDITION_NOT_SET', // a modifier that waits for a Configuration option that is off
  'SKILL_MECHANICS', // parts of a skill PoB2 does not simulate (its gem text is not checked line by line)
  'GAME_NEWER_THAN_POB', // changes of the game after this PoB2 version
];

const list = (v) => (Array.isArray(v) ? v : []);
const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** `<Socket nodeId itemId/>` of the active passive tree: the jewels the build file puts in the tree. */
function socketsOf(xml) {
  const tree = /<Tree\b([^>]*)>([\s\S]*?)<\/Tree>/.exec(String(xml || ''));
  if (!tree) return [];
  const active = Number(/\bactiveSpec="(\d+)"/.exec(tree[1])?.[1]) || 1;
  const specs = [...tree[2].matchAll(/<Spec\b[^>]*?(?:\/>|>([\s\S]*?)<\/Spec>)/g)];
  const body = specs[active - 1]?.[1] || '';
  const out = [];
  for (const m of body.matchAll(/<Socket\b([^>]*?)\/?>/g)) {
    const node = Number(/\bnodeId="(\d+)"/.exec(m[1])?.[1]);
    const item = Number(/\bitemId="(\d+)"/.exec(m[1])?.[1]);
    if (node > 0 && item > 0) out.push({ node, item_id: item });
  }
  return out;
}

/** Slot name -> item id of the active item set of the build file, every weapon set included. */
function slotsOf(xml, activeSetId) {
  const sets = [...String(xml || '').matchAll(/<ItemSet\b([^>]*)>([\s\S]*?)<\/ItemSet>/g)];
  const active = sets.find((m) => Number(/\bid="(\d+)"/.exec(m[1])?.[1]) === activeSetId) || sets[0];
  const out = {};
  for (const m of (active?.[2] || '').matchAll(/<Slot\b([^>]*?)\/?>/g)) {
    const name = /\bname="([^"]*)"/.exec(m[1])?.[1];
    const itemId = Number(/\bitemId="(\d+)"/.exec(m[1])?.[1]);
    if (name && itemId > 0) out[name] = itemId;
  }
  return out;
}

/**
 * Items the build file equips that PoB2 does not have after loading it. PoB2 drops an item whose base it does not
 * know (Classes/ItemsTab.lua keeps only items with a base) and empties its slot, so the loaded build no longer says
 * the item existed: only the file does.
 */
function itemsNotLoaded(xml, lua) {
  if (!xml) return { checked: false, rows: [] };
  let parsed;
  try {
    parsed = parseItems(xml);
  } catch {
    return { checked: false, rows: [] };
  }
  const loaded = new Set(list(lua.loaded_item_ids));
  const filled = new Set(list(lua.items).map((r) => r.slot));
  const slots = slotsOf(xml, parsed.activeSetId);
  const rows = [];
  const push = (slot, itemId, node) => {
    if (filled.has(slot)) return;
    const item = parsed.byId.get(itemId) || null;
    rows.push({
      slot,
      ...(node ? { node } : {}),
      item_id: itemId,
      name: clean(item?.name),
      base: clean(item?.base),
      rarity: clean(item?.rarity),
      // UNKNOWN_BASE: PoB2 has no such item at all; NOT_IN_SLOT: it has the item, but the slot came out empty.
      reason: loaded.has(itemId) ? 'NOT_IN_SLOT' : 'UNKNOWN_BASE',
      lines_total: list(item?.mods).length,
    });
  };
  for (const [slot, itemId] of Object.entries(slots)) push(slot, itemId, null);
  for (const s of socketsOf(xml)) push(`Jewel ${s.node}`, s.item_id, s.node);
  return { checked: true, rows };
}

function itemEntries(lua, notLoaded) {
  const out = [];
  for (const r of notLoaded.rows) {
    out.push({
      kind: /^Flask/.test(r.slot) ? 'flask' : /^Charm/.test(r.slot) ? 'charm' : r.node ? 'jewel' : 'item',
      code: 'ITEM_NOT_LOADED',
      severity: 'missing',
      reason: r.reason,
      slot: r.slot,
      ...(r.node ? { node: r.node } : {}),
      name: r.name,
      base: r.base,
      rarity: r.rarity,
      lines_total: r.lines_total,
    });
  }
  for (const r of list(lua.items)) {
    const where = { slot: r.slot, ...(r.node ? { node: r.node } : {}), name: clean(r.name), base: clean(r.base), rarity: clean(String(r.rarity || '').toLowerCase()) };
    if (r.counted === false) {
      const code = OFF_SEVERITY[r.off_reason] ? r.off_reason : 'ITEM_NOT_COUNTED';
      out.push({ kind: r.kind, code, severity: OFF_SEVERITY[code], ...where });
      continue;
    }
    for (const u of list(r.unread)) {
      out.push({ kind: r.kind, code: 'ITEM_LINE_NOT_READ', severity: 'line', reason: u.reason, ...where, line: u.line, ...(u.unparsed ? { unparsed: u.unparsed } : {}) });
    }
  }
  return out;
}

function passiveEntries(lua) {
  const out = [];
  for (const p of list(lua.passives)) {
    for (const u of list(p.lines)) {
      out.push({
        kind: 'passive',
        code: 'PASSIVE_LINE_NOT_READ',
        severity: 'line',
        reason: u.reason,
        node: p.node,
        name: clean(p.name),
        node_type: clean(p.type),
        ...(p.ascendancy ? { ascendancy: p.ascendancy } : {}),
        line: u.line,
        ...(u.unparsed ? { unparsed: u.unparsed } : {}),
      });
    }
  }
  return out;
}

function gemEntries(lua, snap) {
  const out = [];
  const seen = new Set();
  for (const g of list(lua.gems)) {
    if (!GEM_SEVERITY[g.code]) continue;
    seen.add(`${g.group}:${g.gem_index}`);
    out.push({
      kind: 'gem',
      code: g.code,
      severity: GEM_SEVERITY[g.code],
      group: g.group,
      gem_index: g.gem_index,
      name: clean(g.name),
      support: !!g.support,
      skill: clean(g.skill),
      ...(g.message ? { pob_message: g.message } : {}),
    });
  }
  // The snapshot's own list (the bridge reads it when the build loads): the same gems, kept in case the two differ.
  for (const g of list(snap.unrecognized_gems)) {
    if (seen.has(`${g.group}:${g.gem_index}`)) continue;
    out.push({ kind: 'gem', code: 'UNKNOWN_GEM', severity: 'missing', group: g.group, gem_index: g.gem_index, name: clean(g.name), support: false, skill: null, ...(g.message ? { pob_message: g.message } : {}) });
  }
  return out;
}

/** Skill groups that are in the build file and PoB2 did not keep (a merged one is counted in the group it joined). */
function groupEntries(snap) {
  const out = [];
  for (const u of list(snap.skill_groups?.unloaded)) {
    if (u.reason === 'MERGED') continue;
    out.push({
      kind: 'skill_group',
      code: 'GROUP_NOT_LOADED',
      severity: 'missing',
      reason: u.reason,
      file_position: u.file_position,
      name: clean(u.label) || clean(u.gems?.[0]?.name),
      gems: list(u.gems).map((g) => g.name).filter(Boolean),
      ...(u.source ? { granted_by: u.source } : {}),
    });
  }
  return out;
}

function customEntries(lua) {
  const out = [];
  for (const block of list(lua.custom_modifiers)) {
    const where = { block: clean(block.title) || 'Default', origin: block.origin || 'build' };
    if (block.enabled === false) {
      out.push({ kind: 'custom_modifier', code: 'CUSTOM_BLOCK_DISABLED', severity: 'inactive', ...where, lines_total: list(block.lines).length });
      continue;
    }
    for (const l of list(block.lines)) {
      if (l.status === 'recognized') continue;
      out.push({ kind: 'custom_modifier', code: 'CUSTOM_MODIFIER_NOT_READ', severity: 'line', reason: l.reason || 'NOT_RECOGNIZED', ...where, line: l.line, ...(l.unparsed ? { unparsed: l.unparsed } : {}) });
    }
  }
  return out;
}

function questEntries(snap) {
  const q = snap.quest_rewards;
  if (!q || q.code !== 'QUEST_REWARDS_NOT_ALLOCATED') return [];
  return [{ kind: 'quest_rewards', code: q.code, severity: 'missing', rewards: q.rewards ?? null, tree_version: q.tree_version ?? null, pob_version: q.pob_version ?? null }];
}

/** The entries of one build, from the bridge's answer and the snapshot (pure: the fake-engine test calls it). */
function entriesOf(snap, lua, xml) {
  const notLoaded = itemsNotLoaded(xml, lua);
  const entries = [...itemEntries(lua, notLoaded), ...gemEntries(lua, snap), ...groupEntries(snap), ...passiveEntries(lua), ...questEntries(snap), ...customEntries(lua)];
  entries.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || (KIND_RANK[a.kind] ?? 99) - (KIND_RANK[b.kind] ?? 99));
  return { entries, fileCompared: notLoaded.checked };
}

function summaryOf(entries) {
  const summary = { total: entries.length, missing: 0, line: 0, inactive: 0, by_kind: {} };
  for (const e of entries) {
    summary[e.severity] += 1;
    summary.by_kind[e.kind] = (summary.by_kind[e.kind] || 0) + 1;
  }
  return summary;
}

async function listNotCalculated(ctx, args = {}) {
  const engine = C.engineOf(ctx);
  const snap = await engine.snapshot(args.build, { revision: args.revision });
  const t0 = Date.now();
  const call = await engine.lua('not_calculated', {}, { build: snap.build.id, revision: snap.revision.id });
  const lua = call.result || {};
  let xml = null;
  try {
    xml = engine.builds?.readXml ? engine.builds.readXml(snap.build.id, snap.revision.id).xml : null;
  } catch {
    xml = null; // without the file the list still holds; items PoB2 could not load are then not checked
  }
  const { entries, fileCompared } = entriesOf(snap, lua, xml);
  const summary = summaryOf(entries);
  const items = list(lua.items);
  const warnings = [];
  if (summary.missing) warnings.push(`NOT_CALCULATED_MISSING: ${summary.missing} thing${summary.missing === 1 ? ' is' : 's are'} in the build and not in PoB2's numbers at all (entries with severity 'missing'). Tell the player before reading any number of this build.`);
  const planner = snap.build?.planner ? true : false;
  return C.envelope(
    snap,
    {
      summary,
      entries: entries.slice(0, MAX_ENTRIES),
      ...(entries.length > MAX_ENTRIES ? { entries_more: entries.length - MAX_ENTRIES } : {}),
      checked: {
        items_equipped: items.length,
        item_lines: items.reduce((n, r) => n + (Number(r.lines_total) || 0), 0),
        passives_allocated: Number(lua.passives_allocated) || 0,
        gems: Number(lua.gems_total) || 0,
        custom_modifier_blocks: list(lua.custom_modifiers).length,
        // false: this revision's file could not be read, so an item PoB2 failed to load is not detected.
        file_compared: fileCompared,
        weapon_set: lua.weapon_set ?? null,
      },
      complete: false,
      // A build made from Build Planner files: what the file listed and PoB2 does not have was reported when it was
      // imported (planner.stages[].left_out of import_build) and is not stored with the build.
      not_covered: [...NOT_COVERED, ...(planner ? ['PLANNER_LEFT_OUT_AT_IMPORT'] : [])],
      note: "Not calculated means PoB2 did not count it, never that it does not work in the game. The list covers what PoB2 itself marks as unread or unused; a line it read may still have no effect, so the list is not complete.",
      time_ms: Date.now() - t0,
    },
    warnings,
  );
}

module.exports = { listNotCalculated, entriesOf, summaryOf, socketsOf, slotsOf, itemsNotLoaded, NOT_COVERED };
