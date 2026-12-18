'use strict';
// Campaign tracker: reads the Client.txt the game writes to disk. Read only; the game process is never touched.
// Privacy (docs/decisoes.md D32): only the zone, level-up, death and login lines are parsed. What leaves this module is
// the area id, the area level, a character level and an opaque key per character (HMAC with a salt that never leaves
// the computer). Character names, chat and every other line stay here, in memory, and are never stored or logged.
// Ported from the Guia do Exilado (main/src/host-files/log-watcher.cjs, MIT), removed in f66481b (D26).
const crypto = require('node:crypto');
const fs = require('node:fs');
const { StringDecoder } = require('node:string_decoder');

const BACKSCAN_BYTES = 3 * 1024 * 1024;
const POLL_MS = 500;
// A one-off EBUSY (antivirus scan, log rotation) is not reported; only a read that keeps failing.
const FAILS_TO_REPORT = 6;

// Anchored on the first "]" (the line header), so a chat message typing "] Generating ..." does not count.
const RE_AREA = /^[^\]]*\] Generating level (\d+) area "([^"]+)"/;
// The level-up line follows the game language; the area line is always in English.
const LEVEL_TAILS = [
  ' is now level (\\d+)',
  ' chegou ao nível (\\d+)',
  ' es ahora nivel (\\d+)',
  ' ist jetzt Stufe (\\d+)',
  ' vient de passer au niveau (\\d+)',
  ' достигает (\\d+) уровня',
  'は現在レベル(\\d+)です',
  '의 레벨이 (\\d+)이\\(가\\) 되었습니다',
  ' 現在等級 (\\d+)',
];
// "] : Name (Class) is now level N". Chat lines are "] #Name: ...", "] @From Name: ...", "] Name: ...": never "] : ".
const RE_LEVEL = new RegExp(`^[^\\]]*\\] : ([^\\s:()]+) \\([^)]+\\)(?:${LEVEL_TAILS.join('|')})$`);
// Character names have no spaces or colons, so a chat line ("#Name: ... morreu.") never matches.
const RE_DEATH = /^[^\]]*\] : ([^\s:]+) (?:has been slain|has committed suicide|morreu)\.?$/;
// Login screen and game start (log opening).
const RE_LOGIN = /^[^\]]*\] connected to [^ ]*\.login\.|^[\d/: ]*\*{5} LOG FILE OPENING/i;

// Bugged area ids in PoE2.
const BUGGED_IDS = { c_g2_9_2_: 'c_g2_9_2', c_g3_16_: 'c_g3_16' };
const MAX_AREA_ID = 64;

/** One line of the log, or null. `name` (level/death) is only for keyOf() and never leaves this module. */
function parseLine(line) {
  let m = RE_AREA.exec(line);
  if (m) {
    let areaId = m[2].toLowerCase().slice(0, MAX_AREA_ID);
    if (BUGGED_IDS[areaId]) areaId = BUGGED_IDS[areaId];
    // Some areas show up with a "c_" prefix in the log; the data uses the id without it.
    areaId = areaId.replace(/^c_(?=(g|p)\d)/, '');
    if (!/^[a-z0-9_]+$/.test(areaId)) return null;
    return { type: 'area', areaId, areaLevel: Number(m[1]) };
  }
  m = RE_LEVEL.exec(line);
  if (m) {
    const level = Number(m.slice(2).find((g) => g != null));
    if (!Number.isInteger(level) || level < 1 || level > 100) return null;
    return { type: 'level', name: m[1], level };
  }
  m = RE_DEATH.exec(line);
  if (m) return { type: 'death', name: m[1] };
  if (RE_LOGIN.test(line)) return { type: 'login' };
  return null;
}

/** Opaque, stable per computer: the same character always gets the same key, and the key does not give the name. */
function makeKeyOf(salt) {
  const secret = String(salt || crypto.randomBytes(16).toString('hex'));
  return (name) => crypto.createHmac('sha256', secret).update(String(name).toLowerCase()).digest('hex').slice(0, 16);
}

/** What is sent out of the main process: the name becomes the key. */
function publicEvent(ev, keyOf, initial) {
  if (ev.type === 'level') return { type: 'level', level: ev.level, charKey: keyOf(ev.name), initial };
  if (ev.type === 'death') return { type: 'death', charKey: keyOf(ev.name), initial };
  if (ev.type === 'area') return { type: 'area', areaId: ev.areaId, areaLevel: ev.areaLevel, initial };
  return { type: 'login', initial };
}

