'use strict';
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { BrowserWindow, app, shell } = require('electron');
const shared = require('../app/shared.cjs');
const { dlog } = require('../app/debug-log.cjs');
const { PRELOAD, RENDERER_DIR, DEV_URL } = require('../app/constants.cjs');
const { safeExternalUrl } = require('../app/external-url.cjs');
const splashWindow = require('./splash-window.cjs');

/** First screen: the Build Lab. */
const START_ROUTE = 'copilot';

function rendererUrl(hash) {
  if (DEV_URL) return `${DEV_URL}/#/${hash}`;
  const file = path.join(RENDERER_DIR, 'index.html');
  // Encoded: a folder named with # or % (e.g. "C#") would otherwise cut the path.
  return `${pathToFileURL(file).href}#/${hash}`;
}

function send(channel, payload) {
  const win = shared.mainWin;
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

/** Interface scale chosen in Settings (page zoom of the window). */
function appZoom() {
  return Math.max(0.8, Math.min(1.6, Number(shared.config?.ui?.appScale) || 1));
}

// Height of the app's top bar in CSS px (--topbar-h in ui/src/index.css); the window buttons match it at any interface scale.
const TOPBAR_PX = 52;
const titleBarHeight = () => Math.round(TOPBAR_PX * appZoom());

function applyScale() {
  const win = shared.mainWin;
  if (!win || win.isDestroyed()) return;
  win.webContents.setZoomFactor(appZoom());
  try {
    win.setTitleBarOverlay({ height: titleBarHeight() });
  } catch (err) {
    dlog('janela: botões da barra não ajustaram', { msg: String(err?.message || err).slice(0, 120) });
  }
}

function showMain() {
  const win = shared.mainWin;
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createMainWindow() {
  shared.mainWin = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1100,
    minHeight: 680,
    show: false,
    // The dark background of the interface, shown until the page paints.
    backgroundColor: '#0f1216',
    title: 'Lodestar',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#8b93a1', height: titleBarHeight() },
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  void shared.mainWin.loadURL(rendererUrl(START_ROUTE));
  shared.mainWin.webContents.on('did-finish-load', () => {
    applyScale();
    splashWindow.finishSplash();
  });
  shared.mainWin.once('ready-to-show', () => shared.mainWin?.show());
  shared.mainWin.on('closed', () => {
    shared.mainWin = null;
    app.quit();
  });
  shared.mainWin.webContents.setWindowOpenHandler(({ url }) => {
    const href = safeExternalUrl(url);
    if (href) void shell.openExternal(href).catch(() => {});
    return { action: 'deny' };
  });
}

Object.assign(exports, { showMain, createMainWindow, applyScale, send, rendererUrl });
