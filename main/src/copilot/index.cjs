'use strict';
/**
 * Single entry point of the copilot, used by the app, the CLI (scripts/copilot.mjs) and the MCP server.
 *
 *   const { engine, toolbox, shutdown } = createCopilot({ dataDir, pobPath, log, extraServices });
 *
 * dataDir is the app's data folder (app.getPath('userData') in the app; --data-dir or LODESTAR_COPILOT_DATA in scripts);
 * the copilot keeps its files in <dataDir>/copilot. Nothing starts until a tool needs it: the PoB2 engine process is
 * spawned on the first engine call. Pure Node.js (no require('electron') here or below, except the PoB worker, which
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
 * @param {string} [opts.pobPath] PoB2 folder; overrides saved config, LODESTAR_POB_PATH and discovery
 * @param {Function} [opts.log] (message, meta) => void; never receives secrets
 * @param {object} [opts.extraServices] merged into services (knowledge, market, ...); can override engine/store for tests
 * @param {Array} [opts.groups] toolbox groups, default ['build', 'knowledge', 'market', 'plan'] (missing files skipped)
 * @param {object} [opts.engineOptions] extra options for createEngine (worker, env, timeouts)
 */
function createCopilot({ dataDir, pobPath, log = () => {}, extraServices = {}, groups = DEFAULT_GROUPS, engineOptions = {} } = {}) {
  const logFn = typeof log === 'function' ? log : () => {};
  const root = resolveDataDir(dataDir, engineOptions.env);
  const store = extraServices.store || createJsonStore({ dir: path.join(root, 'copilot'), log: logFn });
  const engine = extraServices.engine || createEngine({ dataDir: root, pobPath, log: logFn, store, ...engineOptions });
  const services = { ...extraServices, engine, store };
  const toolbox = createToolbox({ groups, services, log: logFn });

  let closed = false;
  async function shutdown() {
    if (closed) return;
    closed = true;
    try {
      await engine.shutdown?.();
    } catch (err) {
      logFn('copilot shutdown: engine', { error: String(err?.message || err) });
    }
  }

  return { engine, toolbox, services, store, dataDir: root, shutdown };
}

module.exports = { createCopilot, resolveDataDir, defaultDataDir };
