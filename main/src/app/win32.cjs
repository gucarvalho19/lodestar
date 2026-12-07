'use strict';
/**
 * Foreground window detection (read only).
 *
 * Security / anti-cheat:
 *  - To know whether the game is focused it uses GetForegroundWindow + GetClassNameW + GetWindowTextW (user32): the same kind of
 *    query any taskbar or screen recorder makes.
 *  - The ONLY exception (last resort, only when class and title do not recognize the game): reads the executable name of the
 *    foreground window with OpenProcess + PROCESS_QUERY_LIMITED_INFORMATION (the Task Manager right; author's decision
 *    on 2026-11-29, like PoE Overlay). No memory reads or writes, no injection; the handle is closed right away.
 *  - Stacking order of the app's own windows (GetTopWindow/GetWindow, like a taskbar), only to draw them in OBS in order.
 *  - Keys sent (keybd_event), all from ONE player action and only with PoE2 focused: omnikey and price check
 *    (Ctrl+Alt+C), chat macros/hideout (Enter, Ctrl+V, Enter), quick regex menu (Ctrl+F and Ctrl+V) and the forwarded ESC.
 */

const { guardExports } = require('./input-guard.cjs');

let api = null;

function load() {
  if (api !== null) return api;
  api = false;
  if (process.platform !== 'win32') return api;
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    api = {
      koffi,
      GetForegroundWindow: user32.func('void* __stdcall GetForegroundWindow()'),
      GetClassNameW: user32.func('int __stdcall GetClassNameW(void* hWnd, _Out_ uint16_t* buf, int max)'),
      GetWindowTextW: user32.func('int __stdcall GetWindowTextW(void* hWnd, _Out_ uint16_t* buf, int max)'),
      SetForegroundWindow: user32.func('bool __stdcall SetForegroundWindow(void* hWnd)'),
      GetClipboardSequenceNumber: user32.func('uint32_t __stdcall GetClipboardSequenceNumber()'),
      GetAsyncKeyState: user32.func('int16_t __stdcall GetAsyncKeyState(int vKey)'),
      keybd_event: user32.func('void __stdcall keybd_event(uint8_t vk, uint8_t scan, uint32_t flags, uintptr_t extra)'),
      MapVirtualKeyW: user32.func('uint32_t __stdcall MapVirtualKeyW(uint32_t code, uint32_t mapType)'),
      GetWindowThreadProcessId: user32.func('uint32_t __stdcall GetWindowThreadProcessId(void* hWnd, _Out_ uint32_t* pid)'),
      FindWindowW: user32.func('void* __stdcall FindWindowW(str16 cls, str16 title)'),
      SystemParametersInfoW: user32.func('bool __stdcall SystemParametersInfoW(uint32_t action, uint32_t param, _Out_ uint32_t* pv, uint32_t winIni)'),
      // Window stacking order (read only, like a taskbar): only to draw the app's windows in OBS in the same order.
      GetTopWindow: user32.func('void* __stdcall GetTopWindow(void* hWnd)'),
      GetWindow: user32.func('void* __stdcall GetWindow(void* hWnd, uint32_t cmd)'),
    };
    // Size and place of the game window's inside (read only, like any window manager): only to put an overlay next to
    // the game's own panels (gems, passive tree, stash), as fractions of the game's size.
    try {
      koffi.struct('GdeRect', { left: 'int32_t', top: 'int32_t', right: 'int32_t', bottom: 'int32_t' });
      koffi.struct('GdePoint', { x: 'int32_t', y: 'int32_t' });
      api.GetClientRect = user32.func('bool __stdcall GetClientRect(void* hWnd, _Out_ GdeRect* rect)');
      api.ClientToScreen = user32.func('bool __stdcall ClientToScreen(void* hWnd, _Inout_ GdePoint* point)');
      api.IsIconic = user32.func('bool __stdcall IsIconic(void* hWnd)');
    } catch (err) {
      console.warn('[win32] tamanho da janela do jogo indisponível:', err.message);
    }
    // Last resort detection (executable name). If it fails, the other strategies still apply.
    try {
      const kernel32 = koffi.load('kernel32.dll');
      api.OpenProcess = kernel32.func('void* __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)');
      api.CloseHandle = kernel32.func('bool __stdcall CloseHandle(void* h)');
      api.GetCurrentProcess = kernel32.func('void* __stdcall GetCurrentProcess()');
      api.QueryFullProcessImageNameW = kernel32.func('bool __stdcall QueryFullProcessImageNameW(void* h, uint32_t flags, _Out_ uint16_t* buf, _Inout_ uint32_t* size)');
    } catch (err) {
      console.warn('[win32] consulta do executável indisponível:', err.message);
    }
    // Only to warn "the game runs as administrator": reads the token elevation bit (TOKEN_QUERY), nothing else.
    try {
      const advapi32 = koffi.load('advapi32.dll');
      api.OpenProcessToken = advapi32.func('bool __stdcall OpenProcessToken(void* process, uint32_t access, _Out_ uintptr_t* token)');
      api.GetTokenInformation = advapi32.func('bool __stdcall GetTokenInformation(uintptr_t token, int cls, _Out_ uint32_t* info, uint32_t len, _Out_ uint32_t* ret)');
      api.CloseHandleN = koffi.load('kernel32.dll').func('bool __stdcall CloseHandle(uintptr_t h)');
    } catch (err) {
      console.warn('[win32] consulta de elevação indisponível:', err.message);
    }
  } catch (err) {
    console.warn('[win32] koffi indisponível, detecção de foco desativada:', err.message);
  }
  return api;
}

