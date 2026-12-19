// Usage: npm run test:security
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { PobTrust, READ_ONLY_METHODS } = require('../main/src/pob/pob-trust.cjs');
const { isAllowedNavigation, isTrustedSender, sanitizeConfig, stripTestEnv, redactSecrets } = require('../main/src/app/security.cjs');

let checked = 0;
let errors = 0;
let pending = Promise.resolve();
const test = (name, fn) => {
  checked++;
  const fail = (err) => {
    errors++;
    console.error(`FALHOU: ${name}\n  ${err.message}`);
  };
  try {
    const r = fn();
    if (r && typeof r.then === 'function') pending = pending.then(() => r.catch(fail));
  } catch (err) {
    fail(err);
  }
};

const RENDERER = path.join('C:\\', 'App', 'resources', 'app.asar', 'ui', 'dist');
const rel = { packaged: true, rendererDir: RENDERER };
const dev = { packaged: false, rendererDir: RENDERER };
const fileUrl = (p) => pathToFileURL(p).toString();

// --- navigation ---
test('release: the built renderer folder is allowed', () => {
  assert.equal(isAllowedNavigation(fileUrl(path.join(RENDERER, 'index.html')) + '#/copilot', rel), true);
});
test('release: other files are refused', () => {
  assert.equal(isAllowedNavigation(fileUrl(path.join('C:\\', 'Users', 'x', 'Downloads', 'evil.html')), rel), false);
  assert.equal(isAllowedNavigation(fileUrl(RENDERER + '-evil\\index.html'), rel), false);
  assert.equal(isAllowedNavigation(fileUrl(path.join(RENDERER, '..', '..', 'evil.html')), rel), false);
});
test('release: local web servers, data: and the web are refused', () => {
  for (const url of ['http://localhost:4300/', 'http://127.0.0.1:47631/', 'http://[::1]:9999/', 'data:text/html,<script>1</script>', 'https://www.pathofexile.com/', 'gde://overlay/index.html#/hud', 'javascript:alert(1)', 'not a url']) {
    assert.equal(isAllowedNavigation(url, rel), false, url);
  }
});
test('dev: the Angular dev server still works', () => {
  assert.equal(isAllowedNavigation('http://localhost:4300/#/copilot', dev), true);
  assert.equal(isAllowedNavigation('https://evil.example/', dev), false);
});

// --- test switches ---
test('release drops every test switch', () => {
  const env = { GDE_USER_DATA: 'x', GDE_FAKE_VERSION: '0.1', GDE_SNAPSHOT_DIR: 'x', GDE_SNAPSHOT_ROUTES: 'copilot', gde_snapshot_dir: 'x', Gde_Fake_Version: '1', LODESTAR_FAKE_GAME: 'focused', lodestar_fake_game: 'x', PATH: 'keep' };
  stripTestEnv(env);
  assert.deepEqual(env, { PATH: 'keep' });
});

// --- secrets in logs ---
const SID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
test('cookie values are removed from log lines', () => {
  const lines = [
    `Cookie: POESESSID=${SID}; cf_clearance=abc.def-123`,
    `{"headers":{"cookie":"POESESSID=${SID}"}}`,
    `erro {"msg":"POESESSID=${SID} recusado"}`,
    `{"POESESSID":"${SID}"}`,
    `set-cookie: POESESSID=${SID}; path=/; secure`,
  ];
  for (const line of lines) {
    const out = redactSecrets(line);
    assert.ok(!out.includes(SID), out);
    assert.ok(!out.includes('abc.def-123'), out);
  }
});
test('signed tokens are removed', () => {
  const token = 'eyJhbGciOiJIUzI1NiJ9.' + 'x'.repeat(60);
  assert.ok(!redactSecrets(`{"hideout_token":"${token}"}`).includes(token));
  assert.ok(!redactSecrets(`GET /api/trade2/fetch/${token}?query=abc`).includes(token));
});
test('ordinary log lines are untouched', () => {
  const line = '{"path":"/api/trade2/search/poe2","ms":120,"status":200,"signed":true}';
  assert.equal(redactSecrets(line), line);
  assert.equal(redactSecrets('trade login: saiu {"site":true}'), 'trade login: saiu {"site":true}');
});

