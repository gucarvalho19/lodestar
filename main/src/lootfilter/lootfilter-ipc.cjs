'use strict';
/**
 * Messages of the Loot Filter tab (`lootfilter:*`).
 *
 * The followed online filter (NeverSink/FilterBlade, downloaded by the game into OnlineFilters) is never changed:
 * the player's intents are applied to a copy written as Lodestar.filter in the game folder.
 * Chat commands follow the one-click-one-message rule: "Apply" sends `/itemfilter Lodestar`, "Fetch update" sends
 * `/itemfilter <online filter>` (the game downloads its newest version), always as two separate clicks.
 */
const { app, dialog, ipcMain } = require('electron');
const fs = require('node:fs');
const shared = require('../app/shared.cjs');
const { dlog } = require('../app/debug-log.cjs');
const { foregroundInfo, focusGameWindow } = require('../app/win32.cjs');
const chat = require('../shortcuts/chat.cjs');
const mainWindow = require('../windowing/main-window.cjs');
const overlays = require('../windowing/overlays.cjs');
const paths = require('./filter-paths.cjs');
const lfStore = require('./filter-store.cjs');
const { parseFilter, serializeFilter, stripOnlineHeader } = require('./filter-parser.cjs');
const { applyIntents, validateIntent } = require('./filter-intents.cjs');
const { buildView } = require('./filter-view.cjs');

const FOCUS_WAIT_MS = 1500;
const FOCUS_POLL_MS = 50;
const SEND_GAP_MS = 2000;
/** Online version check when the game gets the focus: at most this often. */
const CHECK_GAP_MS = 10000;
/** After "Fetch update", when to look for the downloaded version. */
const FETCH_RECHECK_MS = [3000, 8000, 15000];

/** Parsed online filter (and its text written back), kept while its file does not change (path + sha1). */
let cache = { key: '', filter: null, text: null };
let lastSendAt = 0;
let lastCheckAt = 0;
/** Last "new version" answer sent to the main window (null = none yet). */
let lastUpdateSent = null;

function gameDir() {
  const saved = lfStore.getData().gameDir;
  if (saved && fs.existsSync(saved)) return saved;
  return paths.findGameDir(paths.gameDirCandidates(app.getPath('documents')));
}

/**
 * The followed filter in the list: by its file first (a `#name:` changed on the site), else by its name (downloaded
 * again under another file). When either changed, the player's changes follow it (see filter-store followActive).
 */
function findActive(list) {
  const active = lfStore.getData().active;
  if (!active) return null;
  const found = list.find((f) => f.file === active.file) || list.find((f) => f.name === active.name) || null;
  if (found) lfStore.followActive(found.file, found.name);
  return found;
}

/** The online filter being edited, as it is on disk now, or an error code for the tab. */
function activeOnline() {
  const dir = gameDir();
  if (!dir) return { error: 'no-game-folder' };
  if (!lfStore.getData().active) return { error: 'no-filter', dir };
  const online = findActive(paths.listOnlineFilters(dir));
  if (!online) return { error: 'filter-missing', dir };
  return { dir, online };
}

function loadBase(online) {
  const key = online.path + '|' + online.hash;
  if (cache.key !== key) cache = { key, filter: parseFilter(fs.readFileSync(online.path, 'utf8')), text: null };
  return cache.filter;
}

/** The online filter as the app writes it, to tell when changes leave it as it is. */
function baseText(online) {
  const filter = loadBase(online);
  if (cache.text === null) cache = { ...cache, text: serializeFilter(filter) };
  return cache.text;
}

function status() {
  const dir = gameDir();
  const online = dir ? paths.listOnlineFilters(dir) : [];
  const current = findActive(online);
  // Read after findActive: it may have moved the changes to the filter's new name.
  const data = lfStore.getData();
  const applied = current ? data.applied[current.name] : null;
  return {
    gameDir: dir,
    online: online.map((f) => ({ file: f.file, name: f.name, version: f.version, updatedAt: f.mtimeMs })),
    active: current ? { file: current.file, name: current.name } : null,
    activeMissing: !!data.active && !current,
    changes: data.active ? lfStore.intentsFor(data.active.name).length : 0,
    appliedAt: applied ? applied.at : null,
    updateAvailable: !!applied && applied.hash !== current.hash,
    // Changes made after the last "Apply" (or never applied): the game does not have them yet.
    pending: !!current && (applied ? applied.changes !== lfStore.changesKey(lfStore.intentsFor(current.name)) : lfStore.intentsFor(current.name).length > 0),
    localName: paths.LOCAL_NAME,
  };
}

