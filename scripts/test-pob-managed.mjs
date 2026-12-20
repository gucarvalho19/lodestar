// The PoB2 copy the app keeps by itself (main/src/pob/pob-managed.cjs, docs/decisoes.md D36) over a network that
// does not exist. The "repository" is main/src/pob/pob-managed-fake.cjs: a manifest and a few invented files. No
// Path of Building file is committed or downloaded here.
// Usage: npm run test:pob-managed
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createPobManager, parseManifest, safeRelativeName, AUTO_UPDATE_DEFAULT, ORIGIN, BASE_NAME, MARKER } = require('../main/src/pob/pob-managed.cjs');
const { createFakePobSite } = require('../main/src/pob/pob-managed-fake.cjs');
const { validatePobPath } = require('../main/src/pob/pob-discovery.cjs');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-pob-managed-'));
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FALHOU  ${name}\n   ${err?.stack || err}`);
  }
}

let seq = 0;
/** A manager in its own folder, over its own fake site. */
function setup({ version = '9.1.0', ...options } = {}) {
  const root = path.join(TMP, `case-${++seq}`);
  const site = createFakePobSite({ version });
  const switches = [];
  const waits = [];
  const manager = createPobManager({
    stateFile: path.join(root, 'state', 'pob-managed.json'),
    defaultBaseDir: path.join(root, 'pob2'),
    fetchImpl: site.fetch,
    userAgent: 'Lodestar-test/0',
    onSwitch: (s) => void switches.push(s),
    sleep: async (ms) => void waits.push(ms),
    freeBytes: () => 50 * 1024 * 1024 * 1024,
    ...options,
  });
  return { root, base: path.join(root, 'pob2'), site, manager, switches, waits };
}
const fileCalls = (site) => site.calls.filter((c) => !c.url.endsWith('/manifest.xml'));
/** Every file under a folder with its SHA-1 and modification time: a folder that was not touched keeps this. */
function fingerprint(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else out.push(`${path.relative(dir, f)}|${crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex')}|${fs.statSync(f).mtimeMs}`);
    }
  };
  walk(dir);
  return out.join('\n');
}

await test('nomes de arquivo: só caminho relativo e dentro da pasta', () => {
  for (const bad of ['../evil.lua', 'a/../../evil.lua', '/abs.lua', 'C:/x.lua', 'a\\b.lua', 'a//b.lua', 'a/./b.lua', 'a/b/', 'con.lua', 'Data/NUL', 'a/b.lua.', 'a/ b.lua', 'x\u0000.lua', 'a:b', '']) {
    assert.equal(safeRelativeName(bad), null, JSON.stringify(bad));
  }
  assert.equal(safeRelativeName('Data/Gems.lua'), 'Data/Gems.lua');
  assert.equal(safeRelativeName('Path{space}of{space}Building-PoE2.exe'), 'Path of Building-PoE2.exe');
  const site = createFakePobSite();
  const m = parseManifest(site.manifestXml());
  assert.equal(m.version, '9.1.0');
  assert.equal(m.skipped, 3, 'image, font and .exe are not part of the install');
  assert.ok(m.files.every((f) => !/\.(png|tga|exe)$/.test(f.name)));
  assert.equal(m.files.find((f) => f.name === 'lua51.dll').remote, 'runtime/lua51.dll');
  assert.equal(m.files.find((f) => f.name === 'Launch.lua').remote, 'src/Launch.lua');
});

