// Checks the portable's packaging options (D41), without building anything:
// - build.portable.unpackDirName must be `true`. electron-builder treats a string, `false` or a missing value as "one
//   fixed %TEMP%\<name> folder for every launch of this build", and its portable.nsi wipes that folder at start and at
//   exit, so a second launch deletes the files of the first one. `true` is the only value that gives each launch its
//   own $PLUGINSDIR\app.
// - build.portable.splashImage must exist and be a plain BMP (NSIS's BgImage reads nothing else), and must stay out of
//   the files packed into app.asar.
// - When node_modules is there, electron-builder still reads unpackDirName the way this test assumes.
// Usage: npm run test:portable
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const portable = pkg.build?.portable || {};

assert.equal(portable.unpackDirName, true, 'build.portable.unpackDirName precisa ser true (cada abertura com a própria pasta)');
assert.ok(pkg.build.win.target.some((t) => (t.target || t) === 'portable'), 'o alvo portable sumiu de build.win.target');

// Splash image: a BMP the NSIS BgImage plugin can show.
assert.equal(typeof portable.splashImage, 'string', 'build.portable.splashImage precisa apontar para a imagem de abertura');
const splash = path.resolve(root, portable.splashImage);
assert.ok(fs.existsSync(splash), `imagem de abertura não encontrada: ${portable.splashImage}`);
const bmp = fs.readFileSync(splash);
assert.ok(bmp.length > 54, 'imagem de abertura vazia');
assert.equal(bmp.toString('ascii', 0, 2), 'BM', 'a imagem de abertura precisa ser BMP');
assert.equal(bmp.readUInt32LE(2), bmp.length, 'tamanho do BMP no cabeçalho não bate com o arquivo');
const offset = bmp.readUInt32LE(10);
const headerSize = bmp.readUInt32LE(14);
const width = bmp.readInt32LE(18);
const height = Math.abs(bmp.readInt32LE(22));
const bpp = bmp.readUInt16LE(28);
const compression = bmp.readUInt32LE(30);
assert.ok(headerSize >= 40, 'cabeçalho de BMP desconhecido');
assert.ok([24, 32].includes(bpp), `BMP com ${bpp} bits por pixel; use 24 ou 32`);
assert.equal(compression, 0, 'BMP comprimido; use sem compressão');
assert.ok(width >= 200 && width <= 1000 && height >= 100 && height <= 700, `tamanho estranho para a abertura: ${width}x${height}`);
const rowSize = Math.ceil((width * bpp) / 32) * 4;
assert.ok(bmp.length >= offset + rowSize * height, 'BMP truncado');

// The splash is only for the NSIS wrapper: it must not end up in app.asar (build.files is an explicit list).
const rel = path.relative(root, splash).split(path.sep).join('/');
assert.ok(rel.startsWith(`${pkg.build.directories?.buildResources || 'build'}/`), 'a imagem de abertura deve ficar na pasta de recursos do build');
const globToRe = (g) => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '(?:.*/)?').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*') + '$');
for (const pattern of pkg.build.files) {
  assert.ok(!globToRe(pattern).test(rel), `build.files ("${pattern}") colocaria ${rel} dentro do app.asar`);
}

// electron-builder still maps unpackDirName as assumed (only checked with node_modules installed).
const nsisTarget = path.join(root, 'node_modules', 'app-builder-lib', 'out', 'targets', 'nsis', 'NsisTarget.js');
const template = path.join(root, 'node_modules', 'app-builder-lib', 'templates', 'nsis', 'portable.nsi');
if (fs.existsSync(nsisTarget) && fs.existsSync(template)) {
  const js = fs.readFileSync(nsisTarget, 'utf8');
  assert.match(js, /typeof unpackDirName === "string" \|\| !unpackDirName\)/, 'electron-builder mudou o tratamento de unpackDirName: confira D41');
  const nsi = fs.readFileSync(template, 'utf8');
  assert.match(nsi, /StrCpy \$INSTDIR "\$PLUGINSDIR\\app"/, 'portable.nsi não usa mais $PLUGINSDIR\\app: confira D41');
  assert.match(nsi, /!ifdef SPLASH_IMAGE/, 'portable.nsi não lê mais SPLASH_IMAGE: confira D41');
  console.log('ok electron-builder: unpackDirName=true deixa UNPACK_DIR_NAME indefinido ($PLUGINSDIR\\app)');
} else {
  console.log('-- sem node_modules/app-builder-lib: conferência do electron-builder pulada');
}

console.log(`ok portable: unpackDirName=true, splash ${rel} ${width}x${height} ${bpp} bits`);
