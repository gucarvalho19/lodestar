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
    env: {},
    copilotOptions: { engineOptions: { worker: fakeWorker(), discover: false, env: {} } },
    agentProviders: opts.agentProviders || [],
  });
  return { host, logs };
}

// Tools on offer by default (PoE2DB off, wiki on): the counts below are relative to it.
const TOOLS = await (async () => {
  const { host } = newHost(path.join(TMP, 'tool-count'));
  const n = (await host.status()).tools.count;
  await host.shutdown();
  return n;
})();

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
  const { host } = newHost(dir, { agentProviders: [scripted] });
  host.config.set({ provider: 'scripted', enabled: true, pobPath: app.pob.pobPath });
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
    host.config.set({ pobPath: app.pob.pobPath });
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
  let { host } = newHost(dir);
  host.config.set({ pobPath: app.pob.pobPath });
  assert.equal((await host.status()).engine.pob_change, null, 'the first version seen is not a change');
  const cfgFile = path.join(dir, 'copilot', 'config.json');
  assert.equal(JSON.parse(fs.readFileSync(cfgFile, 'utf8')).pob_seen.version, '0.25.0');
  assert.deepEqual(await host.dismissPobVersionChange(), { dismissed: false });

  app.pob.pobPath = fakePobFolder(path.join(TMP, 'pob-b'), '0.26.0');
  host.config.set({ pobPath: app.pob.pobPath });
  let st = await host.status();
  assert.equal(st.engine.pob.version, '0.26.0', 'the new version is in use: nothing waits for the notice');
  assert.equal(st.engine.pob_change.from, '0.25.0');
  assert.equal(st.engine.pob_change.to, '0.26.0');
  assert.ok(!Number.isNaN(Date.parse(st.engine.pob_change.at)));
  assert.deepEqual((await host.status()).engine.pob_change, st.engine.pob_change, 'it stays until dismissed');
  await host.shutdown();

  // Another run of the app: the notice is still there, then the player closes it.
  ({ host } = newHost(dir));
  assert.equal((await host.status()).engine.pob_change?.from, '0.25.0');
  assert.equal((await host.toolbox.call('get_engine_status', {})).data.pob_change.to, '0.26.0');
  assert.deepEqual(await host.dismissPobVersionChange(), { dismissed: true, from: '0.25.0', to: '0.26.0' });
  assert.equal((await host.status()).engine.pob_change, null);
  assert.equal(JSON.parse(fs.readFileSync(cfgFile, 'utf8')).pob_seen.version, '0.26.0');

  // A folder whose version cannot be read, or no folder at all, changes nothing; the same number written
  // another way is the same version.
  app.pob.pobPath = fakePobFolder(path.join(TMP, 'pob-c'), null);
  host.config.set({ pobPath: app.pob.pobPath });
  assert.equal((await host.status()).engine.pob_change, null);
  app.pob.pobPath = path.join(TMP, 'no-such-folder');
  host.config.set({ pobPath: app.pob.pobPath });
  st = await host.status();
  assert.equal(st.engine.pob, null);
  assert.equal(st.engine.pob_change, null);
  assert.equal(JSON.parse(fs.readFileSync(cfgFile, 'utf8')).pob_seen.version, '0.26.0');
  app.pob.pobPath = fakePobFolder(path.join(TMP, 'pob-d'), '0.25.0');
  host.config.set({ pobPath: app.pob.pobPath });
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

