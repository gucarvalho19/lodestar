'use strict';
/**
 * Tray icon (next to the clock) and interface language of the main process.
 */
const { app, Menu, nativeImage, Tray } = require('electron');
const { setLang, tr } = require('../app/lang.cjs');
const path = require('node:path');
const shared = require('../app/shared.cjs');
const { RENDERER_DIR } = require('../app/constants.cjs');
const mainWindow = require('./main-window.cjs');

let tray = null;

/** Interface language in the main process (tray and messages): config.ui.lang, or the Windows language on first launch. */
function applyLang() {
  const l = shared.config?.ui?.lang || (String(app.getLocale()).toLowerCase().startsWith('pt') ? 'pt-BR' : 'en');
  setLang(l);
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: tr('Abrir o Lodestar', 'Open Lodestar'), click: () => mainWindow.showMain() },
      { type: 'separator' },
      {
        label: tr('Sair', 'Quit'),
        click: () => {
          shared.quitting = true;
          app.quit();
        },
      },
    ]),
  );
}

function createTray() {
  const file = path.join(RENDERER_DIR, 'favicon.png');
  let img = nativeImage.createFromPath(file);
  if (!img.isEmpty()) img = img.resize({ width: 16, height: 16, quality: 'best' });
  tray = new Tray(img);
  tray.setToolTip('Lodestar');
  applyLang();
  tray.on('click', () => {
    if (shared.mainWin?.isVisible() && !shared.mainWin.isMinimized()) mainWindow.hideMain();
    else mainWindow.showMain();
  });
}

Object.assign(exports, { applyLang, createTray });
