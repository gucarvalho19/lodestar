'use strict';
/**
 * Simulation engine of the copilot, over the inherited PoB2 headless worker (main/src/pob/pob-worker.cjs).
 *
 * - Keeps imported builds and their revisions in <dataDir>/copilot/builds (store/build-store.cjs) and remembers the
 *   active one (config.json). With a build source (opts.buildSource; in the app, the Upgrader's builds), the list and
 *   the active build are the source's, and the store keeps only the copilot's working copies of them
 *   (engine/build-source.cjs).
 * - Resolves the PoB2 folder: argument, saved config, LODESTAR_POB_PATH, automatic discovery.
 * - Serializes engine work: every public call runs alone, so a multi-step operation (load, then simulate) is atomic.
 * - Every result carries source and as_of; numbers come from PoB2 only.
 *
 * The worker process starts on the first call that needs it and stops itself after 5 idle minutes (PobWorker).
 * Pure Node.js; inside Electron the worker uses utilityProcess by itself.
 */
const path = require('node:path');
const { CopilotError, CODES, isCopilotError } = require('../errors.cjs');
const { createJsonStore } = require('../store/json-store.cjs');
const { createBuildStore, sha256, MAIN_BRANCH } = require('../store/build-store.cjs');
const { createSourceLink, migratedIds, contentHash } = require('./build-source.cjs');
const xmlUtil = require('./xml.cjs');
const quest = require('./quest-rewards.cjs');
const fullDps = require('./full-dps.cjs');
const plannerFile = require('./planner-file.cjs');
const plannerImport = require('./planner-import.cjs');
const skillGroups = require('./skill-groups.cjs');
const changeRows = require('./change-rows.cjs');
const metrics = require('./metrics.cjs');
const { judgeSlot } = require('../../pob/pob-verdict.cjs');
const { parseSkillSets, parseTreeSpecs, parseItems, parseNotes, isPobXml } = require('../../pob/pob-build-data.cjs');
const { pobVersionInfo, parseVersion, compareVersions } = require('../../pob/pob-versions.cjs');

