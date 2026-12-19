'use strict';
// Campaign tracker settings and saved progress (<userData>/campaign.json). Pure: no Electron, tested in plain Node.
// The main process owns this file; the page only sends a patch of the fields it may change (sanitizePatch) and its own
// progress (route position and timer runs), which is opaque here apart from a size limit.
const path = require('node:path');

const DEFAULTS = Object.freeze({
  // Read the Client.txt at all. Off: nothing is read and the HUD never shows.
  tracking: true,
  hud: { enabled: true, pos: null },
  // null = found automatically; otherwise the file the player picked.
  log: { file: null },
  route: { autoAdvance: true },
  timer: { enabled: true, autoStart: true },
});

const MAX_PROGRESS_BYTES = 256 * 1024;
const MAX_SNAPSHOT_BYTES = 32 * 1024;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const bool = (v, fallback) => (typeof v === 'boolean' ? v : fallback);

function validPos(p) {
  return isObj(p) && Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) < 100000 && Math.abs(p.y) < 100000 ? { x: Math.round(p.x), y: Math.round(p.y) } : null;
}

/** A log file the player picked: an absolute path to a .txt file, or null for automatic. Anything else is refused. */
function validLogFile(v) {
  if (v === null) return null;
  if (typeof v !== 'string' || !v || v.length > 1024 || /[\0\r\n]/.test(v)) return undefined;
  if (!path.win32.isAbsolute(v) && !path.posix.isAbsolute(v)) return undefined;
  if (!/\.txt$/i.test(v)) return undefined;
  return v;
}

/** Saved settings (any shape, maybe from an older version) → the full current shape. */
function normalizeSettings(raw) {
  const s = isObj(raw) ? raw : {};
  const file = validLogFile(s.log?.file ?? null);
  return {
    tracking: bool(s.tracking, DEFAULTS.tracking),
    hud: { enabled: bool(s.hud?.enabled, DEFAULTS.hud.enabled), pos: validPos(s.hud?.pos) },
    log: { file: file === undefined ? null : file },
    route: { autoAdvance: bool(s.route?.autoAdvance, DEFAULTS.route.autoAdvance) },
    timer: { enabled: bool(s.timer?.enabled, DEFAULTS.timer.enabled), autoStart: bool(s.timer?.autoStart, DEFAULTS.timer.autoStart) },
  };
}

/**
 * A patch from the page applied to the current settings, or null when the patch is invalid. The page cannot move the
 * HUD (only the main process saves its position) and cannot add fields.
 */
function applyPatch(current, patch) {
  if (!isObj(patch)) return null;
  const next = normalizeSettings(current);
  const allowed = { tracking: 1, hud: 1, log: 1, route: 1, timer: 1 };
  for (const key of Object.keys(patch)) if (!allowed[key]) return null;
  if ('tracking' in patch) {
    if (typeof patch.tracking !== 'boolean') return null;
    next.tracking = patch.tracking;
  }
  if ('hud' in patch) {
    if (!isObj(patch.hud) || Object.keys(patch.hud).some((k) => k !== 'enabled') || typeof patch.hud.enabled !== 'boolean') return null;
    next.hud.enabled = patch.hud.enabled;
  }
  if ('log' in patch) {
    if (!isObj(patch.log) || Object.keys(patch.log).some((k) => k !== 'file')) return null;
    const file = validLogFile(patch.log.file);
    if (file === undefined) return null;
    next.log.file = file;
  }
  if ('route' in patch) {
    if (!isObj(patch.route) || Object.keys(patch.route).some((k) => k !== 'autoAdvance') || typeof patch.route.autoAdvance !== 'boolean') return null;
    next.route.autoAdvance = patch.route.autoAdvance;
  }
  if ('timer' in patch) {
    if (!isObj(patch.timer)) return null;
    for (const [k, v] of Object.entries(patch.timer)) {
      if ((k !== 'enabled' && k !== 'autoStart') || typeof v !== 'boolean') return null;
      next.timer[k] = v;
    }
  }
  return next;
}

/** Bounded plain JSON object, or null. */
function boundedObject(v, maxBytes) {
  if (!isObj(v)) return null;
  try {
    const text = JSON.stringify(v);
    return text.length <= maxBytes ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

const sanitizeProgress = (v) => boundedObject(v, MAX_PROGRESS_BYTES);
const sanitizeSnapshot = (v) => boundedObject(v, MAX_SNAPSHOT_BYTES);

const HUD_COMMANDS = new Set(['next', 'prev', 'pause', 'hide']);
function sanitizeHudCommand(cmd) {
  return isObj(cmd) && HUD_COMMANDS.has(cmd.type) ? { type: cmd.type } : null;
}

module.exports = { DEFAULTS, normalizeSettings, applyPatch, validLogFile, validPos, sanitizeProgress, sanitizeSnapshot, sanitizeHudCommand };
