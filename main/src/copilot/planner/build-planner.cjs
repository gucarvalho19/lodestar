'use strict';
/**
 * Path of Exile 2 in-game Build Planner files (.build): JSON with one "Build" object, format version 1 (experimental),
 * documented by GGG at https://www.pathofexile.com/developer/docs/game (the game watches
 * Documents/My Games/Path of Exile 2/BuildPlanner).
 *
 * The content comes from PoB2's own exporter (Modules/BuildExportPoE2.lua, PoB2 >= 0.24) through the engine
 * (copilot_bridge.lua export_build_planner): one loadout per file (tree, skill set, item set), no level data. The only
 * thing added here is optional level_interval on passives, taken from a progression plan.
 *
 * Writing goes through saveBuildPlannerFile only: it needs confirm: true (the player said yes), never replaces a file
 * without overwrite: true, and keeps a backup of what it replaces.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const C = require('../optimize/common.cjs');
const { CopilotError, CODES } = require('../errors.cjs');
const { atomicWrite } = require('../store/json-store.cjs');
const { createPlanStore } = require('./plan-store.cjs');

const FORMAT_DOC = 'https://www.pathofexile.com/developer/docs/game';
const MAX_CONTENT_BYTES = 2 * 1024 * 1024;
const GAME_SUBDIR = ['My Games', 'Path of Exile 2'];

const LIMITATIONS = [
  'One loadout per file: one passive tree, one skill set and one item set (PoB2 exporter).',
  'No gem levels in the format: PoB2 writes "Level N[, Q% Quality]" in additional_text.',
  'Meta gems are not supported by the game (official format page).',
  'Items are hints (inventory slot text), not items the game can equip.',
  'Format version 1 is marked experimental by GGG.',
];

/** Same rule as PoB2's exporter (safeFilename) plus the extension. */
function safeFileName(name) {
  let n = String(name || '').trim() || 'Unnamed';
  n = n.replace(/[\\/:*?"<>|\x00-\x1f]/g, '-');
  if (!/\.build$/i.test(n)) n += '.build';
  if (n === '.build' || n.startsWith('..')) n = `Unnamed${n.startsWith('.') ? '' : '-'}${n}`;
  return n.slice(0, 200);
}

/** Where the game looks for .build files, first the Documents folder that already has the game's folder. */
function plannerDirCandidates(env = process.env, homedir = os.homedir()) {
  const out = [];
  if (env.LODESTAR_BUILDPLANNER_DIR) out.push({ dir: path.resolve(env.LODESTAR_BUILDPLANNER_DIR), from: 'LODESTAR_BUILDPLANNER_DIR' });
  const home = env.USERPROFILE || homedir;
  if (home) out.push({ dir: path.join(home, 'Documents', ...GAME_SUBDIR, 'BuildPlanner'), from: 'Documents' });
  for (const key of ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial']) {
    if (env[key]) out.push({ dir: path.join(env[key], 'Documents', ...GAME_SUBDIR, 'BuildPlanner'), from: `${key} Documents` });
  }
  return out;
}

function resolvePlannerDir(env = process.env, homedir = os.homedir()) {
  const candidates = plannerDirCandidates(env, homedir);
  const withGame = candidates.find((c) => c.from === 'LODESTAR_BUILDPLANNER_DIR' || fs.existsSync(path.dirname(c.dir)));
  const pick = withGame || candidates[0] || null;
  return {
    dir: pick ? pick.dir : null,
    from: pick ? pick.from : null,
    game_folder_exists: pick ? fs.existsSync(path.dirname(pick.dir)) : false,
    dir_exists: pick ? fs.existsSync(pick.dir) : false,
    candidates: candidates.map((c) => c.dir),
  };
}

function parseContent(content) {
  const text = String(content || '');
  if (!text.trim()) throw new CopilotError(CODES.INVALID_ARGS, 'content is empty.');
  if (Buffer.byteLength(text, 'utf8') > MAX_CONTENT_BYTES) throw new CopilotError(CODES.INVALID_ARGS, 'content is larger than 2 MB.');
  let obj;
  try {
    obj = JSON.parse(text);
  } catch (err) {
    throw new CopilotError(CODES.INVALID_ARGS, `content is not JSON: ${err.message}`);
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new CopilotError(CODES.INVALID_ARGS, 'content must be one Build object.');
  if (typeof obj.name !== 'string' || !obj.name.trim()) throw new CopilotError(CODES.INVALID_ARGS, 'Build.name (string) is required.');
  for (const k of ['passives', 'skills', 'inventory_slots']) {
    if (obj[k] !== undefined && !Array.isArray(obj[k])) throw new CopilotError(CODES.INVALID_ARGS, `Build.${k} must be an array.`);
  }
  return obj;
}

function summarize(obj) {
  const skills = Array.isArray(obj.skills) ? obj.skills : [];
  return {
    name: obj.name,
    ascendancy: obj.ascendancy || null,
    passives: Array.isArray(obj.passives) ? obj.passives.length : 0,
    passives_with_level_interval: Array.isArray(obj.passives) ? obj.passives.filter((p) => p && typeof p === 'object' && p.level_interval !== undefined).length : 0,
    skills: skills.length,
    supports: skills.reduce((n, s) => n + (Array.isArray(s?.support_skills) ? s.support_skills.length : 0), 0),
    inventory_slots: Array.isArray(obj.inventory_slots) ? obj.inventory_slots.length : 0,
  };
}

/**
 * level_interval [level, 100] on the passives the plan schedules. The file names passives by their game string id;
 * passiveIds (string id -> node id, from the engine) links them to the plan, which keeps node ids.
 */
function applyPlanLevels(obj, plan, passiveIds = {}) {
  const levelById = new Map();
  for (const c of plan.checkpoints || []) {
    for (const n of c.passives?.new || []) if (!levelById.has(n.id)) levelById.set(n.id, c.level_from);
  }
  let applied = 0;
  obj.passives = (obj.passives || []).map((p) => {
    const entry = typeof p === 'string' ? { id: p } : { ...p };
    const lvl = levelById.get(passiveIds[entry.id]);
    if (lvl === undefined) return p;
    applied += 1;
    return { ...entry, level_interval: [lvl, 100] };
  });
  return applied;
}

async function exportBuildPlanner(ctx, args = {}, { env = process.env, homedir = os.homedir() } = {}) {
  const engine = C.engineOf(ctx);
  const meta = engine.getBuild(args.build);
  const name = String(args.name || meta.name || 'Unnamed').slice(0, 120);
  const out = await engine.lua(
    args.convert_tree ? 'export_build_planner_convert' : 'export_build_planner',
    {
      ...(args.convert_tree ? { convert_tree: args.convert_tree } : {}),
      name,
      author: args.author,
      description: args.description,
      tree_set: args.tree_set,
      skill_set: args.skill_set,
      item_set: args.item_set,
      use_generated_item_text: args.use_generated_item_text !== false,
    },
    { build: args.build, revision: args.revision },
  );
  const r = out.result;
  let content = r.json;
  const warnings = [];
  let plan = null;
  if (args.plan) {
    plan = createPlanStore(C.storeOf(ctx)).get(args.plan);
    if (plan.build?.id !== out.meta.id) warnings.push(`PLAN_OTHER_BUILD: plan '${plan.id}' was made for build '${plan.build?.id}'.`);
    const obj = JSON.parse(content);
    const applied = applyPlanLevels(obj, plan, r.passive_ids || {});
    content = JSON.stringify(obj, null, 2);
    warnings.push(`LEVEL_INTERVALS_FROM_PLAN: ${applied} passives got level_interval [level, 100] from plan '${plan.id}' (heuristic order; not from PoB2).`);
  }
  const obj = parseContent(content);
  const exported = Array.isArray(obj.passives) ? obj.passives.length : 0;
  if (r.converted) {
    warnings.push(`TREE_CONVERTED: PoB2 converted the passive tree from ${r.converted.from} to ${r.converted.to} for this file; ${r.converted.passives_after} of ${r.converted.passives_before} passives kept (the saved build is unchanged).`);
  }
  if (r.passive_ids_equal_names > 0) {
    warnings.push(`PASSIVE_IDS_ARE_NAMES: in this PoB2 version the ${r.tree_version} tree data uses node names as passive ids (${r.passive_ids_equal_names} passives, e.g. "Attack Speed" instead of an id like "lightning14"; PoB2 issue #2728, https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/issues/2728, seen in PoB2 0.25.0 and gone in 0.26.0). The game will probably not recognize them. Tell the player to update Path of Building 2; meanwhile trees 0_4 and 0_5 carry real ids (convert_tree "0_5"), if that tree matches the game.`);
  }
  if (r.passives_without_game_id > 0 && exported === 0) {
    warnings.push(`TREE_WITHOUT_GAME_IDS: passive tree ${r.tree_version} has no passive ids in PoB2, so 0 of ${r.main_passives_in_tree} passives went into the file. Ask the player, then call again with convert_tree (PoB2's own conversion, some passives may be dropped): "latest" (${r.latest_tree_version}) is the newest tree; an older one with ids, like "0_5", only if that is the tree the player's game uses.`);
  } else if (r.passives_without_game_id > 0) {
    warnings.push(`PASSIVES_WITHOUT_GAME_ID: ${r.passives_without_game_id} allocated passives have no game id and are not in the file.`);
  }
  const unknownGems = Array.isArray(r.unrecognized_gems) ? r.unrecognized_gems : [];
  if (unknownGems.length) {
    warnings.push(`UNRECOGNIZED_GEMS_NOT_EXPORTED: ${unknownGems.length} gem(s) of this skill set are not in this PoB2 version and are not in the file: ${unknownGems.map((g) => `'${g.name}' (skill group ${g.group}, gem ${g.gem_index})`).join(', ')}. The game data changed since the build was saved (gem renamed, merged or removed).`);
  }
  const where = resolvePlannerDir(env, homedir);
  if (!where.game_folder_exists) warnings.push('GAME_FOLDER_NOT_FOUND: Documents/My Games/Path of Exile 2 was not found; pass directory to save_build_planner_file.');
  const fileName = safeFileName(r.file_name || name);
  return {
    build: { id: out.meta.id, name: out.meta.name, revision: out.rev.id },
    file_name: fileName,
    suggested_path: where.dir ? path.join(where.dir, fileName) : null,
    default_dir: where.dir,
    game_folder_exists: where.game_folder_exists,
    file_exists: where.dir ? fs.existsSync(path.join(where.dir, fileName)) : false,
    summary: summarize(obj),
    selection: r.selection,
    tree: { version: r.tree_version, latest: r.latest_tree_version, available: r.tree_versions || [], main_passives_in_tree: r.main_passives_in_tree, passives_in_file: exported, passive_ids_equal_names: r.passive_ids_equal_names || 0, ...(r.converted ? { converted: r.converted } : {}) },
    sets: r.sets,
    unrecognized_gems: unknownGems,
    content,
    exporter: 'PoB2 Modules/BuildExportPoE2.lua (Path of Building Community PoE2), through the copilot engine',
    format: { name: 'Build', version: '1 (experimental)', doc: FORMAT_DOC },
    limitations: LIMITATIONS,
    next_step: 'Nothing was written. To put the file in the game folder, ask the player and call save_build_planner_file with confirm: true.',
    warnings,
    source: out.source,
    as_of: out.as_of,
  };
}

function backupExisting(ctx, target) {
  const store = C.storeOf(ctx);
  if (!store) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const rel = `planner-backups/${stamp}-${path.basename(target)}`;
  store.writeText(rel, fs.readFileSync(target, 'utf8'));
  return store.resolve(rel);
}

function saveBuildPlannerFile(ctx, args = {}, { env = process.env, homedir = os.homedir() } = {}) {
  if (args.confirm !== true) {
    throw new CopilotError(CODES.INVALID_ARGS, 'Writing to the game folder needs the player\'s confirmation: ask first, then call again with confirm: true.', { reason: 'CONFIRMATION_REQUIRED' });
  }
  const obj = parseContent(args.content);
  const fileName = safeFileName(args.file_name || obj.name);
  let dir;
  if (args.directory) {
    if (!path.isAbsolute(String(args.directory))) throw new CopilotError(CODES.INVALID_ARGS, 'directory must be an absolute path.');
    dir = path.resolve(String(args.directory));
    if (!fs.existsSync(dir)) throw new CopilotError(CODES.NOT_FOUND, `Folder not found: ${dir}`);
  } else {
    const where = resolvePlannerDir(env, homedir);
    if (!where.dir || !where.game_folder_exists) {
      throw new CopilotError(CODES.UNAVAILABLE, 'The game folder (Documents/My Games/Path of Exile 2) was not found; pass directory with the BuildPlanner folder.', { candidates: where.candidates });
    }
    dir = where.dir;
    // The game creates My Games/Path of Exile 2; only the BuildPlanner folder inside it may be missing.
    if (!where.dir_exists) fs.mkdirSync(dir);
  }
  const target = path.join(dir, fileName);
  if (path.dirname(target) !== dir) throw new CopilotError(CODES.INVALID_ARGS, 'Invalid file name.');
  const exists = fs.existsSync(target);
  if (exists && args.overwrite !== true) {
    const st = fs.statSync(target);
    throw new CopilotError(CODES.CONFLICT, `A file named '${fileName}' already exists in the BuildPlanner folder. Ask the player before replacing it, then call again with overwrite: true (a backup is kept).`, {
      path: target,
      existing_bytes: st.size,
      existing_modified: st.mtime.toISOString(),
    });
  }
  const backup = exists ? backupExisting(ctx, target) : null;
  const text = JSON.stringify(obj, null, 2);
  atomicWrite(target, text);
  return {
    path: target,
    bytes: Buffer.byteLength(text, 'utf8'),
    overwritten: exists,
    ...(backup ? { backup_path: backup } : {}),
    summary: summarize(obj),
    note: 'The game watches the BuildPlanner folder and loads new .build files (official format page).',
    format: { name: 'Build', version: '1 (experimental)', doc: FORMAT_DOC },
    as_of: new Date().toISOString(),
  };
}

module.exports = { exportBuildPlanner, saveBuildPlannerFile, resolvePlannerDir, plannerDirCandidates, safeFileName, parseContent, applyPlanLevels, LIMITATIONS, FORMAT_DOC };
