'use strict';
/**
 * Extra methods of the PoB2 host process (main/src/pob/pob-host-process.cjs) for the copilot: copilot_session,
 * copilot_bridge, copilot_lua and copilot_blank (no build file: the class list and a new empty build). They run inside
 * the host child process, next to the inherited handlers, and receive its HostState. The hook that registers them is
 * the only change in the inherited host file.
 *
 * Every request carries a session { pob_path, build_path, context, config }: the build is (re)loaded only when the file,
 * its bytes, the context or the simulation config changed, so concurrent users of the engine never see each other's
 * state. config = { set, unset, custom_mods?, campaign_level? }: custom_mods are the scenario's hypothetical modifier
 * lines and campaign_level the enemy of a character of that level (copilot_bridge.lua apply_config).
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { PobError } = require('../../pob/lua-host.cjs');

const COPILOT_LUA = path.join(__dirname, '..', '..', 'pob', 'lua', 'copilot_bridge.lua');
const COPILOT_LUA_EXTRA = ['copilot_origin.lua'];

// Inherited bridge.lua methods the copilot may call: read-only, or transactional with their own restore.
const BRIDGE_ALLOW = new Set([
  'engine_info',
  'get_build_info',
  'get_metrics',
  'get_equipment',
  'list_loadouts',
  'list_item_sets',
  'list_tree_sets',
  'parse_item',
  'resolve_compatible_slots',
  'describe_item',
  'evaluate_item_slots',
  'evaluate_candidate',
  'evaluate_slot_cleared',
  'evaluate_gear_plan',
  'evaluate_tree_path',
  'get_skill_report',
  'get_tree_snapshot',
  'get_weapon_set_context',
  'list_calculable_effects',
  'get_composition_audit',
]);

// copilot_bridge.lua methods that leave the build mutated: the host unloads it afterwards.
const LUA_MUTATING = new Set(['passives_eval', 'gem_swap_eval', 'pristine_stats', 'support_search', 'passive_search', 'export_build_planner_convert', 'apply_changes', 'milestone', 'gear_audit', 'passive_audit', 'passive_swap']);

// copilot_bridge.lua methods that need no build file: they open an empty build themselves.
const LUA_BLANK = new Set(['list_classes', 'new_build', 'import_build_planner']);

function normalizeContext(value) {
  return String(value || 'MAP').trim().toUpperCase() === 'BOSS' ? 'BOSS' : 'MAP';
}

// Same token as pob-host-process.cjs (not exported there): bytes, mtime and size.
function fileRevisionToken(filePath) {
  const buf = fs.readFileSync(filePath);
  const st = fs.statSync(filePath);
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  return `${sha}:${Math.trunc(st.mtimeMs)}:${st.size}`;
}

function configSignature(config) {
  const set = config?.set && typeof config.set === 'object' ? config.set : {};
  const unset = Array.isArray(config?.unset) ? config.unset.map(String).sort() : [];
  const keys = Object.keys(set).sort();
  const sig = [keys.map((k) => [k, set[k]]), unset];
  const custom = customMods(config);
  const campaign = campaignLevel(config);
  // Only when present, so a session without them keeps the signature it always had.
  if (custom.length || campaign !== null) sig.push(custom, campaign);
  return JSON.stringify(sig);
}

function customMods(config) {
  return Array.isArray(config?.custom_mods) ? config.custom_mods.map((l) => String(l)).filter((l) => l.trim()) : [];
}

function campaignLevel(config) {
  const n = Number(config?.campaign_level);
  return config?.campaign_level != null && Number.isFinite(n) ? Math.trunc(n) : null;
}

/**
 * Loads copilot_bridge.lua into the host's Lua state once. It has to happen before the host loads its first build:
 * the file numbers the skill groups of the build file as PoB2 reads them (copilot_bridge.lua skill_groups, D35).
 */
function ensureCopilotLua(host) {
  if (!host._booted) host.boot();
  if (!host._copilotLoaded) {
    if (!fs.existsSync(COPILOT_LUA)) throw new PobError('COPILOT_LUA_MISSING', `copilot_bridge.lua not found at ${COPILOT_LUA}`);
    host._withProgramCwd(() => host._loadFileBuffer(COPILOT_LUA, 'copilot_bridge.lua'));
    // Files that add methods to copilot_bridge.lua's table (they read lodestar_copilot_shared).
    for (const name of COPILOT_LUA_EXTRA) host._withProgramCwd(() => host._loadFileBuffer(path.join(path.dirname(COPILOT_LUA), name), name));
    host._copilotLoaded = true;
  }
}

