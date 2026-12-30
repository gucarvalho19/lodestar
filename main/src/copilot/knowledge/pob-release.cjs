'use strict';
/**
 * Which Path of Building 2 version is the newest published one, and what it changes.
 *
 * - Read from the two files PoB2's own updater reads, on the `master` branch of its repository at
 *   raw.githubusercontent.com: `manifest.xml` (the version number, in its first lines) and `changelog.txt` (the newest
 *   entries, at its top). Only the start of each file is asked for (a Range request). The GitHub REST API is not used:
 *   without a login it allows 60 requests per hour per IP address.
 * - This only reports. Nothing here downloads, installs or updates PoB2: the player's folder is the player's.
 * - Fixed addresses, the app's own User-Agent; nothing about the player or the build goes out.
 * - Changelog text is kept only in the player's cache (<dataDir>/copilot/pob-release.json), never committed.
 * Pure Node.js (no Electron); the network function is injected.
 */
const path = require('node:path');
const { CopilotError } = require('../errors.cjs');
const { clip } = require('./text.cjs');
const { readJson, writeJsonAtomic } = require('./json-store.cjs');
const { compareVersions, parseVersion } = require('../../pob/pob-versions.cjs');

const FORMAT = 1;
const HOST = 'raw.githubusercontent.com';
const REPO = 'PathOfBuildingCommunity/PathOfBuilding-PoE2';
const BRANCH = 'master';
const MANIFEST_URL = `https://${HOST}/${REPO}/${BRANCH}/manifest.xml`;
const CHANGELOG_URL = `https://${HOST}/${REPO}/${BRANCH}/changelog.txt`;
const RELEASES_URL = `https://github.com/${REPO}/releases`;
const SOURCE = 'Path of Building 2 repository (PathOfBuildingCommunity/PathOfBuilding-PoE2, branch master)';

const TTL_MS = 6 * 3600_000;
const MIN_REFRESH_MS = 5 * 60_000;
const TIMEOUT_MS = 20_000;
const MANIFEST_BYTES = 2048;
const CHANGELOG_BYTES = 48 * 1024;
const MAX_TEXT = 400_000;
const KEEP_RELEASES = 6;
const MAX_LINES = 400;

const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);

/** The version number of a PoB2 manifest (`<Version number="0.27.0" />`, attributes in any order). */
function manifestVersion(text) {
  const v = /<Version\b[^>]*\bnumber\s*=\s*["']([^"']+)["']/i.exec(String(text || ''))?.[1] || '';
  return parseVersion(v) ? v.trim() : null;
}

/**
 * The top of PoB2's changelog.txt -> [{ version, date, lines, truncated? }], newest first. Each entry starts with
 * "VERSION[0.27.0][2026/12/20]"; `cut` says the text stops in the middle of the file, so its last entry is incomplete.
 * `keep` is how many entries come back (the newest few by default; Infinity to look an older version up).
 */
function parseChangelog(text, { cut = false, keep = KEEP_RELEASES } = {}) {
  const out = [];
  let cur = null;
  for (const raw of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
    const m = /^VERSION\[([^\]]+)\]\[(\d{4})\/(\d{2})\/(\d{2})\]/.exec(raw);
    if (m) {
      cur = parseVersion(m[1]) ? { version: m[1].trim(), date: `${m[2]}-${m[3]}-${m[4]}`, lines: [] } : null;
      if (cur) out.push(cur);
      continue;
    }
    if (!cur || !raw.trim() || cur.lines.length >= MAX_LINES) continue;
    // A sub-item keeps its indentation (the changelog nests with two spaces or a tab).
    const indent = Math.min(8, (/^\s+/.exec(raw)?.[0] || '').replace(/\t/g, '  ').length);
    cur.lines.push(' '.repeat(indent) + clip(raw, 300));
  }
  if (cut && out.length) out.at(-1).truncated = true;
  return out.slice(0, keep);
}

/**
 * @param {object} o
 * @param {string} [o.dataDir] data folder (userData in the app); the state goes to <dataDir>/copilot/pob-release.json
 * @param {(url: string, init: object) => Promise<Response>} [o.fetchImpl]
 */
