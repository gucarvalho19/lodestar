// Checks the updater (main/src/app/updater.cjs) without network: version comparison; which release EXE is accepted
// (Lodestar installer x portable; Guia do Exilado names, other versions and side files refused); GitHub 404 (no release
// published yet) as a silent "no update"; the address, size and SHA-256 checks of the download; and that the names the
// build and scripts/publish-release.ps1 produce are the ones the updater accepts.
// Usage: npm run test:updater-lodestar (the version and status checks shared with the Guia do Exilado are in test-updater.mjs)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

// No network: every fetch goes through this fake and answers what the test prepared; an unexpected call fails.
let replies = [];
const calls = [];
globalThis.fetch = async (url, opts = {}) => {
  calls.push({ url: String(url), headers: opts.headers || {} });
  if (!replies.length) throw new Error('fetch inesperado: ' + url);
  return replies.shift();
};
const reply = (...responses) => {
  replies = responses;
  calls.length = 0;
};
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// No Electron in this process: the updater gets a fake `app` (packaged, version from package.json) instead of the module.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-updater-'));
const fakeApp = { isPackaged: true, getVersion: () => pkg.version, getPath: () => tmp, quit: () => undefined };
const electronPath = require.resolve('electron');
const fakeElectron = new Module(electronPath);
fakeElectron.filename = electronPath;
fakeElectron.loaded = true;
fakeElectron.exports = { app: fakeApp };
require.cache[electronPath] = fakeElectron;
delete process.env.GDE_FAKE_VERSION;
delete process.env.PORTABLE_EXECUTABLE_FILE;

const { Updater, RELEASES_API, isNewer, assetName, pickAsset, checkDownloadUrl } = require('../main/src/app/updater.cjs');
const { PRODUCT_NAME, PROJECT_REPO, APP_USER_AGENT } = require('../main/src/app/user-agent.cjs');

let errors = 0;
let checked = 0;
const test = async (name, fn) => {
  checked++;
  try {
    await fn();
  } catch (err) {
    errors++;
    console.log(`ERRO: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`);
  }
};

function newUpdater() {
  const states = [];
  const logs = [];
  const u = new Updater(
    (st) => states.push({ ...st }),
    (msg, data) => logs.push({ msg, ...data }),
  );
  return { u, states, logs };
}

// Always newer than the version in package.json (which follows the Guia do Exilado's).
const NEXT = '99.0.0';
const GUIA = [`Guia-do-Exilado-${NEXT}-instalador.exe`, `Guia-do-Exilado-${NEXT}-portatil.exe`, `Guia do Exilado-${NEXT}-instalador.exe`];
const LODESTAR = [`Lodestar-${NEXT}-instalador.exe`, `Lodestar-${NEXT}-portatil.exe`];
const downloadUrl = (name, tag = `v${NEXT}`) => `https://github.com/${PROJECT_REPO}/releases/download/${tag}/${name}`;
const asset = (name, extra = {}) => ({ name, size: 3, digest: 'sha256:' + '0'.repeat(64), browser_download_url: downloadUrl(name), ...extra });
const release = (tag, names) => ({ tag_name: tag, html_url: `https://github.com/${PROJECT_REPO}/releases/tag/${tag}`, body: 'novidades', assets: names.map((n) => asset(n)) });
/** Same condition as the update badge in the footer (renderer/src/web/shell/shell.component.html). */
const footerBadge = (st) => st.state === 'available' || st.state === 'downloading' || st.state === 'installing' || (st.state === 'error' && !!st.latest);

await test('comparação de versão', () => {
  assert.equal(isNewer('0.9.0', '0.8.0'), true);
  assert.equal(isNewer('v0.8.1', '0.8.0'), true);
  assert.equal(isNewer('0.10.0', '0.9.9'), true);
  assert.equal(isNewer('1.0.0', '0.99.99'), true);
  assert.equal(isNewer('0.9.0-beta.1', '0.8.0'), true);
  assert.equal(isNewer('0.8.0', '0.8.0'), false);
  assert.equal(isNewer('v0.8.0', '0.8.0'), false);
  assert.equal(isNewer('0.7.9', '0.8.0'), false);
  assert.equal(isNewer('0.8.0', '0.8.1'), false);
  assert.equal(isNewer('', '0.8.0'), false);
  assert.equal(isNewer(undefined, '0.8.0'), false);
});

