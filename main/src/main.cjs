'use strict';
/**
 * Lodestar — Electron main process (fork of Guia do Exilado).
 *
 * Anti-cheat stance (see docs/SEGURANCA.md and docs/POLITICAS_GGG.md):
 *  - Only reads the Client.txt the game writes to disk.
 *  - Checks which window is in the foreground (class/title). As a LAST resort to recognize the game, reads the window's
 *    executable name with PROCESS_QUERY_LIMITED_INFORMATION only (no memory reads or writes; see win32.cjs).
 *  - Never reads memory, never injects code, never captures the screen.
 *  - The clipboard is only read because of a player action in the game (copying an item), with PoE2 focused.
 *  - Keys sent to the game, always from ONE player action and only with PoE2 focused:
 *    omnikey and price check (one Ctrl+Alt+C), chat macros/hideout (one message), quick regex menu (Ctrl+F and Ctrl+V
 *    to paste the search into the field) and the forwarded ESC (a short tap = one ESC).
 *
 * This file only starts and stops the app. Each part lives in its own module (see docs/ARQUITETURA.md, "Onde mexer").
 */
const { app, protocol, globalShortcut } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { JsonStore } = require('./host-files/store.cjs');
const storeProblem = require('./host-files/store-problem.cjs');
const { foregroundInfo, watchForeground } = require('./app/win32.cjs');
const { TradeClient } = require('./trade/trade.cjs');
const { Updater } = require('./app/updater.cjs');
const { ChannelWatcher } = require('./app/channel.cjs');
const shared = require('./app/shared.cjs');
const { dlog } = require('./app/debug-log.cjs');
const appIpc = require('./app/ipc.cjs');
const snapshot = require('./app/snapshot.cjs');
const logSession = require('./host-files/log-session.cjs');
const obsMirror = require('./server/obs-mirror.cjs');
const clipboardWatch = require('./shortcuts/clipboard-watch.cjs');
const gameFocus = require('./shortcuts/game-focus.cjs');
const hotkeys = require('./shortcuts/hotkeys.cjs');
const pobIpc = require('./pob/pob-ipc.cjs');
const lootfilterIpc = require('./lootfilter/lootfilter-ipc.cjs');
const tradeIpc = require('./trade/trade-ipc.cjs');
const cxIpc = require('./economy/cx-ipc.cjs');
const tradeAuth = require('./trade/trade-auth.cjs');
const compareWindow = require('./windowing/compare-window.cjs');
const hudWindow = require('./windowing/hud-window.cjs');
const itemWindow = require('./windowing/item-window.cjs');
const macroMenu = require('./windowing/macro-menu.cjs');
const mainWindow = require('./windowing/main-window.cjs');
const overlays = require('./windowing/overlays.cjs');
const priceTipWindow = require('./windowing/price-tip.cjs');
const priceWindow = require('./windowing/price-window.cjs');
const regexMenu = require('./windowing/regex-menu.cjs');
const layoutWindow = require('./windowing/layout-window.cjs');
const splashWindow = require('./windowing/splash-window.cjs');
const trayMenu = require('./windowing/tray.cjs');
const widgets = require('./windowing/widgets.cjs');

// Phase 1 features: each one requires its own module in its slot (keep the blank lines between slots).
// --- slot: anoints ---
const anointsIpc = require('./anoints/anoints-ipc.cjs');

// --- slot: gems ---
const gemsWindow = require('./windowing/gems-window.cjs');

// --- slot: tree ---
const treeWindow = require('./windowing/tree-window.cjs');

// --- slot: stash ---
const stashWindow = require('./windowing/stash-window.cjs');

// --- slot: runes ---
const runesWindow = require('./windowing/runes-window.cjs');

// Recording mode (development only, docs/decisoes.md D9): not even loaded without LODESTAR_REC_CONTROL=1; it checks the rest.
const recMode = process.env.LODESTAR_REC_CONTROL === '1' ? require('./rec/rec-mode.cjs') : null;

