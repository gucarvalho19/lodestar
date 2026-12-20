'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { FORUM_DEFAULT } = require('./knowledge/forum.cjs');
const providers = ['claude-code', 'anthropic', 'openai-compatible'];
const check = (condition) => {
  if (!condition) throw Error('Invalid copilot request');
};
const string = (s, n = 256) => typeof s === 'string' && s.length <= n;
const identifier = (id) => string(id, 100) && /^[a-zA-Z0-9_-]+$/.test(id);
const record = (x) => x && Object.getPrototypeOf(x) === Object.prototype;
exports.registerCopilot = ({
  ipcMain,
  safeStorage,
  shared,
  dataDir,
  host,
  startupError,
  mock = process.env.LODESTAR_COPILOT_MOCK === '1',
  // The app passes true: the knowledge base is then checked in the background (D34). Off by default, so a bridge
  // built in a test asks the network nothing by itself.
  backgroundChecks = false,
  managedPob = null, // the PoB2 copy kept by the app (app/pob-managed-host.cjs): its folder is never "the player's"
}) => {
  const file = path.join(dataDir, mock ? 'mock-settings.json' : 'settings.json');
  let config = {
    enabled: false,
    wiki: true,
    repoe: true,
    freshness: true,
    poe2db: false,
    forum: FORUM_DEFAULT, // the official forum as a source of patch notes (D37): on, and asks nothing without a Firecrawl key
    provider: '',
    url: '',
    language: 'pt-BR',
    model: '',
    pobPath: process.env.LODESTAR_POB_PATH || '',
  };
  let keys = {},
    firecrawl = '', // mock only: the Firecrawl key, encrypted like the provider keys
    firecrawlPlain = '', // mock only: the same key in memory, for the simulated lookup (it never reaches a network)
    mockPoe2db, // mock only: the real PoE2DB service over a network that does not exist
    error = '',
    core,
    agent,
    starting,
    stopNotes,
    stopFreshness;
  const runs = new Map(),
    confirmations = new Map();
  try {
    if (mock && fs.existsSync(file)) {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      check(
        record(saved.config) &&
          record(saved.keys) &&
          typeof saved.config.enabled === 'boolean' &&
          ['', ...providers].includes(saved.config.provider),
      );
      config = { ...saved.config, wiki: saved.config.wiki !== false, repoe: saved.config.repoe !== false, freshness: saved.config.freshness !== false, poe2db: saved.config.poe2db === true, forum: typeof saved.config.forum === 'boolean' ? saved.config.forum : FORUM_DEFAULT };
      keys = saved.keys;
      firecrawl = typeof saved.firecrawl === 'string' ? saved.firecrawl : '';
    }
  } catch {
    error = 'SETTINGS';
  }
  const getSecret = async (name) =>
    name === config.provider && keys[name]
      ? (await safeStorage.decryptStringAsync(Buffer.from(keys[name], 'base64'))).result
      : undefined;
  async function start() {
    try {
      if (!mock) {
        if (!host || startupError) throw Error(startupError || 'UNAVAILABLE');
        core = host;
        agent = host.agent;
        return;
      }
      const backend = require('./mock/index.cjs');
      const agents = backend;
      if (firecrawl && !firecrawlPlain) {
        try {
          firecrawlPlain = (await safeStorage.decryptStringAsync(Buffer.from(firecrawl, 'base64'))).result || '';
        } catch {
          firecrawlPlain = '';
        }
      }
      mockPoe2db ??= backend.createMockPoe2db({ dataDir, enabled: () => config.poe2db === true, getKey: () => firecrawlPlain });
      core = await backend.createCopilot({
        dataDir,
        pobPath: config.pobPath,
        poe2db: mockPoe2db,
        forum: { enabled: () => config.forum === true, getKey: () => firecrawlPlain },
        freshness: () => config.freshness !== false,
        log: () => {},
        extraServices: {},
      });
      agent = await agents.createAgent({
        toolbox: core.toolbox,
        dataDir,
        getConfig: () => config,
        getSecret,
        log: () => {},
      });
    } catch (e) {
      error = String(e.message).split('\n')[0];
    } finally {
      // Every change of a note goes to the main window: the model's (by: 'copilot', during a conversation) and the
      // screen's own (by: 'player').
      stopNotes?.();
      stopNotes = core?.notes?.onChange((change) => {
        const webContents = shared.mainWin?.webContents;
        if (webContents && !webContents.isDestroyed()) webContents.send('copilot:notes-changed', change);
      });
      // A check of the knowledge base ended (D34): the main window reads the status again.
      stopFreshness?.();
      stopFreshness = core?.freshness?.onChange?.(() => {
        const webContents = shared.mainWin?.webContents;
        if (webContents && !webContents.isDestroyed()) webContents.send('copilot:freshness-changed', {});
      });
    }
  }
  // Reasoning effort the player can pick in the chat, per provider. Anthropic models that refuse the field get none.
  const effortOptions = (provider, model) => {
    if (provider === 'claude-code') return ['low', 'medium', 'high', 'xhigh', 'max'];
    if (provider === 'anthropic') return !model || require('./agent/providers/anthropic.cjs').supportsEffort(model) ? ['low', 'medium', 'high', 'xhigh', 'max'] : [];
    if (provider === 'openai-compatible') return ['low', 'medium', 'high'];
    return [];
  };
  let mockEffort = '';
  const section = {
    'claude-code': 'claudeCode',
    anthropic: 'anthropic',
    'openai-compatible': 'openaiCompatible',
  };
  // The PoB2 folder in use and how its version stands against the checked ones (docs/decisoes.md D16); the same
  // fields as get_engine_status. Both are null without a folder (or without a backend).
  const pobOf = (engine) => {
    const p = engine?.pob;
    if (!p) return null;
    return {
      path: p.path,
      version: p.version ?? null,
      tested: p.tested,
      tested_latest: p.tested_latest,
      build_planner_export: p.build_planner_export,
      build_planner_export_since: p.build_planner_export_since,
    };
  };
  const status = async (probe = false) => {
    let models, available, engine, freshness, forumState;
    if (host) {
      const c = host.config.get(),
        state = await host.status({ probeProviders: probe });
      engine = state.engine;
      freshness = state.freshness ?? null;
      forumState = state.forum ?? null;
      models = Object.fromEntries(providers.map((id) => [id, c[section[id]].model]));
      config = {
        enabled: state.enabled,
        wiki: c.wiki,
        repoe: c.repoe !== false,
        freshness: c.freshness !== false,
        poe2db: c.poe2db === true,
        forum: typeof c.forum === 'boolean' ? c.forum : FORUM_DEFAULT,
        provider: c.provider || '',
        model: models[c.provider] || '',
        url: c.openaiCompatible.baseUrl,
        language: c.language || 'pt-BR',
        // The folder field shows the player's own folder; with the managed copy in use, the engine's folder is not it.
        pobPath: c.pobPath || (managedPob?.owns(state.engine?.pob?.path) ? '' : state.engine?.pob?.path || config.pobPath),
      };
      keys = Object.fromEntries(
        providers.filter((id) => host.secrets.has(id + '.apiKey')).map((id) => [id, true]),
      );
      available = state.providers;
    } else if (core?.status) {
      const state = await core.status();
      engine = state.engine;
      freshness = state.freshness ?? null;
      forumState = state.forum ?? null;
    }
    // PoE2DB through Firecrawl (docs/copiloto/integracao-ui.md §2.4): only whether a key is saved, never the key.
    const fc = host ? host.poe2db?.status?.() : mockPoe2db?.status();
    const poe2db = fc
      ? { enabled: fc.enabled, key: fc.key, reason: fc.reason, usage: fc.usage, last_error: fc.last_error, blocked_until: fc.blocked_until }
      : {
          enabled: config.poe2db === true && !!firecrawl,
          key: !!firecrawl,
          reason: config.poe2db !== true ? 'OFF' : firecrawl ? null : 'NO_KEY',
          usage: { session_credits: 0, month: new Date().toISOString().slice(0, 7), month_credits: 0, month_pages: 0 },
          last_error: null,
          blocked_until: null,
        };
    // The official forum as a source of patch notes (D37), read through Firecrawl with that same key: the switch,
    // whether a key is saved (never the key), what it cost and whether it is paused.
    const forum = forumState
      ? {
          enabled: forumState.enabled,
          switch: forumState.switch,
          key: forumState.key,
          reason: forumState.reason,
          usage: forumState.usage,
          last_error: forumState.last_error,
          blocked_until: forumState.blocked_until,
          blocked_reason: forumState.blocked_reason,
          checked_at: forumState.checked_at,
          posts: forumState.posts,
          notes_saved: forumState.notes_saved,
          list_interval_hours: forumState.list_interval_hours,
        }
      : null;
    // Jev as the lab's decision provider: the switch, the route and whether a key is saved; never the key.
    const jv = host?.jev?.status?.() ?? null;
    const jev = jv ? { enabled: jv.enabled, switch: jv.switch, key: jv.key, reason: jv.reason, route: jv.route, model: jv.model, usage: jv.usage, last: jv.last } : undefined;
    const effortList = effortOptions(config.provider, config.model);
    const savedEffort = host ? host.config.get()[section[config.provider]]?.effort || '' : mockEffort;
    const effort = { value: effortList.includes(savedEffort) ? savedEffort : '', options: effortList };
    return {
      poe2db,
      forum,
      effort,
      ...(jev ? { jev } : {}),
      pob: pobOf(engine),
      pobChange: engine?.pob_change ?? null,
      freshness: freshness ?? null,
      models,
      providers: available,
      config,
      keys: Object.keys(keys),
      mock,
      error,
      tools: core?.toolbox.list().map((t) => t.name) || [],
    };
  };
  const handlers = {};
  function handle(name, fn) {
    handlers[name] = async (e, ...args) => {
      check(
        e.sender &&
          e.senderFrame === e.sender.mainFrame &&
          e.sender === shared.mainWin?.webContents,
      );
      await (starting ??= start());
      return fn(e.sender, ...args);
    };
  }
  // The Copilot screen is open (it asks for the status): get the knowledge index ready in a worker thread, so the
  // first question does not wait for it. Not awaited; the host does nothing while the copilot is off or without PoB2.
  const warm = (sender) => {
    if (sender !== shared.mainWin?.webContents) return;
    void host?.warmup?.();
    // The same moment starts the background checks of the knowledge base (D34): only with the Build Lab on and the
    // "keep the base up to date" switch on; the host refuses otherwise.
    if (backgroundChecks) host?.freshness?.start?.();
  };
  handle(
    'status',
    async (sender, probe) => {
      const state = await status(sender === shared.mainWin?.webContents && probe === true);
      warm(sender);
      return state;
    },
  );
  // The player closed the "PoB2 version changed" notice: main window only; answers with the new status.
  handle('dismiss-pob-change', async () => {
    await core?.dismissPobVersionChange?.();
    return status();
  });
  // Knowledge base (D34), main window only. 'freshness-check': the player clicked "check now" (asks the sources that
  // are on, whatever the background switch says; never fails, a source that did not answer stays "not checked").
  // 'freshness-dismiss': the player closed the "new patch / new PoB2" notice. Both answer with the new status.
  handle('freshness-check', async () => {
    await core?.freshness?.check?.();
    return status();
  });
  handle('freshness-dismiss', async () => {
    await core?.freshness?.dismissNotice?.();
    return status();
  });
  handle('providers', async () => ((await agent?.providers()) ?? providers).map((p) => p.id || p));
  handle('save', async (_, c, key) => {
    check(
      record(c) &&
        typeof c.enabled === 'boolean' &&
        typeof c.wiki === 'boolean' &&
        (c.repoe === undefined || typeof c.repoe === 'boolean') &&
        (c.freshness === undefined || typeof c.freshness === 'boolean') &&
        (c.poe2db === undefined || typeof c.poe2db === 'boolean') &&
        (c.forum === undefined || typeof c.forum === 'boolean') &&
        ['pt-BR', 'en'].includes(c.language) &&
        ['', ...providers].includes(c.provider) &&
        string(c.model) &&
        string(c.url, 2048) &&
        string(c.pobPath, 1024),
    );
    check(!runs.size && (!c.enabled || c.provider));
    if (c.url) {
      const url = new URL(c.url);
      check(
        !url.username &&
          !url.password &&
          !url.search &&
          !url.hash &&
          (url.protocol === 'https:' ||
            (url.protocol === 'http:' &&
              ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))),
      );
    }
    if (host) {
      const provider = c.provider || null;
      check(!c.enabled || provider !== 'openai-compatible' || c.url);
      if (key !== undefined)
        check(
          ['anthropic', 'openai-compatible'].includes(provider) &&
            (key === null || (string(key, 8192) && key.trim())),
        );
      const old = host.config.get();
      if (provider === 'openai-compatible' && old.openaiCompatible.baseUrl !== c.url)
        host.secrets.remove('openai-compatible.apiKey');
      host.config.set({
        provider,
        enabled: c.enabled,
        wiki: c.wiki,
        ...(typeof c.repoe === 'boolean' ? { repoe: c.repoe } : {}),
        ...(typeof c.freshness === 'boolean' ? { freshness: c.freshness } : {}),
        ...(typeof c.poe2db === 'boolean' ? { poe2db: c.poe2db } : {}),
        ...(typeof c.forum === 'boolean' ? { forum: c.forum } : {}),
        language: c.language,
        pobPath: managedPob?.owns(c.pobPath) ? old.pobPath : c.pobPath,
        ...(provider
          ? {
              [section[provider]]: {
                model: c.model,
                ...(provider === 'openai-compatible' ? { baseUrl: c.url } : {}),
              },
            }
          : {}),
      });
      if (key !== undefined) host.secrets.set(provider + '.apiKey', key || '');
      const state = await status(true);
      warm(shared.mainWin?.webContents); // turned on, or another PoB2 folder
      return state;
    }
    const previous = config;
    const next = { ...keys };
    if (c.url !== config.url) delete next['openai-compatible'];
    if (key === null) delete next[c.provider];
    else if (key !== undefined) {
      check(
        ['anthropic', 'openai-compatible'].includes(c.provider) &&
          string(key, 8192) &&
          key.trim() &&
          (await safeStorage.isAsyncEncryptionAvailable()),
      );
      next[c.provider] = (await safeStorage.encryptStringAsync(key)).toString('base64');
    }
    check(
      !c.enabled ||
        c.provider === 'claude-code' ||
        (next[c.provider] && (c.provider !== 'openai-compatible' || c.url)),
    );
    check(config === previous && !runs.size);
    const clean = {
      enabled: c.enabled,
      wiki: c.wiki,
      repoe: typeof c.repoe === 'boolean' ? c.repoe : config.repoe !== false,
      freshness: typeof c.freshness === 'boolean' ? c.freshness : config.freshness !== false,
      poe2db: typeof c.poe2db === 'boolean' ? c.poe2db : config.poe2db === true,
      forum: typeof c.forum === 'boolean' ? c.forum : typeof config.forum === 'boolean' ? config.forum : FORUM_DEFAULT,
      provider: c.provider,
      model: c.model,
      url: c.url,
      language: c.language,
      pobPath: c.pobPath,
    };
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify({ config: clean, keys: next, firecrawl }));
    fs.renameSync(file + '.tmp', file);
    const restart = config.pobPath !== clean.pobPath || error;
    config = clean;
    keys = next;
    if (restart) {
      starting = (async () => {
        await core?.shutdown();
        core = agent = undefined;
        error = '';
        await start();
      })();
      await starting;
    }
    return status();
  });
  // Jev (lab/jev.cjs): the player's own TypeSafe or Vercel AI Gateway key, saved encrypted, never sent back to the
  // screen. Real host only. 'jev-set' saves the switch and the route; 'jev-key' saves (string) or deletes (null) the
  // key; 'jev-test' makes one tiny request with the saved key or the one given, only on the player's click.
  handle('jev-set', async (_, c) => {
    check(record(c) && typeof c.enabled === 'boolean' && ['typesafe', 'vercel'].includes(c.route) && string(c.model, 100));
    check(host?.jev && !runs.size);
    host.config.set({ jev: { enabled: c.enabled, route: c.route, model: c.model.trim() } });
    return status();
  });
  handle('jev-key', async (_, key) => {
    check(key === null || (string(key, 512) && key.trim() && !/\s/.test(key.trim())));
    check(host?.jev && !runs.size);
    host.jev.setKey(key === null ? '' : key.trim());
    return status();
  });
  // Reasoning effort for the provider in use ('' = the provider's default). It applies from the next message on.
  handle('effort', async (_, value) => {
    check(typeof value === 'string' && !runs.size);
    const provider = host ? host.config.get().provider : config.provider;
    const model = host ? host.config.get()[section[provider]]?.model : config.model;
    check(value === '' || effortOptions(provider, model).includes(value));
    if (host) {
      check(section[provider]);
      host.config.set({ [section[provider]]: { effort: value } });
    } else mockEffort = value;
    return status();
  });
  handle('jev-test', async (_, key) => {
    check(key === undefined || key === null || (string(key, 512) && key.trim() && !/\s/.test(key.trim())));
    if (!host?.jev) return { ok: false, code: 'UNAVAILABLE' };
    const r = await host.jev.testKey({ key: typeof key === 'string' ? key.trim() : undefined });
    return r.ok ? { ok: true, model: r.model } : { ok: false, code: r.code, error: r.error };
  });
  // PoE2DB through Firecrawl. The key is the player's own; it is saved encrypted and never comes back to the screen.
  // 'poe2db-key': a string saves it, null deletes it. Answers with the new status.
  handle('poe2db-key', async (_, key) => {
    check(key === null || (string(key, 512) && key.trim() && !/\s/.test(key.trim())));
    check(!runs.size);
    if (host) {
      check(host.poe2db);
      host.poe2db.setKey(key === null ? '' : key.trim());
      return status();
    }
    if (key !== null) check(await safeStorage.isAsyncEncryptionAvailable());
    firecrawl = key === null ? '' : (await safeStorage.encryptStringAsync(key.trim())).toString('base64');
    firecrawlPlain = key === null ? '' : key.trim();
    mockPoe2db?.keyChanged();
    core?.forum?.keyChanged?.();
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify({ config, keys, firecrawl }));
    fs.renameSync(file + '.tmp', file);
    return status();
  });
  // The player clicked "test": asks Firecrawl for the account's credits (no page read, no credits spent). With a
  // string, tests that key before it is saved; without, the saved one.
  handle('poe2db-test', async (_, key) => {
    check(key === undefined || key === null || (string(key, 512) && key.trim() && !/\s/.test(key.trim())));
    const candidate = typeof key === 'string' ? key.trim() : undefined;
    if (host) {
      if (!host.poe2db) return { ok: false, code: 'UNAVAILABLE' };
      const r = await host.poe2db.testKey({ key: candidate });
      return r.ok
        ? { ok: true, remaining_credits: r.remaining_credits ?? null, plan_credits: r.plan_credits ?? null, period_end: r.period_end ?? null }
        : { ok: false, code: r.code, error: r.error };
    }
    // Simulated backend: the real service over a network that does not exist (mock/index.cjs, createMockPoe2db).
    // A key with "invalid" in it is refused; any other "works". Nothing leaves the computer.
    if (!mockPoe2db) return { ok: false, code: 'UNAVAILABLE' };
    const r = await mockPoe2db.testKey({ key: candidate });
    return r.ok
      ? { ok: true, remaining_credits: r.remaining_credits ?? null, plan_credits: r.plan_credits ?? null, period_end: r.period_end ?? null }
      : { ok: false, code: r.code, error: r.error };
  });
  handle('test', async () => {
    check(agent && config.enabled);
    try {
      const r = await agent.testProvider(config.provider);
      // error: the pt-BR sentence (reserve). code and details: for the screen to write it in its own language.
      return { ok: r?.ok === true, error: r?.error, ...(r?.ok !== true && r?.code ? { code: r.code, details: r.details || {} } : {}) };
    } catch {
      return { ok: false };
    }
  });
  handle(
    'call',
    async (sender, name, args) => {
      check(record(args) && string(name) && JSON.stringify(args).length <= 2000000);
      check(name !== 'save_build_planner_file');
      if (!core || error || !core.toolbox.list().some((t) => t.name === name))
        return { ok: false, code: 'UNAVAILABLE', error: error || 'UNAVAILABLE' };
      return core.toolbox.call(name, args);
    },
  );
  // Player notes (docs/copiloto/integracao-ui.md §2.2): main window only. Local files; nothing here talks to a provider.
  // Failures the player can cause (limits, a note that is gone) come back as { ok: false, code, error, details }.
  const note = (fn) => async (_, req = {}) => {
    check(record(req) && JSON.stringify(req).length <= 20000);
    const notes = core?.notes;
    if (!notes || error) return { ok: false, code: 'UNAVAILABLE', error: error || 'UNAVAILABLE' };
    try {
      return { ok: true, ...(await fn(notes, req)) };
    } catch (e) {
      if (e?.name !== 'CopilotError') throw e;
      return { ok: false, code: e.code, error: e.message, details: e.details ?? null };
    }
  };
  const target = (req) =>
    check(['player', 'build'].includes(req.scope) && (req.build === undefined || (req.scope === 'build' && identifier(req.build))));
  const body = (req) => check(string(req.text, 4000));
  const noteId = (id) => check(string(id, 40) && /^n_[a-z0-9]+$/.test(id));
  handle(
    'notes',
    note((notes, req) => {
      check(req.build === undefined || identifier(req.build));
      return notes.list({ build: req.build });
    }),
  );
  handle(
    'note-add',
    note((notes, req) => {
      target(req);
      body(req);
      return notes.add({ scope: req.scope, build: req.build, text: req.text });
    }),
  );
  handle(
    'note-update',
    note((notes, req) => {
      target(req);
      body(req);
      noteId(req.id);
      return notes.update({ scope: req.scope, build: req.build, id: req.id, text: req.text });
    }),
  );
  handle(
    'note-remove',
    note((notes, req) => {
      target(req);
      noteId(req.id);
      return notes.remove({ scope: req.scope, build: req.build, id: req.id });
    }),
  );
  handle(
    'note-restore',
    note((notes, req) => {
      target(req);
      check(record(req.note));
      noteId(req.note.id);
      body(req.note);
      return notes.restore({ scope: req.scope, build: req.build, note: req.note });
    }),
  );
  handle(
    'notes-clear-orphan',
    note((notes, req) => {
      check(identifier(req.build));
      return notes.clearOrphan({ build: req.build });
    }),
  );
  handle('list', () => agent?.listConversations() ?? []);
  for (const method of ['get', 'delete'])
    handle(method, (_, id) => {
      check(identifier(id) && !runs.has(id));
      if (mock || method === 'delete') return agent[method + 'Conversation'](id);
      return history(agent.getConversation(id));
    });
  handle('confirm', (sender, id, yes) => {
    check(identifier(id) && typeof yes === 'boolean' && confirmations.get(id)?.sender === sender);
    confirmations.delete(id);
    return agent.confirm(id, yes);
  });
  handle(
    'cancel',
    (sender, id) => {
      check(identifier(id) && runs.get(id) === sender);
      return agent.cancel(id);
    },
  );
  handle(
    'send',
    async (sender, conversationId, text, context) => {
      check(
        agent &&
          (host ? host.isActive() : config.enabled) &&
          !error &&
          identifier(conversationId) &&
          !runs.has(conversationId) &&
          string(text, 16000) &&
          text.trim() &&
          record(context) &&
          JSON.stringify(context).length <= 100000,
      );
      runs.set(conversationId, sender);
      const cancel = () => agent.cancel(conversationId);
      sender.once('destroyed', cancel);
      try {
        for await (const event of agent.send({ conversationId, text, context })) {
          if (sender.isDestroyed()) break;
          if (event.type === 'confirm_request') {
            confirmations.set(event.id, { conversationId, sender });
          }
          const payload =
            event.type === 'done' && !mock ? { ...event, message: event.message.text } : event;
          const webContents = sender;
          webContents.send('copilot:event', { conversationId, event: payload });
        }
      } finally {
        sender.removeListener('destroyed', cancel);
        runs.delete(conversationId);
        for (const [id, entry] of confirmations)
          if (entry.conversationId === conversationId) confirmations.delete(id);
      }
    },
  );
  ipcMain.handle('copilot:status', handlers.status);
  ipcMain.handle('copilot:dismiss-pob-change', handlers['dismiss-pob-change']);
  ipcMain.handle('copilot:freshness-check', handlers['freshness-check']);
  ipcMain.handle('copilot:freshness-dismiss', handlers['freshness-dismiss']);
  ipcMain.handle('copilot:providers', handlers.providers);
  ipcMain.handle('copilot:save', handlers.save);
  ipcMain.handle('copilot:test', handlers.test);
  ipcMain.handle('copilot:poe2db-key', handlers['poe2db-key']);
  ipcMain.handle('copilot:poe2db-test', handlers['poe2db-test']);
  ipcMain.handle('copilot:effort', handlers.effort);
  ipcMain.handle('copilot:jev-set', handlers['jev-set']);
  ipcMain.handle('copilot:jev-key', handlers['jev-key']);
  ipcMain.handle('copilot:jev-test', handlers['jev-test']);
  ipcMain.handle('copilot:call', handlers.call);
  ipcMain.handle('copilot:list', handlers.list);
  ipcMain.handle('copilot:get', handlers.get);
  ipcMain.handle('copilot:delete', handlers.delete);
  ipcMain.handle('copilot:send', handlers.send);
  ipcMain.handle('copilot:confirm', handlers.confirm);
  ipcMain.handle('copilot:cancel', handlers.cancel);
  ipcMain.handle('copilot:notes', handlers.notes);
  ipcMain.handle('copilot:note-add', handlers['note-add']);
  ipcMain.handle('copilot:note-update', handlers['note-update']);
  ipcMain.handle('copilot:note-remove', handlers['note-remove']);
  ipcMain.handle('copilot:note-restore', handlers['note-restore']);
  ipcMain.handle('copilot:notes-clear-orphan', handlers['notes-clear-orphan']);
  const stop = () => {
    stopNotes?.();
    stopFreshness?.();
    for (const id of runs.keys()) agent.cancel(id);
    return core?.shutdown();
  };
  /** A chat turn is running: the PoB2 folder must not change under it. */
  stop.busy = () => runs.size > 0;
  return stop;
};

