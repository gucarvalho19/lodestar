'use strict';
/**
 * A Path of Building 2 copy the app keeps by itself, next to "a folder the player picked" (docs/decisoes.md D36).
 *
 * Where it comes from: the official repository, PathOfBuildingCommunity/PathOfBuilding-PoE2, read file by file from
 * raw.githubusercontent.com the way PoB2's own updater does (UpdateCheck.lua): the manifest.xml of the release lists
 * every file with its SHA-1. Only the files the headless engine reads are taken (Lua, the Lua runtime DLLs, tree data);
 * images, fonts and the .exe are left out, so a first install is about 80 MB instead of the 495 MB portable zip, and an
 * update fetches only the files whose SHA-1 changed.
 *
 * Rules kept here:
 * - Only HTTPS GETs to one fixed host and one fixed repository path. The manifest's own Source addresses are checked
 *   against that path and never followed anywhere else; redirects are refused.
 * - Every file is checked against the SHA-1 the manifest gives before it is kept (as it came or, for text files, in
 *   its CRLF form: the same two the official updater accepts). File names are checked before any
 *   path is built (no "..", no drive, no absolute path, no reserved name): a name that leaves the folder stops the
 *   install. Sizes are capped (one file, the whole install, the manifest, the file count).
 * - A version is built in <base>/.staging/<version>, validated there (validatePobPath), moved in one rename to
 *   <base>/<version>, tried once by the engine (the injected smokeTest), and only then becomes the version in use: the
 *   switch is one write of the state file. The version before stays on disk and rollback() goes back to it.
 * - Nothing downloaded is executed here. The engine later loads the Lua files through lua51.dll, exactly what it does
 *   with a folder the player picked.
 * - The player's own PoB2 folder is never touched: this module only writes inside its base folder.
 *
 * Plain Node (no require('electron')): the network, the engine test and "is a calculation running" are injected.
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { validatePobPath } = require('./pob-discovery.cjs');
const { compareVersions } = require('./pob-versions.cjs');

/**
 * The owner's decision (D36, 2026-12-20): with "managed by Lodestar" the copy updates itself by default. It only
 * applies to the managed source (autoTick does nothing with "my folder"), a state file that saved false keeps false,
 * and the switch waits for a moment without calculation. One place to change.
 */
const AUTO_UPDATE_DEFAULT = true;

const REPO = 'PathOfBuildingCommunity/PathOfBuilding-PoE2';
const HOST = 'raw.githubusercontent.com';
const ORIGIN = `https://${HOST}/${REPO}/`;
/** Folder created inside a base folder the player picks, so version folders never sit loose in their disk. */
const BASE_NAME = 'lodestar-pob2';
const MARKER = '.lodestar-managed.json';
const STAGING = '.staging';
const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const SHA1_RE = /^[0-9a-f]{40}$/;
const SOURCE_URL_RE = new RegExp(`^https://${HOST.replace(/\./g, '\\.')}/${REPO}/\\{branch\\}/((?:[A-Za-z0-9_-]+/)*)$`);
/** Not read by the headless engine: images, fonts, and anything Windows could run. */
const SKIP_RE = /\.(?:png|jpe?g|webp|gif|bmp|dds|dds\.zst|tga|tgf|ttf|otf|ico|exe|msi|bat|cmd|com|scr|ps1|vbs|lnk)$/i;
/** Files this module writes itself, and the one that makes PoB2 run its installer update. */
const RESERVED_NAMES = new Set(['manifest.xml', MARKER.toLowerCase(), 'first.run']);
const WINDOWS_DEVICE_RE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;

const LIMITS = Object.freeze({
  manifestBytes: 4 * 1024 * 1024,
  fileBytes: 96 * 1024 * 1024,
  totalBytes: 1024 * 1024 * 1024,
  files: 20_000,
  /** Free space asked before starting: the install plus room for the copy of the files that did not change. */
  minFreeBytes: 400 * 1024 * 1024,
  concurrency: 6,
  attempts: 4,
  /** A rate limit that asks to wait longer than this stops the install; what was downloaded stays for the next try. */
  maxRetryAfterMs: 60_000,
  checkSpacingMs: 6 * 60 * 60 * 1000,
  switchPollMs: 3000,
  autoStartDelayMs: 15_000,
});

class PobManagedError extends Error {
  constructor(code, message, details = null) {
    super(String(message || code));
    this.name = 'PobManagedError';
    this.code = code;
    this.details = details;
  }
}
const fail = (code, message, details) => new PobManagedError(code, message, details);

// ---- manifest -------------------------------------------------------------------------------------------------------

