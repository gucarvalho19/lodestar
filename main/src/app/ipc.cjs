'use strict';
/**
 * General messages from the interface: settings, state, clipboard, exported files, links, live badge and updates.
 */
const path = require('node:path');
const { app, ipcMain, clipboard, shell } = require('electron');
const fs = require('node:fs');
const shared = require('./shared.cjs');
const { tr } = require('./lang.cjs');
const { applyZoom, hudSize, appZoom } = require('../windowing/zoom.cjs');
const logSession = require('../host-files/log-session.cjs');
const obsMirror = require('../server/obs-mirror.cjs');
const clipboardWatch = require('../shortcuts/clipboard-watch.cjs');
const gameFocus = require('../shortcuts/game-focus.cjs');
const hotkeys = require('../shortcuts/hotkeys.cjs');
const hudWindow = require('../windowing/hud-window.cjs');
const overlays = require('../windowing/overlays.cjs');
const trayMenu = require('../windowing/tray.cjs');
const widgets = require('../windowing/widgets.cjs');
const layoutWindow = require('../windowing/layout-window.cjs');
// --- slot: gems ---
const gemsWindow = require('../windowing/gems-window.cjs');

// --- slot: tree ---
const treeWindow = require('../windowing/tree-window.cjs');

// --- slot: stash ---
const stashWindow = require('../windowing/stash-window.cjs');

// --- slot: runes ---
const runesWindow = require('../windowing/runes-window.cjs');

// --- slot: anoints ---
const anointsIpc = require('../anoints/anoints-ipc.cjs');

function exportsDir() {
  return path.join(app.getPath('documents'), 'Lodestar');
}

