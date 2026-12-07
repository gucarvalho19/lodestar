'use strict';
/**
 * What each recording mode command does in the app (rec-commands.cjs parses them; docs/decisoes.md D9). Display only:
 * every action calls the same open/close function the player's key or click uses, with the same conditions (feature on,
 * PoE2 in the foreground...); a refused condition is reported, never worked around.
 * Nothing here sends a key, a click or the focus to the game, copies an item, pastes a search or sends a chat macro; and
 * while a remote command runs win32.cjs refuses all of that anyway (app/input-guard.cjs).
 */
const shared = require('../app/shared.cjs');
const { foregroundInfo } = require('../app/win32.cjs');
const { dlog } = require('../app/debug-log.cjs');
const { HELP } = require('./rec-commands.cjs');
const hotkeys = require('../shortcuts/hotkeys.cjs');
const overlays = require('../windowing/overlays.cjs');
const overlayDrag = require('../windowing/overlay-drag.cjs');
const mainWindow = require('../windowing/main-window.cjs');
const priceWindow = require('../windowing/price-window.cjs');
const layoutWindow = require('../windowing/layout-window.cjs');
const gemsWindow = require('../windowing/gems-window.cjs');
const treeWindow = require('../windowing/tree-window.cjs');
const stashWindow = require('../windowing/stash-window.cjs');
const runesWindow = require('../windowing/runes-window.cjs');

/** How long a command waits to report that an overlay really opened (the first opening creates the window: up to ~6 s). */
const OPEN_WAIT_MS = 7000;
const CLOSE_WAIT_MS = 1000;
const POLL_MS = 50;

/**
 * Overlays over the game. open: the function the player's key calls (toggle when closed); feature: config.<feature>.enabled.
 * pin: the same thumbtack the overlay's own button sets (config.<kind>.pinned); pinWhileOpen: the pin only lasts while open.
 * keys: channel the overlay already listens to for its previous/next keys (tree:key, gems:key).
 */
const OVERLAYS = {
  layouts: { label: 'layouts', feature: 'layouts', isOpen: () => layoutWindow.isLayoutsOpen(), open: () => layoutWindow.toggleLayouts(), close: () => layoutWindow.closeLayouts(), isPinned: () => layoutWindow.isLayoutsPinned(), pin: (on) => overlayDrag.setPinned('layouts', on), pinWhileOpen: true },
  tree: { label: 'árvore', feature: 'tree', isOpen: () => treeWindow.isTreeOpen(), open: () => treeWindow.toggleTree(), close: () => treeWindow.closeTree(), isPinned: () => shared.config?.tree?.pinned === true, pin: (on) => overlayDrag.setPinned('tree', on), keys: { channel: 'tree:key', win: () => shared.treeWin } },
  stash: { label: 'preços do baú', feature: 'stash', isOpen: () => stashWindow.isStashOpen(), open: () => void stashWindow.showStash().catch((err) => dlog('baú: erro', { msg: err.message })), close: () => stashWindow.hideStash() },
  runes: { label: 'runas', feature: 'runes', isOpen: () => runesWindow.isRunesOpen(), open: () => runesWindow.toggleRunes(), close: () => runesWindow.closeRunes(), isPinned: () => runesWindow.isRunesPinned(), pin: (on) => overlayDrag.setPinned('runes', on), pinWhileOpen: true },
  // Opens only from the omnikey on a gem (an item copy by the player): here only close, pin and the set keys.
  gems: { label: 'gemas', feature: 'gems', isOpen: () => gemsWindow.isGemsShown(), close: () => gemsWindow.closeGems(), isPinned: () => gemsWindow.isGemsPinned(), pin: (on) => gemsWindow.setGemsPinned(on), pinWhileOpen: true, keys: { channel: 'gems:key', win: () => shared.gemsWin } },
  // Opens only from the player's price hotkey (it copies the item): here only close.
  price: { label: 'janela de preço', isOpen: () => priceWindow.isPriceVisible(), close: () => priceWindow.hidePrice() },
};

