'use strict';
// Debug option (off by default): every item the app reads goes to its own file, so new items can be checked later.
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const shared = require('./shared.cjs');

const MAX_BYTES = 5 * 1024 * 1024;
let lastText = '';
let queue = Promise.resolve();

const itemLogFile = () => path.join(app.getPath('userData'), 'debug-itens.log');

async function append(file, entry) {
  const size = await fs.promises.stat(file).then((s) => s.size, () => 0);
  // A locked old file only skips the rotation: the item is still saved.
  if (size > MAX_BYTES) await fs.promises.rename(file, file + '.old').catch(() => {});
  await fs.promises.appendFile(file, entry, 'utf8');
}

// Async and in order: a slow drive never blocks the main process (Electron's mouse hook lags while it waits).
function logItem(text) {
  if (shared.config?.window?.debugItems !== true || !text) {
    lastText = '';
    return;
  }
  // The same item copied again (Ctrl+C, then the price key) is kept once.
  if (text === lastText) return;
  lastText = text;
  const entry = `===== ${new Date().toISOString()}\n${text.replace(/\r\n/g, '\n').trimEnd()}\n\n`;
  queue = queue.then(() => append(itemLogFile(), entry)).catch(() => {
    /* the item is just not saved */
  });
}

Object.assign(exports, { logItem, itemLogFile });