/** Presses/releases a key sending the virtual code AND the scancode (like a real keyboard). */
function kb(a, vk, flags) {
  let scan = 0;
  try {
    scan = a.MapVirtualKeyW(vk, 0) & 0xff;
  } catch {
    scan = 0;
  }
  a.keybd_event(vk, scan, flags, 0);
}

function readWide(fn, hwnd) {
  const buf = new Uint16Array(256);
  const len = fn(hwnd, buf, buf.length);
  return len > 0 ? String.fromCharCode(...buf.subarray(0, len)) : '';
}

/** Extra text (chosen by the player) that counts as the game when it shows up in the window title. */
let extraTitle = '';
function setExtraTitle(text) {
  extraTitle = String(text || '').trim().toLowerCase();
}

/**
 * Several ways to recognize the game window, from the strictest to the most tolerant (like EE2, Awakened
 * PoE Trade and PoE Overlay). Only reads class and title of the foreground window; never opens the game process.
 * @returns {string} name of the strategy that matched, or '' if it is not the game
 */
const BROWSER_TITLE = /(google chrome|microsoft.{0,2}edge|mozilla firefox|brave|opera|vivaldi|chromium|\barc\b|youtube|twitch|discord|reddit|\bpáginas?\b|\bpages?\b)/i;

function matchGame(className, title) {
  const t = String(title || '');
  const isPoeClass = className === 'POEWindowClass';
  if (isPoeClass && /path of exile 2/i.test(t)) return 'classe+título';
  // Title chosen by the player (Settings): valid for any class.
  if (extraTitle && t.toLowerCase().includes(extraTitle) && !BROWSER_TITLE.test(t)) return 'título do jogador';
  // PoE2 title on another window class (GeForce NOW, streaming, other clients).
  // A browser/video tab with the game name in the title (e.g. "Path of Exile 2 1.0: ... - YouTube - Microsoft Edge") is NOT the game:
  // the game title is short and has no browser brand.
  if (/^path of exile 2\b/i.test(t.trim()) && t.length <= 60 && !BROWSER_TITLE.test(t)) return 'só título';
  // PoE class with an unexpected title (e.g. translated or empty). PoE1 is called just "Path of Exile".
  if (isPoeClass && !/^path of exile\s*$/i.test(t.trim())) return 'só classe';
  return '';
}

/** Client executable names (Standalone, Steam, Epic; same list as PoE Overlay). */
const POE_EXE = /^pathofexile(_x64)?(steam|egs)?(_kg)?\.exe$/i;
const exeCache = new Map();

/**
 * Path of the executable that owns the window, only to recognize the game (last resort).
 * Opens the process ONCE per window, with the minimum query right (PROCESS_QUERY_LIMITED_INFORMATION,
 * the same as Task Manager): no memory reads, no writes, and closes right away. Cached.
 */
