'use strict';
// Pure security rules (no Electron here, so the tests run them in plain Node).
const path = require('node:path');
const { fileURLToPath } = require('node:url');

// --- navigation ---------------------------------------------------------------------------------

// Development: the Angular dev server, splash (data:) and the built files.
const DEV_NAV = /^(gde:\/\/|file:\/\/|data:|https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/)/i;

// Installed app: only gde:// and the built renderer folder; a local web server never gets the preload bridge.
function isAllowedNavigation(url, { packaged, rendererDir }) {
  if (!packaged) return DEV_NAV.test(String(url));
  let u;
  try {
    u = new URL(String(url));
  } catch {
    return false;
  }
  if (u.protocol === 'gde:') return true;
  if (u.protocol !== 'file:' || !rendererDir) return false;
  let file;
  try {
    file = path.normalize(fileURLToPath(u));
  } catch {
    return false;
  }
  const root = path.normalize(rendererDir);
  return file === root || file.toLowerCase().startsWith((root + path.sep).toLowerCase());
}

// Test switches that loosen checks or fake data; a release build ignores them.
const TEST_ENV = ['GDE_SNAPSHOT_DIR', 'GDE_FAKE_ELEVATED', 'GDE_FAKE_LIVE', 'GDE_FAKE_VERSION', 'GDE_USER_DATA'];

function stripTestEnv(env) {
  // Windows env names are case-insensitive: gde_snapshot_dir still reads as GDE_SNAPSHOT_DIR.
  for (const name of Object.keys(env)) {
    const up = name.toUpperCase();
    if (TEST_ENV.includes(up) || up.startsWith('GDE_SNAPSHOT_')) delete env[name];
  }
  return env;
}

// --- IPC senders ---------------------------------------------------------------------------------

// Channels only the main window uses: sign-in to the trade site and folder pickers.
const MAIN_WINDOW_ONLY = new Set(['trade:auth-login', 'trade:auth-logout', 'pob:pick-folder', 'pob:pick-xml', 'shell:openExports']);

// IPC only from the top frame of an app page (same rule as navigation); a few channels only from the main window.
function isTrustedSender({ channel, frameUrl, isTopFrame, isMainWindow }, rules) {
  if (!isTopFrame || !frameUrl) return false;
  if (!isAllowedNavigation(frameUrl, rules)) return false;
  if (MAIN_WINDOW_ONLY.has(channel) && !isMainWindow) return false;
  return true;
}

// --- config written by the page ------------------------------------------------------------------

const MAX_CONFIG_BYTES = 2 * 1024 * 1024;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
// Same names poe-paths.cjs looks for.
const LOG_FILE = /(^|[\\/])(latest|kakao)?client\.txt$/i;
const OBS_KEY = /^[A-Za-z0-9_-]{16,128}$/;
// A network path (\\server\share) makes Windows send the player's login hash to that server.
const isNetworkPath = (p) => /^[\\/]{2}/.test(p);

