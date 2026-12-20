'use strict';
/**
 * The managed PoB2 copy for the settings screen (window.exilado.pobManaged; contract in ipc/pob-managed.ts).
 *
 * The page never names a folder or an address: it asks for "download", "go back", "another folder" (picked in the
 * system dialog, here), and the manager (pob-managed.cjs) does the rest with its fixed origin. Only the main window
 * is answered. Every change of state goes to the page as 'pob-managed:changed'.
 */
function registerPobManaged({ ipcMain, shared, manager, pickFolder }) {
  const fromMainWindow = (e) => !!e.sender && e.sender === shared.mainWin?.webContents && e.senderFrame === e.sender.mainFrame;
  const guard = (fn) => async (e, ...args) => {
    if (!fromMainWindow(e)) throw new Error('Invalid request');
    try {
      const out = await fn(...args);
      return { ok: true, status: out ?? manager.status() };
    } catch (err) {
      // What the player can cause (a calculation running, no previous version, a folder the app cannot write in).
      if (err?.name !== 'PobManagedError') throw err;
      return { ok: false, code: err.code, error: err.message, status: manager.status() };
    }
  };

  const stop = manager.onChange((status) => {
    const webContents = shared.mainWin?.webContents;
    if (webContents && !webContents.isDestroyed()) webContents.send('pob-managed:changed', status);
  });

  ipcMain.handle('pob-managed:status', guard(() => manager.status()));
  // The newest published version: one GET of the manifest, on the player's click (the automatic check is the manager's).
  ipcMain.handle('pob-managed:check', guard(() => manager.checkLatest({ force: true })));
  ipcMain.handle(
    'pob-managed:set',
    guard((patch) => {
      const p = patch && Object.getPrototypeOf(patch) === Object.prototype ? patch : {};
      if (p.source !== undefined) {
        if (p.source !== 'folder' && p.source !== 'managed') throw new Error('Invalid request');
        manager.setSource(p.source);
      }
      if (p.autoUpdate !== undefined) {
        if (typeof p.autoUpdate !== 'boolean') throw new Error('Invalid request');
        manager.setAutoUpdate(p.autoUpdate);
      }
      return manager.status();
    }),
  );
  // Starts in the background; progress and the end come as 'pob-managed:changed'.
  ipcMain.handle(
    'pob-managed:install',
    guard(() => {
      void manager.install();
      return manager.status();
    }),
  );
  ipcMain.handle(
    'pob-managed:cancel',
    guard(() => {
      manager.cancel();
      return manager.status();
    }),
  );
  ipcMain.handle('pob-managed:rollback', guard(() => manager.rollback()));
  // true = back to the default folder; otherwise the system dialog picks the folder (null when the player gave up).
  ipcMain.handle(
    'pob-managed:pick-dir',
    guard(async (reset) => {
      if (reset === true) return manager.setBaseDir('');
      const picked = await pickFolder();
      return picked ? manager.setBaseDir(picked) : manager.status();
    }),
  );
  return stop;
}

module.exports = { registerPobManaged };