function exePathOf(a, hwnd) {
  if (!a.OpenProcess || !a.QueryFullProcessImageNameW) return '';
  const pidBuf = [0];
  a.GetWindowThreadProcessId(hwnd, pidBuf);
  const pid = pidBuf[0];
  if (!pid) return '';
  const key = String(pid);
  if (exeCache.has(key)) return exeCache.get(key);
  let out = '';
  const h = a.OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
  if (h) {
    try {
      const buf = new Uint16Array(520);
      const size = [buf.length];
      if (a.QueryFullProcessImageNameW(h, 0, buf, size)) out = String.fromCharCode(...buf.subarray(0, size[0]));
    } catch {
      out = '';
    } finally {
      a.CloseHandle(h);
    }
  }
  if (exeCache.size > 200) exeCache.clear();
  exeCache.set(key, out);
  return out;
}

const elevCache = new Map();
let selfElev = null;

/** Token elevation bit of a process (handle already open). null = could not read it. */
function tokenElevated(a, proc) {
  const tok = [0];
  if (!a.OpenProcessToken(proc, 0x0008, tok) || !tok[0]) return null; // TOKEN_QUERY
  try {
    const info = [0];
    const ret = [0];
    return a.GetTokenInformation(tok[0], 20, info, 4, ret) ? info[0] !== 0 : null; // TokenElevation
  } finally {
    a.CloseHandleN(tok[0]);
  }
}

/**
 * Does the game run as administrator while the Guide does not? In that case Windows does not deliver global keys to the Guide.
 * Uses the same limited handle as the executable name (PROCESS_QUERY_LIMITED_INFORMATION) and reads only the token elevation bit.
 * If Windows denies even the game token, it is a sign of a more privileged process. Once per process (cached).
 */
function gameElevatedOver(a, hwnd) {
  if (!a.OpenProcess || !a.OpenProcessToken || !a.GetTokenInformation || !a.CloseHandleN || !a.GetCurrentProcess) return false;
  const pidBuf = [0];
  a.GetWindowThreadProcessId(hwnd, pidBuf);
  const pid = pidBuf[0];
  if (!pid) return false;
  if (elevCache.has(pid)) return elevCache.get(pid);
  let out = false;
  let decided = false;
  try {
    if (selfElev === null) selfElev = tokenElevated(a, a.GetCurrentProcess()) === true;
    if (!selfElev) {
      const h = a.OpenProcess(0x1000, false, pid);
      if (h) {
        try {
          const e = tokenElevated(a, h);
          out = e === null ? true : e; // denied when reading the token = more privileged than the Guide
          decided = true;
        } finally {
          a.CloseHandle(h);
        }
      }
    }
  } catch {
    out = false;
  }
  if (selfElev || decided) {
    // A transient error when opening the process does not stay cached.
    if (elevCache.size > 50) elevCache.clear();
    elevCache.set(pid, out);
  }
  return out;
}

/** By executable name: PathOfExile*.exe (PoE1 is excluded by the "Path of Exile" title or by the folder). */
function matchByExe(a, hwnd, title) {
  const full = exePathOf(a, hwnd);
  if (!full) return '';
  const name = full.split(/[\\/]/).pop();
  if (!POE_EXE.test(name)) return '';
  if (/path of exile 2/i.test(full) || /path of exile 2/i.test(title)) return 'executável';
  return /^path of exile\s*$/i.test(String(title).trim()) ? '' : 'executável';
}

/**
 * Is there a game window open (even unfocused)? Only looks for the window by the "POEWindowClass" class (FindWindowW, user32):
 * the same class/title read query; does not open the process. Used for the "game not found" warning.
 * null = could not check (no warning).
 */
function gameWindowExists() {
  const a = load();
  if (!a || !a.FindWindowW) return null;
  try {
    return !!a.FindWindowW('POEWindowClass', null);
  } catch {
    return null;
  }
}

/**
 * Brings the game window to the front (found by its class, like gameWindowExists; the process is never opened).
 * Only after a player click in the Guide, which is in front at that moment (Windows refuses it from a background app).
 */
function focusGameWindow() {
  const a = load();
  if (!a || !a.FindWindowW) return false;
  try {
    const hwnd = a.FindWindowW('POEWindowClass', null);
    return !!hwnd && !!a.SetForegroundWindow(hwnd);
  } catch {
    return false;
  }
}

