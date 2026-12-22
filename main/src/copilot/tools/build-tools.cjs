'use strict';
/**
 * Build tools of the copilot: import and manage PoB2 builds, read their numbers and simulate changes.
 * Every number comes from the PoB2 engine (services.engine); results carry source, as_of, assumptions and warnings.
 * Descriptions are written for the model (English); errors are CopilotError.
 */
const { CopilotError, CODES } = require('../errors.cjs');
const { parseItem } = require('../../pob/pob-build-data.cjs');
const skillGroups = require('../engine/skill-groups.cjs');
const plannerFile = require('../engine/planner-file.cjs');
const { readZip, ZipError } = require('../engine/zip-read.cjs');

const MAIN_SLOTS = ['Weapon 1', 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2', 'Belt'];
const VERDICT_ORDER = { MEANINGFUL_UPGRADE: 0, MINOR_UPGRADE: 1, SIDEGRADE: 2, UNCERTAIN: 3, MINOR_DOWNGRADE: 4, MEANINGFUL_DOWNGRADE: 5, NOT_VIABLE: 6, NOT_EVALUATED: 7 };

// ---- schema fragments -------------------------------------------------------------------------------------------------
const BUILD = { type: 'string', minLength: 1, maxLength: 200, description: 'Build id or name (see list_builds). Omit to use the active build.' };
const REVISION = { type: 'string', pattern: '^r[1-9][0-9]{0,5}$', description: 'Revision id (r1, r2...). Omit for the current revision.' };
const BUILD_REF = { type: 'object', properties: { build: BUILD, revision: REVISION }, additionalProperties: false };
// What a build is to the player (docs/decisoes.md D40); the engine keeps the same list.
const ROLES = ['reference', 'character'];
const obj = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

// ---- helpers ----------------------------------------------------------------------------------------------------------
function engineOf(ctx) {
  const engine = ctx?.services?.engine;
  if (!engine) throw new CopilotError(CODES.UNAVAILABLE, 'The PoB2 simulation engine is not available.');
  return engine;
}

const round = (v, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const cleanLabel = (s) => String(s || '').replace(/^[-\s]+|[-\s]+$/g, '').trim();
const noneToNull = (v) => (v === undefined || v === null || v === '' || v === 'None' ? null : v);
// Equipment and parse_item names come as "Name, Base" for rares and uniques.
const itemName = (name, base) => {
  const n = String(name || '').split(',')[0].trim();
  return n && n !== '?' && n !== base ? n : null;
};

function mainSkillName(info = {}) {
  const id = info.main_skill_identity || {};
  return cleanLabel(id.display_label) || cleanLabel(id.skill_name) || cleanLabel(info.main_skill) || (Array.isArray(id.gems) ? id.gems[0] : null) || null;
}

/** Whether PoB2 counts each skill group of the file in Full DPS and why (engine/full-dps.cjs); null where unknown. */
/**
 * A tool's `group` argument: a group number from list_skills. A `file:N` reference (a group of the build file PoB2 does
 * not calculate) or anything else is refused with the reason, never sent to another group.
 */
function groupArg(snap, value) {
  const why = skillGroups.refusal(value, snap.skill_groups);
  if (why) throw new CopilotError(CODES.INVALID_ARGS, why.message, { reason: why.reason, group: why.group, ...(why.not_loaded ? { not_loaded: why.not_loaded } : {}), ...(why.use ? { use: why.use } : {}) });
  return value;
}

function buildRef(snap) {
  return { id: snap.build.id, name: snap.build.name, revision: snap.revision.id };
}

function headline(engine, snap) {
  const m = engine.helpers.metrics;
  const raw = snap.raw;
  const primary = m.primaryMetric(snap.info, raw);
  return {
    class: snap.info.class || snap.build.class || null,
    ascendancy: noneToNull(snap.info.ascendancy) || noneToNull(snap.build.ascendancy),
    level: m.num(raw, 'CharacterLevel'),
    main_skill: mainSkillName(snap.info),
    primary_dps: { field: primary.field, value: round(primary.value, 1), confidence: primary.confidence, ...(primary.sum_of ? { sum_of: primary.sum_of } : {}) },
    life: m.num(raw, 'Life'),
    energy_shield: m.num(raw, 'EnergyShield'),
    mana: m.num(raw, 'Mana'),
    ehp: round(m.num(raw, 'TotalEHP'), 0),
    resists: { fire: m.num(raw, 'FireResist'), cold: m.num(raw, 'ColdResist'), lightning: m.num(raw, 'LightningResist'), chaos: m.num(raw, 'ChaosResist') },
  };
}

function envelope(snap, data, warnings = []) {
  return {
    build: buildRef(snap),
    ...data,
    // Campaign quest rewards this PoB2 does not count for the build (or counts twice): code + fields (D36).
    ...(snap.quest_rewards ? { quest_rewards: snap.quest_rewards } : {}),
    warnings: [...(snap.build_warnings || []), ...warnings],
    assumptions: snap.assumptions,
    source: snap.source,
    as_of: snap.as_of,
  };
}

function resistWarnings(engine, raw, prefix = '') {
  const out = [];
  const res = engine.helpers.metrics.resistances(raw);
  for (const [el, r] of Object.entries(res)) {
    if (el === 'chaos' || r.missing_to_cap === null || r.missing_to_cap <= 0) continue;
    out.push(`${prefix}RESIST_BELOW_CAP: ${el} ${r.value}% (cap ${r.cap}%, missing ${r.missing_to_cap})`);
  }
  return out;
}

function attributeWarnings(engine, raw, prefix = '') {
  return engine.helpers.metrics.attributes(raw).requirements.unmet.map((u) => `${prefix}ATTRIBUTE_REQUIREMENT_UNMET: ${u.attribute} ${u.have}/${u.need} (missing ${u.missing})`);
}

function itemBrief(e) {
  if (!e || !e.equipped) return null;
  return { name: itemName(e.name, e.base_name), base: e.base_name || null, rarity: e.rarity || null, type: e.type || null };
}

function itemMods(raw) {
  const p = parseItem(raw || '');
  if (!p) return null;
  return { implicit: p.mods.slice(0, p.implicitCount), explicit: p.mods.slice(p.implicitCount) };
}

function judgeWarning(w) {
  const v = w.values || {};
  switch (w.code) {
    case 'ATTRIBUTE_REQUIREMENT_LOST':
      return `ATTRIBUTE_REQUIREMENT_UNMET: ${w.metric} would be ${v.cand} but gear needs ${v.cap}`;
    case 'EQUIP_REQUIREMENT_NOT_MET':
      return `EQUIP_REQUIREMENT_NOT_MET: item needs ${w.metric} ${v.cap}, character has ${v.cand}`;
    case 'RES_CAP_LOST':
      return `RES_CAP_LOST: ${w.metric} drops below cap (${v.cur} -> ${v.cand}, cap ${v.cap})`;
    case 'RES_DEFICIT_WORSENED':
      return `RES_DEFICIT_WORSENED: ${w.metric} further below cap (${v.cur} -> ${v.cand}, cap ${v.cap})`;
    case 'RESOURCE_FAILURE':
      return `RESOURCE_FAILURE: ${w.metric} cost ${round(v.cand)}/s exceeds regen ${round(v.cap)}/s`;
    case 'MAIN_SKILL_INVALID':
      return 'MAIN_SKILL_INVALID: the main skill would stop dealing damage';
    default:
      return String(w.code);
  }
}

const VERDICT_LABELS = {
  MEANINGFUL_UPGRADE: 'Meaningful upgrade',
  MINOR_UPGRADE: 'Minor upgrade',
  SIDEGRADE: 'Sidegrade',
  UNCERTAIN: 'Uncertain',
  MINOR_DOWNGRADE: 'Minor downgrade',
  MEANINGFUL_DOWNGRADE: 'Meaningful downgrade',
  NOT_VIABLE: 'Not viable',
  NOT_EVALUATED: 'Not evaluated',
};

function primaryDelta(engine, info, before, after) {
  const m = engine.helpers.metrics;
  const p = m.primaryMetric(info, before);
  const b = m.num(before, p.field);
  const a = m.num(after, p.field);
  return { field: p.field, before: round(b, 1), after: round(a, 1), abs: b !== null && a !== null ? round(a - b, 1) : null, pct: b && a !== null ? round(((a - b) / Math.abs(b)) * 100, 2) : null, confidence: p.confidence };
}

async function resolveNodes(engine, list, { build, wantAllocated }) {
  const queries = (list || []).map((q) => (typeof q === 'number' ? q : String(q)));
  if (!queries.length) return { ids: [], unresolved: [] };
  const found = (await engine.lua('find_nodes', { queries }, { build })).result.results || [];
  const ids = [];
  const unresolved = [];
  for (const r of found) {
    const pool = (r.matches || []).filter((n) => n.allocated === wantAllocated);
    if (!pool.length) {
      unresolved.push({ query: r.query, reason: (r.matches || []).length ? (wantAllocated ? 'NOT_ALLOCATED' : 'ALREADY_ALLOCATED') : 'NOT_FOUND' });
      continue;
    }
    ids.push(pool[0].id);
  }
  return { ids, unresolved };
}

// ---- Build Planner files (.build) ---------------------------------------------------------------------------------------
// One megabyte holds hundreds of stages (a .build is a few kilobytes, less when deflated), and its base64 fits the
// size the app's bridge accepts for one call (copilot-ipc.cjs: 2,000,000 characters of arguments).
const MAX_ZIP_BYTES = 1024 * 1024;
const MAX_LEFT_OUT_FILES = 40;
const fileLabel = (name) => String(name || '').replace(/[\u0000-\u001f]+/g, ' ').replace(/^.*[\\/]/, '').trim().slice(0, 160);

/**
 * The Build Planner files of an import_build call: the `files` given as text, or the .build entries of a ZIP archive
 * read in memory (nothing is written to disk and no entry path is used as a path). null when the call has neither.
 */
function plannerInput(args) {
  if (typeof args.zip_base64 === 'string' && args.zip_base64) {
    const name = fileLabel(args.file_name);
    const buf = Buffer.from(args.zip_base64, 'base64');
    if (buf.length > MAX_ZIP_BYTES) throw new CopilotError(CODES.IMPORT_FAILED, 'The archive is too big.', { reason: 'zip-too-big', archive: name || null, bytes: buf.length, max_bytes: MAX_ZIP_BYTES });
    let zip;
    try {
      zip = readZip(buf, { accept: (entry) => /\.build$/i.test(entry), maxFiles: plannerFile.MAX_FILES, maxEntryBytes: plannerFile.MAX_FILE_BYTES });
    } catch (err) {
      if (!(err instanceof ZipError)) throw err;
      throw new CopilotError(CODES.IMPORT_FAILED, `The archive could not be read: ${err.message}`, { reason: `zip-${err.reason}`, archive: name || null });
    }
    return {
      files: zip.files.map((f) => ({ name: f.name, text: f.data.toString('utf8') })),
      archive: { name, listed: zip.listed, skipped: zip.skipped.slice(0, MAX_LEFT_OUT_FILES).map((e) => ({ name: fileLabel(e.name), reason: `zip-entry-${e.reason}` })) },
    };
  }
  if (Array.isArray(args.files) && args.files.length) return { files: args.files.map((f) => ({ name: fileLabel(f?.name), text: String(f?.text ?? '') })) };
  return null;
}

// ---- tools ------------------------------------------------------------------------------------------------------------
function createTools() {
  return [
    {
      name: 'import_build',
      description:
        "Import a Path of Exile 2 build and make it the active build. Accepts: a Path of Building 2 export code, PoB2 XML, a link from pobb.in, poe2db, pastebin or rentry (downloaded once, only when the user gave the link; inside the app also Mobalytics or PoE Vault guides that carry a PoB), or the game's own Build Planner file (.build, JSON): its text in input, one or more files in files, or a .zip of them in zip_base64. " +
        'Build Planner files: PoB2 itself assembles the build from the game ids in the file (ascendancy, passives, gems with their supports, item hints) and calculates it. Several files (a guide exported stage by stage) become ONE build whose revisions are the stages, earliest first and the most advanced as the current one: list_build_stages shows them, and every tool takes a stage by its revision (compare_builds between the player\'s real build and the stage of their level). The file says less than a PoB build, and the answer says what was supposed in planner.stages[].notes and in the PLANNER_* warnings: the character level (from the name of the stage, else from the passive points; level overrides it for a single file), gem levels (the highest the character can use, quality 0), which attribute each attribute passive gives (enough to meet the requirements; spare_attribute chooses for the rest, otherwise they add nothing), the main skill (the group PoB2 measures the most damage for), item rarity and the rolls of a unique. planner.stages[].left_out lists every passive, gem or item of the file that is NOT in the build (code and fields) and planner.stages[].unverified the item modifier lines PoB2 did not read: tell the player about them, and say "not verified", never "does not work". The author and link of the file are only shown as its origin: nothing is requested from that site. ' +
        'Refusals come with details.reason: "ninja-link" (poe.ninja does not allow apps to read its character and PoB pages: ask for the PoB code that page offers), "no-pob" (a guide page without a PoB; for a Mobalytics build the player can download the game\'s Build Planner file on that page and import that file), "unsupported-input" (not something the app reads) and "planner-..." or "zip-..." for a file that is not a Build Planner file or that this PoB2 cannot resolve. Never retry a failed link on your own: report the error. ' +
        'The build is saved locally (r1, or one revision per stage) and, without update, it is always a new build. ' +
        "role says what the build is to the player: 'reference' (the guide they want to follow) or 'character' (their own character, exported from Path of Building 2: the app does not read the GGG account or the game). One build per role: the build that had it loses it (role_taken_from). " +
        "update: <build id or name> does not create a build: the content becomes a NEW revision at the end of the main line of that build, so the progress of a character stays in one history (use it when the player brings a newer export of the character they already imported). No revision is overwritten; the same content again writes nothing. It takes a PoB2 code, XML or link, never a Build Planner file, and is refused with details.reason 'update-other-class' (the code is of another class: probably pasted into the wrong build), 'update-staged-build' (the target is a guide imported by stages) or 'update-planner-file'. " +
        'import_outcome says created, updated or unchanged; with update, updated says the new revision, the previous one and the branch the build left, if it was on another. Returns the build id and headline numbers.',
      inputSchema: obj({
        input: { type: 'string', minLength: 10, maxLength: 4_000_000, description: 'PoB2 code, PoB2 XML, build link, or the text of one Build Planner (.build) file.' },
        files: {
          type: 'array',
          minItems: 1,
          maxItems: plannerFile.MAX_FILES,
          description: 'Build Planner (.build) files, each one a stage of the same build.',
          items: obj({ name: { type: 'string', maxLength: 200, description: 'File name (a label only).' }, text: { type: 'string', minLength: 2, maxLength: plannerFile.MAX_FILE_BYTES, description: 'The content of the file (JSON).' } }, ['text']),
        },
        zip_base64: { type: 'string', minLength: 30, maxLength: 1_400_000, description: 'A .zip archive of Build Planner (.build) files, base64. Only its .build entries are read, in memory; the archive can have up to 1 MiB.' },
        file_name: { type: 'string', maxLength: 200, description: 'Name of the archive (a label only).' },
        name: { type: 'string', maxLength: 120, description: 'Optional display name.' },
        level: { type: 'integer', minimum: 1, maximum: 100, description: 'Build Planner file only, one file: the character level, when the player says it (otherwise it is inferred).' },
        class: { type: 'string', maxLength: 40, description: 'Build Planner file only: the class, for a file that names no ascendancy.' },
        spare_attribute: { type: 'string', enum: ['str', 'dex', 'int'], description: 'Build Planner file only: the attribute given to the attribute passives left after the requirements are met (default: none, they add nothing and the answer says how many).' },
        activate: { type: 'boolean', default: true, description: 'Make it the active build (default true).' },
        role: { type: 'string', enum: ROLES, description: "What the build is to the player: 'reference' (the guide to follow) or 'character' (their own). Omit for a build with no role." },
        update: { ...BUILD, description: 'Build id or name to update: the import becomes a new revision of that build instead of a new build (PoB2 code, XML or link only).' },
      }),
      timeoutMs: 480_000,
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const planner = plannerInput(args);
        if (!planner && !String(args.input || '').trim()) throw new CopilotError(CODES.INVALID_ARGS, 'import_build needs input, files or zip_base64.', { reason: 'no-input' });
        const res = await engine.importBuild({ input: args.input, name: args.name, activate: args.activate, level: args.level, className: args.class, spareAttribute: args.spare_attribute, role: args.role, update: args.update, ...(planner || {}) });
        // created: a new build; updated: the build named in update got a new revision; unchanged: that build already has this content.
        const import_outcome = res.outcome || 'created';
        const more = { ...(res.build.role ? { role: res.build.role } : {}), ...(res.role_taken_from ? { role_taken_from: res.role_taken_from } : {}), ...(res.updated ? { updated: res.updated } : {}) };
        if (!res.snapshot) return { build: res.build, import_outcome, ...more, warnings: res.warnings, validated: false, as_of: new Date().toISOString(), source: 'local import (engine not configured)' };
        // A Build Planner import: each stage with what went in, what was left out, what was supposed and PoB2's numbers.
        const plannerOut = res.planner ? { ...res.planner, stages: res.planner.stages.map((stage, i) => ({ ...stage, summary: res.stage_snapshots?.[i] ? headline(engine, res.stage_snapshots[i]) : null })) } : null;
        return envelope(res.snapshot, { imported: res.build, import_outcome, ...more, validated: true, summary: headline(engine, res.snapshot), ...(plannerOut ? { planner: plannerOut } : {}) }, res.warnings);
      },
    },
    {
      name: 'list_build_stages',
      description:
        "The stages of a build that was imported from the game's Build Planner files (a guide exported stage by stage: acts, levels), in order, each one a revision of the build: index, label, revision and character level (level_source says where the level came from: the stage's name, the passive points or the player). With level (the level of the player's character) it also says which stage that character is at (at: the last stage whose level is not above it) and the next one, so the player's real build can be compared with the stage of its level (compare_builds with that revision) and with the next stage. numbers: true adds PoB2's headline numbers of every stage (one calculation per stage). A build that did not come from Build Planner files has no stages (stages: []). Reads only what is saved; the file's author and link are its origin and are never requested.",
      inputSchema: obj({
        build: BUILD,
        level: { type: 'integer', minimum: 1, maximum: 100, description: "The level of the player's character, to find its stage." },
        numbers: { type: 'boolean', default: false, description: 'Add the headline numbers of every stage.' },
      }),
      timeoutMs: 480_000,
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const out = engine.buildStages(args.build, { level: args.level });
        const stages = [];
        for (const stage of out.stages) {
          const snap = args.numbers ? await engine.snapshot(out.build.id, { revision: stage.revision }) : null;
          stages.push({ ...stage, ...(snap ? { summary: headline(engine, snap), ...(snap.quest_rewards ? { quest_rewards: snap.quest_rewards.code } : {}) } : {}) });
        }
        return {
          build: { id: out.build.id, name: out.build.name, revision: out.build.current_revision },
          planner: out.planner,
          stages,
          ...(out.at ? { at: out.at, next: out.next } : {}),
          as_of: new Date().toISOString(),
          source: args.numbers ? 'PoB2 engine; stages from the saved Build Planner import' : 'saved Build Planner import (copilot build store)',
        };
      },
    },
    {
      name: 'list_builds',
      description: "List the builds the copilot works with (id, name, class, ascendancy, level, revisions, which one is active). role says what a build is to the player: 'reference' is the guide they follow and 'character' is their own character (\"my build\", \"my character\"); a build may have no role, and set_build_role changes it. rename_build changes a name and delete_build removes a build for good. No engine call.",
      inputSchema: obj(),
      async handler(_args, ctx) {
        const engine = engineOf(ctx);
        const list = engine.listBuilds();
        return { builds: list, active: list.find((b) => b.active)?.id || null, as_of: new Date().toISOString(), source: engine.buildSource && engine.buildSource !== 'local' ? `app builds (${engine.buildSource})` : 'copilot build store' };
      },
    },
    {
      name: 'set_build_role',
      description:
        "Say what a saved build is to the player: 'reference' (the guide they want to follow), 'character' (their own character) or 'none' (no role). Only a label: the build, its revisions and its numbers stay as they are. One build per role: the build that had it loses it, and role_taken_from names that build. With both roles set, the player's progress is compare_builds between the reference (its stage of the character's level, from list_build_stages) and the character.",
      inputSchema: obj({ build: { ...BUILD, description: 'Build id or name (see list_builds).' }, role: { type: 'string', enum: [...ROLES, 'none'], description: "'reference', 'character' or 'none'." } }, ['build', 'role']),
      async handler(args, ctx) {
        const out = await engineOf(ctx).setBuildRole(args.build, args.role);
        return { build: { id: out.id, name: out.name }, role: out.role, previous_role: out.previous_role, role_taken_from: out.role_taken_from, as_of: new Date().toISOString(), source: 'copilot build store' };
      },
    },
    {
      name: 'rename_build',
      description: 'Change the display name of a saved build. The id, the revisions, the branches, the experiments and the notes stay as they are.',
      inputSchema: obj({ build: { ...BUILD, description: 'Build id or name (see list_builds).' }, name: { type: 'string', minLength: 1, maxLength: 120, description: 'The new display name.' } }, ['build', 'name']),
      async handler(args, ctx) {
        const out = await engineOf(ctx).renameBuild(args.build, args.name);
        return { build: { id: out.id, name: out.name }, previous_name: out.previous_name, as_of: new Date().toISOString(), source: 'copilot build store' };
      },
    },
    {
      name: 'delete_build',
      description:
        "Delete a saved build for good: every revision and branch of it, and the experiments and scenario matrices run on it. It cannot be undone; only when the player asked for it, and name the build in the answer. The notes about that build stay (the player clears them in the Notes area) and the game itself is never touched. Refused while an experiment of that build is running. If it was the active build, no build is active afterwards.",
      inputSchema: obj({ build: { ...BUILD, description: 'Build id or name (see list_builds).' } }, ['build']),
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const meta = engine.getBuild(args.build);
        const lab = ctx?.services?.lab || null;
        // Checked before anything is removed: a running experiment still reads this build.
        const experiments = lab ? lab.removeExperimentsOf(meta.id) : [];
        const out = await engine.removeBuild(meta.id);
        const matrices = ctx?.services?.scenarios?.removeRunsOf(meta.id) || [];
        return { deleted: out.removed, name: meta.name, experiments_removed: experiments.length, scenario_matrices_removed: matrices.length, active: engine.activeBuild()?.id || null, as_of: new Date().toISOString(), source: 'copilot build store' };
      },
    },
    {
      name: 'load_build',
      description: "Make a saved build the active one (optionally at a given revision) and load it in the PoB2 engine. Inside the app this also changes the app's active build (the Upgrader build). Returns its headline numbers. Other tools default to the active build.",
      inputSchema: obj({ build: { ...BUILD, description: 'Build id or name (see list_builds).' }, revision: REVISION }, ['build']),
      timeoutMs: 240_000,
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const snap = await engine.loadBuild(args.build, { revision: args.revision });
        return envelope(snap, { summary: headline(engine, snap), timings: snap.timings });
      },
    },
    {
      name: 'export_build',
      description: 'Export a saved build (or one of its revisions) as a PoB2 import code and/or XML, ready to paste into Path of Building 2.',
      inputSchema: obj({ build: BUILD, revision: REVISION, format: { type: 'string', enum: ['code', 'xml', 'both'], default: 'code' } }),
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const out = engine.exportBuild(args.build, { revision: args.revision });
        return {
          build: { id: out.build.id, name: out.build.name, revision: out.revision.id },
          ...(args.format !== 'xml' ? { code: out.code } : {}),
          ...(args.format !== 'code' ? { xml: out.xml } : {}),
          bytes: Buffer.byteLength(out.xml, 'utf8'),
          sha256: out.revision.sha256,
          source: 'copilot build store',
          as_of: new Date().toISOString(),
        };
      },
    },
    {
      name: 'get_build_summary',
      description:
        'Overview of a build: class, ascendancy, level, main skill, skill groups with their supports, items per slot, passive tree summary (keystones, notables, ascendancy nodes, points) and the item/tree/skill sets and loadouts it has. Use calc_stats for numbers.',
      inputSchema: obj({ build: BUILD, revision: REVISION, include_notables: { type: 'boolean', default: true } }),
      timeoutMs: 240_000,
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const snap = await engine.snapshot(args.build, { revision: args.revision, withTree: true });
        const facts = engine.xmlFacts(snap.build.id, { revision: snap.revision.id });
        // The groups as PoB2 calculates them (skill-groups.cjs): the numbers every other tool and change takes.
        const groups = skillGroups.rows(snap.skill_groups, snap.full_dps, { brief: true });
        const items = {};
        for (const e of snap.equipment) if (e.equipped) items[e.slot] = itemBrief(e);
        const tree = snap.tree || {};
        return envelope(snap, {
          class: snap.info.class,
          ascendancy: noneToNull(snap.info.ascendancy),
          level: engine.helpers.metrics.num(snap.raw, 'CharacterLevel'),
          main_skill: mainSkillName(snap.info),
          skill_groups: groups,
          items,
          empty_main_slots: MAIN_SLOTS.filter((s) => !items[s]),
          tree: {
            version: tree.tree_version || null,
            points_used: tree.points_used ?? null,
            ascendancy_points_used: tree.ascendancy_points_used ?? null,
            keystones: (tree.keystones || []).map((n) => n.name),
            ascendancy_nodes: (tree.ascendancy_nodes || []).filter((n) => n.type === 'Notable').map((n) => n.name),
            notables: args.include_notables ? (tree.notables || []).map((n) => n.name) : undefined,
            notable_count: (tree.notables || []).length,
            jewel_sockets_allocated: (tree.jewel_sockets || []).length,
          },
          sets: {
            item_sets: snap.presets.item_sets,
            tree_sets: snap.presets.tree_sets,
            loadouts: snap.presets.loadouts,
            skill_sets: facts.skillSets.map((s) => ({ id: s.id, title: s.title, active: s.active, groups: s.groups.length })),
          },
          notes_excerpt: facts.notes ? facts.notes.slice(0, 600) : null,
        }, skillGroups.warnings(snap.skill_groups));
      },
    },
    {
      name: 'calc_stats',
      description:
        "Full PoB2 numbers for a build under the current simulation config: offense (primary DPS metric chosen like PoB's sidebar, hit/DoT/ailment/minion DPS, speed, crit; primary.sum_of lists the skills when the primary is the Full DPS of more than one), full_dps (which skill groups PoB2 counts in Full DPS and why, and what each skill added), defense (life, ES, armour, evasion, EHP, resists, worst max hit), resources (mana/spirit reserved and unreserved, costs, regen), attributes and unmet requirements.",
      inputSchema: obj({ build: BUILD, revision: REVISION }),
      timeoutMs: 240_000,
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const snap = await engine.snapshot(args.build, { revision: args.revision });
        const stats = engine.helpers.metrics.calcStats(snap.raw, snap.info);
        return envelope(snap, { main_skill: mainSkillName(snap.info), stats, full_dps: snap.full_dps || null }, [...attributeWarnings(engine, snap.raw), ...resistWarnings(engine, snap.raw)]);
      },
    },
    {
      name: 'get_defenses',
      description: 'Defensive picture of a build from PoB2: each resistance with its cap, overcap and missing points, maximum hit taken per damage type, EHP, life/ES/mana/spirit pools, armour/evasion/block and regeneration.',
      inputSchema: obj({ build: BUILD, revision: REVISION }),
      timeoutMs: 240_000,
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const snap = await engine.snapshot(args.build, { revision: args.revision });
        return envelope(snap, { defenses: engine.helpers.metrics.defenses(snap.raw) }, resistWarnings(engine, snap.raw));
      },
    },
    {
      name: 'simulate_item',
      description:
        "Simulate equipping an item copied from the game (Ctrl+C or Ctrl+Alt+C text, English client) on a build, without changing the saved build. Evaluates every compatible slot (or the given one) and returns, per slot, the item it replaces, before/after numbers, absolute and percent deltas, a verdict (upgrade/sidegrade/downgrade/not viable) and warnings (unmet attribute requirements, resistances below cap, incompatible slot). 'recommended_slot' is the best slot.",
      inputSchema: obj(
        {
          item_text: { type: 'string', minLength: 10, maxLength: 20_000, description: 'Item text exactly as copied from the game.' },
          slot: { type: 'string', maxLength: 40, description: "Optional PoB slot name: 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2', 'Belt', 'Weapon 1', 'Weapon 2'..." },
          build: BUILD,
          revision: REVISION,
        },
        ['item_text'],
      ),
      timeoutMs: 240_000,
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const res = await engine.simulateItem({ itemText: args.item_text, slot: args.slot, ref: args.build, revision: args.revision });
        const { snap, parsed, evaluation } = res;
        const before = evaluation.baseline?.metrics || snap.raw;
        const results = (evaluation.slots || []).map((s) => {
          if (s.error || !s.candidate) {
            return { slot: s.slot, replaces: itemBrief(s.slot_item), verdict: 'NOT_EVALUATED', verdict_label: VERDICT_LABELS.NOT_EVALUATED, error: s.error?.message || 'not evaluated' };
          }
          const after = s.candidate.metrics || {};
          const judged = engine.helpers.judgeSlot({ buildInfo: snap.info, baselineRaw: before, candidateRaw: after, item: parsed.item || {} });
          const warnings = judged.warnings.map(judgeWarning);
          const mentioned = new Set(judged.warnings.filter((w) => /^RES_/.test(w.code)).map((w) => String(w.metric).replace(/_res$/, '')));
          // Resistances that drop and end below cap (pob-verdict only flags some of these); unchanged deficits are the
          // build's own and show up in calc_stats/validate_build.
          const resBefore = engine.helpers.metrics.resistances(before);
          for (const [el, r] of Object.entries(engine.helpers.metrics.resistances(after))) {
            const dropped = r.value !== null && resBefore[el]?.value !== null && r.value < resBefore[el].value;
            if (el !== 'chaos' && dropped && r.missing_to_cap > 0 && !mentioned.has(el)) warnings.push(`RESIST_BELOW_CAP: ${el} ${resBefore[el].value}% -> ${r.value}% after the swap (cap ${r.cap}%, missing ${r.missing_to_cap})`);
          }
          if (s.candidate.primary_skill_changed) warnings.push('MAIN_SKILL_CHANGED: PoB could not keep the same main skill after the swap');
          return {
            slot: s.slot,
            replaces: itemBrief(s.slot_item),
            verdict: judged.verdict,
            verdict_label: VERDICT_LABELS[judged.verdict] || judged.verdict,
            score: judged.score,
            primary: primaryDelta(engine, snap.info, before, after),
            deltas: engine.helpers.metrics.deltas(before, after, { primaryField: judged.primaryField }),
            resists: judged.resists,
            warnings,
          };
        });
        const ranked = results.filter((r) => r.verdict !== 'NOT_EVALUATED').sort((x, y) => (VERDICT_ORDER[x.verdict] ?? 9) - (VERDICT_ORDER[y.verdict] ?? 9) || (y.score ?? 0) - (x.score ?? 0));
        const item = parsed.item || {};
        return envelope(
          snap,
          {
            item: {
              name: itemName(item.name, item.base_name),
              base: item.base_name || null,
              rarity: item.rarity || null,
              type: item.type || null,
              level_req: item.level_req ?? null,
              requirements: { str: item.req_str ?? null, dex: item.req_dex ?? null, int: item.req_int ?? null },
            },
            compatible_slots: res.compatible,
            recommended_slot: ranked[0]?.slot || null,
            results,
            saved_build_changed: false,
            timings: { evaluate_ms: res.eval_ms },
          },
          res.warnings,
        );
      },
    },
    {
      name: 'compare_builds',
      description: 'Compare two builds, or two revisions of one build, under the same simulation config. Returns both headlines and the deltas (b minus a). Omit a.build/b.build to use the active build.',
      inputSchema: obj({ a: BUILD_REF, b: BUILD_REF }, ['a', 'b']),
      timeoutMs: 240_000,
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const { a, b } = await engine.compare({ a: args.a, b: args.b });
        if (a.build.id === b.build.id && a.revision.id === b.revision.id) {
          throw new CopilotError(CODES.INVALID_ARGS, 'a and b point to the same build revision.');
        }
        const primary = engine.helpers.metrics.primaryMetric(a.info, a.raw);
        return {
          a: { build: buildRef(a), summary: headline(engine, a) },
          b: { build: buildRef(b), summary: headline(engine, b) },
          primary: primaryDelta(engine, a.info, a.raw, b.raw),
          deltas: engine.helpers.metrics.deltas(a.raw, b.raw, { primaryField: primary.field }),
          same_conditions: a.simulation,
          warnings: mainSkillName(a.info) !== mainSkillName(b.info) ? [`DIFFERENT_MAIN_SKILL: '${mainSkillName(a.info)}' vs '${mainSkillName(b.info)}' (DPS not directly comparable)`] : [],
          assumptions: a.assumptions,
          source: a.source,
          as_of: b.as_of,
        };
      },
    },
    {
      name: 'get_character_state',
      description:
        "What the copilot knows about the player's character right now, block by block (build, gear, passives, skills, stats, simulation config), with the origin and time of each block and an explicit list of what is unknown. The copilot does not read the live game: everything comes from the imported build.",
      inputSchema: obj({ refresh_stats: { type: 'boolean', default: true, description: 'Compute stats with the engine (default true).' } }),
      timeoutMs: 240_000,
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const now = new Date().toISOString();
        const active = engine.activeBuild();
        const unknown = [
          'Live character data from the game: the copilot does not read the game, its memory or the GGG character API.',
          'Changes made in game after the build was imported (new gear, level ups, passives).',
          'Current zone, act, league progress, inventory, stash and currency.',
        ];
        if (!active) {
          return { as_of: now, active_build: null, blocks: [], unknown: ['No build imported or active: everything about the character is unknown.', ...unknown], warnings: ['NO_ACTIVE_BUILD: call import_build or load_build first'], source: 'copilot' };
        }
        const meta = engine.getBuild(active.id);
        const rev = meta.revisions.find((r) => r.id === meta.current_revision);
        const origin = `${meta.source?.kind || 'unknown'}${meta.source?.url ? ` (${meta.source.url})` : ''}`;
        const blocks = [
          { block: 'build', source: `imported from ${origin}`, updated_at: meta.source?.imported_at || meta.created_at, value: { id: meta.id, name: meta.name, class: meta.class, ascendancy: meta.ascendancy, level: meta.level } },
          { block: 'gear', source: `build revision ${rev.id} (${rev.reason || 'import'})`, updated_at: rev.created_at },
          { block: 'passives', source: `build revision ${rev.id}`, updated_at: rev.created_at },
          { block: 'skills', source: `build revision ${rev.id}`, updated_at: rev.created_at },
        ];
        const warnings = [];
        if (args.refresh_stats) {
          try {
            const snap = await engine.snapshot(active.id, {});
            blocks.push({ block: 'stats', source: snap.source, updated_at: snap.as_of, note: 'Computed by PoB2 from the build revision, not read from the game.', value: headline(engine, snap) });
          } catch (err) {
            warnings.push(`STATS_UNAVAILABLE: ${err.message}`);
            unknown.push('Computed stats (engine unavailable).');
          }
        } else {
          unknown.push('Computed stats (not requested).');
        }
        blocks.push({ block: 'simulation_config', source: 'copilot settings', updated_at: now, value: engine.getSimulationConfig() });
        return { as_of: now, active_build: active, blocks, unknown, warnings, source: 'copilot build store + PoB2 engine' };
      },
    },
    {
      name: 'get_simulation_config',
      description: 'Read the simulation config every engine number uses (enemy context MAP/BOSS/BUILD, boss tier, enemy level and resistances, raw PoB config inputs) and the effective enemy settings for the active build.',
      inputSchema: obj(),
      async handler(_args, ctx) {
        const engine = engineOf(ctx);
        const sim = engine.getSimulationConfig();
        let effective = null;
        try {
          const active = engine.activeBuild();
          if (active) {
            const meta = engine.getBuild(active.id);
            effective = engine.helpers.assumptionsFor(sim, meta, meta.revisions.find((r) => r.id === meta.current_revision));
          }
        } catch {
          effective = null;
        }
        return { simulation: sim, effective, presets: engine.helpers.CONTEXT_ASSUMPTIONS, as_of: new Date().toISOString(), source: 'copilot settings' };
      },
    },
    {
      name: 'set_simulation_config',
      description:
        "Change the simulation config used by every engine number. context: MAP (regular map monster, Lodestar preset), BOSS (map boss preset) or BUILD (the build's own PoB Configuration tab). boss/enemy_level/enemy_resists override the enemy on top of the context; pob_config sets raw PoB Configuration inputs by their PoB variable name (value null removes one). reset: back to defaults first.",
      inputSchema: obj({
        context: { type: 'string', enum: ['MAP', 'BOSS', 'BUILD'] },
        boss: { type: ['string', 'null'], enum: ['None', 'Boss', 'Pinnacle', 'Uber', null] },
        enemy_level: { type: ['integer', 'null'], minimum: 1, maximum: 100 },
        enemy_resists: {
          type: ['object', 'null'],
          properties: { fire: { type: 'number', minimum: -200, maximum: 100 }, cold: { type: 'number', minimum: -200, maximum: 100 }, lightning: { type: 'number', minimum: -200, maximum: 100 }, chaos: { type: 'number', minimum: -200, maximum: 100 } },
          additionalProperties: false,
        },
        pob_config: { type: 'object', additionalProperties: { type: ['boolean', 'number', 'string', 'null'] }, description: 'Raw PoB config inputs, e.g. {"conditionEnemyShocked": true}.' },
        reset: { type: 'boolean', default: false },
      }),
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const sim = await engine.setSimulationConfig(args);
        return { simulation: sim, note: 'Applies to every following engine call; cached numbers are recomputed.', as_of: new Date().toISOString(), source: 'copilot settings' };
      },
    },
    {
      name: 'list_skills',
      description:
        "Skill groups of a build (active skill set), numbered as PoB2 calculates them: `index` is the group number every change (set_gem, remove_gem, set_main_skill, set_full_dps, remove_skill_group), simulate_gem_swap, optimize_supports and calc_stats.full_dps use. Each group: label, whether it is the main skill, enabled, what grants it (granted_by: item, passive or default attack), active skills and supports with level and quality, and `full_dps` (whether PoB2 counts the group in Full DPS and why: main, not_main, explicit, imported, item). A gem with unrecognized: true is not in this PoB2 version (renamed, merged or removed in the game data) and counts for nothing. Groups of the build file that PoB2 does not calculate come last with loaded: false, index 'file:<position in the file>' and not_loaded.reason (MERGED: folded into group not_loaded.merged_into; SOURCE_GONE: the item or passive is not in the build; DROPPED): no change can target them.",
      inputSchema: obj({ build: BUILD, revision: REVISION }),
      timeoutMs: 240_000,
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const snap = await engine.snapshot(args.build, { revision: args.revision });
        const groups = skillGroups.rows(snap.skill_groups, snap.full_dps);
        if (!groups) throw new CopilotError(CODES.ENGINE_ERROR, 'PoB2 did not return the skill group list of this build.', { reason: 'skill-groups-unavailable' });
        const facts = engine.xmlFacts(snap.build.id, { revision: snap.revision.id });
        const set = facts.skillSets.find((s) => s.active) || facts.skillSets[0] || { id: null, title: '' };
        return envelope(snap, { skill_set: { id: set.id, title: set.title }, main_skill: mainSkillName(snap.info), groups }, skillGroups.warnings(snap.skill_groups));
      },
    },
    {
      name: 'list_items',
      description: 'Items equipped on a build, per slot (name, base, rarity, type, implicit and explicit mods), plus the empty main slots. Catalog data about items is in the knowledge tools.',
      inputSchema: obj({ build: BUILD, revision: REVISION, include_text: { type: 'boolean', default: false, description: 'Also return the full PoB item text.' } }),
      timeoutMs: 240_000,
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const snap = await engine.snapshot(args.build, { revision: args.revision });
        const items = snap.equipment
          .filter((e) => e.equipped)
          .map((e) => ({ slot: e.slot, ...itemBrief(e), mods: itemMods(e.raw), ...(args.include_text ? { text: e.raw } : {}) }));
        const used = new Set(items.map((i) => i.slot));
        return envelope(snap, { items, empty_main_slots: MAIN_SLOTS.filter((s) => !used.has(s)) });
      },
    },
    {
      name: 'validate_build',
      description:
        'Check a build for problems PoB2 can see: unmet attribute requirements, elemental resistances below cap, negative chaos resistance, empty main gear slots, negative unreserved life/mana/spirit, mana cost above regeneration, a main skill that deals no damage, and gems this PoB2 version does not know (renamed, merged or removed in the game data). Returns issues with severity.',
      inputSchema: obj({ build: BUILD, revision: REVISION }),
      timeoutMs: 240_000,
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const snap = await engine.snapshot(args.build, { revision: args.revision });
        const m = engine.helpers.metrics;
        const raw = snap.raw;
        const issues = [];
        for (const u of m.attributes(raw).requirements.unmet) issues.push({ severity: 'error', code: 'ATTRIBUTE_REQUIREMENT_UNMET', message: `${u.attribute}: have ${u.have}, gear/gems need ${u.need}`, data: u });
        const res = m.resistances(raw);
        for (const [el, r] of Object.entries(res)) {
          if (el !== 'chaos' && r.missing_to_cap > 0) issues.push({ severity: 'warning', code: 'RESIST_BELOW_CAP', message: `${el} resistance ${r.value}% (cap ${r.cap}%, missing ${r.missing_to_cap})`, data: { element: el, ...r } });
        }
        if (res.chaos.value !== null && res.chaos.value < 0) issues.push({ severity: 'info', code: 'NEGATIVE_CHAOS_RES', message: `chaos resistance ${res.chaos.value}%`, data: res.chaos });
        for (const g of snap.unrecognized_gems || []) issues.push({ severity: 'warning', code: 'UNRECOGNIZED_GEM', message: `gem '${g.name}' (skill group ${g.group}, gem ${g.gem_index}) is not in this PoB2 version and counts for nothing`, data: g });
        if (snap.quest_rewards) issues.push({ severity: 'warning', code: snap.quest_rewards.code, message: snap.quest_rewards.code === 'QUEST_REWARDS_NOT_ALLOCATED' ? `the campaign quest rewards are not counted in this PoB2 version (${snap.quest_rewards.legacy === false ? 'no quest reward node allocated' : 'build from before PoB2 0.27.0'}): life, resistances and Spirit show lower than in the game; see apply_quest_rewards` : 'the campaign quest rewards are counted twice in this PoB2 version: life, resistances and Spirit show higher than in the game', data: snap.quest_rewards });
        const equipped = new Set(snap.equipment.filter((e) => e.equipped).map((e) => e.slot));
        const twoHanded = snap.equipment.some((e) => e.slot === 'Weapon 1' && e.equipped && /Bow|Crossbow|Staff|Two Hand|Quarterstaff/i.test(String(e.type)));
        for (const s of MAIN_SLOTS) if (!equipped.has(s)) issues.push({ severity: 'warning', code: 'EMPTY_SLOT', message: `${s} is empty`, data: { slot: s } });
        if (!equipped.has('Weapon 2') && !twoHanded) issues.push({ severity: 'info', code: 'EMPTY_SLOT', message: 'Weapon 2 (off-hand) is empty', data: { slot: 'Weapon 2' } });
        for (const [field, label] of [['LifeUnreserved', 'life'], ['ManaUnreserved', 'mana'], ['SpiritUnreserved', 'spirit']]) {
          const v = m.num(raw, field);
          if (v !== null && v < 0) issues.push({ severity: 'error', code: 'OVER_RESERVED', message: `unreserved ${label} is ${v}`, data: { field, value: v } });
        }
        const cost = m.num(raw, 'ManaPerSecondCost');
        const regen = m.num(raw, 'ManaRegenRecovery');
        if (cost !== null && regen !== null && cost > regen + 0.01) issues.push({ severity: 'warning', code: 'MANA_NOT_SUSTAINED', message: `mana cost ${round(cost)}/s above regen ${round(regen)}/s (leech/flasks not counted here)`, data: { cost, regen } });
        const primary = m.primaryMetric(snap.info, raw);
        if (!primary.value || primary.value <= 1) issues.push({ severity: 'warning', code: 'NO_MAIN_SKILL_DAMAGE', message: `main skill '${mainSkillName(snap.info) || '?'}' shows no damage in PoB2 (${primary.field})`, data: primary });
        const order = { error: 0, warning: 1, info: 2 };
        issues.sort((x, y) => order[x.severity] - order[y.severity]);
        return envelope(snap, { valid: !issues.some((i) => i.severity === 'error'), issues });
      },
    },
    {
      name: 'save_revision',
      description: 'Save a new revision of a build: a labeled checkpoint of the current revision, or new content (a PoB2 code or XML the player exported from Path of Building). Revisions are never overwritten; restore_revision goes back.',
      inputSchema: obj({ build: BUILD, label: { type: 'string', maxLength: 120 }, code: { type: 'string', minLength: 10, maxLength: 4_000_000 }, xml: { type: 'string', minLength: 10, maxLength: 20_000_000 } }),
      timeoutMs: 240_000,
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const out = await engine.saveRevision(args.build, { label: args.label, code: args.code, xml: args.xml });
        return { build: { id: out.build.id, name: out.build.name }, revision: out.revision, as_of: out.revision.created_at, source: 'copilot build store' };
      },
    },
    {
      name: 'list_revisions',
      description: 'List the revisions of a build, newest first (id, time, label, reason: import/equip_item/restore/checkpoint/external/quest_rewards).',
      inputSchema: obj({ build: BUILD }),
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const out = engine.listRevisions(args.build);
        return { build: { id: out.build.id, name: out.build.name }, current: out.current, revisions: out.revisions, as_of: new Date().toISOString(), source: 'copilot build store' };
      },
    },
    {
      name: 'restore_revision',
      description: 'Roll a build back to an earlier revision. Adds a new revision with that content (history is kept), so it can be undone the same way.',
      inputSchema: obj({ build: BUILD, revision: { ...REVISION, description: 'Revision to restore (see list_revisions).' }, label: { type: 'string', maxLength: 120 } }, ['revision']),
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const out = await engine.restoreRevision(args.build, args.revision, { label: args.label });
        return { build: { id: out.build.id, name: out.build.name }, revision: out.revision, restored_from: out.restored_from || args.revision, unchanged: !!out.unchanged, as_of: out.revision.created_at, source: 'copilot build store' };
      },
    },
    {
      name: 'simulate_passives',
      description:
        "Simulate allocating and/or deallocating passive tree nodes on a build (nodes by id or exact name; allocation takes PoB's shortest path), without saving. Returns the nodes changed, the points spent, and before/after deltas. Jewel sockets, masteries and choice nodes are not supported.",
      inputSchema: obj({
        build: BUILD,
        allocate: { type: 'array', maxItems: 20, items: { type: ['integer', 'string'] }, description: 'Node ids or exact node names to allocate.' },
        deallocate: { type: 'array', maxItems: 20, items: { type: ['integer', 'string'] }, description: 'Node ids or exact node names to remove (nodes that only connect through them go too).' },
      }),
      timeoutMs: 240_000,
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        if (!(args.allocate || []).length && !(args.deallocate || []).length) throw new CopilotError(CODES.INVALID_ARGS, 'Give allocate and/or deallocate.');
        const snap = await engine.snapshot(args.build, {});
        const alloc = await resolveNodes(engine, args.allocate, { build: snap.build.id, wantAllocated: false });
        const dealloc = await resolveNodes(engine, args.deallocate, { build: snap.build.id, wantAllocated: true });
        const out = await engine.lua('passives_eval', { allocate: alloc.ids, deallocate: dealloc.ids }, { build: snap.build.id });
        const r = out.result;
        const primary = primaryDelta(engine, snap.info, r.before, r.after);
        const warnings = [...alloc.unresolved, ...dealloc.unresolved].map((u) => `NODE_UNRESOLVED: '${u.query}' (${u.reason})`);
        for (const s of r.skipped || []) warnings.push(`NODE_SKIPPED: ${s.id} (${s.reason})`);
        return envelope(snap, {
          allocated: r.allocated,
          deallocated: r.deallocated,
          points_used_after: r.points_used,
          primary,
          deltas: engine.helpers.metrics.deltas(r.before, r.after, { primaryField: primary.field }),
          saved_build_changed: false,
        }, warnings);
      },
    },
    {
      name: 'simulate_gem_swap',
      description:
        'Simulate replacing one gem in a skill group (or adding one when gem_index is omitted), without saving. Group and gem indexes come from list_skills; the new gem is found by name in PoB2 data. Returns before/after deltas.',
      inputSchema: obj(
        {
          build: BUILD,
          group: { type: ['integer', 'string'], minimum: 1, maximum: 200, pattern: '^file:[0-9]{1,4}$', description: 'Skill group index from list_skills (a file:N group is not calculated by PoB2 and is refused).' },
          gem_index: { type: 'integer', minimum: 1, maximum: 20, description: 'Gem to replace (from list_skills). Omit to add a gem.' },
          new_gem: { type: 'string', minLength: 2, maxLength: 80, description: 'Gem name, e.g. "Martial Tempo" or "Elemental Focus".' },
          level: { type: 'integer', minimum: 1, maximum: 40 },
          quality: { type: 'integer', minimum: 0, maximum: 23 },
        },
        ['group', 'new_gem'],
      ),
      timeoutMs: 240_000,
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const snap = await engine.snapshot(args.build, {});
        groupArg(snap, args.group);
        const out = await engine.lua('gem_swap_eval', { group: args.group, gem_index: args.gem_index, new_gem: args.new_gem, level: args.level, quality: args.quality }, { build: snap.build.id });
        const r = out.result;
        const primary = primaryDelta(engine, snap.info, r.before, r.after);
        const warnings = [];
        if (args.group !== snap.info.main_socket_group) warnings.push(`NOT_MAIN_GROUP: group ${args.group} is not the main skill group (${snap.info.main_socket_group}); the primary DPS shown is the main skill's`);
        return envelope(snap, { group: args.group, replaced: r.replaced || null, added: r.added, primary, deltas: engine.helpers.metrics.deltas(r.before, r.after, { primaryField: primary.field }), saved_build_changed: false }, warnings);
      },
    },
    {
      name: 'equip_item',
      description:
        'Equip an item (game text, English client) in a slot of a saved build and save the result as a new revision (the old one stays; restore_revision undoes it). Use simulate_item first to decide; only call this when the player wants the change kept. Returns the new revision and the deltas.',
      inputSchema: obj(
        {
          item_text: { type: 'string', minLength: 10, maxLength: 20_000 },
          slot: { type: 'string', maxLength: 40, description: 'PoB slot name; omit to use the first compatible slot.' },
          build: BUILD,
          label: { type: 'string', maxLength: 120 },
        },
        ['item_text'],
      ),
      timeoutMs: 240_000,
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const out = await engine.equipItem({ itemText: args.item_text, slot: args.slot, build: args.build, label: args.label });
        const { a, b } = await engine.compare({ a: { build: out.build.id, revision: out.previous_revision }, b: { build: out.build.id, revision: out.revision.id } });
        const primary = primaryDelta(engine, a.info, a.raw, b.raw);
        return envelope(b, {
          equipped: { slot: out.slot, name: itemName(out.item.name, out.item.base_name), base: out.item.base_name, rarity: out.item.rarity },
          new_revision: out.revision,
          previous_revision: out.previous_revision,
          primary,
          deltas: engine.helpers.metrics.deltas(a.raw, b.raw, { primaryField: primary.field }),
          saved_build_changed: true,
        }, [...attributeWarnings(engine, b.raw), ...resistWarnings(engine, b.raw)]);
      },
    },
    {
      name: 'list_build_classes',
      description:
        'Classes and ascendancies of the passive tree of the configured PoB2 version, with the tree version. Use it before create_build, and to check an ascendancy name for a set_ascendancy change. No build is needed.',
      inputSchema: obj(),
      timeoutMs: 120_000,
      async handler(_args, ctx) {
        const engine = engineOf(ctx);
        const out = await engine.listClasses();
        return { classes: out.classes, tree_version: out.tree_version, pob_version: out.pob_version || null, as_of: new Date().toISOString(), source: out.source || 'Path of Building 2 engine' };
      },
    },
    {
      name: 'create_build',
      description:
        "Create a build FROM SCRATCH: an empty, valid PoB2 build of a class (optionally with an ascendancy chosen and a character level), saved in the copilot's build store as revision r1 and made the active build. It has no passives, no gems and no gear (in a PoB2 with the campaign quest rewards as tree nodes, 0.27.0 and newer, the quest reward nodes the old Configuration tab counted by default come allocated: from_scratch.quest_rewards): assemble it with apply_build_changes (allocate_passive by name takes the path, add_skill_group adds a skill with its supports, equip_item takes the item text, set_ascendancy, set_level), saving on 'main' as the player approves, and measure as you go. Without gear say 'no equipment' when reporting numbers. Class and ascendancy names come from list_build_classes; an unknown one fails with details.reason 'unknown-class' or 'unknown-ascendancy' and the valid names.",
      inputSchema: obj(
        {
          class: { type: 'string', minLength: 3, maxLength: 40, description: "Class name as in list_build_classes, e.g. 'Ranger'." },
          ascendancy: { type: 'string', maxLength: 60, description: "Ascendancy of that class (optional; 'None' or omitted = no ascendancy yet)." },
          level: { type: 'integer', minimum: 1, maximum: 100, description: 'Character level (default 1). It is what the passive point budget and the gem levels are checked against.' },
          name: { type: 'string', maxLength: 120, description: "Display name, written in the player's language (e.g. the idea of the build). Omitted: the ascendancy or class and the level, such as 'Stormweaver 60', and from_scratch.default_name is true." },
          activate: { type: 'boolean', default: true, description: 'Make it the active build (default true).' },
        },
        ['class'],
      ),
      timeoutMs: 240_000,
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const res = await engine.createBuild({ className: args.class, ascendancy: args.ascendancy, level: args.level, name: args.name, activate: args.activate });
        return envelope(res.snapshot, { created: res.build, from_scratch: res.created, empty: true, summary: headline(engine, res.snapshot), next: res.created?.quest_rewards
            ? `Empty build: no gems or gear, and no passives except the ${res.created.quest_rewards.allocated.length} campaign quest reward nodes (free; from_scratch.quest_rewards lists them: tell the player they assume the campaign quests done). Assemble it with apply_build_changes (save: true, branch main).`
            : 'Empty build: no passives, gems or gear. Assemble it with apply_build_changes (save: true, branch main).' }, res.warnings);
      },
    },
    {
      name: 'get_simulation_options',
      description:
        "PoB2 Configuration options (the Configuration tab) for a build: key (the variable name set_simulation_config pob_config, a set_config change and a scenario's config take), label, type (check, count, list...), the possible values of a list, the default and the current value. By default only the options PoB2 shows for THIS build (its skills, items and passives make them relevant); search filters by key or label over all options; section narrows to one section; keys reads specific keys. Use it to translate a request such as 'enemy is shocked', 'I have 3 power charges' or 'against a pinnacle boss' into real keys instead of guessing one. Also lists the custom modifier blocks of the build.",
      inputSchema: obj({
        build: BUILD,
        revision: REVISION,
        search: { type: 'string', minLength: 2, maxLength: 60, description: 'Text to find in the key, label or tooltip (searches every option, relevant or not).' },
        section: { type: 'string', maxLength: 60, description: "Section name as returned in `sections`, e.g. 'When In Combat'." },
        keys: { type: 'array', maxItems: 40, items: { type: 'string', minLength: 1, maxLength: 80 }, description: 'Exact keys to read.' },
        all: { type: 'boolean', default: false, description: 'Include options PoB2 does not show for this build.' },
        limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Most options returned (default 80).' },
      }),
      timeoutMs: 120_000,
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const params = { all: !!args.all || !!args.search || !!args.keys?.length, limit: args.limit || 80 };
        if (args.search) params.search = args.search;
        if (args.section) params.section = args.section;
        if (args.keys?.length) params.keys = args.keys;
        const res = await engine.lua('config_options', params, { build: args.build, revision: args.revision });
        const r = res.result || {};
        const list = (v) => (Array.isArray(v) ? v : []);
        const unknown_keys = args.keys?.length ? args.keys.filter((k) => !list(r.options).some((o) => o.key === k)) : [];
        return {
          build: res.build,
          revision: res.revision,
          options: list(r.options),
          total: r.total ?? null,
          relevant: r.relevant ?? null,
          matched: r.matched ?? list(r.options).length,
          truncated: !!r.truncated,
          sections: list(r.sections),
          custom_modifiers: list(r.custom_modifiers),
          ...(unknown_keys.length ? { unknown_keys } : {}),
          simulation: res.simulation || null,
          note: "`value` is the value in effect for this build under the current simulation config; `set` false means it is PoB2's default. Change one with set_simulation_config pob_config (every following number), a set_config change (one what-if) or a scenario's config.",
          as_of: new Date().toISOString(),
          source: res.source || 'Path of Building 2 engine',
        };
      },
    },
    {
      name: 'apply_quest_rewards',
      description:
        "Fix a build whose campaign quest rewards are not counted (warning QUEST_REWARDS_NOT_ALLOCATED: it was saved before PoB2 0.27.0, when those rewards were options of the Configuration tab; newer PoB2 has them as passive tree nodes and converts nothing, so life, resistances and Spirit show lower than in the game). Writes what the old Configuration tab counted: the rewards it ticked by default and the choices saved in the build. When the build's tree has quest nodes they are allocated (free, no passive point); a reward with no node of the same effect is left out and listed in unmatched. When the tree is older than the quest nodes, the same modifier lines go to a custom modifier group of the Configuration tab. Without save it only measures: PoB2 numbers before and after, nothing changes. With save: true the corrected build becomes a new revision (the previous one stays; restore_revision undoes it). Show the player the before/after and the hypotheses before saving.",
      inputSchema: obj({ build: BUILD, save: { type: 'boolean', default: false, description: 'true = keep the corrected build as a new revision. Default: measure only.' }, label: { type: 'string', maxLength: 120 } }),
      timeoutMs: 240_000,
      // Measuring asks nothing; keeping the corrected build as a revision asks the player first.
      confirm: (args) => (args.save === true ? 'Apply the campaign quest rewards and save the result as a new revision? The previous revision stays in the history.' : null),
      async handler(args, ctx) {
        const engine = engineOf(ctx);
        const out = await engine.applyQuestRewards({ build: args.build, save: args.save === true, label: args.label });
        const snap = out.before;
        const p = out.plan;
        const rows = (list) => (list || []).map((r) => ({ lines: r.lines, origin: r.origin, ...(r.node ? { node: r.node } : {}) }));
        const data = {
          applicable: out.applicable,
          status: out.state ? out.state.code : 'OK',
          mode: p ? p.mode : null,
          rewards: p ? rows(p.rows) : [],
          unmatched: p ? rows(p.unmatched) : [],
          unticked: p ? p.skipped.length : 0,
          extra_nodes: p ? p.extra_nodes : [],
          // What was assumed where the build file does not say (code + fields; the screen writes the sentence).
          hypotheses: !p
            ? []
            : [
                { code: 'DEFAULTS_AS_OLD_POB', count: p.rows.concat(p.unmatched).filter((r) => r.origin === 'default').length },
                ...(p.mode === 'nodes' && p.rows.length ? [{ code: 'MATCHED_BY_EFFECT', count: p.rows.length }] : []),
                ...(p.unmatched.length ? [{ code: 'UNMATCHED_LEFT_OUT', count: p.unmatched.length }] : []),
                ...(p.extra_nodes.length ? [{ code: 'NEW_REWARDS_NOT_ADDED', count: p.extra_nodes.length, names: p.extra_nodes.map((n) => n.name) }] : []),
                ...(p.mode === 'custom_mods' ? [{ code: 'TREE_WITHOUT_QUEST_NODES', tree_version: out.state?.tree_version || null }] : []),
              ],
          primary: out.after ? primaryDelta(engine, snap.info, snap.raw, out.after.raw) : null,
          deltas: out.after ? engine.helpers.metrics.deltas(snap.raw, out.after.raw, { primaryField: engine.helpers.metrics.primaryMetric(snap.info, snap.raw).field }) : [],
          saved_build_changed: !!out.saved,
          revision: out.saved ? out.saved.revision.id : null,
          previous_revision: out.saved ? out.saved.previous_revision : null,
        };
        const res = envelope(snap, data);
        // After saving, the warning of the old revision no longer describes the build.
        if (out.saved) {
          delete res.quest_rewards;
          res.warnings = res.warnings.filter((w) => !w.startsWith('QUEST_REWARDS_NOT_ALLOCATED'));
          res.build = { ...res.build, revision: out.saved.revision.id };
        }
        return res;
      },
    },
    {
      name: 'get_engine_status',
      description:
        'State of the PoB2 engine: configured folder and version (or why it is not configured), active build, simulation config and worker process state. pob.tested says how the version stands against the versions checked with the app (yes, newer, older, unknown; pob.tested_latest is the newest checked one); pob.build_planner_export is false when the version is older than the Build Planner exporter; pob_change is set when the PoB2 version changed since the last time (numbers of saved builds may differ; pob_change.quest_rewards counts the saved builds whose campaign quest rewards the new version does not count, see apply_quest_rewards).',
      inputSchema: obj(),
      async handler(_args, ctx) {
        const engine = engineOf(ctx);
        return { ...(await engine.status()), as_of: new Date().toISOString(), source: 'copilot engine' };
      },
    },
  ];
}

module.exports = { createTools };
