// Tests of the copilot host (main/src/copilot/app-host.cjs): the single entry point the app calls.
// Plain Node, no PoB2, no network, no AI provider: a fake safeStorage, a fake PoB2 worker and a scripted provider.
//   node --no-warnings scripts/test-copilot-host.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { createCopilotHost, SECRET_NAMES } = require('../main/src/copilot/app-host.cjs');
const { createScriptedProvider } = require('../main/src/copilot/agent/index.cjs');
const { pobVersionInfo } = require('../main/src/pob/pob-versions.cjs');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-host-'));
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`ok  ${name}`);
  } catch (err) {
    failed++;
    console.error(`FALHOU: ${name}\n  ${err?.stack || err}`);
  }
}

// Reversible "encryption" with a marker, so the test can tell a stored secret is not plain text.
function fakeSafeStorage({ available = true } = {}) {
  const calls = { enc: 0, dec: 0 };
  return {
    calls,
    isEncryptionAvailable: () => available,
    encryptString: (t) => {
      calls.enc++;
      return Buffer.from(`ENC:${Buffer.from(t, 'utf8').reverse().toString('hex')}`, 'utf8');
    },
    decryptString: (b) => {
      calls.dec++;
      const s = Buffer.from(b).toString('utf8');
      if (!s.startsWith('ENC:')) throw new Error('bad blob');
      return Buffer.from(s.slice(4), 'hex').reverse().toString('utf8');
    },
  };
}

// The engine never needs a real PoB2 here: a fake worker answers and nothing is spawned.
function fakeWorker() {
  return {
    getStatus: () => ({ state: 'idle', running: false }),
    request: async () => ({ ok: true }),
    shutdown: async () => {},
  };
}

async function collect(it) {
  const out = [];
  for await (const ev of it) out.push(ev);
  return out;
}

function newHost(dir, opts = {}) {
  const logs = [];
  const host = createCopilotHost({
    userDataDir: dir,
    safeStorage: 'safeStorage' in opts ? opts.safeStorage : fakeSafeStorage(),
    log: (msg, meta) => logs.push(`${msg} ${meta ? JSON.stringify(meta) : ''}`),
    getAppConfig: opts.getAppConfig || (() => ({})),
    env: {},
    copilotOptions: { engineOptions: { worker: fakeWorker(), discover: false, env: {} } },
    agentProviders: opts.agentProviders || [],
    voiceOptions: { localProvider: { stop() {}, status: async () => ({ ready: false }), warmup: async () => ({}) } },
  });
  return { host, logs };
}

// A folder the validation accepts, with the version the manifest states (no version: an unreadable one).
function fakePobFolder(dir, version) {
  for (const rel of ['Launch.lua', 'Modules/Main.lua', 'Modules/Build.lua', 'Data/ModItem.lua', 'lua51.dll', 'lua/xml.lua']) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), '');
  }
  const manifest = path.join(dir, 'manifest.xml');
  if (version) {
    fs.writeFileSync(
      manifest,
      `<?xml version="1.0" encoding="UTF-8"?>\n<PoBVersion>\n\t<Version number="${version}" platform="win32"/>\n\t<Source part="default" url="https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/{branch}/"/>\n</PoBVersion>\n`,
    );
  } else fs.rmSync(manifest, { force: true });
  return dir;
}

const KEY = 'sk-ant-api03-test-0123456789abcdefghijklmnopqrstuv';

await test('starts off: no provider, send refuses with COPILOT_DISABLED, nothing written', async () => {
  const dir = path.join(TMP, 'off');
  const { host } = newHost(dir);
  const st = await host.status();
  assert.equal(st.enabled, false);
  assert.equal(st.reason, 'NO_PROVIDER');
  assert.equal(host.config.get().provider, null);
  assert.equal(host.config.get().enabled, false);
  const evs = await collect(host.agent.send({ text: 'oi' }));
  assert.deepEqual(evs.map((e) => [e.type, e.code]), [['error', 'COPILOT_DISABLED']]);
  assert.deepEqual(st.model, { provider: null, configured: '', effective: null, source: null }, 'no provider, no model');
  // A provider chosen but the switch still off is also refused.
  host.config.set({ provider: 'claude-code' });
  // The model field left empty: status() says the CLI's default answers (its name is known after the first run).
  assert.deepEqual((await host.status()).model, { provider: 'claude-code', configured: '', effective: null, source: 'cli-default' });
  host.config.set({ claudeCode: { model: 'haiku' } });
  assert.deepEqual((await host.status()).model, { provider: 'claude-code', configured: 'haiku', effective: 'haiku', source: 'settings' });
  assert.deepEqual(await host.agent.modelInfo('anthropic'), { provider: 'anthropic', configured: '', effective: 'claude-opus-5-5', source: 'agent-default' });
  host.config.set({ claudeCode: { model: '' } });
  const evs2 = await collect(host.agent.send({ text: 'oi' }));
  assert.equal(evs2[0].code, 'COPILOT_DISABLED');
  assert.equal((await host.status()).reason, 'DISABLED');
  assert.ok(!fs.existsSync(path.join(dir, 'copilot', 'conversations')), 'no conversation saved while off');
  assert.equal(st.tools.count > 30, true, 'tools are registered (local tools work while the AI is off)');
  assert.equal(st.engine.worker.running, false, 'the PoB2 process is not started by status()');
  await host.shutdown();
});