await test('instalação nova: arquivos conferidos, pasta válida, origem "pasta minha" segue sendo a do jogador', async () => {
  const { base, site, manager, switches } = setup();
  assert.equal(manager.status().source, 'folder');
  assert.equal(manager.status().autoUpdate, true, 'on by default (D36), and inert while the source is the player\u2019s folder');
  const seen = [];
  manager.onChange((s) => void seen.push(s.job?.phase ?? 'idle'));
  const r = await manager.install();
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual([r.version, r.upToDate, r.switched, r.downloaded, r.reused], ['9.1.0', false, true, 10, 0]);
  const dir = path.join(base, '9.1.0');
  for (const f of ['Launch.lua', 'Modules/Main.lua', 'Data/ModItem.lua', 'lua51.dll', 'lua/xml.lua', 'TreeData/0_1/tree.lua', 'changelog.txt', 'manifest.xml', MARKER]) {
    assert.ok(fs.existsSync(path.join(dir, f)), f);
  }
  for (const f of ['Assets/icon.png', 'SimpleGraphic/Fonts/font.tga', 'Path of Building-PoE2.exe', 'first.run']) assert.ok(!fs.existsSync(path.join(dir, f)), `${f} must not be installed`);
  assert.ok(!fs.existsSync(path.join(base, '.staging')), 'staging is gone after the switch');
  // The manifest is the installed kind (branch and platform), so PoB2 does not start in developer mode.
  assert.match(fs.readFileSync(path.join(dir, 'manifest.xml'), 'utf8'), /<Version number="9\.1\.0" branch="master" platform="win32" \/>/);
  const v = validatePobPath(dir);
  assert.deepEqual([v.valid, v.version, v.status, v.layout], [true, '9.1.0', 'verified', 'installed']);

  const s = manager.status();
  assert.deepEqual([s.current.version, s.current.path, s.previous, s.pending, s.job, s.lastError], ['9.1.0', dir, null, null, null, null]);
  assert.equal(s.current.files, 10);
  // A text file whose manifest SHA-1 is of the CRLF form (as in the real manifest) is accepted and kept as it came.
  assert.equal(fs.readFileSync(path.join(dir, 'Data', 'Global.lua'), 'utf8'), '-- invented\n-- three lines\nreturn {}\n');
  assert.deepEqual(s.latest.version, '9.1.0');
  assert.equal(s.updateAvailable, false);
  // Installed, but the engine still uses the player's own folder until the player picks "managed".
  assert.equal(manager.activePath(), '');
  assert.deepEqual(switches, [], 'no engine restart while the managed copy is not the source');
  manager.setSource('managed');
  assert.equal(manager.activePath(), dir);
  assert.equal(switches.length, 1);
  manager.setSource('folder');
  assert.equal(manager.activePath(), '');

  // Every request: HTTPS, the one fixed origin, the app's User-Agent, redirects refused, files from the release tag.
  assert.ok(site.calls.length > 0);
  for (const c of site.calls) {
    assert.ok(c.url.startsWith(ORIGIN), c.url);
    assert.equal(c.headers['User-Agent'], 'Lodestar-test/0');
    assert.equal(c.redirect, 'error');
  }
  assert.ok(fileCalls(site).every((c) => c.url.startsWith(`${ORIGIN}v9.1.0/`)), 'files come from the release tag');
  assert.ok(seen.includes('downloading') && seen.includes('verifying') && seen.at(-1) === 'idle');
  // Same version again: nothing is downloaded.
  const before = site.calls.length;
  const again = await manager.install();
  assert.deepEqual([again.ok, again.upToDate, again.downloaded], [true, true, 0]);
  assert.equal(fileCalls(site).length, fileCalls({ calls: site.calls.slice(0, before) }).length);
});

await test('integridade recusada: arquivo diferente do SHA-1 do manifest não é instalado', async () => {
  const { base, site, manager } = setup();
  site.corrupt('Data/ModItem.lua', '-- tampered on the way\n');
  const r = await manager.install();
  assert.deepEqual([r.ok, r.code], [false, 'INTEGRITY']);
  assert.equal(r.details.name, 'Data/ModItem.lua');
  assert.equal(manager.status().current, null);
  assert.equal(manager.status().lastError.code, 'INTEGRITY');
  assert.ok(!fs.existsSync(path.join(base, '9.1.0')), 'no version folder');
  const staged = path.join(base, '.staging', '9.1.0', 'Data');
  assert.ok(!fs.existsSync(path.join(staged, 'ModItem.lua')) && !fs.existsSync(path.join(staged, 'ModItem.lua.part')), 'the bad file is not kept');
  assert.equal(site.calls.filter((c) => c.url.endsWith('/Data/ModItem.lua')).length, 4, 'tried again before giving up');
});

