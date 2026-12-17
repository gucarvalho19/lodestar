'use strict';
// Lodestar (fork of Guia do Exilado): Electron main process.
// Anti-cheat: reads only Client.txt and the foreground window; no memory reads, injection or screen capture.
// Keys and clipboard reads only come from ONE player action with PoE2 focused.
const { app, protocol, globalShortcut } = require('electron');
// First: every IPC channel registered after this only answers the app's own pages.
require('./app/ipc-guard.cjs').install();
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
const security = require('./app/security.cjs');
const tradeCheck = require('./trade/trade-check-window.cjs');
const { RENDERER_DIR } = require('./app/constants.cjs');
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

// Keep the blank lines between slots.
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

// --- slot: follow ---
const followWindow = require('./windowing/follow-window.cjs');
const noticeWindow = require('./windowing/notice-window.cjs');
const followIpc = require('./follow/follow-ipc.cjs');
const followPages = require('./follow/page-window.cjs');

// --- slot: live ---
const tradeLiveIpc = require('./trade/trade-live-ipc.cjs');

// --- slot: castles ---
const castlesIpc = require('./castles/castles-ipc.cjs');

// Test-only switches that loosen the focus and clipboard checks never apply to a release build.
if (app.isPackaged) {
  security.stripTestEnv(process.env);
  delete process.env.LODESTAR_COPILOT_MOCK; // simulated copilot backend, for UI development only
}

// Development/tests: separate data folder (does not touch the real settings).
if (process.env.GDE_USER_DATA) app.setPath('userData', process.env.GDE_USER_DATA);

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let updateTimer = null;
let envTimer = null;
let focusTimer = null;

// With the game maxing out the GPU, a large app window competing for it froze both.
try {
  const cfgFile = path.join(app.getPath('userData'), 'config.json');
  if (fs.existsSync(cfgFile) && JSON.parse(fs.readFileSync(cfgFile, 'utf8'))?.window?.disableGpu === true) app.disableHardwareAcceleration();
} catch {
  /* no config yet: keep using the graphics card */
}

// One process fewer (~55 MB).
app.commandLine.appendSwitch('enable-features', 'NetworkServiceInProcess2');

