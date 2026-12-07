'use strict';
/**
 * What OBS needs to show the Guide (server in obs-server.cjs).
 *
 * Every window of the app records its own page (rrweb: DOM, styles and every change) while OBS is connected and the
 * window is on screen; the OBS page replays it live at the same place and in the same stacking order. There is no list
 * of windows: any window that loads the app's own page shows up by itself, so a new screen needs nothing here.
 */
const os = require('node:os');
const { app, BrowserWindow, screen, ipcMain } = require('electron');
const { isKeyDown, windowZOrder } = require('../app/win32.cjs');
const { ObsServer } = require('./obs-server.cjs');
const shared = require('../app/shared.cjs');
const { DRAG_MS, RENDERER_DIR, DEV_URL } = require('../app/constants.cjs');
const { dlog } = require('../app/debug-log.cjs');
const overlays = require('../windowing/overlays.cjs');
const widgets = require('../windowing/widgets.cjs');

/** How often OBS checks which windows are on screen and where. */
const TICK_MS = 200;
/** A window that was told to record but sent nothing yet is asked again (its page may not have been listening). */
const ASK_AGAIN_MS = 1000;
/** Windows 11 (build 22000+) rounds the corners of normal windows; OBS draws the app with the same corners. */
const WIN11_CORNER = 8;
const ROUNDED_WINDOWS = process.platform === 'win32' && Number(os.release().split('.')[2]) >= 22000;

/** Turns the OBS server on/off according to Settings → Streaming (OBS). */
function syncObsServer(prev) {
  const c = shared.config?.obs;
  const want = !!(c?.enabled && c?.key);
  const port = Number(c?.port) || 47631;
  if (!shared.obs) return;
  if (!want) {
    shared.obs.stop();
    stopObsMirror();
    return;
  }
  if (!shared.obs.running || shared.obs.port !== port || prev?.obs?.key !== c.key || shared.obs.error) shared.obs.start(port);
  startObsMirror();
}

let obsTimer = null;

/**
 * Per window (by id): its layer name in OBS, whether it is recording ("on"), whether its 1st full frame arrived ("got";
 * until then OBS keeps it hidden, no flash of an old screen), the last position sent and when it was last asked/pushed.
 * @type {Map<number, {name: string, on: boolean, got: boolean, sent: string, z: number, askedAt: number, pushAt: number}>}
 */
const recs = new Map();
const hooked = new WeakSet();

function stateOf(win) {
  let st = recs.get(win.id);
  if (!st) {
    st = { name: win === shared.mainWin ? 'main' : 'w' + win.id, on: false, got: false, sent: '', z: 1, askedAt: 0, pushAt: 0 };
    recs.set(win.id, st);
  }
  return st;
}

/** Only the app's own pages go to OBS: never a website (trade login), the splash or anything else. */
function isAppPage(win) {
  let u;
  try {
    u = new URL(win.webContents.getURL());
  } catch {
    return false;
  }
  if (u.protocol === 'gde:') return true;
  if (u.protocol === 'file:') {
    const file = decodeURIComponent(u.pathname).replace(/^\//, '').toLowerCase();
    return file.startsWith(RENDERER_DIR.replace(/\\/g, '/').toLowerCase() + '/');
  }
  if (!DEV_URL) return false;
  const dev = new URL(DEV_URL);
  const devHost = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) || /^[a-z0-9-]+\.localhost$/.test(u.hostname);
  return u.protocol === dev.protocol && u.port === dev.port && devHost;
}

/** HUD in OBS: whenever it is turned on, game open or not (author's rule). Only the player's "hide outside the campaign" still counts. */
function hudWanted() {
  const h = shared.config?.hud || {};
  if (h.enabled === false) return false;
  return !(h.hideOutsideCampaign !== false && shared.game.hasArea && !shared.game.campaign);
}

function widgetKind(win) {
  for (const [kind, w] of Object.entries(shared.widgetWins)) if (w === win) return kind;
  return '';
}

/**
 * Solid background of a window: only the app has one; every other window is transparent over the game and its page
 * paints what it needs. (Electron reports a transparent window as "#000000", so the color alone cannot tell.)
 */
