'use strict';
/**
 * The managed PoB2 copy inside the app (D36): the manager (pob/pob-managed.cjs) with the app's network, data folder
 * and engine around it.
 *
 * - Files: <userData>/pob2/<version> unless the player picked another base folder; the choice is in
 *   <userData>/pob-managed.json. Never the repository, never the installer.
 * - Network: Electron's net.fetch (system proxy and certificates), only the fixed address the manager builds.
 * - Engine: the Build Lab asks pobPath() for the folder on every start of PoB2, so a change of version is "stop the
 *   PoB2 process; the next calculation starts in the new folder". It only happens with no chat turn running and the
 *   engine quiet for QUIET_MS (an experiment is many calculations in a row).
 * - Simulated backend (LODESTAR_COPILOT_MOCK=1, never in a release): an invented repository in memory, so the screen
 *   can be developed with no network; its files go to <userData>/copilot/mock-pob2.
 */
const path = require('node:path');
const { app, net, dialog } = require('electron');
const shared = require('./shared.cjs');
const { dlog } = require('./debug-log.cjs');
const { createPobManager } = require('../pob/pob-managed.cjs');

const QUIET_MS = 5000;

function createManagedPob({ mock = false } = {}) {
  const userData = app.getPath('userData');
  let host = null;
  let chatBusy = () => false;

  let manager;
  if (mock) {
    const { createFakePobSite } = require('../pob/pob-managed-fake.cjs');
    const site = createFakePobSite({ version: '0.27.0', delayMs: 150 });
    manager = createPobManager({
      stateFile: path.join(userData, 'copilot', 'mock-pob-managed.json'),
      defaultBaseDir: path.join(userData, 'copilot', 'mock-pob2'),
      fetchImpl: site.fetch,
      log: dlog,
      limits: { minFreeBytes: 1024 * 1024, concurrency: 1 },
    });
  } else {
    const { createSmokeTest } = require('../pob/pob-managed-smoke.cjs');
    manager = createPobManager({
      stateFile: path.join(userData, 'pob-managed.json'),
      defaultBaseDir: path.join(userData, 'pob2'),
      fetchImpl: (url, init) => net.fetch(url, init),
      smokeTest: createSmokeTest({ workDir: path.join(userData, 'pob2-test'), log: dlog }),
      canSwitch: () => !chatBusy() && (!host || host.copilot.engine.idleMs() >= QUIET_MS),
      onSwitch: async () => {
        if (!host) return;
        await host.copilot.engine.shutdown();
        void host.warmup(); // the knowledge index is per PoB2 version (D22): rebuilt for the new one
      },
      log: dlog,
    });
  }

  return {
    manager,
    /** The folder the engine uses: the managed copy when that is the player's choice, else the folder saved by them. */
    pobPath: (own) => manager.activePath() || own || '',
    /** True for a folder inside the managed copy: it is never saved as "the player's folder". */
    owns: (p) => {
      const active = manager.activePath();
      return !!active && !!p && path.resolve(String(p)).toLowerCase() === path.resolve(active).toLowerCase();
    },
    attach({ host: h, busy }) {
      host = h || null;
      if (typeof busy === 'function') chatBusy = busy;
    },
    pickFolder: async () => {
      const r = await dialog.showOpenDialog(shared.mainWin, { properties: ['openDirectory', 'createDirectory'] });
      return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
    },
  };
}

module.exports = { createManagedPob, QUIET_MS };