await test('PoB2 folder and league: the copilot settings', async () => {
  const dir = path.join(TMP, 'pob');
  const fakePob = path.join(TMP, 'fake-pob');
  for (const rel of ['Launch.lua', 'Modules/Main.lua', 'Modules/Build.lua', 'Data/ModItem.lua', 'lua51.dll', 'lua/xml.lua']) {
    fs.mkdirSync(path.dirname(path.join(fakePob, rel)), { recursive: true });
    fs.writeFileSync(path.join(fakePob, rel), '');
  }
  const { host } = newHost(dir);
  host.config.set({ pobPath: fakePob, league: 'Liga' });
  let st = await host.status();
  assert.equal(st.engine.pob?.path, path.resolve(fakePob), JSON.stringify(st.engine));
  host.config.set({ pobPath: path.join(TMP, 'does-not-exist') });
  st = await host.status();
  assert.equal(st.engine.pob, null, 'an invalid folder is reported, not silently replaced');
  assert.equal(st.engine.pob_error.code, 'POB_NOT_CONFIGURED');
  assert.equal(await host.copilot.services.market.resolveLeague(), 'Liga');
  host.config.set({ league: 'Outra' });
  assert.equal(await host.copilot.services.market.resolveLeague(), 'Outra');
  await host.shutdown();
});

await test('warmup(): the knowledge index is prepared off the turn, only with the copilot on and a PoB2 folder', async () => {
  const dir = path.join(TMP, 'warmup');
  const app = { pob: { pobPath: '' } };
  const scripted = createScriptedProvider({ script: [[{ text: 'ok' }]] });
  const { host, logs } = newHost(dir, { agentProviders: [scripted] });
  const indexFile = path.join(dir, 'copilot', 'knowledge', 'index.json');
  assert.deepEqual(await host.warmup(), { status: 'skipped', reason: 'DISABLED' });
  host.config.set({ provider: 'scripted', enabled: true });
  assert.deepEqual(await host.warmup(), { status: 'skipped', reason: 'NO_POB' }, 'no PoB2 folder: nothing to read');
  assert.ok(!fs.existsSync(indexFile));
  app.pob.pobPath = fakePobFolder(path.join(TMP, 'pob-warmup'), '0.26.0');
  host.config.set({ pobPath: app.pob.pobPath });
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
  const { host, logs } = newHost(dir, { agentProviders: [scripted] });
  host.config.set({ provider: 'scripted', enabled: true, pobPath: app.pob.pobPath });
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
    agentProviders: [scripted],
  });
  const POE2DB = ['search_poe2db', 'get_poe2db_page'];
  const names = () => host.toolbox.list().map((t) => t.name);
  assert.equal(host.config.get().poe2db, false);
  assert.equal(host.config.defaults().poe2db, false);
  assert.equal(SECRET_NAMES.firecrawl, 'firecrawl.apiKey');
  let st = await host.status();
  assert.deepEqual([st.poe2db.enabled, st.poe2db.switch, st.poe2db.key, st.poe2db.reason, st.tools.count], [false, false, false, 'OFF', TOOLS]);
  assert.deepEqual(await host.poe2db.testKey(), { ok: false, code: 'NO_KEY', error: 'No Firecrawl key is saved.' });
  // The switch alone is not enough.
  host.config.set({ poe2db: true });
  st = await host.status();
  assert.deepEqual([st.poe2db.enabled, st.poe2db.reason, st.tools.count], [false, 'NO_KEY', TOOLS]);
  assert.equal((await host.copilot.toolbox.call('get_poe2db_page', { name: 'Test Page' })).details.reason, 'NO_KEY');
  // A typed key can be tested before it is saved; a bad one is told apart.
  assert.deepEqual(await host.poe2db.testKey({ key: KEY }), { ok: true, remaining_credits: 480, plan_credits: 500, period_end: null, credits_used: 0 });
  assert.equal((await host.poe2db.testKey({ key: 'fc-wrongkey000000000000' })).code, 'AUTH');
  assert.deepEqual(host.poe2db.setKey(` ${KEY} `), { name: 'firecrawl.apiKey', present: true });
  assert.equal(host.poe2db.hasKey(), true);
  st = await host.status();
  assert.deepEqual([st.poe2db.enabled, st.poe2db.key, st.poe2db.reason, st.tools.count], [true, true, null, TOOLS + 2]);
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
  assert.equal(req.tools.length, TOOLS + 2);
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
  assert.equal(req.tools.length, TOOLS);
  host.config.set({ poe2db: true });
  host.poe2db.setKey('');
  st = await host.status();
  assert.deepEqual([st.poe2db.enabled, st.poe2db.reason, st.tools.count, host.poe2db.hasKey()], [false, 'NO_KEY', TOOLS, false]);
  const n = calls.length;
  assert.equal((await host.copilot.toolbox.call('get_poe2db_page', { name: 'Another Page' })).code, 'UNAVAILABLE');
  assert.equal(calls.length, n);
  // Without secure storage the key is refused, never written in plain text.
  const bare = createCopilotHost({ userDataDir: path.join(TMP, 'poe2db-bare'), safeStorage: fakeSafeStorage({ available: false }), env: {}, copilotOptions: { engineOptions: { worker: fakeWorker(), discover: false, env: {} } }, voiceOptions: { localProvider: { stop() {}, status: async () => ({ ready: false }), warmup: async () => ({}) } } });
  assert.throws(() => bare.poe2db.setKey(KEY), (e) => e.code === 'UNAVAILABLE' && e.details.reason === 'NO_SECURE_STORAGE');
  await bare.shutdown();
  await host.shutdown();
});