await test('nome que sai da pasta (o "zip slip" deste formato) e endereço fora do repositório oficial são recusados', async () => {
  const { root, base, site, manager } = setup();
  site.add('program', '../../evil.lua', 'os.exit()');
  let r = await manager.install();
  assert.deepEqual([r.ok, r.code], [false, 'UNSAFE_NAME']);
  assert.equal(fileCalls(site).length, 0, 'refused before any file is asked for');
  assert.ok(!fs.existsSync(path.join(root, 'evil.lua')) && !fs.existsSync(path.join(base, '..', 'evil.lua')));
  assert.deepEqual(fs.existsSync(base) ? fs.readdirSync(base) : [], []);

  for (const name of ['C:/Windows/evil.lua', '/abs/evil.lua', 'Data\\..\\..\\evil.lua', 'Data/../../evil.lua']) {
    site.publish('9.1.0');
    site.add('program', name, 'x');
    r = await manager.install();
    assert.deepEqual([r.ok, r.code], [false, 'UNSAFE_NAME'], name);
  }

  // A manifest that sends the download somewhere else.
  site.publish('9.1.0');
  site.manifestOverride = site.manifestXml().replace('https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/{branch}/src/', 'https://evil.example/{branch}/src/');
  r = await manager.install();
  assert.deepEqual([r.ok, r.code], [false, 'MANIFEST_INVALID']);
  site.manifestOverride = site.manifestXml().replace('PathOfBuilding-PoE2/{branch}/src/', 'PathOfBuilding-PoE2/{branch}/../../other/repo/');
  r = await manager.install();
  assert.deepEqual([r.ok, r.code], [false, 'MANIFEST_INVALID']);
  assert.ok(site.calls.every((c) => c.url.startsWith(ORIGIN)), 'no request ever left the fixed origin');

  // An answer that came from another address (a redirect the runtime followed anyway).
  const other = setup();
  const real = other.site.fetch;
  const redirected = createPobManager({
    stateFile: path.join(other.root, 's.json'),
    defaultBaseDir: other.base,
    fetchImpl: async (url, init) => ({ ...(await real(url, init)), url: 'https://evil.example/manifest.xml', redirected: true }),
    userAgent: 'x',
    sleep: async () => {},
  });
  r = await redirected.install();
  assert.deepEqual([r.ok, r.code], [false, 'UNTRUSTED_HOST']);
});

await test('atualização: só o que mudou é baixado, troca atômica, volta para a versão anterior', async () => {
  const { base, site, manager, switches } = setup();
  await manager.install();
  manager.setSource('managed');
  switches.length = 0;
  const firstFiles = fileCalls(site).length;

  site.publish('9.2.0');
  await manager.checkLatest({ force: true });
  assert.deepEqual([manager.status().latest.version, manager.status().updateAvailable], ['9.2.0', true]);
  const r = await manager.install();
  assert.equal(r.ok, true, JSON.stringify(r));
  // changelog.txt, Launch.lua and Data/ModItem.lua carry the version in the invented files; the other seven are equal.
  assert.deepEqual([r.version, r.switched, r.downloaded, r.reused], ['9.2.0', true, 3, 7]);
  assert.equal(fileCalls(site).length - firstFiles, 3);
  let s = manager.status();
  assert.deepEqual([s.current.version, s.previous.version, s.updateAvailable], ['9.2.0', '9.1.0', false]);
  assert.equal(manager.activePath(), path.join(base, '9.2.0'));
  assert.deepEqual(switches, [{ from: '9.1.0', to: '9.2.0', path: path.join(base, '9.2.0') }]);
  assert.ok(validatePobPath(path.join(base, '9.1.0')).valid, 'the version before is still whole on disk');
  // The state file is the switch: one JSON, written by rename.
  const saved = JSON.parse(fs.readFileSync(manager.stateFile, 'utf8'));
  assert.deepEqual([saved.current, saved.previous, saved.pending], ['9.2.0', '9.1.0', null]);

  // "Use the previous version".
  s = await manager.rollback();
  assert.deepEqual([s.current.version, s.previous.version, s.held], ['9.1.0', '9.2.0', '9.2.0']);
  assert.equal(manager.activePath(), path.join(base, '9.1.0'));
  assert.deepEqual(switches.at(-1), { from: '9.2.0', to: '9.1.0', path: path.join(base, '9.1.0') });
  assert.equal(s.updateAvailable, true);

  // The automatic update does not bring back the version the player left.
  manager.setAutoUpdate(true);
  const calls = site.calls.length;
  assert.equal(await manager.autoTick(), null);
  assert.equal(fileCalls({ calls: site.calls.slice(calls) }).length, 0);
  assert.equal(manager.status().current.version, '9.1.0');
  // The player asking for the update does: it is on disk already, so nothing is downloaded.
  const back = await manager.install();
  assert.deepEqual([back.ok, back.version, back.switched, back.downloaded], [true, '9.2.0', true, 0]);
  assert.deepEqual([manager.status().current.version, manager.status().previous.version, manager.status().held], ['9.2.0', '9.1.0', null]);

  // A third version: only the one in use and the one before stay on disk.
  site.publish('9.3.0');
  const third = await manager.install();
  assert.deepEqual([third.ok, third.version, third.switched], [true, '9.3.0', true]);
  assert.deepEqual(fs.readdirSync(base).sort(), ['9.2.0', '9.3.0']);
  await assert.rejects(() => setup().manager.rollback(), /no previous version/i);
});

