'use strict';
/**
 * Simulation engine of the copilot over the inherited PoB2 headless worker (main/src/pob/pob-worker.cjs).
 * Work in progress: signatures are final, bodies land in the next commits.
 */
const { CopilotError, CODES } = require('../errors.cjs');

function notYet(name) {
  return async () => {
    throw new CopilotError(CODES.UNAVAILABLE, `engine.${name} is not implemented yet.`);
  };
}

function createEngine({ dataDir, pobPath, log = () => {}, store } = {}) {
  void dataDir;
  void pobPath;
  void log;
  void store;
  return {
    status: notYet('status'),
    resolvePobPath: notYet('resolvePobPath'),
    setPobPath: notYet('setPobPath'),
    importBuild: notYet('importBuild'),
    listBuilds: notYet('listBuilds'),
    loadBuild: notYet('loadBuild'),
    exportBuild: notYet('exportBuild'),
    snapshot: notYet('snapshot'),
    simulateItem: notYet('simulateItem'),
    compare: notYet('compare'),
    saveRevision: notYet('saveRevision'),
    listRevisions: notYet('listRevisions'),
    restoreRevision: notYet('restoreRevision'),
    getSimulationConfig: notYet('getSimulationConfig'),
    setSimulationConfig: notYet('setSimulationConfig'),
    shutdown: async () => {},
  };
}

module.exports = { createEngine };