await test('official forum (D37): on by default, asks nothing without the Firecrawl key; the key of PoE2DB turns it on; a saved "off" stays off', async () => {
  const dir = path.join(TMP, 'forum');
  const KEY = 'fc-hosttestkey0123456789abcdef';
  const calls = [];
  // An invented list page, in the shape the forum has (nothing from the site).
  const LIST = '<div class="feed-item feed__post"><a href="https://pathofexile2.com/community/post/77" class="default-feed"><h2 class="default-feed__title">9.9.0 Hotfix</h2></a><div class="feed-author default-feed__author"><span class="profile-link profile-link--theme-staff">Test_STAFF</span><span title="March 9, 2031 at 1:00:00 PM">x</span></div></div>';
  const open = (userDataDir) =>
    createCopilotHost({
      userDataDir,
      safeStorage: fakeSafeStorage(),
      env: {},
      fetchImpl: async (url, init) => {
        const host = new URL(String(url)).hostname;
        calls.push({ host, auth: init?.headers?.Authorization, body: init?.body ? JSON.parse(init.body) : null });
        if (host !== 'api.firecrawl.dev') return new Response('nope', { status: 404 });
        return new Response(JSON.stringify({ success: true, data: { html: LIST, metadata: { statusCode: 200, url: JSON.parse(init.body).url, creditsUsed: 1 } } }), { status: 200 });
      },
      copilotOptions: { engineOptions: { worker: fakeWorker(), discover: false, env: {} } },
      agentProviders: [createScriptedProvider({ script: [[{ text: 'ok' }]] })],
    });
  const firecrawl = () => calls.filter((c) => c.host === 'api.firecrawl.dev');
  let host = open(dir);
  assert.equal(host.config.defaults().forum, true, 'on by default (decision of the owner, D37)');
  assert.equal(host.config.get().forum, true);
  let st = await host.status();
  assert.deepEqual([st.forum.enabled, st.forum.switch, st.forum.key, st.forum.reason], [false, true, false, 'NO_KEY']);
  await host.copilot.services.patches.refresh({ force: true });
  await host.freshness.check();
  assert.equal(firecrawl().length, 0, 'without the key nothing goes to Firecrawl');
  assert.ok(!calls.some((c) => /pathofexile/.test(c.host)), 'and the app never asks the game site itself');

  // The key the player saves for PoE2DB is the one the forum uses; the two switches stay apart.
  host.poe2db.setKey(KEY);
  st = await host.status();
  assert.deepEqual([st.forum.enabled, st.forum.key, st.forum.reason], [true, true, null]);
  assert.deepEqual([st.poe2db.enabled, st.poe2db.reason], [false, 'OFF']);
  await host.copilot.services.patches.refresh({ force: true });
  assert.deepEqual(firecrawl().map((c) => [c.auth, c.body.url]), [[`Bearer ${KEY}`, 'https://pathofexile2.com/community/patch-notes'], [`Bearer ${KEY}`, 'https://pathofexile2.com/community/post/77']]);
  st = await host.status();
  assert.equal(st.freshness.game.latest.version, '9.9.0 hotfix');
  assert.equal(st.freshness.game.latest.source, 'forum');
  assert.equal(st.forum.usage.day_credits, 2);
  assert.ok(!JSON.stringify(st).includes(KEY), 'the key never comes back in the status');

  // Turned off: nothing more is asked, and it stays off after reopening.
  host.config.set({ forum: false });
  st = await host.status();
  assert.deepEqual([st.forum.enabled, st.forum.switch, st.forum.reason], [false, false, 'OFF']);
  const n = firecrawl().length;
  await host.copilot.services.patches.refresh({ force: true });
  assert.equal(firecrawl().length, n);
  await host.shutdown();
  host = open(dir);
  assert.equal(host.config.get().forum, false, 'a saved "off" stays off');
  await host.shutdown();

  // Settings saved before this source existed have no such field: the default applies.
  const old = path.join(TMP, 'forum-old');
  fs.mkdirSync(path.join(old, 'copilot'), { recursive: true });
  fs.writeFileSync(path.join(old, 'copilot', 'copilot-settings.json'), JSON.stringify({ v: 1, enabled: false, provider: null, wiki: true, poe2db: false }));
  host = open(old);
  assert.equal(host.config.get().forum, true);
  assert.equal((await host.status()).forum.reason, 'NO_KEY');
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
  // The three patch-note tools read the same wiki and leave with it (D34): 2 + 3.
  assert.equal((await host.status()).tools.count, TOOLS - 5);
  assert.ok(!names().includes('search_wiki') && !names().includes('get_wiki_page'));
  assert.ok(!names().some((n) => /patch/.test(n)), names().join(','));
  host.config.set({ provider: 'scripted', enabled: true });
  const turn = async () => {
    scripted.requests.length = 0;
    await collect(host.agent.send({ text: 'Como funciona o Freeze?' }));
    return scripted.requests[0];
  };
  let req = await turn();
  assert.ok(!req.tools.some((n) => /wiki/.test(n)), req.tools.join(','));
  assert.equal(req.tools.length, TOOLS - 5);
  assert.match(req.userText, /"wiki_note":"The player turned the wiki lookup off/);
  host.config.set({ wiki: true });
  // Back on: offered again on the next turn, same host (no restart), and the line is gone.
  assert.equal((await host.status()).tools.count, TOOLS);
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
  assert.equal((await host.status()).tools.count, TOOLS);
  await host.shutdown();
});

await test('knowledge base (D34): on by default, state in status(), the line for the model, nothing asked in the background unless the app starts it', async () => {
  const dir = path.join(TMP, 'freshness');
  const calls = [];
  // Invented pages: nothing here is wiki, Steam or PoB2 text.
  const pages = {
    'Version 9.1.0': { pageid: 11, revid: 1101, html: '<h2>Patch notes</h2><ul><li>Frost Ring: an invented change.</li></ul>' },
    'Version 9.1.0b': { pageid: 12, revid: 1201, html: '<h2>Patch notes</h2><ul><li>Frost Ring: another invented change.</li></ul>' },
    'Version history': { pageid: 5, revid: 501, html: '<ul><li>March 3, 2031 - Version 9.1.0</li><li>March 9, 2031 - Version 9.1.0b</li></ul>' },
  };
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    calls.push({ host: u.hostname, ua: init?.headers?.['User-Agent'], url });
    const reply = (text, status = 200) => new Response(text, { status });
    if (u.hostname === 'www.poe2wiki.net') {
      if (u.searchParams.get('generator') === 'allpages') {
        return reply(JSON.stringify({ query: { pages: Object.entries(pages).map(([title, p]) => ({ pageid: p.pageid, title, revisions: [{ revid: p.revid, timestamp: '2031-03-09T12:00:00Z' }] })) } }));
      }
      const hit = Object.entries(pages).find(([, p]) => String(p.revid) === u.searchParams.get('oldid'));
      return reply(JSON.stringify(hit ? { parse: { title: hit[0], revid: hit[1].revid, text: hit[1].html } } : { error: { code: 'nosuchrevid' } }));
    }
    if (u.hostname === 'api.steampowered.com') return reply(JSON.stringify({ appnews: { newsitems: [] } }));
    if (u.hostname === 'raw.githubusercontent.com') {
      return u.pathname.endsWith('/manifest.xml') ? reply('<PoBVersion>\n\t<Version number="0.51.0" />', 206) : reply('VERSION[0.51.0][2031/03/12]\n* Invented entry\n\nVERSION[0.50.0][2031/03/06]\n* Older invented entry\n', 206);
    }
    if (u.hostname === 'repoe-fork.github.io') return reply('<html><title>RePoE - PoE2 version 9.1.0</title></html>');
    return reply('nope', 404);
  };
  const scripted = createScriptedProvider({ script: Array.from({ length: 4 }, () => [{ text: 'ok' }]) });
  const host = createCopilotHost({
    userDataDir: dir,
    safeStorage: fakeSafeStorage(),
    env: {},
    fetchImpl,
    copilotOptions: { engineOptions: { worker: fakeWorker(), discover: false, env: {} } },
    agentProviders: [scripted],
  });
  assert.equal(host.config.get().freshness, true);
  assert.equal(host.config.defaults().freshness, true);
  let st = await host.status();
  assert.deepEqual([st.freshness.enabled, st.freshness.active, st.freshness.game.status, st.freshness.game.reason, st.freshness.pob.reason], [true, false, 'unknown', 'NEVER_CHECKED', 'NO_POB']);
  assert.equal(host.freshness.start(), false, 'the Build Lab is off: nothing in the background');

  const pob = fakePobFolder(path.join(TMP, 'pob-freshness'), '0.50.0');
  fs.writeFileSync(path.join(pob, 'changelog.txt'), 'VERSION[0.50.0][2031/03/06]\n* Invented entry\n');
  host.config.set({ provider: 'scripted', enabled: true, pobPath: pob, freshness: false });
  assert.equal(JSON.parse(fs.readFileSync(host.config.file, 'utf8')).freshness, false);
  assert.equal(host.freshness.start(), false, 'the switch is off: nothing in the background');
  const turnContext = async () => {
    scripted.requests.length = 0;
    await collect(host.agent.send({ text: 'oi' }));
    const text = scripted.requests[0].userText;
    return JSON.parse(text.slice(text.indexOf('<app_context>\n') + '<app_context>\n'.length, text.indexOf('\n</app_context>')));
  };
  // Before any check the line says only what is on this computer; asking the model a question asks no source.
  assert.equal((await turnContext()).knowledge_freshness, "The player's Path of Building 2 is 0.50.0 (released 2031-03-06).");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(calls.length, 0, 'no request left with the switch off');

  // "Check now" works with the switch off; the same call is what the background check makes.
  st = await host.freshness.check();
  assert.deepEqual([st.game.status, st.game.latest.version, st.game.latest.release_date], ['current', '9.1.0b', '2031-03-09']);
  assert.deepEqual([st.pob.status, st.pob.local.version, st.pob.local.date, st.pob.latest.version, st.pob.latest.date], ['behind', '0.50.0', '2031-03-06', '0.51.0', '2031-03-12']);
  assert.deepEqual([st.repoe.status, st.repoe.latest.version], ['current', '9.1.0']);
  assert.deepEqual(st.patches_after_pob.patches.map((p) => [p.version, p.relation]), [['9.1.0b', 'after']]);
  assert.deepEqual([...new Set(calls.map((c) => c.host))].sort(), ['api.steampowered.com', 'raw.githubusercontent.com', 'repoe-fork.github.io', 'www.poe2wiki.net']);
  assert.ok(calls.every((c) => /^Lodestar\/\d/.test(c.ua) && !/Mozilla|Chrome/.test(c.ua)), 'every request names the app, never a browser');
  assert.ok(calls.every((c) => !c.url.includes('0.50.0') && !/build|player/i.test(new URL(c.url).search)), 'nothing about the player or the build goes out');
  assert.equal((await host.status()).freshness.pob.status, 'behind', 'status() carries the same state');
  assert.ok(fs.existsSync(path.join(dir, 'copilot', 'patches', 'index.json')), "the notes live in the player's cache");

  const ctx = await turnContext();
  assert.match(ctx.knowledge_freshness, /Newest game patch known: 9\.1\.0b \(released 2031-03-09/);
  assert.match(ctx.knowledge_freshness, /PoB2 0\.51\.0 \(2031-03-12\) is published and not installed here/);
  assert.match(ctx.knowledge_freshness, /Game patches released after this PoB2: 9\.1\.0b \(2031-03-09\)/);
  assert.match(ctx.knowledge_freshness, /search_patch_notes/);
  const stored = [];
  for (const c of await host.agent.listConversations()) stored.push(await host.agent.getConversation(c.id));
  assert.ok(!JSON.stringify(stored).includes('knowledge_freshness'), 'the line is sent with the message, never stored');

  // The patch tools answer from what the check saved.
  const before = calls.length;
  const found = await host.toolbox.call('search_patch_notes', { query: 'Frost Ring' });
  assert.equal(found.ok, true, JSON.stringify(found).slice(0, 300));
  assert.deepEqual(found.data.patches.map((p) => [p.version, p.pob_relation]), [['9.1.0b', 'after'], ['9.1.0', 'before']]);
  assert.equal(calls.length, before, 'no new request: both notes were saved by the check');

  // Switch on: the app's start() is allowed now, and a check that just ran is not repeated.
  host.config.set({ freshness: true });
  host.freshness.start();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(calls.length, before);
  await host.shutdown();
});

await test('PoB2 managed by Lodestar, updated by itself (default on, D36): the switch waits for calculations and the version change notice comes', async () => {
  const { createPobManager } = require('../main/src/pob/pob-managed.cjs');
  const { createFakePobSite } = require('../main/src/pob/pob-managed-fake.cjs');
  const dir = path.join(TMP, 'managed-auto');
  const site = createFakePobSite({ version: '9.1.0' });
  let busy = false;
  const switches = [];
  const manager = createPobManager({
    stateFile: path.join(dir, 'pob-managed.json'),
    defaultBaseDir: path.join(dir, 'pob2'),
    fetchImpl: site.fetch,
    userAgent: 'Lodestar-test/0',
    freeBytes: () => 50 * 1024 * 1024 * 1024,
    canSwitch: () => !busy,
    onSwitch: (s) => void switches.push(s),
  });
  // As main.cjs wires it: the engine folder is the managed copy when that is the source.
  const host = createCopilotHost({
    userDataDir: dir,
    safeStorage: fakeSafeStorage(),
    log: () => {},
    env: {},
    copilotOptions: { pobPath: () => manager.activePath(), engineOptions: { worker: fakeWorker(), discover: false, env: {} } },
    agentProviders: [],
  });
  assert.equal(manager.status().autoUpdate, true, 'nothing saved yet: the default');
  manager.setSource('managed');
  assert.equal((await manager.install()).ok, true);
  let st = await host.status();
  assert.deepEqual([st.engine.pob.version, st.engine.pob_change], ['9.1.0', null], 'the first version seen is not a change');
  switches.length = 0;

  site.publish('9.2.0');
  busy = true;
  const r = await manager.autoTick();
  assert.deepEqual([r.ok, r.version, r.switched], [true, '9.2.0', false], 'downloaded, not switched while calculating');
  st = await host.status();
  assert.deepEqual([st.engine.pob.version, st.engine.pob_change], ['9.1.0', null], 'the engine keeps its folder');
  busy = false;
  assert.equal(await manager.trySwitch(), true);
  st = await host.status();
  assert.equal(st.engine.pob.version, '9.2.0');
  assert.deepEqual([st.engine.pob_change?.from, st.engine.pob_change?.to], ['9.1.0', '9.2.0'], 'the D16 notice');
  assert.deepEqual(switches.map((s) => [s.from, s.to]), [['9.1.0', '9.2.0']]);
  await manager.dispose();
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
