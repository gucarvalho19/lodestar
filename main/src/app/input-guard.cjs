'use strict';
/**
 * Lock on the functions that send input to the game (keys, clicks, focus) for the recording mode (rec/, docs/decisoes.md D9).
 *
 * While a remote command runs, and in everything it starts (timers, promises), every input function of win32.cjs refuses
 * and logs. The remote control only changes what the app shows: what reaches Path of Exile 2 is always a key or a click of
 * the player (GGG rules, docs/pesquisa/apis-oficiais-poe2.md §7). Without the recording mode there is never a remote command
 * and the functions run exactly as before.
 *
 * Either signal locks:
 *  - a remote command is being dispatched right now (counter, covers the synchronous part of the command);
 *  - the call comes from a remote command's async context (AsyncLocalStorage: timers and promises it started), so a
 *    window a remote command opens can never send a key or move the focus later on its behalf.
 * Calls coming from the player (hotkeys, clicks in the app: Electron events) have no remote context and pass.
 */
const { AsyncLocalStorage } = require('node:async_hooks');

const remoteContext = new AsyncLocalStorage();
let running = 0;
/** @type {((msg: string, data?: object) => void) | null} */
let logger = null;

/** Where refusals go (tests); by default the app's debug.log. */
function setLogger(fn) {
  logger = typeof fn === 'function' ? fn : null;
}

function log(msg, data) {
  try {
    if (logger) return void logger(msg, data);
    require('./debug-log.cjs').dlog(msg, data);
  } catch {
    /* the lock never fails because of the log */
  }
}

/** A remote command is running, or this call is part of one. */
function remoteActive() {
  return running > 0 || remoteContext.getStore() !== undefined;
}

/**
 * Runs a remote command: input to the game is refused during `fn` and in everything it starts. When `fn` is async, the
 * counter drops once it returns its promise; the rest of it still runs in the remote context (and stays locked).
 * @template T
 * @param {string} label command, for the log
 * @param {() => T} fn
 * @returns {T}
 */
function runRemote(label, fn) {
  running++;
  try {
    return remoteContext.run({ label: String(label || '').slice(0, 80) }, fn);
  } finally {
    running--;
  }
}

/** Wraps one input function: refused (returns false, the same as "could not send") while a remote command runs. */
function guardInput(name, fn) {
  const guarded = function (...args) {
    if (remoteActive()) {
      log('modo gravação: input ao jogo recusado', { funcao: name, comando: remoteContext.getStore()?.label || '-' });
      return false;
    }
    return fn.apply(this, args);
  };
  Object.defineProperty(guarded, 'inputGuarded', { value: name });
  return guarded;
}

/** Wraps the named functions of an exports object (win32.cjs) in place and returns it. */
function guardExports(obj, names) {
  for (const name of names) {
    if (typeof obj[name] !== 'function') throw new Error(`input-guard: ${name} não é uma função`);
    obj[name] = guardInput(name, obj[name]);
  }
  return obj;
}

module.exports = { runRemote, guardInput, guardExports, setLogger };