/**
 * Inside of the game window (without borders and title bar) in physical screen pixels, or null (no game, minimized,
 * or no Win32). Read only: the game window in front when it is the game, else the one with the game's class.
 * @returns {{ x: number, y: number, width: number, height: number } | null}
 */
function gameClientRect() {
  const a = load();
  if (!a || !a.GetClientRect || !a.ClientToScreen) return null;
  try {
    const fg = a.GetForegroundWindow();
    const fgIsGame = !!fg && !!(matchGame(readWide(a.GetClassNameW, fg), readWide(a.GetWindowTextW, fg)) || matchByExe(a, fg, readWide(a.GetWindowTextW, fg)));
    const hwnd = fgIsGame ? fg : a.FindWindowW('POEWindowClass', null);
    if (!hwnd || a.IsIconic(hwnd)) return null;
    const rect = {};
    if (!a.GetClientRect(hwnd, rect)) return null;
    const origin = { x: 0, y: 0 };
    if (!a.ClientToScreen(hwnd, origin)) return null;
    const width = rect.right - rect.left;
    const height = rect.bottom - rect.top;
    return width > 0 && height > 0 ? { x: origin.x, y: origin.y, width, height } : null;
  } catch {
    return null;
  }
}

/**
 * @returns {{ available: boolean, poeFocused: boolean, via: string, title: string, className: string }}
 */
function foregroundInfo() {
  const a = load();
  // Fails closed: without focus detection nothing counts as the game (no keys sent, no clipboard read outside PoE2).
  if (!a) return { available: false, poeFocused: false, title: '', className: '' };
  try {
    const hwnd = a.GetForegroundWindow();
    if (!hwnd) return { available: true, poeFocused: false, title: '', className: '' };
    const className = readWide(a.GetClassNameW, hwnd);
    const title = readWide(a.GetWindowTextW, hwnd);
    // The PoE client uses the POEWindowClass class; the PoE2 title is "Path of Exile 2".
    const via = matchGame(className, title) || matchByExe(a, hwnd, title);
    return { available: true, poeFocused: !!via, via: via || '', title, className, gameElevated: !!via && gameElevatedOver(a, hwnd) };
  } catch {
    return { available: true, poeFocused: false, title: '', className: '' };
  }
}

/**
 * OMNIKEY (CapsLock by default, can be turned off): sends ONE Ctrl+Alt+C to copy the item under the cursor,
 * exactly what the player would do by hand. It is a local client action (copying text), not a server
 * action, and happens once per key press — the same approach as Exile-UI and
 * Awakened PoE Trade. Only called with PoE2 in the foreground.
 */
let copyBusy = false;
function sendAdvancedCopy() {
  const a = load();
  if (!a) return false;
  // A held key repeats the hotkey: ignored while the previous copy is still finishing (overlapping sequences leave Alt stuck).
  if (copyBusy) return false;
  copyBusy = true;
  const VK_CONTROL = 0x11;
  const VK_MENU = 0x12;
  const VK_C = 0x43;
  const KEYUP = 0x0002;
  kb(a, VK_CONTROL, 0);
  setTimeout(() => kb(a, VK_MENU, 0), 8);
  setTimeout(() => kb(a, VK_C, 0), 16);
  setTimeout(() => kb(a, VK_C, KEYUP), 28);
  // Delayed release, in reverse order: Alt first, then Ctrl.
  setTimeout(() => kb(a, VK_MENU, KEYUP), 48);
  setTimeout(() => kb(a, VK_CONTROL, KEYUP), 58);
  // Safety: if the player is not holding Ctrl/Alt, release again (does nothing if they were already up).
  setTimeout(() => {
    if (!isKeyDown(VK_MENU)) kb(a, VK_MENU, KEYUP);
    if (!isKeyDown(VK_CONTROL)) kb(a, VK_CONTROL, KEYUP);
  }, 110);
  setTimeout(() => {
    copyBusy = false;
  }, 260);
  return true;
}

const MOD_VK = { ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10 };
const VK_SHIFT = 0x10;

