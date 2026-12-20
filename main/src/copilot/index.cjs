'use strict';
/**
 * Single entry point of the copilot, used by the app, the CLI (scripts/copilot.mjs) and the MCP server.
 *
 *   const { engine, toolbox, services, shutdown } = createCopilot({ dataDir, pobPath, log, fetchImpl, league });
 *
 * dataDir is the app's data folder (app.getPath('userData') in the app; --data-dir or LODESTAR_COPILOT_DATA in scripts);
 * the copilot keeps its files in <dataDir>/copilot. Services: engine (PoB2), store, notes (the player notes, the
 * memory between conversations), knowledge (PoB2 data files, guides), wiki (poe2wiki.net lookups, only when a tool asks)
 * and market (poe.ninja). Nothing starts until a tool needs it: the PoB2
 * engine process is spawned on the first engine call, the knowledge index is built on the first knowledge call and the
 * market fetches only when a market tool asks. Pure Node.js (no require('electron') here or below, except the PoB worker, which
 * uses utilityProcess only when it runs inside Electron).
 */
const path = require('node:path');
const { CopilotError, CODES } = require('./errors.cjs');
const { createToolbox, DEFAULT_GROUPS } = require('./tools/registry.cjs');
const { createJsonStore } = require('./store/json-store.cjs');
const { createEngine } = require('./engine/engine.cjs');

function resolveDataDir(dataDir, env = process.env) {
  const dir = String(dataDir || env.LODESTAR_COPILOT_DATA || '').trim();
  if (!dir) {
    throw new CopilotError(CODES.INVALID_ARGS, 'createCopilot needs dataDir (or LODESTAR_COPILOT_DATA).');
  }
  return path.resolve(dir);
}

/**
 * Data folder for scripts (CLI, MCP server) when none is given: LODESTAR_COPILOT_DATA, then GDE_USER_DATA (the app's
 * dev override), then the app's own userData (%APPDATA%/<package name>), so the CLI sees the same builds as the app.
 */
function defaultDataDir(env = process.env) {
  if (env.LODESTAR_COPILOT_DATA) return path.resolve(env.LODESTAR_COPILOT_DATA);
  if (env.GDE_USER_DATA) return path.resolve(env.GDE_USER_DATA);
  let name = 'lodestar';
  try {
    name = require('../../../package.json').name || name;
  } catch {
    /* keep default */
  }
  const base = env.APPDATA || (process.platform === 'darwin' ? path.join(env.HOME || '', 'Library', 'Application Support') : env.XDG_CONFIG_HOME || path.join(env.HOME || '', '.config'));
  return path.join(base, name);
}

/**
 * @param {object} opts
 * @param {string} [opts.dataDir] app data folder; the copilot uses <dataDir>/copilot
 * @param {string|Function} [opts.pobPath] PoB2 folder (or a function returning the current setting); overrides saved
 *   config, LODESTAR_POB_PATH and discovery
 * @param {Function} [opts.log] (message, meta) => void; never receives secrets
 * @param {object} [opts.extraServices] merged into services; can override engine/store/knowledge/market (tests)
 * @param {Array} [opts.groups] toolbox groups, default DEFAULT_GROUPS of tools/registry.cjs (missing files skipped)
 * @param {object} [opts.engineOptions] extra options for createEngine (worker, env, timeouts, importer)
 * @param {boolean} [opts.knowledge] build the knowledge service (default true)
 * @param {boolean} [opts.market] build the market service (default true)
 * @param {boolean|Function} [opts.repoe] RePoE game data export (default true); false, or a function returning false, turns it off
 * @param {boolean|Function} [opts.wiki] wiki lookups (default true); false, or a function returning false, turns them
 *   off (the tools then answer UNAVAILABLE)
 * @param {object} [opts.jev] Jev as the lab's decision provider: { enabled: boolean|Function, getKey: () => string, settings: () => ({ route, baseUrl, model }) }.
 * @param {object} [opts.poe2db] PoE2DB lookups through Firecrawl: { enabled: boolean|Function, getKey: () => string }.
 *   Off by default; without the switch or the player's key its two tools are not offered (docs/decisoes.md D18)
 * @param {object} [opts.forum] official patch notes from the game's forum, through Firecrawl (D37): { enabled: boolean|Function, getKey: () => string }.
 *   The switch comes on (FORUM_DEFAULT), but without the player's Firecrawl key nothing is asked
 * @param {object} [opts.freshness] background checks of the knowledge base (D34): { enabled: boolean|Function, active: () => boolean }.
 *   Without `active` nothing is checked in the background (CLI, MCP server); the state is still read from what is saved
 * @param {Function} [opts.fetchImpl] network for the market, the wiki and PoE2DB (Electron net.fetch in the app; Node fetch by default)
 * @param {string|Function} [opts.league] market league when a call names none (default: the current trade league)
 */