await test('settings: persisted, validated, empty strings keep the agent defaults', async () => {
  const dir = path.join(TMP, 'settings');
  const { host } = newHost(dir);
  host.config.set({ provider: 'anthropic', enabled: true, anthropic: { effort: 'turbo', baseUrl: 'file:///x' }, pobPath: '  C:/PoB2  ', bogus: 1 });
  const s = host.config.get();
  assert.equal(s.provider, 'anthropic');
  assert.equal(s.anthropic.effort, '', 'unknown effort reset');
  assert.equal(s.anthropic.baseUrl, '', 'non-http URL refused');
  assert.equal(s.pobPath, 'C:/PoB2');
  assert.equal('bogus' in s, false);
  host.config.set({ provider: 'nope' });
  assert.equal(host.config.get().provider, null, 'unknown provider = not chosen');
  host.config.set({ provider: 'anthropic' });
  const providers = await host.agent.providers();
  const an = providers.find((p) => p.id === 'anthropic');
  assert.equal(an.ready, false);
  assert.equal(an.reasonCode, 'NO_API_KEY');
  await host.shutdown();
  const { host: again } = newHost(dir);
  assert.equal(again.config.get().provider, 'anthropic', 'settings survive a restart');
  assert.equal(again.config.get().enabled, true);
  await again.shutdown();
});

await test('secrets: encrypted with safeStorage, never in plain text, logs or status', async () => {
  const dir = path.join(TMP, 'secrets');
  const safe = fakeSafeStorage();
  const { host, logs } = newHost(dir, { safeStorage: safe });
  assert.deepEqual(host.secrets.set(SECRET_NAMES.anthropic, `  ${KEY}  `), { name: SECRET_NAMES.anthropic, present: true });
  const file = fs.readFileSync(path.join(dir, 'copilot', 'copilot-secrets.json'), 'utf8');
  assert.ok(!file.includes(KEY), 'secrets.json has no plain key');
  assert.ok(safe.calls.enc === 1);
  assert.equal(host.secrets.has(SECRET_NAMES.anthropic), true);
  // The agent reads the key through the host: the provider becomes ready (status only, no request).
  host.config.set({ provider: 'anthropic', enabled: true });
  const an = (await host.agent.providers()).find((p) => p.id === 'anthropic');
  assert.equal(an.ready, true, JSON.stringify(an));
  const st = await host.status({ probeProviders: true });
  const dump = JSON.stringify(st) + logs.join('\n') + fs.readFileSync(path.join(dir, 'copilot', 'copilot-settings.json'), 'utf8');
  assert.ok(!dump.includes(KEY), 'no key in status, logs or settings');
  assert.deepEqual(st.secrets.find((x) => x.name === SECRET_NAMES.anthropic), { name: SECRET_NAMES.anthropic, present: true });
  assert.throws(() => host.secrets.set('github.token', 'x'), (e) => e.code === 'INVALID_ARGS');
  host.secrets.remove(SECRET_NAMES.anthropic);
  assert.equal(host.secrets.has(SECRET_NAMES.anthropic), false);
  await host.shutdown();
});

await test('secrets: without encryption the key is refused and nothing is written', async () => {
  const dir = path.join(TMP, 'nocrypt');
  const { host } = newHost(dir, { safeStorage: fakeSafeStorage({ available: false }) });
  assert.throws(() => host.secrets.set(SECRET_NAMES.openaiCompatible, KEY), (e) => e.code === 'UNAVAILABLE' && e.details?.reason === 'NO_SECURE_STORAGE');
  assert.ok(!fs.existsSync(path.join(dir, 'copilot', 'copilot-secrets.json')));
  assert.equal((await host.status()).secure_storage, false);
  await host.shutdown();
  const { host: none } = newHost(path.join(TMP, 'nosafe'), { safeStorage: null });
  assert.throws(() => none.secrets.set(SECRET_NAMES.anthropic, KEY), (e) => e.code === 'UNAVAILABLE');
  await none.shutdown();
});