// All disk access is async: a sync read on a slow or sleeping drive blocks the main process.
class LogWatcher {
  /** emit(event): area/level/death/login events (see publicEvent) and { type: 'status', ok, error? }. */
  constructor(emit, { salt, pollMs = POLL_MS } = {}) {
    this.emit = emit;
    this.keyOf = makeKeyOf(salt);
    this.pollMs = pollMs;
    this.file = null;
    this.offset = 0;
    this.partial = '';
    this.decoder = null;
    this.timer = null;
    this.reading = false;
    this.run = 0;
    this.fails = 0;
  }

  start(file) {
    this.stop();
    this.file = file || null;
    this.partial = '';
    this.decoder = null;
    this.fails = 0;
    if (!file) {
      this.emit({ type: 'status', ok: false, error: 'not-found' });
      return;
    }
    // The history is recovered on the first successful poll; old lines are history, never live events.
    this.offset = null;
    this.timer = setInterval(() => void this.poll(), this.pollMs);
    void this.poll();
  }

  stop() {
    this.run++;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.reading = false;
  }

  async readRange(start, len) {
    const fh = await fs.promises.open(this.file, 'r');
    try {
      const buf = Buffer.alloc(len);
      const { bytesRead } = await fh.read(buf, 0, len, start);
      return buf.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
  }

  async recover(size, run) {
    const start = Math.max(0, size - BACKSCAN_BYTES);
    const buf = size > start ? await this.readRange(start, size - start) : Buffer.alloc(0);
    if (run !== this.run) return;
    this.offset = start + buf.length;
    this.emit({ type: 'status', ok: true });
    this.decoder = new StringDecoder('utf8');
    const text = this.decoder.write(buf);
    // The game may be mid-write: the unfinished last line is completed by the next read, not lost.
    const cut = text.lastIndexOf('\n') + 1;
    this.partial = text.slice(cut);
    this.backscan(text.slice(0, cut));
  }

  // Only the last area, the last level-up and "at the login screen" survive the history read.
  backscan(text) {
    let lastArea = null;
    let lastLevel = null;
    let loginAfterArea = false;
    for (const line of text.split(/\r?\n/)) {
      const ev = parseLine(line);
      if (!ev) continue;
      if (ev.type === 'area') {
        lastArea = ev;
        loginAfterArea = false;
      } else if (ev.type === 'login') loginAfterArea = true;
      else if (ev.type === 'level') lastLevel = ev;
    }
    if (lastLevel) this.emit(publicEvent(lastLevel, this.keyOf, true));
    if (lastArea) this.emit(publicEvent(lastArea, this.keyOf, true));
    // Last event was a login with no area after it: the player is on the login/character selection screen.
    if (loginAfterArea) this.emit({ type: 'login', initial: true });
  }

  async poll() {
    if (this.reading || !this.file) return;
    this.reading = true;
    const run = this.run;
    try {
      let st;
      try {
        st = await fs.promises.stat(this.file);
      } catch (err) {
        // Missing for a moment (the game is recreating the log) or not created yet.
        if (this.offset === null) this.fail(err, run);
        return;
      }
      if (run !== this.run) return;
      if (this.offset === null) await this.recover(st.size, run);
      else await this.readNew(st.size, run);
      if (run === this.run && this.fails >= FAILS_TO_REPORT) this.emit({ type: 'status', ok: true });
      if (run === this.run) this.fails = 0;
    } catch (err) {
      this.fail(err, run);
    } finally {
      if (run === this.run) this.reading = false;
    }
  }

  fail(err, run) {
    if (run !== this.run) return;
    this.fails++;
    // Only the error code: a message could carry the path, and the path is shown by the screen, not logged.
    if (this.fails === FAILS_TO_REPORT) this.emit({ type: 'status', ok: false, error: String(err?.code || 'read-failed') });
  }

  async readNew(size, run) {
    if (size < this.offset) {
      // File was recreated/truncated (e.g. LatestClient.txt in a new session).
      this.offset = 0;
      this.partial = '';
      this.decoder = null;
    }
    if (size === this.offset) return;
    const buf = await this.readRange(this.offset, size - this.offset);
    if (run !== this.run) return;
    this.offset += buf.length;
    // A letter split between two reads (e.g. "ã") is completed on the next read.
    this.decoder ??= new StringDecoder('utf8');
    const lines = (this.partial + this.decoder.write(buf)).split(/\r?\n/);
    this.partial = lines.pop() || '';
    for (const line of lines) {
      const ev = parseLine(line);
      if (ev) this.emit(publicEvent(ev, this.keyOf, false));
    }
  }
}

module.exports = { LogWatcher, parseLine, makeKeyOf, publicEvent, POLL_MS };
