'use strict';
/**
 * Campaign quest rewards across the PoB2 change of model (docs/decisoes.md D36, docs/copiloto/build-lab.md §4.6).
 *
 * Up to PoB2 0.26.0 the permanent quest rewards (resistances, Spirit, life...) were options of the Configuration tab:
 * the fixed ones counted unless the player unticked them, the ones with a choice were a list saved in the build.
 * From 0.27.0 on they are passive tree nodes (isQuestReward, free to allocate) of the newest tree, the Configuration
 * options are gone and PoB2 converts nothing when it opens an older build: the rewards silently stop counting.
 *
 * This module tells which model the PoB2 folder in use has (by what its files hold, not by its version number),
 * whether a build is missing its rewards there, and writes the equivalent into the build file: the quest nodes when
 * the build's tree has them, else a custom modifier group with the same lines the old Configuration tab applied
 * (PoB2 reads both with its own parser). Pure Node: files and text only, PoB2 never runs here. The numbers before
 * and after come from the engine (engine.cjs applyQuestRewards).
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseLuaTable } = require('../../pob/lua-table.cjs');
const { decodeXml, escapeXmlText } = require('./xml.cjs');

const CODE_NOT_COUNTED = 'QUEST_REWARDS_NOT_ALLOCATED';
const CODE_TWICE = 'QUEST_REWARDS_COUNTED_TWICE';

/** Title of the custom modifier group this app writes; also how a build already corrected is recognized. */
const BLOCK_TITLE = 'Quest rewards (Lodestar)';

const TREE_VERSION_RE = /^\d+_\d+$/;
const MAX_TREE_BYTES = 64 * 1024 * 1024;
const LEGACY_PREFIX = 'quest';

/**
 * What the Configuration tab of PoB2 up to 0.26.0 counted with nothing saved in the build: its ticked-by-default
 * quest options, as [input name, modifier line]. Needed because a build file only records what differs from the
 * default. Observed in PoB2 0.26.0 (Modules/ConfigOptions.lua builds the name as "quest" + act + area + quest).
 */
const LEGACY_DEFAULTS = Object.freeze([
  ['questAct 1ClearfellBeira', '+10% to Cold Resistance'],
  ['questAct 1FreythornKing In The Mists', '+30 to Spirit'],
  ['questAct 1Ogham ManorCandlemass', '+20 to maximum Life'],
  ['questAct 2Spires of DesharSisters of Garukhan Shrine', '+10% to Lightning Resistance'],
  ['questAct 3Azak BogIgnagduk', '+30 to Spirit'],
  ["questAct 3Jiquani's MachinariumBlackjaw", '+10% to Fire Resistance'],
  ['questAct 4Eye of HinekoraSilent Hall', '5% increased Maximum Mana'],
  ['questInterlude 2Khari CrossingMolten Shrine', '5% increased maximum Life'],
  ['questInterlude 3Kriar VillageLythara', '+40 to Spirit'],
]);
const LEGACY_DEFAULT_KEYS = new Set(LEGACY_DEFAULTS.map(([k]) => k));

/**
 * When each campaign quest reward is reached: the area level of its quest, as [input name, area level, options].
 * PoB2 0.27.0 and newer has the rewards as tree nodes with no act or area on them, so the progression by level
 * (planner/milestones.cjs) needs this to know which rewards a character of a given level already has. Observed in
 * PoB2 0.26.0 (Data/QuestRewards.lua: AreaLevel and Options of the entries with a Configuration option); options are
 * listed only for the rewards with a choice (the fixed ones have their line in LEGACY_DEFAULTS). Game data of Grinding
 * Gear Games, used to match a node by its modifier lines, never shown.
 */