await test('PoB2 version: checked, newer, older and unreadable in status(), in get_engine_status and for the model', async () => {
  const dir = path.join(TMP, 'versions');
  const pob = path.join(TMP, 'pob-versions');
  const app = { pob: { pobPath: pob } };
  const scripted = createScriptedProvider({ script: Array.from({ length: 6 }, () => [{ text: 'ok' }]) });
  const { host } = newHost(dir, { getAppConfig: () => app, agentProviders: [scripted] });
  host.config.set({ provider: 'scripted', enabled: true });
  const latest = pobVersionInfo('').tested_latest;
  const pobOf = async () => (await host.status()).engine.pob;
  const turnText = async () => {
    scripted.requests.length = 0;
    await collect(host.agent.send({ text: 'oi' }));
    return scripted.requests[0].userText;
  };

  fakePobFolder(pob, latest);
  let p = await pobOf();
  assert.deepEqual([p.version, p.tested, p.tested_latest, p.build_planner_export], [latest, 'yes', latest, true], JSON.stringify(p));
  assert.ok(!(await turnText()).includes('pob_version_note'), 'a checked version says nothing to the model');
  const viaTool = await host.toolbox.call('get_engine_status', {});
  assert.deepEqual([viaTool.data.pob.tested, viaTool.data.pob.tested_latest], ['yes', latest]);

  // Each folder below is another path: the engine caches the validation of a path it already read.
  const use = (name, version) => {
    app.pob.pobPath = fakePobFolder(path.join(TMP, name), version);
  };
  use('pob-newer', '0.99.0');
  p = await pobOf();
  assert.deepEqual([p.version, p.tested, p.tested_latest, p.build_planner_export], ['0.99.0', 'newer', latest, true]);
  const text = await turnText();
  const ctx = JSON.parse(text.slice(text.indexOf('<app_context>\n') + '<app_context>\n'.length, text.indexOf('\n</app_context>')));
  assert.match(ctx.pob_version_note, /0\.99\.0/);
  assert.ok(ctx.pob_version_note.includes(latest) && /newer/.test(ctx.pob_version_note), ctx.pob_version_note);
  assert.equal(ctx.language, 'pt-BR', 'the rest of the context is untouched');
  const stored = [];
  for (const c of await host.agent.listConversations()) stored.push(await host.agent.getConversation(c.id));
  assert.equal(stored.length, 2);
  assert.ok(!JSON.stringify(stored).includes('pob_version_note'), 'the line is sent with the message, never stored');

  use('pob-older', '0.23.1');
  p = await pobOf();
  assert.deepEqual([p.tested, p.build_planner_export, p.build_planner_export_since], ['older', false, '0.24.0'], 'older than the exporter: the status says the export does not exist');
  assert.ok(!(await turnText()).includes('pob_version_note'));
  use('pob-older-with-exporter', '0.24.0');
  p = await pobOf();
  assert.deepEqual([p.tested, p.build_planner_export], ['older', true]);

  use('pob-unreadable', null);
  p = await pobOf();
  assert.deepEqual([p.tested, p.build_planner_export, p.tested_latest], ['unknown', null, latest], JSON.stringify(p));
  assert.ok(!(await turnText()).includes('pob_version_note'));
  await host.shutdown();
});

await test('PoB2 version change: remembered in the data dir, reported until dismissed, never blocks', async () => {
  const dir = path.join(TMP, 'change');
  const app = { pob: { pobPath: fakePobFolder(path.join(TMP, 'pob-a'), '0.25.0') } };
  let { host } = newHost(dir, { getAppConfig: () => app });
  assert.equal((await host.status()).engine.pob_change, null, 'the first version seen is not a change');
  const cfgFile = path.join(dir, 'copilot', 'config.json');
  assert.equal(JSON.parse(fs.readFileSync(cfgFile, 'utf8')).pob_seen.version, '0.25.0');
  assert.deepEqual(await host.dismissPobVersionChange(), { dismissed: false });

  app.pob.pobPath = fakePobFolder(path.join(TMP, 'pob-b'), '0.26.0');
  let st = await host.status();
  assert.equal(st.engine.pob.version, '0.26.0', 'the new version is in use: nothing waits for the notice');
  assert.equal(st.engine.pob_change.from, '0.25.0');
  assert.equal(st.engine.pob_change.to, '0.26.0');
  assert.ok(!Number.isNaN(Date.parse(st.engine.pob_change.at)));
  assert.deepEqual((await host.status()).engine.pob_change, st.engine.pob_change, 'it stays until dismissed');
  await host.shutdown();

  // Another run of the app: the notice is still there, then the player closes it.
  ({ host } = newHost(dir, { getAppConfig: () => app }));
  assert.equal((await host.status()).engine.pob_change?.from, '0.25.0');
  assert.equal((await host.toolbox.call('get_engine_status', {})).data.pob_change.to, '0.26.0');
  assert.deepEqual(await host.dismissPobVersionChange(), { dismissed: true, from: '0.25.0', to: '0.26.0' });
  assert.equal((await host.status()).engine.pob_change, null);
  assert.equal(JSON.parse(fs.readFileSync(cfgFile, 'utf8')).pob_seen.version, '0.26.0');

  // A folder whose version cannot be read, or no folder at all, changes nothing; the same number written
  // another way is the same version.
  app.pob.pobPath = fakePobFolder(path.join(TMP, 'pob-c'), null);
  assert.equal((await host.status()).engine.pob_change, null);
  app.pob.pobPath = path.join(TMP, 'no-such-folder');
  st = await host.status();
  assert.equal(st.engine.pob, null);
  assert.equal(st.engine.pob_change, null);
  assert.equal(JSON.parse(fs.readFileSync(cfgFile, 'utf8')).pob_seen.version, '0.26.0');
  app.pob.pobPath = fakePobFolder(path.join(TMP, 'pob-d'), '0.25.0');
  assert.deepEqual([(await host.status()).engine.pob_change.from, (await host.status()).engine.pob_change.to], ['0.26.0', '0.25.0'], 'going back is a change too');
  await host.shutdown();
});

