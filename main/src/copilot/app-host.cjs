'use strict';
/**
 * The one entry point the app calls to run the copilot (main process). It builds the copilot (engine, knowledge,
 * market, toolbox) and the agent, keeps the copilot settings in <userData>/copilot/copilot-settings.json and
 * the secrets (API keys) encrypted with the injected safeStorage in <userData>/copilot/copilot-secrets.json.
 *
 *   const host = createCopilotHost({ userDataDir: app.getPath('userData'), safeStorage, log: dlog,
 *     fetchImpl: (u, i) => net.fetch(u, i) });
 *   host.config.set({ provider: 'claude-code', enabled: true });
 *   for await (const ev of host.agent.send({ text: 'Quais são os pontos fracos de defesa da minha build?' })) { ... }
 *   await host.shutdown();
 *
 * Rules kept here:
 * - No require('electron'): safeStorage, the network and the app settings are injected, so this runs in plain Node
 *   (scripts, tests) with fakes.
 * - The copilot is off until the player picks a provider and turns it on: until then agent.send() answers one
 *   COPILOT_DISABLED error and nothing is sent to any AI provider. The local tools (PoB2 engine, knowledge) still work
 *   for the app's own screens.
 * - Secrets only through safeStorage (DPAPI on Windows). Without encryption available a key is refused, never written in
 *   plain text. Secret values never go to logs, events, status() or the renderer (only "present: true/false").
 * - Nothing starts early: the PoB2 process is spawned on the first engine tool call, the market fetches only when a
 *   market tool asks. One
 *   exception, asked by the screen through warmup(): with the copilot on and a valid PoB2 folder, the knowledge index
 *   is built in a worker thread before the first question (it only reads the player's PoB2 folder; no network).
 * - PoE2DB lookups (host.poe2db; knowledge/poe2db.cjs) are off by default and use the player's own Firecrawl key, kept
 *   like the AI keys. Without the switch or without the key, the two tools are not offered to the model and no request
 *   is made (docs/decisoes.md D18).
 * - The official forum as a source of patch notes (knowledge/forum.cjs, D37) uses that same Firecrawl key. Its switch
 *   comes ON (FORUM_DEFAULT), but without the key nothing is asked; a saved "off" stays off.
 * - Player notes (host.notes, <userData>/copilot/notes/) are local files: they work with the copilot off, and they
 *   leave the computer only inside a message the player sends to the AI provider they chose (docs/decisoes.md D15).
 */
const fs = require('node:fs');
const path = require('node:path');
const { CopilotError, CODES } = require('./errors.cjs');
const { createCopilot } = require('./index.cjs');
const { FORUM_DEFAULT } = require('./knowledge/forum.cjs');

// Names distinct from the UI front's mock-era settings.json (same folder) and from the engine's config.json.
const SETTINGS_FILE = 'copilot-settings.json';
const SECRETS_FILE = 'copilot-secrets.json';
const MAX_SECRET_CHARS = 4096;
const WARMUP_SPACING_MS = 60_000;

/** AI providers the player can pick ('auto' = the first ready one: claude-code, anthropic, openai-compatible). */
const PROVIDERS = Object.freeze(['claude-code', 'anthropic', 'openai-compatible', 'auto']);

/** Every secret the copilot may store. The agent asks for them by these names. */
const SECRET_NAMES = Object.freeze({
  anthropic: 'anthropic.apiKey',
  openaiCompatible: 'openai-compatible.apiKey',
  firecrawl: 'firecrawl.apiKey', // the player's Firecrawl key, for the PoE2DB lookup and the official forum
  jev: 'jev.apiKey', // the player's TypeSafe or Vercel AI Gateway key, for Jev as the lab's decision provider
});
const ALLOWED_SECRETS = new Set(Object.values(SECRET_NAMES));