function solidBackground(win) {
  return win === shared.mainWin ? String(win.getBackgroundColor() || '') : '';
}

/**
 * Where a window is in OBS, or null when OBS does not show it. HUD, timer and notes show whenever they are on (even
 * hidden on screen); every other window shows exactly while it is on screen; the app left behind the game does not.
 */
function obsPlace(win) {
  if (!win || win.isDestroyed() || !isAppPage(win)) return null;
  const kind = widgetKind(win);
  if (win === shared.hudWin) {
    if (!hudWanted()) return null;
  } else if (kind) {
    if (!widgets.widgetHasContent(kind)) return null;
  } else if (!win.isVisible() || win.isMinimized()) return null;
  if (win === shared.mainWin && behindGame(win)) return null;
  const round = win === shared.mainWin && ROUNDED_WINDOWS && !win.isMaximized() && !win.isFullScreen() ? WIN11_CORNER : 0;
  return { bounds: win.getBounds(), round, bg: solidBackground(win) };
}

/**
 * The app left open behind the game: Windows still calls it visible, but the player does not see it, so OBS must not
 * draw it over the game. Behind = game in front and the app on the monitor the player is playing on (where the mouse is).
 */
function behindGame(win) {
  if (!shared.lastFg?.poeFocused || shared.overGame) return false;
  const appDisplay = screen.getDisplayMatching(win.getBounds()).id;
  return appDisplay === screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id;
}

/** Sends one window's position, size and order to OBS (only when they changed). */
function sendLayer(st, { bounds: b, round, bg }, z, d) {
  const rect = { x: b.x - d.x, y: b.y - d.y, w: b.width, h: b.height };
  const key = JSON.stringify(rect) + '|' + z + '|' + round + '|' + bg;
  st.z = z;
  if (st.sent === key) return;
  shared.obs.setLayer(st.name, rect, z, { round, bg });
  st.sent = key;
}

/** Window being dragged/resized: OBS follows the position right away (~60 times a second), not every 200 ms. */
function obsPushWindow(win) {
  if (!shared.obs?.running || !shared.obs.hasClients || win.isDestroyed()) return;
  const st = recs.get(win.id);
  const place = st?.got && obsPlace(win);
  if (!place) return;
  const now = Date.now();
  if (now - st.pushAt < DRAG_MS) return;
  st.pushAt = now;
  sendLayer(st, place, st.z, screen.getPrimaryDisplay().bounds);
}

/** Follows every window of the app on its own: moving, resizing, showing and reloading its page. */
function hook(win) {
  if (hooked.has(win)) return;
  hooked.add(win);
  const push = () => obsPushWindow(win);
  win.on('move', push);
  win.on('resize', push);
  win.on('show', () => obsMirrorTick());
  // A reloaded page stopped recording: the next check asks it again.
  win.webContents.on('did-finish-load', () => {
    const st = recs.get(win.id);
    if (st) Object.assign(st, { on: false, got: false });
  });
}

/** Windows cursor over the mirrored app: real mouse position (not the recorded one), sent only while the app is open. */
let obsCursorTimer = null;

let obsCursorLast = '';

function obsCursorTick() {
  const main = shared.mainWin;
  if (!shared.obs?.running || !shared.obs.hasClients || !main || main.isDestroyed() || !recs.get(main.id)?.on) return;
  const p = screen.getCursorScreenPoint();
  const b = main.getBounds();
  const inside = p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
  const down = inside && isKeyDown(0x01);
  const fx = Math.round(((p.x - b.x) / b.width) * 10000) / 10000;
  const fy = Math.round(((p.y - b.y) / b.height) * 10000) / 10000;
  const key = inside + '|' + fx + '|' + fy + '|' + down;
  if (key === obsCursorLast) return;
  obsCursorLast = key;
  shared.obs.publishCursor({ i: inside, x: fx, y: fy, d: down });
}

function obsCursor(on) {
  if (on && !obsCursorTimer) obsCursorTimer = setInterval(obsCursorTick, DRAG_MS);
  else if (!on && obsCursorTimer) {
    clearInterval(obsCursorTimer);
    obsCursorTimer = null;
    obsCursorLast = '';
  }
}

