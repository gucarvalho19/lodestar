'use strict';
// Is Path of Exile 2 the window in front, and is it open at all? Reads only the class and title of the foreground
// window (user32), finds the game window by its class, and asks Windows for the executable path of the open game
// (PROCESS_QUERY_LIMITED_INFORMATION: no memory access) to find its Client.txt. Nothing is sent to the game and the
// title is never logged (it is compared here and dropped).
// Ported from the Guia do Exilado (main/src/app/win32.cjs, MIT), removed in f66481b (D26); keys, clipboard, focus
// changes and window placement stayed out.
const fs = require('node:fs');

let api = null;

function load() {
  if (api !== null) return api;
  api = false;
  if (process.platform !== 'win32') return api;
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const kernel32 = koffi.load('kernel32.dll');
    api = {
      GetForegroundWindow: user32.func('void* __stdcall GetForegroundWindow()'),
      GetClassNameW: user32.func('int __stdcall GetClassNameW(void* hWnd, _Out_ uint16_t* buf, int max)'),
      GetWindowTextW: user32.func('int __stdcall GetWindowTextW(void* hWnd, _Out_ uint16_t* buf, int max)'),
      FindWindowW: user32.func('void* __stdcall FindWindowW(str16 cls, str16 title)'),
      GetWindowThreadProcessId: user32.func('uint32_t __stdcall GetWindowThreadProcessId(void* hWnd, _Out_ uint32_t* pid)'),
      OpenProcess: kernel32.func('void* __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)'),
      CloseHandle: kernel32.func('bool __stdcall CloseHandle(void* h)'),
      QueryFullProcessImageNameW: kernel32.func('bool __stdcall QueryFullProcessImageNameW(void* h, uint32_t flags, _Out_ uint16_t* buf, _Inout_ uint32_t* size)'),
    };
  } catch (err) {
    api = false;
    console.warn('[campanha] detecção da janela do jogo indisponível:', String(err?.message || err).slice(0, 120));
  }
  return api;
}

function readWide(fn, hwnd) {
  const buf = new Uint16Array(256);
  const len = fn(hwnd, buf, buf.length);
  return len > 0 ? String.fromCharCode(...buf.subarray(0, len)) : '';
}

// Browser and chat windows whose title may name the game.
const BROWSER_TITLE = /(google chrome|microsoft.{0,2}edge|mozilla firefox|brave|opera|vivaldi|chromium|\barc\b|youtube|twitch|discord|reddit|\bpáginas?\b|\bpages?\b)/i;
// Explorer opened on the game folder (also named "Path of Exile 2") and text editors are never the game.
const NOT_GAME_CLASS = /^(CabinetWClass|ExploreWClass|Notepad|Notepad\+\+|#32770)$/;

/** Pure: does this foreground window look like PoE2? Answers how it was recognized, or ''. */
function matchGame(className, title) {
  const t = String(title || '');
  const isPoeClass = className === 'POEWindowClass';
  if (isPoeClass && /path of exile 2/i.test(t)) return 'class+title';
  if (NOT_GAME_CLASS.test(String(className || ''))) return '';
  // A browser tab with the game name in its title is not the game (the real title is short, no browser brand).
  if (/^path of exile 2\b/i.test(t.trim()) && t.length <= 60 && !BROWSER_TITLE.test(t)) return 'title';
  // PoE class with an unexpected title (e.g. translated or empty). PoE1 is called just "Path of Exile".
  if (isPoeClass && !/^path of exile\s*$/i.test(t.trim())) return 'class';
  return '';
}

// Standalone, Steam, Epic.
const POE_EXE = /^pathofexile(_x64)?(steam|egs)?(_kg)?\.exe$/i;

function exePathOf(a, hwnd) {
  const pidBuf = [0];
  a.GetWindowThreadProcessId(hwnd, pidBuf);
  const pid = pidBuf[0];
  if (!pid) return '';
  const h = a.OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
  if (!h) return '';
  try {
    const buf = new Uint16Array(520);
    const size = [buf.length];
    return a.QueryFullProcessImageNameW(h, 0, buf, size) ? String.fromCharCode(...buf.subarray(0, size[0])) : '';
  } catch {
    return '';
  } finally {
    a.CloseHandle(h);
  }
}

// --- test mode -----------------------------------------------------------------------------------
// LODESTAR_FAKE_GAME (stripped from a packaged app, main/src/app/security.cjs): "focused", "running" or "closed", or the
// path of a text file holding one of those words, read on every check so a test can switch it while the app runs.
const FAKE_WORDS = new Set(['focused', 'running', 'closed']);

function fakeState() {
  const raw = process.env.LODESTAR_FAKE_GAME;
  if (!raw) return null;
  if (FAKE_WORDS.has(raw)) return raw;
  try {
    const word = fs.readFileSync(raw, 'utf8').trim().toLowerCase();
    return FAKE_WORDS.has(word) ? word : 'closed';
  } catch {
    return 'closed';
  }
}

// --- what the tracker asks -----------------------------------------------------------------------

/** 'win32' (real detection), 'fake' (test mode) or 'none' (not Windows, or koffi failed: nothing counts as the game). */
function detection() {
  if (fakeState()) return 'fake';
  return load() ? 'win32' : 'none';
}

function gameFocused() {
  const fake = fakeState();
  if (fake) return fake === 'focused';
  const a = load();
  if (!a) return false;
  try {
    const hwnd = a.GetForegroundWindow();
    if (!hwnd) return false;
    return !!matchGame(readWide(a.GetClassNameW, hwnd), readWide(a.GetWindowTextW, hwnd));
  } catch {
    return false;
  }
}

/** true/false, or null when it could not be checked. Finds the window by class only (the process is not opened). */
function gameRunning() {
  const fake = fakeState();
  if (fake) return fake !== 'closed';
  const a = load();
  if (!a) return null;
  try {
    return !!a.FindWindowW('POEWindowClass', null);
  } catch {
    return null;
  }
}

/** Install folder of the open game, from its executable path: finds installs outside the usual folders. */
function runningGameFolder() {
  if (fakeState()) return '';
  const a = load();
  if (!a) return '';
  try {
    const hwnd = a.FindWindowW('POEWindowClass', null);
    if (!hwnd) return '';
    const full = exePathOf(a, hwnd);
    const name = full.split(/[\\/]/).pop() || '';
    if (!POE_EXE.test(name)) return '';
    const title = readWide(a.GetWindowTextW, hwnd);
    // PoE1 (title "Path of Exile", no "2" in the path) is left out.
    if (/^path of exile\s*$/i.test(title.trim()) && !/path ?of ?exile ?2/i.test(full)) return '';
    return full.slice(0, full.length - name.length).replace(/[\\/]+$/, '');
  } catch {
    return '';
  }
}

module.exports = { matchGame, detection, gameFocused, gameRunning, runningGameFolder, FAKE_WORDS };
