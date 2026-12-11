'use strict';
const { BrowserWindow } = require('electron');
const { splashHtml } = require('./splash-page.cjs');

// The app may start hidden in the tray, so this screen may be the only sign it opened.
let splashWin = null;

let splashAt = 0;
let splashShown = false;
let splashFinishWanted = false;
const SPLASH_HOLD_MS = 600; // the still banner stays on screen at least this long before the name animation starts
const SPLASH_PLAY_MS = 2200; // duration of the name animation

function showSplash() {
  if (process.env.GDE_SNAPSHOT_DIR) return;
  try {
    splashWin = new BrowserWindow({
      width: 520, height: 330, frame: false, transparent: true, resizable: false, movable: false, skipTaskbar: true, alwaysOnTop: true,
      show: false, focusable: false, backgroundColor: '#00000000', center: true, hasShadow: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
    });
    splashWin.once('ready-to-show', () => {
      if (!splashWin || splashWin.isDestroyed()) return;
      splashWin.showInactive();
      splashShown = true;
      splashAt = Date.now();
      if (splashFinishWanted) finishSplash();
    });
    void splashWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(splashHtml()));
    setTimeout(closeSplash, 15000);
  } catch {
    splashWin = null;
  }
}

function finishSplash() {
  if (!splashWin || splashWin.isDestroyed()) return;
  if (!splashShown) {
    splashFinishWanted = true; // the UI loaded before the splash appeared: wait for it to appear
    return;
  }
  splashFinishWanted = false;
  const wait = Math.max(0, SPLASH_HOLD_MS - (Date.now() - splashAt));
  setTimeout(() => {
    if (!splashWin || splashWin.isDestroyed()) return;
    void splashWin.webContents.executeJavaScript("document.body.classList.add('go')").catch(() => undefined);
    setTimeout(() => {
      if (!splashWin || splashWin.isDestroyed()) return;
      void splashWin.webContents.executeJavaScript("document.body.classList.add('out')").catch(() => undefined);
      setTimeout(closeSplash, 340);
    }, SPLASH_PLAY_MS);
  }, wait);
}

function closeSplash() {
  if (splashWin && !splashWin.isDestroyed()) splashWin.destroy();
  splashWin = null;
}

Object.assign(exports, { finishSplash, showSplash });