await test('enabled: a turn runs through the real toolbox (scripted model) and is saved', async () => {
  const dir = path.join(TMP, 'on');
  const scripted = createScriptedProvider({
    script: [[{ tools: [{ name: 'get_engine_status', args: {} }, { name: 'list_builds', args: {} }] }, { text: ['Nenhuma build ', 'importada.'] }]],
  });
  const { host } = newHost(dir, { agentProviders: [scripted] });
  host.config.set({ provider: 'scripted', enabled: true });
  assert.equal(host.isActive(), true);
  const evs = await collect(host.agent.send({ text: 'Qual é a minha build?' }));
  const types = evs.map((e) => e.type);
  assert.equal(types[0], 'start');
  assert.equal(types.at(-1), 'done', JSON.stringify(evs.at(-1)));
  const results = evs.filter((e) => e.type === 'tool_result');
  assert.deepEqual(results.map((r) => [r.name, r.ok]), [['get_engine_status', true], ['list_builds', true]]);
  assert.equal(scripted.observed[1].isError, false);
  assert.match(scripted.observed[1].text, /"builds":\[\]/);
  const convs = await host.agent.listConversations();
  assert.equal(convs.length, 1);
  // The answer language setting reaches the model as context.language when the turn names none.
  host.config.set({ language: 'en' });
  scripted.requests.length = 0;
  await collect(host.agent.send({ text: 'and now?' }));
  assert.match(scripted.requests[0].userText, /"language":\s*"en"/, scripted.requests[0].userText);
  // Turning it off again refuses the next turn.
  host.config.set({ enabled: false });
  assert.equal((await collect(host.agent.send({ text: 'de novo' })))[0].code, 'COPILOT_DISABLED');
  await host.shutdown();
});

await test('PoB2 folder and league: copilot setting, then the app setting', async () => {
  const dir = path.join(TMP, 'pob');
  const fakePob = path.join(TMP, 'fake-pob');
  for (const rel of ['Launch.lua', 'Modules/Main.lua', 'Modules/Build.lua', 'Data/ModItem.lua', 'lua51.dll', 'lua/xml.lua']) {
    fs.mkdirSync(path.dirname(path.join(fakePob, rel)), { recursive: true });
    fs.writeFileSync(path.join(fakePob, rel), '');
  }
  const app = { pob: { pobPath: fakePob }, price: { league: 'Liga do App' } };
  const { host } = newHost(dir, { getAppConfig: () => app });
  let st = await host.status();
  assert.equal(st.engine.pob?.path, path.resolve(fakePob), JSON.stringify(st.engine));
  host.config.set({ pobPath: path.join(TMP, 'does-not-exist') });
  st = await host.status();
  assert.equal(st.engine.pob, null, 'an invalid copilot folder is reported, not silently replaced');
  assert.equal(st.engine.pob_error.code, 'POB_NOT_CONFIGURED');
  assert.equal(await host.copilot.services.market.resolveLeague(), 'Liga do App');
  host.config.set({ league: 'Outra' });
  assert.equal(await host.copilot.services.market.resolveLeague(), 'Outra');
  await host.shutdown();
});