function createPobRelease({ dataDir, fetchImpl, log = () => {}, now = () => Date.now(), userAgent } = {}) {
  const file = dataDir ? path.join(dataDir, 'copilot', 'pob-release.json') : null;
  let state = null;
  let running = null;
  let requests = 0;

  function read() {
    if (state) return state;
    const disk = file ? readJson(file) : null;
    state = disk && disk.v === FORMAT ? disk : { v: FORMAT, checked_at: 0, attempted_at: 0, version: null, date: null, releases: [], error: null };
    state.releases = Array.isArray(state.releases) ? state.releases : [];
    return state;
  }

  function save() {
    if (!file) return;
    try {
      writeJsonAtomic(file, state);
    } catch (err) {
      log('pob-release: estado não gravado', { msg: err.message });
    }
  }

  /** The first `bytes` of a file of the repository. A server that ignores the Range header answers the whole file. */
  async function getStart(url, bytes, signal) {
    const run = fetchImpl || globalThis.fetch;
    if (typeof run !== 'function') throw new CopilotError('UNAVAILABLE', 'No network function.');
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    let res;
    requests += 1;
    try {
      res = await run(url, {
        method: 'GET',
        headers: { 'User-Agent': userAgent || require('../../app/user-agent.cjs').APP_USER_AGENT, Range: `bytes=0-${bytes - 1}`, Accept: 'text/plain, */*' },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (err) {
      if (signal?.aborted) throw new CopilotError('ABORTED', 'request cancelled');
      throw new CopilotError('NETWORK', `No connection to ${HOST}.`, { host: HOST, detail: String(err?.message || err).slice(0, 200) });
    }
    log('pob-release: pedido', { path: new URL(url).pathname.split('/').pop(), status: res.status });
    if (res.status === 429) {
      const s = Number(res.headers?.get?.('retry-after')) || 600;
      throw new CopilotError('RATE_LIMITED', `${HOST} asked to wait.`, { host: HOST, retry_after_s: s });
    }
    if (res.status !== 200 && res.status !== 206) throw new CopilotError(res.status === 404 ? 'NOT_FOUND' : 'UPSTREAM_ERROR', `${HOST} answered ${res.status}.`, { host: HOST, status: res.status });
    const text = String(await res.text()).slice(0, MAX_TEXT);
    // 206 = only the start came; a full answer longer than what was asked is cut here, so it is partial too.
    return { text: text.slice(0, bytes * 2), cut: res.status === 206 || text.length > bytes };
  }

  /**
   * Asks the repository when the last answer is old (or, with `force`, older than a few minutes). One run at a time.
   * Resolves to the state, never rejects: a failure keeps what was known and records the error.
   */
  function check({ force = false, signal } = {}) {
    const s = read();
    const last = Math.max(s.checked_at || 0, s.attempted_at || 0);
    if (now() - last < (force ? MIN_REFRESH_MS : TTL_MS)) return Promise.resolve(latest());
    running ||= (async () => {
      s.attempted_at = now();
      try {
        const version = manifestVersion((await getStart(MANIFEST_URL, MANIFEST_BYTES, signal)).text);
        if (!version) throw new CopilotError('UPSTREAM_ERROR', 'The PoB2 manifest did not state a version.', { host: HOST });
        let releases = s.releases;
        // The changelog is read again only when the version changed (or was never read).
        if (version !== s.version || !releases.length) {
          const log2 = await getStart(CHANGELOG_URL, CHANGELOG_BYTES, signal);
          releases = parseChangelog(log2.text, { cut: log2.cut });
        }
        if (s.version && s.version !== version) log('pob-release: versão nova publicada', { from: s.version, to: version });
        s.version = version;
        s.releases = releases;
        s.date = releases.find((r) => compareVersions(r.version, version) === 0)?.date || null;
        s.checked_at = now();
        s.error = null;
      } catch (err) {
        if (err?.code !== 'ABORTED') s.error = { code: err?.code || 'ERROR', at: iso(now()), ...(err?.details?.retry_after_s ? { retry_after_s: err.details.retry_after_s } : {}) };
      }
      save();
      return latest();
    })().finally(() => {
      running = null;
    });
    return running;
  }

  /** What is known now, without asking anything. */
  function latest() {
    const s = read();
    return {
      version: s.version || null,
      date: s.date || null,
      checked_at: iso(s.checked_at || NaN),
      attempted_at: iso(s.attempted_at || NaN),
      url: s.version ? `${RELEASES_URL}/tag/v${encodeURIComponent(s.version)}` : RELEASES_URL,
      source: SOURCE,
      last_error: s.error || null,
    };
  }

  /** The published entries newer than `localVersion`, newest first, each cut to `maxLines`. */
  function changesSince(localVersion, { maxLines = 40 } = {}) {
    const s = read();
    return s.releases
      .filter((r) => !parseVersion(localVersion) || compareVersions(r.version, localVersion) > 0)
      .map((r) => ({
        version: r.version,
        date: r.date,
        lines: r.lines.slice(0, maxLines),
        total_lines: r.lines.length,
        ...(r.lines.length > maxLines || r.truncated ? { truncated: true } : {}),
      }));
  }

  return { check, latest, changesSince, status: () => ({ ...latest(), requests, host: HOST }) };
}

module.exports = { createPobRelease, manifestVersion, parseChangelog, HOST, MANIFEST_URL, CHANGELOG_URL, RELEASES_URL, SOURCE };
