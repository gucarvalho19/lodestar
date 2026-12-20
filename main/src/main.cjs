'use strict';
// Lodestar Build Lab (fork of Guia do Exilado): Electron main process.
// Independent of the game client: no hotkeys, no clipboard, nothing sent to the game. The one exception is the campaign
// tracker (D33): it reads the zone and level lines of the game's Client.txt and shows a HUD window over the game.
const { app, ipcMain, safeStorage, net } = require('electron');
// First: every IPC channel registered after this only answers the app's own pages.
require('./app/ipc-guard.cjs').install();
const path = require('node:path');
const fs = require('node:fs');
const { JsonStore } = require('./host-files/store.cjs');
const storeProblem = require('./host-files/store-problem.cjs');
const { Updater } = require('./app/updater.cjs');
const shared = require('./app/shared.cjs');
const { dlog } = require('./app/debug-log.cjs');
const { setLang } = require('./app/lang.cjs');
const security = require('./app/security.cjs');
const { RENDERER_DIR } = require('./app/constants.cjs');
const appIpc = require('./app/ipc.cjs');
const snapshot = require('./app/snapshot.cjs');
const mainWindow = require('./windowing/main-window.cjs');
const splashWindow = require('./windowing/splash-window.cjs');
// Build links read inside the site's own page (poe.ninja character, Mobalytics, PoE Vault): copilot/site-importer.cjs.
const importPages = require('./follow/page-window.cjs');

// Test-only switches never apply to a release build.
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

try {
  const cfgFile = path.join(app.getPath('userData'), 'config.json');
  if (fs.existsSync(cfgFile) && JSON.parse(fs.readFileSync(cfgFile, 'utf8'))?.window?.disableGpu === true) app.disableHardwareAcceleration();
} catch {
  /* no config yet: keep using the graphics card */
}

// One process fewer (~55 MB).
app.commandLine.appendSwitch('enable-features', 'NetworkServiceInProcess2');

let stopCopilot;
let campaign;
let managedPob;
function registerIpc() {
  appIpc.registerAppIpc();
  campaign = require('./campaign/campaign-host.cjs').registerCampaign({ dataDir: app.getPath('userData'), log: dlog });
  const mock = process.env.LODESTAR_COPILOT_MOCK === '1';
  // The PoB2 copy the app downloads and keeps (D36); only used when the player picks it as the origin.
  managedPob = require('./app/pob-managed-host.cjs').createManagedPob({ mock });
  let host, startupError;
  if (!mock) {
    try {
      // The Build Lab keeps its own builds (<userData>/copilot/builds); the PoB2 folder is the managed copy when the
      // player chose it, else the one saved on its screen, then LODESTAR_POB_PATH, then automatic discovery.
      host = require('./copilot/app-host.cjs').createCopilotHost({
        userDataDir: app.getPath('userData'),
        safeStorage,
        log: dlog,
        fetchImpl: (url, init) => net.fetch(url, init),
        importer: require('./copilot/site-importer.cjs').createSiteImporter({ log: dlog }),
        copilotOptions: { pobPath: () => managedPob.pobPath(host?.config.get().pobPath) },
      });
    } catch (err) {
      startupError = String(err.message).split('\n')[0];
    }
  }
  stopCopilot = require('./copilot/copilot-ipc.cjs').registerCopilot({
    ipcMain,
    safeStorage,
    shared,
    host,
    startupError,
    mock,
    backgroundChecks: true,
    managedPob,
    dataDir: path.join(app.getPath('userData'), 'copilot'),
  });
  managedPob.attach({ host, busy: stopCopilot.busy });
  require('./pob/pob-managed-ipc.cjs').registerPobManaged({ ipcMain, shared, manager: managedPob.manager, pickFolder: managedPob.pickFolder });
}

app.on('second-instance', () => mainWindow.showMain());

// No app window may leave the app's pages or open windows; the build import page has its own rules.
const navRules = { packaged: app.isPackaged, rendererDir: RENDERER_DIR };
app.on('web-contents-created', (_e, wc) => {
  const guard = (ev, url) => {
    // Loads an outside build site, has no preload and keeps its own navigation rules.
    if (importPages.isPageContents(wc)) return;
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
  campaign?.stop();
  void managedPob?.manager.dispose();
  void stopCopilot?.();
});

// Last net for errors outside any try: logged instead of Electron's error dialog.
process.on('uncaughtException', (err) => dlog('erro não tratado', { msg: String(err?.message || err), at: String(err?.stack || '').split(/\r?\n/)[1]?.trim() || '' }));
process.on('unhandledRejection', (err) => dlog('promessa rejeitada sem tratamento', { msg: String(err?.message || err) }));

app.whenReady().then(() => {
  splashWindow.showSplash();
  const dataDir = app.getPath('userData');
  shared.configStore = new JsonStore(dataDir, 'config', storeProblem.report);
  shared.stateStore = new JsonStore(dataDir, 'state', storeProblem.report);
  shared.config = shared.configStore.read() || {};
  setLang(shared.config?.ui?.lang);
  storeProblem.ready();
  dlog('inicio', { version: app.getVersion() });

  registerIpc();
  mainWindow.createMainWindow();
  campaign.start();
  managedPob.manager.start();

  shared.updater = new Updater((st) => mainWindow.send('update:status', st), dlog);
  const autoCheck = () => {
    if (shared.config?.updates?.autoCheck !== false) void shared.updater.check();
  };
  setTimeout(autoCheck, 8000);
  updateTimer = setInterval(autoCheck, 6 * 60 * 60 * 1000);

  if (process.env.GDE_SNAPSHOT_DIR) snapshot.runSnapshot();
});

app.on('will-quit', () => {
  if (updateTimer) clearInterval(updateTimer);
});

app.on('window-all-closed', () => app.quit());