/** Turns a window's recording on/off; while on and nothing arrived yet, asks again now and then. */
function setRec(win, st, on) {
  const now = Date.now();
  if (st.on === on) {
    if (on && !st.got && now - st.askedAt > ASK_AGAIN_MS) {
      st.askedAt = now;
      overlays.send(win, 'obs:app-view', true);
    }
    return;
  }
  Object.assign(st, { on, got: false, askedAt: now });
  if (win === shared.mainWin) {
    obsCursor(on);
    dlog('obs-app', { ligado: on });
  }
  overlays.send(win, 'obs:app-view', on);
}

function startObs() {
  // OBS Browser Source: local server on 127.0.0.1 only, off by default.
  shared.obs = new ObsServer(() => shared.config, dlog);
  shared.obs.rendererDir = RENDERER_DIR;
  // New OBS client: every recording window sends a full frame of its page (later events are only changes).
  shared.obs.onConnect = () => {
    for (const [id, st] of recs) if (st.on) overlays.send(BrowserWindow.fromId(id), 'obs:app-snapshot', null);
  };
  app.on('browser-window-created', (_e, win) => hook(win));
  syncObsServer(null);
}

function startObsMirror() {
  if (!obsTimer) obsTimer = setInterval(obsMirrorTick, TICK_MS);
}

function stopObsMirror() {
  obsCursor(false);
  for (const [id, st] of recs) if (st.on) overlays.send(BrowserWindow.fromId(id), 'obs:app-view', false);
  recs.clear();
  if (obsTimer) clearInterval(obsTimer);
  obsTimer = null;
}

/** OBS layer order: the real stacking order of the windows on screen; without it, the app below and the rest above. */
function layerOrder(wins) {
  const rank = windowZOrder(wins.map((w) => w.getNativeWindowHandle()));
  return wins.map((w, i) => {
    if (rank && rank[i] >= 0) return wins.length - rank[i];
    return w === shared.mainWin ? 1 : 2 + i;
  });
}

/** Only position, size, order and visibility: each window sends its own content (recorded page). */
function obsMirrorTick() {
  if (!shared.obs?.running) return;
  try {
    const d = screen.getPrimaryDisplay().bounds;
    const connected = shared.obs.hasClients;
    if (connected) shared.obs.setScreen(d.width, d.height);
    const wins = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && isAppPage(w));
    const order = connected ? layerOrder(wins) : [];
    const seen = new Set();
    wins.forEach((win, i) => {
      hook(win);
      seen.add(win.id);
      const st = stateOf(win);
      const place = obsPlace(win);
      setRec(win, st, !!place && connected);
      // Hidden until the first frame of the new recording: otherwise OBS flashes the screen from the last time.
      if (!place || !st.got) {
        shared.obs.hideLayer(st.name);
        st.sent = '';
        return;
      }
      if (connected) sendLayer(st, place, order[i], d);
    });
    // Closed windows (menus and popups are created on demand): their layer goes away in OBS too.
    for (const [id, st] of recs) {
      if (seen.has(id)) continue;
      shared.obs.removeLayer(st.name);
      recs.delete(id);
    }
  } catch (err) {
    dlog('obs-mirror', { error: String(err?.message || err).slice(0, 120) });
  }
}

function registerObsIpc() {
  ipcMain.on('obs:app-event', (e, payload) => {
    if (!shared.obs?.running || !payload || typeof payload !== 'object') return;
    const win = BrowserWindow.fromWebContents(e.sender);
    const st = win && recs.get(win.id);
    if (!st?.on) return;
    shared.obs.publishApp(st.name, String(payload.base || ''), payload.event);
    // First full frame of this recording: the layer may show now.
    if (payload.event?.type === 2 && !st.got) {
      st.got = true;
      obsMirrorTick();
    }
  });
  ipcMain.handle('obs:status', () => ({ running: !!shared.obs?.running, port: shared.obs?.port || 0, error: shared.obs?.error || '' }));
}

Object.assign(exports, { startObs, stopObsMirror, syncObsServer, registerObsIpc });
