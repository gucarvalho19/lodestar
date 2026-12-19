'use strict';
// Campaign tracker in the main process (docs/decisoes.md D33): finds and reads the Client.txt, watches whether PoE2 is
// in front, owns the HUD window and <userData>/campaign.json. The route engine and the timer run in the main window
// (ui/src/features/campaign/), which gets only the parsed events (log-reader.cjs) and publishes what the HUD shows.
// Nothing here goes to the Build Lab agent, its tools or any service; the debug log gets states, never log lines.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ipcMain, dialog, powerMonitor } = require('electron');
const shared = require('../app/shared.cjs');
const { tr } = require('../app/lang.cjs');
const { JsonStore } = require('../host-files/store.cjs');
const { LogWatcher } = require('./log-reader.cjs');
const { findClientLogs, gameFolders } = require('./poe-paths.cjs');
const gameWindow = require('./game-window.cjs');
const { createHudController } = require('./hud-window.cjs');
const { normalizeSettings, applyPatch, sanitizeProgress, sanitizeSnapshot, sanitizeHudCommand, validPos } = require('./settings.cjs');

const DATA_DIR = path.join(__dirname, '..', '..', '..', 'content', 'campaign');
const DATA_FILES = { areas: 'areas.json', guide: 'guide.json', guideEn: 'guide.en.json', bonuses: 'bonuses.json', bonusesEn: 'bonuses.en.json' };
const ENV_POLL_MS = 500;
const RUNNING_CHECK_MS = 3000;
// Between windows Windows briefly reports "none" (or the Steam overlay): the focus only counts as lost after this.
const FOCUS_GRACE_MS = 700;
// No keyboard or mouse input for this long pauses the timer (same as the Guia do Exilado).
const AFK_SECONDS = 10;
const AUTO_DETECT_MS = 15000;