// Fields the main process acts on: a bad one falls back to the previous value; null refuses the whole config.
function sanitizeConfig(next, prev) {
  if (!isObj(next)) return null;
  let size = 0;
  try {
    size = JSON.stringify(next).length;
  } catch {
    return null;
  }
  if (size > MAX_CONFIG_BYTES) return null;
  const out = { ...next };
  const before = isObj(prev) ? prev : {};

  // Log file: only a Client.txt (the picker and the auto-detection only find those).
  if (out.log !== undefined) {
    if (!isObj(out.log)) out.log = before.log;
    else {
      const file = out.log.file;
      if (file !== null && file !== undefined && file !== '' && (typeof file !== 'string' || file.length > 1024 || isNetworkPath(file) || !LOG_FILE.test(file))) {
        out.log = { ...out.log, file: before.log?.file ?? null };
      }
    }
  }

  // OBS only with enabled === true and a strong key (obs-mirror reads `enabled` as truthy).
  if (isObj(out.obs) && out.obs.enabled && !(out.obs.enabled === true && typeof out.obs.key === 'string' && OBS_KEY.test(out.obs.key))) {
    out.obs = { ...out.obs, enabled: false };
  }

  // The PoB folder is a plain path (whether it may run is decided by PobTrust).
  if (isObj(out.pob) && out.pob.pobPath !== undefined && (typeof out.pob.pobPath !== 'string' || out.pob.pobPath.length > 1024 || isNetworkPath(out.pob.pobPath))) {
    out.pob = { ...out.pob, pobPath: before.pob?.pobPath ?? '' };
  }
  // Build files are read by the main process: same rule as the PoB folder, and only .xml.
  if (isObj(out.pob) && Array.isArray(out.pob.profiles)) {
    const badXml = (x) => x !== undefined && x !== null && x !== '' && (typeof x !== 'string' || x.length > 1024 || isNetworkPath(x) || !/\.xml$/i.test(x));
    const prevById = new Map((Array.isArray(before.pob?.profiles) ? before.pob.profiles : []).filter(isObj).map((p) => [p.id, p]));
    const keep = (p) => {
      if (!isObj(p)) return [];
      if (!badXml(p.xmlPath)) return [p];
      const old = prevById.get(p.id);
      return old && !badXml(old.xmlPath) ? [{ ...p, xmlPath: old.xmlPath }] : [];
    };
    out.pob = { ...out.pob, profiles: out.pob.profiles.flatMap(keep) };
  }
  return out;
}

// --- secrets in logs ----------------------------------------------------------------------------

const SECRET_COOKIES = 'POESESSID|cf_clearance|__cf_bm|_cfuvid|PHPSESSID';
const REDACTIONS = [
  // name=value inside a Cookie/Set-Cookie header or any string.
  [new RegExp(`\\b(${SECRET_COOKIES})(\\s*[=:]\\s*)(\\\\?["']?)[^;,\\s"'\\\\]+`, 'gi'), '$1$2$3[redacted]'],
  // JSON keys holding a cookie or token: "POESESSID":"...", "hideout_token":"...", "token":"...".
  [new RegExp(`(\\\\?"(?:${SECRET_COOKIES}|[a-z_]*token|cookie|authorization)\\\\?"\\s*:\\s*\\\\?")[^"\\\\]*`, 'gi'), '$1[redacted]'],
  // Raw headers.
  [/\b((?:set-)?cookie|authorization)(\s*:\s*)[^\r\n"]+/gi, '$1$2[redacted]'],
  // Signed one-shot tokens in trade URLs (live fetch batches, hideout travel).
  [/(\/api\/trade2\/(?:fetch|whisper)\/)[A-Za-z0-9._~+/=-]{40,}/gi, '$1[redacted]'],
];

// Players send the log for support: it must never carry the session.
function redactSecrets(line) {
  let out = String(line);
  for (const [re, to] of REDACTIONS) out = out.replace(re, to);
  return out;
}

// --- live search socket -------------------------------------------------------------------------

const LIVE_ORIGIN = 'wss://www.pathofexile.com';
const LIVE_PATH = '/api/trade2/live/';
// Only what the site needs on the socket: the session and Cloudflare's cookies.
const isLiveCookie = (name) => name === 'POESESSID' || /^(cf_|__cf|_cf)/i.test(name);

function assertLiveSocketUrl(url) {
  let u;
  try {
    u = new URL(String(url));
  } catch {
    throw new Error('live socket: invalid URL');
  }
  if (u.origin !== LIVE_ORIGIN || !u.pathname.startsWith(LIVE_PATH)) throw new Error('live socket: unexpected address');
  return u.toString();
}

function liveCookieHeader(cookies, now = Date.now()) {
  return (cookies || [])
    .filter((c) => c && isLiveCookie(String(c.name)) && !(c.expirationDate && c.expirationDate * 1000 <= now))
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

module.exports = {
  isAllowedNavigation,
  isTrustedSender,
  MAIN_WINDOW_ONLY,
  sanitizeConfig,
  stripTestEnv,
  TEST_ENV,
  redactSecrets,
  assertLiveSocketUrl,
  liveCookieHeader,
};