function attrs(text) {
  const out = {};
  for (const m of String(text).matchAll(/([A-Za-z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    out[m[1]] = (m[2] ?? m[3] ?? '').replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[e]);
  }
  return out;
}

/**
 * A file name of the manifest as a safe relative path ('Data/Gems.lua'), or null. The check is on the name itself,
 * before any path is built: the install never relies on path.resolve() to undo a "..".
 */
function safeRelativeName(raw) {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/\{space\}/g, ' ');
  if (!name || name.length > 240) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\:*?"<>|]/.test(name)) return null;
  if (name.startsWith('/') || name.endsWith('/')) return null;
  const segments = name.split('/');
  for (const s of segments) {
    if (!s || s === '.' || s === '..') return null;
    if (/[. ]$/.test(s) || /^ /.test(s)) return null; // Windows drops trailing dots and spaces: two names, one file
    if (WINDOWS_DEVICE_RE.test(s)) return null;
  }
  return segments.join('/');
}

/**
 * Reads a PoB2 manifest.xml: { version, files: [{ name, sha1, url path }], skipped }. Throws PobManagedError
 * (MANIFEST_INVALID, UNSAFE_NAME, TOO_LARGE) on anything it does not recognize: it never guesses.
 */
function parseManifest(xml, limits = LIMITS) {
  const text = String(xml || '');
  if (text.length > limits.manifestBytes) throw fail('TOO_LARGE', 'The PoB2 manifest is larger than the limit.');
  if (!/<PoBVersion\b/.test(text)) throw fail('MANIFEST_INVALID', 'Not a PoB2 manifest (no PoBVersion).');
  const versionTag = /<Version\b([^>]*)>/.exec(text);
  const version = versionTag ? String(attrs(versionTag[1]).number || '').trim() : '';
  if (!VERSION_RE.test(version)) throw fail('MANIFEST_INVALID', 'The PoB2 manifest has no readable version.', { version });

  const sources = new Map(); // part -> path inside the repository ('', 'src/', 'runtime/')
  for (const m of text.matchAll(/<Source\b([^>]*)>/g)) {
    const a = attrs(m[1]);
    if (a.platform && a.platform !== 'win32') continue;
    const hit = SOURCE_URL_RE.exec(String(a.url || ''));
    if (!a.part || !hit) throw fail('MANIFEST_INVALID', 'The PoB2 manifest names a download address outside the official repository.', { part: a.part || null });
    sources.set(a.part, hit[1]);
  }
  if (!sources.size) throw fail('MANIFEST_INVALID', 'The PoB2 manifest has no download source.');

  const files = [];
  const seen = new Map();
  let skipped = 0;
  let listed = 0;
  for (const m of text.matchAll(/<File\b([^>]*)>/g)) {
    if (++listed > limits.files) throw fail('TOO_LARGE', 'The PoB2 manifest lists more files than the limit.');
    const a = attrs(m[1]);
    if (a.runtime && a.runtime !== 'win32') continue;
    const name = safeRelativeName(a.name);
    if (!name) throw fail('UNSAFE_NAME', 'The PoB2 manifest has a file name that would leave the install folder.', { name: String(a.name || '').slice(0, 120) });
    const sha1 = String(a.sha1 || '').toLowerCase();
    if (!SHA1_RE.test(sha1)) throw fail('MANIFEST_INVALID', 'A file of the PoB2 manifest has no SHA-1.', { name });
    if (!sources.has(a.part)) throw fail('MANIFEST_INVALID', 'A file of the PoB2 manifest belongs to an unknown part.', { name, part: a.part || null });
    const key = name.toLowerCase();
    if (RESERVED_NAMES.has(key) || SKIP_RE.test(name)) {
      skipped++;
      continue;
    }
    const before = seen.get(key);
    if (before) {
      if (before !== sha1) throw fail('MANIFEST_INVALID', 'The PoB2 manifest lists the same file twice with different contents.', { name });
      continue;
    }
    seen.set(key, sha1);
    files.push({ name, sha1, remote: sources.get(a.part) + a.name.split('/').map(encodeURIComponent).join('/') });
  }
  if (!files.length) throw fail('MANIFEST_INVALID', 'The PoB2 manifest lists no file.');
  return { version, files, skipped };
}

/** The manifest as an installed PoB2 has it: without branch and platform PoB2 starts in developer mode. */
function installedManifest(xml) {
  return String(xml).replace(/<Version\b[^>]*>/, (tag) => {
    const a = attrs(tag);
    return `<Version number="${a.number}" branch="master" platform="win32" />`;
  });
}

// ---- files ----------------------------------------------------------------------------------------------------------

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

/** Every "\n" as "\r\n" (also one that already follows a "\r"), as PoB2's UpdateCheck.lua does before hashing. */
function withCrLf(chunk) {
  let count = 0;
  for (let i = 0; i < chunk.length; i++) if (chunk[i] === 0x0a) count++;
  if (!count) return chunk;
  const out = Buffer.allocUnsafe(chunk.length + count);
  let o = 0;
  for (let i = 0; i < chunk.length; i++) {
    if (chunk[i] === 0x0a) out[o++] = 0x0d;
    out[o++] = chunk[i];
  }
  return out;
}

/**
 * The two SHA-1 a manifest entry may carry for the same file. The repository normalizes line endings (text=auto) and
 * the manifest is made on a Windows checkout, so for text files it holds the SHA-1 of the CRLF form while
 * raw.githubusercontent.com serves LF. PoB2's own updater accepts either (UpdateCheck.lua); so does this.
 */
function sha1Pair() {
  const raw = crypto.createHash('sha1');
  const crlf = crypto.createHash('sha1');
  return {
    update(chunk) {
      raw.update(chunk);
      crlf.update(withCrLf(chunk));
    },
    matches(sha1) {
      return raw.digest('hex') === sha1 || crlf.digest('hex') === sha1;
    },
  };
}

/** True when the file on disk is the one the manifest means. A missing or unreadable file is false. */
function fileMatches(file, sha1) {
  return new Promise((resolve) => {
    const hash = sha1Pair();
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', () => resolve(false));
    stream.on('end', () => resolve(hash.matches(sha1)));
  });
}

/** Free bytes of the volume that holds `dir` (the nearest folder that exists). null when it cannot be read. */
function defaultFreeBytes(dir) {
  let at = path.resolve(dir);
  for (let i = 0; i < 64; i++) {
    try {
      const s = fs.statfsSync(at);
      return Number(s.bavail) * Number(s.bsize);
    } catch {
      const up = path.dirname(at);
      if (up === at) return null;
      at = up;
    }
  }
  return null;
}

const isInside = (root, target) => {
  const rel = path.relative(root, target);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
};

/** Windows keeps a folder busy for a moment after a process that used it ends (antivirus, the engine's own exit). */
async function retryBusy(fn, tries = 6) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= tries - 1 || !['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes(err?.code)) throw err;
      await new Promise((r) => setTimeout(r, 150 * (i + 1)));
    }
  }
}

