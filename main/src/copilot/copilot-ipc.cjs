'use strict';
const fs = require('node:fs');
const path = require('node:path');
const providers = ['claude-code', 'anthropic', 'openai-compatible'];
const check = (condition) => {
  if (!condition) throw Error('Invalid copilot request');
};
const string = (s, n = 256) => typeof s === 'string' && s.length <= n;
const identifier = (id) => string(id, 100) && /^[a-zA-Z0-9_-]+$/.test(id);
const record = (x) => x && Object.getPrototypeOf(x) === Object.prototype;
let lastItem = '';
exports.rememberItem = (text) => {
  if (string(text, 64000)) lastItem = text;
};

exports.registerCopilot = ({
  ipcMain,
  safeStorage,
  shared,
  dataDir,
  mock = process.env.LODESTAR_COPILOT_MOCK === '1',
}) => {
  const file = path.join(dataDir, mock ? 'mock-settings.json' : 'settings.json');
  let config = {
    enabled: false,
    provider: '',
    url: '',
    language: 'pt-BR',
    model: '',
    pobPath: process.env.LODESTAR_POB_PATH || shared.config?.pob?.pobPath || '',
  };
  let keys = {},
    error = '',
    core,
    agent,
    starting;
  const runs = new Map(),
    confirmations = new Map();
  try {
    if (fs.existsSync(file)) {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      check(
        record(saved.config) &&
          record(saved.keys) &&
          typeof saved.config.enabled === 'boolean' &&
          ['', ...providers].includes(saved.config.provider),
      );
      config = saved.config;
      keys = saved.keys;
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
      const backend = mock ? require('./mock/index.cjs') : require('./index.cjs');
      const agents = mock ? backend : require('./agent/index.cjs');
      core = await backend.createCopilot({
        dataDir,
        pobPath: config.pobPath,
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
    }
  }
  const status = () => ({
    config,
    keys: Object.keys(keys),
    mock,
    error,
    tools: core?.toolbox.list().map((t) => t.name) || [],
  });
  function handle(name, fn, overlay = false) {
    ipcMain.handle('copilot:' + name, async (e, ...args) => {
      check(
        e.sender &&
          e.senderFrame === e.sender.mainFrame &&
          (e.sender === shared.mainWin?.webContents ||
            (overlay && e.sender === shared.itemWin?.webContents)),
      );
      await (starting ??= start());
      return fn(e.sender, ...args);
    });
  }
  handle('status', () => status(), true);
  handle('providers', () => agent?.providers() ?? providers);
  handle('lastItem', () => lastItem);
  handle('save', async (_, c, key) => {
    check(
      record(c) &&
        typeof c.enabled === 'boolean' &&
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
      provider: c.provider,
      model: c.model,
      url: c.url,
      language: c.language,
      pobPath: c.pobPath,
    };
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify({ config: clean, keys: next }));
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
  handle('test', async () => {
    check(agent && config.enabled);
    try {
      const r = await agent.testProvider(config.provider);
      return { ok: r?.ok === true };
    } catch {
      return { ok: false };
    }
  });
  handle(
    'call',
    async (sender, name, args) => {
      check(record(args) && string(name) && JSON.stringify(args).length <= 2000000);
      if (sender === shared.itemWin?.webContents)
        check(config.enabled && name === 'simulate_item' && args.item === lastItem);
      if (!core || error || !core.toolbox.list().some((t) => t.name === name))
        return { ok: false, code: 'UNAVAILABLE', error: error || 'UNAVAILABLE' };
      return core.toolbox.call(name, args);
    },
    true,
  );
  handle('list', () => agent?.listConversations() ?? []);
  for (const method of ['get', 'delete'])
    handle(method, (_, id) => {
      check(identifier(id) && !runs.has(id));
      return agent[method + 'Conversation'](id);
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
    true,
  );
  handle(
    'send',
    async (sender, conversationId, text, context) => {
      check(
        agent &&
          config.enabled &&
          !error &&
          identifier(conversationId) &&
          !runs.has(conversationId) &&
          string(text, 16000) &&
          text.trim() &&
          record(context) &&
          JSON.stringify(context).length <= 100000,
      );
      const overlay = sender === shared.itemWin?.webContents;
      check(!overlay || (context.mode === 'overlay' && context.item === lastItem));
      runs.set(conversationId, sender);
      const cancel = () => agent.cancel(conversationId);
      sender.once('destroyed', cancel);
      try {
        for await (const event of agent.send({ conversationId, text, context })) {
          if (sender.isDestroyed()) break;
          if (event.type === 'confirm_request') {
            if (overlay) {
              await agent.confirm(event.id, false);
              continue;
            }
            confirmations.set(event.id, { conversationId, sender });
          }
          sender.send('copilot:event', { conversationId, event });
        }
      } finally {
        sender.removeListener('destroyed', cancel);
        runs.delete(conversationId);
        for (const [id, entry] of confirmations)
          if (entry.conversationId === conversationId) confirmations.delete(id);
      }
    },
    true,
  );
  return () => {
    for (const id of runs.keys()) agent.cancel(id);
    return core?.shutdown();
  };
};
