'use strict';
/**
 * Gems over the game (Exile-UI Leveltracker_PobGemLinks / Leveltracker_PobGemCutting model, PoE2 only):
 * - omnikey on a skill or support gem: the active PoB2 build's gem setups next to the mouse, the copied gem marked;
 * - omnikey on an uncut gem: the build's groups with gems of that type, next to the game's gemcutting window.
 * A click on a group or a gem pastes its search into the game (Ctrl+F + Ctrl+V, same path as the F6 menu: one click =
 * one action). Q/E (Settings › Hotkeys) switch the skill set while the overlay is open; they are only read, never taken from the game. Nothing
 * is read from the screen: the gem comes from the copied item text and the groups from the player's own build file.
 */
const fs = require('node:fs');
const { BrowserWindow, screen, globalShortcut, clipboard, ipcMain } = require('electron');
const { foregroundInfo, sendCtrlTap, isKeyDown } = require('../app/win32.cjs');
const { parseSkillSets, isPobXml } = require('../pob/pob-build-data.cjs');
const shared = require('../app/shared.cjs');
const { dlog } = require('../app/debug-log.cjs');
const { PRELOAD } = require('../app/constants.cjs');
const { applyZoom, kindZoom } = require('./zoom.cjs');
const { placeOnGame, gameBounds } = require('./game-place.cjs');
const { watchClickOutside } = require('./click-outside.cjs');
const overlays = require('./overlays.cjs');
const overlayExclusive = require('./overlay-exclusive.cjs');
const overlayDrag = require('./overlay-drag.cjs');
const chat = require('../shortcuts/chat.cjs');
const itemWindow = require('./item-window.cjs');
const macroMenu = require('./macro-menu.cjs');
const regexMenu = require('./regex-menu.cjs');

/** Content size in page pixels (the renderer reports it); the window is this times the zoom. */
const gemsState = { visible: false, booting: false, width: 360, height: 220, mode: 'gem', cursor: null, token: 0, pending: 0, shownAt: 0 };
const MIN_SIZE = 60;
const MAX_SIZE = 1600;
const CURSOR_GAP = 24;
const EDGE = 10;
/** The page did not report its size in time: it is shown with the last size. */
const SHOW_FALLBACK_MS = 1500;
/**
 * Windows outside the one-at-a-time list (price, comparison, item popup, quick menus) are looked at this often while
 * this one is open (one showing up closes this); the listed overlays close this through overlay-exclusive.cjs.
 */
const OTHERS_TICK_MS = 200;
/** Exile-UI gemcutting window place: x = center − 0.535·height − panel width, y = 0.1125·height. */
const CUT_X_PER_HEIGHT = 0.535;
const CUT_Y = 0.1125;
/** Game search field limit (the renderer already splits longer searches). */
const SEARCH_LIMIT = 250;
/** Same waits as the F6 menu (tested in game: 15 ms before Ctrl+F, 45 ms before Ctrl+V). */
const PASTE_WAIT_BEFORE_FIND = 15;
const PASTE_WAIT_BEFORE_PASTE = 45;
/** Build files bigger than this are not read (same limit as pob/pob-ipc.cjs). */
const MAX_BUILD_BYTES = 16 * 1024 * 1024;
const VK_CONTROL = 0x11;
const VK_ALT = 0x12;

/** Keys that switch the skill set while the overlay is open (Settings › Hotkeys; read, never taken from the game). */
function setKeys() {
  const hk = shared.config?.hotkeys || {};
  return overlayExclusive.overlayKeys({ prev: hk.gemSetPrev ?? 'Q', next: hk.gemSetNext ?? 'E' });
}
let stopSetKeys = null;
let escBound = false;
let stopOutsideWatch = null;
/** Last build file checked by the omnikey route: read again only when the file changes. */
let buildCheck = { key: '', ok: false };
let othersTimer = null;
let showFallback = null;