await test('warmup(): the knowledge index is prepared off the turn, only with the copilot on and a PoB2 folder', async () => {
  const dir = path.join(TMP, 'warmup');
  const app = { pob: { pobPath: '' } };
  const scripted = createScriptedProvider({ script: [[{ text: 'ok' }]] });
  const { host, logs } = newHost(dir, { getAppConfig: () => app, agentProviders: [scripted] });
  const indexFile = path.join(dir, 'copilot', 'knowledge', 'index.json');
  assert.deepEqual(await host.warmup(), { status: 'skipped', reason: 'DISABLED' });
  host.config.set({ provider: 'scripted', enabled: true });
  assert.deepEqual(await host.warmup(), { status: 'skipped', reason: 'NO_POB' }, 'no PoB2 folder: nothing to read');
  assert.ok(!fs.existsSync(indexFile));
  app.pob.pobPath = fakePobFolder(path.join(TMP, 'pob-warmup'), '0.26.0');
  fs.writeFileSync(path.join(app.pob.pobPath, 'Data', 'Gems.lua'), '-- generated\nreturn {\n}\n'); // game data: none, but readable
  const [a, b] = await Promise.all([host.warmup(), host.warmup()]);
  assert.deepEqual([a.status, a.from], ['ready', 'worker'], JSON.stringify(a));
  assert.equal(b, a, 'calls share the running build');
  assert.ok(fs.existsSync(indexFile));
  assert.ok(logs.some((l) => l.startsWith('copiloto: índice de conhecimento preparado') && l.includes('"from":"worker"')), logs.join('\n'));
  assert.deepEqual(await host.warmup(), { status: 'skipped', reason: 'RECENT' }, 'the screen may call it on every status()');
  assert.equal((await host.status()).engine.worker.running, false, 'the PoB2 process is still not started');
  // The first knowledge call of a turn finds the index in memory.
  const before = logs.length;
  const res = await host.toolbox.call('get_game_version_info', {});
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.ok(!logs.slice(before).some((l) => l.startsWith('conhecimento: índice montado')), 'not built inside the call');
  // Turned off again: nothing.
  host.config.set({ enabled: false });
  assert.deepEqual(await host.warmup(), { status: 'skipped', reason: 'DISABLED' });
  await host.shutdown();
  assert.deepEqual(await host.warmup(), { status: 'skipped', reason: 'CLOSING' });
});

await test('warmup(): a knowledge index that fails off the turn is not tried again on every status()', async () => {
  const dir = path.join(TMP, 'warmup-fail');
  const app = { pob: { pobPath: fakePobFolder(path.join(TMP, 'pob-warmup-fail'), '0.26.0') } };
  const scripted = createScriptedProvider({ script: [[{ text: 'ok' }]] });
  const { host, logs } = newHost(dir, { getAppConfig: () => app, agentProviders: [scripted] });
  host.config.set({ provider: 'scripted', enabled: true });
  let runs = 0;
  host.copilot.services.knowledge.warm = async () => {
    runs++;
    return { status: 'failed', error: 'boom' };
  };
  assert.equal((await host.warmup()).status, 'failed');
  for (let i = 0; i < 5; i++) assert.deepEqual(await host.warmup(), { status: 'skipped', reason: 'RECENT' });
  assert.equal(runs, 1, 'one attempt for the five status() calls that followed');
  assert.equal(logs.filter((l) => l.startsWith('copiloto: índice de conhecimento preparado')).length, 1);
  await host.shutdown();
});