await test('endereço do projeto num lugar só (user-agent.cjs)', () => {
  assert.equal(PROJECT_REPO, 'gucarvalho19/lodestar');
  assert.equal(RELEASES_API, 'https://api.github.com/repos/gucarvalho19/lodestar/releases/latest');
  assert.equal(APP_USER_AGENT, `Lodestar/${pkg.version} (+https://github.com/gucarvalho19/lodestar)`);
  const src = fs.readFileSync(path.join(root, 'main/src/app/updater.cjs'), 'utf8');
  assert.doesNotMatch(src, /zahduk|guia-do-exilado/i, 'o updater ainda aponta para o repositório do Guia');
  assert.doesNotMatch(src, /gucarvalho19/, 'o repositório deve vir de user-agent.cjs, não repetido no updater');
});

await test('asset: instalador para a versão instalada, portátil para a portátil', () => {
  const rel = release(`v${NEXT}`, [...GUIA, ...LODESTAR, `Lodestar-${NEXT}-instalador.exe.blockmap`, 'latest.yml']);
  assert.equal(pickAsset(rel, 'installed')?.name, `Lodestar-${NEXT}-instalador.exe`);
  assert.equal(pickAsset(rel, 'portable')?.name, `Lodestar-${NEXT}-portatil.exe`);
  assert.equal(pickAsset(rel, 'dev')?.name, `Lodestar-${NEXT}-instalador.exe`);
  assert.equal(assetName(NEXT, 'installed'), `Lodestar-${NEXT}-instalador.exe`);
  assert.equal(assetName(NEXT, 'portable'), `Lodestar-${NEXT}-portatil.exe`);
  // Tag without "v" and different case in the name are still the same file.
  assert.equal(pickAsset(release(NEXT, [`LODESTAR-${NEXT}-PORTATIL.EXE`]), 'portable')?.name, `LODESTAR-${NEXT}-PORTATIL.EXE`);
});

await test('asset: nomes do Guia, de outra versão ou parecidos são recusados', () => {
  for (const kind of ['installed', 'portable']) {
    assert.equal(pickAsset(release(`v${NEXT}`, GUIA), kind), undefined, `Guia aceito (${kind})`);
    assert.equal(pickAsset(release(`v${NEXT}`, ['Lodestar-0.8.9-instalador.exe', 'Lodestar-0.8.9-portatil.exe']), kind), undefined, 'outra versão aceita');
    const lookalikes = [`xLodestar-${NEXT}-instalador.exe`, `Lodestar-${NEXT}-instalador.exe.blockmap`, `Lodestar-${NEXT}-portatil.exe.zip`, `Lodestar-${NEXT}-instalador-portatil.exe`, `Lodestar ${NEXT} instalador.exe`, `Lodestar-v${NEXT}-instalador.exe`];
    assert.equal(pickAsset(release(`v${NEXT}`, lookalikes), kind), undefined, `nome parecido aceito (${kind})`);
    assert.equal(pickAsset(release('', LODESTAR), kind), undefined, 'release sem tag');
  }
  assert.equal(pickAsset(null, 'installed'), undefined);
  assert.equal(pickAsset({ tag_name: `v${NEXT}` }, 'installed'), undefined);
  assert.equal(pickAsset({ tag_name: `v${NEXT}`, assets: [null, {}, { name: 42 }] }, 'installed'), undefined);
});

await test('check: chama a API do repositório do Lodestar com o User-Agent do app', async () => {
  const { u, states } = newUpdater();
  reply(json(200, release(`v${NEXT}`, LODESTAR)));
  const st = await u.check();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, RELEASES_API);
  assert.equal(calls[0].headers['User-Agent'], APP_USER_AGENT);
  assert.equal(calls[0].headers.Accept, 'application/vnd.github+json');
  assert.equal(st.state, 'available');
  assert.equal(st.latest, NEXT);
  assert.equal(st.current, pkg.version);
  assert.equal(st.kind, 'installed');
  assert.deepEqual(
    states.map((s) => s.state),
    ['checking', 'available'],
  );
});

await test('check: mesma versão = sem atualização', async () => {
  const { u } = newUpdater();
  reply(json(200, release(`v${pkg.version}`, [`Lodestar-${pkg.version}-instalador.exe`])));
  const st = await u.check();
  assert.equal(st.state, 'none');
  assert.equal(st.error, undefined);
});