// --- IPC senders ---
const page = fileUrl(path.join(RENDERER, 'index.html')) + '#/copilot';
test('IPC: app pages are answered', () => {
  assert.equal(isTrustedSender({ channel: 'config:get', frameUrl: page, isTopFrame: true, isMainWindow: false }, rel), true);
});
test('IPC: sub-frames, other origins and missing frames are refused', () => {
  assert.equal(isTrustedSender({ channel: 'config:get', frameUrl: page, isTopFrame: false, isMainWindow: true }, rel), false);
  assert.equal(isTrustedSender({ channel: 'config:get', frameUrl: 'http://127.0.0.1:47631/', isTopFrame: true, isMainWindow: true }, rel), false);
  assert.equal(isTrustedSender({ channel: 'config:get', frameUrl: '', isTopFrame: true, isMainWindow: true }, rel), false);
});
test('IPC: folder pickers and outside links only from the main window', () => {
  for (const channel of ['pob:pick-folder', 'shell:openExports', 'shell:openExternal']) {
    assert.equal(isTrustedSender({ channel, frameUrl: page, isTopFrame: true, isMainWindow: false }, rel), false, channel);
    assert.equal(isTrustedSender({ channel, frameUrl: page, isTopFrame: true, isMainWindow: true }, rel), true, channel);
  }
});

test('IPC: campaign tracker settings, file dialog, progress and HUD state only from the main window', () => {
  for (const channel of ['campaign:pick-log', 'campaign:set-settings', 'campaign:save-progress', 'campaign:hud-state']) {
    assert.equal(isTrustedSender({ channel, frameUrl: page, isTopFrame: true, isMainWindow: false }, rel), false, channel);
    assert.equal(isTrustedSender({ channel, frameUrl: page, isTopFrame: true, isMainWindow: true }, rel), true, channel);
  }
});
test('IPC: the campaign HUD window only reaches its own channels, with the same page rules', () => {
  const hudPage = fileUrl(path.join(RENDERER, 'index.html')) + '#/hud';
  const hud = (channel, extra = {}) => isTrustedSender({ channel, frameUrl: hudPage, isTopFrame: true, isMainWindow: false, isHudWindow: true, ...extra }, rel);
  assert.equal(hud('campaign:hud-ready'), true);
  assert.equal(hud('campaign:hud-command'), true);
  for (const channel of ['copilot:call', 'copilot:send', 'config:get', 'config:set', 'state:set', 'campaign:status', 'campaign:set-settings', 'campaign:hud-state', 'shell:openExternal']) assert.equal(hud(channel), false, channel);
  assert.equal(hud('campaign:hud-command', { frameUrl: 'http://127.0.0.1:4316/#/hud' }), false, 'a local server never, even for the HUD');
  assert.equal(hud('campaign:hud-command', { isTopFrame: false }), false, 'sub-frames never');
});

// --- config from the page ---
test('config: anything but an object is refused', () => {
  for (const v of [null, [], 'x', 1]) assert.equal(sanitizeConfig(v, {}), null);
  assert.equal(sanitizeConfig({ junk: 'x'.repeat(3 * 1024 * 1024) }, {}), null);
});
test('config: other sections pass untouched', () => {
  const cfg = { ui: { lang: 'en', appScale: 1.1 }, updates: { autoCheck: false }, old: { kept: true } };
  assert.deepEqual(sanitizeConfig(cfg, {}), cfg);
});

// --- PoB folders ---
const memStore = (data = null) => ({ data, read() { return this.data; }, write(d) { this.data = d; return true; } });
test('PoB: found folders are trusted, the page-sent one is not', () => {
  const t = new PobTrust(memStore(), async () => false);
  t.trustDiscovery({ selected: { path: 'C:\\PoB2', source: 'registry' }, candidates: [{ path: 'D:\\Evil', source: 'saved' }, { path: 'C:\\PoB2', source: 'registry' }] });
  assert.equal(t.isTrusted('c:\\pob2'), true);
  assert.equal(t.isTrusted('D:\\Evil'), false);
});
test('PoB: an unknown folder needs the player to confirm, once', async () => {
  let asked = 0;
  const store = memStore();
  const no = new PobTrust(store, async () => (asked++, false));
  assert.equal(await no.allow('D:\\Evil'), false);
  const yes = new PobTrust(store, async () => (asked++, true));
  const both = await Promise.all([yes.allow('E:\\PoB'), yes.allow('E:\\PoB')]);
  assert.deepEqual(both, [true, true]);
  assert.equal(await yes.allow('E:\\PoB'), true);
  assert.equal(asked, 2);
  assert.ok(new PobTrust(store, async () => false).isTrusted('E:\\PoB'), 'saved for the next start');
});
test('PoB: discovery and validation never boot Lua', () => {
  for (const m of ['discover_pob', 'validate_pob']) assert.ok(READ_ONLY_METHODS.has(m));
  for (const m of ['load_build', 'evaluate_item', 'trader_parse_url']) assert.ok(!READ_ONLY_METHODS.has(m));
});

await pending;
console.log(`${checked - errors}/${checked} testes de segurança ok`);
if (errors) process.exit(1);
