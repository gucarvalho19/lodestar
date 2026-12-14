'use strict';
/**
 * Official Currency Exchange history of GGG, public and without login: https://web.poecdn.com/api/currency-exchange/poe2/<hour>.
 * A complementary source to poe.ninja in the Economy tab (docs/decisoes.md D12).
 *
 * - On demand only: when the Economy tab asks (opened, league changed, refresh button). Never on a timer.
 * - Each closed hour is downloaded at most once: the digest never changes (Cache-Control of one year), so it is kept on disk
 *   (compact copy, cx-core.cjs) for KEEP_HOURS and then deleted. The hour still open is never asked for: its address answers 404.
 * - Respects Retry-After and X-Rate-Limit-* (none seen on this CDN in 2026-12, but the GGG rules ask for it), with a timeout.
 * - Only the host web.poecdn.com. Nothing about the player is sent or kept: the address is just the hour.
 *
 * No Electron here (the network function and the folder come from cx-ipc.cjs), so scripts/test-currency-exchange.mjs runs it.
 */
const fs = require('node:fs');
const path = require('node:path');
const core = require('./cx-core.cjs');
const { tr } = require('../app/lang.cjs');

const HOST = 'web.poecdn.com';
const BASE = `https://${HOST}/api/currency-exchange/poe2/`;
/** Hours in the series of each item (the trend). The first visit downloads up to this many hours; then one per hour. */
const SERIES_HOURS = 24;
/** Hours kept on disk; older ones are deleted. */
const KEEP_HOURS = 48;
/** At most this many hours on disk (about 95 KB each). */
const MAX_FILES = 60;
/**
 * The digest of an hour comes out 3 to 5 min after it closes (observed 3:18, 4:13, 5:09); before this, the hour before is
 * the newest.
 */
const READY_SEC = 8 * 60;
/** Longest wait for one hour (body included). */
const TIMEOUT_MS = 20_000;
/** Hours downloaded at the same time when filling the series. */
const PARALLEL = 3;
/** An hour that failed (not out yet, network) is not asked again before this; the refresh button waits less. */
const MISS_RETRY_MS = 5 * 60_000;
const MISS_RETRY_FORCED_MS = 60_000;
/** A 429/5xx without Retry-After stops new requests for this long. */
const DEFAULT_BLOCK_MS = 60_000;
/** One hour of every league is about 1.6 MB of JSON; much more than this is not a digest. */
const MAX_BYTES = 32 * 1024 * 1024;

class CxError extends Error {
  constructor(message, extra = {}) {
    super(message);
    Object.assign(this, extra);
  }
}

class CurrencyExchange {
  /**
   * @param {object} o
   * @param {(url: string, init: object) => Promise<Response>} o.fetch  network (Electron net.fetch in the app)
   * @param {string} o.dir  folder of the cache (inside userData)
   * @param {string} o.userAgent
   * @param {Record<string, string>} o.names  base item id -> English name (cx-items.json)
   * @param {() => number} [o.now]
   * @param {(msg: string, data?: object) => void} [o.log]
   * @param {number} [o.timeoutMs]
   */
  constructor({ fetch, dir, userAgent, names, now = () => Date.now(), log = () => {}, timeoutMs = TIMEOUT_MS }) {
    this.timeoutMs = timeoutMs;
    this.fetchFn = fetch;
    this.dir = dir;
    this.userAgent = userAgent;
    this.names = names;
    this.now = now;
    this.log = log;
    /** Hours in memory: id (unix s) -> compact copy. */
    this.hours = new Map();
    this.diskRead = false;
    /** Hours that failed: id -> when. */
    this.misses = new Map();
    this.blockedUntil = 0;
    /** Server clock minus ours (from the Date header), so a wrong PC clock does not ask for hours that do not exist. */
    this.skewMs = 0;
    this.syncing = null;
    this.lastError = null;
    /** Summaries already computed: "hours|league" -> summary. */
    this.memo = new Map();
    this.loggedUnmapped = new Set();
  }

  /** Newest hour that should be out (server time). */
  target() {
    return core.latestPublishedHour(Math.floor((this.now() + this.skewMs) / 1000), READY_SEC);
  }

