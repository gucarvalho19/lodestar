'use strict';
/**
 * Recording mode (development only; docs/decisoes.md D9): while a video is recorded, the coordinator shows and hides the
 * app's overlays and pages from the terminal (scripts/rec.mjs) and the player plays. It never sends input to the game.
 *
 * It only exists when the app is NOT packaged, runs against the dev server (ELECTRON_DEV_URL, set by npm run dev) AND
 * LODESTAR_REC_CONTROL=1. Otherwise nothing starts: no port, no file (main.cjs does not even load this file without the
 * variable). When on: rec-server.cjs on 127.0.0.1 (free port, random token per run), and userData/rec-control.json with
 * port, token and pid for the CLI; the file is deleted on quit.
 */
const fs = require('node:fs');
const path = require('node:path');

const FILE_NAME = 'rec-control.json';

/** All three conditions, or the mode does not exist. */
function recEnabled({ env, isPackaged, devUrl }) {
  return env?.LODESTAR_REC_CONTROL === '1' && isPackaged === false && !!devUrl;
}

let server = null;
let file = '';

/**
 * Starts the mode when allowed. `deps` only for the tests (Electron's app, the dev URL, the command runner).
 * @returns {Promise<{ port: number, file: string } | null>}
 */
async function startRecControl(deps = {}) {
  const app = deps.app || require('electron').app;
  const devUrl = deps.devUrl !== undefined ? deps.devUrl : require('../app/constants.cjs').DEV_URL;
  const log = deps.log || require('../app/debug-log.cjs').dlog;
  if (!recEnabled({ env: deps.env || process.env, isPackaged: app?.isPackaged, devUrl })) {
    log('modo gravação: não ligado', { motivo: app?.isPackaged ? 'app empacotado' : !devUrl ? 'fora do modo dev' : 'sem LODESTAR_REC_CONTROL=1' });
    return null;
  }
  if (server) return { port: server.port, file };
  const { RecServer } = require('./rec-server.cjs');
  const execute = deps.execute || require('./rec-actions.cjs').execute;
  const next = new RecServer({ execute, log });
  const port = await next.start();
  const target = path.join(app.getPath('userData'), FILE_NAME);
  try {
    fs.writeFileSync(target, JSON.stringify({ port, token: next.token, pid: process.pid, startedAt: new Date().toISOString() }) + '\n', { mode: 0o600 });
  } catch (err) {
    next.stop();
    log('modo gravação: não ligado', { motivo: 'arquivo não gravado', code: err?.code || 'erro' });
    return null;
  }
  server = next;
  file = target;
  // Never the token in the log or the console.
  log('modo gravação: ligado', { porta: port });
  console.log(`[rec] modo gravação ligado em 127.0.0.1:${port} (use: node scripts/rec.mjs help)`);
  return { port, file };
}

/** Stops the server and deletes the file (only if it is still this run's: another run may have written its own). */
function stopRecControl() {
  if (!server) return;
  const token = server.token;
  server.stop();
  server = null;
  try {
    if (JSON.parse(fs.readFileSync(file, 'utf8'))?.token === token) fs.unlinkSync(file);
  } catch {
    /* already gone */
  }
  file = '';
}

module.exports = { recEnabled, startRecControl, stopRecControl, FILE_NAME };
