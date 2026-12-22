// Gera build/splash.bmp, a imagem que o portátil mostra enquanto se descompacta (build.portable.splashImage, D41).
// Uso: npm run splash   (depois de npm ci; precisa de ui/node_modules para a fonte Geist)
// Arte nossa: o ícone do projeto (build/icon.png, de scripts/make-icon.cjs), as cores escuras de ui/DESIGN.md §4 e a
// Geist (OFL-1.1, já empacotada pela interface). Texto em pt-BR e en juntos, porque ali o idioma do jogador ainda não
// é conhecido. O NSIS só aceita BMP: a página é desenhada pelo Electron e gravada como BMP de 24 bits, sem compressão.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const W = 480;
const H = 220;
const root = path.join(__dirname, '..');
const fontFile = path.join(root, 'ui', 'node_modules', '@fontsource-variable', 'geist', 'files', 'geist-latin-wght-normal.woff2');
const iconFile = path.join(root, 'build', 'icon.png');

const dataUrl = (file, mime) => `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;

// Cores do tema escuro (ui/src/index.css): fundo, cartão, borda, texto, texto secundário, metadado e o sinal (ciano).
const html = () => `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: Geist; src: url(${dataUrl(fontFile, 'font/woff2')}) format('woff2'); font-weight: 100 900; }
html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; }
body { background: oklch(0.165 0.006 256); font-family: Geist; color: oklch(0.94 0.004 250);
  -webkit-font-smoothing: antialiased; }
.card { box-sizing: border-box; width: ${W}px; height: ${H}px; border: 1px solid oklch(1 0 0 / 15%);
  background: oklch(0.215 0.008 256); display: flex; align-items: center; gap: 24px; padding: 0 32px; }
img { width: 96px; height: 96px; flex: none; }
.text { display: flex; flex-direction: column; gap: 6px; }
.pt { font-size: 20px; font-weight: 600; letter-spacing: -0.01em; }
.en { font-size: 16px; font-weight: 500; color: oklch(0.70 0.012 256); }
.bar { width: 40px; height: 3px; border-radius: 2px; background: oklch(0.8 0.115 212); margin: 8px 0 4px; }
.meta { font-size: 12px; line-height: 17px; color: oklch(0.62 0.01 256); }
</style></head><body><div class="card">
<img src="${dataUrl(iconFile, 'image/png')}" alt="">
<div class="text">
 <div class="pt">Abrindo o Lodestar…</div>
 <div class="en">Opening Lodestar…</div>
 <div class="bar"></div>
 <div class="meta">Preparando os arquivos, leva alguns segundos.<br>Unpacking files, this takes a few seconds.</div>
</div></div></body></html>`;

// BMP de 24 bits, de baixo para cima, linhas alinhadas a 4 bytes. `bgra` vem de NativeImage.toBitmap() (BGRA).
function toBmp(bgra, width, height) {
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const pixelBytes = rowSize * height;
  const out = Buffer.alloc(54 + pixelBytes);
  out.write('BM', 0, 'ascii');
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(width, 18);
  out.writeInt32LE(height, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  out.writeUInt32LE(0, 30);
  out.writeUInt32LE(pixelBytes, 34);
  out.writeInt32LE(2835, 38);
  out.writeInt32LE(2835, 42);
  for (let y = 0; y < height; y++) {
    const dst = 54 + (height - 1 - y) * rowSize;
    for (let x = 0; x < width; x++) {
      const src = (y * width + x) * 4;
      out[dst + x * 3] = bgra[src];
      out[dst + x * 3 + 1] = bgra[src + 1];
      out[dst + x * 3 + 2] = bgra[src + 2];
    }
  }
  return out;
}

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  for (const f of [fontFile, iconFile]) {
    if (!fs.existsSync(f)) throw new Error('Falta ' + f + ' (rode npm ci e npm run icon antes).');
  }
  const win = new BrowserWindow({ width: W, height: H, show: false, frame: false, useContentSize: true });
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html()));
  await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
  await new Promise((r) => setTimeout(r, 300));
  const img = (await win.webContents.capturePage({ x: 0, y: 0, width: W, height: H })).resize({ width: W, height: H, quality: 'best' });
  const size = img.getSize();
  const file = path.join(root, 'build', 'splash.bmp');
  fs.writeFileSync(file, toBmp(img.toBitmap(), size.width, size.height));
  console.log(`${path.relative(root, file)}: ${size.width}x${size.height}`);
  app.quit();
}).catch((err) => {
  console.error(err);
  app.exit(1);
});