protocol.registerSchemesAsPrivileged([{ scheme: 'gde', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let stopCopilot;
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
  const { ipcMain, safeStorage, net } = require('electron');
  const mock = process.env.LODESTAR_COPILOT_MOCK === '1';
  let host, startupError;
  // Settings changed by the main process: stored and told to every window (an old copy in a window would undo it).
  const setAppConfig = (next) => {
    shared.config = next;
    shared.configStore.write(next);
    overlays.broadcastConfig();
  };
  if (!mock) {
    try {
      // The copilot has no build list of its own in the app: it uses the Upgrader's (docs/decisoes.md D13).
      const buildSource = require('./copilot/upgrader-source.cjs').createUpgraderBuildSource({
        getConfig: () => shared.config,
        setConfig: setAppConfig,
        isReady: () => !!shared.configStore,
        buildsDir: path.join(app.getPath('userData'), 'pob-builds'),
        importCode: (input, profileId) => shared.pobWorker.importCode(input, profileId),
        activeProfileId: () => require('./follow/follow-store.cjs').loadBuild(String(shared.config?.follow?.activeId || ''))?.pob?.profileId || '',
        followProfile: (profileId) => followIpc.followProfile(profileId),
        log: dlog,
      });
      host = require('./copilot/app-host.cjs').createCopilotHost({
        userDataDir: app.getPath('userData'), safeStorage, log: dlog,
        getAppConfig: () => shared.config, currencyExchange: cxIpc.currencyExchange,
        fetchImpl: (url, init) => net.fetch(url, init),
        buildSource,
        // Links only the app reads (a poe.ninja character, Mobalytics, PoE Vault): the readers of the Minha build tab.
        importer: require('./copilot/site-importer.cjs').createSiteImporter({ log: dlog }),
      });
      shared.copilotVoice = host.voice;
      require('./copilot/voice/index.cjs').registerVoiceIpc(ipcMain, host.voice, {
        isTrusted: (wc) => wc === shared.mainWin?.webContents,
        // The sidecar's python.exe is picked here, in the main process; the voice service checks it is Python 3.
        pickPython: async () => {
          const { dialog } = require('electron');
          const r = await dialog.showOpenDialog(shared.mainWin, {
            title: 'Python',
            properties: ['openFile', 'dontAddToRecent'],
            filters: [{ name: 'Python', extensions: ['exe'] }],
          });
          return r.canceled ? null : r.filePaths[0] || null;
        },
      });
      host.voice.ready.then(() => hotkeys.registerHotkeys());
      host.voice.onEvent((e) => { if (e.type === 'config') hotkeys.registerHotkeys(); });
    } catch (err) {
      startupError = String(err.message).split('\n')[0];
    }
  }
  stopCopilot = require('./copilot/copilot-ipc.cjs').registerCopilot({
    ipcMain, safeStorage, shared, host, startupError, mock,
    // The PoB2 folder saved in the Copilot also serves the Upgrader when the app has none (docs/decisoes.md D23).
    setAppConfig: (next) => { if (shared.configStore) setAppConfig(next); },
    dataDir: path.join(app.getPath('userData'), 'copilot'),
  });
  macroMenu.registerMacroIpc();
  regexMenu.registerRegexIpc();
  layoutWindow.registerLayoutIpc();
  widgets.registerWidgetIpc();
  hudWindow.registerHudIpc();
  obsMirror.registerObsIpc();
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

  // --- slot: follow ---
  followIpc.registerFollowIpc();
  followWindow.registerFollowWindowIpc();
  noticeWindow.registerNoticeIpc();

  // --- slot: live ---
  tradeLiveIpc.registerTradeLiveIpc();

  // --- slot: castles ---
  castlesIpc.registerCastlesIpc();
}

app.on('second-instance', () => mainWindow.showMain());

// No app window may leave the app's pages or open windows; the trade login window has its own rules.
const navRules = { packaged: app.isPackaged, rendererDir: RENDERER_DIR };
app.on('web-contents-created', (_e, wc) => {
  const guard = (ev, url) => {
    // These load outside sites, have no preload and keep their own navigation rules.
    if (tradeAuth.isLoginContents(wc) || tradeCheck.isCheckContents(wc) || followPages.isPageContents(wc)) return;
    if (security.isAllowedNavigation(url, navRules)) return;
    ev.preventDefault();
    dlog('navegação bloqueada', { url: String(url).slice(0, 80) });
  };
  wc.on('will-navigate', guard);
  wc.on('will-redirect', guard);
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
});

app.on('before-quit', () => {
  shared.quitting = true;
  void stopCopilot?.();
  void pobIpc.shutdownPobWorker();
});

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
  pobIpc.initPobWorker();
  shared.trade = new TradeClient(dlog);
  if (shared.config?.price?.enabled !== false) setTimeout(() => shared.trade.warmUp(shared.config?.price?.league || '', shared.config?.ui?.gameNames === 'pt').catch((err) => dlog('preço: aquecimento falhou', { msg: err.message })), 4000);
  hotkeys.registerHotkeys();
  // --- slot: castles ---
  castlesIpc.startCastles();

  shared.updater = new Updater((st) => overlays.send(shared.mainWin, 'update:status', st), dlog);
  const autoCheck = () => {
    if (shared.config?.updates?.autoCheck !== false) void shared.updater.check();
  };
  setTimeout(autoCheck, 8000);
  updateTimer = setInterval(autoCheck, 6 * 60 * 60 * 1000);
  shared.channel = new ChannelWatcher((st) => overlays.send(shared.mainWin, 'channel:status', st), dlog, () => true);
  shared.channel.start();
  obsMirror.startObs();
  clipboardWatch.startClipboardWatch();

  // Log reading starts when the UI calls `log:restart` (ready to receive events).
  envTimer = setInterval(safeTick('pollEnv', () => gameFocus.pollEnv()), 1000);
  focusTimer = setInterval(safeTick('syncHotkeys', () => gameFocus.syncHotkeys()), 250);
  // Instant foreground-change notice; the two timers above stay as a fallback.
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
  tradeLiveIpc.stopTradeLive();
  castlesIpc.stopCastles();
  logSession.stopWatcher();
  recMode?.stopRecControl();
});

app.on('window-all-closed', () => app.quit());