const CONTEXT_KEYS = ['enemyIsBoss', 'enemyLevel', 'enemyFireResist', 'enemyColdResist', 'enemyLightningResist', 'enemyChaosResist'];
const BOSS_VALUES = ['None', 'Boss', 'Pinnacle', 'Uber'];
const DEFAULT_SIMULATION = Object.freeze({ context: 'MAP', boss: null, enemy_level: null, enemy_resists: null, pob_config: {} });
// What bridge.lua forces for each context (bridge.lua CONTEXTS), repeated here so results can state their assumptions.
const CONTEXT_ASSUMPTIONS = {
  MAP: { enemyIsBoss: 'None', enemyLevel: 82, enemyFireResist: 40, enemyColdResist: 40, enemyLightningResist: 40, enemyChaosResist: 20 },
  BOSS: { enemyIsBoss: 'Boss', enemyLevel: 84, enemyFireResist: 50, enemyColdResist: 50, enemyLightningResist: 50, enemyChaosResist: 30 },
};
const NON_ENGLISH_ITEM = /^(?:Classe do Item|Raridade|Classe d'objet|Raret[ée]|Gegenstandsklasse|Seltenheit|Clase de objeto|Rareza|Класс предмета|Редкость|アイテムクラス|아이템 종류)\s*:/mu;
const SNAPSHOT_CACHE_MAX = 24;
const MAX_SCENARIO_MODIFIERS = 20;
const MAX_MODIFIER_CHARS = 300;
const SESSION_TIMEOUT_MS = 240_000;
// What a build is to the player (docs/decisoes.md D40): the guide they follow, or their own character. A build may have
// neither. One build per role at a time, so "my character against the reference" is always one pair.
const BUILD_ROLES = ['reference', 'character'];

function iso(d = new Date()) {
  return d.toISOString();
}

function briefMeta(meta) {
  return {
    id: meta.id,
    name: meta.name,
    class: meta.class,
    ascendancy: meta.ascendancy,
    level: meta.level,
    source: meta.source,
    ...(BUILD_ROLES.includes(meta.role) ? { role: meta.role } : {}),
    // A build that came from the game's Build Planner file(s): where it says it is from (shown, never requested) and
    // its stages, each one a revision (D39).
    ...(meta.planner ? { planner: { author: meta.planner.author || null, link: meta.planner.link || null, stages: (meta.planner.stages || []).map((s) => ({ index: s.index, revision: s.revision, label: s.label, level: s.level })) } } : {}),
    current_revision: meta.current_revision,
    current_branch: meta.current_branch || 'main',
    branch_count: meta.branches ? Object.keys(meta.branches).length : 1,
    revision_count: meta.revisions.length,
    created_at: meta.created_at,
    updated_at: meta.updated_at,
  };
}

/**
 * Warnings every tool answer about a build carries when the loaded PoB2 does not know some of its gems: a PoB2
 * update renamed, merged or removed them (the game data changed), PoB2 keeps the slot and counts nothing for it.
 */
function unrecognizedGemWarnings(gems, pobVersion) {
  if (!Array.isArray(gems) || !gems.length) return [];
  const list = gems.map((g) => `'${g.name}' (skill group ${g.group}, gem ${g.gem_index})`).join(', ');
  return [
    `UNRECOGNIZED_GEMS: PoB2 ${pobVersion || '?'} does not know ${gems.length === 1 ? 'this gem' : 'these gems'} of the build: ${list}. ${gems.length === 1 ? 'It counts' : 'They count'} for nothing in these numbers. The game data changed since the build was saved (gem renamed, merged or removed): tell the player and look for the current gem with search_game_knowledge or list_support_gems.`,
  ];
}

/**
 * The build lists Full DPS skills and PoB2 produced no number for Full DPS (not-a-number: a listed skill has no rate
 * PoB2 can use, a triggered bolt for one). The primary damage is then the main skill's own figure (pob-verdict.cjs).
 */
function fullDpsWarnings(info, raw) {
  const listed = Array.isArray(info?.full_dps_skills) ? info.full_dps_skills.filter((s) => String(s).trim()) : [];
  if (!listed.length || !raw || !('FullDPS' in raw) || raw.FullDPS !== null) return [];
  return [
    `FULL_DPS_NOT_A_NUMBER: PoB2 did not produce a number for Full DPS (skills listed: ${listed.join(', ')}); a skill in that sum has no rate PoB2 can use. The damage reported is the main skill's own figure, not the sum.`,
  ];
}

/** A poe.ninja character link or a poe.ninja PoB link, as classifyInput (main/src/follow/import-input.cjs) reads it. */
/** Hypothetical modifier lines as the engine takes them: trimmed, one per entry, capped. */
function modifierLines(value) {
  const src = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/\r?\n/) : [];
  return src
    .map((l) => String(l ?? '').replace(/[\r\n]+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, MAX_SCENARIO_MODIFIERS)
    .map((l) => l.slice(0, MAX_MODIFIER_CHARS));
}

/**
 * Warnings every answer about a revision carries when it has hypothetical modifiers saved in it (a lab change on a
 * branch): the numbers include effects the player does not have.
 */
function hypotheticalWarnings(lines) {
  if (!lines || !lines.length) return [];
  return [
    `HYPOTHETICAL_MODIFIERS: this revision carries ${lines.length} hypothetical modifier line${lines.length === 1 ? '' : 's'} (${lines.map((l) => `'${l}'`).join('; ')}). Its numbers include effects the player does not have: present it as a "what if" scenario, never as the player's build.`,
  ];
}

function isNinjaLink(target) {
  return target?.kind === 'ninja' || (target?.kind === 'paste' && target.sourceKind === 'ninja');
}

function engineError(res, fallback = CODES.ENGINE_ERROR) {
  const engineCode = String(res?.code || 'ENGINE_ERROR');
  let code = fallback;
  if (engineCode === 'POB_PATH_INVALID' || engineCode === 'POB_BOOT_FAILED') code = CODES.POB_NOT_CONFIGURED;
  // The folder is right, but PoB2 was installed and never opened: the engine refuses to start (main/src/pob/lua-host.cjs),
  // because PoB2's own first run would update files inside the player's folder. Nothing can be calculated until then.
  else if (engineCode === 'POB_FIRST_RUN')
    return new CopilotError(
      CODES.POB_NOT_CONFIGURED,
      'Path of Building 2 is installed but was never opened on this PC, so it has not finished installing. Ask the player to open Path of Building 2 once, close it and try again. Until then no number can be calculated.',
      { engine_code: engineCode },
    );
  else if (engineCode === 'ITEM_PARSE_FAILED' || engineCode === 'ITEM_UNSUPPORTED') code = CODES.ITEM_PARSE_FAILED;
  else if (engineCode === 'NO_BUILD_LOADED' || engineCode === 'BUILD_NOT_FOUND') code = CODES.NO_BUILD_LOADED;
  else if (engineCode === 'GEM_NOT_FOUND' || engineCode === 'NODE_NOT_FOUND') code = CODES.NOT_FOUND;
  else if (engineCode === 'INVALID_GROUP' || engineCode === 'INVALID_GEM_INDEX' || engineCode === 'SLOT_INVALID') code = CODES.INVALID_ARGS;
  else if (engineCode === 'WORKER_UNHEALTHY' && /Timeout/i.test(String(res?.error || ''))) code = CODES.TIMEOUT;
  return new CopilotError(code, String(res?.error || 'PoB2 engine error.'), { engine_code: engineCode, ...(res?.details ? { engine_details: res.details } : {}) });
}

/**
 * @param {object} opts
 * @param {string} [opts.dataDir] app data folder (copilot files in <dataDir>/copilot); not needed when store is given
 * @param {string|Function} [opts.pobPath] PoB2 folder, or a function returning it (the app's current setting)
 * @param {Function} [opts.log]
 * @param {object} [opts.store] json store (store/json-store.cjs); default <dataDir>/copilot
 * @param {object} [opts.worker] a PobWorker-like object ({ request, shutdown, getStatus }); default: own PobWorker
 * @param {Function} [opts.importer] async (input, target) => PoB2 XML or code, for build links Node alone cannot read
 *   (app-only sites; in the app, site-importer.cjs). Throws CopilotError; anything else becomes IMPORT_FAILED
 * @param {object} [opts.buildSource] outside build register that owns the list of builds and the active one
 *   (engine/build-source.cjs lists its methods); without it the engine uses its own register, as the CLI does
 * @param {object} [opts.env] environment (default process.env)
 * @param {boolean|Function} [opts.discover] look for an installed PoB2 when nothing is configured (default true), or a
 *   function returning a candidate folder
 */
function createEngine({ dataDir, pobPath, log = () => {}, store, worker, importer, buildSource, env = process.env, now = () => new Date(), discover = true } = {}) {
  const logFn = typeof log === 'function' ? log : () => {};
  if (!store) {
    if (!dataDir) throw new CopilotError(CODES.INVALID_ARGS, 'createEngine needs dataDir or store.');
    store = createJsonStore({ dir: path.join(path.resolve(dataDir), 'copilot'), log: logFn });
  }
  const builds = createBuildStore({ store, now });
  const link = buildSource ? createSourceLink({ store, builds, source: buildSource, infoFromXml, log: logFn, now }) : null;
  const snapshotCache = new Map();
  const xmlConfigCache = new Map();
  const classCache = { key: '', value: null };
  const questCache = new Map();
  let ownWorker = null;
  let discovery = null; // { path } cached: discovery scans the disk and the registry
  let pobCache = null; // { key, value }

  // ---- config --------------------------------------------------------------------------------------------------------
  function readConfig() {
    const cfg = store.readJson('config.json', {}) || {};
    return { pob_path: '', active: null, simulation: { ...DEFAULT_SIMULATION }, ...cfg, simulation: { ...DEFAULT_SIMULATION, ...(cfg.simulation || {}) } };
  }
  function writeConfig(patch) {
    const next = { ...readConfig(), ...patch };
    store.writeJson('config.json', next);
    return next;
  }

  // ---- PoB2 version seen last (docs/decisoes.md D16) ---------------------------------------------------------------------
  // config.json keeps pob_seen = { version, previous, changed_at }. `previous` is set when the folder shows another
  // version than the one seen last and stays until the player dismisses the notice; it never blocks anything.
  function pobSeen() {
    const seen = readConfig().pob_seen;
    return seen && typeof seen === 'object' && typeof seen.version === 'string' ? seen : null;
  }
  function pobChangeOf(seen) {
    return seen && typeof seen.previous === 'string' && seen.previous ? { from: seen.previous, to: seen.version, at: seen.changed_at || null } : null;
  }
  /** Records the version of the PoB2 folder in use; returns the pending change notice ({ from, to, at }) or null. */
  function trackPobVersion(version) {
    let seen = pobSeen();
    if (parseVersion(version) === null) return pobChangeOf(seen); // unreadable version: nothing to compare
    try {
      if (!seen) {
        seen = { version: String(version), previous: null, changed_at: null };
        writeConfig({ pob_seen: seen });
      } else if (compareVersions(seen.version, version) !== 0) {
        seen = { version: String(version), previous: seen.version, changed_at: now().toISOString() };
        writeConfig({ pob_seen: seen });
        logFn('copilot engine: PoB2 version changed', { from: seen.previous, to: seen.version });
      }
    } catch (err) {
      logFn('copilot engine: could not record the PoB2 version', { error: String(err?.message || err) });
    }
    return pobChangeOf(seen);
  }
  function dismissPobVersionChange() {
    const seen = pobSeen();
    if (!pobChangeOf(seen)) return { dismissed: false };
    writeConfig({ pob_seen: { version: seen.version, previous: null, changed_at: null } });
    return { dismissed: true, from: seen.previous, to: seen.version };
  }

  // ---- serialization -------------------------------------------------------------------------------------------------
  let chain = Promise.resolve();
  function exclusive(fn) {
    const run = chain.then(fn, fn);
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  // ---- PoB2 folder ---------------------------------------------------------------------------------------------------
  function discovery_() {
    if (discovery) return discovery.path;
    let found = '';
    if (discover === false) return '';
    try {
      found = (typeof discover === 'function' ? discover() : require('../../pob/pob-discovery.cjs').detectCommonPobInstallation()) || '';
    } catch (err) {
      logFn('copilot engine: PoB2 discovery failed', { error: String(err?.message || err) });
    }
    discovery = { path: found };
    return found;
  }

  /** { path, source, version } of the first valid candidate; POB_NOT_CONFIGURED when none is valid. */
  function resolvePobPath() {
    const { validatePobPath } = require('../../pob/pob-discovery.cjs');
    const explicit = typeof pobPath === 'function' ? String(pobPath() || '') : String(pobPath || '');
    const candidates = [
      ['argument', explicit],
      ['config', readConfig().pob_path || ''],
      ['env', String(env.LODESTAR_POB_PATH || '')],
    ];
    const key = JSON.stringify(candidates);
    if (pobCache && pobCache.key === key) return pobCache.value;
    const attempts = [];
    for (const [source, p] of candidates) {
      if (!p.trim()) continue;
      const v = validatePobPath(p.trim());
      if (v.valid) {
        const value = { path: v.path, program: v.programPath || v.path, source, version: v.version || null, layout: v.layout || null };
        pobCache = { key, value };
        return value;
      }
      attempts.push({ source, path: p, problem: v.message || v.code });
    }
    const found = discovery_();
    if (found) {
      const v = validatePobPath(found);
      if (v.valid) {
        const value = { path: v.path, program: v.programPath || v.path, source: 'discovery', version: v.version || null, layout: v.layout || null };
        pobCache = { key, value };
        return value;
      }
      attempts.push({ source: 'discovery', path: found, problem: v.message || v.code });
    }
    throw new CopilotError(
      CODES.POB_NOT_CONFIGURED,
      'Path of Building 2 (PoE2) folder not configured. Set it in the app settings, pass --pob, or set LODESTAR_POB_PATH to the PoB2 folder (the one with "Path of Building-PoE2.exe" and lua51.dll).',
      { attempts },
    );
  }

  function setPobPath(p) {
    const { validatePobPath } = require('../../pob/pob-discovery.cjs');
    const raw = String(p || '').trim();
    if (!raw) {
      writeConfig({ pob_path: '' });
      pobCache = null;
      return { path: '', cleared: true };
    }
    const v = validatePobPath(raw);
    if (!v.valid) throw new CopilotError(CODES.INVALID_ARGS, `Not a PoB2 folder: ${v.message || v.code}`, { path: raw });
    writeConfig({ pob_path: v.path });
    pobCache = null;
    return { path: v.path, version: v.version || null };
  }

  // ---- worker --------------------------------------------------------------------------------------------------------
  function getWorker() {
    if (worker) return worker;
    if (!ownWorker) {
      const { PobWorker } = require('../../pob/pob-worker.cjs');
      ownWorker = new PobWorker(path.join(store.dir, 'pob-worker'), logFn);
    }
    return ownWorker;
  }

  // How long PoB2 has had nothing to do: the managed PoB2 copy only changes version between calculations (D36).
  let hostCalls = 0;
  let hostLastAt = 0;
  async function hostCall(method, params, timeoutMs = SESSION_TIMEOUT_MS, fallback) {
    hostCalls++;
    try {
      const res = await getWorker().request(method, params, timeoutMs);
      if (!res || !res.ok) throw engineError(res, fallback);
      return res.data;
    } finally {
      hostCalls--;
      hostLastAt = Date.now();
    }
  }

  /**
   * One line in the app log each time PoB2 had to start: how long its own start took (boot_ms: PoB2 reading its Lua
   * modules and game data), the build load and the rest (process start, messages). For a slow first import or summary.
   */
  function logEngineStart(data, totalMs) {
    const boot = Number(data?.boot_ms) || 0;
    if (!boot) return;
    const host = Number(data?.host_ms) || 0;
    logFn('copiloto: motor do PoB2 subiu', { boot_ms: boot, load_ms: Math.max(0, host - boot), spawn_ms: Math.max(0, totalMs - host), total_ms: totalMs });
  }

  function sourceLabel(pob) {
    return `PoB2 headless ${pob.version || '?'} (Path of Building Community PoE2, via Lodestar)`;
  }

  // ---- builds --------------------------------------------------------------------------------------------------------
  /**
   * The builds this engine works with. With a build source: the source's builds (each refreshed from its file). Without:
   * the own register, minus the old builds already taken to a source by the app (their linked copies are listed).
   */
  function visibleBuilds() {
    if (link) return link.sync();
    const gone = migratedIds(store);
    return gone.size ? builds.list().filter((m) => !gone.has(m.id)) : builds.list();
  }

  function activeBuildId() {
    return link ? link.activeId() : readConfig().active?.build_id || null;
  }

  /** Build meta + revision for a ref; no ref = the active build (or the only one). */
  function resolveBuild(ref, revision) {
    const all = visibleBuilds();
    let meta;
    if (ref) meta = builds.resolveRef(ref, all);
    else {
      const active = activeBuildId();
      if (active) meta = all.find((m) => m.id === active) || null;
      if (!meta) {
        if (all.length === 1) meta = all[0];
        else {
          throw new CopilotError(CODES.NO_BUILD_LOADED, all.length ? 'No active build. Call load_build with one of the saved builds.' : 'No build imported yet. Call import_build first.', {
            builds: all.map((m) => ({ id: m.id, name: m.name })),
          });
        }
      }
    }
    const rev = builds.getRevision(meta, revision || meta.current_revision);
    return { meta, rev };
  }

  function xmlOf(meta, rev) {
    return builds.readXml(meta.id, rev.id).xml;
  }

  /** Hypothetical modifier lines saved in a revision: the revision's own record, else read from its XML. */
  function hypotheticalOf(meta, rev) {
    if (Array.isArray(rev.extra?.hypothetical?.lines)) return rev.extra.hypothetical.lines;
    const key = `hyp|${meta.id}|${rev.id}|${rev.sha256}`;
    if (!xmlConfigCache.has(key)) {
      if (xmlConfigCache.size > 64) xmlConfigCache.clear();
      xmlConfigCache.set(key, xmlUtil.hypotheticalLines(xmlOf(meta, rev)));
    }
    return xmlConfigCache.get(key);
  }

  /**
   * A revision with hypothetical modifiers never lands on main: main is the build the player has. It goes to another
   * branch, where every answer about it carries the mark.
   */
  function refuseHypotheticalOnMain(meta, branch, lines) {
    if (!lines.length || (branch || meta.current_branch) !== 'main') return;
    throw new CopilotError(CODES.CONFLICT, "These changes carry hypothetical modifiers (effects the player does not have): they are not saved on 'main'. Save them on another branch (create_build_branch, then branch: '<name>').", {
      reason: 'hypothetical-on-main',
      lines,
    });
  }

  /**
   * The saved simulation config with a per-call override on top. Two fields exist only per call (a scenario), never in
   * the saved config: custom_modifiers (hypothetical modifier lines) and campaign_level (the enemy and the resistance
   * penalty of a character of that level in the campaign).
   */
  function simulationOf(override) {
    const sim = { ...readConfig().simulation, ...(override || {}) };
    const out = { ...DEFAULT_SIMULATION, ...sim, pob_config: { ...(sim.pob_config || {}) } };
    const lines = modifierLines(override?.custom_modifiers);
    delete out.custom_modifiers;
    delete out.campaign_level;
    if (lines.length) out.custom_modifiers = lines;
    const lvl = Number(override?.campaign_level);
    if (override?.campaign_level != null && Number.isFinite(lvl)) out.campaign_level = Math.max(1, Math.min(100, Math.trunc(lvl)));
    return out;
  }

  function configInputsOf(meta, rev) {
    const key = `${meta.id}|${rev.id}|${rev.sha256}`;
    if (!xmlConfigCache.has(key)) {
      if (xmlConfigCache.size > 32) xmlConfigCache.clear();
      xmlConfigCache.set(key, xmlUtil.parseConfigInputs(xmlOf(meta, rev)));
    }
    return xmlConfigCache.get(key);
  }

  /** Simulation config -> bridge context + PoB config inputs to set/unset on top of it. */
  function overridesFor(sim, meta, rev) {
    const set = {};
    const unset = [];
    if (sim.context === 'BUILD') {
      const inputs = configInputsOf(meta, rev);
      for (const k of CONTEXT_KEYS) {
        if (inputs[k] !== undefined) set[k] = inputs[k];
        else unset.push(k);
      }
    }
    if (sim.boss) set.enemyIsBoss = sim.boss;
    if (Number.isFinite(sim.enemy_level)) set.enemyLevel = sim.enemy_level;
    const r = sim.enemy_resists || {};
    for (const el of ['fire', 'cold', 'lightning', 'chaos']) {
      if (Number.isFinite(r[el])) set[`enemy${el[0].toUpperCase()}${el.slice(1)}Resist`] = r[el];
    }
    for (const [k, v] of Object.entries(sim.pob_config || {})) {
      if (v === null) {
        delete set[k];
        if (!unset.includes(k)) unset.push(k);
      } else set[k] = v;
    }
    for (const k of Object.keys(set)) {
      const i = unset.indexOf(k);
      if (i >= 0) unset.splice(i, 1);
    }
    // The campaign enemy is set by the engine (copilot_bridge.lua apply_config), before set/unset: a scenario that also
    // names the boss, the enemy level or a resistance keeps its own value.
    if (Number.isFinite(sim.campaign_level)) {
      for (const k of CONTEXT_KEYS) {
        const i = unset.indexOf(k);
        if (i >= 0) unset.splice(i, 1);
      }
    }
    return {
      context: sim.context === 'BOSS' ? 'BOSS' : 'MAP',
      set,
      unset,
      ...(sim.custom_modifiers?.length ? { custom_mods: sim.custom_modifiers } : {}),
      ...(Number.isFinite(sim.campaign_level) ? { campaign_level: sim.campaign_level } : {}),
    };
  }

  /** Config keys a session changes on the build, with the build's own values: put back before PoB2 saves it. */
  function restoreFor(session, meta, rev) {
    const inputs = configInputsOf(meta, rev);
    const restore = { set: {}, unset: [] };
    const keys = new Set([...CONTEXT_KEYS, ...Object.keys(session.config.set), ...session.config.unset]);
    if (session.config.campaign_level != null) keys.add('resistancePenalty');
    for (const k of keys) {
      if (inputs[k] !== undefined) restore.set[k] = inputs[k];
      else restore.unset.push(k);
    }
    return restore;
  }

  function assumptionsFor(sim, meta, rev) {
    const o = overridesFor(sim, meta, rev);
    const base = { ...CONTEXT_ASSUMPTIONS[o.context] };
    for (const k of o.unset) base[k] = '(PoB default)';
    if (o.campaign_level != null) {
      Object.assign(base, { enemyIsBoss: 'None', enemyLevel: `character level ${o.campaign_level} (capped by PoB2)`, enemyFireResist: '(PoB default)', enemyColdResist: '(PoB default)', enemyLightningResist: '(PoB default)', enemyChaosResist: '(PoB default)' });
    }
    return {
      context: sim.context,
      enemy: { ...base, ...o.set },
      ...(o.campaign_level != null ? { campaign_level: o.campaign_level } : {}),
      ...(o.custom_mods ? { hypothetical_modifiers: o.custom_mods } : {}),
      note:
        o.campaign_level != null
          ? `Campaign enemy for a level ${o.campaign_level} character: not a boss, enemy level = character level, PoB2's default enemy resistances and the elemental resistance penalty PoB2 lists for the act that level falls in (PoB2's own progress estimate).`
          : sim.context === 'BUILD'
            ? "Enemy settings from the build's own PoB Configuration tab."
            : `Lodestar ${o.context} preset (bridge.lua) on top of the build's Configuration tab; other config options are the build's own.`,
    };
  }

  function sessionFor(meta, rev, simOverride, xmlPathOverride) {
    const pob = resolvePobPath();
    const sim = simulationOf(simOverride);
    const o = overridesFor(sim, meta, rev);
    return {
      pob,
      sim,
      session: {
        pob_path: pob.path,
        build_path: xmlPathOverride || builds.xmlPath(meta.id, rev.id),
        context: o.context,
        config: { set: o.set, unset: o.unset, ...(o.custom_mods ? { custom_mods: o.custom_mods } : {}), ...(o.campaign_level != null ? { campaign_level: o.campaign_level } : {}) },
      },
    };
  }

  function cacheKey(meta, rev, sim, extra = '') {
    return `${meta.id}|${rev.id}|${rev.sha256}|${JSON.stringify(sim)}|${extra}`;
  }

  // ---- campaign quest rewards (quest-rewards.cjs, D36) ---------------------------------------------------------------
  /** Whether the revision's quest rewards are counted in the PoB2 in use: null, or { code, evidence, ... }. */
  function questRewardsOf(meta, rev, pob) {
    const key = `${meta.id}|${rev.id}|${rev.sha256}|${pob.program || pob.path}|${pob.version}`;
    if (!questCache.has(key)) {
      if (questCache.size > 256) questCache.clear();
      let found = null;
      try {
        const a = quest.assess(quest.questCatalog(pob.program || pob.path), quest.buildFacts(xmlOf(meta, rev)));
        found = a ? { ...a, legacy: legacyOf(meta, a), pob_version: pob.version || null } : null;
      } catch (err) {
        logFn('copilot engine: quest reward check failed', { build: meta.id, error: String(err?.message || err) });
      }
      questCache.set(key, found);
    }
    return questCache.get(key);
  }

  /**
   * Whether a build missing its quest rewards is one from before PoB2 0.27.0 (true) or a newer one whose quest nodes
   * were never taken or were taken off (false: created here, or corrected here before). The file alone cannot tell
   * when its tree has quest nodes and no Configuration option is saved, so the register's history decides.
   */
  function legacyOf(meta, a) {
    if (a.evidence !== 'no_quest_nodes') return true;
    if (meta.source?.kind === 'created' || meta.source?.kind === 'build-planner') return false;
    return !(meta.revisions || []).some((r) => r.reason === 'quest_rewards');
  }

  /** For the "PoB2 version changed" notice: the saved builds whose quest rewards this PoB2 does not count. */
  function questRewardsAffected(pob) {
    const rows = [];
    for (const meta of visibleBuilds()) {
      try {
        const a = questRewardsOf(meta, builds.getRevision(meta, meta.current_revision), pob);
        if (a && a.code === quest.CODE_NOT_COUNTED) rows.push({ id: meta.id, name: meta.name });
      } catch {
        /* a build that cannot be read is not counted */
      }
    }
    return rows;
  }

  async function snapshotUnlocked(ref, { revision, simulation, withTree = false, withConfig = false, fresh = false } = {}) {
    const { meta, rev } = resolveBuild(ref, revision);
    const { pob, sim, session } = sessionFor(meta, rev, simulation);
    const key = cacheKey(meta, rev, sim, `${withTree}|${withConfig}`);
    if (!fresh && snapshotCache.has(key)) {
      const hit = snapshotCache.get(key);
      return { ...hit, timings: { ...hit.timings, cached: true } };
    }
    const t0 = Date.now();
    const data = await hostCall('copilot_session', { session, with_tree: withTree, with_config: withConfig, full_dps_marks: fullDps.marksOf(rev) });
    logEngineStart(data, Date.now() - t0);
    const unrecognizedGems = Array.isArray(data.unrecognized_gems) ? data.unrecognized_gems : [];
    const hypothetical = hypotheticalOf(meta, rev);
    const questRewards = questRewardsOf(meta, rev, pob);
    const questLine = quest.warningLine(questRewards, pob.version);
    const fullDpsPicture = fullDps.picture(data.full_dps);
    const snap = {
      build: briefMeta(meta),
      revision: rev,
      info: data.build || {},
      raw: data.metrics || {},
      equipment: data.equipment || [],
      unrecognized_gems: unrecognizedGems,
      // Hypothetical modifier lines saved in this revision (a lab change on a branch), and what the scenario of this
      // call became in PoB2 (each of its lines with a status, the campaign enemy).
      hypothetical,
      scenario: data.scenario || null,
      custom_modifiers: data.config?.custom_modifiers || null,
      quest_rewards: questRewards,
      // Which skill groups PoB2 counts in Full DPS and why (full-dps.cjs, D35).
      full_dps: fullDpsPicture,
      // The skill groups as PoB2 calculates them, the one numbering of every tool, and the file's groups it does not.
      skill_groups: skillGroups.picture(data.skill_groups),
      build_warnings: [...(questLine ? [questLine] : []), ...unrecognizedGemWarnings(unrecognizedGems, pob.version), ...fullDpsWarnings(data.build, data.metrics), ...fullDps.warnings(fullDpsPicture), ...hypotheticalWarnings(hypothetical)],
      slots: data.slots || [],
      presets: data.presets || {},
      tree: data.tree || null,
      pob_config: data.config?.input || null,
      simulation: sim,
      assumptions: assumptionsFor(sim, meta, rev),
      source: sourceLabel(pob),
      pob: { path: pob.path, version: pob.version, source: pob.source },
      as_of: iso(now()),
      timings: { total_ms: Date.now() - t0, host_ms: data.host_ms ?? null, boot_ms: data.boot_ms ?? null, reloaded: !!data.reloaded, cached: false },
    };
    if (snapshotCache.size >= SNAPSHOT_CACHE_MAX) snapshotCache.delete(snapshotCache.keys().next().value);
    snapshotCache.set(key, snap);
    return snap;
  }

  // ---- import --------------------------------------------------------------------------------------------------------
  async function fetchBuildText(input) {
    const { classifyInput } = require('../../follow/import-input.cjs');
    const target = classifyInput(input);
    if (target.error) {
      const sites = typeof importer === 'function' ? ['pobb.in', 'mobalytics', 'poevault', 'poe2db', 'pastebin', 'rentry'] : ['pobb.in', 'poe2db', 'pastebin', 'rentry'];
      throw new CopilotError(
        CODES.IMPORT_FAILED,
        `This is not a build the app reads (${target.error}). It reads a PoB2 code, PoB2 XML, a Build Planner file of the game (.build, or a .zip of them) or a link from ${sites.join(', ')}.`,
        { reason: 'unsupported-input', input_error: target.error, accepts: ['pob-code', 'pob-xml', 'build-planner-file', 'build-planner-zip', 'link'], link_sites: sites },
      );
    }
    // poe.ninja keeps its character and Path of Building endpoints for its own site ("not available for third-party use",
    // https://poe.ninja/docs/api; docs/decisoes.md D24): refused before any request, the player pastes the PoB code instead.
    if (isNinjaLink(target)) {
      throw new CopilotError(
        CODES.IMPORT_FAILED,
        'poe.ninja links are not imported: poe.ninja does not allow apps to read its character and Path of Building pages. Ask the player to copy the PoB code from that page and paste it.',
        { kind: target.kind === 'paste' ? 'paste-ninja' : 'ninja', reason: 'ninja-link' },
      );
    }
    if (target.kind === 'pob-code') return { text: target.code, kind: 'code' };
    if (target.kind === 'pob-xml') return { text: target.xml, kind: 'xml' };
    // Paste sites are downloaded here; the other sites only the app's importer reads (inside the site's page).
    const viaImporter = typeof importer === 'function' && target.kind !== 'paste';
    if (target.kind === 'paste' && !viaImporter) {
      const { fetchText } = require('../../follow/import-net.cjs');
      try {
        const text = await fetchText(target.rawUrl, { hosts: [target.host] });
        return { text, kind: target.sourceKind, url: target.url };
      } catch (err) {
        throw new CopilotError(CODES.IMPORT_FAILED, `Could not download the build from ${target.host}: ${err?.message || err}`, { url: target.url, reason: err?.code || null });
      }
    }
    if (viaImporter) {
      let text;
      try {
        text = await importer(input, target);
      } catch (err) {
        if (isCopilotError(err)) throw err;
        throw new CopilotError(CODES.IMPORT_FAILED, `Could not import the build from this link: ${err?.message || err}`, { kind: target.kind, reason: err?.code || null });
      }
      return { text, kind: target.kind === 'paste' ? target.sourceKind : target.kind, url: target.url };
    }
    throw new CopilotError(CODES.UNAVAILABLE, `Links from ${target.kind} need the app's site importer; paste the PoB2 code instead.`, { kind: target.kind });
  }

  function xmlFromText(text) {
    const t = String(text || '').trim();
    const xml = t.startsWith('<') ? t : xmlUtil.decodePobCode(t);
    if (!isPobXml(xml)) throw new CopilotError(CODES.IMPORT_FAILED, 'Not a Path of Building build (missing <PathOfBuilding2> root).');
    if (!/<\/PathOfBuilding2?>\s*$/.test(xml.trim())) throw new CopilotError(CODES.IMPORT_FAILED, 'Build XML is truncated (no closing tag).');
    return xml.trim() + '\n';
  }

  function infoFromXml(xml) {
    const a = xmlUtil.parseBuildAttrs(xml);
    const asc = /^none$/i.test(a.ascendClassName || '') ? '' : a.ascendClassName || '';
    return { class: a.className || '', ascendancy: asc, level: Number(a.level) || null, target_version: a.targetVersion || '' };
  }

  const skillLabelOf = (buildInfo) => String(buildInfo?.main_skill_identity?.display_label || buildInfo?.main_skill || '').replace(/^[-\s]+|[-\s]+$/g, '');

  /**
   * The build of the source that came from this same link, when the source can write it again. Links are compared in
   * the form classifyInput gives them (host case, "www.", trailing slash and query string do not matter); never by
   * name or content. Only files the source wrote itself count.
   */
  function linkedEntry(url) {
    if (!url || typeof buildSource.updateBuild !== 'function') return null;
    const { classifyInput } = require('../../follow/import-input.cjs');
    const canon = (u) => {
      const t = classifyInput(u);
      // PoE Vault's planner carries the build in the query string: without its id, two links are not "the same".
      return t.error || !t.url || (t.kind === 'poevault-planner' && !t.uid) ? '' : t.url;
    };
    const key = canon(url);
    if (!key) return null;
    const same = buildSource.list().filter((e) => e && e.managed === true && e.sourceUrl && canon(e.sourceUrl) === key);
    if (!same.length) return null;
    const active = String(buildSource.activeId() || '');
    return same.find((e) => e.id === active) || same[0];
  }

  /** Writes the new build over the one that came from the same link; 'unchanged' when the site still has the same build. */
  async function updateLinkedUnlocked(entry, xml, info) {
    const before = link.sync().find((m) => link.sourceIdOf(m) === entry.id) || null;
    let saved = null;
    try {
      saved = require('node:fs').readFileSync(entry.xmlPath, 'utf8');
    } catch {
      /* the file is gone: the import writes it again */
    }
    if (before && saved !== null && contentHash(saved) === contentHash(xml)) return 'unchanged';
    try {
      await buildSource.updateBuild({ id: entry.id, xml, info });
    } catch (err) {
      throw new CopilotError(CODES.IMPORT_FAILED, `The build could not be updated in the app's builds: ${err?.message || err}`);
    }
    // The changed file becomes the new current revision here (build-source.cjs syncOne), once.
    const after = link.sync().find((m) => link.sourceIdOf(m) === entry.id);
    return before && after && after.current_revision === before.current_revision ? 'unchanged' : 'updated';
  }

  /**
   * Import with a build source: the build is checked by PoB2 on a pending file first, then added to the source by the
   * source's own import; the copilot keeps its working copy (r1) under the same id.
   */
  async function importToSourceUnlocked({ fetched, xml, info, name, defaultName, activate }) {
    if (!link.ready() || typeof buildSource.importBuild !== 'function') throw new CopilotError(CODES.UNAVAILABLE, 'The build register of the app is not available yet.');
    const warnings = [];
    let skill = '';
    const pendingRel = `pending/import-${process.pid}-${now().getTime()}.xml`;
    store.writeText(pendingRel, xml);
    try {
      const pob = resolvePobPath();
      const tCheck = Date.now();
      const check = await hostCall('copilot_session', { session: { pob_path: pob.path, build_path: store.resolve(pendingRel), context: 'MAP', config: { set: {}, unset: [] } } });
      logEngineStart(check, Date.now() - tCheck);
      skill = skillLabelOf(check.build);
    } catch (err) {
      if (err?.code !== CODES.POB_NOT_CONFIGURED) throw new CopilotError(CODES.IMPORT_FAILED, `PoB2 could not load this build: ${err?.message || err}`, { engine: err?.details || null });
      warnings.push(err?.details?.engine_code === 'POB_FIRST_RUN' ? `Saved without engine validation: ${err.message}` : 'Saved without engine validation: PoB2 is not configured.');
    } finally {
      store.remove(pendingRel);
    }
    // A link imported before updates that build; a pasted code or a file is always a new build.
    const linked = linkedEntry(fetched.url);
    let added;
    let outcome = 'created';
    if (linked) {
      outcome = await updateLinkedUnlocked(linked, xml, info);
      added = { id: linked.id };
    } else {
      try {
        added = await buildSource.importBuild({ xml, name: name || (skill ? `${defaultName} · ${skill}` : defaultName), kind: fetched.kind, url: fetched.url, info });
      } catch (err) {
        throw new CopilotError(CODES.IMPORT_FAILED, `The build could not be added to the app's builds: ${err?.message || err}`);
      }
    }
    const meta = link.sync().find((m) => link.sourceIdOf(m) === added.id);
    if (!meta) throw new CopilotError(CODES.IMPORT_FAILED, 'The build was added to the app, but its file could not be read back.', { build_id: added.id });
    let snap = null;
    try {
      snap = await snapshotUnlocked(meta.id, {});
    } catch (err) {
      if (err?.code !== CODES.POB_NOT_CONFIGURED) throw err;
    }
    // An updated build that was the active one stays active as it is.
    if (activate && !(linked && String(buildSource.activeId() || '') === added.id)) {
      try {
        await buildSource.setActive(added.id);
      } catch (err) {
        warnings.push(`NOT_ACTIVE: imported, but it could not be made the active build (${err?.message || err}).`);
      }
    }
    return { build: briefMeta(meta), snapshot: snap, warnings, outcome };
  }

  /** A role argument: 'reference' or 'character'; nothing given is no role. Anything else is refused. */
  function roleArg(role) {
    if (role === undefined || role === null || role === '') return null;
    if (!BUILD_ROLES.includes(role)) throw new CopilotError(CODES.INVALID_ARGS, `role must be one of ${BUILD_ROLES.join(', ')}.`, { reason: 'unknown-role', roles: BUILD_ROLES });
    return role;
  }

  /**
   * Gives a build its role, or takes it away (role null). A role belongs to one build at a time: the build that had
   * it loses it, and the answer names that build. Only the label changes: no revision is written and updated_at stays.
   */
  function setRoleUnlocked(id, role) {
    const meta = builds.get(id);
    const previous = BUILD_ROLES.includes(meta.role) ? meta.role : null;
    let takenFrom = null;
    if (role) {
      for (const other of builds.list()) {
        if (other.id === meta.id || other.role !== role) continue;
        builds.patch(other.id, { role: undefined });
        takenFrom = takenFrom || { id: other.id, name: other.name };
      }
    }
    if (previous !== role) builds.patch(meta.id, { role: role || undefined });
    return { id: meta.id, name: meta.name, role, previous_role: previous, role_taken_from: takenFrom };
  }

  async function importBuildUnlocked({ input, name, activate = true, files, level, className, spareAttribute, archive, role, update } = {}) {
    const wantedRole = roleArg(role);
    const planner = (Array.isArray(files) && files.length) || archive || plannerFile.looksLikePlannerText(input);
    let out;
    if (update !== undefined && update !== null && String(update).trim()) {
      // Build Planner files are a guide, stage by stage: they are imported as a build of their own, never over another.
      if (planner) throw new CopilotError(CODES.INVALID_ARGS, "update takes a PoB2 code, PoB2 XML or a link; a Build Planner file (.build or .zip) is always imported as a build of its own.", { reason: 'update-planner-file' });
      const fetched = await fetchBuildText(input);
      out = await updateBuildUnlocked({ fetched, xml: xmlFromText(fetched.text), ref: String(update).trim(), activate });
    } else if (Array.isArray(files) && files.length) out = await importPlannerUnlocked({ files, name, level, className, spareAttribute, activate, archive });
    else if (archive) throw new CopilotError(CODES.IMPORT_FAILED, 'The archive has no Build Planner (.build) file.', { reason: 'planner-no-files', archive: archive.name || null, files_left_out: archive.skipped || [] });
    // A JSON object is the game's Build Planner file: a PoB2 code is base64 and PoB2 XML starts with "<".
    else if (plannerFile.looksLikePlannerText(input)) out = await importPlannerUnlocked({ files: [{ name: '', text: input }], name, level, className, spareAttribute, activate });
    else {
      const fetched = await fetchBuildText(input);
      out = await storeNewBuildUnlocked({ fetched, xml: xmlFromText(fetched.text), name, activate });
    }
    if (!wantedRole) return out;
    const set = setRoleUnlocked(out.build.id, wantedRole);
    return { ...out, build: { ...out.build, role: wantedRole }, role_taken_from: set.role_taken_from };
  }

  /**
   * An import that updates a saved build instead of creating another (import_build with update, D40): the content
   * becomes a NEW revision at the end of the main line, so a character's progress stays in one history. No revision is
   * overwritten; content equal to the head of main writes nothing and answers 'unchanged'. PoB2 loads the content
   * from a pending file first: what it cannot load is refused before anything is saved. A build of another class is
   * refused too (a character never changes class), which catches a code pasted into the wrong build.
   */
  async function updateBuildUnlocked({ fetched, xml, ref, activate = true }) {
    if (link) throw new CopilotError(CODES.UNAVAILABLE, "A build of the app's build register is updated by importing its link again, not with update.", { reason: 'update-build-source' });
    const { meta } = resolveBuild(ref);
    const target = { id: meta.id, name: meta.name };
    if (meta.planner) throw new CopilotError(CODES.INVALID_ARGS, `'${meta.name}' came from Build Planner files and its revisions are the stages of a guide: it is not updated by another import. Import the new content as a build of its own.`, { reason: 'update-staged-build', build: target });
    const info = infoFromXml(xml);
    if (meta.class && info.class && String(meta.class).toLowerCase() !== String(info.class).toLowerCase()) {
      throw new CopilotError(CODES.INVALID_ARGS, `'${meta.name}' is a ${meta.class} and this build is a ${info.class}: nothing was saved. To keep both, import it as a new build.`, { reason: 'update-other-class', build: target, have: meta.class, got: info.class });
    }
    const main = meta.branches[MAIN_BRANCH] ? MAIN_BRANCH : meta.current_branch;
    const head = builds.getRevision(meta, meta.branches[main].head);
    const leftBranch = meta.current_branch !== main ? meta.current_branch : null;
    const warnings = [];
    let revision = head;
    let outcome = 'unchanged';
    if (contentHash(xmlOf(meta, head)) !== contentHash(xml)) {
      const pendingRel = `pending/import-${process.pid}-${now().getTime()}.xml`;
      store.writeText(pendingRel, xml);
      try {
        const pob = resolvePobPath();
        await hostCall('copilot_session', { session: { pob_path: pob.path, build_path: store.resolve(pendingRel), context: 'MAP', config: { set: {}, unset: [] } } });
      } catch (err) {
        if (err?.code !== CODES.POB_NOT_CONFIGURED) throw new CopilotError(CODES.IMPORT_FAILED, `PoB2 could not load this build: ${err?.message || err}`, { engine: err?.details || null });
        warnings.push(err?.details?.engine_code === 'POB_FIRST_RUN' ? `Saved without engine validation: ${err.message}` : 'Saved without engine validation: PoB2 is not configured.');
      } finally {
        store.remove(pendingRel);
      }
      revision = builds.addRevision(meta.id, xml, { branch: main, label: 'update', reason: 'import', info, extra: { update: { kind: fetched.kind || 'unknown', previous: head.id } } }).revision;
      outcome = 'updated';
    }
    // The player said what the character is now: the build goes back to its main line, where that revision is.
    if (leftBranch) builds.switchBranch(meta.id, main);
    let snap = null;
    try {
      snap = await snapshotUnlocked(meta.id, { revision: revision.id });
    } catch (err) {
      if (err?.code !== CODES.POB_NOT_CONFIGURED) throw err;
    }
    if (activate) writeConfig({ active: { build_id: meta.id, set_at: iso(now()) } });
    return {
      build: briefMeta(builds.get(meta.id)),
      snapshot: snap,
      warnings,
      outcome,
      updated: { revision: revision.id, previous_revision: outcome === 'updated' ? head.id : null, branch: main, ...(leftBranch ? { left_branch: leftBranch } : {}) },
    };
  }

  /** An engine refusal of import_build_planner as the import error the screen translates (code + fields, D21). */
  function plannerError(err, parsed, pob) {
    const code = err?.details?.engine_code;
    const more = err?.details?.engine_details || {};
    const base = { file: parsed.file_name || null, name: parsed.name || null, pob_version: pob.version || null };
    if (code === 'PLANNER_NO_PASSIVE_IDS') return new CopilotError(CODES.IMPORT_FAILED, err.message, { reason: 'planner-no-passive-ids', ...base, ...more });
    if (code === 'PLANNER_NO_CLASS') return new CopilotError(CODES.IMPORT_FAILED, err.message, { reason: 'planner-no-class', ...base, ...more });
    if (code === 'UNKNOWN_CLASS') return new CopilotError(CODES.INVALID_ARGS, err.message, { reason: 'unknown-class', ...base, ...more });
    return err;
  }

  /**
   * The game's Build Planner files (.build) become ONE build (docs/decisoes.md D39). PoB2 itself assembles each file
   * (copilot_bridge.lua import_build_planner: class, passives, gems, items by the game ids of its own data) and writes
   * the XML; here each file is a stage and each stage a revision of the main line, from the earliest to the most
   * advanced, which is the current one. What a file lists and PoB2 does not have is reported per stage
   * (planner-import.cjs), never dropped in silence. Nothing is requested from the file's link.
   */
  async function importPlannerUnlocked({ files, name, level, className, spareAttribute, activate = true, archive = null }) {
    if (link) throw new CopilotError(CODES.UNAVAILABLE, "Build Planner files are imported only into the app's own build register.", { reason: 'planner-build-source' });
    const filesLeftOut = [...(archive?.skipped || [])];
    const fileLabel = (f) => String(f?.name || '').replace(/^.*[\\/]/, '').slice(0, 160);
    const list = files.slice(0, plannerFile.MAX_FILES);
    for (const f of files.slice(plannerFile.MAX_FILES)) filesLeftOut.push({ name: fileLabel(f), reason: 'too-many-files' });
    const wantedLevel = level === undefined || level === null || level === '' ? null : Number(level);
    if (wantedLevel !== null && (!Number.isInteger(wantedLevel) || wantedLevel < 1 || wantedLevel > 100)) throw new CopilotError(CODES.INVALID_ARGS, 'level must be a character level from 1 to 100.', { reason: 'planner-level' });
    if (wantedLevel !== null && list.length > 1) throw new CopilotError(CODES.INVALID_ARGS, 'level applies to one Build Planner file; with several files each stage keeps the level of its own name or passive points.', { reason: 'planner-level-many' });

    const single = list.length === 1;
    let firstError = null;
    const parsed = [];
    for (const f of list) {
      try {
        parsed.push(plannerFile.parsePlannerFile(f?.text, { fileName: f?.name }));
      } catch (err) {
        if (!isCopilotError(err) || single) throw err;
        firstError = firstError || err;
        filesLeftOut.push({ name: fileLabel(f), reason: err.details?.reason || 'planner-not-a-build' });
      }
    }
    if (!parsed.length) throw firstError || new CopilotError(CODES.IMPORT_FAILED, 'There is no Build Planner (.build) file to import.', { reason: 'planner-no-files', files_left_out: filesLeftOut });

    const pob = resolvePobPath();
    const stages = [];
    try {
      for (const p of parsed) {
        const params = { file: p.file, ...(wantedLevel ? { level: wantedLevel } : {}), ...(p.name_level ? { name_level: p.name_level } : {}), ...(className ? { class: String(className) } : {}), ...(spareAttribute ? { spare_attribute: String(spareAttribute) } : {}) };
        let failure = null;
        let made = null;
        try {
          made = (await hostCall('copilot_blank', { pob_path: pob.path, method: 'import_build_planner', params })).result;
        } catch (err) {
          failure = plannerError(err, p, pob);
          // Only a refusal of this file lets the other stages go on; an engine that is down stops the import.
          if (failure === err || failure.code === CODES.INVALID_ARGS) throw failure;
        }
        const report = made ? plannerImport.reportOf(p, made) : null;
        if (report && plannerImport.mostlyUnresolved(report)) {
          failure = new CopilotError(CODES.IMPORT_FAILED, `Only ${report.counts.passives.in} of the ${report.counts.passives.listed} passives of this Build Planner file exist in the passive tree of PoB2 ${pob.version || '?'}: the file is from another version of the game's tree, so nothing was imported.`, {
            reason: 'planner-mostly-unresolved',
            file: p.file_name || null,
            name: p.name || null,
            passives: report.counts.passives,
            pob_version: pob.version || null,
            tree_version: report.tree_version,
          });
        }
        if (failure) {
          if (single) throw failure;
          firstError = firstError || failure;
          filesLeftOut.push({ name: p.file_name || p.name, reason: failure.details?.reason || 'planner-not-a-build' });
          continue;
        }
        stages.push({ parsed: p, made, report });
      }
    } finally {
      // The host built other builds in between: no snapshot it holds is of a saved revision.
      snapshotCache.clear();
    }
    if (!stages.length) throw firstError || new CopilotError(CODES.IMPORT_FAILED, 'No Build Planner file could be imported.', { reason: 'planner-no-files', files_left_out: filesLeftOut });

    // Earliest stage first, the most advanced last (it becomes the current revision).
    stages.sort((a, b) => a.report.level.value - b.report.level.value || a.report.counts.passives.in - b.report.counts.passives.in);
    const last = stages[stages.length - 1];
    const staged = stages.length > 1;
    const shared = plannerFile.commonName(stages.map((s) => s.parsed.name));
    const given = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    const buildName = (given || shared || last.parsed.name || `${last.report.ascendancy || last.report.class} ${last.report.level.value}`).slice(0, 120);
    const origin = (key) => last.parsed[key] || stages.map((s) => s.parsed[key]).find(Boolean) || '';

    let meta = null;
    try {
      stages.forEach((s, i) => {
        const xml = xmlFromText(s.made.xml);
        const info = infoFromXml(xml);
        s.index = i + 1;
        s.label = (plannerFile.stageLabel(s.parsed.name, shared) || s.parsed.file_name || `${s.report.level.value}`).slice(0, 80);
        const extra = fullDps.withMarks({ stage: { index: s.index, label: s.label, name: s.parsed.name, file: s.parsed.file_name || null, level: s.report.level.value, level_source: s.report.level.source } }, s.made.full_dps_marks);
        const rev = { label: staged ? s.label : 'import', reason: staged ? 'stage' : 'import', extra };
        meta = meta ? builds.addRevision(meta.id, xml, { ...rev, info }).meta : builds.create({ xml, name: buildName, info, source: { kind: 'build-planner' }, ...rev });
        s.revision = meta.current_revision;
      });
      meta = builds.patch(meta.id, {
        planner: {
          format: plannerFile.FORMAT,
          author: origin('author'),
          link: origin('link'),
          ...(archive?.name ? { archive: archive.name } : {}),
          stages: stages.map((s) => ({ index: s.index, revision: s.revision, label: s.label, name: s.parsed.name, file: s.parsed.file_name || null, level: s.report.level.value, level_source: s.report.level.source })),
        },
      });
      for (const s of stages) s.snapshot = await snapshotUnlocked(meta.id, { revision: s.revision });
    } catch (err) {
      if (meta) builds.remove(meta.id);
      if (err?.code === CODES.POB_NOT_CONFIGURED) throw err;
      throw new CopilotError(CODES.IMPORT_FAILED, `PoB2 could not load the build made from the Build Planner file: ${err?.message || err}`, { reason: 'planner-load-failed', engine: err?.details || null });
    }
    if (activate) writeConfig({ active: { build_id: meta.id, set_at: iso(now()) } });

    const warnings = plannerImport.warningsOf(last.report);
    if (staged) warnings.unshift(`PLANNER_STAGES: ${stages.length} stages were imported as revisions ${stages[0].revision} to ${last.revision} of this one build, from the earliest to the most advanced (the current one); list_build_stages shows them and every tool takes a stage's revision.`);
    if (filesLeftOut.length) warnings.push(`PLANNER_FILES_LEFT_OUT: ${filesLeftOut.length} files were not imported (planner.files_left_out says why)`);
    return {
      build: briefMeta(builds.get(meta.id)),
      snapshot: last.snapshot,
      warnings,
      outcome: 'created',
      planner: {
        format: plannerFile.FORMAT,
        author: origin('author') || null,
        link: origin('link') || null,
        ...(archive ? { archive: { name: archive.name || null, entries: archive.listed ?? null } } : {}),
        stages: stages.map((s) => ({ index: s.index, label: s.label, revision: s.revision, current: s === last, ...s.report })),
        files_left_out: filesLeftOut,
      },
      // For the caller's own headline numbers of each stage (not part of the answer as it is).
      stage_snapshots: stages.map((s) => s.snapshot),
    };
  }

  /**
   * The stages of a build that came from Build Planner files, in order, and the one a character of `level` is at:
   * the last stage whose level is not above it (the first one when the character is below all of them).
   */
  function buildStages(ref, { level } = {}) {
    const { meta } = resolveBuild(ref);
    const known = new Set(meta.revisions.map((r) => r.id));
    const stages = (meta.planner?.stages || []).filter((s) => known.has(s.revision)).map((s) => ({ ...s, current: s.revision === meta.current_revision }));
    const lv = Number(level);
    let at = null;
    let next = null;
    if (stages.length && Number.isFinite(lv) && lv >= 1) {
      const reached = stages.filter((s) => s.level <= lv);
      at = reached.length ? reached[reached.length - 1] : stages[0];
      next = stages[stages.indexOf(at) + 1] || null;
    }
    return { build: briefMeta(meta), planner: meta.planner ? { format: meta.planner.format, author: meta.planner.author || null, link: meta.planner.link || null } : null, stages, ...(at ? { at: { index: at.index, revision: at.revision, label: at.label, level: at.level, below_first: lv < stages[0].level }, next: next ? { index: next.index, revision: next.revision, label: next.label, level: next.level } : null } : {}) };
  }

  /** A build XML becomes a build of the register (r1): the same path for an import and for a build made from scratch. */
  async function storeNewBuildUnlocked({ fetched, xml, name, activate = true, created = false }) {
    const info = infoFromXml(xml);
    const defaultName = `${info.ascendancy || info.class || 'Build'}${info.level ? ` Lv ${info.level}` : ''}`;
    if (link) return importToSourceUnlocked({ fetched, xml, info, name, defaultName, activate });
    const meta = builds.create({ xml, name: name || defaultName, info, source: { kind: fetched.kind, url: fetched.url }, ...(created ? { label: 'new build', reason: 'create' } : {}) });
    const warnings = [];
    let snap = null;
    try {
      snap = await snapshotUnlocked(meta.id, {});
    } catch (err) {
      if (err?.code === CODES.POB_NOT_CONFIGURED) {
        warnings.push(err?.details?.engine_code === 'POB_FIRST_RUN' ? `Saved without engine validation: ${err.message}` : 'Saved without engine validation: PoB2 is not configured.');
      } else {
        builds.remove(meta.id);
        throw new CopilotError(CODES.IMPORT_FAILED, `PoB2 could not load this build: ${err?.message || err}`, { engine: err?.details || null });
      }
    }
    let finalMeta = builds.get(meta.id);
    const skillLabel = skillLabelOf(snap?.info);
    if (!name && skillLabel) finalMeta = builds.rename(meta.id, `${defaultName} · ${skillLabel}`);
    if (activate) writeConfig({ active: { build_id: meta.id, set_at: iso(now()) } });
    return { build: briefMeta(finalMeta), snapshot: snap, warnings };
  }

  // ---- item simulation -----------------------------------------------------------------------------------------------
  async function simulateItemUnlocked({ itemText, slot, ref, revision, simulation } = {}) {
    const text = String(itemText || '').replace(/\r\n/g, '\n').trim();
    if (!text) throw new CopilotError(CODES.INVALID_ARGS, 'Item text is empty.');
    if (NON_ENGLISH_ITEM.test(text)) {
      throw new CopilotError(CODES.ITEM_PARSE_FAILED, 'The item text is not in English. PoB2 only reads items copied from the English game client.', { reason: 'UNSUPPORTED_GAME_LANGUAGE' });
    }
    const snap = await snapshotUnlocked(ref, { revision, simulation });
    const { meta, rev } = resolveBuild(ref, revision);
    const { session } = sessionFor(meta, rev, simulation);
    const parsed = (await hostCall('copilot_bridge', { session, method: 'parse_item', params: { item_raw: text } }, undefined, CODES.ITEM_PARSE_FAILED)).result;
    const compatible = Array.isArray(parsed.compatible_slots) ? parsed.compatible_slots : [];
    const warnings = [];
    let slots = compatible.slice();
    if (slot) {
      if (compatible.includes(slot)) slots = [slot];
      else warnings.push(`SLOT_INCOMPATIBLE: '${slot}' is not a valid slot for this item; evaluated ${compatible.length ? compatible.join(', ') : 'no slot'} instead.`);
    }
    if (!slots.length) {
      throw new CopilotError(CODES.ITEM_PARSE_FAILED, `No compatible equipment slot in this build for '${parsed.display_name || parsed.category || 'item'}'.`, {
        reason: 'NO_COMPATIBLE_SLOT',
        item: parsed.item || null,
        weapon_layout: parsed.weapon_layout || null,
        weapon_layout_reason: parsed.weapon_layout_reason || null,
      });
    }
    if (parsed.weapon_layout && parsed.weapon_layout !== 'SUPPORTED' && parsed.weapon_layout_reason) warnings.push(`WEAPON_LAYOUT: ${parsed.weapon_layout_reason}`);
    const t0 = Date.now();
    const ev = (await hostCall('copilot_bridge', { session, method: 'evaluate_item_slots', params: { slots, item_raw: text, context: session.context } })).result;
    return { snap, parsed, compatible, warnings, evaluation: ev, eval_ms: Date.now() - t0 };
  }

  // ---- public API ----------------------------------------------------------------------------------------------------
  const api = {
    store,
    builds,
    resolvePobPath,
    setPobPath: (p) => exclusive(async () => setPobPath(p)),
    /** The player saw the "PoB2 version changed" notice: stop reporting it (status().pob_change becomes null). */
    dismissPobVersionChange: () => exclusive(async () => dismissPobVersionChange()),
    /**
     * One line for the model when the player's PoB2 is newer than every checked version; null otherwise (and when
     * there is no PoB2 folder). Never throws.
     */
    pobVersionNote() {
      try {
        const pob = resolvePobPath();
        const info = pobVersionInfo(pob.version);
        if (info.tested !== 'newer') return null;
        return (
          `The player's Path of Building 2 is version ${pob.version}, newer than the newest version checked with this app (${info.tested_latest}). ` +
          'Every number still comes from the player\'s PoB2. If a number or an error looks wrong, say once that this PoB2 version has not been checked with the app yet; otherwise do not bring it up.'
        );
      } catch {
        return null;
      }
    },

    async status() {
      let pob = null;
      let pobError = null;
      try {
        pob = resolvePobPath();
      } catch (err) {
        pobError = { code: err.code, message: err.message, details: err.details };
      }
      // With a folder: its version against the checked ones, and whether it changed since the last time.
      let pobChange = pob ? trackPobVersion(pob.version) : pobChangeOf(pobSeen());
      // The notice says so when a saved build lost its quest rewards with this PoB2 (D36).
      if (pobChange && pob) {
        const affected = questRewardsAffected(pob);
        if (affected.length) pobChange = { ...pobChange, quest_rewards: { code: quest.CODE_NOT_COUNTED, builds: affected.length, names: affected.slice(0, 5).map((b) => b.name) } };
      }
      const cfg = readConfig();
      const activeId = link ? activeBuildId() : null;
      return {
        data_dir: store.dir,
        pob: pob ? { ...pob, ...pobVersionInfo(pob.version) } : null,
        pob_error: pobError,
        pob_change: pobChange,
        active: link ? (activeId ? { build_id: activeId, set_at: null } : null) : cfg.active,
        build_source: link ? link.name : 'local',
        simulation: simulationOf(),
        build_count: visibleBuilds().length,
        worker: (worker || ownWorker)?.getStatus?.() || { state: 'idle', running: false },
      };
    },

    importBuild: (opts) => exclusive(() => importBuildUnlocked(opts)),

    /** Stages of a build imported from the game's Build Planner files (D39); no engine call. */
    buildStages,

    /** Classes and ascendancies of this PoB2's newest passive tree (read once per PoB2 version). */
    listClasses: () =>
      exclusive(async () => {
        const pob = resolvePobPath();
        const key = `${pob.path}|${pob.version}`;
        if (classCache.key !== key) {
          const out = await hostCall('copilot_blank', { pob_path: pob.path, method: 'list_classes', params: {} });
          snapshotCache.clear();
          classCache.key = key;
          classCache.value = { classes: out.result?.classes || [], tree_version: out.result?.tree_version || null };
        }
        return { ...classCache.value, pob_version: pob.version || null, source: sourceLabel(pob), as_of: iso(now()) };
      }),

    /**
     * A build from scratch: PoB2 itself creates the empty build (class, ascendancy, level) and writes its XML, which
     * goes into the register like an import (r1).
     */
    createBuild: ({ className, ascendancy, level, name, activate = true } = {}) =>
      exclusive(async () => {
        const wanted = String(className || '').trim();
        if (!wanted) throw new CopilotError(CODES.INVALID_ARGS, 'A class is required to create a build.');
        const pob = resolvePobPath();
        let made;
        try {
          made = (await hostCall('copilot_blank', { pob_path: pob.path, method: 'new_build', params: { class: wanted, ascendancy: ascendancy || '', level: level || 1 } })).result;
        } catch (err) {
          const code = err?.details?.engine_code;
          if (code === 'UNKNOWN_CLASS' || code === 'UNKNOWN_ASCENDANCY') throw new CopilotError(CODES.INVALID_ARGS, err.message, { reason: code === 'UNKNOWN_CLASS' ? 'unknown-class' : 'unknown-ascendancy', ...(err.details?.engine_details || {}) });
          throw err;
        }
        let xml = xmlFromText(made.xml);
        // A PoB2 with the campaign quest rewards as tree nodes (0.27.0 and newer) creates the build with none of them:
        // it is born with the ones the old Configuration tab counted by default, the same apply_quest_rewards writes.
        let questRewards = null;
        const catalog = quest.questCatalog(pob.program || pob.path);
        if (catalog && !catalog.has_config && (catalog.trees[made.tree_version] || []).length) {
          const edited = quest.correct(xml, catalog);
          if (edited.changed && edited.plan) {
            xml = edited.xml;
            questRewards = {
              mode: edited.plan.mode,
              allocated: edited.plan.rows.map((r) => ({ lines: r.lines, ...(r.node ? { node: r.node.name } : {}) })),
              not_added: edited.plan.extra_nodes.map((n) => n.name),
            };
          }
        }
        // No name given: only what PoB2 knows (ascendancy or class, and the level), no word of any language (D21). The
        // screen writes its own default name in the player's language and sends it; default_name tells the caller.
        const given = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
        const out = await storeNewBuildUnlocked({ fetched: { kind: 'created', url: null }, xml, name: given || `${made.ascendancy || made.class} ${made.level}`, activate, created: true });
        return { ...out, created: { class: made.class, ascendancy: made.ascendancy || null, level: made.level, tree_version: made.tree_version || null, ...(given ? {} : { default_name: true }), ...(questRewards ? { quest_rewards: questRewards } : {}) }, source: sourceLabel(pob), as_of: iso(now()) };
      }),

    listBuilds() {
      const active = activeBuildId();
      return visibleBuilds().map((m) => ({ ...briefMeta(m), active: m.id === active }));
    },

    /** True when the id is a build this engine lists (false for a build that left the build source). */
    hasBuild(id) {
      return visibleBuilds().some((m) => m.id === id);
    },

    /** 'local' (own register) or the name of the build source ('upgrader' in the app). */
    buildSource: link ? link.name : 'local',

    getBuild(ref) {
      return resolveBuild(ref).meta;
    },

    activeBuild() {
      const active = activeBuildId();
      const meta = active ? visibleBuilds().find((m) => m.id === active) : null;
      return meta ? briefMeta(meta) : null;
    },

    loadBuild: (ref, opts = {}) =>
      exclusive(async () => {
        const { meta } = resolveBuild(ref);
        const snap = await snapshotUnlocked(meta.id, { revision: opts.revision });
        if (link) {
          // The active build is the source's: changing it here changes it there (in the app, the Upgrader build).
          try {
            await buildSource.setActive(link.sourceIdOf(meta));
          } catch (err) {
            throw new CopilotError(CODES.UNAVAILABLE, `The build could not be made the active one: ${err?.message || err}`, { build_id: meta.id });
          }
        } else writeConfig({ active: { build_id: meta.id, set_at: iso(now()) } });
        return snap;
      }),

    removeBuild: (ref) =>
      exclusive(async () => {
        if (link) throw new CopilotError(CODES.UNAVAILABLE, 'Builds are removed in the app (Upgrader › Minhas builds), not by the copilot.');
        const { meta } = resolveBuild(ref);
        builds.remove(meta.id);
        if (readConfig().active?.build_id === meta.id) writeConfig({ active: null });
        return { removed: meta.id, name: meta.name };
      }),

    /**
     * What the build is to the player: 'reference' (the guide they follow), 'character' (their own) or null (no role).
     * One build per role: the build that had it loses it (role_taken_from). Nothing of the build itself changes.
     */
    setBuildRole: (ref, role) =>
      exclusive(async () => {
        const wanted = role === null || role === 'none' ? null : roleArg(role);
        if (role !== null && role !== 'none' && !wanted) throw new CopilotError(CODES.INVALID_ARGS, `role must be one of ${BUILD_ROLES.join(', ')} or none.`, { reason: 'unknown-role', roles: BUILD_ROLES });
        return setRoleUnlocked(resolveBuild(ref).meta.id, wanted);
      }),

    /** Changes only the display name: the id, the revisions and the branches stay. */
    renameBuild: (ref, name) =>
      exclusive(async () => {
        if (link) throw new CopilotError(CODES.UNAVAILABLE, 'Builds are renamed in the app that owns them, not by the copilot.');
        const text = String(name ?? '').replace(/\s+/g, ' ').trim();
        if (!text) throw new CopilotError(CODES.INVALID_ARGS, 'The new name is empty.');
        const { meta } = resolveBuild(ref);
        const next = builds.rename(meta.id, text.slice(0, 120));
        return { id: next.id, name: next.name, previous_name: meta.name };
      }),

    exportBuild(ref, { revision } = {}) {
      const { meta, rev } = resolveBuild(ref, revision);
      const xml = xmlOf(meta, rev);
      return { build: briefMeta(meta), revision: rev, xml, code: xmlUtil.encodePobCode(xml) };
    },

    /** XML-only facts (no engine): skill sets, tree specs, items, notes, saved PlayerStat. */
    xmlFacts(ref, { revision } = {}) {
      const { meta, rev } = resolveBuild(ref, revision);
      const xml = xmlOf(meta, rev);
      return { meta, rev, xml, skillSets: parseSkillSets(xml), treeSpecs: parseTreeSpecs(xml), items: parseItems(xml), notes: parseNotes(xml), playerStats: xmlUtil.parsePlayerStats(xml), config: xmlUtil.parseConfigInputs(xml) };
    },

    snapshot: (ref, opts) => exclusive(() => snapshotUnlocked(ref, opts)),

    simulateItem: (opts) => exclusive(() => simulateItemUnlocked(opts)),

    /** Two builds/revisions under the same simulation config. */
    compare: ({ a, b, simulation } = {}) =>
      exclusive(async () => {
        const left = await snapshotUnlocked(a?.build, { revision: a?.revision, simulation });
        const right = await snapshotUnlocked(b?.build, { revision: b?.revision, simulation });
        return { a: left, b: right };
      }),

    saveRevision: (ref, { label = '', code, xml } = {}) =>
      exclusive(async () => {
        const { meta, rev } = resolveBuild(ref);
        let text = xmlOf(meta, rev);
        let reason = 'checkpoint';
        if (code || xml) {
          text = xmlFromText(code || xml);
          reason = 'external';
        }
        // A checkpoint is the same file: the Full DPS marks of its skill groups go with it (not with new content).
        const extra = reason === 'checkpoint' ? fullDps.withMarks(undefined, fullDps.marksOf(rev)) : undefined;
        const out = builds.addRevision(meta.id, text, { label, reason, extra, info: infoFromXml(text) });
        if (reason === 'external') {
          try {
            await snapshotUnlocked(meta.id, {});
          } catch (err) {
            if (err?.code !== CODES.POB_NOT_CONFIGURED) {
              throw new CopilotError(CODES.IMPORT_FAILED, `Saved revision ${out.revision.id}, but PoB2 could not load it: ${err?.message || err}. Use restore_revision to go back.`);
            }
          }
        }
        return { build: briefMeta(out.meta), revision: out.revision };
      }),

    listRevisions(ref) {
      const { meta } = resolveBuild(ref);
      return { build: briefMeta(meta), current: meta.current_revision, revisions: meta.revisions.slice().reverse() };
    },

    restoreRevision: (ref, revId, { label } = {}) =>
      exclusive(async () => {
        const { meta, rev } = resolveBuild(ref, revId);
        if (rev.id === meta.current_revision) return { build: briefMeta(meta), revision: rev, unchanged: true };
        const xml = xmlOf(meta, rev);
        refuseHypotheticalOnMain(meta, null, xmlUtil.hypotheticalLines(xml));
        const out = builds.addRevision(meta.id, xml, { label: label || `restore of ${rev.id}`, reason: 'restore', extra: fullDps.withMarks(undefined, fullDps.marksOf(rev)), info: infoFromXml(xml) });
        return { build: briefMeta(out.meta), revision: out.revision, restored_from: rev.id };
      }),

    getSimulationConfig() {
      return simulationOf();
    },

    setSimulationConfig: (patch = {}) =>
      exclusive(async () => {
        const cur = simulationOf();
        const next = { ...cur };
        if (patch.reset) Object.assign(next, DEFAULT_SIMULATION, { pob_config: {} });
        if (patch.context !== undefined) {
          const c = String(patch.context).toUpperCase();
          if (!['MAP', 'BOSS', 'BUILD'].includes(c)) throw new CopilotError(CODES.INVALID_ARGS, `Unknown context '${patch.context}'.`);
          next.context = c;
        }
        if (patch.boss !== undefined) {
          if (patch.boss !== null && !BOSS_VALUES.includes(patch.boss)) throw new CopilotError(CODES.INVALID_ARGS, `boss must be one of ${BOSS_VALUES.join(', ')} or null.`);
          next.boss = patch.boss;
        }
        if (patch.enemy_level !== undefined) next.enemy_level = patch.enemy_level === null ? null : Number(patch.enemy_level);
        if (patch.enemy_resists !== undefined) next.enemy_resists = patch.enemy_resists === null ? null : { ...(cur.enemy_resists || {}), ...patch.enemy_resists };
        if (patch.pob_config !== undefined) {
          const merged = { ...(patch.reset ? {} : cur.pob_config) };
          for (const [k, v] of Object.entries(patch.pob_config || {})) {
            if (v === undefined) continue;
            merged[k] = v;
          }
          next.pob_config = merged;
        }
        writeConfig({ simulation: next });
        return next;
      }),

    /** Allowlisted bridge.lua call on a build (read-only or transactional). */
    bridge: (method, params, { build, revision, simulation } = {}) =>
      exclusive(async () => {
        const { meta, rev } = resolveBuild(build, revision);
        const { session } = sessionFor(meta, rev, simulation);
        return (await hostCall('copilot_bridge', { session, method, params })).result;
      }),

    /** copilot_bridge.lua call on a build. */
    lua: (method, params, { build, revision, simulation } = {}) =>
      exclusive(async () => {
        const { meta, rev } = resolveBuild(build, revision);
        const { session, pob, sim } = sessionFor(meta, rev, simulation);
        const out = await hostCall('copilot_lua', { session, method, params });
        return { result: out.result, meta, rev, scenario: out.scenario || null, simulation: sim, assumptions: assumptionsFor(sim, meta, rev), source: sourceLabel(pob), as_of: iso(now()) };
      }),

    /**
     * Writes an item into a slot as a new revision (verified by the engine before it is kept). PoB2 itself equips it and
     * writes the build (the lab's `equip` change and SaveDB), the way simulate_item and apply_build_changes measure it:
     * when the old item granted a skill, PoB2 sets that skill's group aside or drops it, and the revision numbers its
     * groups as PoB2 calculates them (D35). An edit of the file's text would keep the groups of an imported build in
     * the file's raw order, and a group PoB2 folded into the old item's skill would come back as gems the player has.
     */
    equipItem: ({ itemText, slot, build, label } = {}) =>
      exclusive(async () => {
        const text = String(itemText || '').replace(/\r\n/g, '\n').trim();
        if (!text) throw new CopilotError(CODES.INVALID_ARGS, 'Item text is empty.');
        const { meta, rev } = resolveBuild(build);
        const { session, pob } = sessionFor(meta, rev);
        const parsed = (await hostCall('copilot_bridge', { session, method: 'parse_item', params: { item_raw: text } }, undefined, CODES.ITEM_PARSE_FAILED)).result;
        const compatible = parsed.compatible_slots || [];
        const target = slot || compatible[0];
        if (!target || !compatible.includes(target)) {
          throw new CopilotError(CODES.INVALID_ARGS, `Slot '${target || '?'}' is not valid for this item.`, { compatible_slots: compatible });
        }
        if (/^Jewel /.test(target)) throw new CopilotError(CODES.UNAVAILABLE, 'equip_item does not write jewel sockets yet.');
        const norm = (await hostCall('copilot_lua', { session, method: 'normalize_item', params: { item_raw: text } }, undefined, CODES.ITEM_PARSE_FAILED)).result;
        const restore = restoreFor(session, meta, rev);
        const out = await hostCall('copilot_lua', { session, method: 'apply_changes', params: { ops: [{ op: 'equip', slot: target, item_raw: norm.raw }], with_xml: true, restore, full_dps_marks: fullDps.marksOf(rev) } });
        const r = out.result || {};
        const row = (r.ops || [])[0];
        if (row?.status !== 'applied' || !r.xml) {
          throw new CopilotError(CODES.ENGINE_ERROR, `PoB2 did not equip the item in ${target} (${row?.reason || 'no result'}); revision not saved.`, { reason: row?.reason || null, slot: target });
        }
        const xml = xmlFromText(r.xml);
        const hypothetical = Array.isArray(r.hypothetical) ? r.hypothetical.map(String) : [];
        refuseHypotheticalOnMain(meta, null, hypothetical);
        // Verify on a pending file first: a revision is only kept when PoB2 loads it with the item in place.
        const pendingRel = `builds/${meta.id}/pending-${process.pid}.xml`;
        store.writeText(pendingRel, xml);
        let check;
        try {
          const { session: s2 } = sessionFor(meta, rev, undefined, store.resolve(pendingRel));
          check = await hostCall('copilot_session', { session: s2 });
        } finally {
          store.remove(pendingRel);
        }
        const placed = (check.equipment || []).find((e) => e.slot === target);
        if (!placed || !placed.equipped || placed.base_name !== norm.base_name) {
          throw new CopilotError(CODES.ENGINE_ERROR, `PoB2 did not keep the item in ${target}; revision not saved.`, { placed: placed || null, expected: norm.base_name });
        }
        let extra = fullDps.withMarks(undefined, Array.isArray(r.full_dps?.marks) ? r.full_dps.marks : []);
        if (hypothetical.length) extra = { ...(extra || {}), hypothetical: { lines: hypothetical } };
        const added = builds.addRevision(meta.id, xml, { label: label || `equip ${norm.name || norm.base_name} in ${target}`, reason: 'equip_item', extra, info: infoFromXml(xml) });
        return { build: briefMeta(added.meta), revision: added.revision, previous_revision: rev.id, slot: target, item: norm, source: sourceLabel(pob), as_of: iso(now()) };
      }),

    /**
     * The campaign quest rewards of a build saved for the old PoB2 model, written the way the PoB2 in use counts them
     * (quest-rewards.cjs: quest nodes of the tree, or a custom modifier group when the build's tree has none) and
     * measured by PoB2 before and after, under the same simulation config. Nothing is saved unless `save`: then the
     * corrected file becomes a new revision (reason 'quest_rewards') on the current branch and is loaded again to
     * confirm it. The revision before it stays as it was.
     */
    /**
     * The campaign quest rewards a revision counts, each with the area level of its quest (quest-rewards.cjs
     * rewardTimeline), for the progression by level. null when the PoB2 in use counts them in its Configuration tab.
     */
    questTimeline({ build, revision } = {}) {
      const { meta, rev } = resolveBuild(build, revision);
      const pob = resolvePobPath();
      return quest.rewardTimeline(quest.questCatalog(pob.program || pob.path), xmlOf(meta, rev));
    },

    applyQuestRewards: ({ build, save = false, label, simulation } = {}) =>
      exclusive(async () => {
        const { meta, rev } = resolveBuild(build);
        const { pob } = sessionFor(meta, rev, simulation);
        const before = await snapshotUnlocked(meta.id, { revision: rev.id, simulation });
        const state = before.quest_rewards;
        const base = { meta, rev, state, before, pob, source: sourceLabel(pob), as_of: iso(now()) };
        if (!state || state.code !== quest.CODE_NOT_COUNTED) return { ...base, applicable: false, plan: null, after: null, saved: null };
        const catalog = quest.questCatalog(pob.program || pob.path);
        const edited = quest.correct(xmlOf(meta, rev), catalog);
        if (!edited.changed) return { ...base, applicable: false, plan: edited.plan, after: null, saved: null };
        // Measured on a pending file first: a revision is only kept when PoB2 loads the corrected build.
        const pendingRel = `builds/${meta.id}/pending-${process.pid}.xml`;
        store.writeText(pendingRel, edited.xml);
        let check;
        try {
          const { session: s2 } = sessionFor(meta, rev, simulation, store.resolve(pendingRel));
          check = await hostCall('copilot_session', { session: s2 });
        } finally {
          store.remove(pendingRel);
        }
        const after = { raw: check.metrics || {}, info: check.build || {} };
        const left = quest.assess(catalog, quest.buildFacts(edited.xml));
        if (left) throw new CopilotError(CODES.ENGINE_ERROR, 'The quest rewards could not be written into this build; nothing was saved.', { state: left });
        if (!save) return { ...base, applicable: true, plan: edited.plan, after, saved: null };
        const added = builds.addRevision(meta.id, edited.xml, {
          label: label || 'quest rewards',
          reason: 'quest_rewards',
          extra: fullDps.withMarks({ quest_rewards: { mode: edited.plan.mode, rewards: edited.plan.rows.length, unmatched: edited.plan.unmatched.length, pob_version: pob.version || null } }, fullDps.marksOf(rev)),
          info: infoFromXml(edited.xml),
        });
        let verified = null;
        try {
          verified = await snapshotUnlocked(meta.id, { revision: added.revision.id, simulation });
        } catch (err) {
          throw new CopilotError(CODES.ENGINE_ERROR, `Saved revision ${added.revision.id}, but PoB2 could not load it back: ${err?.message || err}. Use restore_revision to go back.`, { revision: added.revision.id });
        }
        return { ...base, applicable: true, plan: edited.plan, after: { raw: verified.raw, info: verified.info }, saved: { build: briefMeta(added.meta), revision: added.revision, previous_revision: rev.id } };
      }),

    // ---- Build Lab: branches and structured changes ----------------------------------------------------------------
    listBranches(ref) {
      const { meta } = resolveBuild(ref);
      const out = builds.listBranches(meta.id);
      return { build: briefMeta(out.meta), current: out.meta.current_branch, branches: out.branches, revisions: out.meta.revisions.slice() };
    },

    createBranch: (ref, name, opts = {}) =>
      exclusive(async () => {
        const { meta } = resolveBuild(ref);
        const out = builds.createBranch(meta.id, name, opts);
        return { build: briefMeta(out.meta), branch: out.branch };
      }),

    switchBranch: (ref, name) =>
      exclusive(async () => {
        const { meta } = resolveBuild(ref);
        const out = builds.switchBranch(meta.id, name);
        return { build: briefMeta(out.meta), branch: out.branch };
      }),

    deleteBranch: (ref, name) =>
      exclusive(async () => {
        const { meta } = resolveBuild(ref);
        const out = builds.deleteBranch(meta.id, name);
        return { build: briefMeta(out.meta), deleted: out.deleted };
      }),

    /**
     * Applies a list of structured changes (copilot_bridge.lua apply_changes) to a revision and measures before and
     * after under the same simulation config. Nothing is saved unless `save` is true: then the build as PoB2 writes it
     * becomes a new revision on `branch` (default: the current one), loaded again from the file to confirm the numbers.
     * A list is saved whole or not at all: one change PoB2 did not apply as asked refuses the save (CONFLICT,
     * details.reason 'changes-not-applied', details.ops = PoB2's row per change).
     * `keepXml` returns the changed build's XML without saving (experiment candidates keep it for a later promotion).
     */
    applyChanges: ({ build, revision, branch, ops, save = false, keepXml = false, label, extra, simulation, mergeParents } = {}) =>
      exclusive(async () => {
        if (!Array.isArray(ops) || !ops.length) throw new CopilotError(CODES.INVALID_ARGS, 'No changes to apply.');
        const first = resolveBuild(build, revision);
        const meta = first.meta;
        const target = branch ? builds.resolveBranch(meta, branch) : null;
        // Without an explicit revision, a named branch means "on top of that branch's head".
        const rev = !revision && target ? builds.getRevision(meta, meta.branches[target].head) : first.rev;
        const { session, pob, sim } = sessionFor(meta, rev, simulation);
        const restore = restoreFor(session, meta, rev);
        const t0 = Date.now();
        const out = await hostCall('copilot_lua', { session, method: 'apply_changes', params: { ops, with_xml: !!(save || keepXml), restore, full_dps_marks: fullDps.marksOf(rev) } });
        const r = out.result || {};
        // Full DPS marks of the changed build (the groups Lodestar created or set), kept with a saved revision.
        const fullDpsMarks = Array.isArray(r.full_dps?.marks) ? r.full_dps.marks : [];
        // Hypothetical modifier lines the changed build carries (the revision's own plus the ones of these changes).
        const hypothetical = Array.isArray(r.hypothetical) ? r.hypothetical.map(String) : [];
        // A what-if measured on a build whose quest rewards are not counted says so: both sides of it are low.
        const questRewards = questRewardsOf(meta, rev, pob);
        const questLine = quest.warningLine(questRewards, pob.version);
        const base = { meta, rev, result: r, pob, simulation: sim, assumptions: assumptionsFor(sim, meta, rev), scenario: out.scenario || null, hypothetical, full_dps: fullDps.picture(r.full_dps), full_dps_marks: fullDpsMarks, source: sourceLabel(pob), as_of: iso(now()), eval_ms: Date.now() - t0, quest_rewards: questRewards, build_warnings: questLine ? [questLine] : [] };
        if (!save) return base;
        // All or nothing: a revision never holds part of what was asked (engine/change-rows.cjs). One change PoB2 did not
        // apply as asked keeps the whole list from being saved; the rows say which and why.
        const notApplied = changeRows.notApplied(r.ops);
        if (notApplied.length) {
          throw new CopilotError(CODES.CONFLICT, `${notApplied.length} of ${ops.length} change(s) could not be applied as asked (${notApplied.map((row) => `#${row.index} ${row.op}: ${row.reason || 'MODIFIER_NOT_VERIFIED'}`).join(', ')}); nothing was saved.`, { reason: 'changes-not-applied', ops: r.ops || [] });
        }
        if (!r.applied || !r.xml) throw new CopilotError(CODES.CONFLICT, 'None of the changes could be applied; nothing was saved.', { ops: r.ops || [] });
        refuseHypotheticalOnMain(meta, target, hypothetical);
        if (hypothetical.length) extra = { ...(extra || {}), hypothetical: { lines: hypothetical } };
        extra = fullDps.withMarks(extra, fullDpsMarks);
        // The node name PoB2 resolved goes with the recorded change: the version graph reads it without the engine.
        const recorded = ops.map((op, i) => {
          const name = (r.ops || [])[i]?.detail?.name;
          return name && !op.name && (op.op === 'allocate' || op.op === 'deallocate') ? { ...op, name: String(name).slice(0, 80) } : op;
        });
        const xml = xmlFromText(r.xml);
        const added = builds.addRevision(meta.id, xml, { branch: target || undefined, parents: [rev.id, ...(Array.isArray(mergeParents) ? mergeParents : [])], label: label || 'lab change', reason: mergeParents?.length ? 'merge' : 'lab', changes: recorded, extra, info: infoFromXml(xml) });
        let verified = null;
        try {
          verified = await snapshotUnlocked(meta.id, { revision: added.revision.id, simulation });
        } catch (err) {
          throw new CopilotError(CODES.ENGINE_ERROR, `Saved revision ${added.revision.id}, but PoB2 could not load it back: ${err?.message || err}. Use restore_revision to go back.`, { revision: added.revision.id });
        }
        return { ...base, saved: { build: briefMeta(added.meta), revision: added.revision, branch: added.revision.branch, snapshot: verified } };
      }),

    /**
     * The facts of a revision as PoB2 itself writes the build (loaded and saved again, no change). An imported file
     * and a revision saved by PoB2 differ in group order, renamed bases and nodes that no longer exist; comparing
     * both in this form leaves only real differences.
     */
    canonicalFacts: ({ build, revision } = {}) =>
      exclusive(async () => {
        const { meta, rev } = resolveBuild(build, revision);
        const { session } = sessionFor(meta, rev);
        const restore = restoreFor(session, meta, rev);
        const out = await hostCall('copilot_lua', { session, method: 'apply_changes', params: { ops: [], with_xml: true, force_xml: true, restore } });
        const xml = xmlFromText(out.result?.xml || '');
        return { meta, rev, xml, skillSets: parseSkillSets(xml), treeSpecs: parseTreeSpecs(xml), items: parseItems(xml), config: xmlUtil.parseConfigInputs(xml) };
      }),

    /**
     * Saves a build XML produced elsewhere in the lab (an experiment candidate, a merge) as a new revision on a
     * branch, with its parents, and loads it from the file to confirm it.
     */
    addLabRevision: ({ build, branch, xml, parents, label, reason = 'lab', changes, extra, simulation } = {}) =>
      exclusive(async () => {
        const { meta } = resolveBuild(build);
        const target = branch ? builds.resolveBranch(meta, branch) : meta.current_branch;
        const text = xmlFromText(xml);
        const hypothetical = xmlUtil.hypotheticalLines(text);
        refuseHypotheticalOnMain(meta, target, hypothetical);
        if (hypothetical.length) extra = { ...(extra || {}), hypothetical: { lines: hypothetical } };
        const added = builds.addRevision(meta.id, text, { branch: target, parents: parents && parents.length ? parents : [meta.branches[target].head], label, reason, changes, extra, info: infoFromXml(text) });
        let snapshot = null;
        try {
          snapshot = await snapshotUnlocked(meta.id, { revision: added.revision.id, simulation });
        } catch (err) {
          if (err?.code !== CODES.POB_NOT_CONFIGURED) throw new CopilotError(CODES.ENGINE_ERROR, `Saved revision ${added.revision.id}, but PoB2 could not load it back: ${err?.message || err}.`, { revision: added.revision.id });
        }
        return { build: briefMeta(added.meta), revision: added.revision, branch: target, snapshot };
      }),

    /** Milliseconds since the last PoB2 call ended; 0 while one is running; Infinity when none was made yet. */
    idleMs: () => (hostCalls > 0 ? 0 : hostLastAt ? Date.now() - hostLastAt : Infinity),

    /**
     * Stops the PoB2 process and forgets what was calculated. The engine stays usable: the next call starts PoB2
     * again, in whatever folder resolvePobPath() gives then (the managed copy changing version calls this).
     */
    async shutdown() {
      const w = ownWorker;
      ownWorker = null;
      snapshotCache.clear();
      pobCache = null;
      if (w) await w.shutdown();
    },
  };

  // Helpers the tool layer needs (pure).
  api.helpers = { metrics, judgeSlot, xml: xmlUtil, sha256, briefMeta, assumptionsFor, CONTEXT_ASSUMPTIONS, BOSS_VALUES, modifierLines, hypotheticalWarnings, fullDps };
  /** Hypothetical modifier lines saved in a revision ([] when none). */
  api.hypotheticalOf = (ref, revision) => {
    const { meta, rev } = resolveBuild(ref, revision);
    return hypotheticalOf(meta, rev);
  };
  return api;
}

module.exports = { createEngine, isNinjaLink, DEFAULT_SIMULATION, CONTEXT_KEYS, modifierLines, hypotheticalWarnings, MAX_SCENARIO_MODIFIERS };