/** Virtual key code of a piece of an Electron accelerator ("Ctrl", "D", "F7", "Space"...). */
function vkOf(token) {
  const t = String(token).trim();
  const low = t.toLowerCase();
  if (MOD_VK[low]) return MOD_VK[low];
  if (/^[a-z]$/i.test(t)) return t.toUpperCase().charCodeAt(0);
  if (/^[0-9]$/.test(t)) return t.charCodeAt(0);
  const f = /^f(\d{1,2})$/i.exec(t);
  if (f && Number(f[1]) >= 1 && Number(f[1]) <= 24) return 0x70 + Number(f[1]) - 1;
  const num = /^num([0-9])$/.exec(low);
  if (num) return 0x60 + Number(num[1]);
  const map = { space: 0x20, tab: 0x09, enter: 0x0d, return: 0x0d, backspace: 0x08, delete: 0x2e, insert: 0x2d, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22, up: 0x26, down: 0x28, left: 0x25, right: 0x27, capslock: 0x14 };
  // The =/+ and -/_ keys of the main keyboard (OEM keys) and the numpad + and -.
  const extra = { '=': 0xbb, plus: 0xbb, '-': 0xbd, minus: 0xbd, numadd: 0x6b, numsub: 0x6d };
  return map[low] || extra[low] || 0;
}

function modifiersOf(accelerator) {
  return String(accelerator || '')
    .split('+')
    .map((x) => x.trim().toLowerCase())
    .filter((x) => x === 'ctrl' || x === 'control' || x === 'alt' || x === 'shift')
    .map((x) => (x === 'control' ? 'ctrl' : x));
}

/**
 * COPY THE ITEM for the price check / PoB2 comparison (once per player key), like Exiled Exchange 2:
 *  1. releases the hotkey's letter (the game never saw it go down: the hotkey took it);
 *  2. presses only the Ctrl/Alt the player is not holding right now and taps C;
 *  3. 10 ms later releases only what it pressed (the game sometimes ignores an immediate release).
 * Ctrl and Alt the player is holding are never released: releasing them made Windows think they were up, so a second
 * press of the letter reached the game as a plain "C" and the hotkey did not fire.
 * Shift is the exception: held for a moment it puts the game in another cursor mode (the arrow changes colour) and the
 * copy is ignored (debug.log, slow Ctrl → Shift → C: no copy even after letting go). So a held Shift is let go only
 * for the copy and pressed again right after, which keeps the next press of the hotkey working.
 * @param accelerator hotkey used by the player (e.g. "Ctrl+Alt+D")
 */
function copyItemForPrice(accelerator) {
  const a = load();
  if (!a) return false;
  const KEYUP = 0x0002;
  const tokens = String(accelerator || '').split('+').map((x) => x.trim()).filter(Boolean);
  // 1) release the hotkey's non-modifier keys
  for (const t of tokens) {
    if (MOD_VK[t.toLowerCase()]) continue;
    const vk = vkOf(t);
    if (vk) kb(a, vk, KEYUP);
  }
  // 2) a held Shift is let go for the copy (Ctrl+Alt+Shift+C is not a copy for the game)
  const shiftHeld = isKeyDown(VK_SHIFT);
  if (shiftHeld) kb(a, VK_SHIFT, KEYUP);
  // 3) modifiers needed for the advanced text (Ctrl+Alt), only the ones not already down
  const need = [0x11, 0x12].filter((vk) => !isKeyDown(vk));
  for (const vk of need) kb(a, vk, 0);
  kb(a, 0x43, 0);
  kb(a, 0x43, KEYUP);
  // 4) release after a short delay; the player's Shift goes back down so the hotkey still matches on the next press
  setTimeout(() => {
    for (const vk of [...need].reverse()) kb(a, vk, KEYUP);
    if (shiftHeld) kb(a, VK_SHIFT, 0);
  }, 10);
  return true;
}

/** Remembers the foreground window (to give focus back to it later). */
function foregroundHandle() {
  const a = load();
  if (!a) return null;
  try {
    return a.GetForegroundWindow() || null;
  } catch {
    return null;
  }
}

/** Gives focus back to a remembered window (like an Alt+Tab back to the game, after typing in the price window). */
function restoreForeground(hwnd) {
  const a = load();
  if (!a || !hwnd) return false;
  try {
    return !!a.SetForegroundWindow(hwnd);
  } catch {
    return false;
  }
}