const ok = (msg, data) => ({ ok: true, msg, ...(data ? { data } : {}) });
const no = (error) => ({ ok: false, error });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(test, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (test()) return true;
    await sleep(POLL_MS);
  }
  return test();
}

const winVisible = (w) => !!w && !w.isDestroyed() && w.isVisible();
const gameFocused = () => !!foregroundInfo().poeFocused;
const featureOff = (o) => !!o.feature && shared.config?.[o.feature]?.enabled === false;

/* ---------- Overlays ---------- */

/** Starts the opening synchronously (inside the remote lock) and returns the wait for the result. */
function openOverlay(o) {
  if (o.isOpen()) return ok(`${o.label}: já estava aberto`);
  if (!o.open) return no(`${o.label}: não abre por comando`);
  if (featureOff(o)) return no(`${o.label}: função desligada nas Configurações`);
  // The same condition the key has (the open function checks it again): never shown over another program.
  if (!gameFocused()) return no(`${o.label}: o PoE2 não está em primeiro plano (o overlay só abre com o jogo na frente)`);
  o.open();
  return waitFor(o.isOpen, OPEN_WAIT_MS).then((opened) => (opened ? ok(`${o.label}: aberto`) : no(`${o.label}: pedido feito, mas não abriu (jogo perdeu o foco ou a janela demorou; veja o debug.log)`)));
}

function closeOverlay(o) {
  if (!o.isOpen()) return ok(`${o.label}: já estava fechado`);
  o.close();
  return waitFor(() => !o.isOpen(), CLOSE_WAIT_MS).then((closed) => (closed ? ok(`${o.label}: fechado`) : no(`${o.label}: não fechou`)));
}

function pinOverlay(o, on) {
  if (!o.pin) return no(`${o.label}: não tem pino`);
  if (o.pinWhileOpen && !o.isOpen()) return no(`${o.label}: abra antes (o pino só vale com o overlay aberto)`);
  if (o.isPinned() === on) return ok(`${o.label}: já estava ${on ? 'fixado' : 'solto'}`);
  o.pin(on);
  return ok(`${o.label}: ${on ? 'fixado' : 'solto'}`);
}

/** Previous/next of an open overlay, through the channel its own keys already use (no key is sent anywhere). */
function stepOverlay(o, dir) {
  if (!o.keys) return no(`${o.label}: sem anterior/próximo`);
  const win = o.keys.win();
  if (!o.isOpen() || !winVisible(win)) return no(`${o.label}: abra antes`);
  overlays.send(win, o.keys.channel, dir);
  return ok(`${o.label}: ${dir === 'prev' ? 'anterior' : 'próximo'}`);
}

/* ---------- HUD ---------- */

function hudState() {
  return { enabled: shared.config?.hud?.enabled !== false, visible: winVisible(shared.hudWin) };
}

function setHud(on) {
  if (hudState().enabled !== on) hotkeys.setHudEnabled(on);
  const st = hudState();
  if (!on) return ok('hud: desligado');
  return ok(st.visible ? 'hud: ligado e visível' : 'hud: ligado (aparece com o PoE2 na frente e o personagem numa área da campanha)');
}

/** Previous/next step of the campaign route: the same message the HUD arrows and the prev/next keys send. */
function stepHud(dir) {
  if (!shared.mainWin || shared.mainWin.isDestroyed()) return no('hud: janela principal ainda não existe');
  overlays.send(shared.mainWin, 'hud:command', { type: dir });
  return ok(`hud: passo ${dir === 'prev' ? 'anterior' : 'seguinte'}`);
}

/* ---------- Main window ---------- */

function mainRoute() {
  try {
    const url = shared.mainWin?.webContents.getURL() || '';
    const i = url.indexOf('#/');
    return i >= 0 ? url.slice(i + 2) : '';
  } catch {
    return '';
  }
}

