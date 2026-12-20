'use strict';
// Pure security rules (no Electron here, so the tests run them in plain Node).
const path = require('node:path');
const { fileURLToPath } = require('node:url');

// --- navigation ---------------------------------------------------------------------------------

// Development: the Vite dev server, splash (data:) and the built files.
const DEV_NAV = /^(file:\/\/|data:|https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/)/i;

// Installed app: only the built renderer folder; a local web server never gets the preload bridge.
function isAllowedNavigation(url, { packaged, rendererDir }) {
  if (!packaged) return DEV_NAV.test(String(url));
  let u;
  try {
    u = new URL(String(url));
  } catch {
    return false;
  }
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
// LODESTAR_FAKE_GAME pretends PoE2 is in front/open/closed for the campaign HUD (main/src/campaign/game-window.cjs).
const TEST_ENV = ['GDE_SNAPSHOT_DIR', 'GDE_FAKE_VERSION', 'GDE_USER_DATA', 'LODESTAR_FAKE_GAME'];

function stripTestEnv(env) {
  // Windows env names are case-insensitive: gde_snapshot_dir still reads as GDE_SNAPSHOT_DIR.
  for (const name of Object.keys(env)) {
    const up = name.toUpperCase();
    if (TEST_ENV.includes(up) || up.startsWith('GDE_SNAPSHOT_')) delete env[name];
  }
  return env;
}

// --- IPC senders ---------------------------------------------------------------------------------

// Channels only the main window uses: the ones that open a folder, a file dialog or a link outside the app, the
// managed PoB2 copy (download, version in use, base folder), and the campaign tracker's settings, progress and the HUD
// state it publishes.
const MAIN_WINDOW_ONLY = new Set([
  'shell:openExports',
  'shell:openExternal',
  'pob:pick-folder',
  'pob-managed:status',
  'pob-managed:check',
  'pob-managed:set',
  'pob-managed:install',
  'pob-managed:cancel',
  'pob-managed:rollback',
  'pob-managed:pick-dir',
  'campaign:pick-log',
  'campaign:set-settings',
  'campaign:save-progress',
  'campaign:hud-state',
]);

// The campaign HUD window (main/src/campaign/hud-window.cjs) uses only these: it shows what the main window publishes.
const HUD_WINDOW_CHANNELS = new Set(['campaign:hud-ready', 'campaign:hud-command']);

// IPC only from the top frame of an app page (same rule as navigation); a few channels only from the main window; the
// HUD only its own.
function isTrustedSender({ channel, frameUrl, isTopFrame, isMainWindow, isHudWindow }, rules) {
  if (!isTopFrame || !frameUrl) return false;
  if (!isAllowedNavigation(frameUrl, rules)) return false;
  if (MAIN_WINDOW_ONLY.has(channel) && !isMainWindow) return false;
  if (isHudWindow && !HUD_WINDOW_CHANNELS.has(channel)) return false;
  return true;
}

// --- config written by the page ------------------------------------------------------------------

const MAX_CONFIG_BYTES = 2 * 1024 * 1024;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// The page only saves its own preferences (language, scale, updates): anything that is not a small object is refused.
function sanitizeConfig(next) {
  if (!isObj(next)) return null;
  let size = 0;
  try {
    size = JSON.stringify(next).length;
  } catch {
    return null;
  }
  if (size > MAX_CONFIG_BYTES) return null;
  return { ...next };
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

module.exports = {
  isAllowedNavigation,
  isTrustedSender,
  MAIN_WINDOW_ONLY,
  HUD_WINDOW_CHANNELS,
  sanitizeConfig,
  stripTestEnv,
  TEST_ENV,
  redactSecrets,
};
