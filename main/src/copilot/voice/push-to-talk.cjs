'use strict';
// Push-to-talk on a global hotkey.
//
// Safety with the game: the hotkey is a normal Electron globalShortcut (RegisterHotKey). It only reacts to the
// combination the player chose, sends nothing to the game and injects no input. Its release is read with
// GetAsyncKeyState (read only), the same way the stash price overlay knows its key was let go
// (shortcuts/one-press.cjs whileHeld). The only side effect on the game is the usual one of any hotkey: that exact
// combination is reserved while the app runs, so pick one the game does not use.
//
// Modes:
//  - hold:   recording while the key is held; letting go stops it.
//  - toggle: one press starts, the next press stops.
//  - auto:   a short tap (< tapMs) works as toggle, a longer press as hold (like the Ditto dictation app).
// A key whose state cannot be read (some punctuation keys) always behaves as toggle.
// A new press while the copilot speaks interrupts the speech (the renderer stops speaking on 'start').

const KEY_POLL_MS = 25;
const REPEAT_QUIET_MS = 600; // unreadable keys: Windows auto-repeat must go quiet before a press counts again
const MODIFIER_RE = /^(ctrl|control|alt|shift|super|meta|cmd|command|cmdorctrl|commandorcontrol)$/i;

function mainKeyOf(accel, vkOf) {
  const keys = String(accel || '')
    .split('+')
    .map((t) => t.trim())
    .filter((t) => t && !MODIFIER_RE.test(t));
  return keys.length ? vkOf(keys[keys.length - 1]) || 0 : 0;
}

/**
 * State machine of one push-to-talk key. Pure: time, timers and key state are injected (tests drive them).
 * @param {object} deps { isKeyDown(vk), vkOf(name), now(), setInterval, clearInterval, onStart(info), onStop(info) }
 */
function createPushToTalk(deps) {
  const now = deps.now || Date.now;
  const every = deps.setInterval || setInterval;
  const stopTimer = deps.clearInterval || clearInterval;
  let mode = deps.mode || 'auto';
  let tapMs = deps.tapMs || 300;

  let state = 'idle'; // idle | holding | latched
  let poll = null; // timer while the physical key is down
  let pressedAt = 0;
  let lastEvent = 0;

  function clearPoll() {
    if (poll !== null) stopTimer(poll);
    poll = null;
  }

  function start(how) {
    state = how;
    deps.onStart({ mode });
  }

  function stop(reason) {
    const heldMs = now() - pressedAt;
    state = 'idle';
    deps.onStop({ reason, heldMs });
  }

  /** Returns the function to give globalShortcut.register (called on the press and on every auto-repeat). */
  function keyHandler(accel) {
    const vk = mainKeyOf(accel, deps.vkOf || (() => 0));
    return () => {
      const t = now();
      if (poll !== null) {
        lastEvent = t; // auto-repeat of a key that is still down
        return;
      }
      lastEvent = t;
      const effective = vk ? mode : 'toggle';
      if (state === 'latched') {
        stop('toggle');
      } else if (state === 'idle') {
        pressedAt = t;
        start(effective === 'toggle' ? 'latched' : 'holding');
      }
      // Watch the key until it is let go: decides hold vs tap and swallows the auto-repeats.
      poll = every(() => {
        const down = vk ? deps.isKeyDown(vk) : now() - lastEvent < REPEAT_QUIET_MS;
        if (down) return;
        clearPoll();
        if (state !== 'holding') return;
        const held = now() - pressedAt;
        if (effective === 'hold' || (effective === 'auto' && held >= tapMs)) stop('release');
        else state = 'latched'; // short tap in auto mode: keep recording until the next press
      }, KEY_POLL_MS);
    };
  }

  /**
   * Stops everything (hotkeys re-registered, e.g. the game lost focus). A recording in progress ends as a normal
   * stop, so what the player already said is still transcribed.
   */
  function reset(reason = 'reset') {
    clearPoll();
    if (state !== 'idle') stop(reason);
  }

  /** The renderer ended the recording by itself (time limit, click on the button): forget the latch. */
  function externalStop() {
    if (state === 'latched' || state === 'holding') state = 'idle';
  }

  function configure(opts = {}) {
    if (opts.mode) mode = opts.mode;
    if (opts.tapMs) tapMs = opts.tapMs;
  }

  return { keyHandler, reset, externalStop, configure, state: () => state, mode: () => mode };
}

let current = null;

/**
 * Registers the push-to-talk hotkey. Call it from shortcuts/hotkeys.cjs registerHotkeys(), after
 * globalShortcut.unregisterAll(), with that file's tryRegister as `bind` (so conflicts are reported like the other
 * hotkeys). Calling it again replaces the previous registration.
 *
 * @param {object} p
 * @param {(accel: string, fn: () => void) => boolean} p.bind   registers a global hotkey (tryRegister)
 * @param {object} p.voice        createVoice() result (uses isEnabled, ptt, onEvent)
 * @param {{hotkey: string, mode: string, tapMs: number}} p.ptt  voice settings' ptt block
 * @param {(vk: number) => boolean} p.isKeyDown  app/win32.cjs isKeyDown
 * @param {(name: string) => number} p.vkOf      app/win32.cjs vkOf
 * @returns {{ ok: boolean, accel: string|null, ptt: object|null }}
 */
function registerPushToTalk(p) {
  if (current) current.dispose();
  current = null;
  if (!p.voice.isEnabled() || !p.ptt || !p.ptt.hotkey) return { ok: false, accel: null, ptt: null };
  const ptt = createPushToTalk({
    isKeyDown: p.isKeyDown,
    vkOf: p.vkOf,
    mode: p.ptt.mode,
    tapMs: p.ptt.tapMs,
    onStart: (info) => p.voice.ptt('start', info),
    onStop: (info) => p.voice.ptt('stop', info),
  });
  // The renderer reports when it stopped on its own, so the next press starts a new recording.
  const off = p.voice.onEvent((evt) => {
    if (evt.type === 'recording-ended') ptt.externalStop();
  });
  const ok = p.bind(p.ptt.hotkey, ptt.keyHandler(p.ptt.hotkey));
  current = {
    dispose() {
      off();
      ptt.reset('reregister');
    },
  };
  return { ok, accel: p.ptt.hotkey, ptt };
}

module.exports = { createPushToTalk, registerPushToTalk, mainKeyOf, KEY_POLL_MS };