function registerAppIpc() {
  ipcMain.handle('config:get', () => shared.config);
  ipcMain.handle('config:set', (e, next) => {
    const prev = shared.config;
    // Only accepts a plain object (a null or a string coming from a UI bug must not wipe the settings).
    if (!next || typeof next !== 'object' || Array.isArray(next)) return false;
    // The HUD position is saved here (when the drag ends) and the UI does not receive this change: without this, the next setting changed
    // in the UI restored the old position and the HUD jumped back on the next launch.
    if (prev?.hud?.pos && next.hud && typeof next.hud === 'object') {
      next.hud = { ...next.hud, pos: prev.hud.pos, posH: prev.hud.posH, posV: prev.hud.posV };
    }
    // Same for the zone layouts: only the main process moves and pins them (drag, thumbtack and Restore); a copy of the
    // config the UI took before the drag ended must not put the old place back.
    if (next.layouts && typeof next.layouts === 'object') next.layouts = { ...next.layouts, pos: prev?.layouts?.pos ?? null, pinned: prev?.layouts?.pinned === true };
    // Phase 1 overlays moved only by the main process keep their saved place the same way (one line per slot).
    // --- slot: gems ---
    if (next.gems && typeof next.gems === 'object') next.gems = { ...next.gems, pos: prev?.gems?.pos ?? null, pinned: prev?.gems?.pinned === true };

    // --- slot: tree ---
    if (next.tree && typeof next.tree === 'object') next.tree = { ...next.tree, pos: prev?.tree?.pos ?? null, scale: prev?.tree?.scale ?? 1, pinned: prev?.tree?.pinned === true };

    // --- slot: stash ---

    // --- slot: runes ---
    if (next.runes && typeof next.runes === 'object') next.runes = { ...next.runes, pos: prev?.runes?.pos ?? null, pinned: prev?.runes?.pinned === true };

    // --- slot: anoints ---
    // The omnikey saves the emotion count here; a save the UI built just before that count arrived keeps the new one.
    // A stock the player changed on purpose differs from that old copy and is kept as sent.
    if (next.anoints && typeof next.anoints === 'object' && anointsIpc.staleStock(next.anoints.stock)) {
      next.anoints = { ...next.anoints, stock: prev?.anoints?.stock ?? {} };
    }

    shared.config = next;
    // A failed write is reported to the player by the store; the app keeps working with the new settings.
    shared.configStore.write(shared.config);
    if (prev?.ui?.lang !== shared.config?.ui?.lang) trayMenu.applyLang();
    if (prev?.log?.file !== shared.config?.log?.file || prev?.log?.character !== shared.config?.log?.character) logSession.startWatcher();
    // Turning a feature with a key on or off registers the keys again.
    const switched = ['price', 'pob', 'layouts', 'gems', 'tree', 'stash', 'runes'].some((k) => prev?.[k]?.enabled !== shared.config?.[k]?.enabled);
    if (switched || JSON.stringify(prev?.hotkeys) !== JSON.stringify(shared.config?.hotkeys) || prev?.itemInfo?.omnikey !== shared.config?.itemInfo?.omnikey) hotkeys.registerHotkeys();
    clipboardWatch.startClipboardWatch();
    const layoutChanged = (prev?.hud?.layout || 'panel') !== (shared.config?.hud?.layout || 'panel');
    if (layoutChanged || prev?.hud?.scale !== shared.config?.hud?.scale || JSON.stringify(prev?.hud?.sizes) !== JSON.stringify(shared.config?.hud?.sizes)) {
      for (const w of overlays.overlayWindows()) applyZoom(w);
      widgets.resizeWidgets();
      layoutWindow.resizeLayoutWindow();
      // Phase 1 overlays with their own size (hud.sizes.<kind>) resize here, one line per slot.
      // --- slot: gems ---
      gemsWindow.resizeGemsWindow();

      // --- slot: tree ---
      treeWindow.resizeTreeWindow();

      // --- slot: stash ---
      stashWindow.resizeStashWindow();

      // --- slot: runes ---
      runesWindow.resizeRunesWindow();

      if (shared.hudWin) {
        const b = shared.hudWin.getBounds();
        const size = hudSize();
        // A new layout keeps the HUD centered where it was (the bar is much wider than the panel); the bottom edge stays put.
        // Any new size is kept inside the screen (a bigger bar or size up to 200% would run off the right edge).
        const x = hudWindow.clampHudX(layoutChanged ? b.x + Math.round((b.width - size.width) / 2) : b.x, size.width, b);
        shared.hudWin.setBounds({ x, y: b.y + b.height - size.height, ...size });
        hudWindow.saveHudPosition();
      }
    }
    obsMirror.syncObsServer(prev);
    if (prev?.ui?.appScale !== shared.config?.ui?.appScale && shared.mainWin && !shared.mainWin.isDestroyed()) shared.mainWin.webContents.setZoomFactor(appZoom());
    hudWindow.applyHudLock();
    shared.lastEnvKey = '';
    gameFocus.pollEnv();
    overlays.broadcastConfig(e.sender);
    return true;
  });
  ipcMain.handle('state:get', () => shared.stateStore.read());
  ipcMain.handle('state:set', (_e, data) => {
    return shared.stateStore.write(data);
  });
  ipcMain.handle('clipboard:write', async (_e, text) => {
    await clipboard.writeText(String(text ?? ''));
    return true;
  });
  ipcMain.handle('csv:save', (_e, { fileName, content }) => {
    const dir = exportsDir();
    fs.mkdirSync(dir, { recursive: true });
    let safe = String(fileName || 'campanhas-poe2.csv').replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '');
    if (!safe || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(safe)) safe = 'campanhas-poe2.csv';
    const file = path.join(dir, safe);
    if (path.dirname(file) !== dir) throw new Error(tr('Nome de arquivo inválido', 'Invalid file name'));
    fs.writeFileSync(file, '\ufeff' + String(content ?? ''), 'utf8'); // BOM so Excel opens it as UTF-8
    return file;
  });
  ipcMain.handle('shell:openExports', () => {
    fs.mkdirSync(exportsDir(), { recursive: true });
    return shell.openPath(exportsDir());
  });
  ipcMain.handle('shell:openExternal', (_e, url) => {
    if (typeof url === 'string' && /^https:\/\//.test(url)) shell.openExternal(url);
    return true;
  });
  ipcMain.handle('channel:get', () => shared.channel?.status ?? null);
  ipcMain.handle('channel:refresh', () => shared.channel?.check());
  ipcMain.handle('update:get', () => shared.updater?.status ?? null);
  ipcMain.handle('update:check', () => shared.updater?.check());
  ipcMain.handle('update:install', () => shared.updater?.install());
}

Object.assign(exports, { registerAppIpc });