/** Copilot settings. Empty strings mean "use the default" (the agent's own defaults, the app's PoB2 folder...). */
const DEFAULT_SETTINGS = Object.freeze({
  v: 1,
  enabled: false,
  provider: null, // one of PROVIDERS, or null = not chosen yet (copilot off)
  claudeCode: { path: '', model: '', effort: '' },
  anthropic: { model: '', effort: '', baseUrl: '' },
  openaiCompatible: { baseUrl: '', model: '', effort: '' },
  pobPath: '', // PoB2 folder for the copilot; empty = the app's PoB2 setting, then LODESTAR_POB_PATH, then discovery
  league: '', // market league; empty = the app's price league, then the current trade league
  repoe: true, // read the RePoE game data export when the model asks (fixed files from repoe-fork.github.io; nothing about the player goes out); false = never
  wiki: true, // look mechanics up in poe2wiki.net when the model asks (only the search term goes out); false = never
  freshness: true, // keep the knowledge base up to date: check for new game patches, a newer PoB2 and a newer data export when the app opens and every few hours (fixed addresses; nothing about the player goes out); false = only when the player clicks "check now"
  poe2db: false, // read poe2db.tw pages through Firecrawl when the model asks (the page URL goes to Firecrawl, with the player's key; each page costs the player credits); off until the player turns it on
  forum: FORUM_DEFAULT, // read the official patch notes from the game's forum through Firecrawl (the page URL goes to Firecrawl, with the player's key; each page costs the player a credit). On by default by decision of the project's owner (D37), and only asks anything once a Firecrawl key is saved; a saved false stays false
  jev: { enabled: false, route: 'typesafe', model: '' }, // Jev judges simulated candidates of an experiment (the goal, the hypothesis, the changes and PoB2's numbers of each go to TypeSafe or to Vercel AI Gateway, with the player's key); off until the player turns it on
  language: '', // answer language sent as context.language when a turn names none ('' = the agent's default, pt-BR)
  writeTools: null, // null = the agent's default list (tools that change saved state ask for confirmation)
  limits: null, // null = the agent's defaults (steps, timeouts, history)
});

const EFFORTS = ['', 'low', 'medium', 'high', 'xhigh', 'max'];

function isObj(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
const str = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const pick = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);

function cleanUrl(v) {
  const s = str(v, 500);
  if (!s) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? s.replace(/\/+$/, '') : '';
  } catch {
    return '';
  }
}

/**
 * Full, valid settings from whatever was stored or patched in (unknown keys dropped, bad values reset).
 * extraProviders: ids of injected agent providers (tests) that may also be picked.
 */
function normalizeSettings(raw, extraProviders = []) {
  const r = isObj(raw) ? raw : {};
  const cc = isObj(r.claudeCode) ? r.claudeCode : {};
  const an = isObj(r.anthropic) ? r.anthropic : {};
  const oa = isObj(r.openaiCompatible) ? r.openaiCompatible : {};
  return {
    v: 1,
    enabled: r.enabled === true,
    provider: PROVIDERS.includes(r.provider) || extraProviders.includes(r.provider) ? r.provider : null,
    claudeCode: { path: str(cc.path, 1000), model: str(cc.model, 100), effort: pick(cc.effort, EFFORTS, '') },
    anthropic: { model: str(an.model, 100), effort: pick(an.effort, EFFORTS, ''), baseUrl: cleanUrl(an.baseUrl) },
    openaiCompatible: { baseUrl: cleanUrl(oa.baseUrl), model: str(oa.model, 200), effort: pick(oa.effort, ['', 'low', 'medium', 'high'], '') },
    pobPath: str(r.pobPath, 1000),
    league: str(r.league, 80),
    wiki: r.wiki !== false,
    repoe: r.repoe !== false,
    freshness: r.freshness !== false,
    poe2db: r.poe2db === true,
    forum: typeof r.forum === 'boolean' ? r.forum : FORUM_DEFAULT,
    jev: { enabled: isObj(r.jev) && r.jev.enabled === true, route: isObj(r.jev) && r.jev.route === 'vercel' ? 'vercel' : 'typesafe', model: isObj(r.jev) ? str(r.jev.model, 100) : '' },
    language: /^[a-z]{2}(-[A-Z]{2})?$/.test(String(r.language || '')) ? r.language : '',
    writeTools: Array.isArray(r.writeTools) ? r.writeTools.filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim().slice(0, 64)).slice(0, 50) : null,
    limits: isObj(r.limits) ? { ...r.limits } : null, // the agent clamps every limit itself
  };
}