function dispatchCopilotLua(host, method, params = {}) {
  ensureCopilotLua(host);
  const payload = JSON.stringify({ method, params: params || {} });
  const raw = host._withProgramCwd(() => {
    host.api.lua_getfield(host.L, -10002, 'lodestar_copilot_dispatch');
    host.api.lua_pushstring(host.L, payload);
    host._check(host.api.lua_pcall(host.L, 1, 1, 0), `copilot:${method}`);
    const msg = host._readLuaString(-1);
    host.api.lua_settop(host.L, 0);
    return msg;
  });
  if (!raw) throw new PobError('COPILOT_LUA_EMPTY', `Empty response from copilot_bridge.lua for '${method}'.`);
  let reply;
  try {
    reply = JSON.parse(raw);
  } catch (err) {
    throw new PobError('COPILOT_LUA_INVALID_JSON', `Invalid JSON from copilot_bridge.lua for '${method}': ${err?.message || err}`);
  }
  if (!reply.ok) {
    const e = reply.error || {};
    throw new PobError(e.code || 'COPILOT_LUA_ERROR', e.message || `copilot_bridge.lua call '${method}' failed.`, e.details ?? null);
  }
  return reply.result ?? {};
}

/** Drops the bridge's cached build: the next load re-parses the XML file. */
function invalidate(state) {
  try {
    if (state.host?._booted) state.host.dispatchBridge('unload_build', {});
  } catch {
    /* ignore */
  }
  state.buildRevision = '';
  state.itemCache?.invalidate?.();
  state.copilot = null;
}

// Fingerprints repeat the whole equipment and tree in every block; the copilot never reads them.
function slim(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 5) return value;
  if (Array.isArray(value)) return value.map((v) => slim(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === 'fingerprint' || k === 'semantic' || k === 'perf') continue;
    out[k] = slim(v, depth + 1);
  }
  return out;
}

function ensureSession(state, session = {}) {
  const rawBuild = String(session.build_path || '').trim();
  if (!rawBuild) throw new PobError('NO_BUILD_LOADED', 'No build file in the copilot session.');
  const buildPath = path.resolve(rawBuild);
  if (!fs.existsSync(buildPath)) throw new PobError('BUILD_NOT_FOUND', `Build XML file not found: ${buildPath}`);
  const context = normalizeContext(session.context);
  const config = session.config && typeof session.config === 'object' ? session.config : {};
  const sig = configSignature(config);
  const token = fileRevisionToken(buildPath);
  const prev = state.copilot;

  const same =
    state.host &&
    prev &&
    state.buildPath === buildPath &&
    state.buildRevision === token &&
    state.context === context &&
    !state.itemSet &&
    !state.treeSet &&
    !state.loadout &&
    prev.sig === sig;
  if (same) return { reloaded: false, cached: true, scenario: prev.scenario || null };

  // A different config on the same build: start from the file again, so removed overrides fall back to the build's.
  if (prev && prev.sig !== sig && state.buildPath === buildPath) invalidate(state);

  // PoB2 starting (its Lua modules and game data being read) is timed apart from the build load, so a slow start
  // shows in the app log (the engine logs it). loadBuild() below finds the host already up.
  const hostBefore = state.host;
  const tBoot = Date.now();
  state.ensureHost(session.pob_path);
  ensureCopilotLua(state.host);
  const bootMs = state.host !== hostBefore ? Date.now() - tBoot : 0;

  const res = state.loadBuild({ pob_path: session.pob_path, build_path: buildPath, context, item_set: '', tree_set: '', loadout: '' });
  const custom = customMods(config);
  const campaign = campaignLevel(config);
  const hasConfig = Object.keys(config.set || {}).length > 0 || (config.unset || []).length > 0 || custom.length > 0 || campaign !== null;
  // What the scenario's own inputs became in PoB2: each hypothetical line with its status, the campaign enemy used.
  let scenario = prev && prev.sig === sig && prev.buildPath === buildPath ? prev.scenario || null : null;
  // bridge.lua re-applies its context keys on reload and on a context change: overrides go on top every time.
  if (hasConfig && (res.reloaded || !prev || prev.sig !== sig || prev.context !== context || prev.buildPath !== buildPath)) {
    const applied = dispatchCopilotLua(state.host, 'apply_config', {
      set: config.set || {},
      unset: config.unset || [],
      ...(custom.length ? { custom_mods: custom } : {}),
      ...(campaign !== null ? { campaign_level: campaign } : {}),
    });
    scenario = {
      custom_mods: Array.isArray(applied.custom) ? applied.custom : [],
      campaign: applied.campaign || null,
      unknown_config: Array.isArray(applied.unknown) ? applied.unknown : [],
    };
  }
  state.copilot = { sig, context, buildPath, scenario };
  return { reloaded: !!res.reloaded, cached: false, presets: res.presets, boot_ms: bootMs, scenario };
}