await test('poe2db lookup: off by default; needs the switch and the player\'s Firecrawl key (kept encrypted); tools offered only then; key test spends nothing', async () => {
  const dir = path.join(TMP, 'poe2db');
  const KEY = 'fc-hosttestkey0123456789abcdef';
  const calls = [];
  const logs = [];
  const scripted = createScriptedProvider({ script: Array.from({ length: 4 }, () => [{ text: 'ok' }]) });
  const host = createCopilotHost({
    userDataDir: dir,
    safeStorage: fakeSafeStorage(),
    env: {},
    log: (m, d) => logs.push(`${m} ${JSON.stringify(d || {})}`),
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), auth: init?.headers?.Authorization, body: init?.body ? JSON.parse(init.body) : null });
      if (String(url).endsWith('/v2/team/credit-usage')) {
        if (init.headers.Authorization !== `Bearer ${KEY}`) return new Response(JSON.stringify({ success: false, error: 'Unauthorized: Invalid token' }), { status: 401 });
        return new Response(JSON.stringify({ success: true, data: { remainingCredits: 480, planCredits: 500 } }), { status: 200 });
      }
      return new Response(JSON.stringify({ success: true, data: { markdown: 'Invented text of a test page.', metadata: { statusCode: 200, url: JSON.parse(init.body).url, creditsUsed: 1 } } }), { status: 200 });
    },
    copilotOptions: { engineOptions: { worker: fakeWorker(), discover: false, env: {} } },
    voiceOptions: { localProvider: { stop() {}, status: async () => ({ ready: false }), warmup: async () => ({}) } },
    agentProviders: [scripted],
  });
  const POE2DB = ['search_poe2db', 'get_poe2db_page'];
  const names = () => host.toolbox.list().map((t) => t.name);
  assert.equal(host.config.get().poe2db, false);
  assert.equal(host.config.defaults().poe2db, false);
  assert.equal(SECRET_NAMES.firecrawl, 'firecrawl.apiKey');
  let st = await host.status();
  assert.deepEqual([st.poe2db.enabled, st.poe2db.switch, st.poe2db.key, st.poe2db.reason, st.tools.count], [false, false, false, 'OFF', 54]);
  assert.deepEqual(await host.poe2db.testKey(), { ok: false, code: 'NO_KEY', error: 'No Firecrawl key is saved.' });
  // The switch alone is not enough.
  host.config.set({ poe2db: true });
  st = await host.status();
  assert.deepEqual([st.poe2db.enabled, st.poe2db.reason, st.tools.count], [false, 'NO_KEY', 54]);
  assert.equal((await host.copilot.toolbox.call('get_poe2db_page', { name: 'Test Page' })).details.reason, 'NO_KEY');
  // A typed key can be tested before it is saved; a bad one is told apart.
  assert.deepEqual(await host.poe2db.testKey({ key: KEY }), { ok: true, remaining_credits: 480, plan_credits: 500, period_end: null, credits_used: 0 });
  assert.equal((await host.poe2db.testKey({ key: 'fc-wrongkey000000000000' })).code, 'AUTH');
  assert.deepEqual(host.poe2db.setKey(` ${KEY} `), { name: 'firecrawl.apiKey', present: true });
  assert.equal(host.poe2db.hasKey(), true);
  st = await host.status();
  assert.deepEqual([st.poe2db.enabled, st.poe2db.key, st.poe2db.reason, st.tools.count], [true, true, null, 56]);
  assert.ok(POE2DB.every((n) => names().includes(n)));
  assert.ok(st.secrets.some((s) => s.name === 'firecrawl.apiKey' && s.present));
  assert.equal((await host.poe2db.testKey()).ok, true);
  // The last failure is about the saved key: a typed key refused above left none, and saving another key ends it.
  assert.equal((await host.status()).poe2db.last_error, null, 'the refused key was only typed, never saved');
  host.poe2db.setKey('fc-wrongkey000000000000');
  assert.equal((await host.poe2db.testKey()).code, 'AUTH');
  assert.equal((await host.status()).poe2db.last_error.code, 'AUTH');
  host.poe2db.setKey(KEY);
  assert.equal((await host.status()).poe2db.last_error, null, 'a failure of the key before is not shown for the new one');
  assert.equal(calls.filter((c) => c.url.endsWith('/v2/scrape')).length, 0, 'nothing was read so far');
  // The model gets the two tools on the next turn, same host.
  host.config.set({ provider: 'scripted', enabled: true });
  const turn = async () => {
    scripted.requests.length = 0;
    await collect(host.agent.send({ text: 'Quanta vida tem o chefe de teste?' }));
    return scripted.requests[0];
  };
  let req = await turn();
  assert.ok(POE2DB.every((n) => req.tools.includes(n)), req.tools.join(','));
  assert.equal(req.tools.length, 56);
  const page = await host.copilot.toolbox.call('get_poe2db_page', { name: 'Test Page' });
  assert.deepEqual([page.ok, page.data.credits_used, page.data.from_local_cache], [true, 1, false], JSON.stringify(page));
  const scrape = calls.find((c) => c.url.endsWith('/v2/scrape'));
  assert.deepEqual([scrape.auth, scrape.body.url], [`Bearer ${KEY}`, 'https://poe2db.tw/us/Test_Page']);
  assert.equal((await host.copilot.toolbox.call('get_poe2db_page', { name: 'Test Page' })).data.credits_used, 0);
  assert.equal((await host.status()).poe2db.usage.session_credits, 1);
  // The key: encrypted in the secrets file, in no other file, no log, no status, no tool result.
  const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
  for (const f of files) assert.ok(!fs.readFileSync(f, 'utf8').includes(KEY), `key in ${f}`);
  assert.ok(files.some((f) => f.includes(path.join('copilot', 'poe2db', 'cache'))), 'the page is in the player\'s own cache');
  assert.ok(!JSON.stringify([await host.status({ probeProviders: true }), host.config.get(), page, logs, req]).includes(KEY));
  // Off again: not offered, no request.
  host.config.set({ poe2db: false });
  req = await turn();
  assert.ok(!req.tools.some((n) => POE2DB.includes(n)));
  assert.equal(req.tools.length, 54);
  host.config.set({ poe2db: true });
  host.poe2db.setKey('');
  st = await host.status();
  assert.deepEqual([st.poe2db.enabled, st.poe2db.reason, st.tools.count, host.poe2db.hasKey()], [false, 'NO_KEY', 54, false]);
  const n = calls.length;
  assert.equal((await host.copilot.toolbox.call('get_poe2db_page', { name: 'Another Page' })).code, 'UNAVAILABLE');
  assert.equal(calls.length, n);
  // Without secure storage the key is refused, never written in plain text.
  const bare = createCopilotHost({ userDataDir: path.join(TMP, 'poe2db-bare'), safeStorage: fakeSafeStorage({ available: false }), env: {}, copilotOptions: { engineOptions: { worker: fakeWorker(), discover: false, env: {} } }, voiceOptions: { localProvider: { stop() {}, status: async () => ({ ready: false }), warmup: async () => ({}) } } });
  assert.throws(() => bare.poe2db.setKey(KEY), (e) => e.code === 'UNAVAILABLE' && e.details.reason === 'NO_SECURE_STORAGE');
  await bare.shutdown();
  await host.shutdown();
});

