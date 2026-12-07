'use strict';
/**
 * Messages of the official Currency Exchange (Economy tab). The logic is in currency-exchange.cjs; here it gets
 * Electron's network (net.fetch: system proxy, only the main process talks to the network), the cache folder and the user agent.
 */
const path = require('node:path');
const { app, ipcMain, net } = require('electron');
const { dlog } = require('../app/debug-log.cjs');
const { CurrencyExchange } = require('./currency-exchange.cjs');

/**
 * Provisional user agent: names the app and its version, never a browser. This is the only place to change it when the
 * app identity (name, contact) is final (see docs/decisoes.md D10).
 */
const userAgent = () => `Lodestar/${app.getVersion()}`;

let client = null;
function cx() {
  client ??= new CurrencyExchange({
    fetch: (url, init) => net.fetch(url, init),
    dir: path.join(app.getPath('userData'), 'currency-exchange'),
    userAgent: userAgent(),
    names: require('./cx-items.json').names,
    log: dlog,
  });
  return client;
}

function registerCxIpc() {
  // Asked by the Economy tab when it opens, changes league or the player presses refresh; never on a timer.
  ipcMain.handle('cx:get', async (_e, league, force) => {
    try {
      return { ok: true, data: await cx().get(String(league ?? ''), force === true) };
    } catch (err) {
      dlog('bolsa: erro', { msg: err.message, status: err.status, network: err.network, detail: err.detail });
      return { ok: false, error: String(err.message || err), retry: err.retry || 0 };
    }
  });
}

module.exports = { registerCxIpc };