await test('cálculo de teste falhou: a versão nova é descartada e a anterior continua em uso', async () => {
  let smokeOk = true;
  const tested = [];
  const { base, site, manager, switches } = setup({
    smokeTest: async (folder, version) => {
      tested.push([folder, version, fs.existsSync(path.join(folder, 'Launch.lua'))]);
      return smokeOk ? { ok: true } : { ok: false, error: 'Lua error in Modules/Main.lua' };
    },
  });
  assert.equal((await manager.install()).ok, true);
  manager.setSource('managed');
  switches.length = 0;
  site.publish('9.2.0');
  smokeOk = false;
  const r = await manager.install();
  assert.deepEqual([r.ok, r.code], [false, 'SMOKE_FAILED']);
  assert.deepEqual(tested.at(-1), [path.join(base, '9.2.0'), '9.2.0', true], 'the engine tried the new folder itself');
  assert.ok(!fs.existsSync(path.join(base, '9.2.0')), 'the refused version leaves the disk');
  const s = manager.status();
  assert.deepEqual([s.current.version, s.previous, s.pending, s.rejected.version, s.rejected.code, s.lastError.code], ['9.1.0', null, null, '9.2.0', 'SMOKE_FAILED', 'SMOKE_FAILED']);
  assert.equal(manager.activePath(), path.join(base, '9.1.0'));
  assert.deepEqual(switches, []);
  // The automatic update does not download the refused version again on every start.
  manager.setAutoUpdate(true);
  assert.equal(await manager.autoTick(), null);
  // A folder that is not a whole PoB2 never gets that far.
  smokeOk = true;
  site.publish('9.4.0');
  site.files = site.files.filter((f) => f.name !== 'lua51.dll');
  const broken = await manager.install();
  assert.deepEqual([broken.ok, broken.code], [false, 'INVALID_INSTALL']);
  assert.ok(!fs.existsSync(path.join(base, '9.4.0')));
  assert.equal(manager.status().current.version, '9.1.0');
});

await test('com cálculo em andamento a troca espera; a instalação pronta sobrevive a fechar o app', async () => {
  let busy = false;
  const { root, base, site, manager, switches } = setup({ canSwitch: () => !busy });
  await manager.install();
  manager.setSource('managed');
  switches.length = 0;
  site.publish('9.2.0');
  busy = true;
  const r = await manager.install();
  assert.deepEqual([r.ok, r.version, r.switched], [true, '9.2.0', false]);
  let s = manager.status();
  assert.deepEqual([s.current.version, s.pending.version], ['9.1.0', '9.2.0']);
  assert.equal(manager.activePath(), path.join(base, '9.1.0'), 'the engine keeps its folder while it calculates');
  assert.deepEqual(switches, []);
  await assert.rejects(() => manager.rollback(), /no previous version|calculation is running/i);
  assert.throws(() => manager.setSource('folder'), /calculation is running/i);
  await manager.dispose();

  // The app closed before the switch: the next start finishes it.
  const again = createPobManager({ stateFile: path.join(root, 'state', 'pob-managed.json'), defaultBaseDir: base, fetchImpl: site.fetch, userAgent: 'x', onSwitch: (x) => void switches.push(x), canSwitch: () => !busy });
  assert.equal(await again.trySwitch(), false);
  busy = false;
  assert.equal(await again.trySwitch(), true);
  s = again.status();
  assert.deepEqual([s.current.version, s.previous.version, s.pending], ['9.2.0', '9.1.0', null]);
  assert.deepEqual(switches, [{ from: '9.1.0', to: '9.2.0', path: path.join(base, '9.2.0') }]);
  await again.dispose();
});