/**
 * A saved conversation as the turns the chat draws. Each tool call comes back with what the live turn showed: `code`
 * when it failed and `info` (the short result as fields: source, dates, the page address, credits spent), never the
 * full result. A turn that ended in an error comes back with the `error` event. Conversations saved before these
 * fields existed open the same, without them: the screen falls back to the saved text.
 */
async function history(conversation) {
  const rows = [];
  for (const m of (await conversation)?.messages || []) {
    if (m.role === 'user') rows.push({ text: m.text, at: m.createdAt, events: [] });
    else if (m.role === 'assistant' && rows.length) {
      const events = rows.at(-1).events;
      for (const p of m.parts || [])
        if (p.type === 'tool_call') {
          events.push({ type: 'tool_call', name: p.name, id: p.id, args: p.args });
          events.push({
            type: 'tool_result',
            name: p.name,
            id: p.id,
            summary: p.summary,
            durationMs: p.durationMs,
            ok: p.ok,
            ...(typeof p.code === 'string' ? { code: p.code } : {}),
            ...(record(p.info) ? { info: p.info } : {}),
          });
        }
      const failed = record(m.error) && typeof m.error.code === 'string';
      if (m.text || !failed) events.push({ type: 'done', message: m.text || '' });
      if (failed)
        events.push({
          type: 'error',
          code: m.error.code,
          message: String(m.error.message || ''),
          ...(record(m.error.details) ? { details: m.error.details } : {}),
        });
    }
  }
  return rows;
}
exports.history = history;