/** Shallow-per-section merge: { anthropic: { model } } changes only that field. */
function mergeSettings(base, patch) {
  if (!isObj(patch)) return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in DEFAULT_SETTINGS) || k === 'v') continue;
    out[k] = isObj(base[k]) && isObj(v) && k !== 'limits' ? { ...base[k], ...v } : v;
  }
  return out;
}

/** Drops empty strings so the agent's own defaults apply (its merge treats '' as a real value). */
function withoutEmpty(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) if (v !== '' && v !== null && v !== undefined) out[k] = v;
  return out;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

// ---------------------------------------------------------------------------------------------------------------------

/**
 * Secrets encrypted with safeStorage (Electron's DPAPI wrapper on Windows): { isEncryptionAvailable(),
 * encryptString(text) -> Buffer, decryptString(Buffer) -> text }. Only the names in SECRET_NAMES are accepted.
 */
function createSecretStore({ file, safeStorage, log }) {
  const available = () => {
    try {
      return !!safeStorage && typeof safeStorage.encryptString === 'function' && safeStorage.isEncryptionAvailable() === true;
    } catch {
      return false;
    }
  };
  const load = () => {
    const raw = readJson(file);
    return isObj(raw) && isObj(raw.items) ? raw.items : {};
  };
  const check = (name) => {
    if (!ALLOWED_SECRETS.has(name)) throw new CopilotError(CODES.INVALID_ARGS, `Unknown secret name: ${String(name).slice(0, 60)}`, { allowed: [...ALLOWED_SECRETS] });
  };

  function get(name) {
    if (!ALLOWED_SECRETS.has(name)) return '';
    const b64 = load()[name];
    if (!b64 || !available()) return '';
    try {
      return safeStorage.decryptString(Buffer.from(String(b64), 'base64')) || '';
    } catch (err) {
      // Never the value; the name only.
      log('copiloto: segredo ilegível', { name, msg: String(err?.message || err).slice(0, 120) });
      return '';
    }
  }

  function set(name, value) {
    check(name);
    const text = typeof value === 'string' ? value.trim() : '';
    const items = load();
    if (!text) {
      if (!(name in items)) return { name, present: false };
      delete items[name];
      writeJsonAtomic(file, { v: 1, items });
      log('copiloto: segredo apagado', { name });
      return { name, present: false };
    }
    if (text.length > MAX_SECRET_CHARS) throw new CopilotError(CODES.INVALID_ARGS, `The secret is longer than ${MAX_SECRET_CHARS} characters.`);
    if (!available()) {
      throw new CopilotError(CODES.UNAVAILABLE, 'Secure storage (Windows DPAPI) is not available: the key was not saved.', { reason: 'NO_SECURE_STORAGE' });
    }
    items[name] = Buffer.from(safeStorage.encryptString(text)).toString('base64');
    writeJsonAtomic(file, { v: 1, items });
    log('copiloto: segredo gravado', { name });
    return { name, present: true };
  }

  function list() {
    const items = load();
    return [...ALLOWED_SECRETS].map((name) => ({ name, present: !!items[name] }));
  }

  return { get, set, remove: (name) => set(name, ''), has: (name) => !!load()[name], list, available, file };
}

// ---------------------------------------------------------------------------------------------------------------------

/** An async iterator with a single error event, shaped like the agent's own immediate errors. */
function singleErrorIterator(conversationId, code, message, details = {}) {
  let sent = false;
  const it = {
    conversationId: conversationId || null,
    next: async () => {
      if (sent) return { done: true, value: undefined };
      sent = true;
      return { done: false, value: { type: 'error', code, message, details } };
    },
    return: async () => {
      sent = true;
      return { done: true, value: undefined };
    },
    [Symbol.asyncIterator]() {
      return it;
    },
  };
  return it;
}