/**
 * CHAT MACRO (only with a hotkey set by the player): Enter, Ctrl+V, Enter — opens the chat, pastes the
 * command the app put in the clipboard and sends it. One player key = one message,
 * as Exile-UI does. Only called with PoE2 in the foreground.
 */
function sendChatPaste(heldAccelerator = '') {
  const a = load();
  if (!a) return false;
  const VK_RETURN = 0x0d;
  const VK_CONTROL = 0x11;
  const VK_V = 0x56;
  const KEYUP = 0x0002;
  // The hotkey's own modifiers may still be held: release them first, or the game gets Alt+Enter / Ctrl+Alt+V.
  for (const m of modifiersOf(heldAccelerator)) kb(a, MOD_VK[m], KEYUP);
  kb(a, VK_RETURN, 0);
  kb(a, VK_RETURN, KEYUP);
  kb(a, VK_CONTROL, 0);
  kb(a, VK_V, 0);
  kb(a, VK_V, KEYUP);
  kb(a, VK_CONTROL, KEYUP);
  kb(a, VK_RETURN, 0);
  kb(a, VK_RETURN, KEYUP);
  return true;
}

/** Number Windows increments on each copy (detects even the same copy repeated). */
function clipboardSequence() {
  const a = load();
  if (!a) return null;
  try {
    return a.GetClipboardSequenceNumber();
  } catch {
    return null;
  }
}

/** How long to wait for the copied item after the player lets go of the hotkey. */
const COPY_WAIT_MS = 1500;
/** Upper limit while the hotkey stays held (a stuck key must not keep the wait open forever). */
const COPY_HOLD_MAX_MS = 10000;

/**
 * Deadline of the wait for the item copied by a hotkey (price check, PoB2 comparison). While the player still holds the
 * hotkey's Ctrl/Alt/Shift the game may copy only when they are let go (debug.log: on a slow Ctrl → Shift → C the copy
 * came ~1 s later, or after the 1.5 s were over), so the 1.5 s start counting after the release. Only reads the keys.
 * @param {{ since: number, until: number }} pending
 * @returns {number}
 */
function copyDeadline(pending, accelerator, now = Date.now()) {
  const held = modifiersOf(accelerator).some((m) => isKeyDown(MOD_VK[m]));
  if (held && now - pending.since < COPY_HOLD_MAX_MS) return Math.max(pending.until, now + COPY_WAIT_MS);
  return pending.until;
}

/** Windows "repeat delay" setting (0 to 3) is 250 ms steps from 250 to 1000 ms; unknown = the longest. */
const SPI_GETKEYBOARDDELAY = 0x0016;
const REPEAT_DELAY_STEP_MS = 250;

/** How long a held key waits before Windows starts repeating it (Control Panel › Keyboard › Repeat delay). */
function keyRepeatDelayMs() {
  const a = load();
  const out = new Uint32Array(1);
  try {
    if (a && a.SystemParametersInfoW(SPI_GETKEYBOARDDELAY, 0, out, 0)) return (Math.min(out[0], 3) + 1) * REPEAT_DELAY_STEP_MS;
  } catch {
    /* falls through to the longest delay */
  }
  return 4 * REPEAT_DELAY_STEP_MS;
}

/**
 * Only READS whether a key is pressed right now (does not capture or block it: the game receives it normally).
 * Used for "hold ESC to open the Guide over the game".
 */
function isKeyDown(vk) {
  const a = load();
  if (!a) return false;
  try {
    return (a.GetAsyncKeyState(vk) & 0x8000) !== 0;
  } catch {
    return false;
  }
}

/**
 * Forwards to the game ONE key the player pressed (used by ESC: a quick tap
 * passes to the game normally; holding opens the Guide). Creates no new actions in the game.
 */
function sendKeyTap(vk) {
  const a = load();
  if (!a) return false;
  kb(a, vk, 0);
  kb(a, vk, 0x0002);
  return true;
}

/**
 * Ctrl + one key (e.g. Ctrl+F and Ctrl+V in the vendor search). Only called after the
 * player picks a search in the quick menu: one choice = this pair of keys in the interface.
 */