function send(win, channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function registerCampaign({ dataDir, log = () => {} }) {
  const store = new JsonStore(dataDir, 'campaign');
  const saved = store.read() || {};
  const file = {
    version: 1,
    // Key for the opaque character ids (log-reader.cjs). Never leaves this computer.
    salt: typeof saved.salt === 'string' && saved.salt.length >= 16 ? saved.salt : crypto.randomBytes(16).toString('hex'),
    settings: normalizeSettings(saved.settings),
    progress: sanitizeProgress(saved.progress),
  };
  const persist = () => store.write(file);
  if (!saved.salt) persist();

  const logState = { state: 'off', file: null, manual: false, error: null };
  const env = { detection: gameWindow.detection(), focused: false, running: null, afk: false };
  let lastLogged = '';

  const status = () => ({
    settings: file.settings,
    log: { ...logState },
    env: { ...env },
    hud: { visible: hud.isVisible() },
  });
  const push = () => send(shared.mainWin, 'campaign:changed', status());
  const note = (msg, data) => {
    const key = msg + JSON.stringify(data || {});
    if (key === lastLogged) return;
    lastLogged = key;
    log('campanha: ' + msg, data || {});
  };

  // --- HUD -----------------------------------------------------------------------------------------
  const hud = createHudController({
    getSavedPos: () => file.settings.hud.pos,
    onMoved: (pos) => {
      file.settings.hud.pos = validPos(pos);
      persist();
    },
  });
  function syncHud() {
    const want = file.settings.tracking && file.settings.hud.enabled && env.focused;
    if (want !== hud.isVisible()) {
      hud.setVisible(want);
      push();
    }
  }

  // --- Client.txt ----------------------------------------------------------------------------------
  const watcher = new LogWatcher(
    (ev) => {
      if (ev.type === 'status') {
        logState.state = ev.ok ? 'reading' : ev.error === 'not-found' ? 'not-found' : 'error';
        logState.error = ev.ok ? null : ev.error || null;
        note('leitura do log', { estado: logState.state, erro: logState.error || '' });
        push();
        return;
      }
      send(shared.mainWin, 'campaign:log-event', ev);
    },
    { salt: file.salt },
  );
  let startRun = 0;
  let autoTimer = null;
  let detecting = false;

  // The open game's folder comes first: it covers installs outside the usual places.
  async function candidates() {
    const running = gameWindow.runningGameFolder();
    return findClientLogs([...new Set([...(running ? [running] : []), ...(await gameFolders())])]);
  }

  async function exists(p) {
    return fs.promises.access(p).then(
      () => true,
      () => false,
    );
  }

  function watch(target) {
    logState.file = target;
    watcher.start(target);
  }

  async function autoDetect() {
    if (detecting || file.settings.log.file || !file.settings.tracking) return;
    detecting = true;
    const run = startRun;
    try {
      const found = await candidates();
      if (run === startRun && found.length && found[0].file !== watcher.file) {
        note('log encontrado automaticamente');
        watch(found[0].file);
        push();
      }
    } catch (err) {
      note('busca do log falhou', { erro: String(err?.code || 'erro') });
    } finally {
      detecting = false;
    }
  }

  async function startTracking() {
    const run = ++startRun;
    if (autoTimer) clearInterval(autoTimer);
    autoTimer = null;
    if (!file.settings.tracking) {
      watcher.stop();
      Object.assign(logState, { state: 'off', file: null, manual: false, error: null });
      note('leitura do log desligada');
      push();
      return status();
    }
    const manual = file.settings.log.file;
    Object.assign(logState, { state: 'searching', manual: !!manual, error: null });
    push();
    let target = null;
    try {
      if (manual) target = (await exists(manual)) ? manual : null;
      else target = (await candidates())[0]?.file ?? null;
    } catch (err) {
      note('busca do log falhou', { erro: String(err?.code || 'erro') });
    }
    // A newer start (settings changed meanwhile) owns the watcher and the timer.
    if (run !== startRun) return status();
    logState.file = target ?? manual ?? null;
    watcher.start(target);
    // Automatic mode: keeps looking (game installed later, another install's log becomes the most recent one).
    if (!manual) autoTimer = setInterval(() => void autoDetect(), AUTO_DETECT_MS);
    return status();
  }

  function stopTracking() {
    startRun++;
    if (autoTimer) clearInterval(autoTimer);
    autoTimer = null;
    watcher.stop();
  }

  // --- is the game in front? -----------------------------------------------------------------------
  let envTimer = null;
  let lastRunningCheck = 0;
  let lostSince = 0;
  function pollEnv() {
    const now = Date.now();
    const next = { ...env, detection: gameWindow.detection() };
    const focusedNow = gameWindow.gameFocused();
    if (focusedNow) lostSince = 0;
    else if (env.focused && !lostSince) lostSince = now;
    next.focused = focusedNow || (env.focused && now - lostSince < FOCUS_GRACE_MS);
    if (focusedNow) {
      next.running = true;
      lastRunningCheck = now;
    } else if (now - lastRunningCheck >= RUNNING_CHECK_MS || env.detection !== next.detection) {
      lastRunningCheck = now;
      next.running = gameWindow.gameRunning();
    }
    let idle = 0;
    try {
      idle = powerMonitor.getSystemIdleTime();
    } catch {
      idle = 0;
    }
    next.afk = idle >= AFK_SECONDS;
    const changed = next.focused !== env.focused || next.running !== env.running || next.afk !== env.afk || next.detection !== env.detection;
    if (!changed) return;
    if (next.running !== env.running) note('jogo aberto', { aberto: next.running, deteccao: next.detection });
    Object.assign(env, next);
    syncHud();
    push();
  }
  function startEnv() {
    if (envTimer) return;
    pollEnv();
    envTimer = setInterval(pollEnv, ENV_POLL_MS);
  }
  function stopEnv() {
    if (envTimer) clearInterval(envTimer);
    envTimer = null;
    Object.assign(env, { focused: false, afk: false });
    syncHud();
  }
  function applyTracking() {
    if (file.settings.tracking) startEnv();
    else stopEnv();
  }

  // --- data ----------------------------------------------------------------------------------------
  let dataCache = null;
  function readData() {
    if (dataCache) return dataCache;
    const out = {};
    for (const [key, name] of Object.entries(DATA_FILES)) out[key] = JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8'));
    dataCache = out;
    return out;
  }

  // --- IPC -----------------------------------------------------------------------------------------
  ipcMain.handle('campaign:status', () => status());
  // The main window calls this when its tracker starts: the history read is sent again (initial events).
  ipcMain.handle('campaign:start', () => startTracking());
  ipcMain.handle('campaign:data', () => {
    try {
      return { ok: true, data: readData() };
    } catch (err) {
      return { ok: false, error: String(err?.code || err?.message || err).split('\n')[0] };
    }
  });
  ipcMain.handle('campaign:candidates', async () => {
    try {
      return (await candidates()).map((c) => ({ file: c.file, mtime: c.mtime }));
    } catch {
      return [];
    }
  });
  ipcMain.handle('campaign:set-settings', async (_e, patch) => {
    const next = applyPatch(file.settings, patch);
    if (!next) return null;
    const prev = file.settings;
    file.settings = next;
    persist();
    if (prev.tracking !== next.tracking || prev.log.file !== next.log.file) {
      applyTracking();
      await startTracking();
    }
    syncHud();
    push();
    return status();
  });
  ipcMain.handle('campaign:pick-log', async () => {
    const res = await dialog.showOpenDialog(shared.mainWin, {
      title: tr('Selecione o Client.txt do Path of Exile 2', 'Select the Path of Exile 2 Client.txt'),
      filters: [{ name: tr('Log do PoE2', 'PoE2 log'), extensions: ['txt'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const next = applyPatch(file.settings, { log: { file: res.filePaths[0] } });
    if (!next) return null;
    file.settings = next;
    persist();
    await startTracking();
    return status();
  });
  ipcMain.handle('campaign:load-progress', () => file.progress);
  ipcMain.handle('campaign:save-progress', (_e, progress) => {
    const clean = sanitizeProgress(progress);
    if (!clean) return false;
    file.progress = clean;
    return persist();
  });
  ipcMain.handle('campaign:hud-reset-position', () => {
    hud.resetPosition();
    return true;
  });
  ipcMain.on('campaign:hud-state', (_e, snapshot) => {
    const clean = sanitizeSnapshot(snapshot);
    if (clean) send(shared.hudWin, 'campaign:hud-snapshot', clean);
  });
  ipcMain.on('campaign:hud-ready', () => send(shared.mainWin, 'campaign:hud-request', null));
  ipcMain.on('campaign:hud-command', (_e, raw) => {
    const cmd = sanitizeHudCommand(raw);
    if (!cmd) return;
    if (cmd.type === 'hide') {
      file.settings = { ...file.settings, hud: { ...file.settings.hud, enabled: false } };
      persist();
      note('HUD escondido pelo botão');
      syncHud();
      push();
      return;
    }
    send(shared.mainWin, 'campaign:hud-action', cmd);
  });

  return {
    /** After the main window exists. */
    start() {
      applyTracking();
      void startTracking();
    },
    stop() {
      stopTracking();
      if (envTimer) clearInterval(envTimer);
      envTimer = null;
      hud.destroy();
    },
  };
}

module.exports = { registerCampaign };
