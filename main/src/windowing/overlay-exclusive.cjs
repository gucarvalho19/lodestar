'use strict';
// Overlays that show one at a time; their keys are polled, never taken from the game (no globalShortcut).
const shared = require('../app/shared.cjs');
const { dlog } = require('../app/debug-log.cjs');
const { isKeyDown, vkOf } = require('../app/win32.cjs');

// A tap is far longer than this.
const KEY_POLL_MS = 25;

// Pinned overlays are not closed by another one opening; isShown = really on screen (stash counts as open while its key is held).
function registerOverlay(name, overlay) {
  if (!name || typeof overlay?.isOpen !== 'function' || typeof overlay?.close !== 'function') return;
  const pinned = typeof overlay.isPinned === 'function' ? overlay.isPinned : () => false;
  const shown = typeof overlay.isShown === 'function' ? overlay.isShown : overlay.isOpen;
  shared.exclusiveOverlays.set(String(name), { isOpen: overlay.isOpen, close: overlay.close, isPinned: pinned, isShown: shown });
}

function isPinned(name) {
  const overlay = shared.exclusiveOverlays.get(String(name));
  try {
    return !!overlay && overlay.isOpen() && overlay.isPinned();
  } catch {
    return false;
  }
}

function closeOthers(except) {
  for (const [name, overlay] of shared.exclusiveOverlays) {
    if (name === except) continue;
    try {
      if (!overlay.isOpen() || overlay.isPinned()) continue;
      overlay.close();
      dlog('overlay fechado por outro', { fechou: name, abriu: String(except || '-') });
    } catch (err) {
      dlog('overlay: erro ao fechar', { janela: name, msg: String(err?.message || err) });
    }
  }
}

// Returns the names that were on screen (empty = the Esc goes to the game).
function closeUnpinned() {
  const closed = [];
  for (const [name, overlay] of shared.exclusiveOverlays) {
    try {
      if (!overlay.isOpen() || overlay.isPinned()) continue;
      const shown = overlay.isShown();
      overlay.close();
      if (shown) closed.push(name);
    } catch (err) {
      dlog('overlay: erro ao fechar', { janela: name, msg: String(err?.message || err) });
    }
  }
  return closed;
}

function isRegistered(name) {
  return shared.exclusiveOverlays.has(String(name));
}

// One call per press on the key-down edge; a key already down, or pressed while inactive, counts only after release.
function watchKeyPresses(keys, active, onPress) {
  const entries = Object.entries(keys);
  const down = new Map(entries.map(([name, vk]) => [name, isKeyDown(vk)]));
  const timer = setInterval(() => {
    let on = false;
    try {
      on = active() === true;
    } catch {
      on = false;
    }
    for (const [name, vk] of entries) {
      const now = isKeyDown(vk);
      const pressed = now && !down.get(name);
      down.set(name, now);
      if (!pressed || !on) continue;
      try {
        onPress(name);
      } catch (err) {
        dlog('overlay: erro na tecla', { tecla: name, msg: String(err?.message || err) });
      }
    }
  }, KEY_POLL_MS);
  return () => clearInterval(timer);
}

// A cleared or unknown key is left out.
function overlayKeys(names) {
  const out = {};
  const used = new Set();
  for (const [action, key] of Object.entries(names)) {
    const vk = key ? vkOf(key) : 0;
    // The same key on two actions: only the first keeps it (one key = one action).
    if (!vk || used.has(vk)) continue;
    used.add(vk);
    out[action] = vk;
  }
  return out;
}

Object.assign(exports, { registerOverlay, isPinned, closeOthers, closeUnpinned, isRegistered, watchKeyPresses, overlayKeys, KEY_POLL_MS });