function showMain() {
  if (!shared.mainWin || shared.mainWin.isDestroyed()) return no('janela principal ainda não existe');
  if (winVisible(shared.mainWin)) return ok('janela principal: já visível');
  // Same as the tray icon: the window comes to the front (and takes the keyboard from the game, as it always does).
  mainWindow.showMain();
  return ok('janela principal: visível');
}

function hideMain() {
  if (!winVisible(shared.mainWin)) return ok('janela principal: já escondida');
  // hideMain gives the focus back to the game; here it is refused by the lock (the player clicks the game).
  mainWindow.hideMain();
  return ok('janela principal: escondida (o foco não volta sozinho ao jogo: o jogador clica nele)');
}

/** Goes to a page of the main window (a fixed route from rec-commands.cjs) and shows it if it was hidden. */
function goMain(cmd) {
  const win = shared.mainWin;
  if (!win || win.isDestroyed()) return no('janela principal ainda não existe');
  const hash = '#/' + cmd.route;
  // The interface uses hash routes: changing location.hash is the same as following a link in the app.
  win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(hash)}; void 0`).catch((err) => dlog('modo gravação: navegação falhou', { msg: String(err?.message || err) }));
  const shown = winVisible(win) ? '' : (mainWindow.showMain(), ' (janela mostrada)');
  return ok(`janela principal: ${cmd.page}${shown}`);
}

/* ---------- Status ---------- */

function status() {
  const fg = foregroundInfo();
  const overlay = (o) => ({ open: !!o.isOpen(), ...(o.isPinned ? { pinned: !!o.isPinned() } : {}) });
  const data = {
    game: { focused: !!fg.poeFocused, detection: !!fg.available },
    hud: hudState(),
    main: { visible: winVisible(shared.mainWin), route: mainRoute() },
    ...Object.fromEntries(Object.entries(OVERLAYS).map(([name, o]) => [name, overlay(o)])),
  };
  const yes = (b) => (b ? 'sim' : 'não');
  const lines = [
    `jogo     PoE2 na frente: ${fg.available ? yes(fg.poeFocused) : 'detecção indisponível'}`,
    `hud      ${data.hud.enabled ? 'ligado' : 'desligado'}${data.hud.visible ? ', visível' : ''}`,
    `main     ${data.main.visible ? 'visível' : 'escondida'}${data.main.route ? `  #/${data.main.route}` : ''}`,
    ...Object.keys(OVERLAYS).map((name) => `${name.padEnd(8)} ${data[name].open ? 'aberto' : 'fechado'}${data[name].pinned ? ', fixado' : ''}`),
  ];
  return ok(lines.join('\n'), data);
}

/* ---------- Dispatch ---------- */

/**
 * Runs one parsed command. The synchronous part (the call into the window modules) happens before the first await, inside
 * the remote lock (rec-server.cjs); what follows only waits for the result.
 * @returns {object | Promise<object>}
 */
function execute(cmd) {
  if (cmd.action === 'help') return ok(HELP);
  if (cmd.action === 'status') return status();
  if (cmd.target === 'hud') {
    if (cmd.action === 'prev' || cmd.action === 'next') return stepHud(cmd.action);
    return setHud(cmd.action === 'toggle' ? !hudState().enabled : cmd.action === 'show');
  }
  if (cmd.target === 'main') {
    if (cmd.action === 'go') return goMain(cmd);
    const show = cmd.action === 'toggle' ? !winVisible(shared.mainWin) : cmd.action === 'show';
    return show ? showMain() : hideMain();
  }
  const o = OVERLAYS[cmd.target];
  if (!o) return no(`alvo desconhecido: ${cmd.target}`);
  switch (cmd.action) {
    case 'show':
      return openOverlay(o);
    case 'hide':
      return closeOverlay(o);
    case 'toggle':
      return o.isOpen() ? closeOverlay(o) : openOverlay(o);
    case 'pin':
    case 'unpin':
      return pinOverlay(o, cmd.action === 'pin');
    case 'prev':
    case 'next':
      return stepOverlay(o, cmd.action);
    default:
      return no(`ação desconhecida: ${cmd.action}`);
  }
}

module.exports = { execute };