/** A PoB2 build the player added (Upgrader › My builds) whose file is still there. */
function hasBuild() {
  const profiles = Array.isArray(shared.config?.pob?.profiles) ? shared.config.pob.profiles : [];
  return profiles.some((p) => {
    if (!p || typeof p.xmlPath !== 'string' || !p.xmlPath) return false;
    try {
      return fs.existsSync(p.xmlPath);
    } catch {
      return false;
    }
  });
}

/** The omnikey routes are on only with the feature on and a build to show (without one the normal item popup opens). */
function routeEnabled() {
  return shared.config?.gems?.enabled !== false && hasBuild();
}

/** Build the overlay shows (same choice as buildData in pob/pob-ipc.cjs): the active one, else the first with a file. */
function activeProfile() {
  const pob = shared.config?.pob || {};
  const list = Array.isArray(pob.profiles) ? pob.profiles.filter((p) => p && typeof p.xmlPath === 'string' && p.xmlPath) : [];
  const id = String(pob.activeProfileId || '');
  return list.find((p) => p.id === id) || list[0] || null;
}

/**
 * The active build reads and has at least one gem group: only then the omnikey takes the gem copy (otherwise the normal
 * item popup opens). The file is read again only when its size or date changes.
 */
function buildHasGroups() {
  const profile = activeProfile();
  if (!profile) return false;
  try {
    const st = fs.statSync(profile.xmlPath);
    const key = `${profile.xmlPath}|${st.size}|${st.mtimeMs}`;
    if (key === buildCheck.key) return buildCheck.ok;
    let ok = false;
    if (st.size <= MAX_BUILD_BYTES) {
      const xml = fs.readFileSync(profile.xmlPath, 'utf8');
      ok = isPobXml(xml) && parseSkillSets(xml).some((set) => set.groups.length > 0);
    }
    buildCheck = { key, ok };
    if (!ok) dlog('gemas: build sem grupos', { tamanho: st.size });
    return ok;
  } catch (err) {
    dlog('gemas: build não lida', { code: err?.code || 'erro' });
    return false;
  }
}