/** Tiers with the player's changes applied, plus the changes that no longer fit the current version. */
function view() {
  const ctx = activeOnline();
  if (ctx.error) return { error: ctx.error };
  const intents = lfStore.intentsFor(ctx.online.name);
  const { filter, unresolved } = applyIntents(loadBase(ctx.online), intents);
  return {
    name: ctx.online.name,
    version: ctx.online.version,
    ...buildView(filter),
    intents,
    unresolved: unresolved.map((u) => ({ index: u.index, reason: u.reason })),
  };
}

/** Same change again (same tier and same setting) replaces the older one, so toggling does not pile up. */
function intentKey(i) {
  const at = `${i.target.type}|${i.target.tier}`;
  switch (i.type) {
    case 'move-base':
      return `move|${i.target.type}|${i.base}`;
    case 'add-base':
    case 'remove-base':
      return `${i.type}|${at}|${i.base}`;
    case 'set-threshold':
      return `threshold|${at}|${i.condition}`;
    case 'set-action':
      return `action|${at}|${i.action}`;
    default:
      return `${i.type}|${at}`;
  }
}

/**
 * A change that, on its own, leaves the online filter as it is (shown again, moved back to its tier, old value) is just
 * the older change undone. One that does not fit the filter is kept, so the tab can show it.
 */
function backToOriginal(online, intent) {
  const { filter, unresolved } = applyIntents(loadBase(online), [intent]);
  return unresolved.length === 0 && serializeFilter(filter) === baseText(online);
}

function edit(raw) {
  const intent = validateIntent(raw);
  if (!intent) return { error: 'invalid' };
  const ctx = activeOnline();
  if (ctx.error) return { error: ctx.error };
  const name = ctx.online.name;
  const key = intentKey(intent);
  const kept = lfStore.intentsFor(name).filter((i) => intentKey(i) !== key);
  const next = backToOriginal(ctx.online, intent) ? kept : [...kept, intent];
  if (next.length > lfStore.MAX_INTENTS) return { error: 'too-many' };
  lfStore.setIntents(name, next);
  return view();
}

function undo(index) {
  const ctx = activeOnline();
  if (ctx.error) return { error: ctx.error };
  const list = lfStore.intentsFor(ctx.online.name);
  if (!Number.isInteger(index) || index < 0 || index >= list.length) return { error: 'invalid' };
  lfStore.setIntents(ctx.online.name, list.filter((_, i) => i !== index));
  return view();
}

/** Error code only: file system messages carry the full path (with the Windows user name). */
const errorCode = (err) => (err && (err.code || err.name)) || 'error';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * One player click = one chat message. The Guide is in front when the button is clicked, so the game is brought back
 * first (hiding the Guide when it was opened over the game); nothing is sent if the game does not get the focus.
 */
async function sendToGame(command) {
  if (Date.now() - lastSendAt < SEND_GAP_MS) return false;
  // Taken before the first wait, so a double click while the game gets the focus cannot send twice.
  const previous = lastSendAt;
  lastSendAt = Date.now();
  const sent = await focusAndSend(command);
  if (!sent) lastSendAt = previous;
  return sent;
}

async function focusAndSend(command) {
  if (!foregroundInfo().poeFocused) {
    if (shared.overGame) mainWindow.hideMain();
    else focusGameWindow();
    const until = Date.now() + FOCUS_WAIT_MS;
    let retried = false;
    while (Date.now() < until && !foregroundInfo().poeFocused) {
      await sleep(FOCUS_POLL_MS);
      if (!retried && Date.now() > until - FOCUS_WAIT_MS / 2) {
        retried = true;
        focusGameWindow();
      }
    }
  }
  if (!foregroundInfo().poeFocused) return false;
  return (await chat.sendChatCommand(command)) === true;
}

async function applyToGame() {
  const ctx = activeOnline();
  if (ctx.error) return { error: ctx.error };
  const intents = lfStore.intentsFor(ctx.online.name);
  const { filter, unresolved } = applyIntents(loadBase(ctx.online), intents);
  const target = paths.localFilterPath(ctx.dir);
  try {
    lfStore.backupLocal(target);
    lfStore.writeAtomic(target, serializeFilter(stripOnlineHeader(filter)));
  } catch (err) {
    dlog('lootfilter: erro ao gravar', { code: errorCode(err) });
    return { error: 'write-failed' };
  }
  lfStore.markApplied(ctx.online.name, ctx.online.hash, lfStore.changesKey(intents));
  // The game now has the newest version: the "new version" dot goes away.
  checkForUpdate(true);
  const sent = await sendToGame(`/itemfilter ${paths.LOCAL_NAME}`);
  dlog('lootfilter: aplicado', { changes: intents.length, unresolved: unresolved.length, sent });
  return { written: true, sent, unresolved: unresolved.length, command: `/itemfilter ${paths.LOCAL_NAME}` };
}