function sendCtrlTap(vk) {
  const a = load();
  if (!a) return false;
  const VK_CONTROL = 0x11;
  const KEYUP = 0x0002;
  kb(a, VK_CONTROL, 0);
  kb(a, vk, 0);
  kb(a, vk, KEYUP);
  kb(a, VK_CONTROL, KEYUP);
  return true;
}

/**
 * Calls `onChange` as soon as Windows reports that the foreground window changed (SetWinEventHook, EVENT_SYSTEM_FOREGROUND,
 * out of context: Windows only sends the notice to this process; nothing is injected into the game). The same signal
 * Exiled Exchange 2's overlay library uses: without it, hotkeys only came back on the next check (0–400 ms after the game
 * got focus), and a key pressed right after clicking the game or closing the Guide was lost.
 * Returns false when the hook is not available (the periodic check keeps working alone).
 */
let fgHook = null;
function watchForeground(onChange) {
  const a = load();
  if (!a || fgHook) return !!fgHook;
  try {
    const { koffi } = a;
    const user32 = koffi.load('user32.dll');
    const WinEventProc = koffi.proto('void __stdcall GdeWinEventProc(void* hook, uint32_t event, void* hwnd, int32_t idObject, int32_t idChild, uint32_t thread, uint32_t time)');
    const SetWinEventHook = user32.func('void* __stdcall SetWinEventHook(uint32_t min, uint32_t max, void* mod, GdeWinEventProc* cb, uint32_t pid, uint32_t tid, uint32_t flags)');
    const EVENT_SYSTEM_FOREGROUND = 0x0003;
    const WINEVENT_OUTOFCONTEXT = 0x0000;
    // Runs on the main thread's message loop: the work is deferred so the notice returns right away.
    const cb = koffi.register(() => setImmediate(onChange), koffi.pointer(WinEventProc));
    const hook = SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, null, cb, 0, 0, WINEVENT_OUTOFCONTEXT);
    if (!hook) {
      koffi.unregister(cb);
      return false;
    }
    fgHook = { hook, cb }; // kept referenced for the whole run (a collected callback would crash the process)
    return true;
  } catch (err) {
    console.warn('[win32] aviso de troca de janela indisponível:', err.message);
    return false;
  }
}

/** GetWindow: the next window below. */
const GW_HWNDNEXT = 2;
/** Safety limit when walking the desktop windows (a normal desktop has a few hundred). */
const MAX_WINDOWS = 20000;

/**
 * Stacking order of the app's own windows (read only): for each native handle (getNativeWindowHandle) its rank from the
 * top (0 = in front), -1 when not found, or null without Windows. Walks the top-level windows from the front.
 */
function windowZOrder(handles) {
  const a = load();
  if (!a || !handles.length) return null;
  try {
    const want = new Map(handles.map((b, i) => [b.length >= 8 ? b.readBigUInt64LE(0) : BigInt(b.readUInt32LE(0)), i]));
    const rank = handles.map(() => -1);
    let found = 0;
    for (let h = a.GetTopWindow(null), n = 0; h && n < MAX_WINDOWS && found < handles.length; h = a.GetWindow(h, GW_HWNDNEXT), n++) {
      const i = want.get(BigInt(a.koffi.address(h)));
      if (i !== undefined && rank[i] < 0) rank[i] = found++;
    }
    return rank;
  } catch {
    return null;
  }
}

/** Everything that sends a key or the focus to the game: refused while a recording mode remote command runs (input-guard.cjs). */
const INPUT_FUNCTIONS = ['focusGameWindow', 'restoreForeground', 'sendAdvancedCopy', 'copyItemForPrice', 'sendChatPaste', 'sendKeyTap', 'sendCtrlTap'];

module.exports = guardExports({ gameClientRect, windowZOrder, watchForeground, setExtraTitle, foregroundHandle, restoreForeground, focusGameWindow, copyItemForPrice, copyDeadline, COPY_WAIT_MS, modifiersOf, foregroundInfo, gameWindowExists, sendAdvancedCopy, clipboardSequence, sendChatPaste, isKeyDown, keyRepeatDelayMs, vkOf, sendKeyTap, sendCtrlTap }, INPUT_FUNCTIONS);
module.exports.INPUT_FUNCTIONS = INPUT_FUNCTIONS;