function createGemsWindow() {
  overlayDrag.unpin('gems'); // a pin saved by an older version or a previous session does not carry over
  shared.gemsWin = new BrowserWindow({
    width: gemsState.width,
    height: gemsState.height,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    fullscreenable: false,
    backgroundColor: '#00000000',
    webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  shared.gemsWin.setAlwaysOnTop(true, 'screen-saver');
  // Own origin: Chromium zoom is per origin (another overlay's zoom would change this one).
  shared.gemsWin.loadURL(overlays.overlayUrl('gems', 'gems'));
  shared.gemsWin.webContents.on('did-finish-load', () => applyZoom(shared.gemsWin));
  shared.gemsWin.on('closed', () => {
    shared.gemsWin = null;
    if (gemsState.visible || gemsState.pending) closeGems();
  });
}

function windowSize() {
  const z = kindZoom('gems');
  return { width: Math.round(gemsState.width * z), height: Math.round(gemsState.height * z) };
}

/** Gem setup: next to the mouse where the gem was copied (right side, or left when there is no room). */
function placeByCursor(size) {
  const c = gemsState.cursor || screen.getCursorScreenPoint();
  const { workArea } = screen.getDisplayNearestPoint(c);
  const h = Math.min(size.height, workArea.height - EDGE * 2);
  let x = c.x + CURSOR_GAP;
  if (x + size.width > workArea.x + workArea.width - EDGE) x = c.x - size.width - CURSOR_GAP;
  let y = c.y - Math.round(h / 3);
  x = Math.max(workArea.x + EDGE, Math.min(x, workArea.x + workArea.width - size.width - EDGE));
  y = Math.max(workArea.y + EDGE, Math.min(y, workArea.y + workArea.height - h - EDGE));
  shared.gemsWin.setBounds({ x: Math.round(x), y: Math.round(y), width: size.width, height: h });
}

/** Gemcutting: right edge on the left of the game's gemcutting window, as Exile-UI places it. */
function placeByGemcutting(size) {
  const ref = gameBounds() || screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds;
  const fx = ref.width > 0 ? 0.5 - (CUT_X_PER_HEIGHT * ref.height) / ref.width : 0.5;
  placeOnGame(shared.gemsWin, { fx, fy: CUT_Y, anchor: 'top-right', ...size });
}

/** Where the player dragged it (kept inside the screen); never dragged: next to the mouse or the gemcutting window. */
function placeGemsWindow() {
  if (!shared.gemsWin || shared.gemsWin.isDestroyed()) return;
  const size = windowSize();
  const saved = overlayDrag.savedPos('gems');
  if (saved) shared.gemsWin.setBounds(overlayDrag.clampToScreen(saved.x, saved.y, size.width, size.height));
  else if (gemsState.mode === 'uncut') placeByGemcutting(size);
  else placeByCursor(size);
}

/** Drag by the top bar: the window follows the cursor until the button is released; the place is saved. */
const drag = overlayDrag.createWindowDrag({ getWin: () => shared.gemsWin, onMoved: (b) => overlayDrag.savePos('gems', b) });

/** Pinned by the player: only ×, unpinning or a new gem copy change it (no click outside, Esc, other window or focus loss). */
function isGemsPinned() {
  return overlayDrag.isPinnedCfg('gems');
}

/** Thumbtack (the card's pin button; also the recording mode's pin gems): Esc is let go to the game while pinned. */
function setGemsPinned(on) {
  overlayDrag.setPinned('gems', on);
  syncEscBinding();
}

/** Closes the quick menus and the item popup: one overlay of ours at a time next to the mouse. */
function closeOtherMenus() {
  if (macroMenu.isMacroOpen()) macroMenu.closeMacroMenu();
  if (regexMenu.isRegexOpen()) regexMenu.closeRegexMenu();
  itemWindow.hideItem();
}

async function openGems(payload) {
  if (gemsState.booting) return dlog('gemas: cópia ignorada', { motivo: 'abrindo' });
  overlayExclusive.closeOthers('gems');
  if (!shared.gemsWin || !shared.gemsWin.__ready) {
    gemsState.booting = true;
    let ok = false;
    try {
      if (!shared.gemsWin) createGemsWindow();
      ok = await overlays.whenOverlayReady(shared.gemsWin, '.gems');
    } finally {
      gemsState.booting = false;
    }
    if (!ok || !shared.gemsWin) return dlog('gemas: janela não abriu', { pronto: ok });
    if (shared.config?.gems?.enabled === false) return dlog('gemas: janela não abriu', { motivo: 'desligado' });
  }
  closeOtherMenus();
  gemsState.mode = payload.mode;
  gemsState.token += 1;
  gemsState.pending = gemsState.token;
  // Shown when the page says its new size (no flash of the previous gem); the fallback shows it anyway.
  clearTimeout(showFallback);
  showFallback = setTimeout(() => showNow(gemsState.token), SHOW_FALLBACK_MS);
  overlays.send(shared.gemsWin, 'gems:show', { ...payload, token: gemsState.token });
  dlog('gemas: aberto', { modo: payload.mode });
}

function showNow(token) {
  if (!gemsState.pending || token !== gemsState.pending || !shared.gemsWin || shared.gemsWin.isDestroyed()) return;
  clearTimeout(showFallback);
  showFallback = null;
  gemsState.pending = 0;
  // Another overlay may have opened while this window was loading: one at a time.
  overlayExclusive.closeOthers('gems');
  placeGemsWindow();
  shared.gemsWin.showInactive();
  const wasVisible = gemsState.visible;
  gemsState.visible = true;
  gemsState.shownAt = Date.now();
  if (!wasVisible) startWhileOpen();
}

/** Keys, click outside and the other overlays are only watched while the overlay is open. */
function startWhileOpen() {
  stopOutsideWatch?.();
  stopOutsideWatch = watchClickOutside(
    () => shared.gemsWin,
    () => {
      if (isGemsPinned()) return;
      dlog('gemas: fechou sozinho', { motivo: 'clique fora' });
      closeGems();
    },
  );
  stopSetKeys?.();
  stopSetKeys = overlayExclusive.watchKeyPresses(setKeys(), setKeysActive, (k) => overlays.send(shared.gemsWin, 'gems:key', k));
  syncEscBinding();
  watchOtherOverlays();
}

/**
 * Without the app's ESC menu (window.escMenu off) Esc closes the overlay through its own shortcut. Pinned, the shortcut is
 * let go so Esc reaches the game as usual (a global shortcut would take it from the game).
 */
function syncEscBinding() {
  const want = gemsState.visible && shared.config?.window?.escMenu === false && !isGemsPinned();
  if (want && !escBound) {
    try {
      escBound = globalShortcut.register('Escape', closeGems);
    } catch {
      /* key already taken */
    }
  } else if (!want && escBound) unbindEsc();
}

function unbindEsc() {
  if (escBound) {
    try {
      globalShortcut.unregister('Escape');
    } catch {
      /* ignore */
    }
  }
  escBound = false;
}

/** One press = one switch (key-down edge; a held Q/E does nothing more), only with the overlay up and PoE2 in front. */
function setKeysActive() {
  return gemsState.visible && !!shared.lastFg?.poeFocused && !isKeyDown(VK_CONTROL) && !isKeyDown(VK_ALT) && cursorOverGems();
}

/** Q/E also reach the game (they are read, not taken): they switch the set only with the mouse on the panel, like the tree's bar. */
function cursorOverGems() {
  const win = shared.gemsWin;
  if (!win || win.isDestroyed()) return false;
  const p = screen.getCursorScreenPoint();
  const b = win.getBounds();
  return p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
}

/**
 * Windows that, when they show up, close this one (not the HUD, the timer/notes widgets, the price preview or the
 * overlays of the one-at-a-time list, which close this themselves).
 */
function otherOverlays() {
  return overlays
    .namedWindows()
    .filter(([name]) => !['main', 'hud', 'gems', 'price-tip'].includes(name) && !name.startsWith('widget-') && !overlayExclusive.isRegistered(name));
}

function watchOtherOverlays() {
  clearInterval(othersTimer);
  // Overlays already on screen (zone layouts the player left open) do not count until they hide and show again.
  const before = new Set(otherOverlays().filter(([, w]) => w.isVisible()).map(([name]) => name));
  othersTimer = setInterval(() => {
    for (const [name, w] of otherOverlays()) {
      if (!w.isVisible()) before.delete(name);
      // Pinned: windows that show up meanwhile count as already there (unpinning does not close it a moment later).
      else if (isGemsPinned()) before.add(name);
      else if (!before.has(name)) {
        dlog('gemas: fechou sozinho', { motivo: 'outra janela', janela: name });
        return closeGems();
      }
    }
  }, OTHERS_TICK_MS);
}

function closeGems() {
  const wasOpen = gemsState.visible || !!gemsState.pending;
  gemsState.visible = false;
  gemsState.pending = 0;
  clearTimeout(showFallback);
  showFallback = null;
  if (!wasOpen) return;
  stopOutsideWatch?.();
  stopOutsideWatch = null;
  clearInterval(othersTimer);
  othersTimer = null;
  stopSetKeys?.();
  stopSetKeys = null;
  unbindEsc();
  drag.cancel();
  if (shared.gemsWin && !shared.gemsWin.isDestroyed()) shared.gemsWin.hide();
  overlayDrag.unpin('gems');
}

/** Omnikey route 'gem' (app/item-route.cjs): takes the copy only when the active build has gem groups to show. */
function onGemCopied(_text, parsed) {
  if (!buildHasGroups()) return false;
  gemsState.cursor = screen.getCursorScreenPoint();
  const gem = { name: String(parsed.name || ''), support: !!parsed.support, level: parsed.level ?? null, lang: parsed.lang === 'pt' ? 'pt' : 'en' };
  openGems({ mode: 'gem', gem }).catch((err) => dlog('gemas: erro', { msg: err.message }));
  return true;
}

/** Omnikey route 'uncutGem': skill, support or spirit, with its level (same build check as onGemCopied). */
function onUncutCopied(_text, parsed) {
  if (!buildHasGroups()) return false;
  gemsState.cursor = screen.getCursorScreenPoint();
  const type = ['skill', 'support', 'spirit'].includes(parsed.type) ? parsed.type : 'skill';
  openGems({ mode: 'uncut', uncut: { type, level: parsed.level ?? null, lang: parsed.lang === 'pt' ? 'pt' : 'en' } }).catch((err) => dlog('gemas: erro', { msg: err.message }));
  return true;
}

/** Only a plain search made by the page: one line, within the game's limit. */
function validSearch(text) {
  return typeof text === 'string' && text.length > 0 && text.length <= SEARCH_LIMIT && !/[\u0000-\u001f\u007f]/.test(text);
}

/** One click = the search goes to the clipboard and into the game's search field (Ctrl+F, Ctrl+V), as the F6 menu. */
async function pasteSearch(text) {
  if (!gemsState.visible) return;
  // The page never sends a search over the limit (it shows a warning instead); anything else is refused here.
  if (!validSearch(text)) return dlog('gemas: busca recusada', { tamanho: typeof text === 'string' ? text.length : 0 });
  shared.suppressClipUntil = Date.now() + 2000;
  // A chat message sent just before must not put the old clipboard back over the search.
  chat.cancelClipRestore();
  try {
    await clipboard.writeText(text);
  } catch (err) {
    dlog('gemas: erro ao copiar', { msg: String(err?.message || err) });
    return;
  }
  dlog('gemas: busca colada', { tamanho: text.length });
  // The game is checked again right before each key, so the keys never go to another window.
  if (!foregroundInfo().poeFocused) return;
  setTimeout(() => {
    if (!foregroundInfo().poeFocused) return dlog('gemas: jogo perdeu o foco antes de colar');
    sendCtrlTap(0x46);
    setTimeout(() => {
      if (!foregroundInfo().poeFocused) return dlog('gemas: jogo perdeu o foco antes de colar');
      sendCtrlTap(0x56);
    }, PASTE_WAIT_BEFORE_PASTE);
  }, PASTE_WAIT_BEFORE_FIND);
}

function registerGemsIpc() {
  ipcMain.on('gems:pick', (_e, text) => {
    pasteSearch(text).catch((err) => dlog('gemas: erro', { msg: err.message }));
  });
  ipcMain.on('gems:close', () => closeGems());
  ipcMain.on('gems:drag-start', () => drag.start());
  ipcMain.on('gems:drag-end', () => drag.end());
  ipcMain.on('gems:pin', (_e, on) => setGemsPinned(on));
  // Settings › Overlays "Restore": back to the place next to the mouse or the gemcutting window.
  ipcMain.on('gems:reset-position', () => {
    overlayDrag.resetPos('gems');
    if (gemsState.visible) placeGemsWindow();
  });
  ipcMain.on('gems:size', (_e, width, height, token) => {
    gemsState.width = Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.round(Number(width) || gemsState.width)));
    gemsState.height = Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.round(Number(height) || gemsState.height)));
    if (!shared.gemsWin || shared.gemsWin.isDestroyed()) return;
    if (gemsState.pending && Number(token) === gemsState.pending) showNow(gemsState.pending);
    else if (gemsState.visible && !drag.isDragging()) placeGemsWindow();
  });
}

/** Overlay size changed in Settings: new zoom and window size, in its place. */
function resizeGemsWindow() {
  if (!shared.gemsWin || shared.gemsWin.isDestroyed()) return;
  applyZoom(shared.gemsWin);
  if (gemsState.visible) placeGemsWindow();
}

function isGemsOpen() {
  return gemsState.visible || !!gemsState.pending;
}

/** The card is really on screen (not only waiting for its content). */
function isGemsShown() {
  return gemsState.visible;
}

// isShown: a card still loading counts as open (Esc cancels it) but not as on screen, so that Esc still reaches the game.
overlayExclusive.registerOverlay('gems', { isOpen: isGemsOpen, close: closeGems, isPinned: isGemsPinned, isShown: isGemsShown });

Object.assign(exports, { onGemCopied, onUncutCopied, routeEnabled, closeGems, isGemsOpen, isGemsShown, isGemsPinned, setGemsPinned, resizeGemsWindow, registerGemsIpc });