function createCopilot({
  dataDir,
  pobPath,
  log = () => {},
  extraServices = {},
  groups = DEFAULT_GROUPS,
  engineOptions = {},
  knowledge: withKnowledge = true,
  market: withMarket = true,
  wiki: withWiki = true,
  repoe: withRepoe = true,
  poe2db: poe2dbOptions = null,
  forum: forumOptions = null,
  jev: jevOptions = null,
  freshness: freshnessOptions = null,
  fetchImpl,
  league,
} = {}) {
  const logFn = typeof log === 'function' ? log : () => {};
  const root = resolveDataDir(dataDir, engineOptions.env);
  const store = extraServices.store || createJsonStore({ dir: path.join(root, 'copilot'), log: logFn });
  const engine = extraServices.engine || createEngine({ dataDir: root, pobPath, log: logFn, store, ...engineOptions });
  const services = { ...extraServices, engine, store };
  if (services.notes === undefined) {
    // Player notes (memory between conversations, D15): plain files in <dataDir>/copilot/notes; nothing is read until asked.
    const { createNotes, buildsFromEngine } = require('./notes/notes.cjs');
    services.notes = createNotes({ dir: path.join(root, 'copilot', 'notes'), builds: buildsFromEngine(engine), log: logFn });
  }

  if (services.knowledge === undefined && withKnowledge) {
    const { createKnowledge } = require('./knowledge/knowledge.cjs');
    // The knowledge index reads the same PoB2 folder the engine uses (argument, saved config, env, discovery).
    const enginePob = () => {
      try {
        return engine.resolvePobPath?.().path || '';
      } catch {
        return '';
      }
    };
    services.knowledge = createKnowledge({ pobPath: enginePob, dataDir: root, log: logFn });
  }
  if (services.wiki === undefined && withKnowledge) {
    // Community wiki, asked only when a tool calls it; `wiki: false` (or a getter returning false) keeps it off.
    const { createWiki } = require('./knowledge/wiki.cjs');
    services.wiki = createWiki({ dataDir: root, fetchImpl, log: logFn, enabled: withWiki });
  }
  if (services.repoe === undefined && withKnowledge) {
    // RePoE game data export, downloaded to the player's cache only when a tool asks; `repoe: false` keeps it off.
    const { createRepoe } = require('./knowledge/repoe.cjs');
    services.repoe = createRepoe({ dataDir: root, fetchImpl, log: logFn, enabled: withRepoe });
  }
  // One Firecrawl client for the sources that use the player's key (PoE2DB and the official forum): one request at a
  // time for the whole account. Built only when one of them is.
  let firecrawlClient = null;
  const firecrawl = () => (firecrawlClient ||= require('./knowledge/firecrawl.cjs').createFirecrawl({ fetchImpl, log: logFn }));
  if (services.poe2db === undefined && withKnowledge) {
    // PoE2DB through Firecrawl, with the player's own key: off unless the app passes the switch and the key getter.
    const { createPoe2db } = require('./knowledge/poe2db.cjs');
    const reader = require('./knowledge/pob-data-reader.cjs');
    let seen = { at: 0, pob: '', version: null };
    // The game version of the local data (the newest tree in the PoB2 folder): saved pages are read again when it changes.
    const gameVersion = () => {
      let pob = '';
      try {
        pob = engine.resolvePobPath?.().path || '';
      } catch {
        pob = '';
      }
      if (seen.pob === pob && Date.now() - seen.at < 5 * 60_000) return seen.version;
      const program = pob ? reader.programFolder(pob) : null;
      seen = { at: Date.now(), pob, version: program ? reader.versionInfo(program).game_version : null };
      return seen.version;
    };
    services.poe2db = createPoe2db({ dataDir: root, fetchImpl, log: logFn, enabled: poe2dbOptions?.enabled ?? false, getKey: poe2dbOptions?.getKey, gameVersion, firecrawl: firecrawl() });
  }
  if (services.forum === undefined && withKnowledge) {
    // Official patch notes from the game's forum, read through Firecrawl with the player's own key (D37). Without the
    // key getter of the app (CLI, MCP server) there is no key, so nothing is asked.
    const { createForum, FORUM_DEFAULT } = require('./knowledge/forum.cjs');
    services.forum = createForum({ dataDir: root, log: logFn, enabled: forumOptions?.enabled ?? FORUM_DEFAULT, getKey: forumOptions?.getKey, firecrawl: firecrawl() });
  }
  if (services.patches === undefined && withKnowledge && (services.wiki || services.forum)) {
    // Game patch notes (D34): the wiki, through the wiki service (same switch, pause and cap), and the official forum
    // when it is on (D37), put together by version and saved in the player's cache.
    const { createPatches } = require('./knowledge/patches.cjs');
    services.patches = createPatches({ dataDir: root, wiki: services.wiki || null, forum: services.forum || null, fetchImpl, log: logFn });
  }
  if (services.pobRelease === undefined && withKnowledge) {
    // The newest PoB2 published: only reported, never downloaded.
    const { createPobRelease } = require('./knowledge/pob-release.cjs');
    services.pobRelease = createPobRelease({ dataDir: root, fetchImpl, log: logFn });
  }
  if (services.freshness === undefined && withKnowledge) {
    // How up to date the base is (D34). Asks nothing by itself here: the app starts the background checks
    // (app-host.cjs); the CLI and the MCP server only read what is saved.
    const { createFreshness } = require('./knowledge/freshness.cjs');
    const reader = require('./knowledge/pob-data-reader.cjs');
    let seen = { at: 0, pob: '', info: null };
    const pobInfo = () => {
      let pob = null;
      try {
        pob = engine.resolvePobPath?.() || null;
      } catch {
        pob = null;
      }
      const folder = pob?.path || '';
      if (seen.pob === folder && Date.now() - seen.at < 5 * 60_000) return seen.info;
      const program = folder ? reader.programFolder(folder) : null;
      const info = program ? reader.versionInfo(program) : null;
      seen = { at: Date.now(), pob: folder, info: folder ? { version: pob.version || info?.pob_version || null, date: info?.pob_release_date || null } : null };
      return seen.info;
    };
    services.freshness = createFreshness({
      dataDir: root,
      patches: services.patches || null,
      pobRelease: services.pobRelease || null,
      repoe: services.repoe || null,
      pobInfo,
      enabled: freshnessOptions?.enabled ?? true,
      active: freshnessOptions?.active ?? (() => false),
      log: logFn,
    });
  }
  if (services.market === undefined && withMarket) {
    const { createMarket } = require('./market/market.cjs');
    services.market = createMarket({ dataDir: root, fetchImpl, log: logFn, league });
  }
  if (services.lab === undefined) {
    // Build Lab: structured changes, branches and experiment campaigns over the engine (lab/lab.cjs).
    const { createLab } = require('./lab/lab.cjs');
    // Optional decision provider (Jev): off unless the player turned it on and saved a key.
    if (services.jev === undefined) {
      const { createJev } = require('./lab/jev.cjs');
      services.jev = createJev({ fetchImpl, log: logFn, enabled: jevOptions?.enabled ?? false, getKey: jevOptions?.getKey, settings: jevOptions?.settings });
    }
    services.lab = createLab({ engine, store, decision: services.jev, log: logFn });
  }
  if (services.scenarios === undefined && services.lab) {
    // Named scenarios and the scenario matrix (lab/scenarios.cjs): how a build is measured, never a change to it.
    const { createScenarios } = require('./lab/scenarios.cjs');
    services.scenarios = createScenarios({ engine, store, lab: services.lab, log: logFn });
  }

  const toolbox = createToolbox({ groups, services, log: logFn });

  let closed = false;
  async function shutdown() {
    if (closed) return;
    closed = true;
    services.freshness?.stop?.();
    try {
      await services.lab?.shutdown?.();
    } catch (err) {
      logFn('copilot shutdown: lab', { error: String(err?.message || err) });
    }
    try {
      await engine.shutdown?.();
    } catch (err) {
      logFn('copilot shutdown: engine', { error: String(err?.message || err) });
    }
  }

  return { engine, toolbox, services, store, dataDir: root, shutdown };
}

module.exports = { createCopilot, resolveDataDir, defaultDataDir };