await test('check: 404 (nenhuma release publicada) = sem atualização, sem erro na interface', async () => {
  const { u, states, logs } = newUpdater();
  // What the GitHub API answers to releases/latest while the repository has no release.
  reply(json(404, { message: 'Not Found', documentation_url: 'https://docs.github.com/rest/releases/releases#get-the-latest-release', status: '404' }));
  const st = await u.check();
  assert.equal(calls[0].url, RELEASES_API);
  assert.equal(st.state, 'none');
  assert.equal(st.error, undefined);
  assert.equal(st.latest, undefined);
  assert.equal(u.release, null);
  assert.deepEqual(
    states.map((s) => s.state),
    ['checking', 'none'],
  );
  assert.equal(states.some(footerBadge), false, 'o rodapé mostraria um aviso');
  assert.ok(logs.some((l) => l.msg === 'update check' && l.status === 404), 'o 404 fica no debug.log');
});

await test('check: 404 depois de uma release encontrada descarta a release', async () => {
  const { u } = newUpdater();
  reply(json(200, release(`v${NEXT}`, LODESTAR)), json(404, { message: 'Not Found' }));
  assert.equal((await u.check()).state, 'available');
  const st = await u.check();
  assert.equal(st.state, 'none');
  assert.equal(st.latest, undefined);
  assert.equal(st.url, undefined);
  assert.equal(u.release, null);
  assert.equal(footerBadge(st), false);
});

await test('check: outros erros do GitHub continuam como erro (500)', async () => {
  const { u } = newUpdater();
  reply(json(500, { message: 'Server Error' }));
  const st = await u.check();
  assert.equal(st.state, 'error');
  assert.match(st.error, /500/);
});

await test('install: release só com os EXEs do Guia é recusada sem baixar nada', async () => {
  for (const kind of ['installed', 'portable']) {
    const { u } = newUpdater();
    u.kind = kind;
    u.portableFile = path.join(tmp, 'Lodestar.exe');
    u.release = release(`v${NEXT}`, GUIA);
    reply();
    await u.install();
    assert.equal(u.status.state, 'error');
    assert.match(u.status.error, /EXE esperado/);
    assert.equal(calls.length, 0, 'baixou algo');
    assert.equal(u.busy, false);
  }
});

const payload = Buffer.from('MZ conteúdo de teste do instalador');
const sha = crypto.createHash('sha256').update(payload).digest('hex');
const okAsset = (extra = {}) => asset(`Lodestar-${NEXT}-instalador.exe`, { size: payload.length, digest: 'sha256:' + sha, ...extra });
const dest = path.join(tmp, `Lodestar-${NEXT}-instalador.exe`);
const exeResponse = () => new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } });
const noFiles = () => {
  assert.equal(fs.existsSync(dest), false, 'o EXE ficou na pasta');
  assert.equal(fs.existsSync(dest + '.part'), false, 'o .part ficou na pasta');
};

await test('download: SHA-256 e tamanho certos = arquivo salvo', async () => {
  const { u } = newUpdater();
  reply(exeResponse());
  await u.download(okAsset(), dest);
  assert.equal(calls[0].url, downloadUrl(`Lodestar-${NEXT}-instalador.exe`));
  assert.equal(calls[0].headers['User-Agent'], APP_USER_AGENT);
  assert.deepEqual(fs.readFileSync(dest), payload);
  assert.equal(fs.existsSync(dest + '.part'), false);
  fs.rmSync(dest);
  // Digest in upper case is the same SHA-256.
  reply(exeResponse());
  await u.download(okAsset({ digest: 'sha256:' + sha.toUpperCase() }), dest);
  assert.equal(fs.existsSync(dest), true);
  fs.rmSync(dest);
});

await test('download: sem SHA-256 (digest ausente, vazio ou de outro tipo) = recusa', async () => {
  for (const digest of [undefined, null, '', 'sha1:' + '0'.repeat(40), sha]) {
    const { u } = newUpdater();
    reply(exeResponse());
    await assert.rejects(u.download(okAsset({ digest }), dest), /não informa o SHA-256/, `digest ${digest} aceito`);
    noFiles();
  }
});

await test('download: SHA-256 diferente = recusa', async () => {
  const { u } = newUpdater();
  reply(exeResponse());
  await assert.rejects(u.download(okAsset({ digest: 'sha256:' + 'f'.repeat(64) }), dest), /SHA-256 diferente/);
  noFiles();
});

await test('download: tamanho diferente do informado = recusa', async () => {
  const { u } = newUpdater();
  reply(exeResponse());
  await assert.rejects(u.download(okAsset({ size: payload.length + 1 }), dest), /Download incompleto/);
  noFiles();
});

