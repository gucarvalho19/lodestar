'use strict';
/**
 * Messages of the official Currency Exchange (Economy tab). The logic is in currency-exchange.cjs; here it gets
 * Electron's network (net.fetch: system proxy, only the main process talks to the network), the cache folder and the user agent.
 */
const { app, ipcMain, net } = require('electron');
const { dlog } = require('../app/debug-log.cjs');
const { createCurrencyExchange } = require('./currency-exchange.cjs');

let client = null;
/**
 * The app's single CurrencyExchange (created on first use, after app ready). The copilot's market gets this same
 * instance (createCopilotHost({ currencyExchange })), so the Economy tab and the copilot share one cache and one
 * request budget.
 */
function currencyExchange() {
  client ??= createCurrencyExchange({
    fetch: (url, init) => net.fetch(url, init),
    userDataDir: app.getPath('userData'),
    log: dlog,
  });
  return client;
}

function registerCxIpc() {
  // Asked by the Economy tab when it opens, changes league or the player presses refresh; never on a timer.
  ipcMain.handle('cx:get', async (_e, league, force) => {
    try {
      return { ok: true, data: await currencyExchange().get(String(league ?? ''), force === true) };
    } catch (err) {
      dlog('bolsa: erro', { msg: err.message, status: err.status, network: err.network, detail: err.detail });
      return { ok: false, error: String(err.message || err), retry: err.retry || 0 };
    }
  });
}

module.exports = { registerCxIpc, currencyExchange };
