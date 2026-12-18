'use strict';
// The campaign HUD: a small window of its own over the game (never drawn inside it). Always on top, never takes the
// focus from the game, shown only while PoE2 is the window in front, dragged by its body and kept where it was left.
// It loads the same interface as the main window (ui/dist, route #/hud) with the same preload, navigation rules and IPC
// sender check (main/src/app/ipc-guard.cjs lets it use only its own channels).
const { BrowserWindow, screen } = require('electron');
const shared = require('../app/shared.cjs');
const { PRELOAD } = require('../app/constants.cjs');
const { dlog } = require('../app/debug-log.cjs');
const { rendererUrl } = require('../windowing/main-window.cjs');

// CSS px of the HUD card (ui/src/features/campaign/HudPage.tsx draws inside this).
const HUD_SIZE = { width: 380, height: 152 };
const MARGIN = 24;

function defaultPosition() {
  const { workArea } = screen.getPrimaryDisplay();
  return { x: Math.round(workArea.x + (workArea.width - HUD_SIZE.width) / 2), y: Math.round(workArea.y + workArea.height - HUD_SIZE.height - MARGIN) };
}

// A removed monitor or a smaller resolution pulls it back onto a screen.
function clampToScreen(pos) {
  const { workArea } = screen.getDisplayNearestPoint({ x: Math.round(pos.x + HUD_SIZE.width / 2), y: Math.round(pos.y) });
  return {
    x: Math.round(Math.max(workArea.x, Math.min(pos.x, workArea.x + workArea.width - HUD_SIZE.width))),
    y: Math.round(Math.max(workArea.y, Math.min(pos.y, workArea.y + workArea.height - HUD_SIZE.height))),
  };
}

/** onMoved({x, y}) saves the position the player left it at. */
function createHudController({ getSavedPos, onMoved }) {
  let win = null;
  let saveTimer = null;

  function ensure() {
    if (win && !win.isDestroyed()) return win;
    const saved = getSavedPos();
    const pos = saved ? clampToScreen(saved) : defaultPosition();
    win = new BrowserWindow({
      ...HUD_SIZE,
      ...pos,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      movable: true,
      // Clicking the HUD does not take the focus from the game.
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      backgroundColor: '#00000000',
      title: 'Lodestar HUD',
      webPreferences: {
        preload: PRELOAD,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        // Showing a window again with throttling off makes Chromium drop mouse clicks (seen in the Guia do Exilado).
        backgroundThrottling: true,
      },
    });
    shared.hudWin = win;
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true);
    void win.loadURL(rendererUrl('hud'));
    win.on('moved', () => {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        saveTimer = null;
        if (!win || win.isDestroyed()) return;
        const b = win.getBounds();
        onMoved({ x: b.x, y: b.y });
      }, 300);
    });
    // The size never changes (on scaled monitors a move can grow a window by a pixel).
    win.on('resize', () => {
      if (!win || win.isDestroyed()) return;
      const b = win.getBounds();
      if (b.width !== HUD_SIZE.width || b.height !== HUD_SIZE.height) win.setBounds({ x: b.x, y: b.y, ...HUD_SIZE });
    });
    win.on('closed', () => {
      if (shared.hudWin === win) shared.hudWin = null;
      win = null;
    });
    dlog('campanha: janela do HUD criada');
    return win;
  }

  function setVisible(visible) {
    if (visible) {
      const w = ensure();
      if (!w.isVisible()) w.showInactive();
    } else if (win && !win.isDestroyed() && win.isVisible()) win.hide();
  }

  function resetPosition() {
    const pos = defaultPosition();
    if (win && !win.isDestroyed()) win.setBounds({ ...pos, ...HUD_SIZE });
    onMoved(null);
  }

  function destroy() {
    if (saveTimer) clearTimeout(saveTimer);
    if (win && !win.isDestroyed()) win.destroy();
    win = null;
  }

  return {
    setVisible,
    resetPosition,
    destroy,
    isVisible: () => !!win && !win.isDestroyed() && win.isVisible(),
    bounds: () => (win && !win.isDestroyed() ? win.getBounds() : null),
  };
}

module.exports = { createHudController, HUD_SIZE };