await test('download: endereço fora do github.com ou de outro repositório = recusa sem baixar', async () => {
  const name = `Lodestar-${NEXT}-instalador.exe`;
  const bad = [
    `https://evil.example/${PROJECT_REPO}/releases/download/v${NEXT}/${name}`,
    `https://github.com.evil.example/${PROJECT_REPO}/releases/download/v${NEXT}/${name}`,
    `https://github.com@evil.example/${PROJECT_REPO}/releases/download/v${NEXT}/${name}`,
    `https://objects.githubusercontent.com/${PROJECT_REPO}/releases/download/v${NEXT}/${name}`,
    `https://api.github.com/repos/${PROJECT_REPO}/releases/assets/1`,
    `http://github.com/${PROJECT_REPO}/releases/download/v${NEXT}/${name}`,
    `https://github.com:8443/${PROJECT_REPO}/releases/download/v${NEXT}/${name}`,
    `https://github.com/zahduk/guia-do-exilado/releases/download/v${NEXT}/${name}`,
    `https://github.com/${PROJECT_REPO}-fork/releases/download/v${NEXT}/${name}`,
    `https://github.com/${PROJECT_REPO}/archive/refs/tags/v${NEXT}.zip`,
    `https://github.com/${PROJECT_REPO}/releases/download/../../../zahduk/guia-do-exilado/releases/download/v${NEXT}/${name}`,
    `https://github.com/${PROJECT_REPO}/releases/download/%2e%2e/%2e%2e/%2e%2e/zahduk/guia-do-exilado/releases/download/v${NEXT}/${name}`,
  ];
  for (const href of bad) {
    const { u } = newUpdater();
    reply(exeResponse());
    await assert.rejects(u.download(okAsset({ browser_download_url: href }), dest), /Endereço de download inesperado/, `aceito: ${href}`);
    assert.equal(calls.length, 0, `baixou de ${href}`);
    noFiles();
  }
  for (const href of [undefined, '', 'nao é url']) {
    const { u } = newUpdater();
    reply(exeResponse());
    await assert.rejects(u.download(okAsset({ browser_download_url: href }), dest));
    assert.equal(calls.length, 0);
  }
  // The real address of a release file is accepted (owner/name in another case too: GitHub ignores it).
  assert.equal(checkDownloadUrl(downloadUrl(name)).href, downloadUrl(name));
  assert.ok(checkDownloadUrl(`https://github.com/GuCarvalho19/Lodestar/releases/download/v${NEXT}/${name}`));
});

await test('nomes do build e do publish-release.ps1 são os que o updater aceita', () => {
  const v = pkg.version;
  assert.equal(pkg.build.productName, PRODUCT_NAME);
  const expand = (tpl) => tpl.replace('${productName}', pkg.build.productName).replace('${version}', v).replace('${ext}', 'exe');
  assert.equal(expand(pkg.build.nsis.artifactName), assetName(v, 'installed'));
  assert.equal(expand(pkg.build.portable.artifactName), assetName(v, 'portable'));

  const ps1 = fs.readFileSync(path.join(root, 'scripts/publish-release.ps1'), 'utf8');
  assert.doesNotMatch(ps1, /zahduk|guia/i, 'o script ainda cita o Guia');
  assert.equal(ps1.match(/\[string\]\$Repo\s*=\s*'([^']+)'/)?.[1], PROJECT_REPO, 'repositório padrão');
  // The tag is always v<version>: the version pickAsset takes from the tag is the one in the file names.
  assert.match(ps1, /if \(\$Tag -ne "v\$version"\)/);
  const files = [...ps1.matchAll(/Path = "release\\([^"]+)"; Name = "([^"]+)"/g)].map((m) => ({ path: m[1].replaceAll('$version', v), name: m[2].replaceAll('$version', v) }));
  assert.deepEqual(files.map((f) => f.name).sort(), [assetName(v, 'installed'), assetName(v, 'portable')].sort(), 'nomes publicados');
  // The published name is the file electron-builder writes to release/.
  assert.deepEqual(files.map((f) => f.path).sort(), [expand(pkg.build.nsis.artifactName), expand(pkg.build.portable.artifactName)].sort(), 'arquivos em release/');
  const rel = { tag_name: `v${v}`, assets: files.map((f) => ({ name: f.name })) };
  assert.equal(pickAsset(rel, 'installed')?.name, assetName(v, 'installed'));
  assert.equal(pickAsset(rel, 'portable')?.name, assetName(v, 'portable'));
  assert.match(ps1, /name = "Lodestar \$Tag"/, 'nome da release');
  assert.ok(ps1.includes(`'User-Agent' = "${APP_USER_AGENT.replace(v, '$version')}"`), 'User-Agent do Lodestar');
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(errors ? `\n${errors} de ${checked} verificações falharam.` : `OK: ${checked} verificações do updater.`);
process.exitCode = errors ? 1 : 0;