await test('cancelar: para no meio, nada vira versão em uso, e a próxima tentativa aproveita o que já foi conferido', async () => {
  const { base, site, manager } = setup({ limits: { concurrency: 1 } });
  let served = 0;
  site.onFile = () => {
    if (++served === 4) manager.cancel();
  };
  const r = await manager.install();
  assert.deepEqual([r.ok, r.code], [false, 'CANCELLED']);
  const s = manager.status();
  assert.deepEqual([s.current, s.job, s.lastError], [null, null, null], 'a cancel is not an error');
  assert.ok(!fs.existsSync(path.join(base, '9.1.0')));
  const staged = path.join(base, '.staging', '9.1.0');
  const kept = fs.readdirSync(staged, { recursive: true }).filter((f) => fs.statSync(path.join(staged, f)).isFile());
  assert.equal(kept.length, 3, 'three files were whole when the cancel came');
  assert.ok(kept.every((f) => !String(f).endsWith('.part')));

  site.onFile = null;
  const before = fileCalls(site).length;
  const second = await manager.install();
  assert.deepEqual([second.ok, second.downloaded], [true, 7]);
  assert.equal(fileCalls(site).length - before, 7, 'only the seven missing files are asked again');
  assert.equal(manager.status().current.version, '9.1.0');
});

await test('sem espaço: recusa antes de baixar; limites de tamanho param a instalação', async () => {
  const { base, site, manager } = setup({ freeBytes: () => 10 * 1024 * 1024 });
  const r = await manager.install();
  assert.deepEqual([r.ok, r.code], [false, 'NO_SPACE']);
  assert.equal(fileCalls(site).length, 0);
  assert.ok(r.details.needed > r.details.free);
  assert.equal(manager.status().current, null);
  assert.ok(!fs.existsSync(path.join(base, '9.1.0')));

  // Size limits: one file larger than allowed stops the install.
  const big = setup({ limits: { fileBytes: 8 } });
  const tooBig = await big.manager.install();
  assert.deepEqual([tooBig.ok, tooBig.code], [false, 'TOO_LARGE']);
  assert.equal(big.manager.status().current, null);
  const total = setup({ limits: { totalBytes: 40 } });
  assert.equal((await total.manager.install()).code, 'TOO_LARGE');
});

await test('sem rede e limite de pedidos: a versão em uso fica como está', async () => {
  const { base, site, manager, waits } = setup();
  await manager.install();
  manager.setSource('managed');
  site.publish('9.2.0');
  site.fail = true;
  let r = await manager.install();
  assert.deepEqual([r.ok, r.code], [false, 'OFFLINE']);
  assert.equal(manager.status().current.version, '9.1.0');
  assert.equal(manager.activePath(), path.join(base, '9.1.0'));
  const s = await manager.checkLatest({ force: true });
  assert.equal(s.checkError.code, 'OFFLINE');
  assert.equal(s.latest.version, '9.1.0', 'the last version seen stays');

  // 429 with a short wait: waits what GitHub asks and tries again; gives up after the attempts, keeping what it has.
  site.fail = false;
  site.status = 429;
  site.headers = { 'retry-after': '2' };
  waits.length = 0;
  r = await manager.install();
  assert.deepEqual([r.ok, r.code], [false, 'RATE_LIMITED']);
  assert.ok(waits.includes(2000), 'Retry-After is respected');
  assert.equal(manager.status().current.version, '9.1.0');
  // A long wait is not sat through.
  site.headers = { 'retry-after': '3600' };
  waits.length = 0;
  r = await manager.install();
  assert.deepEqual([r.ok, r.code, waits.filter((w) => w >= 3600_000).length], [false, 'RATE_LIMITED', 0]);
  // When GitHub answers again, the install goes through.
  site.status = null;
  r = await manager.install();
  assert.deepEqual([r.ok, r.version, r.switched], [true, '9.2.0', true]);
});

await test('pasta do jogador intacta, e nada é escrito fora da pasta base', async () => {
  const { root, base, site, manager } = setup();
  // A "player folder" beside it: what the player points the app at today.
  const player = path.join(root, 'player-pob2');
  fs.mkdirSync(path.join(player, 'Data'), { recursive: true });
  fs.writeFileSync(path.join(player, 'Launch.lua'), '-- the player\u2019s own');
  fs.writeFileSync(path.join(player, 'Data', 'ModItem.lua'), '-- theirs');
  fs.writeFileSync(path.join(player, 'manifest.xml'), '<PoBVersion><Version number="0.1.0" branch="master" platform="win32"/></PoBVersion>');
  const before = fingerprint(player);

  await manager.install();
  manager.setSource('managed');
  site.publish('9.2.0');
  await manager.install();
  await manager.rollback();
  manager.setSource('folder');
  assert.equal(manager.activePath(), '', 'with "my folder" the managed copy is never the engine\u2019s');
  assert.equal(fingerprint(player), before);
  assert.deepEqual(fs.readdirSync(root).sort(), ['player-pob2', 'pob2', 'state'], 'only the base folder and the state file were written');
  assert.deepEqual(fs.readdirSync(base).sort(), ['9.1.0', '9.2.0']);
});

