'use strict';
/**
 * Where the game keeps its filters: `Documents\My Games\Path of Exile 2` (also under OneDrive). Followed online filters
 * (NeverSink, FilterBlade) are downloaded by the game into its `OnlineFilters` folder, as files without extension that
 * start with a `#name:` / `#realm:` header. Only reads files; nothing here writes.
 *
 * No Electron here: the Documents folder comes from the caller.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

/** Name of the filter the app writes (file `Lodestar.filter`, `/itemfilter Lodestar`). No spaces on purpose. */
const LOCAL_NAME = 'Lodestar';
const GAME_FOLDER = path.join('My Games', 'Path of Exile 2');
const HEADER_LINES = 20;
const MAX_FILTER_BYTES = 5 * 1024 * 1024;

/** `#name:` / `#realm:` / `#version:` from the first lines of a filter. */
function readHeader(text) {
  const header = { name: '', realm: '', version: '' };
  const lines = String(text || '').split('\n', HEADER_LINES);
  for (const raw of lines) {
    const m = /^#(name|realm|version):(.*)$/.exec(raw.replace(/\r$/, ''));
    if (m && !header[m[1]]) header[m[1]] = m[2].trim();
  }
  return header;
}

/** Possible game folders, most likely first (duplicates removed). */
function gameDirCandidates(documentsDir, env = process.env) {
  const roots = [documentsDir];
  for (const base of [env.OneDrive, env.OneDriveConsumer, env.OneDriveCommercial]) {
    if (base) roots.push(path.join(base, 'Documents'), path.join(base, 'Documentos'));
  }
  if (env.USERPROFILE) roots.push(path.join(env.USERPROFILE, 'Documents'));
  const seen = new Set();
  return roots
    .filter(Boolean)
    .map((r) => path.join(r, GAME_FOLDER))
    .filter((p) => (seen.has(p.toLowerCase()) ? false : seen.add(p.toLowerCase())));
}

const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** `OnlineFilters` folder inside the game folder (any letter case), or null. */
function onlineDirOf(gameDir) {
  try {
    const name = fs.readdirSync(gameDir).find((f) => f.toLowerCase() === 'onlinefilters');
    return name && isDir(path.join(gameDir, name)) ? path.join(gameDir, name) : null;
  } catch {
    return null;
  }
}

/** First candidate that has an `OnlineFilters` folder, else the first that exists, else null. */
function findGameDir(candidates) {
  const existing = candidates.filter(isDir);
  return existing.find((d) => onlineDirOf(d)) || existing[0] || null;
}

/**
 * Followed PoE2 filters in `OnlineFilters` (other games' filters are skipped).
 * @returns {{ file: string, path: string, name: string, version: string, hash: string, mtimeMs: number }[]}
 */
/** Already read online filters by path: read and hashed again only when their date or size change. */
const seen = new Map();

function describeFilter(file, full, stat) {
  const cached = seen.get(full);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.entry;
  const text = fs.readFileSync(full, 'utf8');
  const header = readHeader(text);
  const entry =
    header.realm && header.realm !== 'poe2'
      ? null
      : {
          file,
          path: full,
          name: header.name || file,
          version: header.version,
          hash: crypto.createHash('sha1').update(text).digest('hex'),
          mtimeMs: stat.mtimeMs,
        };
  seen.set(full, { mtimeMs: stat.mtimeMs, size: stat.size, entry });
  return entry;
}

function listOnlineFilters(gameDir) {
  const dir = gameDir ? onlineDirOf(gameDir) : null;
  if (!dir) return [];
  const list = [];
  for (const file of fs.readdirSync(dir)) {
    const full = path.join(dir, file);
    try {
      const stat = fs.statSync(full);
      if (!stat.isFile() || stat.size > MAX_FILTER_BYTES) continue;
      const entry = describeFilter(file, full, stat);
      if (entry) list.push(entry);
    } catch {
      /* a file the game is writing right now is read again on the next check */
    }
  }
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

/** Path of the filter the app writes, next to the player's other filters. */
const localFilterPath = (gameDir) => path.join(gameDir, LOCAL_NAME + '.filter');

Object.assign(exports, {
  LOCAL_NAME,
  readHeader,
  gameDirCandidates,
  findGameDir,
  listOnlineFilters,
  localFilterPath,
});