const LEGACY_AREA_LEVELS = Object.freeze([
  ['questAct 1ClearfellBeira', 2],
  ['questAct 1FreythornKing In The Mists', 11],
  ['questAct 1Ogham ManorCandlemass', 15],
  ['questAct 2Valley of the TitansMedallion', 26, ['30% increased Charm Charges Gained\n+1 Charm Slot', '30% increased Charm Effect Duration\n+1 Charm Slot']],
  ['questAct 2Spires of DesharSisters of Garukhan Shrine', 30],
  ['questAct 3Venom CryptsVenom Draught', 35, ['25% increased Stun Threshold', '30% increased Elemental Ailment Threshold', '25% increased Mana Regeneration Rate']],
  ['questAct 3Azak BogIgnagduk', 36],
  ["questAct 3Jiquani's MachinariumBlackjaw", 37],
  ['questAct 4Eye of HinekoraSilent Hall', 51],
  ['questAct 4Eye of HinekoraTribal Medicine', 51, ['30% increased Global Armour, Evasion and Energy Shield', '+15% of Armour also applies to Elemental Damage\nGain Deflection Rating equal to 12% of Evasion Rating\n12% faster start of Energy Shield Recharge']],
  ['questAct 4Abandoned PrisonGoddess of Justice', 51, ['30% increased Life Recovery from Flasks', '30% increased Mana Recovery from Flasks']],
  ["questAct 4Halls Of The DeadTawhoa's Test", 52, ['+5 to Dexterity', '+5% to Lightning Resistance']],
  ["questAct 4Halls Of The DeadTasalio's Test", 52, ['+5 to Intelligence', '+5% to Cold Resistance']],
  ["questAct 4Halls Of The DeadNgamahu's Test", 52, ['+5 to Strength', '+5% to Fire Resistance']],
  ['questInterlude 2Khari CrossingMolten Shrine', 61],
  ['questInterlude 3Kriar VillageLythara', 61],
  ['questInterlude 2QimahSeven Pillars', 63, ['+5% to all Elemental Resistances', '3% increased Movement Speed', '15% increased Global Armour, Evasion and Energy Shield', '20% increased Presence Area Of Effect', '12% increased Cooldown Recovery Rate', '+5 to all Attributes']],
]);
const AREA_LEVEL_OF = new Map(LEGACY_AREA_LEVELS.map(([k, l]) => [k, l]));

// ---- PoB2 folder: which model it has -------------------------------------------------------------------------------

const catalogCache = new Map();

