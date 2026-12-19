'use strict';
const path = require('node:path');
const { app, ipcMain, clipboard, shell, dialog } = require('electron');
const fs = require('node:fs');
const shared = require('./shared.cjs');
const { sanitizeConfig } = require('./security.cjs');
const { tr, setLang } = require('./lang.cjs');
const { safeExternalUrl } = require('./external-url.cjs');
const mainWindow = require('../windowing/main-window.cjs');

function exportsDir() {
  return path.join(app.getPath('documents'), 'Lodestar');
}

function registerAppIpc() {
  ipcMain.handle('config:get', () => shared.config);
  ipcMain.handle('config:set', (_e, raw) => {
    const prev = shared.config;
    const next = sanitizeConfig(raw);
    if (!next) return false;
    shared.config = next;
    shared.configStore.write(shared.config);
    if (prev?.ui?.lang !== next?.ui?.lang) setLang(next?.ui?.lang);
    if (prev?.ui?.appScale !== next?.ui?.appScale) mainWindow.applyScale();
    return true;
  });
  ipcMain.handle('state:get', () => shared.stateStore.read());
  ipcMain.handle('state:set', (_e, data) => shared.stateStore.write(data));
  ipcMain.handle('clipboard:write', async (_e, text) => {
    await clipboard.writeText(String(text ?? ''));
    return true;
  });
  // Exports of the Build Lab (PoB2 code, planner file) go to Documents\Lodestar, never anywhere the page names.
  ipcMain.handle('export:save', (_e, { fileName, content }) => {
    const dir = exportsDir();
    fs.mkdirSync(dir, { recursive: true });
    let safe = String(fileName || 'lodestar.json').replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '');
    if (!/\.(csv|json|txt|xml)$/i.test(safe) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(safe)) safe = 'lodestar.json';
    const file = path.join(dir, safe);
    if (path.dirname(file) !== dir) throw new Error(tr('Nome de arquivo inválido', 'Invalid file name'));
    fs.writeFileSync(file, String(content ?? ''), 'utf8');
    return file;
  });
  ipcMain.handle('shell:openExports', () => {
    fs.mkdirSync(exportsDir(), { recursive: true });
    return shell.openPath(exportsDir());
  });
  // Only https: links leave the app (http: and other schemes are refused), without credentials in the URL.
  ipcMain.handle('shell:openExternal', (_event, url) => {
    const href = safeExternalUrl(url);
    if (!href) return false;
    void shell.openExternal(href).catch(() => {});
    return true;
  });
  // The PoB2 folder of the Build Lab: only checked here (files on disk); the engine loads it when a tool needs it.
  ipcMain.handle('pob:validate', (_e, pobPath) => {
    try {
      const { validatePobPath, detectPobIdentity } = require('../pob/pob-discovery.cjs');
      const { pobVersionInfo } = require('../pob/pob-versions.cjs');
      const res = validatePobPath(String(pobPath || '').slice(0, 1024));
      if (!res.valid) return { ok: true, data: { valid: false, code: res.code, message: res.message, details: res.details ?? null } };
      const ident = detectPobIdentity(res.path);
      const version = res.version || ident.version;
      return { ok: true, data: { valid: true, path: res.path, version, layout: res.layout || ident.layout, status: ident.status, ...pobVersionInfo(version) } };
    } catch (err) {
      return { ok: false, error: String(err?.message || err).split('\n')[0] };
    }
  });
  ipcMain.handle('pob:pick-folder', async () => {
    const res = await dialog.showOpenDialog(shared.mainWin, {
      title: tr('Selecione a pasta do Path of Building (PoE2)', 'Select the Path of Building (PoE2) folder'),
      properties: ['openDirectory'],
    });
    return res.canceled ? null : res.filePaths[0];
  });
  ipcMain.handle('update:get', () => shared.updater?.status ?? null);
  ipcMain.handle('update:check', () => shared.updater?.check());
  ipcMain.handle('update:install', () => shared.updater?.install());
}

Object.assign(exports, { registerAppIpc });
