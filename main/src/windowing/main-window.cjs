'use strict';
/**
 * Main window: normal, over the game and hidden in the tray.
 */
const { BrowserWindow, app, shell } = require('electron');
const { foregroundInfo } = require('../app/win32.cjs');
const shared = require('../app/shared.cjs');
const { PRELOAD } = require('../app/constants.cjs');
const { appZoom } = require('./zoom.cjs');
const gameFocus = require('../shortcuts/game-focus.cjs');
const overlays = require('./overlays.cjs');
const splashWindow = require('./splash-window.cjs');

/** Shows the main window over the game (borderless fullscreen), like the Exile-UI menu. */
function showMainOverGame() {
  if (!shared.mainWin) return;
  gameFocus.rememberGame();
  shared.overGame = true;
  overGameAt = Date.now();
  shared.mainWin.setAlwaysOnTop(true, 'screen-saver');
  if (shared.mainWin.isMinimized()) shared.mainWin.restore();
  shared.mainWin.show();
  shared.mainWin.focus();
  shared.mainWin.moveTop();
}

/** Shows the main window normally (tray, second instance, "See route"). */
function showMain() {
  if (!shared.mainWin) return;
  gameFocus.rememberGame();
  if (shared.mainWin.isMinimized()) shared.mainWin.restore();
  shared.mainWin.show();
  shared.mainWin.focus();
}

/** Hides the main window (the app keeps running, with a tray icon). */
function hideMain() {
  if (!shared.mainWin || shared.mainWin.isDestroyed()) return;
  shared.overGame = false;
  shared.mainWin.setAlwaysOnTop(false);
  // Focus goes back first, while the Guide is still in front (Windows refuses it more often once the Guide is hidden).
  gameFocus.giveBackToGame();
  shared.mainWin.hide();
}

let overGameAt = 0;

function createMainWindow() {
  shared.mainWin = new BrowserWindow({
    width: 1320,
    height: 820,
    minWidth: 1200,
    minHeight: 680,
    show: false,
    backgroundColor: '#181613',
    title: 'Lodestar',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#c9a27a', height: 40 },
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false, // the timer runs in this window
    },
  });
  shared.mainWin.loadURL(overlays.rendererUrl('campanha'));
  // Old zoom stored in the profile (from when overlays were also file://): the main window stays at 100%.
  shared.mainWin.webContents.on('did-finish-load', () => {
    shared.mainWin?.webContents.setZoomFactor(appZoom());
    splashWindow.finishSplash();
  });
  shared.mainWin.once('ready-to-show', () => {
    // Starts hidden, tray icon only (Settings → Behavior); shows up when holding ESC in game.
    if (shared.config?.window?.startMinimized === true && !process.env.GDE_SNAPSHOT_DIR) return;
    shared.mainWin.show();
  });
  // ESC inside the Guide opened over the game: hide it and go back to the game.
  // Ignores the ESC still held since opening (and its auto-repeat).
  shared.mainWin.webContents.on('before-input-event', (ev, input) => {
    if (input.key !== 'Escape' || input.type !== 'keyDown' || !shared.overGame) return;
    if (shared.escHeld || input.isAutoRepeat || Date.now() - overGameAt < 400) return;
    ev.preventDefault();
    hideMain();
  });
  // Closing with X only hides: the app keeps running in the tray (quit from the icon menu).
  shared.mainWin.on('close', (ev) => {
    if (shared.quitting || process.env.GDE_SNAPSHOT_DIR) return;
    ev.preventDefault();
    hideMain();
  });
  shared.mainWin.on('minimize', () => gameFocus.giveBackToGame());
  shared.mainWin.on('blur', () => {
    if (!shared.overGame) return;
    // Right after opening (ESC still held) the game may pull focus back: do not hide, take it again.
    if (shared.escHeld || Date.now() - overGameAt < 800) {
      setTimeout(() => {
        if (shared.overGame && shared.mainWin && !shared.mainWin.isFocused()) shared.mainWin.focus();
      }, 30);
      return;
    }
    shared.overGame = false;
    shared.mainWin.setAlwaysOnTop(false);
    gameFocus.forgetGame();
    // Clicked on the game: the Guide goes away (still in the tray).
    setTimeout(() => {
      if (!shared.overGame && foregroundInfo().poeFocused) shared.mainWin?.hide();
    }, 50);
  });
  shared.mainWin.on('closed', () => {
    shared.mainWin = null;
    app.quit();
  });
  shared.mainWin.webContents.setWindowOpenHandler(({ url }) => {
    if (typeof url === 'string' && /^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

Object.assign(exports, { showMainOverGame, showMain, hideMain, createMainWindow });