// ---- manager --------------------------------------------------------------------------------------------------------

/**
 * @param {object} o
 * @param {string} o.stateFile where the choice (source, auto update, base folder, version in use) is kept
 * @param {string} o.defaultBaseDir base folder when the player picked none (<userData>/pob2)
 * @param {Function} [o.fetchImpl] network (Electron net.fetch in the app; Node fetch by default)
 * @param {Function} [o.smokeTest] async (folder, version) => { ok, error? }: one calculation by the engine in the new folder
 * @param {Function} [o.canSwitch] () => boolean: false while a calculation or a chat turn is running
 * @param {Function} [o.onSwitch] async ({ from, to, path }) => void: the engine restarts in the new folder
 * @param {Function} [o.freeBytes] (dir) => number|null
 * @param {Function} [o.validate] validatePobPath
 * @param {Function} [o.sleep] (ms, signal) => Promise (tests: no waiting)
 * @param {object} [o.limits] overrides of LIMITS (tests)
 */
function createPobManager({
  stateFile,
  defaultBaseDir,
  fetchImpl,
  log = () => {},
  now = () => Date.now(),
  smokeTest = null,
  canSwitch = () => true,
  onSwitch = null,
  freeBytes = defaultFreeBytes,
  validate = validatePobPath,
  userAgent,
  sleep,
  limits: limitOverrides = {},
} = {}) {
  if (!stateFile || !defaultBaseDir) throw new Error('createPobManager needs stateFile and defaultBaseDir.');
  const limits = { ...LIMITS, ...limitOverrides };
  const logFn = typeof log === 'function' ? log : () => {};
  const doFetch = fetchImpl || ((url, init) => fetch(url, init));
  const ua = () => userAgent || require('../app/user-agent.cjs').APP_USER_AGENT;
  const wait =
    sleep ||
    ((ms, signal) =>
      new Promise((resolve, reject) => {
        const t = setTimeout(resolve, ms);
        signal?.addEventListener('abort', () => (clearTimeout(t), reject(fail('CANCELLED', 'Cancelled.'))), { once: true });
      }));

  // ---- state ---------------------------------------------------------------------------------------------------
  const cleanVersion = (v) => (typeof v === 'string' && VERSION_RE.test(v) ? v : null);
  function normalize(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const latest = r.latest && typeof r.latest === 'object' && cleanVersion(r.latest.version) ? { version: r.latest.version, checkedAt: Number(r.latest.checkedAt) || 0 } : null;
    return {
      v: 1,
      source: r.source === 'managed' ? 'managed' : 'folder',
      autoUpdate: typeof r.autoUpdate === 'boolean' ? r.autoUpdate : AUTO_UPDATE_DEFAULT,
      baseDir: typeof r.baseDir === 'string' && path.isAbsolute(r.baseDir) ? path.resolve(r.baseDir) : '',
      current: cleanVersion(r.current),
      previous: cleanVersion(r.previous),
      pending: cleanVersion(r.pending), // installed and tried, waiting for a moment without calculation to become current
      held: cleanVersion(r.held), // the player went back from this version: the automatic update leaves it alone
      rejected: r.rejected && typeof r.rejected === 'object' && cleanVersion(r.rejected.version) ? { version: r.rejected.version, code: String(r.rejected.code || ''), at: Number(r.rejected.at) || 0 } : null,
      latest,
    };
  }
  let state = normalize(readJson(stateFile));
  const okMemo = new Map(); // folder -> { at, ok }: status() is asked often and the check reads the manifest
  const save = (patch) => {
    state = normalize({ ...state, ...patch });
    okMemo.clear();
    writeJsonAtomic(stateFile, state);
  };

  const baseDir = () => state.baseDir || path.resolve(defaultBaseDir);
  const versionDir = (version) => path.join(baseDir(), version);
  const stagingRoot = () => path.join(baseDir(), STAGING);
  const markerOf = (version) => {
    const m = readJson(path.join(versionDir(version), MARKER));
    return m && typeof m === 'object' && m.version === version ? m : null;
  };
  /** A version folder this module finished: its marker is there and the folder still passes the PoB2 check. */
  function installedOk(version) {
    if (!version) return false;
    const dir = versionDir(version);
    const hit = okMemo.get(dir);
    if (hit && Date.now() - hit.at < 3000) return hit.ok;
    let ok = false;
    if (markerOf(version)) {
      const v = validate(dir);
      ok = !!v.valid && v.version === version;
    }
    okMemo.set(dir, { at: Date.now(), ok });
    return ok;
  }

  // ---- change notices ------------------------------------------------------------------------------------------
  const listeners = new Set();
  let job = null; // { controller, version, phase, filesDone, filesTotal, bytes, reused, startedAt, auto }
  let lastError = null; // { code, message, version, at }
  let lastCheckError = null;
  let emitTimer = null;
  let emitAt = 0;
  function emit(force = false) {
    const fire = () => {
      emitTimer = null;
      emitAt = Date.now();
      const snapshot = status();
      for (const fn of listeners) {
        try {
          fn(snapshot);
        } catch (err) {
          logFn('pob2 gerenciado: erro num ouvinte', { msg: String(err?.message || err) });
        }
      }
    };
    if (force) {
      if (emitTimer) clearTimeout(emitTimer);
      return fire();
    }
    if (emitTimer) return;
    emitTimer = setTimeout(fire, Math.max(0, 200 - (Date.now() - emitAt)));
    emitTimer.unref?.();
  }

  function status() {
    const cur = state.current && installedOk(state.current) ? state.current : null;
    const prev = state.previous && state.previous !== cur && installedOk(state.previous) ? state.previous : null;
    const latest = state.latest;
    const newer = !!latest && (!cur || compareVersions(latest.version, cur) > 0);
    const marker = cur ? markerOf(cur) : null;
    return {
      source: state.source,
      autoUpdate: state.autoUpdate,
      baseDir: baseDir(),
      customDir: !!state.baseDir,
      current: cur ? { version: cur, path: versionDir(cur), installedAt: marker?.installedAt ?? null, bytes: marker?.bytes ?? null, files: marker?.files ?? null } : null,
      previous: prev ? { version: prev } : null,
      latest: latest ? { version: latest.version, checkedAt: latest.checkedAt } : null,
      updateAvailable: newer,
      /** The version a download would bring was refused before (failed its check or its test calculation). */
      rejected: state.rejected,
      held: state.held,
      pending: state.pending && state.pending !== cur ? { version: state.pending } : null,
      job: job ? { phase: job.phase, version: job.version, filesDone: job.filesDone, filesTotal: job.filesTotal, bytes: job.bytes, reused: job.reused, startedAt: job.startedAt, auto: job.auto } : null,
      lastError,
      checkError: lastCheckError,
    };
  }

  /** The folder the engine uses, or '' when the player's own folder (or discovery) applies. */
  function activePath() {
    if (state.source !== 'managed' || !state.current) return '';
    return installedOk(state.current) ? versionDir(state.current) : '';
  }

  // ---- network -------------------------------------------------------------------------------------------------
  /** GET of one fixed-origin address. onChunk gets every piece of the body; the size is capped while it arrives. */
  async function get(remotePath, { signal, maxBytes, onChunk }) {
    const url = ORIGIN + remotePath;
    let res;
    try {
      res = await doFetch(url, { method: 'GET', headers: { 'User-Agent': ua(), Accept: '*/*' }, redirect: 'error', signal });
    } catch (err) {
      if (signal?.aborted) throw fail('CANCELLED', 'Cancelled.');
      throw fail('OFFLINE', 'Could not reach GitHub.', { msg: String(err?.message || err).slice(0, 160) });
    }
    // A redirect is refused above; where the runtime reports the final address, it must still be the fixed origin.
    if (res.redirected || (typeof res.url === 'string' && res.url && !res.url.startsWith(ORIGIN))) {
      throw fail('UNTRUSTED_HOST', 'The download left the official repository address.');
    }
    if (res.status === 429 || (res.status === 403 && (res.headers?.get?.('retry-after') || res.headers?.get?.('x-ratelimit-remaining') === '0'))) {
      const seconds = Number(res.headers?.get?.('retry-after'));
      throw fail('RATE_LIMITED', 'GitHub asked to slow down.', { retryAfterMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null });
    }
    if (res.status === 404) throw fail('NOT_FOUND', 'File not found in the official repository.', { path: remotePath });
    if (res.status !== 200) throw fail('HTTP', `GitHub answered ${res.status}.`, { status: res.status });
    let total = 0;
    const take = async (chunk) => {
      total += chunk.length;
      if (total > maxBytes) throw fail('TOO_LARGE', 'A download is larger than the limit.', { path: remotePath });
      await onChunk(chunk);
    };
    try {
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value?.length) await take(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
        }
      } else {
        await take(Buffer.from(await res.arrayBuffer()));
      }
    } catch (err) {
      if (err instanceof PobManagedError) throw err;
      if (signal?.aborted) throw fail('CANCELLED', 'Cancelled.');
      throw fail('OFFLINE', 'The download stopped.', { msg: String(err?.message || err).slice(0, 160) });
    }
    return total;
  }

  async function getText(remotePath, signal) {
    const chunks = [];
    await get(remotePath, { signal, maxBytes: limits.manifestBytes, onChunk: (c) => void chunks.push(c) });
    return Buffer.concat(chunks).toString('utf8');
  }

  /** Runs fn again on a failure that may pass (network, 5xx, a short rate limit, a file that came wrong). */
  async function withRetries(fn, signal) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await fn();
      } catch (err) {
        if (signal?.aborted) throw fail('CANCELLED', 'Cancelled.');
        const code = err?.code;
        const retryAfter = err?.details?.retryAfterMs;
        const again =
          attempt < limits.attempts &&
          (code === 'OFFLINE' || code === 'INTEGRITY' || (code === 'HTTP' && err.details?.status >= 500) || (code === 'RATE_LIMITED' && (retryAfter ?? 5000) <= limits.maxRetryAfterMs));
        if (!again) throw err;
        await wait(code === 'RATE_LIMITED' ? (retryAfter ?? 5000) : 400 * 2 ** (attempt - 1), signal);
      }
    }
  }

  // ---- newest published version ------------------------------------------------------------------------------
  let checking = null;
  /**
   * Reads the manifest of the repository's master branch (what PoB2's own updater reads) and keeps the version.
   * Resolves to the status; a failure is kept in status().checkError and the last known version stays.
   */
  function checkLatest({ force = false } = {}) {
    if (checking) return checking;
    if (!force && state.latest && now() - state.latest.checkedAt < limits.checkSpacingMs) return Promise.resolve(status());
    checking = (async () => {
      try {
        const text = await withRetries(() => getText('master/manifest.xml'), null);
        const tag = /<Version\b([^>]*)>/.exec(text);
        const version = tag ? String(attrs(tag[1]).number || '').trim() : '';
        if (!VERSION_RE.test(version)) throw fail('MANIFEST_INVALID', 'The PoB2 manifest has no readable version.');
        lastCheckError = null;
        save({ latest: { version, checkedAt: now() } });
      } catch (err) {
        lastCheckError = { code: err?.code || 'FAILED', at: now() };
        logFn('pob2 gerenciado: checagem de versão falhou', { code: lastCheckError.code });
      } finally {
        checking = null;
      }
      emit(true);
      return status();
    })();
    return checking;
  }

  // ---- install -------------------------------------------------------------------------------------------------
  /** Removes a folder this module made (a version with its marker, or the staging area). Never anything else. */
  async function removeOwnDir(dir) {
    const base = baseDir();
    const staging = path.join(base, STAGING);
    const inStaging = dir === staging || isInside(staging, dir);
    const isVersion = path.dirname(dir) === base && VERSION_RE.test(path.basename(dir));
    if (!inStaging && !isVersion) return false;
    let st;
    try {
      st = await fsp.lstat(dir);
    } catch {
      return true;
    }
    okMemo.clear();
    if (st.isSymbolicLink()) {
      await fsp.unlink(dir).catch(() => {}); // the link only, never what it points to
      return true;
    }
    if (isVersion && !fs.existsSync(path.join(dir, MARKER))) return false;
    await retryBusy(() => fsp.rm(dir, { recursive: true, force: true }));
    return true;
  }

  async function fetchOne(run, file, ref, stage, signal) {
    const target = path.join(stage, ...file.name.split('/'));
    if (!isInside(stage, target)) throw fail('UNSAFE_NAME', 'A file name would leave the install folder.', { name: file.name });
    await fsp.mkdir(path.dirname(target), { recursive: true });
    const part = `${target}.part`;
    await withRetries(async () => {
      const hash = sha1Pair();
      const handle = await fsp.open(part, 'w');
      let got = 0;
      try {
        await get(`${ref}/${file.remote}`, {
          signal,
          maxBytes: limits.fileBytes,
          onChunk: async (chunk) => {
            hash.update(chunk);
            await handle.write(chunk);
            got += chunk.length;
            run.bytes += chunk.length;
            if (run.bytes > limits.totalBytes) throw fail('TOO_LARGE', 'The install is larger than the limit.');
            emit();
          },
        });
        await handle.close();
        if (!hash.matches(file.sha1)) throw fail('INTEGRITY', 'A downloaded file does not match the SHA-1 of the PoB2 manifest.', { name: file.name });
        await fsp.rename(part, target);
      } catch (err) {
        await handle.close().catch(() => {});
        await fsp.rm(part, { force: true }).catch(() => {});
        // A total over the limit is final; any other failure gives its bytes back before the next try.
        if (err?.code !== 'TOO_LARGE') run.bytes -= got;
        if (err?.code === 'ENOSPC') throw fail('NO_SPACE', 'The disk is full.');
        throw err;
      }
    }, signal);
  }

  async function runInstall(job, controller, { auto }) {
    const signal = controller.signal;
    const base = baseDir();
    try {
      await fsp.mkdir(base, { recursive: true });
    } catch (err) {
      throw fail('BAD_DIR', 'The folder for the managed PoB2 cannot be created.', { msg: String(err?.message || err).slice(0, 160) });
    }

    // 1. Which version, and from which ref. The release tag is asked first: it does not move while files download.
    job.phase = 'checking';
    emit(true);
    const head = await withRetries(() => getText('master/manifest.xml', signal), signal);
    const wanted = parseManifest(head, limits);
    let ref = 'master';
    let manifestXml = head;
    let manifest = wanted;
    try {
      const tagged = await withRetries(() => getText(`v${wanted.version}/manifest.xml`, signal), signal);
      const parsed = parseManifest(tagged, limits);
      if (parsed.version === wanted.version) {
        ref = `v${wanted.version}`;
        manifestXml = tagged;
        manifest = parsed;
      }
    } catch (err) {
      if (err?.code === 'CANCELLED') throw err;
      logFn('pob2 gerenciado: sem manifest na tag, usando master', { version: wanted.version, code: err?.code });
    }
    const version = manifest.version;
    job.version = version;
    save({ latest: { version, checkedAt: now() } });

    if (state.current === version && installedOk(version)) {
      return { ok: true, version, upToDate: true, switched: false, downloaded: 0, reused: 0 };
    }
    // Already on disk and tried before (waiting for the switch, or the version the player went back from).
    if (installedOk(version) && (state.pending === version || state.previous === version)) {
      save({ pending: version, ...(auto ? {} : { held: null }) });
      return { ok: true, version, upToDate: false, switched: await trySwitch(), downloaded: 0, reused: 0 };
    }

    // 2. Room on the disk.
    const free = freeBytes(base);
    if (free !== null && free < limits.minFreeBytes) throw fail('NO_SPACE', 'Not enough free space for Path of Building 2.', { free, needed: limits.minFreeBytes });

    // 3. Files into the staging folder: kept from an interrupted try, copied from the version in use, or downloaded.
    const stage = path.join(stagingRoot(), version);
    await fsp.mkdir(stagingRoot(), { recursive: true });
    for (const name of await fsp.readdir(stagingRoot())) if (name !== version) await removeOwnDir(path.join(stagingRoot(), name));
    await fsp.mkdir(stage, { recursive: true });
    const reuseFrom = [state.current, state.pending, state.previous].filter((v, i, a) => v && a.indexOf(v) === i && installedOk(v)).map(versionDir);

    job.phase = 'downloading';
    job.filesTotal = manifest.files.length;
    emit(true);
    let downloaded = 0;
    let next = 0;
    let firstError = null;
    const worker = async () => {
      for (;;) {
        if (signal.aborted) return;
        const file = manifest.files[next++];
        if (!file) return;
        const target = path.join(stage, ...file.name.split('/'));
        if (!isInside(stage, target)) throw fail('UNSAFE_NAME', 'A file name would leave the install folder.', { name: file.name });
        let have = await fileMatches(target, file.sha1);
        if (!have) {
          for (const dir of reuseFrom) {
            const from = path.join(dir, ...file.name.split('/'));
            if (!(await fileMatches(from, file.sha1))) continue;
            await fsp.mkdir(path.dirname(target), { recursive: true });
            await fsp.copyFile(from, target);
            have = true;
            job.reused++;
            break;
          }
        }
        if (!have) {
          await fetchOne(job, file, ref, stage, signal);
          downloaded++;
        }
        job.filesDone++;
        emit();
      }
    };
    // The first failure stops the other downloads; all of them end before this returns, so nothing is left writing.
    // The files already checked stay in staging for the next try.
    const guarded = () =>
      worker().catch((err) => {
        firstError ??= err;
        controller.abort();
      });
    await Promise.all(Array.from({ length: Math.max(1, Math.min(limits.concurrency, manifest.files.length)) }, guarded));
    if (firstError) throw firstError?.code === 'ENOSPC' ? fail('NO_SPACE', 'The disk is full.') : firstError;
    if (signal.aborted) throw fail('CANCELLED', 'Cancelled.');

    // 4. Check the whole folder as a PoB2 install, then move it in one rename.
    job.phase = 'verifying';
    emit(true);
    await fsp.writeFile(path.join(stage, 'manifest.xml'), installedManifest(manifestXml), 'utf8');
    let bytes = 0;
    for (const file of manifest.files) bytes += (await fsp.stat(path.join(stage, ...file.name.split('/')))).size;
    await fsp.writeFile(path.join(stage, MARKER), JSON.stringify({ v: 1, version, ref, installedAt: now(), files: manifest.files.length, bytes, skipped: manifest.skipped }, null, 2), 'utf8');
    const check = validate(stage);
    if (!check.valid || check.version !== version || check.status !== 'verified') {
      await removeOwnDir(stage).catch(() => {});
      throw fail('INVALID_INSTALL', 'The downloaded files are not a complete Path of Building 2.', { problem: check.message || check.status || null });
    }
    const final = versionDir(version);
    if (fs.existsSync(final)) {
      // A leftover of this same version (refused before, or half removed): only a folder of ours is replaced.
      if (!(await removeOwnDir(final))) throw fail('BAD_DIR', 'A folder with the version name already exists and is not from this app.', { path: final });
    }
    await retryBusy(() => fsp.rename(stage, final));
    okMemo.clear();

    // 5. One calculation by the engine in the new folder, with the version in use untouched.
    if (smokeTest) {
      job.phase = 'testing';
      emit(true);
      let result;
      try {
        result = await smokeTest(final, version);
      } catch (err) {
        result = { ok: false, error: String(err?.message || err) };
      }
      if (!result?.ok) {
        await removeOwnDir(final).catch(() => {});
        save({ rejected: { version, code: 'SMOKE_FAILED', at: now() } });
        throw fail('SMOKE_FAILED', 'Path of Building 2 was downloaded, but the test calculation failed. The version in use was kept.', { error: String(result?.error || '').slice(0, 300) });
      }
    }

    // 6. It becomes the version in use when no calculation is running.
    save({ pending: version, rejected: null, ...(auto ? {} : { held: null }) });
    const switched = await trySwitch();
    return { ok: true, version, upToDate: false, switched, downloaded, reused: job.reused, bytes };
  }

  /**
   * Downloads the newest published version and makes it the one in use. Never rejects: resolves to
   * { ok: true, version, upToDate, switched, downloaded, reused } or { ok: false, code, message }.
   */
  function install({ auto = false } = {}) {
    if (job) return Promise.resolve({ ok: false, code: 'BUSY', message: 'An install is already running.' });
    const controller = new AbortController();
    job = { controller, version: null, phase: 'checking', filesDone: 0, filesTotal: 0, bytes: 0, reused: 0, startedAt: now(), auto: !!auto };
    lastError = null;
    const run = job;
    run.promise = (async () => {
      let result;
      try {
        result = await runInstall(run, controller, { auto });
        logFn('pob2 gerenciado: instalação', { version: result.version, upToDate: result.upToDate, switched: result.switched, downloaded: result.downloaded, reused: result.reused });
      } catch (err) {
        const code = err instanceof PobManagedError ? err.code : err?.code === 'ENOSPC' ? 'NO_SPACE' : 'FAILED';
        const message = String(err?.message || err).split('\n')[0];
        result = { ok: false, code, message, details: err?.details ?? null };
        if (code !== 'CANCELLED') lastError = { code, message, version: run.version, at: now(), details: err?.details ?? null };
        logFn('pob2 gerenciado: instalação não terminou', { code, version: run.version });
      }
      job = null;
      emit(true);
      return result;
    })();
    emit(true);
    return run.promise;
  }

  function cancel() {
    if (!job) return false;
    job.controller.abort();
    return true;
  }

  // ---- switch --------------------------------------------------------------------------------------------------
  let switchTimer = null;
  let switching = null;
  /** Makes state.pending the version in use if nothing is being calculated; otherwise tries again shortly. */
  function trySwitch() {
    if (switching) return switching;
    switching = (async () => {
      const to = state.pending;
      if (!to) return false;
      if (!installedOk(to)) {
        save({ pending: null });
        return false;
      }
      if (to === state.current) {
        save({ pending: null });
        return true;
      }
      let free = false;
      try {
        free = canSwitch() !== false;
      } catch {
        free = false;
      }
      if (!free) {
        if (!switchTimer) {
          switchTimer = setTimeout(() => {
            switchTimer = null;
            void trySwitch();
          }, limits.switchPollMs);
          switchTimer.unref?.();
        }
        emit(true);
        return false;
      }
      const from = state.current;
      await applySwitch(to, from && from !== to && installedOk(from) ? from : state.previous);
      return true;
    })().finally(() => {
      switching = null;
    });
    return switching;
  }

  async function applySwitch(to, previous) {
    const from = state.current;
    save({ current: to, previous: previous && previous !== to ? previous : null, pending: null });
    logFn('pob2 gerenciado: versão em uso', { from, to });
    try {
      if (state.source === 'managed') await onSwitch?.({ from, to, path: versionDir(to) });
    } catch (err) {
      logFn('pob2 gerenciado: reinício do motor falhou', { msg: String(err?.message || err) });
    }
    // Older versions than the two kept (in use and the one before) leave the disk.
    try {
      for (const name of await fsp.readdir(baseDir())) {
        if (name === STAGING) await removeOwnDir(path.join(baseDir(), name));
        else if (VERSION_RE.test(name) && name !== state.current && name !== state.previous && name !== state.pending) await removeOwnDir(path.join(baseDir(), name));
      }
    } catch (err) {
      logFn('pob2 gerenciado: limpeza de versões antigas falhou', { msg: String(err?.message || err) });
    }
    emit(true);
  }

  /** The folder the engine reads may only change between calculations. */
  function assertEngineFree() {
    let free = false;
    try {
      free = canSwitch() !== false;
    } catch {
      free = false;
    }
    if (!free) throw fail('ENGINE_BUSY', 'A calculation is running: try again when it ends.');
  }

  /** "Use the previous version": the two versions trade places. The automatic update then leaves that version alone. */
  async function rollback() {
    if (job) throw fail('BUSY', 'An install is running.');
    const to = state.previous;
    if (!to || !installedOk(to)) throw fail('NO_PREVIOUS', 'There is no previous version to go back to.');
    assertEngineFree();
    const from = state.current;
    save({ held: from, pending: null });
    await applySwitch(to, from);
    return status();
  }

  // ---- settings ------------------------------------------------------------------------------------------------
  function setSource(source) {
    if (source !== 'folder' && source !== 'managed') throw fail('INVALID', 'Unknown source.');
    if (state.source === source) return status();
    const from = activePath();
    if (from || (source === 'managed' && state.current)) assertEngineFree();
    save({ source });
    if (activePath() !== from) Promise.resolve(onSwitch?.({ from: null, to: state.current, path: activePath() })).catch(() => {});
    emit(true);
    return status();
  }

  function setAutoUpdate(on) {
    save({ autoUpdate: on === true });
    emit(true);
    if (on === true) scheduleAuto(1000);
    return status();
  }

  /** The newest version this module finished in the base folder in use, when the state names none (moved folder). */
  function adopt() {
    if (state.current && installedOk(state.current)) return;
    let best = null;
    try {
      for (const name of fs.readdirSync(baseDir())) {
        if (VERSION_RE.test(name) && installedOk(name) && (!best || compareVersions(name, best) > 0)) best = name;
      }
    } catch {
      /* no base folder yet */
    }
    save({ current: best, previous: null, pending: null });
  }

  /**
   * Another base folder ('' = the default one). `picked` is the folder the player chose in the system dialog; the
   * versions go to <picked>/lodestar-pob2. What is in the old base folder stays there, untouched.
   */
  function setBaseDir(picked) {
    if (job) throw fail('BUSY', 'An install is running.');
    let next = '';
    if (picked) {
      const resolved = path.resolve(String(picked));
      if (!path.isAbsolute(String(picked)) || !fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) throw fail('BAD_DIR', 'Not a folder.');
      next = path.basename(resolved).toLowerCase() === BASE_NAME ? resolved : path.join(resolved, BASE_NAME);
      try {
        fs.mkdirSync(next, { recursive: true });
        fs.accessSync(next, fs.constants.W_OK);
      } catch {
        throw fail('BAD_DIR', 'The app cannot write in this folder.');
      }
    }
    if (next === state.baseDir) return status();
    const from = activePath();
    if (from) assertEngineFree();
    save({ baseDir: next, current: null, previous: null, pending: null });
    adopt();
    if (activePath() !== from) Promise.resolve(onSwitch?.({ from: null, to: state.current, path: activePath() })).catch(() => {});
    emit(true);
    return status();
  }

  // ---- automatic update ----------------------------------------------------------------------------------------
  let autoTimer = null;
  let disposed = false;
  function scheduleAuto(delay) {
    if (disposed) return;
    if (autoTimer) clearTimeout(autoTimer);
    autoTimer = setTimeout(() => {
      autoTimer = null;
      void autoTick();
    }, delay);
    autoTimer.unref?.();
  }
  /** With "managed" and the automatic update on: a new version is downloaded in the background and switched when idle. */
  async function autoTick() {
    if (disposed) return null;
    let result = null;
    if (state.source === 'managed' && state.autoUpdate && !job) {
      await checkLatest({ force: true });
      const latest = state.latest?.version;
      const skip = !latest || latest === state.held || latest === state.rejected?.version || latest === state.pending;
      if (!skip && (!state.current || compareVersions(latest, state.current) > 0)) result = await install({ auto: true });
    }
    scheduleAuto(limits.checkSpacingMs);
    return result;
  }

  /** Called once when the app is up: finishes a switch left pending and starts the automatic update clock. */
  function start() {
    if (state.pending) void trySwitch();
    scheduleAuto(limits.autoStartDelayMs);
  }

  function dispose() {
    disposed = true;
    listeners.clear();
    for (const t of [autoTimer, switchTimer, emitTimer]) if (t) clearTimeout(t);
    autoTimer = switchTimer = emitTimer = null;
    job?.controller.abort();
    return job?.promise?.then(() => undefined) ?? Promise.resolve();
  }

  return {
    status,
    activePath,
    checkLatest,
    install,
    cancel,
    rollback,
    setSource,
    setAutoUpdate,
    setBaseDir,
    trySwitch,
    autoTick,
    start,
    dispose,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    stateFile,
  };
}

module.exports = { createPobManager, parseManifest, safeRelativeName, installedManifest, PobManagedError, AUTO_UPDATE_DEFAULT, LIMITS, REPO, HOST, ORIGIN, BASE_NAME, MARKER };
