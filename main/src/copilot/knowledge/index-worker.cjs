'use strict';
/**
 * Worker thread that builds the knowledge index (knowledge.cjs warm()): it reads the player's PoB2 folder and the
 * app's own files, writes <dataDir>/copilot/knowledge/index.json and tells the parent, which then reads that file.
 * Building takes one to a few seconds of CPU; here it does not hold the app's main process. No network.
 */
const { parentPort, workerData } = require('node:worker_threads');
const { createKnowledge } = require('./knowledge.cjs');

const t0 = Date.now();
const knowledge = createKnowledge({
  pobPath: workerData.pobPath,
  contentDir: workerData.contentDir,
  dataDir: workerData.dataDir,
  namesDirs: workerData.namesDirs,
  log: (msg, data) => parentPort.postMessage({ log: [msg, data] }),
});
const state = knowledge.ensure();
parentPort.postMessage({ done: true, key: state.key, entries: state.entries.length, ms: Date.now() - t0 });