await test('wiki lookup: on by default; the setting turns it off (no request at all) and back on', async () => {
  const dir = path.join(TMP, 'wiki');
  const calls = [];
  const scripted = createScriptedProvider({ script: Array.from({ length: 4 }, () => [{ text: 'ok' }]) });
  const host = createCopilotHost({
    userDataDir: dir,
    safeStorage: fakeSafeStorage(),
    env: {},
    fetchImpl: async (url, init) => {
      calls.push({ url, ua: init?.headers?.['User-Agent'] });
      return new Response(JSON.stringify({ query: { searchinfo: { totalhits: 0 }, search: [] } }), { status: 200 });
    },
    copilotOptions: { engineOptions: { worker: fakeWorker(), discover: false, env: {} } },
    voiceOptions: { localProvider: { stop() {}, status: async () => ({ ready: false }), warmup: async () => ({}) } },
    agentProviders: [scripted],
  });
  assert.equal(host.config.get().wiki, true);
  assert.equal(host.config.defaults().wiki, true);
  assert.equal(calls.length, 0, 'nothing is asked until a tool is called');
  host.config.set({ wiki: false });
  assert.equal(JSON.parse(fs.readFileSync(host.config.file, 'utf8')).wiki, false);
  const off = await host.copilot.toolbox.call('search_wiki', { query: 'Freeze' });
  assert.deepEqual([off.ok, off.code], [false, 'UNAVAILABLE']);
  assert.equal((await host.copilot.toolbox.call('get_wiki_page', { title: 'Freeze' })).code, 'UNAVAILABLE');
  assert.equal(calls.length, 0);
  assert.equal((await host.status()).wiki.enabled, false);
  // Off: the model is not offered the two tools (status().tools and what the provider gets), and is told so.
  const names = () => host.toolbox.list().map((t) => t.name);
  assert.equal((await host.status()).tools.count, 52);
  assert.ok(!names().includes('search_wiki') && !names().includes('get_wiki_page'));
  host.config.set({ provider: 'scripted', enabled: true });
  const turn = async () => {
    scripted.requests.length = 0;
    await collect(host.agent.send({ text: 'Como funciona o Freeze?' }));
    return scripted.requests[0];
  };
  let req = await turn();
  assert.ok(!req.tools.some((n) => /wiki/.test(n)), req.tools.join(','));
  assert.equal(req.tools.length, 52);
  assert.match(req.userText, /"wiki_note":"The player turned the wiki lookup off/);
  host.config.set({ wiki: true });
  // Back on: offered again on the next turn, same host (no restart), and the line is gone.
  assert.equal((await host.status()).tools.count, 54);
  req = await turn();
  assert.ok(req.tools.includes('search_wiki') && req.tools.includes('get_wiki_page'));
  assert.ok(!req.userText.includes('wiki_note'));
  assert.equal(calls.length, 0, 'offering the tools asks nothing');
  const on = await host.copilot.toolbox.call('search_wiki', { query: 'Freeze' });
  assert.equal(on.ok, true, JSON.stringify(on));
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.startsWith('https://www.poe2wiki.net/api.php?'));
  assert.match(calls[0].ua, /^Lodestar\//);
  assert.equal(new URL(calls[0].url).searchParams.get('srsearch'), 'Freeze', 'only the term goes out');
  await host.shutdown();
});

await test('voice: off by default, settings in the same file, keys encrypted through the host', async () => {
  const dir = path.join(TMP, 'voice');
  const { host } = newHost(dir);
  await host.voice.ready;
  assert.equal(host.voice.isEnabled(), false);
  await host.voice.setConfig({ enabled: true, ptt: { hotkey: 'F10' } });
  assert.equal(host.voice.isEnabled(), true);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'copilot', 'copilot-settings.json'), 'utf8'));
  assert.equal(saved.voice.enabled, true);
  assert.equal(saved.voice.ptt.hotkey, 'F10');
  assert.equal(host.config.get().voice, undefined, 'voice settings are read through the voice service');
  host.config.set({ voice: { enabled: false } });
  assert.equal(host.voice.isEnabled(), true, 'config.set does not touch the voice settings');
  await host.voice.setKey('openai', KEY);
  const file = fs.readFileSync(path.join(dir, 'copilot', 'copilot-secrets.json'), 'utf8');
  assert.ok(file.includes(SECRET_NAMES.voiceOpenai) && !file.includes(KEY));
  assert.equal((await host.voice.keys()).openai, true);
  await host.shutdown();
});