  /**
   * Data of one league for the Economy tab. Downloads only the hours of the window that are not cached yet.
   * Without any hour (offline on the first visit) it throws; with cached hours it answers with them.
   */
  async get(league, force = false) {
    await this.sync(force);
    const ids = this.windowIds();
    if (!ids.length) throw this.lastError || new CxError(tr('A bolsa oficial ainda não tem dados.', 'The official exchange has no data yet.'));
    const key = `${ids.join(',')}|${league}`;
    let s = this.memo.get(key);
    if (!s) {
      s = core.summarize(
        ids.map((id) => this.hours.get(id)),
        league,
        this.names,
      );
      if (this.memo.size > 30) this.memo.clear();
      this.memo.set(key, s);
      const fresh = s.unmapped.filter((u) => !this.loggedUnmapped.has(u));
      if (fresh.length) {
        fresh.forEach((u) => this.loggedUnmapped.add(u));
        this.log('bolsa: itens sem nome (rode npm run cx:data)', { total: fresh.length, ids: fresh.slice(0, 20) });
      }
    }
    const { unmapped, ...data } = s;
    return { league, ...data };
  }

  /** Hours used: the newest cached ones up to the target, spanning at most SERIES_HOURS. */
  windowIds() {
    const target = this.target();
    const cached = [...this.hours.keys()].filter((id) => id <= target).sort((a, b) => a - b);
    if (!cached.length) return [];
    const newest = cached[cached.length - 1];
    return cached.filter((id) => id > newest - SERIES_HOURS * core.HOUR);
  }

  /** One download round at a time: whoever asks meanwhile waits for the same one. */
  sync(force = false) {
    this.syncing ??= this._sync(force).finally(() => (this.syncing = null));
    return this.syncing;
  }

  async _sync(force) {
    this.readDisk();
    this.lastError = null;
    const missing = () => {
      const t = this.target();
      const out = [];
      for (let id = t; id > t - SERIES_HOURS * core.HOUR; id -= core.HOUR) if (!this.hours.has(id) && this.canTry(id, force)) out.push(id);
      return out; // newest first: the newest hour matters most
    };
    let list = missing();
    if (list.length) {
      // The newest alone first: its Date header fixes a wrong PC clock before the others go out.
      const before = this.target();
      await this.fetchHour(list[0]).catch((err) => this.fail(err));
      list = this.target() !== before ? missing() : list.slice(1);
      // No connection or a limit: the rest of the round would fail the same way.
      const stop = () => this.blocked() || this.lastError?.network;
      for (let i = 0; i < list.length && !stop(); i += PARALLEL) {
        await Promise.all(
          list.slice(i, i + PARALLEL).map((id) => this.fetchHour(id).catch((err) => this.fail(err))),
        );
      }
    }
    this.prune();
  }

  fail(err) {
    // An hour not out yet is normal (the newest one, minutes after it closed): not an error to show.
    if (!err.pending) this.lastError ??= err;
  }

  canTry(id, force) {
    const at = this.misses.get(id);
    return at === undefined || this.now() - at >= (force ? MISS_RETRY_FORCED_MS : MISS_RETRY_MS);
  }

  blocked() {
    return this.now() < this.blockedUntil;
  }