await test('atualizar sozinho: ligado por padrão só no gerenciado; desligado salvo continua desligado; baixa e troca sem clique', async () => {
  assert.equal(AUTO_UPDATE_DEFAULT, true);
  const { root, site, manager } = setup();
  await manager.install();
  site.publish('9.2.0');
  const calls = site.calls.length;
  assert.equal(manager.status().autoUpdate, true, 'on by default');
  assert.equal(await manager.autoTick(), null, 'on, but the source is the player\u2019s folder: not even the version is asked');
  assert.equal(site.calls.length, calls);
  manager.setAutoUpdate(false);
  manager.setSource('managed');
  assert.equal(await manager.autoTick(), null, 'turned off by the player: nothing, even with the managed source');
  assert.equal(site.calls.length, calls);
  await manager.dispose();
  // The choice is saved: another start of the app keeps it off, whatever the default is.
  const stateFile = path.join(root, 'state', 'pob-managed.json');
  assert.equal(JSON.parse(fs.readFileSync(stateFile, 'utf8')).autoUpdate, false);
  const reopened = createPobManager({ stateFile, defaultBaseDir: path.join(root, 'pob2'), fetchImpl: site.fetch, userAgent: 'x' });
  assert.equal(reopened.status().autoUpdate, false, 'a saved "off" stays off');
  assert.equal(await reopened.autoTick(), null);
  reopened.setAutoUpdate(true);
  const r = await reopened.autoTick();
  assert.deepEqual([r.ok, r.version, r.switched], [true, '9.2.0', true]);
  assert.equal(reopened.status().current.version, '9.2.0');
  assert.equal(await reopened.autoTick(), null, 'up to date: nothing to do');
  await reopened.dispose();
});

await test('atualizar sozinho por padrão: com cálculo em andamento a versão nova espera e troca quando o motor fica livre', async () => {
  let busy = false;
  const { site, manager, switches } = setup({ canSwitch: () => !busy });
  await manager.install();
  manager.setSource('managed');
  switches.length = 0;
  site.publish('9.2.0');
  busy = true;
  const r = await manager.autoTick();
  assert.deepEqual([r.ok, r.version, r.switched], [true, '9.2.0', false], 'downloaded and tried, not switched');
  assert.deepEqual([manager.status().current.version, manager.status().pending.version], ['9.1.0', '9.2.0']);
  assert.deepEqual(switches, []);
  busy = false;
  assert.equal(await manager.trySwitch(), true);
  assert.deepEqual(switches.map((s) => [s.from, s.to]), [['9.1.0', '9.2.0']]);
  await manager.dispose();
});

await test('ligado por padrão e gerenciado: baixa e troca sem clique', async () => {
  const { site, manager } = setup();
  await manager.install();
  site.publish('9.2.0');
  manager.setSource('managed');
  const r = await manager.autoTick();
  assert.deepEqual([r.ok, r.version, r.switched], [true, '9.2.0', true]);
  assert.equal(manager.status().current.version, '9.2.0');
  assert.equal(await manager.autoTick(), null, 'up to date: nothing to do');
  await manager.dispose();
});

await test('outra pasta base: as versões vão para <pasta>/lodestar-pob2 e a pasta antiga fica como estava', async () => {
  const { root, base, site, manager } = setup();
  await manager.install();
  manager.setSource('managed');
  const picked = path.join(root, 'outro disco');
  fs.mkdirSync(picked);
  const s = manager.setBaseDir(picked);
  assert.deepEqual([s.baseDir, s.customDir, s.current], [path.join(picked, BASE_NAME), true, null]);
  assert.equal(manager.activePath(), '');
  assert.ok(validatePobPath(path.join(base, '9.1.0')).valid, 'the old base is not moved nor deleted');
  const r = await manager.install();
  assert.deepEqual([r.ok, r.switched], [true, true]);
  assert.equal(manager.activePath(), path.join(picked, BASE_NAME, '9.1.0'));
  assert.throws(() => manager.setBaseDir(path.join(root, 'não existe')), /not a folder/i);
  assert.throws(() => manager.setBaseDir('relativa'), /not a folder/i);
  // Back to the default folder: the version that was there is found again.
  const back = manager.setBaseDir('');
  assert.deepEqual([back.customDir, back.current.version], [false, '9.1.0']);
  // Without a release tag the files come from master, checked the same way.
  site.publish('9.5.0');
  site.tag = false;
  const before = site.calls.length;
  const fromMaster = await manager.install();
  assert.deepEqual([fromMaster.ok, fromMaster.version], [true, '9.5.0']);
  assert.ok(fileCalls({ calls: site.calls.slice(before) }).every((c) => c.url.startsWith(`${ORIGIN}master/`)));
});