await test('player notes: local with the copilot off, sent only with a message to the chosen provider', async () => {
  const dir = path.join(TMP, 'notes');
  const scripted = createScriptedProvider({
    script: [[{ tools: [{ name: 'add_note', args: { scope: 'player', text: 'Orçamento por peça: até 5 divines' } }] }, { text: 'Anotei.' }], [{ text: 'ok' }]],
  });
  const { host } = newHost(dir, { agentProviders: [scripted] });
  const changes = [];
  host.notes.onChange((c) => changes.push(c));

  // Off: the notebook works (it is a local file) and nothing goes anywhere.
  assert.equal(host.isActive(), false);
  const empty = await host.notes.list();
  assert.deepEqual(empty, { limits: { note_chars: 280, scope_notes: 20, scope_chars: 2000 }, player: { notes: [], chars: 0, unreadable: false }, build: null, active_build_id: null, orphans: [] });
  const mine = (await host.notes.add({ scope: 'player', text: 'Jogo SSF; não gosto de minions' })).note;
  assert.equal(mine.origin, 'player', 'what the screen writes is the player\'s');
  assert.ok(fs.existsSync(path.join(dir, 'copilot', 'notes', 'player.json')));
  assert.equal((await collect(host.agent.send({ text: 'oi' })))[0].code, 'COPILOT_DISABLED');
  assert.equal(scripted.requests.length, 0, 'no provider saw anything while the copilot is off');
  await assert.rejects(host.notes.add({ scope: 'player', text: 'x'.repeat(281) }), (e) => e.code === 'NOTE_TOO_LONG');
  await assert.rejects(host.notes.add({ scope: 'build', text: 'sem build' }), (e) => e.code === 'NO_BUILD_LOADED');

  // On: the notes go with the message, and the model's own note is told to the screen.
  host.config.set({ provider: 'scripted', enabled: true });
  const evs = await collect(host.agent.send({ text: 'lembre que meu orçamento por peça é até 5 divines' }));
  assert.equal(evs.at(-1).type, 'done', JSON.stringify(evs.at(-1)));
  assert.deepEqual(evs[0].notes, { player: 1, build: 0, build_id: null });
  assert.match(scripted.requests[0].userText, /^<player_notes>\n[\s\S]*\| player \| \d{4}-\d{2}-\d{2}\] Jogo SSF; não gosto de minions\n/);
  assert.ok(scripted.requests[0].tools.includes('add_note'));
  assert.deepEqual(evs.filter((e) => e.type === 'confirm_request'), [], 'the copilot writes a note without asking');
  assert.deepEqual(changes.map((c) => [c.action, c.by]), [['add', 'player'], ['add', 'copilot']]);
  assert.equal(changes[1].note.text, 'Orçamento por peça: até 5 divines');
  assert.ok(changes[1].conversation_id);

  // A new conversation knows both notes; the screen can undo what the model wrote.
  const second = await collect(host.agent.send({ text: 'nova conversa' }));
  assert.equal(second[0].newConversation, true);
  assert.match(scripted.requests[1].userText, /Jogo SSF; não gosto de minions[\s\S]*\| copilot \| \d{4}-\d{2}-\d{2}\] Orçamento por peça: até 5 divines/);
  const removed = await host.notes.remove({ scope: 'player', id: changes[1].note.id });
  assert.equal(removed.removed.origin, 'copilot');
  const edited = await host.notes.update({ scope: 'player', id: mine.id, text: 'Jogo SSF' });
  assert.deepEqual([edited.note.text, edited.previous.text], ['Jogo SSF', 'Jogo SSF; não gosto de minions']);
  assert.deepEqual((await host.notes.restore({ scope: 'player', note: removed.removed })).note, removed.removed);
  assert.deepEqual((await host.notes.list()).player.notes.map((n) => [n.text, n.origin]), [['Jogo SSF', 'player'], ['Orçamento por peça: até 5 divines', 'copilot']]);
  assert.equal((await host.status()).tools.count, 54);
  await host.shutdown();
});

await test('app-host has no require("electron")', () => {
  const src = fs.readFileSync(path.join(ROOT, 'main/src/copilot/app-host.cjs'), 'utf8');
  const code = src.split('\n').filter((l) => !/^\s*(\*|\/\/)/.test(l)).join('\n');
  assert.ok(!/require\(['"]electron['"]\)/.test(code));
});

fs.rmSync(TMP, { recursive: true, force: true });
if (failed) {
  console.error(`\n${failed} teste(s) falharam, ${passed} OK`);
  process.exit(1);
}
console.log(`host do copiloto: ${passed} testes OK`);
