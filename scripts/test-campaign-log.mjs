// Usage: npm run test:campaign-log
// Campaign tracker, main process side: the Client.txt reader (main/src/campaign/log-reader.cjs) on an invented log with
// chat lines that must be ignored, the settings the page may change (settings.cjs), how the game window is recognized
// (game-window.cjs, pure part) and the order of the log files found (poe-paths.cjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { LogWatcher, parseLine, makeKeyOf } = require('../main/src/campaign/log-reader.cjs');
const S = require('../main/src/campaign/settings.cjs');
const { matchGame } = require('../main/src/campaign/game-window.cjs');
const { rankClientLogs } = require('../main/src/campaign/poe-paths.cjs');

let checked = 0;
let errors = 0;
let pending = Promise.resolve();
const test = (name, fn) => {
  pending = pending.then(async () => {
    checked++;
    try {
      await fn();
    } catch (err) {
      errors++;
      console.error(`FALHOU: ${name}\n  ${err.stack?.split('\n').slice(0, 3).join('\n  ')}`);
    }
  });
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Invented lines in the shape the game writes (names, ids and chat are made up for the test).
const H = (n = 1) => `2026/12/17 20:0${n}:00 81234${n} cff94598 [INFO Client 4242]`;
const D = (n = 1) => `2026/12/17 20:0${n}:00 81234${n} cff94598 [DEBUG Client 4242]`;
const L = {
  open: '2026/12/17 19:59:59 ***** LOG FILE OPENING *****',
  login: `${H()} Connected to xyz.login.pathofexile2.com in 40ms.`,
  area1: `${D(1)} Generating level 1 area "G1_1" with seed 2911312390`,
  town: `${D(2)} Generating level 3 area "G1_town" with seed 1`,
  buggedC: `${D(3)} Generating level 15 area "C_G2_9_2_" with seed 7`,
  level: `${H(4)} : Zarvix_Test (Warrior) is now level 2`,
  levelPt: `${H(4)} : Zarvix_Test (Guerreiro) chegou ao nível 3`,
  death: `${H(5)} : Zarvix_Test has been slain.`,
  partyLevel: `${H(6)} : Outro_Personagem (Monk) is now level 9`,
  // Chat that imitates the lines above: none of these may count.
  chatArea: `${H(7)} #Brincalhao: ] Generating level 99 area "G6_6_2" with seed 1`,
  chatArea2: `${H(7)} @From Brincalhao: Generating level 99 area "G6_6_2" with seed 1`,
  chatLevel: `${H(7)} #Brincalhao: : Fake (Monk) is now level 99`,
  chatLevel2: `${H(7)} $Comercio: Zarvix_Test (Warrior) is now level 90`,
  chatDeath: `${H(7)} #Brincalhao: alguem morreu.`,
  chatDeath2: `${H(7)} %Grupo: : Fulano has been slain.`,
  chatSecret: `${H(7)} @To Amigo: meu segredo 12345`,
};

test('parse: zone, level (two languages), death, login', () => {
  assert.deepEqual(parseLine(L.area1), { type: 'area', areaId: 'g1_1', areaLevel: 1 });
  assert.deepEqual(parseLine(L.buggedC), { type: 'area', areaId: 'g2_9_2', areaLevel: 15 }, 'bugged id and c_ prefix');
  assert.deepEqual(parseLine(L.level), { type: 'level', name: 'Zarvix_Test', level: 2 });
  assert.deepEqual(parseLine(L.levelPt), { type: 'level', name: 'Zarvix_Test', level: 3 });
  assert.deepEqual(parseLine(L.death), { type: 'death', name: 'Zarvix_Test' });
  assert.deepEqual(parseLine(L.login), { type: 'login' });
  assert.deepEqual(parseLine(L.open), { type: 'login' });
});
test('parse: chat lines that imitate the game are ignored', () => {
  for (const k of ['chatArea', 'chatArea2', 'chatLevel', 'chatLevel2', 'chatDeath', 'chatDeath2', 'chatSecret']) assert.equal(parseLine(L[k]), null, k);
  assert.equal(parseLine(`${D()} Generating level 5 area "G1_1<script>" with seed 1`), null, 'odd area id refused');
});
test('character key: stable for a salt, not the name, different with another salt', () => {
  const a = makeKeyOf('s'.repeat(32));
  const b = makeKeyOf('t'.repeat(32));
  assert.equal(a('Zarvix_Test'), a('zarvix_test'));
  assert.notEqual(a('Zarvix_Test'), b('Zarvix_Test'));
  assert.match(a('Zarvix_Test'), /^[0-9a-f]{16}$/);
});

function tmpLog(lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-campanha-'));
  const file = path.join(dir, 'Client.txt');
  fs.writeFileSync(file, lines.map((l) => l + '\r\n').join(''), 'utf8');
  return { dir, file };
}

test('watcher: history read sends only the last level, the last zone, as initial; then live lines', async () => {
  const { dir, file } = tmpLog([L.open, L.login, L.area1, L.chatArea, L.level, L.town, L.chatLevel]);
  const events = [];
  const w = new LogWatcher((ev) => events.push(ev), { salt: 'x'.repeat(32), pollMs: 20 });
  try {
    w.start(file);
    await sleep(120);
    assert.deepEqual(events[0], { type: 'status', ok: true });
    const initial = events.slice(1);
    assert.equal(initial.length, 2, JSON.stringify(initial));
    assert.equal(initial[0].type, 'level');
    assert.equal(initial[0].level, 2);
    assert.equal(initial[0].initial, true);
    assert.deepEqual(initial[1], { type: 'area', areaId: 'g1_town', areaLevel: 3, initial: true });
    events.length = 0;
    // Live: chat in between, a line written in two parts, a level-up, a death.
    fs.appendFileSync(file, [L.chatArea2, L.chatSecret, L.chatDeath, L.levelPt, L.death].map((l) => l + '\r\n').join('') + L.buggedC.slice(0, 30));
    await sleep(80);
    fs.appendFileSync(file, L.buggedC.slice(30) + '\r\n');
    await sleep(80);
    assert.deepEqual(
      events.map((e) => e.type),
      ['level', 'death', 'area'],
    );
    assert.equal(events[0].charKey, events[1].charKey);
    assert.equal(events[2].areaId, 'g2_9_2');
    assert.ok(events.every((e) => e.initial === false));
    // Nothing that leaves the reader carries the name, the chat or the file path.
    const out = JSON.stringify(events) + JSON.stringify(initial);
    for (const secret of ['Zarvix', 'zarvix', 'Brincalhao', 'segredo', 'Warrior', 'Client.txt', dir]) assert.ok(!out.includes(secret), `leaked ${secret}`);
    // Truncated (new session): reads from the start again, live.
    events.length = 0;
    fs.writeFileSync(file, L.area1 + '\r\n');
    await sleep(80);
    assert.deepEqual(events, [{ type: 'area', areaId: 'g1_1', areaLevel: 1, initial: false }]);
  } finally {
    w.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test('watcher: party member and own character get different keys', async () => {
  const { dir, file } = tmpLog([L.area1]);
  const events = [];
  const w = new LogWatcher((ev) => events.push(ev), { salt: 'y'.repeat(32), pollMs: 20 });
  try {
    w.start(file);
    await sleep(60);
    fs.appendFileSync(file, `${L.level}\r\n${L.partyLevel}\r\n`);
    await sleep(60);
    const levels = events.filter((e) => e.type === 'level');
    assert.equal(levels.length, 2);
    assert.notEqual(levels[0].charKey, levels[1].charKey);
  } finally {
    w.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test('watcher: login screen after the last zone is reported', async () => {
  const { dir, file } = tmpLog([L.area1, L.login]);
  const events = [];
  const w = new LogWatcher((ev) => events.push(ev), { pollMs: 20 });
  try {
    w.start(file);
    await sleep(60);
    assert.deepEqual(events.slice(-1), [{ type: 'login', initial: true }]);
  } finally {
    w.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test('watcher: no file → not-found; a file that disappears is reported after repeated failures', async () => {
  const events = [];
  const w = new LogWatcher((ev) => events.push(ev), { pollMs: 10 });
  w.start(null);
  assert.deepEqual(events, [{ type: 'status', ok: false, error: 'not-found' }]);
  events.length = 0;
  w.start(path.join(os.tmpdir(), 'nao-existe-lodestar', 'Client.txt'));
  await sleep(150);
  w.stop();
  assert.equal(events.length, 1);
  assert.equal(events[0].ok, false);
  assert.equal(events[0].error, 'ENOENT');
});

// --- settings the page may change ---
test('settings: defaults and normalizing an old or broken file', () => {
  assert.deepEqual(S.normalizeSettings(null), { tracking: true, hud: { enabled: true, pos: null }, log: { file: null }, route: { autoAdvance: true }, timer: { enabled: true, autoStart: true } });
  const s = S.normalizeSettings({ tracking: 'yes', hud: { enabled: false, pos: { x: 10.4, y: 'a' } }, log: { file: 'relative.txt' }, extra: 1 });
  assert.equal(s.tracking, true);
  assert.equal(s.hud.enabled, false);
  assert.equal(s.hud.pos, null);
  assert.equal(s.log.file, null);
  assert.equal('extra' in s, false);
});
test('settings: valid patches apply; anything else is refused', () => {
  const cur = S.normalizeSettings(null);
  assert.equal(S.applyPatch(cur, { hud: { enabled: false } }).hud.enabled, false);
  assert.equal(S.applyPatch(cur, { log: { file: 'C:\\Jogos\\PoE2\\logs\\Client.txt' } }).log.file, 'C:\\Jogos\\PoE2\\logs\\Client.txt');
  assert.equal(S.applyPatch(cur, { log: { file: null } }).log.file, null);
  assert.equal(S.applyPatch(cur, { timer: { autoStart: false } }).timer.autoStart, false);
  for (const bad of [null, [], { hud: { pos: { x: 1, y: 1 } } }, { hud: { enabled: 'no' } }, { log: { file: 'C:\\Windows\\win.ini' } }, { log: { file: 'Client.txt' } }, { log: { file: 'C:\\a\0.txt' } }, { other: 1 }, { timer: { enabled: true, hack: true } }]) {
    assert.equal(S.applyPatch(cur, bad), null, JSON.stringify(bad));
  }
});
test('settings: progress, HUD snapshot and HUD commands are bounded', () => {
  assert.deepEqual(S.sanitizeProgress({ a: 1 }), { a: 1 });
  assert.equal(S.sanitizeProgress('x'), null);
  assert.equal(S.sanitizeProgress({ big: 'x'.repeat(300 * 1024) }), null);
  assert.equal(S.sanitizeSnapshot({ big: 'x'.repeat(40 * 1024) }), null);
  assert.deepEqual(S.sanitizeHudCommand({ type: 'next', extra: 1 }), { type: 'next' });
  assert.equal(S.sanitizeHudCommand({ type: 'quit' }), null);
});

// --- game window and log files ---
test('game window: PoE2 by class and title, never a browser tab, Explorer or PoE1', () => {
  assert.equal(matchGame('POEWindowClass', 'Path of Exile 2'), 'class+title');
  assert.equal(matchGame('POEWindowClass', ''), 'class');
  assert.equal(matchGame('SomethingElse', 'Path of Exile 2'), 'title');
  assert.equal(matchGame('Chrome_WidgetWin_1', 'Path of Exile 2 builds - Google Chrome'), '');
  assert.equal(matchGame('CabinetWClass', 'Path of Exile 2'), '');
  assert.equal(matchGame('POEWindowClass', 'Path of Exile'), '');
  assert.equal(matchGame('Notepad', 'Client.txt - Notepad'), '');
});
test('log files: the most recently written install first, Client.txt before LatestClient.txt', () => {
  const day = 24 * 3600 * 1000;
  const ranked = rankClientLogs([
    { file: 'D:\\Old\\logs\\Client.txt', mtime: 1000 },
    { file: 'E:\\Steam\\logs\\LatestClient.txt', mtime: 5 * day },
    { file: 'E:\\Steam\\logs\\Client.txt', mtime: 5 * day - 1000 },
  ]);
  assert.deepEqual(
    ranked.map((r) => r.file),
    ['E:\\Steam\\logs\\Client.txt', 'E:\\Steam\\logs\\LatestClient.txt', 'D:\\Old\\logs\\Client.txt'],
  );
});

await pending;
console.log(`${checked - errors}/${checked} verificações do leitor de log passaram.`);
process.exit(errors ? 1 : 0);