// rank_changes (D43) applies and takes back many candidates on the loaded build: unloaded afterwards like the others.
LUA_MUTATING.add('rank_changes');

function createHostHandlers() {
  return {
    copilot_session(state, params) {
      const t0 = Date.now();
      const s = ensureSession(state, params?.session);
      const info = state.host.dispatchBridge('get_build_info', {});
      const equipment = state.host.dispatchBridge('get_equipment', {});
      const presets = {
        item_sets: state.host.dispatchBridge('list_item_sets', {}),
        tree_sets: state.host.dispatchBridge('list_tree_sets', {}),
        loadouts: state.host.dispatchBridge('list_loadouts', {}),
      };
      const extra = {};
      if (params?.with_tree) extra.tree = dispatchCopilotLua(state.host, 'tree_summary', {});
      if (params?.with_config) extra.config = dispatchCopilotLua(state.host, 'get_config', {});
      // Which skill groups PoB2 counts in Full DPS and why, with the marks of the groups Lodestar created (D35).
      // A failure here leaves the picture out (null); the build's numbers above do not depend on it.
      const marks = Array.isArray(params?.full_dps_marks) ? params.full_dps_marks : [];
      try {
        extra.full_dps = dispatchCopilotLua(state.host, 'full_dps_groups', { marks });
      } catch (err) {
        extra.full_dps = { error: String(err?.code || err?.message || err) };
      }
      // The skill groups as PoB2 calculates them (the numbering every tool uses) and the groups of the file it does not.
      try {
        extra.skill_groups = dispatchCopilotLua(state.host, 'skill_groups', {});
      } catch (err) {
        extra.skill_groups = { error: String(err?.code || err?.message || err) };
      }
      return {
        reloaded: s.reloaded,
        cached: s.cached,
        context: state.context,
        build: info.build || {},
        metrics: info.metrics || {},
        equipment: equipment.equipment || [],
        unrecognized_gems: dispatchCopilotLua(state.host, 'unrecognized_gems', {}).gems || [],
        slots: equipment.slots || [],
        presets,
        ...extra,
        scenario: s.scenario || null,
        host_ms: Date.now() - t0,
        boot_ms: s.boot_ms || 0,
      };
    },

    copilot_bridge(state, params) {
      const method = String(params?.method || '');
      if (!BRIDGE_ALLOW.has(method)) throw new PobError('METHOD_NOT_ALLOWED', `bridge method '${method}' is not available to the copilot.`);
      const t0 = Date.now();
      const s = ensureSession(state, params?.session);
      const result = state.host.dispatchBridge(method, params?.params || {});
      return { result: slim(result), reloaded: s.reloaded, scenario: s.scenario || null, host_ms: Date.now() - t0 };
    },

    copilot_lua(state, params) {
      const method = String(params?.method || '');
      const t0 = Date.now();
      const s = ensureSession(state, params?.session);
      try {
        const result = dispatchCopilotLua(state.host, method, params?.params || {});
        return { result, reloaded: s.reloaded, scenario: s.scenario || null, host_ms: Date.now() - t0 };
      } finally {
        if (LUA_MUTATING.has(method)) invalidate(state);
      }
    },

    /**
     * copilot_bridge.lua calls that work on an empty build PoB2 opens itself (no session): the class list and a new
     * build. Whatever was loaded is dropped before and after, so the next session loads its file again.
     */
    copilot_blank(state, params) {
      const method = String(params?.method || '');
      if (!LUA_BLANK.has(method)) throw new PobError('METHOD_NOT_ALLOWED', `'${method}' is not a build-less copilot method.`);
      const t0 = Date.now();
      state.ensureHost(params?.pob_path);
      invalidate(state);
      try {
        const result = dispatchCopilotLua(state.host, method, params?.params || {});
        return { result, host_ms: Date.now() - t0 };
      } finally {
        invalidate(state);
      }
    },
  };
}

module.exports = { createHostHandlers, configSignature, BRIDGE_ALLOW, LUA_MUTATING, LUA_BLANK };