await test('ponte da tela: só a janela principal, pedidos conferidos, recusas com código e avisos de mudança', async () => {
  const { registerPobManaged } = require('../main/src/pob/pob-managed-ipc.cjs');
  let free = true;
  const { root, manager } = setup({ canSwitch: () => free });
  const handlers = new Map();
  const sent = [];
  const mainFrame = {};
  const webContents = { mainFrame, isDestroyed: () => false, send: (channel, payload) => void sent.push([channel, payload]) };
  const picked = path.join(root, 'escolhida');
  fs.mkdirSync(picked, { recursive: true });
  let pick = null;
  const stop = registerPobManaged({ ipcMain: { handle: (name, fn) => void handlers.set(name, fn) }, shared: { mainWin: { webContents } }, manager, pickFolder: async () => pick });
  const fromPage = { sender: webContents, senderFrame: mainFrame };
  const call = (name, ...args) => handlers.get('pob-managed:' + name)(fromPage, ...args);

  assert.deepEqual([...handlers.keys()].sort(), ['cancel', 'check', 'install', 'pick-dir', 'rollback', 'set', 'status'].map((n) => 'pob-managed:' + n));
  // Another window (or a frame inside the page) gets nothing.
  await assert.rejects(handlers.get('pob-managed:status')({ sender: { mainFrame: {} }, senderFrame: {} }), /Invalid request/);
  await assert.rejects(handlers.get('pob-managed:install')({ sender: webContents, senderFrame: {} }), /Invalid request/);
  // The page cannot name a folder or an address: unknown values are refused, extra fields are ignored.
  await assert.rejects(call('set', { source: 'C:/Windows' }), /Invalid request/);
  await assert.rejects(call('set', { autoUpdate: 'yes' }), /Invalid request/);
  assert.equal((await call('set', { baseDir: 'C:/Windows', url: 'https://example.com' })).status.customDir, false);

  const first = await call('status');
  assert.deepEqual([first.ok, first.status.source, first.status.autoUpdate, first.status.current], [true, 'folder', true, null]);
  assert.equal((await call('set', { autoUpdate: false })).status.autoUpdate, false);
  assert.equal((await call('set', { source: 'managed', autoUpdate: true })).status.autoUpdate, true);
  await call('set', { autoUpdate: false });

  // The download starts in the background; the page follows it by the 'changed' events.
  sent.length = 0;
  assert.equal((await call('install')).ok, true);
  for (let i = 0; i < 400 && manager.status().job; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(manager.status().current.version, '9.1.0');
  assert.ok(sent.length > 0 && sent.every(([channel]) => channel === 'pob-managed:changed'));
  assert.equal(sent.at(-1)[1].current.version, '9.1.0');

  // What the player can cause comes back as a code, with the state.
  const none = await call('rollback');
  assert.deepEqual([none.ok, none.code, none.status.current.version], [false, 'NO_PREVIOUS', '9.1.0']);
  free = false;
  const busy = await call('set', { source: 'folder' });
  assert.deepEqual([busy.ok, busy.code, busy.status.source], [false, 'ENGINE_BUSY', 'managed']);
  free = true;

  // Another base folder only through the system dialog; giving up changes nothing; true goes back to the default.
  assert.equal((await call('pick-dir')).status.customDir, false);
  pick = picked;
  const moved = await call('pick-dir', 'C:/Windows');
  assert.deepEqual([moved.status.customDir, moved.status.baseDir], [true, path.join(picked, BASE_NAME)]);
  const back = await call('pick-dir', true);
  assert.deepEqual([back.status.customDir, back.status.current.version], [false, '9.1.0']);

  stop();
  await manager.dispose();
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} passaram, ${failed} falharam.`);
if (failed) process.exit(1);