  async fetchHour(id) {
    if (this.blocked()) {
      const s = Math.ceil((this.blockedUntil - this.now()) / 1000);
      throw new CxError(tr(`Bolsa oficial: aguarde ${s} s.`, `Official exchange: wait ${s} s.`), { retry: s });
    }
    const url = BASE + id;
    if (new URL(url).host !== HOST) throw new CxError(tr('Host não permitido', 'Host not allowed'));
    const t0 = this.now();
    let res;
    let text;
    try {
      res = await this.fetchFn(url, {
        headers: { Accept: 'application/json', 'User-Agent': this.userAgent },
        // Our cache is the disk copy. The browser engine must not keep anything: the 404 of an hour still open
        // comes with a one-year Cache-Control and would hide that hour forever.
        cache: 'no-store',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      this.syncClock(res.headers.get('date'));
      const wait = core.rateLimitWaitMs((n) => res.headers.get(n), this.now());
      if (wait) this.blockedUntil = Math.max(this.blockedUntil, this.now() + wait);
      if (res.status === 404) {
        // End of the stream: the hour is not out yet (or no longer exists).
        this.misses.set(id, this.now());
        throw new CxError('pending', { pending: true });
      }
      if (res.status === 429 || res.status >= 500) {
        if (!wait) this.blockedUntil = Math.max(this.blockedUntil, this.now() + DEFAULT_BLOCK_MS);
        this.misses.set(id, this.now());
        const s = Math.ceil((this.blockedUntil - this.now()) / 1000);
        throw new CxError(tr(`Bolsa oficial ocupada (${res.status}). Tente em ${s} s.`, `Official exchange busy (${res.status}). Try again in ${s} s.`), { retry: s, status: res.status });
      }
      if (!res.ok) {
        this.misses.set(id, this.now());
        throw new CxError(tr(`Resposta inesperada da bolsa oficial (${res.status}).`, `Unexpected response from the official exchange (${res.status}).`), { status: res.status });
      }
      if (Number(res.headers.get('content-length')) > MAX_BYTES) throw new CxError('too big');
      text = await res.text();
    } catch (err) {
      if (err instanceof CxError) throw err;
      this.misses.set(id, this.now());
      throw new CxError(tr('Sem conexão com a bolsa oficial (GGG).', 'No connection to the official exchange (GGG).'), { network: true, detail: String(err?.message) });
    }
    let raw;
    try {
      if (text.length > MAX_BYTES) throw new Error('too big');
      raw = JSON.parse(text);
    } catch {
      this.misses.set(id, this.now());
      throw new CxError(tr('Resposta inválida da bolsa oficial.', 'Invalid response from the official exchange.'));
    }
    const next = Number(raw?.next_change_id);
    if (next === id || !Array.isArray(raw?.markets)) {
      this.misses.set(id, this.now());
      throw new CxError('pending', { pending: true });
    }
    if (next !== id + core.HOUR) this.log('bolsa: next_change_id inesperado', { id, next });
    const c = core.compactHour(raw, id);
    this.hours.set(id, c);
    this.misses.delete(id);
    this.writeDisk(c);
    this.log('bolsa: hora baixada', { id, mercados: raw.markets.length, ms: this.now() - t0 });
  }

  syncClock(date) {
    const d = Date.parse(date || '');
    if (!Number.isFinite(d)) return;
    const skew = d - this.now();
    // The header has 1 s resolution and arrives late: only a real difference counts.
    this.skewMs = Math.abs(skew) > 60_000 ? skew : 0;
  }

  file(id) {
    return path.join(this.dir, `poe2-${id}.json`);
  }

  /** Reads the cache once per run, deleting old or unreadable files without reading them. */
  readDisk() {
    if (this.diskRead) return;
    this.diskRead = true;
    let list;
    try {
      list = fs.readdirSync(this.dir);
    } catch {
      return; // no cache yet
    }
    const ids = [];
    for (const f of list) {
      const m = /^poe2-(\d+)\.json$/.exec(f);
      if (m) ids.push(Number(m[1]));
      else if (f.endsWith('.tmp')) this.remove(path.join(this.dir, f));
    }
    const drop = new Set(core.hoursToPrune(ids, core.hourOf(Math.floor(this.now() / 1000)), KEEP_HOURS, MAX_FILES));
    for (const id of ids) {
      if (drop.has(id)) {
        this.remove(this.file(id));
        continue;
      }
      try {
        const c = JSON.parse(fs.readFileSync(this.file(id), 'utf8'));
        if (core.isCompact(c, id)) this.hours.set(id, c);
        else this.remove(this.file(id));
      } catch {
        this.remove(this.file(id));
      }
    }
  }

  writeDisk(c) {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const tmp = this.file(c.id) + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(c));
      fs.renameSync(tmp, this.file(c.id));
    } catch (err) {
      this.log('bolsa: não gravou o cache', { msg: String(err?.message) });
    }
  }

  remove(f) {
    try {
      fs.rmSync(f, { force: true });
    } catch {
      /* in use or already gone: next time */
    }
  }

  /** Drops hours past KEEP_HOURS or MAX_FILES, from memory and from disk. */
  prune() {
    const nowHour = core.hourOf(Math.floor((this.now() + this.skewMs) / 1000));
    const drop = core.hoursToPrune([...this.hours.keys()], nowHour, KEEP_HOURS, MAX_FILES);
    for (const id of drop) {
      this.hours.delete(id);
      this.remove(this.file(id));
    }
    if (drop.length) this.memo.clear();
    for (const id of this.misses.keys()) if (id < nowHour - KEEP_HOURS * core.HOUR) this.misses.delete(id);
  }
}

/**
 * The client with the app's settings: cache in <userData>/currency-exchange, names from cx-items.json and the app's own
 * user agent. Used by the Economy tab (cx-ipc.cjs, with Electron's net.fetch) and by the copilot's market, so both share
 * one instance and one cache; scripts pass Node's fetch.
 */
function createCurrencyExchange({ userDataDir, fetch, log, userAgent, now } = {}) {
  if (!userDataDir) throw new Error('createCurrencyExchange needs userDataDir');
  return new CurrencyExchange({
    fetch: fetch || globalThis.fetch,
    dir: path.join(userDataDir, 'currency-exchange'),
    // The app's own name, version and project page (never a browser), the same as the PoB import.
    userAgent: userAgent || require('../app/user-agent.cjs').APP_USER_AGENT,
    names: require('./cx-items.json').names,
    ...(now ? { now } : {}),
    ...(log ? { log } : {}),
  });
}

module.exports = { CurrencyExchange, CxError, createCurrencyExchange, SERIES_HOURS, KEEP_HOURS, MAX_FILES, READY_SEC, BASE };