async function fetchUpdate() {
  const ctx = activeOnline();
  if (ctx.error) return { error: ctx.error };
  const command = `/itemfilter ${ctx.online.name}`;
  if (command.length > 256) return { error: 'invalid' };
  const sent = await sendToGame(command);
  dlog('lootfilter: buscar atualização', { sent });
  // The game downloads the new version in the next seconds: looked at a few times (only the file date is read).
  // unref: these checks never keep the app from closing.
  if (sent) for (const ms of FETCH_RECHECK_MS) setTimeout(() => checkForUpdate(true), ms).unref();
  return { sent, command };
}

/**
 * Has the followed online filter changed since the last "Apply"? Run when the game gets the focus back (at most every
 * CHECK_GAP_MS) and after the actions above. Cheap: a file is only read again when its date or size changed.
 * The main window hears it only when the answer changes (dot on the tab, banner in it).
 */
function checkForUpdate(force = false) {
  if (!force && Date.now() - lastCheckAt < CHECK_GAP_MS) return;
  lastCheckAt = Date.now();
  if (!lfStore.getData().active) return;
  let updateAvailable;
  try {
    updateAvailable = status().updateAvailable;
  } catch (err) {
    dlog('lootfilter: conferir versão falhou', { code: errorCode(err) });
    return;
  }
  if (updateAvailable === lastUpdateSent) return;
  // Without the main window the answer is not marked as sent: the next check tells it again.
  if (!shared.mainWin || shared.mainWin.isDestroyed()) return;
  lastUpdateSent = updateAvailable;
  if (updateAvailable) dlog('lootfilter: versão nova do filtro online');
  overlays.send(shared.mainWin, 'lootfilter:update', { updateAvailable });
}

function registerLootfilterIpc() {
  lfStore.initStore(app.getPath('userData'), (p) => dlog('lootfilter: problema no arquivo', { kind: p.kind, code: /^[A-Z_]+$/.test(p.error || '') ? p.error : 'error' }));
  shared.onGameFocused.push(() => checkForUpdate());
  const call = (fn) => async (_e, ...args) => {
    try {
      return await fn(...args);
    } catch (err) {
      dlog('lootfilter: erro', { code: errorCode(err) });
      return { error: 'unexpected' };
    }
  };
  ipcMain.handle('lootfilter:status', call(status));
  ipcMain.handle(
    'lootfilter:pick-folder',
    call(async () => {
      const res = await dialog.showOpenDialog(shared.mainWin, { properties: ['openDirectory'] });
      if (res.canceled || !res.filePaths[0]) return status();
      lfStore.setGameDir(res.filePaths[0]);
      return status();
    }),
  );
  ipcMain.handle(
    'lootfilter:select',
    call((file) => {
      const dir = gameDir();
      const online = dir ? paths.listOnlineFilters(dir).find((f) => f.file === file) : null;
      if (!online) return { error: 'filter-missing' };
      lfStore.setActive({ file: online.file, name: online.name });
      return status();
    }),
  );
  ipcMain.handle('lootfilter:view', call(view));
  ipcMain.handle('lootfilter:edit', call(edit));
  ipcMain.handle('lootfilter:undo', call(undo));
  ipcMain.handle(
    'lootfilter:reset',
    call((categories) => {
      const ctx = activeOnline();
      if (ctx.error) return { error: ctx.error };
      // A list of kinds of tier (full `$type`) undoes only their changes; none = every change.
      if (categories === undefined || categories === null) {
        lfStore.setIntents(ctx.online.name, []);
        return view();
      }
      // Same rule as the parser for a `$type` (anything without spaces), so a new kind from the online filter can be reset too.
      const valid =
        Array.isArray(categories) &&
        categories.length <= 100 &&
        categories.every((c) => typeof c === 'string' && c.length > 0 && c.length <= 120 && !/\s/.test(c));
      if (!valid) return { error: 'invalid' };
      const drop = new Set(categories);
      lfStore.setIntents(ctx.online.name, lfStore.intentsFor(ctx.online.name).filter((i) => !drop.has(i.target.type)));
      return view();
    }),
  );
  ipcMain.handle('lootfilter:apply', call(applyToGame));
  ipcMain.handle('lootfilter:fetch-update', call(fetchUpdate));
}

Object.assign(exports, { registerLootfilterIpc });