// Development/tests: separate data folder (does not touch the real settings).
if (process.env.GDE_USER_DATA) app.setPath('userData', process.env.GDE_USER_DATA);

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let updateTimer = null;
let envTimer = null;
let focusTimer = null;

/*
 * Hardware acceleration can be turned off (Settings → Behavior): with the game maxing out the graphics card,
 * a large app window competing for the same GPU froze both. Must be decided before the app opens.
 */
try {
  const cfgFile = path.join(app.getPath('userData'), 'config.json');
  if (fs.existsSync(cfgFile) && JSON.parse(fs.readFileSync(cfgFile, 'utf8'))?.window?.disableGpu === true) app.disableHardwareAcceleration();
} catch {
  /* no config yet: keep using the graphics card */
}

/* Network service inside the main process: one process fewer (~55 MB). The app only makes a few light requests (price, version, live). */
app.commandLine.appendSwitch('enable-features', 'NetworkServiceInProcess2');

protocol.registerSchemesAsPrivileged([{ scheme: 'gde', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

/** Messages from the interface: each module answers its own. */
function registerIpc() {
  appIpc.registerAppIpc();
  logSession.registerLogIpc();
  itemWindow.registerItemIpc();
  compareWindow.registerCompareIpc();
  pobIpc.registerPobIpc();
  lootfilterIpc.registerLootfilterIpc();
  priceWindow.registerPriceIpc();
  priceTipWindow.registerPriceTipIpc();
  tradeIpc.registerTradeIpc();
  cxIpc.registerCxIpc();
  macroMenu.registerMacroIpc();
  regexMenu.registerRegexIpc();
  layoutWindow.registerLayoutIpc();
  widgets.registerWidgetIpc();
  hudWindow.registerHudIpc();
  obsMirror.registerObsIpc();
  // Phase 1 features: register IPC and omnikey item routes (clipboardWatch.registerItemRoute) in each slot.
  // --- slot: anoints ---
  anointsIpc.registerAnointsIpc();

  // --- slot: gems ---
  gemsWindow.registerGemsIpc();
  // Omnikey on a gem or an uncut gem: only taken with the feature on and a PoB2 build added (else the item popup opens).
  clipboardWatch.registerItemRoute('gem', gemsWindow.onGemCopied, gemsWindow.routeEnabled);
  clipboardWatch.registerItemRoute('uncutGem', gemsWindow.onUncutCopied, gemsWindow.routeEnabled);

  // --- slot: tree ---
  treeWindow.registerTreeIpc();

  // --- slot: stash ---
  stashWindow.registerStashIpc();

  // --- slot: runes ---
  runesWindow.registerRunesIpc();
}

app.on('second-instance', () => mainWindow.showMain());

// Defense in depth: no app window may navigate away from the app's own pages or open new windows
// (external links go through shell:openExternal; the main window sets its own open handler afterwards).
// The trade login window is the one exception: it shows the official site and has its own rules (trade-auth.cjs).
const APP_URL = /^(gde:\/\/|file:\/\/|data:|https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/)/i;
app.on('web-contents-created', (_e, wc) => {
  wc.on('will-navigate', (ev, url) => {
    if (!APP_URL.test(url) && !tradeAuth.isLoginContents(wc)) ev.preventDefault();
  });
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
});

app.on('before-quit', () => {
  shared.quitting = true;
  void pobIpc.shutdownPobWorker();
});

/** Errors thrown by a recurring timer are logged once per message instead of breaking every tick. */
const loggedTickErrors = new Set();
/** Messages that change on every tick (with a number in them) stop being logged after this many. */
const MAX_TICK_ERRORS = 50;
function safeTick(name, fn) {
  return () => {
    try {
      fn();
    } catch (err) {
      const msg = String(err?.message || err);
      if (loggedTickErrors.has(name + msg) || loggedTickErrors.size >= MAX_TICK_ERRORS) return;
      loggedTickErrors.add(name + msg);
      dlog('erro no timer', { timer: name, msg, at: String(err?.stack || '').split(/\r?\n/)[1]?.trim() || '' });
    }
  };
}

// Last net for errors outside any try: logged (Electron would otherwise show an error dialog over the game).
process.on('uncaughtException', (err) => dlog('erro não tratado', { msg: String(err?.message || err), at: String(err?.stack || '').split(/\r?\n/)[1]?.trim() || '' }));
process.on('unhandledRejection', (err) => dlog('promessa rejeitada sem tratamento', { msg: String(err?.message || err) }));

app.whenReady().then(() => {
  splashWindow.showSplash();
  const dataDir = app.getPath('userData');
  shared.configStore = new JsonStore(dataDir, 'config', storeProblem.report);
  shared.stateStore = new JsonStore(dataDir, 'state', storeProblem.report);
  widgets.loadWidgetPositions(dataDir);
  shared.config = shared.configStore.read() || {};
  trayMenu.applyLang();
  storeProblem.ready();
  dlog('inicio', { version: app.getVersion(), focus: foregroundInfo().available });

  logSession.createWatcher();

  registerIpc();
  overlays.registerOverlayProtocol();
  mainWindow.createMainWindow();
  trayMenu.createTray();
  hudWindow.createHudWindow();
  // Only creates the manager: the PoB2 engine process starts on the first comparison.
  pobIpc.initPobWorker();
  shared.trade = new TradeClient(dlog);
  // Warms the cache (site data and league) so the first check is fast.
  if (shared.config?.price?.enabled !== false) setTimeout(() => shared.trade.warmUp(shared.config?.price?.league || '', shared.config?.ui?.gameNames === 'pt').catch((err) => dlog('preço: aquecimento falhou', { msg: err.message })), 4000);
  hotkeys.registerHotkeys();

  // Updater: checks the latest GitHub Release on launch and every 6 hours.
  shared.updater = new Updater((st) => overlays.send(shared.mainWin, 'update:status', st), dlog);
  const autoCheck = () => {
    if (shared.config?.updates?.autoCheck !== false) void shared.updater.check();
  };
  setTimeout(autoCheck, 8000);
  updateTimer = setInterval(autoCheck, 6 * 60 * 60 * 1000);
  // Live badge in the footer (always visible): only reads a public JSON from GitHub.
  shared.channel = new ChannelWatcher((st) => overlays.send(shared.mainWin, 'channel:status', st), dlog, () => true);
  shared.channel.start();
  obsMirror.startObs();
  clipboardWatch.startClipboardWatch();

  // Log reading starts when the UI calls `log:restart` (ready to receive events).
  envTimer = setInterval(safeTick('pollEnv', () => gameFocus.pollEnv()), 1000);
  // Game focus is checked every 250 ms so hotkeys apply as soon as the game gains focus.
  focusTimer = setInterval(safeTick('syncHotkeys', () => gameFocus.syncHotkeys()), 250);
  // Like Exiled Exchange 2: Windows tells right away when the foreground window changes, so a key pressed just after the
  // game gets focus already works (the two timers above stay as a fallback).
  dlog('aviso de troca de janela', { ativo: watchForeground(safeTick('foreground', () => gameFocus.syncHotkeys())) });

  if (process.env.GDE_SNAPSHOT_DIR) snapshot.runSnapshot();
  recMode?.startRecControl().catch((err) => dlog('modo gravação: erro ao ligar', { msg: String(err?.message || err) }));
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (envTimer) clearInterval(envTimer);
  if (focusTimer) clearInterval(focusTimer);
  clipboardWatch.stopClipboardWatch();
  if (updateTimer) clearInterval(updateTimer);
  shared.channel?.stop();
  shared.obs?.stop();
  obsMirror.stopObsMirror();
  logSession.stopWatcher();
  recMode?.stopRecControl();
});

app.on('window-all-closed', () => app.quit());
