'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const shared = require('./shared.cjs');

// Development only: captures the main window as PNG and quits (GDE_SNAPSHOT_DIR=folder).
// GDE_SNAPSHOT_ROUTES=copilot,configuracoes also captures those screens; GDE_SNAPSHOT_DELAY is the wait before each.
function runSnapshot() {
  const wait = Number(process.env.GDE_SNAPSHOT_DELAY || 5000);
  setTimeout(async () => {
    const dir = process.env.GDE_SNAPSHOT_DIR;
    fs.mkdirSync(dir, { recursive: true });
    const capture = async (name) => {
      try {
        const img = await shared.mainWin.webContents.capturePage();
        fs.writeFileSync(path.join(dir, name + '.png'), img.toPNG());
      } catch (err) {
        fs.writeFileSync(path.join(dir, name + '.err.txt'), String(err));
      }
    };
    await capture('main');
    for (const route of (process.env.GDE_SNAPSHOT_ROUTES || '').split(',').filter(Boolean)) {
      await shared.mainWin.webContents.executeJavaScript(`location.hash = ${JSON.stringify('#/' + route)}`);
      await new Promise((r) => setTimeout(r, 1500));
      await capture('main-' + route.replace(/[^a-z0-9]+/gi, '-'));
    }
    app.quit();
  }, wait);
}

Object.assign(exports, { runSnapshot });