function treeFileOf(dir) {
  // PoB2 itself loads tree.lua; tree.json is only there for other tools.
  for (const name of ['tree.lua', 'tree.json']) {
    const file = path.join(dir, name);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

function versionOrder(a, b) {
  const [a1, a2] = a.split('_').map(Number);
  const [b1, b2] = b.split('_').map(Number);
  return a1 - b1 || a2 - b2;
}

function questNodesOf(file) {
  if (fs.statSync(file).size > MAX_TREE_BYTES) return [];
  const text = fs.readFileSync(file, 'utf8');
  if (!text.includes('isQuestReward')) return [];
  const tree = file.endsWith('.lua') ? parseLuaTable(text) : JSON.parse(text);
  const out = [];
  for (const n of Object.values(tree?.nodes || {})) {
    if (!n || !n.isQuestReward) continue;
    const id = Number(n.skill);
    if (!Number.isInteger(id)) continue;
    const list = (v) => (Array.isArray(v) ? v : Object.values(v || {})).map((s) => String(s)).filter(Boolean);
    const options = (Array.isArray(n.options) ? n.options : Object.values(n.options || {}))
      .map((o) => ({ effect_id: Number(o?.effectId), name: String(o?.name || ''), stats: list(o?.stats) }))
      .filter((o) => Number.isInteger(o.effect_id));
    out.push({ id, name: String(n.name || ''), stats: list(n.stats), options, free: !!n.isFreeAllocate });
  }
  return out.sort((a, b) => a.id - b.id);
}

/**
 * The quest reward model of a PoB2 program folder (the one with Data/ and TreeData/):
 *   has_config   Data/QuestRewards.lua is there: the Configuration tab counts the rewards (PoB2 up to 0.26.0)
 *   trees        { treeVersion: [{ id, name, stats, options: [{ effect_id, name, stats }], free }] } quest nodes
 *   quest_trees  the tree versions that have them (oldest first)
 * Cached by the size and date of the files read; null when the folder cannot be read.
 */
function questCatalog(programPath) {
  const program = String(programPath || '');
  if (!program) return null;
  try {
    const treeDir = path.join(program, 'TreeData');
    const versions = fs
      .readdirSync(treeDir)
      .filter((n) => TREE_VERSION_RE.test(n))
      .sort(versionOrder);
    const files = versions.map((v) => [v, treeFileOf(path.join(treeDir, v))]).filter(([, f]) => f);
    const hasConfig = fs.existsSync(path.join(program, 'Data', 'QuestRewards.lua'));
    const stamp = JSON.stringify([hasConfig, files.map(([v, f]) => [v, fs.statSync(f).size, fs.statSync(f).mtimeMs])]);
    const hit = catalogCache.get(program);
    if (hit && hit.stamp === stamp) return hit.value;
    const trees = {};
    for (const [v, f] of files) trees[v] = questNodesOf(f);
    const value = { has_config: hasConfig, trees, tree_versions: files.map(([v]) => v), quest_trees: files.map(([v]) => v).filter((v) => trees[v].length > 0) };
    catalogCache.set(program, { stamp, value });
    return value;
  } catch {
    return null;
  }
}

// ---- build file: what it says ---------------------------------------------------------------------------------------

function attrsOf(text) {
  const out = {};
  for (const m of String(text || '').matchAll(/([A-Za-z_][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]] = decodeXml(m[2] ?? m[3] ?? '');
  return out;
}

function escapeAttr(text) {
  return escapeXmlText(text).replace(/"/g, '&quot;');
}

/** Elements `tag` inside text[from, to): { attrs, start, openEnd, bodyStart, bodyEnd, end, selfClosing }. Not nested. */
function elementsOf(text, tag, from = 0, to = text.length) {
  const out = [];
  const open = new RegExp(`<${tag}\\b([^>]*?)(\\/?)>`, 'g');
  const close = `</${tag}>`;
  open.lastIndex = from;
  let m;
  while ((m = open.exec(text)) && m.index < to) {
    const openEnd = m.index + m[0].length;
    if (m[2]) {
      out.push({ attrs: attrsOf(m[1]), rawAttrs: m[1], start: m.index, openEnd, bodyStart: openEnd, bodyEnd: openEnd, end: openEnd, selfClosing: true });
      continue;
    }
    const bodyEnd = text.indexOf(close, openEnd);
    if (bodyEnd < 0 || bodyEnd > to) break;
    out.push({ attrs: attrsOf(m[1]), rawAttrs: m[1], start: m.index, openEnd, bodyStart: openEnd, bodyEnd, end: bodyEnd + close.length, selfClosing: false });
    open.lastIndex = bodyEnd + close.length;
  }
  return out;
}

function inputsOf(body) {
  const out = {};
  for (const m of String(body || '').matchAll(/<Input\b([^>]*?)\/?>/g)) {
    const a = attrsOf(m[1]);
    if (!a.name) continue;
    if (a.boolean !== undefined) out[a.name] = a.boolean === 'true';
    else if (a.number !== undefined && Number.isFinite(Number(a.number))) out[a.name] = Number(a.number);
    else if (a.string !== undefined) out[a.name] = a.string;
  }
  return out;
}

/** The configuration sets of the file, with where each one sits. A file older than config sets is one set. */
function configSetsOf(text) {
  const config = elementsOf(text, 'Config')[0];
  if (!config) return { config: null, sets: [] };
  const active = config.attrs.activeConfigSet || '1';
  const found = config.selfClosing ? [] : elementsOf(text, 'ConfigSet', config.bodyStart, config.bodyEnd);
  if (!found.length) return { config, sets: [{ id: '1', active: true, el: config, bare: true }] };
  const sets = found.map((el, i) => ({ id: el.attrs.id || String(i + 1), el, bare: false }));
  const hit = sets.find((s) => s.id === active) || sets[0];
  for (const s of sets) s.active = s === hit;
  return { config, sets };
}

function blockTitlesOf(text, el) {
  return el.selfClosing ? [] : elementsOf(text, 'CustomModifierBlock', el.bodyStart, el.bodyEnd).map((b) => ({ title: b.attrs.title || 'Default', enabled: b.attrs.enabled !== 'false' }));
}

function specsOf(text) {
  const tree = elementsOf(text, 'Tree')[0];
  if (!tree || tree.selfClosing) return [];
  const active = Number(tree.attrs.activeSpec) || 1;
  return elementsOf(text, 'Spec', tree.bodyStart, tree.bodyEnd).map((el, i) => ({
    index: i + 1,
    active: i + 1 === active,
    tree_version: el.attrs.treeVersion || '',
    nodes: String(el.attrs.nodes || '')
      .split(',')
      .map((n) => Number(n.trim()))
      .filter((n) => Number.isInteger(n) && n > 0),
    el,
  }));
}

/**
 * What the build file says about quest rewards, for the tree and the configuration set PoB2 will calculate:
 *   tree_version, allocated (node ids of the active tree), inputs (the active set's Configuration inputs),
 *   legacy_inputs (how many of them are quest options of the old model), corrected (this app's modifier group is
 *   there and enabled), specs, config_sets.
 */
function buildFacts(xml) {
  const text = String(xml || '');
  const specs = specsOf(text);
  const spec = specs.find((s) => s.active) || specs[0] || null;
  const { sets } = configSetsOf(text);
  const set = sets.find((s) => s.active) || null;
  const inputs = set ? inputsOf(text.slice(set.el.bodyStart, set.el.bodyEnd)) : {};
  const blocks = set ? blockTitlesOf(text, set.el) : [];
  return {
    tree_version: spec?.tree_version || '',
    allocated: spec ? spec.nodes : [],
    inputs,
    legacy_inputs: Object.keys(inputs).filter((k) => k.startsWith(LEGACY_PREFIX)).length,
    corrected: blocks.some((b) => b.title === BLOCK_TITLE && b.enabled),
    specs: specs.length,
    config_sets: sets.length,
  };
}

// ---- what the old Configuration tab counted -------------------------------------------------------------------------

const linesOf = (value) =>
  String(value || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

/**
 * The rewards the old Configuration tab applied for these inputs: the ticked-by-default ones (unless the file
 * unticked them) and the choices the file holds. { rewards: [{ key, lines, origin: 'default'|'choice' }], skipped }.
 */
function legacyRewards(inputs = {}) {
  const rewards = [];
  const skipped = [];
  for (const [key, line] of LEGACY_DEFAULTS) {
    if (inputs[key] === false) skipped.push({ key, reason: 'unticked' });
    else rewards.push({ key, lines: [line], origin: 'default' });
  }
  for (const [key, value] of Object.entries(inputs)) {
    if (!key.startsWith(LEGACY_PREFIX) || LEGACY_DEFAULT_KEYS.has(key)) continue;
    if (typeof value !== 'string') continue;
    const lines = linesOf(value);
    if (!lines.length || value.trim() === 'None') continue;
    rewards.push({ key, lines, origin: 'choice' });
  }
  return { rewards, skipped };
}

// ---- assessment ------------------------------------------------------------------------------------------------------

/**
 * Whether the build's quest rewards are counted in this PoB2. null when they are (or when nothing can be said);
 * else { code, evidence, mode, tree_version, rewards, legacy_inputs }:
 *   QUEST_REWARDS_NOT_ALLOCATED  the PoB2 has the rewards as tree nodes, the build has none allocated and was not
 *     corrected. evidence: 'legacy_config' (the file holds quest options of the old Configuration tab), 'old_tree'
 *     (its tree version has no quest nodes: it is from before them), 'no_quest_nodes' (its tree has them, none is
 *     allocated). mode: how correct() writes them ('nodes' | 'custom_mods').
 *   QUEST_REWARDS_COUNTED_TWICE  the PoB2 still counts them in the Configuration tab and the build also carries
 *     this app's modifier group (a corrected revision opened in an older PoB2).
 */
function assess(catalog, facts) {
  if (!catalog || !facts) return null;
  const treeNodes = catalog.trees[facts.tree_version] || [];
  const base = { tree_version: facts.tree_version || null, legacy_inputs: facts.legacy_inputs };
  if (catalog.has_config) {
    return facts.corrected ? { code: CODE_TWICE, evidence: 'corrected_build', mode: null, rewards: legacyRewards(facts.inputs).rewards.length, ...base } : null;
  }
  if (!catalog.quest_trees.length || facts.corrected) return null;
  const ids = new Set(facts.allocated);
  if (treeNodes.some((n) => ids.has(n.id))) return null;
  const expected = legacyRewards(facts.inputs).rewards.length;
  if (!expected) return null;
  const evidence = facts.legacy_inputs > 0 ? 'legacy_config' : treeNodes.length ? 'no_quest_nodes' : 'old_tree';
  return { code: CODE_NOT_COUNTED, evidence, mode: treeNodes.length ? 'nodes' : 'custom_mods', rewards: expected, ...base };
}

// ---- plan ------------------------------------------------------------------------------------------------------------

// "Global" is only a scope word of PoB2's parser: the 0.26.0 option says "Global Armour...", the 1.0 node "Armour...".
const norm = (line) =>
  String(line || '')
    .toLowerCase()
    .replace(/\bglobal\s+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
const signature = (lines) => lines.map(norm).sort().join('\n');

/**
 * How the rewards the old Configuration tab counted are written for this build's tree:
 *   mode 'nodes'        each reward goes to the quest node with the same modifier lines (and, for a node with a
 *                       choice, the option with them). A reward with no such node is left out (unmatched).
 *   mode 'custom_mods'  the tree has no quest nodes: the lines go to a custom modifier group, as PoB2 parsed them.
 * rows: [{ key, origin, lines, node?: { id, name, effect_id?, option? } }], unmatched, skipped (unticked in the
 * file), extra_nodes (quest nodes of the tree the old Configuration tab had no equivalent for: left as they are).
 */
function plan(catalog, facts) {
  if (!catalog || !facts) return null;
  const treeNodes = catalog.trees[facts.tree_version] || [];
  const { rewards, skipped } = legacyRewards(facts.inputs);
  if (!treeNodes.length) {
    return { mode: 'custom_mods', rows: rewards.map((r) => ({ ...r })), unmatched: [], skipped, extra_nodes: [], lines: rewards.flatMap((r) => r.lines) };
  }
  const taken = new Set(facts.allocated);
  const rows = [];
  const unmatched = [];
  for (const r of rewards) {
    const want = signature(r.lines);
    let hit = null;
    for (const n of treeNodes) {
      if (taken.has(n.id)) continue;
      if (n.options.length) {
        const opt = n.options.find((o) => signature(o.stats) === want);
        if (opt) hit = { id: n.id, name: n.name, effect_id: opt.effect_id, option: opt.name };
      } else if (n.stats.length && signature(n.stats) === want) {
        hit = { id: n.id, name: n.name };
      }
      if (hit) break;
    }
    if (hit) {
      taken.add(hit.id);
      rows.push({ ...r, node: hit });
    } else unmatched.push({ ...r });
  }
  const used = new Set(rows.map((r) => r.node.id));
  const extra = treeNodes.filter((n) => !used.has(n.id) && !facts.allocated.includes(n.id)).map((n) => ({ id: n.id, name: n.name, choice: n.options.length > 0 }));
  return { mode: 'nodes', rows, unmatched, skipped, extra_nodes: extra, lines: [] };
}

// ---- when each reward is reached (progression by level) -------------------------------------------------------------

/**
 * The quest rewards a build counts in a PoB2 that has them as tree nodes, each with the area level of its quest, so
 * the progression by level can take off the ones of areas a character has not reached. null when the PoB2 still
 * counts them in the Configuration tab (the progression turns those options off itself) or nothing can be read.
 *   nodes  [{ id, name, area_level }]  quest nodes allocated in the active tree; matched to a reward of the old
 *          Configuration tab by their modifier lines (the same match as plan()); area_level null when no reward
 *          of the old tab has those lines (then the act is not known)
 *   block  [{ key, lines, area_level }] the rewards written in this app's custom modifier group (mode custom_mods)
 */
function rewardTimeline(catalog, xml) {
  if (!catalog || catalog.has_config || !catalog.quest_trees.length) return null;
  const facts = buildFacts(xml);
  const defaults = new Map(LEGACY_DEFAULTS);
  const entries = LEGACY_AREA_LEVELS.map(([key, level, options]) => ({ key, level, sigs: (options || [defaults.get(key)]).map((o) => signature(linesOf(o))) }));
  const used = new Set();
  const nodes = [];
  const allocated = new Set(facts.allocated);
  for (const n of catalog.trees[facts.tree_version] || []) {
    if (!allocated.has(n.id)) continue;
    const sigs = n.options.length ? n.options.map((o) => signature(o.stats)) : [signature(n.stats)];
    const hit = entries.find((e) => !used.has(e.key) && e.sigs.some((s) => sigs.includes(s)));
    if (hit) used.add(hit.key);
    nodes.push({ id: n.id, name: n.name, area_level: hit ? hit.level : null });
  }
  const block = facts.corrected ? legacyRewards(facts.inputs).rewards.map((r) => ({ key: r.key, lines: r.lines, area_level: AREA_LEVEL_OF.get(r.key) ?? null })) : [];
  return { nodes, block };
}

/** What a milestone of `level` takes off: { node_ids, lines, count, unknown: names kept because their act is not known }. */
function rewardsAbove(timeline, level) {
  if (!timeline) return { node_ids: [], lines: [], count: 0, unknown: [] };
  const nodesOff = timeline.nodes.filter((n) => n.area_level !== null && n.area_level > level);
  const rowsOff = timeline.block.filter((r) => r.area_level !== null && r.area_level > level);
  const unknown = [...timeline.nodes.filter((n) => n.area_level === null).map((n) => n.name), ...timeline.block.filter((r) => r.area_level === null).map((r) => r.lines.join(' / '))];
  return { node_ids: nodesOff.map((n) => n.id), lines: rowsOff.flatMap((r) => r.lines), count: nodesOff.length + rowsOff.length, unknown };
}

// ---- writing the build file ------------------------------------------------------------------------------------------

function applyEdits(text, edits) {
  let out = text;
  for (const e of edits.sort((a, b) => b.at - a.at)) out = out.slice(0, e.at) + e.insert + out.slice(e.at + (e.remove || 0));
  return out;
}

function customBlockXml(lines) {
  return `<CustomModifierBlock title="${escapeAttr(BLOCK_TITLE)}" enabled="true">${escapeXmlText(lines.join('\n'))}</CustomModifierBlock>`;
}

/**
 * The build file with its quest rewards written the way this PoB2 counts them; everything else stays byte for byte.
 * Custom modifiers: one group per configuration set, each from its own inputs. Nodes: in every tree spec whose tree
 * version has quest nodes and none of them allocated, from the active configuration set. Returns { xml, changed,
 * plan } (plan: what was written for the tree and set PoB2 calculates).
 */
function correct(xml, catalog) {
  const text = String(xml || '');
  const facts = buildFacts(text);
  const main = plan(catalog, facts);
  if (!catalog || !main) return { xml: text, changed: false, plan: main };
  const edits = [];

  // Custom modifier groups, for the sets whose tree cannot take nodes. With one tree for all sets (the usual file)
  // the active tree decides; a set is written only when the active tree has no quest nodes.
  if (main.mode === 'custom_mods') {
    const { config, sets } = configSetsOf(text);
    for (const set of sets) {
      const el = set.el;
      if (blockTitlesOf(text, el).some((b) => b.title === BLOCK_TITLE)) continue;
      const lines = legacyRewards(el.selfClosing ? {} : inputsOf(text.slice(el.bodyStart, el.bodyEnd))).rewards.flatMap((r) => r.lines);
      if (!lines.length) continue;
      const block = customBlockXml(lines);
      if (el.selfClosing) {
        const tag = set.bare ? 'Config' : 'ConfigSet';
        edits.push({ at: el.start, remove: el.end - el.start, insert: `<${tag}${el.rawAttrs.replace(/\s+$/, '')}>\n\t\t\t${block}\n\t\t</${tag}>` });
      } else {
        edits.push({ at: el.bodyEnd, insert: `\t${block}\n\t\t` });
      }
    }
    if (!config) return { xml: text, changed: false, plan: main };
  }

  if (main.mode === 'nodes') {
    for (const spec of specsOf(text)) {
      const p = spec.active ? main : plan(catalog, { ...facts, tree_version: spec.tree_version, allocated: spec.nodes });
      if (!p || p.mode !== 'nodes' || !p.rows.length) continue;
      const treeIds = new Set((catalog.trees[spec.tree_version] || []).map((n) => n.id));
      if (spec.nodes.some((id) => treeIds.has(id))) continue;
      const el = spec.el;
      const head = text.slice(el.start, el.openEnd);
      const ids = [...spec.nodes, ...p.rows.map((r) => r.node.id)].join(',');
      const nodesAttr = /\bnodes\s*=\s*"[^"]*"/;
      const newHead = nodesAttr.test(head) ? head.replace(nodesAttr, `nodes="${ids}"`) : head.replace(/(\/?>)$/, ` nodes="${ids}"$1`);
      const overrides = p.rows.filter((r) => r.node.effect_id !== undefined).map((r) => `<VariantOverride nodeId="${r.node.id}" effectId="${r.node.effect_id}"/>`);
      if (el.selfClosing) {
        const inner = overrides.length ? `\n\t\t\t<Overrides>\n\t\t\t\t${overrides.join('\n\t\t\t\t')}\n\t\t\t</Overrides>\n\t\t` : '';
        edits.push({ at: el.start, remove: el.end - el.start, insert: `${newHead.replace(/\s*\/>$/, '>')}${inner}</Spec>` });
        continue;
      }
      edits.push({ at: el.start, remove: head.length, insert: newHead });
      if (!overrides.length) continue;
      const ov = elementsOf(text, 'Overrides', el.bodyStart, el.bodyEnd)[0];
      if (!ov) edits.push({ at: el.bodyEnd, insert: `\t<Overrides>\n\t\t\t\t${overrides.join('\n\t\t\t\t')}\n\t\t\t</Overrides>\n\t\t` });
      else if (ov.selfClosing) edits.push({ at: ov.start, remove: ov.end - ov.start, insert: `<Overrides>\n\t\t\t\t${overrides.join('\n\t\t\t\t')}\n\t\t\t</Overrides>` });
      else edits.push({ at: ov.bodyStart, insert: `\n\t\t\t\t${overrides.join('\n\t\t\t\t')}` });
    }
  }

  if (!edits.length) return { xml: text, changed: false, plan: main };
  return { xml: applyEdits(text, edits), changed: true, plan: main };
}

/** The line every tool answer carries for the model (English, "CODE: sentence"), or null. */
function warningLine(a, pobVersion) {
  if (!a) return null;
  const v = pobVersion || '?';
  if (a.code === CODE_TWICE) {
    return `${CODE_TWICE}: this revision carries the quest reward modifier group written for PoB2 0.27.0 or newer ("${BLOCK_TITLE}"), but PoB2 ${v} still counts the campaign quest rewards in its Configuration tab: they are counted twice here, so life, resistances and Spirit show higher than in the game. Tell the player; restore_revision to the revision before that correction gives the right numbers in this PoB2.`;
  }
  const why =
    a.evidence === 'legacy_config'
      ? 'the build was saved before PoB2 0.27.0, with the campaign quest rewards in the Configuration tab'
      : a.evidence === 'old_tree'
        ? `the build uses passive tree ${a.tree_version || '?'}, from before PoB2 0.27.0, when the campaign quest rewards came from the Configuration tab`
        : a.legacy === false
          ? 'no quest reward node of the passive tree is allocated (the build is not from before PoB2 0.27.0: the nodes were never taken or were taken off)'
          : 'no quest reward node of the passive tree is allocated, as in a build saved before PoB2 0.27.0';
  return `${CODE_NOT_COUNTED}: ${why}. PoB2 ${v} counts those rewards as passive tree nodes and converts nothing, so they are NOT counted: life, resistances and Spirit show lower than in the game (and Spirit may look over-reserved). Tell the player this is the reason and offer apply_quest_rewards (it measures before and after, and saves a new revision only with save: true).`;
}

module.exports = { questCatalog, buildFacts, legacyRewards, assess, plan, correct, warningLine, rewardTimeline, rewardsAbove, CODE_NOT_COUNTED, CODE_TWICE, BLOCK_TITLE, LEGACY_DEFAULTS, LEGACY_AREA_LEVELS };