/**
 * @param {object} o
 * @param {string} o.userDataDir app data folder (app.getPath('userData')); the copilot keeps its files in <dir>/copilot
 * @param {object} [o.safeStorage] Electron safeStorage (or a fake with the same three methods)
 * @param {(msg: string, meta?: object) => void} [o.log] the app's debug log; never receives secrets
 * @param {Function} [o.fetchImpl] network for the market and the wiki lookup (Electron net.fetch in the app; Node fetch by default)
 * @param {Function} [o.importer] the app's build importer for links only the app reads (engine option)
 * @param {object} [o.env] environment (default process.env)
 * @param {object} [o.copilotOptions] extra createCopilot options (tests: extraServices, engineOptions, groups)
 * @param {Array} [o.agentProviders] extra agent providers (tests: a scripted provider)
 */
function createCopilotHost({
  userDataDir,
  safeStorage = null,
  log = () => {},
  fetchImpl,
  importer,
  env = process.env,
  copilotOptions = {},
  agentProviders = [],
} = {}) {
  if (!userDataDir) throw new CopilotError(CODES.INVALID_ARGS, 'createCopilotHost needs userDataDir.');
  const root = path.resolve(userDataDir);
  const dir = path.join(root, 'copilot');
  const logFn = typeof log === 'function' ? log : () => {};

  // ---- settings --------------------------------------------------------------------------------------------------
  const settingsFile = path.join(dir, SETTINGS_FILE);
  const extraIds = (agentProviders || []).map((p) => p?.id).filter((id) => typeof id === 'string');
  const normalize = (raw) => normalizeSettings(raw, extraIds);
  let settings = normalize(readJson(settingsFile));
  const listeners = new Set();
  const emit = (evt) => {
    for (const fn of listeners) {
      try {
        fn(evt);
      } catch (err) {
        logFn('copiloto: erro num ouvinte', { msg: String(err?.message || err) });
      }
    }
  };

  function setSettings(patch) {
    const prev = settings;
    const next = normalize(mergeSettings(settings, isObj(patch) ? patch : {}));
    writeJsonAtomic(settingsFile, next);
    settings = next;
    logFn('copiloto: configuração', { enabled: next.enabled, provider: next.provider });
    if (prev.enabled && !isActive(next)) {
      // Turning the copilot off stops whatever turn is running.
      agentInner.dispose().catch(() => {});
    }
    emit({ type: 'config', config: publicSettings(next) });
    return publicSettings(next);
  }

  const isActive = (s = settings) => s.enabled === true && !!s.provider;
  const publicSettings = (s = settings) => ({ ...s });

  const config = {
    get: () => publicSettings(),
    set: setSettings,
    defaults: () => publicSettings(normalize({})),
    providers: [...PROVIDERS, ...extraIds],
    file: settingsFile,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };

  // ---- secrets ---------------------------------------------------------------------------------------------------
  const secrets = createSecretStore({ file: path.join(dir, SECRETS_FILE), safeStorage, log: logFn });
  const secretsPublic = {
    names: SECRET_NAMES,
    available: secrets.available,
    list: secrets.list,
    has: secrets.has,
    set: secrets.set,
    remove: secrets.remove,
  };

  // ---- copilot (engine, knowledge, market, toolbox) -------------------------------------------------------------
  const pobPath = () => settings.pobPath || '';
  const league = () => settings.league || '';
  const copilot = createCopilot({
    dataDir: root,
    pobPath,
    league,
    log: logFn,
    fetchImpl,
    wiki: () => settings.wiki !== false,
    repoe: () => settings.repoe !== false,
    poe2db: { enabled: () => settings.poe2db === true, getKey: () => secrets.get(SECRET_NAMES.firecrawl) },
    forum: { enabled: () => settings.forum === true, getKey: () => secrets.get(SECRET_NAMES.firecrawl) },
    jev: { enabled: () => settings.jev?.enabled === true, getKey: () => secrets.get(SECRET_NAMES.jev), settings: () => settings.jev || {} },
    // Background checks of the knowledge base (D34): only with the switch on and the Build Lab on.
    freshness: { enabled: () => settings.freshness !== false, active: () => isActive() && !closing },
    ...copilotOptions,
    engineOptions: { env, ...(importer ? { importer } : {}), ...(copilotOptions.engineOptions || {}) },
  });

  // ---- agent ------------------------------------------------------------------------------------------------------
  const { createAgent } = require('./agent/index.cjs');
  const agentLog = {
    info: (m) => logFn(String(m)),
    warn: (m) => logFn(String(m)),
    error: (m) => logFn(String(m)),
  };
  const agentConfig = () => {
    const s = settings;
    return {
      provider: s.provider || 'auto',
      claudeCode: withoutEmpty(s.claudeCode),
      anthropic: withoutEmpty(s.anthropic),
      openaiCompatible: withoutEmpty(s.openaiCompatible),
      ...(s.writeTools ? { writeTools: s.writeTools } : {}),
      ...(s.limits ? { limits: s.limits } : {}),
    };
  };
  const agentInner = createAgent({
    toolbox: copilot.toolbox,
    dataDir: root,
    getConfig: agentConfig,
    getSecret: (name) => secrets.get(name),
    log: agentLog,
    providers: agentProviders,
    serverVersion: packageVersion(),
    notes: copilot.services.notes,
  });

  // ---- player notes ----------------------------------------------------------------------------------------------
  // What the screen uses: every change made through here is the player's (origin 'player'). The model writes through
  // the note tools (origin 'copilot'); onChange tells the screen about both.
  const { createPlayerNotesApi } = require('./notes/notes.cjs');
  const notes = createPlayerNotesApi(copilot.services.notes);

  const agent = {
    /** Same as the agent's send(); refuses with COPILOT_DISABLED until the player picks a provider and turns it on. */
    send(req = {}) {
      if (!settings.provider) {
        return singleErrorIterator(req.conversationId, 'COPILOT_DISABLED', 'O copiloto está desligado: escolha um provedor de IA nas configurações.', { reason: 'NO_PROVIDER' });
      }
      if (!settings.enabled) {
        return singleErrorIterator(req.conversationId, 'COPILOT_DISABLED', 'O copiloto está desligado nas configurações.');
      }
      const language = settings.language;
      if (language && !(req.context && typeof req.context === 'object' && req.context.language)) {
        return agentInner.send({ ...req, context: { ...(req.context && typeof req.context === 'object' ? req.context : {}), language } });
      }
      return agentInner.send(req);
    },
    cancel: (id) => agentInner.cancel(id),
    confirm: (id, approved) => agentInner.confirm(id, approved),
    listConversations: () => agentInner.listConversations(),
    getConversation: (id) => agentInner.getConversation(id),
    deleteConversation: (id) => agentInner.deleteConversation(id),
    /** Provider list with readiness (checks the claude CLI / keys locally; calls no model). Works while off. */
    providers: () => agentInner.providers(),
    /** Which model answers for the chosen provider (or `id`): { provider, configured, effective, source }. No I/O. */
    modelInfo: (id) => agentInner.modelInfo(id),
    /** Sends one tiny request to the provider ("Reply with exactly: OK"); the UI calls it only on the player's click. */
    testProvider: (id) => agentInner.testProvider(id),
    get conversationsDir() {
      return agentInner.conversationsDir;
    },
  };

  // ---- status / shutdown -------------------------------------------------------------------------------------------
  /**
   * Snapshot for the settings screen and the chat header. Never spawns the PoB2 process, never calls a model;
   * { probeProviders: true } also checks which AI providers are ready (looks for the claude CLI, keys).
   */
  async function status({ probeProviders = false } = {}) {
    const s = settings;
    let engine = null;
    try {
      const e = await copilot.engine.status();
      engine = { pob: e.pob, pob_error: e.pob_error, pob_change: e.pob_change ?? null, active: e.active, build_source: e.build_source, build_count: e.build_count, worker: e.worker, simulation: e.simulation };
    } catch (err) {
      engine = { error: String(err?.message || err) };
    }
    const out = {
      enabled: isActive(s),
      reason: !s.provider ? 'NO_PROVIDER' : !s.enabled ? 'DISABLED' : null,
      provider: s.provider,
      // The model that answers when the settings name none (agent.modelInfo): the screen shows it in the empty field.
      model: await agentInner.modelInfo().catch(() => null),
      data_dir: dir,
      engine,
      tools: { count: copilot.toolbox.list().length, groups: copilot.toolbox.groups() },
      market: copilot.services.market?.status?.() ?? null,
      wiki: copilot.services.wiki?.status?.() ?? null,
      repoe: copilot.services.repoe?.status?.() ?? null,
      // PoE2DB through Firecrawl: { enabled, switch, key (only whether one is saved), reason, usage, ... }.
      poe2db: copilot.services.poe2db?.status?.() ?? null,
      // The official forum as a source of patch notes (D37): { enabled, switch, key, reason, usage, blocked_until, ... }.
      forum: copilot.services.forum?.status?.() ?? null,
      // Jev as decision provider: { enabled, switch, key (only whether one is saved), reason, route, model, usage, last }.
      jev: copilot.services.jev?.status?.() ?? null,
      // How up to date the knowledge base is (knowledge/freshness.cjs state()): read from what is saved, asks nothing.
      freshness: freshnessState(),
      secrets: secrets.list(),
      secure_storage: secrets.available(),
    };
    if (probeProviders) out.providers = await agentInner.providers();
    return out;
  }

  // ---- PoE2DB through Firecrawl ----------------------------------------------------------------------------------
  const poe2db = {
    status: () => copilot.services.poe2db?.status?.() ?? null,
    /** Saves (or, with an empty value, deletes) the player's Firecrawl key. Returns { name, present }. */
    setKey: (value) => {
      const saved = secrets.set(SECRET_NAMES.firecrawl, value);
      // Another key (or none): the last failure was about the one before, so it stops being shown as the current state.
      copilot.services.poe2db?.keyChanged?.();
      copilot.services.forum?.keyChanged?.();
      return saved;
    },
    hasKey: () => secrets.has(SECRET_NAMES.firecrawl),
    /**
     * Asks Firecrawl how many credits the account has: checks the key, reads no page and costs no credits. The screen
     * calls it only on the player's click; `key` tests a key that is not saved yet. Resolves, never rejects:
     * { ok, remaining_credits?, plan_credits?, period_end?, code?, error? }.
     */
    testKey: async ({ key } = {}) => {
      const service = copilot.services.poe2db;
      if (!service?.testKey) return { ok: false, code: 'UNAVAILABLE', error: 'PoE2DB lookup is not available.' };
      return service.testKey({ key });
    },
  };

  // ---- Jev (decision provider of the lab) ------------------------------------------------------------------------
  const jev = {
    status: () => copilot.services.jev?.status?.() ?? null,
    setKey: (value) => {
      const saved = secrets.set(SECRET_NAMES.jev, value);
      copilot.services.jev?.keyChanged?.();
      return saved;
    },
    hasKey: () => secrets.has(SECRET_NAMES.jev),
    /** One tiny request with the key (saved, or the one given). Only on the player's click. Never rejects. */
    testKey: async ({ key } = {}) => {
      const service = copilot.services.jev;
      if (!service?.testKey) return { ok: false, code: 'UNAVAILABLE', error: 'Jev is not available.' };
      return service.testKey({ key });
    },
  };

  // ---- knowledge base freshness (D34) -----------------------------------------------------------------------------
  function freshnessState() {
    try {
      return copilot.services.freshness?.state?.() ?? null;
    } catch (err) {
      logFn('copiloto: estado do frescor', { msg: String(err?.message || err) });
      return null;
    }
  }
  /**
   * Starts the background checks when they are allowed (switch on, Build Lab on). Safe to call often. The host never
   * calls it by itself: the app does (copilot-ipc.cjs, when the main window asks for the status), so a host built in
   * a script or a test asks nothing in the background.
   */
  function startFreshness() {
    try {
      if (closing || !isActive() || settings.freshness === false) return false;
      return copilot.services.freshness?.start?.() === true;
    } catch {
      return false;
    }
  }
  const freshness = {
    state: freshnessState,
    start: startFreshness,
    /** The player clicked "check now": asks every source that is on, whatever the background switch says. */
    check: async () => (await copilot.services.freshness?.check?.({ manual: true })) ?? null,
    /** The player closed the "new patch / new PoB2" notice. */
    dismissNotice: () => copilot.services.freshness?.dismissNotice?.() ?? null,
    /** fn(state) after every check (the screen reads the status again). Returns the function that stops it. */
    onChange: (fn) => copilot.services.freshness?.onChange?.(fn) ?? (() => {}),
  };

  /**
   * Gets ready what the first question would otherwise wait for: the knowledge index (game data read from the
   * player's PoB2 folder), built in a worker thread so the app's main process is not held. Only with the copilot on
   * and a valid PoB2 folder; reads local files, never the network, never the game. Safe to call often (the app calls
   * it when the Copilot screen asks for the status): calls share a running build and are otherwise spaced out,
   * after a failure too.
   * Resolves, never rejects: { status: 'ready' | 'skipped' | 'failed', ... } (knowledge.cjs warm()).
   */
  let warmRun = null;
  let warmAt = 0;
  let warmFor = '';
  function warmup() {
    if (closing) return Promise.resolve({ status: 'skipped', reason: 'CLOSING' });
    if (!isActive()) return Promise.resolve({ status: 'skipped', reason: 'DISABLED' });
    const knowledge = copilot.services.knowledge;
    if (!knowledge || typeof knowledge.warm !== 'function') return Promise.resolve({ status: 'skipped', reason: 'NO_KNOWLEDGE' });
    let pob;
    try {
      pob = copilot.engine.resolvePobPath().path;
    } catch {
      return Promise.resolve({ status: 'skipped', reason: 'NO_POB' });
    }
    if (warmRun) return warmRun;
    // Checking that the index is still current reads the stats of the PoB2 data files: not on every status() call.
    if (warmFor === pob && Date.now() - warmAt < WARMUP_SPACING_MS) return Promise.resolve({ status: 'skipped', reason: 'RECENT' });
    warmFor = pob;
    warmAt = Date.now();
    warmRun = Promise.resolve()
      .then(() => knowledge.warm())
      .catch((err) => ({ status: 'failed', error: String(err?.message || err) }))
      .then((res) => {
        warmRun = null;
        // A failure waits the same spacing as a success: the screen asks for the status every few seconds, and a
        // worker that fails would otherwise be started again each time (the index is still built in the turn).
        if (res.from !== 'memory' && !res.repeated) logFn('copiloto: índice de conhecimento preparado', { status: res.status, from: res.from, entries: res.entries, ms: res.ms, error: res.error });
        return res;
      });
    return warmRun;
  }

  /**
   * The player saw the "PoB2 version changed" notice (status().engine.pob_change): stop showing it. It comes back
   * only when the version changes again. Resolves to { dismissed, from?, to? }.
   */
  function dismissPobVersionChange() {
    return copilot.engine.dismissPobVersionChange();
  }

  let closing = null;
  function shutdown() {
    closing ??= (async () => {
      listeners.clear();
      try {
        await agentInner.dispose();
      } catch (err) {
        logFn('copiloto: encerrar agente', { msg: String(err?.message || err) });
      }
      await copilot.shutdown();
    })();
    return closing;
  }

  return {
    config,
    secrets: secretsPublic,
    copilot,
    toolbox: copilot.toolbox,
    agent,
    notes,
    poe2db,
    jev,
    freshness,
    status,
    warmup,
    dismissPobVersionChange,
    isActive: () => isActive(),
    shutdown,
    dataDir: dir,
  };
}

function packageVersion() {
  try {
    return require('../../../package.json').version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

module.exports = { createCopilotHost, normalizeSettings, DEFAULT_SETTINGS, SECRET_NAMES, PROVIDERS };
