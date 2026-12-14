// Usage: npx electron scripts/make-icon.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<defs>
 <radialGradient id="bg" cx=".5" cy=".35" r=".75"><stop offset="0" stop-color="#2a1b12"/><stop offset="1" stop-color="#0c0a09"/></radialGradient>
 <linearGradient id="cloth" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7a1d1d"/><stop offset=".6" stop-color="#4d1213"/><stop offset="1" stop-color="#2b0a0a"/></linearGradient>
 <linearGradient id="metal" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#7a5434"/><stop offset=".5" stop-color="#e3aa72"/><stop offset="1" stop-color="#7a5434"/></linearGradient>
</defs>
<rect x="16" y="16" width="480" height="480" rx="96" fill="url(#bg)" stroke="#c27a43" stroke-width="10"/>
<g transform="translate(136 40) scale(3)">
 <path d="M40 2 L36 10 L40 8 L44 10 Z" fill="url(#metal)"/>
 <rect x="6" y="14" width="68" height="5" rx="2.5" fill="url(#metal)"/>
 <path d="M10 18 H70 V118 L64 126 L60 116 L54 140 L48 122 L40 145 L33 124 L26 138 L21 118 L15 128 L10 116 Z" fill="url(#cloth)" stroke="#8a3a2c" stroke-width="1"/>
 <g transform="translate(40 66)" stroke="#f0b47c" fill="none" stroke-width="2">
  <circle r="17"/><circle r="9" opacity=".6"/>
  <path d="M0 -27 L4 -4 L0 0 L-4 -4 Z M0 27 L4 4 L0 0 L-4 4 Z M-27 0 L-4 -4 L0 0 L-4 4 Z M27 0 L4 -4 L0 0 L4 4 Z" fill="rgba(240,180,124,.35)"/>
 </g>
</g></svg>`;

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 512, height: 512, show: false, transparent: true, frame: false, useContentSize: true });
  await win.loadURL('data:text/html,' + encodeURIComponent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`));
  await new Promise((r) => setTimeout(r, 300));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: 512, height: 512 });
  const out = path.join(__dirname, '..', 'build');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'icon.png'), img.resize({ width: 512, height: 512 }).toPNG());
  fs.writeFileSync(path.join(__dirname, '..', 'renderer', 'public', 'favicon.png'), img.resize({ width: 64, height: 64 }).toPNG());
  app.quit();
});
